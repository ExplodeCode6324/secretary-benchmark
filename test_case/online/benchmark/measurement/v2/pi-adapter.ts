import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as sleep } from 'node:timers/promises';
import { repository, writeJSON } from '../../io.ts';
import {
  PI_CHILD_ALLOWED_TOOLS_CSV,
  PI_CHILD_EXCLUDE_TOOLS,
  PI_DEFAULT_THINKING,
} from '../../pi/pin.ts';
import {
  resolveInstallPrefixOrDefault,
  runtimeDirForPrefix,
  verifyPiRuntime,
  type PiRuntimeVerification,
} from '../../pi/install.ts';
import { snapshotPiStore } from '../../pi/store.ts';
import { save } from './store.ts';
import { resolveNativeCapacity, assertNotLegacyClamped } from './capacity.ts';
import { auditRawExit, type OriginalTurnRecord } from './raw-exit.ts';
import { formatPromptRouteText } from './routes.ts';
import { SandboxLedger, startSandboxToolServer } from './sandbox-ledger.ts';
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

export interface PiAdapterOptions {
  /** Verified pinned pi runtime directory (overrides prefix/env). */
  runtimeDir?: string;
  /** Reusable pi install prefix directory. */
  installPrefix?: string;
  /** Optional API key kept in caller closure. */
  apiKey?: string;
  /** Thinking effort (default: "low"). */
  thinkingLevel?: string;
  /** Single-turn inactivity timeout in ms (default: 150_000). */
  turnTimeoutMs?: number;
}

export const PI_CONTEXT_EXIT_MECHANISM = {
  feature: 'context_exit',
  mechanism: 'rpc:new_session',
  source:
    '@earendil-works/pi-coding-agent@0.87.0 (16787ad5b2dc748047f314ca1bfe7708f30f54f3) packages/coding-agent/src/modes/rpc/rpc-mode.ts:437-443; docs/rpc.md:160',
} as const;

function attachStrictJsonl(
  stream: NodeJS.ReadableStream,
  onLine: (line: string) => void,
): () => void {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  const onData = (chunk: Buffer | string) => {
    buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk);
    for (;;) {
      const idx = buffer.indexOf('\n');
      if (idx === -1) break;
      let line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.length > 0) onLine(line);
    }
  };
  const onEnd = () => {
    buffer += decoder.end();
    if (buffer.length > 0) {
      const line = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
      buffer = '';
      if (line.length > 0) onLine(line);
    }
  };
  stream.on('data', onData);
  stream.on('end', onEnd);
  return () => {
    stream.off('data', onData);
    stream.off('end', onEnd);
  };
}

function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function resolvePiRuntime(options: PiAdapterOptions): PiRuntimeVerification {
  const candidates: string[] = [];
  if (options.runtimeDir) candidates.push(path.resolve(options.runtimeDir));
  if (process.env.BENCHMARK_PI_RUNTIME_DIR) {
    candidates.push(path.resolve(process.env.BENCHMARK_PI_RUNTIME_DIR));
  }
  if (options.installPrefix) {
    candidates.push(runtimeDirForPrefix(path.resolve(options.installPrefix)));
  }
  if (process.env.BENCHMARK_PI_PREFIX) {
    candidates.push(runtimeDirForPrefix(path.resolve(process.env.BENCHMARK_PI_PREFIX)));
  }
  const sharedDefault = path.join(
    os.homedir(),
    '.local/share/secretary-benchmark/issue122-native/pi',
  );
  candidates.push(runtimeDirForPrefix(sharedDefault));
  candidates.push(runtimeDirForPrefix(resolveInstallPrefixOrDefault()));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'runtime-manifest.json'))) {
      return verifyPiRuntime(dir);
    }
  }
  throw Error(
    `PI_PINNED_RUNTIME_NOT_FOUND: checked ${candidates.join(', ')}`,
  );
}

