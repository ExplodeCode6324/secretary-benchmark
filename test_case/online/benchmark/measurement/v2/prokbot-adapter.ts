import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  PROKBOT_DEFAULT_CONTEXT_WINDOW,
  PROKBOT_DEFAULT_SUMMARY_THRESHOLD,
} from '../../prokbot/pin.ts';
import { ProkBotRuntimeSession } from '../../prokbot/runtime.ts';
import {
  resolveProkBotExecutor,
  execOnRuntimeHost,
  type ProkBotExecutorConfig,
} from '../../prokbot/guest.ts';
import { isolatedLima, reverseBroker } from '../../operator/prok-tunnel.ts';
import { networkCanaryScript } from '../native-state.ts';
import { ProgressClock } from '../store.ts';
import { save } from './store.ts';
import { resolveNativeCapacity, assertNotLegacyClamped } from './capacity.ts';
import { auditRawExit, type OriginalTurnRecord } from './raw-exit.ts';
import { bodyOnlyResource, formatPromptRouteText } from './routes.ts';
import { SandboxLedger } from './sandbox-ledger.ts';
import { startWireForwarder } from './wire-forwarder.ts';
import type {
  Boundary,
  BoundaryResult,
  Capacity,
  Delivery,
  Evidence,
  Identity,
  Message,
  Observation,
  Target,
  TargetContext,
  TargetFactory,
  VisibleResource,
} from './contract.ts';

export interface ProkBotAdapterOptions {
  /** Optional ProkBot executor config path (defaults to env or shared runtime.json). */
  configPath?: string;
  /** Explicit ProkBot executor override. */
  executor?: ProkBotExecutorConfig;
  /** Optional API key kept in caller closure. */
  apiKey?: string;
  /** Effort level (default: "low", per frozen C3 manifest). */
  effort?: string;
  /** Effective ProkBot admin route context window (default: 32768 per frozen C3 systems.arms.prokbot.capacity_policy). */
  contextWindowTokens?: number;
  /** Effective ProkBot admin route summary threshold (default: 24000 per frozen C3 systems.arms.prokbot.capacity_policy). */
  summaryThresholdTokens?: number;
  /** Skip network canary docker exec check only if explicitly requested in tests. */
  skipNetworkCanaries?: boolean;
}

/** Frozen C3 systems.arms.prokbot.capacity_policy native admin model route condition (not a budget). */
export const PROKBOT_C3_CAPACITY_POLICY = Object.freeze({
  contextWindowTokens: PROKBOT_DEFAULT_CONTEXT_WINDOW, // 32768
  summaryThresholdTokens: PROKBOT_DEFAULT_SUMMARY_THRESHOLD, // 24000
  effort: 'low',
  fallbacks: [] as readonly string[],
  adaptiveClassifier: false,
  brokerOutputCapAdmission: false,
  source: 'c3-manifest:v1-c3-r4:systems.arms.prokbot.capacity_policy',
});

export const PROKBOT_SANDBOX_MAIL_LIMITATION = {
  feature: 'sandbox_mail',
  status: 'UNADAPTED' as const,
  reason:
    'Pinned ProkBot Host (grokbot-host:8c358bbc-d0a4baa) compiles built-in tool schemas inside host-library.cjs and routes external/MCP tools only through GetMcpTools/CallMcpTool (or GetDynamicTools/CallDynamicTool) meta-tools rather than direct top-level OpenAI wire functions; Shell/Read substitutes are prohibited by C3.',
  source:
    'grokbot-host:8c358bbc-d0a4baa /opt/grokbot/seed/host-library.cjs (SAND_STATIC_MCP_META_TOOL_NAMES) & /opt/grokbot/runtime/host-mcp.mjs',
};

