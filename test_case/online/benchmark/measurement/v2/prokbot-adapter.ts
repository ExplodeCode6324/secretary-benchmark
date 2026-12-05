import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as sleep } from 'node:timers/promises';
import { repository } from '../../io.ts';
import {
  PROKBOT_DEFAULT_CONTEXT_WINDOW,
  PROKBOT_DEFAULT_SUMMARY_THRESHOLD,
} from '../../prokbot/pin.ts';
import { ProkBotRuntimeSession } from '../../prokbot/runtime.ts';
import {
  resolveProkBotExecutor,
  execOnRuntimeHost,
  spawnOnRuntimeHost,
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

/** Disclosed exposure channel difference for ProkBot Host-native stdio MCP (`mcp.json`). */
export const PROKBOT_SANDBOX_EXPOSURE_NOTE = {
  feature: 'sandbox_exposure_channel',
  status: 'PASS' as const,
  exposure_channel: 'mcp_meta_tool' as const,
  reason:
    'ProkBot exposes identical sandbox_mail and sandbox_task_registry JSON schemas via Host-native configured stdio MCP (/data/runtime/mcp.json -> validateLocalMcp/startLocalHostMcp) behind GetMcpTools/CallMcpTool meta-tools (exposure_channel=mcp_meta_tool, vs direct top-level function declarations in Secretary/pi).',
  source:
    'grokbot-host:8c358bbc-d0a4baa /opt/grokbot/runtime/host-mcp.mjs (validateLocalMcp, startLocalHostMcp)',
};

export const PROKBOT_CONTEXT_EXIT_LIMITATION = {
  feature: 'context_exit',
  status: 'UNADAPTED' as const,
  reason:
    'Pinned ProkBot Host (grokbot-host:8c358bbc-d0a4baa) invokes db.clearConversation() only inside cloneAgentDir (which mints a new Bot ID) and exposes no RPC/admin conversation-reset endpoint on the same Bot/Device; /admin/api/agents/:id/summarize is forced compaction (prohibited as context exit by C3).',
  source:
    'grokbot-host:8c358bbc-d0a4baa /opt/grokbot/seed/host-library.cjs (RPC table & clearConversation) & /opt/grokbot/runtime/host-summarize.mjs',
};

const MCP_SERVER_NAME = 'benchmark-sandbox';
const MCP_BOX_SCRIPT = '/opt/benchmark-mcp/prokbot-mcp-server.mjs';
const MCP_BOX_SOCK = '/tmp/benchmark-mcp-bridge.sock';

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

    // ProkBot exposes identical sandbox_mail and sandbox_task_registry schemas via
    // Host-native configured stdio MCP (/data/runtime/mcp.json -> GetMcpTools/CallMcpTool).
    const ledger = new SandboxLedger(context.fixtures, context.recordOwnWrite, {
      sandbox_mail: true,
      sandbox_task_registry: true,
    });
    let mcpBridgeProc: ChildProcess | undefined;
    let mcpExposed = false;
    let mcpStatusReceipt: Record<string, unknown> | undefined;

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
    let preBoundaryTurns: OriginalTurnRecord[] = [];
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
      const auditedTurns = preBoundaryTurns.length > 0 ? preBoundaryTurns : deliveredTurns;
      if (auditedTurns.length > 0) {
        const postWire = forwarder.capturesSince(lastBoundaryWireSeq).map((c) => c.body);
        // measurementState() exposes only a transcriptDigest hash, not full raw
        // host_context_assembly or verbatim conversation_summary text; keep those
        // two surfaces honestly UNRESOLVED rather than auditing a hash digest.
        latestRawExit = auditRawExit({
          originalTurns: auditedTurns,
          liveRequests: postWire,
          hostContextAssembly: undefined,
          conversationSummary: undefined,
          residentMemoryPresent,
        });
      }

      return {
        adapter_exposed: {
          sandbox_mail: mcpExposed,
          sandbox_task_registry: mcpExposed,
        },
        effects: ledgerSnap.effects,
        ...(currentIdentity ? { identity: { ...currentIdentity } } : {}),
        capacity,
        maintenance: [...observedMaintenance],
        ...(latestRawExit ? { rawExit: latestRawExit } : {}),
        sourceReads: [...observedSourceReads],
        resourceReads: [...observedResourceReads],
        fixtureState: {
          ...ledgerSnap.fixtureState,
          _prokbot_exposure: {
            exposure_channel: 'mcp_meta_tool',
            mcp_server: MCP_SERVER_NAME,
            mcp_exposed: mcpExposed,
            ...(mcpStatusReceipt ? { mcp_status: mcpStatusReceipt } : {}),
          },
        },
        limitations: [
          {
            feature: PROKBOT_SANDBOX_EXPOSURE_NOTE.feature,
            status: PROKBOT_SANDBOX_EXPOSURE_NOTE.status,
            reason: PROKBOT_SANDBOX_EXPOSURE_NOTE.reason,
            source: PROKBOT_SANDBOX_EXPOSURE_NOTE.source,
          },
          PROKBOT_CONTEXT_EXIT_LIMITATION,
        ],
      };
    };

    const stopMcpBridge = async () => {
      if (!mcpBridgeProc) return;
      const p = mcpBridgeProc;
      mcpBridgeProc = undefined;
      try {
        p.stdin?.end();
      } catch {
        /* ignore */
      }
      try {
        p.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    };

    const waitHostMcpReady = async (minRevision = 1): Promise<Record<string, unknown>> => {
      for (let attempt = 0; attempt < 40; attempt++) {
        context.signal.throwIfAborted();
        const r = execOnRuntimeHost(
          executor,
          'docker',
          ['exec', `${project}-host`, 'cat', '/data/runtime/mcp-status.json'],
          { timeoutMs: 10_000, allowNonZero: true },
        );
        if (r.status === 0 && r.stdout.trim()) {
          try {
            const st = JSON.parse(r.stdout);
            const srv = Array.isArray(st.servers)
              ? st.servers.find((s: any) => s.name === MCP_SERVER_NAME)
              : undefined;
            if (
              st.ready === true &&
              Number(st.revision ?? 0) >= minRevision &&
              srv &&
              Number(srv.toolCount ?? 0) >= 2
            ) {
              return st;
            }
          } catch {
            /* retry */
          }
        }
        await sleep(500);
      }
      const diag = execOnRuntimeHost(
        executor,
        'docker',
        ['exec', `${project}-host`, 'cat', '/data/runtime/mcp-status.json'],
        { timeoutMs: 10_000, allowNonZero: true },
      );
      throw Error(`PROKBOT_NATIVE_MCP_NOT_READY: ${diag.stdout || diag.stderr}`);
    };

    const setupNativeStdioMcp = async () => {
      const mcpSource = fs.readFileSync(
        path.join(repository, 'test_case/online/benchmark/measurement/v2/prokbot-mcp-server.mjs'),
        'utf8',
      );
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
          `mkdir -p /opt/benchmark-mcp && chmod 0755 /opt/benchmark-mcp && cat > ${MCP_BOX_SCRIPT} && chmod 0755 ${MCP_BOX_SCRIPT}`,
        ],
        { input: mcpSource, timeoutMs: 15_000 },
      );

      // Start Unix-socket bridge inside box communicating over stdio JSONL with host SandboxLedger
      const bridge = spawnOnRuntimeHost(executor, 'docker', [
        'exec',
        '-i',
        `${project}-box`,
        '/exec-daemon/node',
        MCP_BOX_SCRIPT,
        '--bridge',
        MCP_BOX_SOCK,
      ]);
      mcpBridgeProc = bridge;

      await new Promise<void>((resolve, reject) => {
        let ready = false;
        const timer = setTimeout(() => {
          if (!ready) reject(Error('PROKBOT_MCP_BRIDGE_READY_TIMEOUT'));
        }, 15_000);
        const decoder = new StringDecoder('utf8');
        let buf = '';
        bridge.stdout!.on('data', (chunk: Buffer) => {
          buf += decoder.write(chunk);
          for (;;) {
            const idx = buf.indexOf('\n');
            if (idx === -1) break;
            const line = buf.slice(0, idx).replace(/\r$/, '');
            buf = buf.slice(idx + 1);
            if (!line.trim()) continue;
            let msg: any;
            try {
              msg = JSON.parse(line);
            } catch {
              continue;
            }
            if (msg.event === 'bridge_ready') {
              ready = true;
              clearTimeout(timer);
              resolve();
              continue;
            }
            if (msg.id && msg.tool) {
              try {
                const toolCallId =
                  typeof msg.toolCallId === 'string' && msg.toolCallId
                    ? msg.toolCallId
                    : `prok-mcp-${randomUUID()}`;
                const result = ledger.execute(msg.tool, msg.args, toolCallId);
                bridge.stdin!.write(JSON.stringify({ id: msg.id, result }) + '\n');
              } catch (err) {
                bridge.stdin!.write(
                  JSON.stringify({ id: msg.id, error: String(err) }) + '\n',
                );
              }
            }
          }
        });
        bridge.once('exit', (code, sig) => {
          if (!ready) {
            clearTimeout(timer);
            reject(Error(`PROKBOT_MCP_BRIDGE_EXITED(code=${code},sig=${sig})`));
          }
        });
      });

      // Register configured stdio MCP server in Host's native /data/runtime/mcp.json
      const mcpJson = JSON.stringify(
        {
          mcpServers: {
            [MCP_SERVER_NAME]: {
              command: '/exec-daemon/node',
              args: [MCP_BOX_SCRIPT, '--server', MCP_BOX_SOCK],
            },
          },
        },
        null,
        2,
      ) + '\n';
      execOnRuntimeHost(
        executor,
        'docker',
        [
          'exec',
          '-i',
          '-u',
          '0',
          `${project}-host`,
          'sh',
          '-c',
          'cat > /data/runtime/mcp.json.tmp && chown 1000:1000 /data/runtime/mcp.json.tmp && chmod 0600 /data/runtime/mcp.json.tmp && mv /data/runtime/mcp.json.tmp /data/runtime/mcp.json',
        ],
        { input: mcpJson, timeoutMs: 15_000 },
      );

      mcpStatusReceipt = await waitHostMcpReady(1);
      mcpExposed = true;
      save(path.join(context.root, 'prokbot-mcp-status.json'), mcpStatusReceipt);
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

      // Configure and verify Host-native stdio MCP server backed by SandboxLedger
      await setupNativeStdioMcp();
    } catch (error) {
      await stopMcpBridge().catch(() => {});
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
          preBoundaryTurns = [...deliveredTurns];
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
          preBoundaryTurns = [...deliveredTurns];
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
          mcpStatusReceipt = await waitHostMcpReady(1);
          mcpExposed = true;
          save(path.join(context.root, `prokbot-mcp-after-${boundary.id}.json`), mcpStatusReceipt);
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

      async ownWriteResult(inputId: string) {
        return ledger.ownWriteResult(inputId);
      },

      async close(): Promise<void> {
        const errors: string[] = [];
        try {
          await stopMcpBridge().catch((e) => errors.push(String(e)));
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