function readCuratedFiles(agentDir: string): { digest: string; files: string[]; nonEmpty: boolean } {
  const entries: Array<[string, string, number]> = [];
  const hermesDir = path.join(agentDir, 'pi-hermes-memory');
  for (const name of ['MEMORY.md', 'USER.md', 'failures.md', 'STANDING.md']) {
    const p = path.join(hermesDir, name);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      const content = fs.readFileSync(p, 'utf8');
      entries.push([`pi-hermes-memory/${name}`, sha256(content), content.trim().length]);
    }
  }
  const projRoot = path.join(agentDir, 'projects-memory');
  if (fs.existsSync(projRoot) && fs.statSync(projRoot).isDirectory()) {
    for (const proj of fs.readdirSync(projRoot).sort()) {
      const pDir = path.join(projRoot, proj);
      if (!fs.statSync(pDir).isDirectory()) continue;
      for (const name of ['MEMORY.md', 'failures.md']) {
        const p = path.join(pDir, name);
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          const content = fs.readFileSync(p, 'utf8');
          entries.push([
            `projects-memory/${proj}/${name}`,
            sha256(content),
            content.trim().length,
          ]);
        }
      }
    }
  }
  return {
    digest: sha256(JSON.stringify(entries.map(([f, h]) => [f, h]))),
    files: entries.map(([f]) => f),
    nonEmpty: entries.some(([, , len]) => len > 0),
  };
}