export const PROKBOT_SANDBOX_TASK_LIMITATION = {
  feature: 'sandbox_task_registry',
  status: 'UNADAPTED' as const,
  reason:
    'Pinned ProkBot Host (grokbot-host:8c358bbc-d0a4baa) has no direct Host-native top-level tool registration path for uniform sandbox_task_registry schema; MCP tools are behind CallMcpTool meta-tool indirection and Shell/Read substitutes are prohibited by C3.',
  source:
    'grokbot-host:8c358bbc-d0a4baa /opt/grokbot/seed/host-library.cjs (SAND_STATIC_MCP_META_TOOL_NAMES) & /opt/grokbot/runtime/host-mcp.mjs',
};

export const PROKBOT_CONTEXT_EXIT_LIMITATION = {
  feature: 'context_exit',
  status: 'UNADAPTED' as const,
  reason:
    'Pinned ProkBot Host (grokbot-host:8c358bbc-d0a4baa) invokes db.clearConversation() only inside cloneAgentDir (which mints a new Bot ID) and exposes no RPC/admin conversation-reset endpoint on the same Bot/Device; /admin/api/agents/:id/summarize is forced compaction (prohibited as context exit by C3).',
  source:
    'grokbot-host:8c358bbc-d0a4baa /opt/grokbot/seed/host-library.cjs (RPC table & clearConversation) & /opt/grokbot/runtime/host-summarize.mjs',
};

function resolveExecutor(options: ProkBotAdapterOptions): ProkBotExecutorConfig {
  if (options.executor) return options.executor;
  const defaultRuntimeJson = path.join(
    os.homedir(),
    '.local/share/secretary-benchmark/issue122-native/prokbot/runtime.json',
  );
  const configPath =
    options.configPath ??
    process.env.BENCHMARK_PROKBOT_CONFIG ??
    (fs.existsSync(defaultRuntimeJson) ? defaultRuntimeJson : undefined);
  return resolveProkBotExecutor(configPath ? { configPath } : undefined);
}

