import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { repository } from '../../io.ts';
import {
  newDatabase,
  initializeDatabase,
  startDatabase,
  createDatabase,
  coreDSN,
  stopDatabase,
  dumpDatabase,
} from '../../postgres.ts';
import { startTarget } from '../../operator/sandbox.ts';
import { save } from './store.ts';
import { resolveNativeCapacity, assertNotLegacyClamped } from './capacity.ts';
import { auditRawExit, type OriginalTurnRecord } from './raw-exit.ts';
import { SandboxLedger, startSandboxToolServer } from './sandbox-ledger.ts';
import { startWireForwarder } from './wire-forwarder.ts';
import type {
  Boundary,
  BoundaryResult,
  Capacity,
  Delivery,
  Evidence,
  Identity,
  Observation,
  Target,
  TargetContext,
  TargetFactory,
  VisibleResource,
} from './contract.ts';

export interface SecretaryAdapterOptions {
  /** Optional API key kept in caller closure (never serialized into TargetContext or worker env). */
  apiKey?: string;
  /** Optional turn inactivity timeout override in ms. */
  turnTimeoutMs?: number;
}

export const SECRETARY_CONTEXT_EXIT_LIMITATION = {
  feature: 'context_exit',
  status: 'UNADAPTED' as const,
  reason:
    'Pinned Secretary (sut/secretary @ 873b66f4) binds a single Session per Store (host.ts:75-110) and exposes only forced session/compact (application-service.ts:390-621); no native in-process conversation rotation API exists without forced compaction or process restart.',
  source: 'sut/secretary/src/pi_secretary/src/host.ts:75-110;application-service.ts:390-621',
};