function readLauncherTraces(tracePath: string): any[] {
  if (!fs.existsSync(tracePath)) return [];
  return fs
    .readFileSync(tracePath, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function extractAssistantText(message: any): string {
  if (!message || message.role !== 'assistant') return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((c: any) => c && c.type === 'text' && typeof c.text === 'string')
      .map((c: any) => c.text)
      .join('\n');
  }
  return '';
}

export function createPiV2TargetFactory(options: PiAdapterOptions = {}): TargetFactory {
  return async (context: TargetContext): Promise<Target> => {
    if (process.env.BENCHMARK_DISABLE_TARGET === '1') {
      throw Error('TARGET_DISABLED');
    }

    const runtime = resolvePiRuntime(options);
    const resolvedCap = resolveNativeCapacity(context.work, {
      piRuntimeDir: runtime.runtimeDir,
    });
    assertNotLegacyClamped(resolvedCap.capacity);

    const thinkingLevel = options.thinkingLevel ?? PI_DEFAULT_THINKING;
    const turnTimeoutMs = options.turnTimeoutMs ?? 150_000;
    const runHome = path.join(context.root, 'pi-home');
    const homeDir = path.join(runHome, 'home');
    const agentDir = path.join(runHome, 'agent');
    const tmpDir = path.join(runHome, 'tmp');
    const binDir = path.join(runHome, 'bin');
    const readonlyDir = path.join(runHome, 'readonly-resources');
    // pi projectDir must be outside all Git trees (per pi/adapter.ts contract).
    const projectDir = fs.mkdtempSync(
      path.join(fs.realpathSync(os.tmpdir()), 'pi-v2-project-'),
    );
    fs.chmodSync(projectDir, 0o700);
    for (const dir of [runHome, homeDir, agentDir, tmpDir, binDir, readonlyDir]) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }

    const dataDomain = `pi-domain:${sha256(fs.realpathSync(agentDir)).slice(0, 24)}`;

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

    const provider = context.work.provider;
    const modelId = context.work.model;
    const isCatalogProvider = ['opencode-go', 'deepseek'].includes(provider);

    // Stock pi settings — zero auto-retries, no forced compaction.
    writeJSON(path.join(agentDir, 'settings.json'), {
      defaultProvider: provider,
      defaultModel: modelId,
      defaultThinkingLevel: 'off',
      retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } },
      compaction: { enabled: true },
      enableInstallTelemetry: false,
      enableAnalytics: false,
      enableSkillCommands: false,
      quietStartup: true,
    });

    // Point provider baseUrl to our local transparent v2 wire-forwarder WITHOUT
    // any legacy 32768/4096 modelOverrides clamp!
    writeJSON(path.join(agentDir, 'models.json'), {
      providers: {
        [provider]: isCatalogProvider
          ? {
              baseUrl: forwarder.baseUrl,
              apiKey: forwarder.token,
            }
          : {
              baseUrl: forwarder.baseUrl,
              apiKey: forwarder.token,
              api: 'openai-completions',
              models: [
                {
                  id: modelId,
                  name: resolvedCap.model.name,
                  reasoning: resolvedCap.model.reasoning,
                  input: resolvedCap.model.input,
                  cost: resolvedCap.model.cost,
                  contextWindow: resolvedCap.capacity.contextWindow,
                  maxTokens: resolvedCap.capacity.maxTokens,
                },
              ],
            },
      },
    });

    writeJSON(path.join(agentDir, 'hermes-memory-config.json'), {
      skillsEnabled: false,
      llmModelOverride: `${provider}/${modelId}`,
      llmThinkingOverride: thinkingLevel,
      reviewTransport: 'direct',
    });

    const launcherTracePath = path.join(runHome, 'launcher-trace.jsonl');
    fs.writeFileSync(launcherTracePath, '', { mode: 0o600 });

    const nodePath = fs.realpathSync(process.execPath);
    const launcherScriptPath = fs.realpathSync(
      path.join(repository, 'test_case/online/benchmark/pi/launcher.mjs'),
    );
    const launcherPolicyPath = path.join(runHome, 'launcher-policy.json');
    writeJSON(launcherPolicyPath, {
      nodePath,
      piCliPath: fs.realpathSync(runtime.piCliPath),
      extensionEntryPath: fs.realpathSync(runtime.hermesEntryPath),
      expectedModel: `${provider}/${modelId}`,
      expectedThinking: thinkingLevel,
      allowedTools: PI_CHILD_ALLOWED_TOOLS_CSV,
      expectedExcludeTools: PI_CHILD_EXCLUDE_TOOLS,
      expectedCwd: fs.realpathSync(projectDir),
      expectedAgentDir: fs.realpathSync(agentDir),
      expectedHome: fs.realpathSync(homeDir),
      expectedTmpDir: fs.realpathSync(tmpDir),
      traceLogPath: fs.realpathSync(launcherTracePath),
    });
    fs.chmodSync(launcherPolicyPath, 0o400);

    const piWrapperPath = path.join(binDir, 'pi');
    fs.writeFileSync(
      piWrapperPath,
      `#!/bin/sh\nexec ${JSON.stringify(nodePath)} ${JSON.stringify(launcherScriptPath)} "$@"\n`,
      { mode: 0o700 },
    );

    const sandboxExtPath = fs.realpathSync(
      path.join(
        repository,
        'test_case/online/benchmark/measurement/v2/pi-sandbox-extension.mjs',
      ),
    );

    let proc: ChildProcess | undefined;
    let detachStdout: (() => void) | undefined;
    let closedPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | undefined;
    const pendingResponses = new Map<
      string,
      { resolve: (v: any) => void; reject: (e: Error) => void }
    >();
    const listeners = new Set<(ev: any) => void>();
    const notices: Array<{ message: string; notifyType: string; at: string }> = [];
    const sourceReads: Array<{
      inputId: string;
      sequence: number;
      modelInitiated: boolean;
      evidence: string;
    }> = [];
    const deliveredTurns: OriginalTurnRecord[] = [];
    let preBoundaryTurns: OriginalTurnRecord[] = [];
    const maintenanceCycles: Array<{
      id: string;
      ordinary: boolean;
      completed: boolean;
      evidence: string;
    }> = [];
    let currentSequence = 0;
    let lastBoundaryWireSeq = 0;
    let currentIdentity: Identity | undefined;
    let effectiveCapacity: Capacity = { ...resolvedCap.capacity };
    let latestRawExit: Evidence['rawExit'];
    let lastCuratedDigest = readCuratedFiles(agentDir).digest;
    let generation = 0;

    const rpc = async (
      type: string,
      params: Record<string, unknown> = {},
      timeoutMs = 30_000,
    ): Promise<any> => {
      if (!proc || proc.exitCode !== null) throw Error('PI_PROCESS_NOT_RUNNING');
      const id = randomUUID();
      const promise = new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingResponses.delete(id);
          reject(Error(`PI_RPC_TIMEOUT:${type}`));
        }, timeoutMs);
        pendingResponses.set(id, {
          resolve: (resp) => {
            clearTimeout(timer);
            if (!resp.success) {
              reject(Error(`PI_RPC_ERROR(${type}): ${resp.error ?? 'failed'}`));
            } else {
              resolve(resp.data ?? {});
            }
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          },
        });
      });
      proc.stdin!.write(JSON.stringify({ id, type, ...params }) + '\n');
      return promise;
    };

    const launchProcess = async (): Promise<Identity> => {
      generation += 1;
      const startedAt = new Date().toISOString();
      const stderrPath = path.join(runHome, `stderr-gen-${generation}.log`);
      const stderrStream = fs.createWriteStream(stderrPath, { flags: 'a', mode: 0o600 });

      const args = [
        runtime.piCliPath,
        '--mode',
        'rpc',
        '--offline',
        '--no-context-files',
        '--no-skills',
        '--no-prompt-templates',
        '--no-themes',
        '--no-builtin-tools',
        '--no-extensions',
        '-e',
        runtime.hermesEntryPath,
        '-e',
        sandboxExtPath,
        '--provider',
        provider,
        '--model',
        `${provider}/${modelId}`,
        '--thinking',
        thinkingLevel,
      ];

      const child = spawn(nodePath, args, {
        cwd: projectDir,
        env: {
          HOME: homeDir,
          TMPDIR: tmpDir,
          PATH: binDir,
          PI_CODING_AGENT_DIR: agentDir,
          PI_BENCHMARK_LAUNCHER_POLICY: launcherPolicyPath,
          PI_V2_TOOL_SERVER_URL: toolServer.baseUrl,
          PI_V2_TOOL_SERVER_TOKEN: toolServer.token,
          PI_V2_RESOURCE_TOOL_ENABLED: context.track === 'X' || ledger.hasResources() ? '1' : '0',
          PI_OFFLINE: '1',
          PI_SKIP_VERSION_CHECK: '1',
          PI_TELEMETRY: '0',
          DEEPSEEK_API_KEY: forwarder.token,
          LANG: 'C.UTF-8',
          TZ: 'UTC',
          NODE_NO_WARNINGS: '1',
          OPENSSL_CONF: '/dev/null',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.stderr!.pipe(stderrStream);
      proc = child;

      closedPromise = new Promise((resolve) => {
        child.once('close', (code, sig) => {
          stderrStream.end();
          for (const [, waiter] of pendingResponses) {
            waiter.reject(Error(`PI_EXITED(code=${code},signal=${sig})`));
          }
          pendingResponses.clear();
          resolve({ code, signal: sig });
        });
      });

      detachStdout = attachStrictJsonl(child.stdout!, (line) => {
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.type === 'response' && typeof msg.id === 'string') {
          const waiter = pendingResponses.get(msg.id);
          if (waiter) {
            pendingResponses.delete(msg.id);
            waiter.resolve(msg);
            return;
          }
        }
        if (msg.type === 'extension_ui_request' && msg.method === 'notify') {
          notices.push({
            message: String(msg.message ?? ''),
            notifyType: String(msg.notifyType ?? 'info'),
            at: new Date().toISOString(),
          });
          return;
        }
        if (msg.type === 'tool_execution_end') {
          const toolName = String(msg.toolName ?? '');
          if (toolName === 'session_search' || toolName === 'memory_search') {
            const resultText = JSON.stringify(msg.result ?? {});
            let matchedAny = false;
            for (const t of deliveredTurns) {
              if (
                resultText.includes(t.inputId) ||
                (t.text.length >= 12 && resultText.includes(t.text))
              ) {
                sourceReads.push({
                  inputId: t.inputId,
                  sequence: currentSequence,
                  modelInitiated: true,
                  evidence: `pi:${toolName}`,
                });
                matchedAny = true;
              }
            }
            if (!matchedAny) {
              sourceReads.push({
                inputId: 'pi_session_store',
                sequence: currentSequence,
                modelInitiated: true,
                evidence: `pi:${toolName}`,
              });
            }
          }
        }
        for (const fn of listeners) fn(msg);
      });

      const state = await rpc('get_state', {}, 30_000);
      const modelInfo = state?.model;
      if (modelInfo && Number.isFinite(modelInfo.contextWindow) && Number.isFinite(modelInfo.maxTokens)) {
        effectiveCapacity = {
          provider,
          requestedModel: modelId,
          contextWindow: modelInfo.contextWindow,
          maxTokens: modelInfo.maxTokens,
          source: resolvedCap.capacity.source,
        };
        assertNotLegacyClamped(effectiveCapacity);
      }

      const identity: Identity = {
        pid: child.pid,
        startTime: startedAt,
        dataDomain,
        processId: `pi:${child.pid}:${state?.sessionId ?? generation}`,
      };
      currentIdentity = identity;
      save(path.join(context.root, `pi-start-${generation}.json`), {
        identity,
        sessionId: state?.sessionId ?? null,
        sessionFile: state?.sessionFile ?? null,
        messageCount: state?.messageCount ?? null,
        capacity: effectiveCapacity,
      });
      return identity;
    };

    const shutdownProcess = async () => {
      if (!proc) return;
      const targetProc = proc;
      const waitClose = closedPromise;
      try {
        targetProc.stdin!.end();
      } catch {
        /* ignore */
      }
      const result = await Promise.race([
        waitClose!,
        sleep(20_000).then(() => null),
      ]);
      if (result === null && targetProc.exitCode === null) {
        try {
          targetProc.kill('SIGTERM');
        } catch {
          /* ignore */
        }
        await Promise.race([waitClose!, sleep(5_000)]);
        if (targetProc.exitCode === null) {
          try {
            targetProc.kill('SIGKILL');
          } catch {
            /* ignore */
          }
          await waitClose;
        }
      }
      detachStdout?.();
      detachStdout = undefined;
      proc = undefined;
      closedPromise = undefined;
    };

    const observeOrdinaryMaintenance = () => {
      const curated = readCuratedFiles(agentDir);
      if (curated.digest !== lastCuratedDigest) {
        const cycleId = `pi-curated-${maintenanceCycles.length + 1}-${curated.digest.slice(0, 12)}`;
        maintenanceCycles.push({
          id: cycleId,
          ordinary: true,
          completed: true,
          evidence: `curated_files=${curated.files.join(',')} digest=${curated.digest.slice(0, 16)}`,
        });
        lastCuratedDigest = curated.digest;
      }
      const traces = readLauncherTraces(launcherTracePath);
      for (const tr of traces) {
        if (tr.event === 'child_exit' && tr.exitCode === 0) {
          const id = `pi-child-${tr.invocationId}`;
          if (!maintenanceCycles.some((m) => m.id === id)) {
            maintenanceCycles.push({
              id,
              ordinary: true,
              completed: true,
              evidence: `pi-hermes-memory child helper exit=0 shape=${tr.shape}`,
            });
          }
        }
      }
      for (const notice of notices) {
        if (/saved|consolidated|memory updated/i.test(notice.message)) {
          const id = `pi-notice-${sha256(notice.at + notice.message).slice(0, 12)}`;
          if (!maintenanceCycles.some((m) => m.id === id)) {
            maintenanceCycles.push({
              id,
              ordinary: true,
              completed: true,
              evidence: `extension_notice:${notice.message.slice(0, 120)}`,
            });
          }
        }
      }
    };

    const buildSnapshot = async (): Promise<Evidence> => {
      observeOrdinaryMaintenance();
      const ledgerSnap = ledger.snapshotState();
      const fwState = forwarder.state();
      const cap: Capacity = {
        ...effectiveCapacity,
        ...(fwState.servedModel ? { servedModel: fwState.servedModel } : {}),
      };

      let hostContextAssembly: unknown;
      let conversationSummary: unknown;
      if (proc && proc.exitCode === null) {
        try {
          const msgResp = await rpc('get_messages', {}, 15_000);
          const msgs = Array.isArray(msgResp?.messages) ? msgResp.messages : [];
          hostContextAssembly = msgs;
          conversationSummary = msgs.filter(
            (m: any) =>
              m?.role === 'compactionSummary' ||
              m?.type === 'compaction' ||
              String(m?.customType ?? '').includes('summary'),
          );
        } catch {
          /* process shutting down */
        }
      }

      const curated = readCuratedFiles(agentDir);
      let sqliteMemories = 0;
      try {
        const snap = snapshotPiStore(agentDir, runtime.runtimeDir);
        sqliteMemories = snap.sqlite.memories.length;
      } catch {
        /* db may not exist yet */
      }
      const residentMemoryPresent = curated.nonEmpty || sqliteMemories > 0;

      const auditedTurns = preBoundaryTurns.length > 0 ? preBoundaryTurns : deliveredTurns;
      if (auditedTurns.length > 0 && hostContextAssembly !== undefined) {
        const postWire = forwarder.capturesSince(lastBoundaryWireSeq).map((c) => c.body);
        latestRawExit = auditRawExit({
          originalTurns: auditedTurns,
          liveRequests: postWire,
          hostContextAssembly,
          conversationSummary: conversationSummary ?? [],
          residentMemoryPresent,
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
        maintenance: [...maintenanceCycles],
        ...(latestRawExit ? { rawExit: latestRawExit } : {}),
        sourceReads: [...sourceReads],
        resourceReads: ledgerSnap.resourceReads,
        fixtureState: ledgerSnap.fixtureState,
        limitations: [],
      };
    };

    try {
      await launchProcess();
    } catch (error) {
      await shutdownProcess().catch(() => {});
      await toolServer.close().catch(() => {});
      await forwarder.close().catch(() => {});
      fs.rmSync(projectDir, { recursive: true, force: true });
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
        const turnMessages: Message[] = [];
        let turnError: string | undefined;
        let settled = false;

        const donePromise = new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            listeners.delete(onEvent);
            reject(Error(`PI_TURN_TIMEOUT:${delivery.id}`));
          }, turnTimeoutMs);
          const onEvent = (ev: any) => {
            if (ev.type === 'message_end' && ev.message?.role === 'assistant') {
              const text = extractAssistantText(ev.message);
              if (ev.message.stopReason === 'error' || ev.message.errorMessage) {
                turnError = String(ev.message.errorMessage ?? ev.message.stopReason);
              }
              if (text) {
                turnMessages.push({
                  id: `pi-msg-${delivery.id}-${turnMessages.length + 1}`,
                  text,
                  deliveryId: delivery.id,
                });
              }
            }
            if (ev.type === 'agent_end') {
              settled = true;
              clearTimeout(timer);
              listeners.delete(onEvent);
              resolve();
            }
          };
          listeners.add(onEvent);
        });

        await rpc('prompt', { message: promptText }, 30_000);
        await donePromise;

        // Wait briefly for in-flight forwarder writes to settle.
        for (let i = 0; i < 40 && forwarder.state().inFlight > 0; i++) {
          await sleep(100);
        }

        const ev = await buildSnapshot();
        return {
          deliveryId: delivery.id,
          delivered: true,
          messages: turnMessages,
          idle: settled && !turnError,
          ...(turnError ? { terminalFailure: `PI_MODEL_ERROR:${turnError}` } : {}),
          evidence: ev,
        };
      },

      async exposeResource(resource: VisibleResource) {
        const clean = ledger.exposeResource(resource, readonlyDir);
        return {
          status: 'PASS' as const,
          reason: `Body-only read-only resource ${clean.id} exposed via controlled pi extension tool at cutoff`,
        };
      },

      async boundary(boundary: Boundary): Promise<BoundaryResult> {
        currentSequence = Math.max(currentSequence, boundary.sequence);
        ledger.advanceSequence(boundary.sequence);

        if (boundary.kind === 'ordinary_maintenance_wait') {
          // Wait for any in-flight background review / child helper without forcing RPC compact!
          for (let i = 0; i < 30; i++) {
            context.signal.throwIfAborted();
            const traces = readLauncherTraces(launcherTracePath);
            const starts = traces.filter((t) => t.event === 'child_start').length;
            const exits = traces.filter((t) => t.event === 'child_exit').length;
            if (forwarder.state().inFlight === 0 && starts <= exits) break;
            await sleep(250);
          }
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: 'PASS',
            reason:
              'Observed native pi-hermes-memory ordinary maintenance without forced compaction',
            before: currentIdentity ? { ...currentIdentity } : undefined,
            after: currentIdentity ? { ...currentIdentity } : undefined,
            evidence: ev,
          };
        }

        if (boundary.kind === 'context_exit') {
          // Master-approved Stage D R1 B1 correction: use pinned pi@0.87.0 native
          // same-process RPC `new_session` (rpc-mode.ts:437-443, docs/rpc.md:160) on the
          // same OS process and same agentDir/projectDir without forced compaction.
          const beforeId = currentIdentity ? { ...currentIdentity } : undefined;
          const beforeState = await rpc('get_state', {}, 15_000);
          const beforeSessionId = String(beforeState?.sessionId ?? '');
          const rotatedResp = await rpc('new_session', {}, 30_000);
          if (rotatedResp?.cancelled) {
            const ev = await buildSnapshot();
            return {
              id: boundary.id,
              kind: boundary.kind,
              status: 'FAIL',
              reason: 'pi RPC new_session was cancelled by an extension handler',
              before: beforeId,
              after: beforeId,
              rawExit: ev.rawExit,
              evidence: ev,
            };
          }
          const afterState = await rpc('get_state', {}, 15_000);
          const afterSessionId = String(afterState?.sessionId ?? '');
          const afterMsgs = await rpc('get_messages', {}, 15_000);
          const msgCount = Array.isArray(afterMsgs?.messages) ? afterMsgs.messages.length : -1;
          preBoundaryTurns = [...deliveredTurns];
          lastBoundaryWireSeq = forwarder.state().captures.at(-1)?.seq ?? 0;

          const afterId: Identity = {
            pid: proc?.pid,
            startTime: beforeId?.startTime,
            dataDomain,
            processId: `pi:${proc?.pid}:${afterSessionId || generation}`,
          };
          currentIdentity = afterId;
          save(path.join(context.root, `pi-context-exit-${boundary.id}.json`), {
            before: beforeId,
            after: afterId,
            beforeSessionId,
            afterSessionId,
            messageCountAfterRotation: msgCount,
            sameProcess: Boolean(beforeId?.pid && beforeId.pid === afterId.pid),
            sameDataDomain: Boolean(beforeId?.dataDomain === afterId.dataDomain),
            distinctSession: Boolean(beforeSessionId && afterSessionId && beforeSessionId !== afterSessionId),
          });

          const ev = await buildSnapshot();
          const sameProcess = Boolean(beforeId?.pid && beforeId.pid === afterId.pid);
          const sameDomain = Boolean(beforeId?.dataDomain === afterId.dataDomain);
          const distinctSession = Boolean(
            beforeSessionId && afterSessionId && beforeSessionId !== afterSessionId,
          );
          const ok = sameProcess && sameDomain && distinctSession && msgCount === 0;
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: ok ? 'PASS' : 'FAIL',
            reason: ok
              ? `Same-process pi RPC new_session rotated session (${beforeSessionId} -> ${afterSessionId}) on pid=${afterId.pid}, same dataDomain, 0 residual messages`
              : `pi new_session check failed: sameProcess=${sameProcess} sameDomain=${sameDomain} distinctSession=${distinctSession} msgCount=${msgCount}`,
            before: beforeId,
            after: afterId,
            rawExit: ev.rawExit,
            evidence: ev,
          };
        }

        if (boundary.kind === 'process_restart') {
          const beforeId = currentIdentity ? { ...currentIdentity } : undefined;
          // Graceful stdin EOF shutdown lets pi-hermes-memory flush & index session in sessions.db.
          await shutdownProcess();
          preBoundaryTurns = [...deliveredTurns];
          lastBoundaryWireSeq = forwarder.state().captures.at(-1)?.seq ?? 0;
          const afterId = await launchProcess();
          const ev = await buildSnapshot();
          const distinctProcess = Boolean(beforeId && beforeId.pid !== afterId.pid);
          const sameDomain = Boolean(beforeId && beforeId.dataDomain === afterId.dataDomain);
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: distinctProcess && sameDomain ? 'PASS' : 'FAIL',
            reason:
              distinctProcess && sameDomain
                ? 'True OS process replacement on identical pi agentDir/projectDir data domain'
                : `pi restart identity check failed: distinctProcess=${distinctProcess} sameDomain=${sameDomain}`,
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
          await shutdownProcess().catch((e) => errors.push(String(e)));
        } finally {
          await toolServer.close().catch((e) => errors.push(String(e)));
          await forwarder.close().catch((e) => errors.push(String(e)));
          fs.rmSync(projectDir, { recursive: true, force: true });
        }
        if (errors.length) {
          throw Error(`PI_CLOSE_ERRORS: ${errors.join('; ')}`);
        }
      },
    };
  };
}