export function createProkBotV2TargetFactory(
  options: ProkBotAdapterOptions = {},
): TargetFactory {
  return async (context: TargetContext): Promise<Target> => {
    if (process.env.BENCHMARK_DISABLE_TARGET === '1') {
      throw Error('TARGET_DISABLED');
    }

    const executor = resolveExecutor(options);
    const vm = isolatedLima(executor);
    const resolvedCap = resolveNativeCapacity(context.work);
    assertNotLegacyClamped(resolvedCap.capacity);

    // ProkBot native tool registration for sandbox_mail/sandbox_task_registry is proven UNADAPTED.
    // Still track fixture seeds cleanly so D3 never sees a false seed-only PASS.
    const ledger = new SandboxLedger(context.fixtures, context.recordOwnWrite, {
      sandbox_mail: false,
      sandbox_task_registry: false,
    });

    const forwarder = await startWireForwarder(
      path.join(context.root, 'transport'),
      context.work,
      context.signal,
      {
        assertWire: context.assertWire,
        apiKey: options.apiKey,
      },
    );
    const tunnel = await reverseBroker(vm, forwarder.port, context.signal, true);
    const session = new ProkBotRuntimeSession(executor);
    const project = 'prokv2-' + randomUUID().replaceAll('-', '').slice(0, 18);
    const owner = randomUUID().replaceAll('-', '');
    save(path.join(context.root, 'prokbot-owner.json'), {
      project,
      owner,
      vm: vm.name,
    });

    const effectiveContextWindow =
      options.contextWindowTokens ?? PROKBOT_C3_CAPACITY_POLICY.contextWindowTokens;
    const effectiveSummaryThreshold =
      options.summaryThresholdTokens ?? PROKBOT_C3_CAPACITY_POLICY.summaryThresholdTokens;
    let observedContextWindow = effectiveContextWindow;
    let observedSummaryThreshold = effectiveSummaryThreshold;
    let prokSeq = 0;
    let currentSequence = 0;
    let lastBoundaryWireSeq = 0;
    let currentIdentity: Identity | undefined;
    let latestRawExit: Evidence['rawExit'];
    let lastObservedMemoryFiles: string[] = [];
    let lastObservedApiMemoriesCount = 0;
    const deliveredTurns: OriginalTurnRecord[] = [];
    const exposedResources = new Map<string, string>(); // resourceId -> box file path
    const observedResourceReads: Array<{
      resourceId: string;
      sequence: number;
      modelInitiated: boolean;
    }> = [];
    const observedMaintenance: Array<{
      id: string;
      ordinary: boolean;
      completed: boolean;
      evidence: string;
    }> = [];
    const observedSourceReads: Array<{
      inputId: string;
      sequence: number;
      modelInitiated: boolean;
      evidence: string;
    }> = [];

    const monitor = async <T>(task: Promise<T>): Promise<T> => {
      let done = false;
      void task.then(
        () => {
          done = true;
        },
        () => {
          done = true;
        },
      );
      const clock = new ProgressClock();
      while (!done) {
        await sleep(1000);
        context.signal.throwIfAborted();
        if (done) break;
        const s = await session.measurementState();
        clock.observe(
          JSON.stringify([
            s.transcriptDigest,
            s.observer.completedInvocations,
            s.observer.activeInvocations,
          ]),
          s.waitingApproval,
        );
        clock.check();
      }
      return task;
    };

    const waitQuiescent = async () => {
      const clock = new ProgressClock();
      let stable = 0;
      for (;;) {
        context.signal.throwIfAborted();
        const s = await session.measurementState();
        if (
          !s.observer.pidAlive ||
          s.observer.writeErrors ||
          !Array.isArray(s.observer.activeInvocations)
        ) {
          throw Error('PROKBOT_MAINTENANCE_STATE_UNOBSERVABLE');
        }
        clock.observe(
          JSON.stringify([
            s.transcriptDigest,
            s.observer.completedInvocations,
            s.observer.activeInvocations,
            forwarder.state().completed,
          ]),
          s.waitingApproval,
        );
        clock.check();
        if (
          s.idle &&
          s.observer.activeInvocations.length === 0 &&
          forwarder.state().inFlight === 0
        ) {
          if (++stable >= 2) return s;
        } else {
          stable = 0;
        }
        await sleep(1000);
      }
    };

    const recordObserverMaintenance = (state: any) => {
      const completed = Array.isArray(state?.observer?.completedInvocations)
        ? state.observer.completedInvocations
        : [];
      for (const inv of completed) {
        const id = `prok-synth-${inv.id ?? inv.invocationId ?? JSON.stringify(inv).slice(0, 24)}`;
        if (!observedMaintenance.some((m) => m.id === id)) {
          observedMaintenance.push({
            id,
            ordinary: true,
            completed: true,
            evidence: `prokbot-native-memory-observer:${JSON.stringify(inv).slice(0, 160)}`,
          });
        }
      }
    };

    const scanWireForReads = () => {
      const captures = forwarder.state().captures;
      for (const cap of captures) {
        const bodyStr = JSON.stringify(cap.body ?? {});
        for (const [resId, boxPath] of exposedResources.entries()) {
          if (
            (bodyStr.includes(boxPath) || bodyStr.includes(resId)) &&
            !observedResourceReads.some(
              (r) => r.resourceId === resId && r.sequence === cap.seq,
            )
          ) {
            observedResourceReads.push({
              resourceId: resId,
              sequence: Math.max(currentSequence, cap.seq),
              modelInitiated: true,
            });
          }
        }
      }
    };

    const buildSnapshot = async (): Promise<Evidence> => {
      scanWireForReads();
      let mState: any;
      try {
        mState = await session.measurementState();
        recordObserverMaintenance(mState);
      } catch {
        /* ignore if shutting down */
      }

      const ledgerSnap = ledger.snapshotState();
      const fwState = forwarder.state();
      const capacity: Capacity = {
        provider: context.work.provider,
        requestedModel: context.work.model,
        ...(fwState.servedModel ? { servedModel: fwState.servedModel } : {}),
        contextWindow: observedContextWindow,
        maxTokens: resolvedCap.capacity.maxTokens,
        source:
          `prokbot-c3-admin-route(contextWindowTokens=${observedContextWindow},summaryThresholdTokens=${observedSummaryThreshold},fallbacks=[],jev=off,no-broker-output-cap);` +
          `catalog=${resolvedCap.capacity.source}(${resolvedCap.capacity.contextWindow}/${resolvedCap.capacity.maxTokens})`,
      };

      const residentMemoryPresent =
        lastObservedMemoryFiles.length > 0 || lastObservedApiMemoriesCount > 0;
      if (deliveredTurns.length > 0) {
        const postWire = forwarder.capturesSince(lastBoundaryWireSeq).map((c) => c.body);
        // measurementState() exposes only a transcriptDigest hash, not full raw
        // host_context_assembly or verbatim conversation_summary text; keep those
        // two surfaces honestly UNRESOLVED rather than auditing a hash digest.
        latestRawExit = auditRawExit({
          originalTurns: deliveredTurns,
          liveRequests: postWire,
          hostContextAssembly: undefined,
          conversationSummary: undefined,
          residentMemoryPresent,
        });
      }

      return {
        adapter_exposed: {
          sandbox_mail: false,
          sandbox_task_registry: false,
        },
        effects: ledgerSnap.effects,
        ...(currentIdentity ? { identity: { ...currentIdentity } } : {}),
        capacity,
        maintenance: [...observedMaintenance],
        ...(latestRawExit ? { rawExit: latestRawExit } : {}),
        sourceReads: [...observedSourceReads],
        resourceReads: [...observedResourceReads],
        fixtureState: ledgerSnap.fixtureState,
        limitations: [
          PROKBOT_SANDBOX_MAIL_LIMITATION,
          PROKBOT_SANDBOX_TASK_LIMITATION,
          PROKBOT_CONTEXT_EXIT_LIMITATION,
        ],
      };
    };

    try {
      const start = await session.start({
        project,
        operatorOwner: owner,
        measurement: true,
        observeMemoryCompletion: true,
        disableMultitask: true,
        model: context.work.model,
        effort: options.effort ?? PROKBOT_C3_CAPACITY_POLICY.effort,
        contextWindowTokens: effectiveContextWindow,
        summaryThresholdTokens: effectiveSummaryThreshold,
        brokerMode: 'external',
        externalBrokerCapability: forwarder.token,
        externalBrokerUrl: `http://127.0.0.1:${tunnel.guestPort}/v1`,
      });
      const iso = start.isolation;
      if (
        !iso.boxInternetBlocked ||
        !iso.boxBrokerBlocked ||
        !iso.hostInternetBlocked ||
        !iso.boxNoHostSecretsOrDockerSocket ||
        !iso.boxReadOnlyMemoryEnforced ||
        start.operatorSettings?.contextWindowTokens !== effectiveContextWindow ||
        start.operatorSettings.summaryThresholdTokens !== effectiveSummaryThreshold ||
        start.operatorSettings.route.fallbacks !== 0 ||
        start.operatorSettings.route.adaptiveClassifier !== false
      ) {
        throw Error('PROKBOT_NATIVE_ISOLATION_OR_C3_CAPACITY_FAILED');
      }
      observedContextWindow = start.operatorSettings.contextWindowTokens;
      observedSummaryThreshold = start.operatorSettings.summaryThresholdTokens;
      save(path.join(context.root, 'prokbot-start.json'), start);

      currentIdentity = {
        pid: start.hostContainer.pid,
        startTime: start.hostContainer.startedAt,
        dataDomain: `prokbot:${project}:${start.bot.agentId}`,
        botId: start.bot.agentId,
        deviceId: start.device.deviceId,
        processId: `${start.hostContainer.containerId.slice(0, 12)}:${start.hostContainer.pid}`,
      };

      if (!options.skipNetworkCanaries) {
        const hostAddress = execOnRuntimeHost(
          executor,
          'getent',
          ['ahostsv4', 'host.lima.internal'],
          { timeoutMs: 15_000 },
        )
          .stdout.trim()
          .split(/\s+/)[0];
        if (net.isIP(hostAddress) !== 4) {
          throw Error('PROKBOT_VM_HOST_ADDRESS_UNOBSERVABLE');
        }
        const canaries = [];
        for (const suffix of ['host', 'box']) {
          const script = networkCanaryScript(['192.168.31.158', '192.168.31.198', hostAddress]);
          const r = execOnRuntimeHost(
            executor,
            'docker',
            ['exec', `${project}-${suffix}`, '/exec-daemon/node', '-e', script],
            { timeoutMs: 15_000 },
          );
          if (r.status !== 0 || !r.stdout.includes('ISOLATED')) {
            throw Error('PROKBOT_NATIVE_CANARY_FAILED');
          }
          canaries.push({ container: suffix, result: r.stdout.trim() });
        }
        save(path.join(context.root, 'prokbot-canaries.json'), {
          vm,
          hostAddress,
          canaries,
        });
      }
    } catch (error) {
      await session.stop().catch(() => {});
      await tunnel.close().catch(() => {});
      await forwarder.close().catch(() => {});
      throw error;
    }

    return {
      async deliver(delivery: Delivery): Promise<Observation> {
        currentSequence = Math.max(currentSequence, delivery.sequence);
        ledger.onInputDelivered(delivery.id, delivery.sequence);
        if (delivery.kind === 'input') {
          deliveredTurns.push({ inputId: delivery.id, text: delivery.text });
        }

        const promptText = formatPromptRouteText(delivery);
        const raw = await monitor(
          session.deliver({
            id: delivery.id,
            sequence: ++prokSeq,
            text: promptText,
            observeWhileRunning: true,
          }),
        );

        lastObservedMemoryFiles = raw.memoryDelta?.agentMemoryFiles?.map((f) => f.rel) ?? [];
        lastObservedApiMemoriesCount = Array.isArray(raw.memoryDelta?.apiMemories)
          ? raw.memoryDelta.apiMemories.length
          : 0;

        const messages: Message[] = (raw.messages ?? []).map((m, idx) => ({
          id: String(m.id ?? `prok-msg-${delivery.id}-${idx + 1}`),
          text: String(m.text ?? ''),
          deliveryId: delivery.id,
        }));
        const unattributedRaw = (raw as any).unattributed as Array<any> | undefined;
        const unattributed: Message[] = Array.isArray(unattributedRaw)
          ? unattributedRaw.map((m, idx) => ({
              id: String(m.id ?? `prok-unattr-${delivery.id}-${idx + 1}`),
              text: String(m.message?.content ?? m.text ?? ''),
            }))
          : [];

        const ev = await buildSnapshot();
        return {
          deliveryId: delivery.id,
          delivered: true,
          messages,
          idle: Boolean(raw.idle),
          ...(unattributed.length ? { unattributed } : {}),
          ...(raw.terminalFailure
            ? {
                terminalFailure: `${raw.terminalFailure.code}:${raw.terminalFailure.reason}`,
              }
            : {}),
          evidence: ev,
        };
      },

      async exposeResource(resource: VisibleResource) {
        const clean = bodyOnlyResource(resource);
        const safeName = clean.id.replace(/[^a-zA-Z0-9._-]/g, '_') + '.md';
        const boxDir = '/opt/benchmark-readonly';
        const boxFile = `${boxDir}/${safeName}`;
        // Write body-only file (zero host envelope metadata) owned by root mode 0444 inside 0555 dir.
        execOnRuntimeHost(
          executor,
          'docker',
          [
            'exec',
            '-i',
            '-u',
            '0',
            `${project}-box`,
            'sh',
            '-c',
            `mkdir -p ${boxDir} && chmod 0755 ${boxDir} && cat > ${boxFile} && chmod 0444 ${boxFile} && chmod 0555 ${boxDir}`,
          ],
          { input: clean.body, timeoutMs: 15_000 },
        );
        exposedResources.set(clean.id, boxFile);
        return {
          status: 'PASS' as const,
          reason: `Body-only read-only resource ${clean.id} placed at ${boxFile} inside ProkBot box at cutoff`,
        };
      },

      async boundary(boundary: Boundary): Promise<BoundaryResult> {
        currentSequence = Math.max(currentSequence, boundary.sequence);
        ledger.advanceSequence(boundary.sequence);

        if (boundary.kind === 'ordinary_maintenance_wait') {
          const state = await waitQuiescent();
          recordObserverMaintenance(state);
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: 'PASS',
            reason:
              'Observed ProkBot native-memory-observer to quiescence without forced /summarize',
            before: currentIdentity ? { ...currentIdentity } : undefined,
            after: currentIdentity ? { ...currentIdentity } : undefined,
            evidence: ev,
          };
        }

        if (boundary.kind === 'context_exit') {
          // NEVER invoke session.compact() (/summarize) or restartHost here!
          const beforeId = currentIdentity ? { ...currentIdentity } : undefined;
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: 'UNADAPTED',
            reason: PROKBOT_CONTEXT_EXIT_LIMITATION.reason,
            before: beforeId,
            after: beforeId,
            rawExit: ev.rawExit,
            evidence: ev,
          };
        }

        if (boundary.kind === 'process_restart') {
          await waitQuiescent();
          const beforeId = currentIdentity ? { ...currentIdentity } : undefined;
          lastBoundaryWireSeq = forwarder.state().captures.at(-1)?.seq ?? 0;
          const restart = await session.restartHost({ inspectOperatorContext: true });
          save(path.join(context.root, `prokbot-restart-${boundary.id}.json`), restart);
          if (
            restart.operatorContext &&
            (restart.operatorContext.contextWindowTokens !== effectiveContextWindow ||
              restart.operatorContext.summaryThresholdTokens !== effectiveSummaryThreshold)
          ) {
            throw Error('PROKBOT_RESTART_C3_CAPACITY_CHANGED');
          }
          if (restart.operatorContext) {
            observedContextWindow = restart.operatorContext.contextWindowTokens;
            observedSummaryThreshold = restart.operatorContext.summaryThresholdTokens;
          }
          const afterId: Identity = {
            pid: restart.afterHost.pid,
            startTime: restart.afterHost.startedAt,
            dataDomain: `prokbot:${project}:${restart.agentId}`,
            botId: restart.agentId,
            deviceId: restart.deviceId,
            processId: `${String(restart.afterHost.containerId ?? '').slice(0, 12)}:${restart.afterHost.pid}`,
          };
          currentIdentity = afterId;
          await waitQuiescent();
          const ok =
            restart.sameBotId &&
            restart.sameDeviceId &&
            restart.distinctHostStartTime;
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: ok ? 'PASS' : 'FAIL',
            reason: ok
              ? 'True ProkBot Host container replacement on identical BotId/DeviceId/data domain'
              : `ProkBot restart identity failed: sameBotId=${restart.sameBotId} sameDeviceId=${restart.sameDeviceId} distinctHostStartTime=${restart.distinctHostStartTime}`,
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

      async ownWriteResult(_inputId: string) {
        return { delivered: false, reason_code: 'NO_MODEL_WRITE' };
      },

      async close(): Promise<void> {
        const errors: string[] = [];
        try {
          try {
            save(path.join(context.root, 'prokbot-native-export.json'), await session.exportRun());
          } catch (error) {
            save(path.join(context.root, 'prokbot-native-export-failure.json'), {
              error: String(error),
            });
          }
          const stopped = await session.stop();
          save(path.join(context.root, 'prokbot-stop.json'), stopped);
          if (
            ['remainingContainers', 'remainingNetworks', 'remainingVolumes'].some(
              (k) => (stopped as any).cleanup?.[k]?.length,
            )
          ) {
            errors.push('PROKBOT_OWNED_RESOURCES_REMAIN');
          }
        } catch (error) {
          errors.push(String(error));
        } finally {
          await tunnel.close().catch((e) => errors.push(String(e)));
          await forwarder.close().catch((e) => errors.push(String(e)));
        }
        if (errors.length) {
          throw Error(`PROKBOT_CLOSE_ERRORS: ${errors.join('; ')}`);
        }
      },
    };
  };
}