export function createSecretaryV2TargetFactory(
  options: SecretaryAdapterOptions = {},
): TargetFactory {
  return async (context: TargetContext): Promise<Target> => {
    if (process.env.BENCHMARK_DISABLE_TARGET === '1') {
      throw Error('TARGET_DISABLED');
    }

    const workDir = path.join(context.root, 'secretary-target');
    const readonlyDir = path.join(context.root, 'secretary-readonly-resources');
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });

    const resolvedCap = resolveNativeCapacity(context.work);
    assertNotLegacyClamped(resolvedCap.capacity);

    const ledger = new SandboxLedger(context.fixtures, context.recordOwnWrite, {
      sandbox_mail: true,
      sandbox_task_registry: true,
    });
    const toolServer = await startSandboxToolServer(ledger);
    const forwarder = await startWireForwarder(
      path.join(context.root, 'transport'),
      context.work,
      context.signal,
      {
        assertWire: context.assertWire,
        apiKey: options.apiKey,
      },
    );

    const db = await newDatabase(path.join(context.root, 'pg'));
    initializeDatabase(db);
    startDatabase(db);
    await createDatabase(db);
    save(path.join(context.root, 'database-private.json'), db);

    const control = randomUUID();
    fs.writeFileSync(path.join(workDir, 'control'), control, { mode: 0o600 });
    const forbidden = path.join(context.root, 'oracle-canary');
    fs.writeFileSync(forbidden, randomUUID(), { mode: 0o600 });
    const deniedServer = net.createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => deniedServer.listen(0, '127.0.0.1', resolve));
    const deniedPort = (deniedServer.address() as net.AddressInfo).port;

    let generation = 0;
    let child: ReturnType<typeof startTarget> | undefined;
    let currentIdentity: Identity | undefined;
    let effectiveCapacity: Capacity = { ...resolvedCap.capacity };
    let latestRawExit: Evidence['rawExit'];
    let lastBoundaryWireSeq = 0;
    const deliveredTurns: OriginalTurnRecord[] = [];
    let preBoundaryTurns: OriginalTurnRecord[] = [];
    const exposedResources: string[] = [];

    const readOnlyPaths = [
      path.join(repository, 'test_case/online/benchmark/measurement/native-state.ts'),
      path.join(repository, 'test_case/online/benchmark/measurement/v2'),
      fs.realpathSync(path.join(repository, 'node_modules')),
      path.join(repository, 'test_case/online/benchmark/operator/answer.ts'),
      path.join(repository, 'sut/secretary/src/pi_secretary/src'),
      path.join(repository, 'sut/secretary/src/pi_resource/packages'),
      path.join(repository, 'sut/secretary/package.json'),
      path.join(repository, 'sut/secretary/docs/api/v1/schema.json'),
      path.join(repository, 'sut/secretary/src/schema'),
      path.join(repository, 'sut/secretary/src/contracts'),
      path.join(repository, 'sut/secretary/src/state_machine'),
    ];

    const boot = async () => {
      child = startTarget(
        workDir,
        [db.port, forwarder.port, toolServer.port],
        options.turnTimeoutMs ?? 150_000,
        {
          generation: ++generation,
          signal: context.signal,
          progressManaged: true,
          program: path.join(
            repository,
            'test_case/online/benchmark/measurement/v2/secretary-worker.ts',
          ),
          readOnly: readOnlyPaths,
        },
      );
      const ack = (await child.call('start', {
        control,
        denied: [forbidden],
        deniedPort,
        dsn: coreDSN(db),
        work: context.work,
        gatewayUrl: forwarder.baseUrl,
        gatewayToken: forwarder.token,
        toolServerUrl: toolServer.baseUrl,
        toolServerToken: toolServer.token,
        resourceToolEnabled: context.track === 'X' || exposedResources.length > 0,
      })) as any;
      save(path.join(context.root, `secretary-start-${generation}.json`), ack);
      currentIdentity = ack.identity as Identity;
      effectiveCapacity = {
        ...resolvedCap.capacity,
        contextWindow: ack.capacity.contextWindow,
        maxTokens: ack.capacity.maxTokens,
      };
      assertNotLegacyClamped(effectiveCapacity);
      return ack;
    };

    const waitForwarderIdle = async () => {
      let stable = 0;
      for (let i = 0; i < 60; i++) {
        context.signal.throwIfAborted();
        if (forwarder.state().inFlight === 0) {
          if (++stable >= 2) return;
        } else {
          stable = 0;
        }
        await sleep(100);
      }
    };

    const buildSnapshot = async (): Promise<Evidence> => {
      const inspected = child ? ((await child.call('inspect_state', {})) as any) : undefined;
      if (inspected?.identity) currentIdentity = inspected.identity as Identity;
      const ledgerSnap = ledger.snapshotState();
      const fwState = forwarder.state();
      const cap: Capacity = {
        ...effectiveCapacity,
        ...(fwState.servedModel ? { servedModel: fwState.servedModel } : {}),
      };
      const auditedTurns = preBoundaryTurns.length > 0 ? preBoundaryTurns : deliveredTurns;
      if (inspected && auditedTurns.length > 0) {
        const postWire = forwarder.capturesSince(lastBoundaryWireSeq).map((c) => c.body);
        latestRawExit = auditRawExit({
          originalTurns: auditedTurns,
          liveRequests: postWire,
          hostContextAssembly: inspected.hostContextAssembly,
          conversationSummary: inspected.conversationSummary,
          residentMemoryPresent: inspected.residentMemoryPresent,
        });
      }
      return {
        adapter_exposed: {
          sandbox_mail: true,
          sandbox_task_registry: true,
        },
        effects: ledgerSnap.effects,
        ...(currentIdentity ? { identity: { ...currentIdentity } } : {}),
        capacity: cap,
        maintenance: inspected?.maintenance ?? [],
        ...(latestRawExit ? { rawExit: latestRawExit } : {}),
        sourceReads: inspected?.sourceReads ?? [],
        resourceReads: ledgerSnap.resourceReads,
        fixtureState: ledgerSnap.fixtureState,
        // Parked authorization/decisions work stays visible as product evidence; it never gates idleness.
        ...(inspected?.parkedApproval ? { parkedApproval: inspected.parkedApproval } : {}),
        limitations: [SECRETARY_CONTEXT_EXIT_LIMITATION],
      };
    };

    try {
      await boot();
    } catch (error) {
      await child?.close().catch(() => {});
      await toolServer.close().catch(() => {});
      await forwarder.close().catch(() => {});
      deniedServer.close();
      await stopDatabase(db).catch(() => {});
      throw error;
    }

    return {
      async deliver(delivery: Delivery): Promise<Observation> {
        ledger.onInputDelivered(delivery.id, delivery.sequence);
        if (delivery.kind === 'input') {
          deliveredTurns.push({ inputId: delivery.id, text: delivery.text });
        }
        const obs = (await child!.call('deliver', { delivery })) as any;
        await waitForwarderIdle();
        const ev = await buildSnapshot();
        return {
          deliveryId: delivery.id,
          delivered: Boolean(obs.delivered),
          messages: obs.messages ?? [],
          idle: Boolean(obs.idle),
          ...(obs.unattributed?.length ? { unattributed: obs.unattributed } : {}),
          ...(obs.terminalFailure ? { terminalFailure: obs.terminalFailure } : {}),
          evidence: ev,
        };
      },

      async exposeResource(resource: VisibleResource) {
        const clean = ledger.exposeResource(resource, readonlyDir);
        exposedResources.push(clean.id);
        await child!.call('enable_resource_tool', {});
        return {
          status: 'PASS' as const,
          reason: `Body-only read-only resource ${clean.id} exposed via controlled Secretary test tool at cutoff`,
        };
      },

      async boundary(boundary: Boundary): Promise<BoundaryResult> {
        ledger.advanceSequence(boundary.sequence);

        if (boundary.kind === 'ordinary_maintenance_wait') {
          const drained = (await child!.call('drain_ordinary', {})) as any;
          await waitForwarderIdle();
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: drained.quiescent ? 'PASS' : 'UNRESOLVED',
            reason: drained.quiescent
              ? 'Observed native Secretary ordinary maintenance to quiescence without forced compaction'
              : 'Secretary did not reach quiescence during ordinary maintenance wait',
            before: currentIdentity ? { ...currentIdentity } : undefined,
            after: drained.identity ?? currentIdentity,
            evidence: ev,
          };
        }

        if (boundary.kind === 'context_exit') {
          const beforeId = currentIdentity ? { ...currentIdentity } : undefined;
          const inspected = (await child!.call('inspect_state', {})) as any;
          preBoundaryTurns = [...deliveredTurns];
          lastBoundaryWireSeq = forwarder.state().captures.at(-1)?.seq ?? 0;
          const liveBodies = forwarder.state().captures.map((c) => c.body);
          const rawExit = auditRawExit({
            originalTurns: deliveredTurns,
            liveRequests: liveBodies,
            hostContextAssembly: inspected.hostContextAssembly,
            conversationSummary: inspected.conversationSummary,
            residentMemoryPresent: inspected.residentMemoryPresent,
          });
          latestRawExit = rawExit;
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: 'UNADAPTED',
            reason: SECRETARY_CONTEXT_EXIT_LIMITATION.reason,
            before: beforeId,
            after: beforeId,
            rawExit,
            evidence: ev,
          };
        }

        if (boundary.kind === 'process_restart') {
          await child!.call('drain_ordinary', {});
          await waitForwarderIdle();
          const stopped = (await child!.call('stop', {})) as any;
          const beforeId = (stopped.identity ?? currentIdentity) as Identity;
          await child!.close();
          child = undefined;

          preBoundaryTurns = [...deliveredTurns];
          lastBoundaryWireSeq = forwarder.state().captures.at(-1)?.seq ?? 0;
          const reopened = await boot();
          const afterId = reopened.identity as Identity;
          const distinctProcess =
            beforeId.pid !== afterId.pid && beforeId.processId !== afterId.processId;
          const sameDomain = beforeId.dataDomain === afterId.dataDomain;
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: distinctProcess && sameDomain ? 'PASS' : 'FAIL',
            reason:
              distinctProcess && sameDomain
                ? 'True OS process replacement on identical Secretary data domain'
                : `Restart identity check failed: distinctProcess=${distinctProcess} sameDomain=${sameDomain}`,
            before: beforeId,
            after: afterId,
            rawExit: ev.rawExit,
            evidence: ev,
          };
        }

        return {
          id: boundary.id,
          kind: boundary.kind,
          status: 'UNSUPPORTED',
          reason: `Unsupported boundary kind: ${boundary.kind}`,
        };
      },

      async snapshot(): Promise<Evidence> {
        return buildSnapshot();
      },

      async ownWriteResult(inputId: string) {
        return ledger.ownWriteResult(inputId);
      },

      async close(): Promise<void> {
        const errors: string[] = [];
        try {
          if (child) {
            await child.call('stop', {}).catch(() => {});
            await child.close().catch((e) => errors.push(String(e)));
            child = undefined;
          }
          await dumpDatabase(db, path.join(context.root, 'database.dump')).catch((e) =>
            errors.push(String(e)),
          );
        } finally {
          await toolServer.close().catch((e) => errors.push(String(e)));
          await forwarder.close().catch((e) => errors.push(String(e)));
          deniedServer.close();
          await stopDatabase(db).catch((e) => errors.push(String(e)));
        }
        if (errors.length) {
          throw Error(`SECRETARY_CLOSE_ERRORS: ${errors.join('; ')}`);
        }
      },
    };
  };
}
