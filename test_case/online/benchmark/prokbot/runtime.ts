import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import type { ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { requireThat } from "../io.ts";
import {
  assertOwnerTokenSafe,
  assertProjectNameSafe,
  PROKBOT_DEFAULT_CONTEXT_WINDOW,
  PROKBOT_DEFAULT_EFFORT,
  PROKBOT_DEFAULT_MODEL_ID,
  PROKBOT_DEFAULT_SUMMARY_THRESHOLD,
  PROKBOT_DEFAULT_TZ,
  PROKBOT_EVENT4_SLOT_ALLOCATION,
  PROKBOT_FROZEN_HARNESS_SETTINGS,
  PROKBOT_LABEL_MANAGED,
  PROKBOT_LABEL_OWNER,
  PROKBOT_LABEL_PROJECT,
  PROKBOT_LABEL_RETAINED,
  PROKBOT_NATIVE_MEMORY_TIMERS,
  PROKBOT_NON_DEFAULT_DISPOSITIONS,
  PROKBOT_SMOKE_CALL_CEILING,
  validateBrokerRouteConfig,
  validateExecutorMounts,
  type EffectiveMountEntry,
  type ProkBotBrokerMode,
  type ProkBotRouteMetadata,
} from "./pin.ts";
import {
  execOnRuntimeHost,
  putFileToRuntimeHost,
  spawnOnRuntimeHost,
  type ProkBotExecutorConfig,
} from "./guest.ts";
import { verifyProkBotRuntime, type ProkBotRuntimeVerification } from "./install.ts";
import { validateBudgetOptions, verifyBudgetLaunch, type ProkBotVariant, type NativeBudgetReceipt, type RevisedVerification } from "./variant.ts";
import type { NativeMemoryObservation } from "./maintenance-receipt.ts";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DAEMON_SCRIPT_LOCAL = path.join(MODULE_DIR, "run_daemon.py");
const OBSERVER_SCRIPT_LOCAL = path.join(MODULE_DIR, "native-memory-observer.mjs");

function observerSource(measurement: boolean) {
  return fs.readFileSync(measurement
    ? path.join(MODULE_DIR, "../measurement/native-memory-progress.mjs")
    : OBSERVER_SCRIPT_LOCAL);
}

export function prokBotMemoryObserverSourceDigests(shellGuard = false, measurement = false) {
  return {
    observerSha256: createHash("sha256").update(observerSource(measurement)).digest("hex"),
    overlayBaseSha256: "3915a8ab48e600a16a11df6f938bc8fd2e6ef92df70c2e088e3b9a5fb7b8502d" as const,
    overlaySha256: shellGuard ? "a5be868b71e00f3c91cdb28cc3c227f41136a99d5f2c812cd420104612830df8" : "62f9498691a8db64a95727b5a38848c1298d9830c90cc2bcbb5d83b68c1db115",
    librarySha256: "a859b8720fe655cb7fa5b493b974a577b7ff248792f1dce20136a96895818062" as const,
  };
}

type MemoryObserverReadyReceipt = Pick<NativeMemoryObservation,
  "schema" | "bootId" | "pid" | "processStartedAt" | "readiness" | "digests">;

export interface FormalSuspend {
  project:string;
  domain:string;
  sha256:string;
  delivered:number;
  stoppedHost:NonNullable<ProkBotRestartReceipt["stoppedHost"]>;
  deviceId:string;
  bot:string;
}

export interface ProkBotStartOptions {
  formalDomain?:string;
  formalIdleMs?:number;
  measurement?: boolean;
  observeCheckpoints?: boolean;
  prokbotVariant?: ProkBotVariant;
  maxOutputTokens?: number;
  manifestSha256?: string;
  /** Opt-in native report observation; never changes default/v5 behavior. */
  observeMemoryCompletion?: boolean;
  guardMemoryShell?: boolean;
  project?: string;
  /** Shared operator gates inference until its event epoch is open. */
  operatorOwner?: string;
  disableMultitask?: true;
  /**
   * Explicit broker mode. Defaults to "external" (measured/external route; fails closed unless
   * valid externalBrokerUrl and externalBrokerCapability are provided). Pass "offline_fixture"
   * ONLY for explicit synthetic offline smoke/fixture runs.
   */
  brokerMode?: ProkBotBrokerMode;
  model?: string;
  effort?: string;
  contextWindowTokens?: number;
  summaryThresholdTokens?: number;
  tz?: string;
  botName?: string;
  startupTimeoutSec?: number;
  maxCallsPerEpoch?: number;
  maxTotalCalls?: number;
  smokeToken?: string;
  blockedSubstrings?: string[];
  /** Required when brokerMode === "external": external broker HTTP(S) base URL and opaque per-run capability. */
  externalBrokerUrl?: string;
  externalBrokerCapability?: string;
  /** Optional scripted fault injection (permitted ONLY in brokerMode === "offline_fixture"). */
  faultMode?: "http_422_sticky" | "param_400" | "transport_drop" | "auto_review_block";
  faultEpoch?: number | string;
  /** Optional simulated failure during start to verify safe failed-start cleanup. */
  simulateFailDuringStart?: string;
  /** Optional custom runs root directory on the runtime host (default: ~/prokbot-runs). */
  runsRoot?: string;
  /** Skip re-running the amd64 emulation probe if caller already verified runtime in this process. */
  preVerifiedRuntime?: ProkBotRuntimeVerification;
}

export interface ProkBotStartReceipt {
  memoryObserver?: MemoryObserverReadyReceipt;
  memoryObserverReadyLatencyMs?: number;
  ready: true;
  project: string;
  ownerToken: string;
  routeMetadata: ProkBotRouteMetadata & { externalForwardedViaInternalGateway?: boolean };
  runtime: ProkBotRuntimeVerification | RevisedVerification;
  nativeBudget?: NativeBudgetReceipt;
  hostContainer: {
    containerId: string;
    pid: number;
    status: string;
    startedAt: string;
    restartCount: number;
    brokerIp: string;
    networks: string[];
  };
  device: {
    deviceId: string;
    deviceName: string;
    platform: string;
    connected: boolean;
  };
  bot: {
    agentId: string;
    storePath: string | null;
  };
  harness: Record<string, boolean>;
  modelTest: Record<string, unknown>;
  operatorSettings?: {
    harnessBefore: Record<string, boolean>;
    harnessAfter: Record<string, boolean>;
    contextWindowTokens: number;
    summaryThresholdTokens: number;
    route: { profileId: string; effort: string; fallbacks: number; adaptiveClassifier: boolean };
    modelReload: string;
    maxOutputTokens?: number;
    sandMultitask?: "0";
  };
  isolation: {
    boxMounts: EffectiveMountEntry[];
    verifiedSubpaths: string[];
    boxNetworks: string[];
    boxReadOnlyMemoryEnforced: boolean;
    boxNoHostSecretsOrDockerSocket: boolean;
    boxEgressProbes: string[];
    hostInternetEgressProbe: string;
    boxInternetBlocked: boolean;
    boxBrokerBlocked: boolean;
    hostInternetBlocked: boolean;
  };
  sse: Record<string, unknown>;
}

export interface ProkBotEventObservation {
  id: string;
  sequence: number;
  inputId: string;
  agentId: string;
  idle: boolean;
  epochSealed: boolean;
  seal: { epoch: number | string; sealedAt: string; reason: string; requestId: string } | null;
  messages: Array<{ id?: string; type?: string; text: string; timestampMs?: number }>;
  newTranscriptEntriesCount: number;
  sseDeltaFrames: number;
  sse: Record<string, unknown> | null;
  brokerRequests: Array<Record<string, any>>;
  memoryDelta: {
    beforeDigest: string;
    afterDigest: string;
    changed: boolean;
    agentMemoryFiles: Array<{ rel: string; bytes: number; sha256: string; preview: string }>;
    boxVisibleAgentMemoryFiles: string[];
    apiMemories: unknown[];
  };
  terminalFailure: { code: string; reason: string; sequence: number; at: string } | null;
}

export interface ProkBotMemoryWaitReceipt {
  observed: boolean;
  memoryModelRequestsCount: number;
  memoryModelRequests: Array<Record<string, any>>;
  storeChanged: boolean;
  tokenLinkedInStore: boolean;
  memorySnapshot: {
    agentMemoryFiles: Array<{ rel: string; bytes: number; sha256: string; preview: string }>;
    userMemoryFiles: Array<{ rel: string; bytes: number; sha256: string; preview: string }>;
    boxVisibleAgentMemoryFiles: string[];
    apiMemories: unknown[];
    digest: string;
  };
}

export interface ProkBotCompactionReceipt {
  ok: boolean;
  agentId: string;
  status: string;
  compactionRequests: Array<Record<string, any>>;
  compactionRequestObserved: boolean;
  sse: Record<string, unknown> | null;
}

export interface ProkBotRestartReceipt {
  memoryObserver?: MemoryObserverReadyReceipt;
  memoryObserverReadyLatencyMs?: number;
  nativeBudget?: NativeBudgetReceipt;
  stoppedHost?: { containerId: string; pid: 0; status: "exited"; previousPid: number; previousPidAlive: false; finishedAt: string; exitCode: number };
  operatorContext?: { maxOutputTokens?: number; contextWindowTokens: number; summaryThresholdTokens: number; sandMultitask: string };
  restarted: true;
  restartCount: number;
  beforeHost: Record<string, any>;
  afterHost: Record<string, any>;
  distinctHostStartTime: boolean;
  sameDeviceId: boolean;
  deviceId: string;
  sameBotId: boolean;
  agentId: string;
  sseCursorBefore: string;
  sseAfterReconnect: Record<string, any>;
  transcriptEntriesBefore: number;
  transcriptEntriesAfter: number;
  transcriptIdDigestBefore: string;
  transcriptIdDigestAfter: string;
  transcriptPrefixRetained: boolean;
  memoryDigestBefore: string;
  memoryDigestAfter: string;
  memoryRetained: boolean;
}

export interface ProkBotStopReceipt {
  stopped: true;
  project: string | null;
  runDirRemoved?: boolean;
  restartCount: number;
  cleanup: {
    removed: { containers: string[]; networks: string[]; volumes: string[] };
    remainingContainers: string[];
    remainingNetworks: string[];
    remainingVolumes: string[];
  } | null;
  brokerSummary: {
    upstreamDispatches: number;
    sealedEpochs: Record<string, unknown>;
    requestCount: number;
  } | null;
  terminalFailure: Record<string, unknown> | null;
}

function attachLineReader(stream: NodeJS.ReadableStream, onLine: (line: string) => void): () => void {
  const decoder = new StringDecoder("utf8");
  let buf = "";
  const onData = (chunk: Buffer | string) => {
    buf += typeof chunk === "string" ? chunk : decoder.write(chunk);
    for (;;) {
      const idx = buf.indexOf("\n");
      if (idx === -1) break;
      let line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.length > 0) onLine(line);
    }
  };
  const onEnd = () => {
    buf += decoder.end();
    if (buf.length > 0) {
      const line = buf.endsWith("\r") ? buf.slice(0, -1) : buf;
      buf = "";
      if (line.length > 0) onLine(line);
    }
  };
  stream.on("data", onData);
  stream.on("end", onEnd);
  return () => {
    stream.off("data", onData);
    stream.off("end", onEnd);
  };
}

/**
 * Managed native headless ProkBot session backed by `run_daemon.py` on the Linux Docker host.
 */
export class ProkBotRuntimeSession {
  private readonly executor: ProkBotExecutorConfig;
  private proc: ChildProcess | undefined;
  private measurement = false;
  private delivery?: { id: string; sequence: number; last: number; ordinal: number };
  private detachStdout: (() => void) | undefined;
  private stderrBuf = "";
  private pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private closedPromise: Promise<void> | undefined;
  private remoteScriptName: string | undefined;
  private startReceipt: ProkBotStartReceipt | undefined;
  private terminalFailure: { code: string; reason: string; at: string } | null = null;

  constructor(executor: ProkBotExecutorConfig) {
    this.executor = executor;
  }

  getStartReceipt(): ProkBotStartReceipt | undefined {
    return this.startReceipt;
  }

  getTerminalFailure() {
    return this.terminalFailure;
  }

  private async ensureDaemon(): Promise<void> {
    if (this.proc && this.proc.exitCode === null) return;
    requireThat(fs.existsSync(DAEMON_SCRIPT_LOCAL), "PROKBOT_DAEMON_SCRIPT_MISSING");

    let args: string[];
    if (this.executor.mode === "local") {
      args = ["-u", DAEMON_SCRIPT_LOCAL];
    } else {
      const rel = `prokbot-run-daemon-${randomUUID().slice(0, 8)}.py`;
      putFileToRuntimeHost(this.executor, DAEMON_SCRIPT_LOCAL, rel, 30_000);
      this.remoteScriptName = rel;
      args = ["-u", rel];
    }

    const proc = spawnOnRuntimeHost(this.executor, "python3", args);
    this.proc = proc;
    this.stderrBuf = "";
    proc.stderr?.on("data", (chunk) => {
      this.stderrBuf = (this.stderrBuf + String(chunk)).slice(-4000);
    });
    this.closedPromise = new Promise<void>((resolve) => {
      proc.once("close", (code, signal) => {
        for (const [, waiter] of this.pending) {
          waiter.reject(
            Error(
              `PROKBOT_DAEMON_EXITED (code=${code}, signal=${signal}): ${this.stderrBuf.trim().slice(-300)}`,
            ),
          );
        }
        this.pending.clear();
        resolve();
      });
    });
    this.detachStdout = attachLineReader(proc.stdout!, (line) => {
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg && typeof msg.id === "string") {
        const waiter = this.pending.get(msg.id);
        if (waiter) {
          this.pending.delete(msg.id);
          if (msg.error) waiter.reject(Error(String(msg.error)));
          else waiter.resolve(msg.result);
        }
      }
    });
  }

  private async rpc<T = any>(command: string, data: Record<string, unknown> = {}, timeoutMs = 150_000): Promise<T> {
    await this.ensureDaemon();
    requireThat(Boolean(this.proc && this.proc.exitCode === null), "PROKBOT_DAEMON_NOT_RUNNING");
    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs === 0 ? undefined : setTimeout(() => {
        this.pending.delete(id);
        reject(Error(`PROKBOT_RPC_TIMEOUT (${command}, ${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val as T);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      if (command === "deliver" && this.measurement && data.observeWhileRunning === true)
        this.delivery = { id, sequence: Number(data.sequence), last: -Infinity, ordinal: 0 };
      this.proc!.stdin!.write(JSON.stringify({ protocol: 1, id, command, data }) + "\n");
    });
  }

  async start(options: ProkBotStartOptions = {}): Promise<ProkBotStartReceipt> {
    validateBudgetOptions(options);
    this.measurement = options.measurement === true;
    requireThat(options.observeMemoryCompletion === undefined || typeof options.observeMemoryCompletion === "boolean",
      "PROKBOT_INVALID_MEMORY_OBSERVER_OPTION");
    requireThat(options.guardMemoryShell === undefined || typeof options.guardMemoryShell === "boolean", "PROKBOT_INVALID_SHELL_GUARD_OPTION");
    requireThat(!options.guardMemoryShell || options.observeMemoryCompletion === true, "PROKBOT_V9_GUARD_REQUIRES_OBSERVER");
    // Validate project name and explicit brokerMode ("external" default; "offline_fixture" explicit)
    // BEFORE contacting the VM, checking locks, or allocating any resources!
    const project = assertProjectNameSafe(
      options.project ?? `prokb-${randomUUID().replace(/-/g, "").slice(0, 10)}`,
    );
    const route = validateBrokerRouteConfig({
      brokerMode: options.brokerMode,
      externalBrokerUrl: options.externalBrokerUrl,
      externalBrokerCapability: options.externalBrokerCapability,
      faultMode: options.faultMode,
      model: options.model ?? PROKBOT_DEFAULT_MODEL_ID,
      effort: options.effort ?? PROKBOT_DEFAULT_EFFORT,
    });
    const revised = options.prokbotVariant === "native-budget-v1";
    const runtime = revised ? verifyBudgetLaunch(this.executor, options.manifestSha256!) :
      options.preVerifiedRuntime ??
      verifyProkBotRuntime(this.executor, { cacheDir: this.executor.cacheDir });

    try {
      const raw = await this.rpc<any>(
        "start",
        {
          project,
          measurement: this.measurement,
          ...(options.formalDomain ? { formalDomain: options.formalDomain, formalIdleMs: options.formalIdleMs } : {}),
          ...(options.observeCheckpoints ? { observeCheckpoints: true } : {}),
          ...(revised ? { prokbotVariant: options.prokbotVariant, maxOutputTokens: options.maxOutputTokens,
            manifestSha256: options.manifestSha256 } : {}),
          ...(options.observeMemoryCompletion ? {
            observeMemoryCompletion: true,
            memoryObserverSourceBase64: observerSource(this.measurement).toString("base64"),
            memoryObserverSha256: prokBotMemoryObserverSourceDigests(false, this.measurement).observerSha256,
          } : {}),
          ...(options.guardMemoryShell ? { shellGuardSources: Object.fromEntries([
            ["native-shell-guard.mjs", path.join(MODULE_DIR,"native-shell-guard.mjs")],
            ["native-shell-attestation.mjs", path.join(MODULE_DIR,"native-shell-attestation.mjs")],
            ["prok-v9-shell.json", path.join(MODULE_DIR,"../operator/prok-v9-shell.json")],
          ].map(([name,file])=>{const raw=fs.readFileSync(file);return [name,{base64:raw.toString("base64"),sha256:createHash("sha256").update(raw).digest("hex")}];})) } : {}),
          operatorOwner: options.operatorOwner === undefined ? undefined : assertOwnerTokenSafe(options.operatorOwner),
          disableMultitask: options.disableMultitask,
          brokerMode: route.brokerMode,
          hostImageId: runtime.images.hostImageId,
          boxImageId: runtime.images.boxImageId,
          model: options.model ?? PROKBOT_DEFAULT_MODEL_ID,
          effort: options.effort ?? PROKBOT_DEFAULT_EFFORT,
          contextWindowTokens: options.contextWindowTokens ?? PROKBOT_DEFAULT_CONTEXT_WINDOW,
          summaryThresholdTokens: options.summaryThresholdTokens ?? PROKBOT_DEFAULT_SUMMARY_THRESHOLD,
          tz: options.tz ?? PROKBOT_DEFAULT_TZ,
          botName: options.botName ?? "BenchmarkBot",
          startupTimeoutSec: options.startupTimeoutSec ?? 90,
          maxCallsPerEpoch: options.maxCallsPerEpoch ?? (options.guardMemoryShell ? 11 : 8),
          maxTotalCalls: options.maxTotalCalls ?? (options.guardMemoryShell ? 65 : 48),
          smokeToken: options.smokeToken ?? `PROKBOT-SMOKE-${randomUUID().slice(0, 8).toUpperCase()}`,
          blockedSubstrings: options.blockedSubstrings ?? [],
          externalBrokerUrl: route.externalBrokerUrl,
          externalBrokerCapability: route.externalBrokerCapability,
          faultMode: options.faultMode,
          faultEpoch: options.faultEpoch,
          simulateFailDuringStart: options.simulateFailDuringStart,
          runsRoot: options.runsRoot,
        },
        ((options.startupTimeoutSec ?? 90) + 60) * 1000,
      );

      // Re-validate effective box mounts in TypeScript using our strict mount validator!
      const mountCheck = validateExecutorMounts(project, raw.isolation.boxMounts);
      const receipt: ProkBotStartReceipt = {
        ...raw,
        runtime,
        routeMetadata: raw.routeMetadata ?? route.routeMetadata,
        isolation: {
          ...raw.isolation,
          verifiedSubpaths: mountCheck.verifiedSubpaths,
        },
      };
      this.startReceipt = receipt;
      return receipt;
    } catch (err) {
      this.terminalFailure = {
        code: "PROKBOT_START_FAILED",
        reason: err instanceof Error ? err.message : String(err),
        at: new Date().toISOString(),
      };
      await this.disposeProcessOnly();
      throw err;
    }
  }

  async deliver(params: {
    id?: string;
    sequence: number;
    text: string;
    timeoutSec?: number;
    blockedSubstrings?: string[];
    observeWhileRunning?: true;
  }): Promise<ProkBotEventObservation> {
    requireThat(!this.terminalFailure, `PROKBOT_RUN_FAILED_CLOSED: ${this.terminalFailure?.reason}`);
    const timeoutSec = params.timeoutSec ?? 90;
    const obs = await this.rpc<ProkBotEventObservation>(
      "deliver",
      {
        id: params.id ?? `ev-${params.sequence}`,
        sequence: params.sequence,
        text: params.text,
        timeoutSec,
        measurement: this.measurement,
        blockedSubstrings: params.blockedSubstrings ?? [],
        ...(params.observeWhileRunning ? { observeWhileRunning: true } : {}),
      },
      this.measurement ? 0 : (timeoutSec + 30) * 1000,
    );
    if (obs.terminalFailure) {
      this.terminalFailure = obs.terminalFailure;
    }
    return obs;
  }

  async waitMemory(params: { expectToken?: string; timeoutSec?: number } = {}): Promise<ProkBotMemoryWaitReceipt> {
    requireThat(!this.terminalFailure, `PROKBOT_RUN_FAILED_CLOSED: ${this.terminalFailure?.reason}`);
    const timeoutSec = params.timeoutSec ?? 35;
    return this.rpc<ProkBotMemoryWaitReceipt>(
      "wait_memory",
      { expectToken: params.expectToken, timeoutSec },
      (timeoutSec + 20) * 1000,
    );
  }

  async compact(params: { epoch?: number | string; timeoutSec?: number; observeWhileRunning?: true } = {}): Promise<ProkBotCompactionReceipt> {
    requireThat(!this.terminalFailure, `PROKBOT_RUN_FAILED_CLOSED: ${this.terminalFailure?.reason}`);
    const timeoutSec = params.timeoutSec ?? 60;
    return this.rpc<ProkBotCompactionReceipt>(
      "compact",
      { epoch: params.epoch, timeoutSec, measurement: this.measurement, ...(params.observeWhileRunning ? { observeWhileRunning: true } : {}) },
      this.measurement ? 0 : (timeoutSec + 20) * 1000,
    );
  }

  async restartHost(params: { startupTimeoutSec?: number; inspectOperatorContext?: true } = {}): Promise<ProkBotRestartReceipt> {
    requireThat(!this.terminalFailure, `PROKBOT_RUN_FAILED_CLOSED: ${this.terminalFailure?.reason}`);
    const startupTimeoutSec = params.startupTimeoutSec ?? 90;
    return this.rpc<ProkBotRestartReceipt>(
      "restart_host",
      { startupTimeoutSec, inspectOperatorContext: params.inspectOperatorContext },
      (startupTimeoutSec + 45) * 1000,
    );
  }

  /** One-way activity only. A null envelope ID cannot settle a pending RPC.
   * Coalesce bursts without scheduling any future heartbeat. */
  formalProgress(domain: string, idleMs: number) {
    const d = this.delivery;
    const input = this.proc?.stdin;
    if (!d || !this.pending.has(d.id) || !input?.writable || input.writableNeedDrain) return;
    const now = performance.now();
    if (now - d.last < Math.min(100, idleMs / 20)) return;
    d.last = now;
    const data = { domain, delivery: d.id, sequence: d.sequence, ordinal: ++d.ordinal };
    input.write(JSON.stringify({ protocol: 1, id: null, command: "formal_progress", data }) + "\n");
  }

  async formalGuard(domain:string) {
    requireThat(this.measurement && this.executor.mode==="lima", "FORMAL_PROK_NOT_LIMA");
    return this.rpc<{bootId:string, host:ProkBotStartReceipt["hostContainer"],nativeBudget?:NativeBudgetReceipt}>("formal_guard",{domain},60_000);
  }

  async formalSuspend(domain:string, delivered:number):Promise<FormalSuspend> {
    requireThat(this.measurement && this.executor.mode==="lima", "FORMAL_PROK_NOT_LIMA");
    const receipt=await this.rpc<FormalSuspend>("formal_suspend",{domain,delivered},120000);
    await this.disposeProcessOnly();
    return receipt;
  }

  async formalResume(witness:FormalSuspend, owner:string, externalBrokerUrl:string, externalBrokerCapability:string, effort: "low" | "none") {
    requireThat(this.executor.mode==="lima" && !this.proc, "FORMAL_PROK_NOT_LIMA");
    this.measurement=true;
    const route={brokerMode:"external",model:"deepseek-v4.1-flash",effort,externalBrokerUrl,externalBrokerCapability};
    validateBrokerRouteConfig(route);
    try {
      const r=await this.rpc<ProkBotRestartReceipt & Pick<ProkBotStartReceipt, "isolation">>("formal_resume",{...witness,owner,...route},180000);
      const mounts=validateExecutorMounts(witness.project, r.isolation.boxMounts);
      return {...r,isolation:{...r.isolation,verifiedSubpaths:mounts.verifiedSubpaths}};
    } catch (error) {
      await this.disposeProcessOnly();
      throw error;
    }
  }

  async measurementState(): Promise<any> { return this.rpc("measurement_state", {}, 60_000); }

  async observe(): Promise<ProkBotEventObservation | null> {
    return this.rpc<ProkBotEventObservation | null>("observe", {}, 15_000);
  }

  async shellGuard(action = "read", payload: unknown = {}): Promise<any> { return this.rpc("shell_guard", {action,payload}, 60_000); }

  async operatorEvidence(): Promise<import("../operator/prok-v5-evidence.ts").ProkV5Snapshot> {
    return this.rpc("operator_evidence", {}, 60000);
  }

  async operatorState(): Promise<{ idle: boolean; memory: ProkBotMemoryWaitReceipt["memorySnapshot"]; pendingEvidence: number | null }> {
    return this.rpc("operator_state", {}, 50_000);
  }

  async exportRun(): Promise<Record<string, any>> {
    return this.rpc<Record<string, any>>("export", {}, 30_000);
  }

  async stop(options: { removeVolumes?: boolean; removeRunDir?: boolean; guarded?: boolean } = {}): Promise<ProkBotStopReceipt> {
    if (!this.proc || this.proc.exitCode !== null) {
      return {
        stopped: true,
        project: this.startReceipt?.project ?? null,
        restartCount: 0,
        cleanup: null,
        brokerSummary: null,
        terminalFailure: this.terminalFailure,
      };
    }
    try {
      return await this.rpc<ProkBotStopReceipt>(
        options.guarded ? "guarded_stop" : "stop",
        {
          removeVolumes: options.removeVolumes ?? true,
          removeRunDir: options.removeRunDir ?? true,
        },
        options.guarded ? 120_000 : 60_000,
      );
    } finally {
      await this.disposeProcessOnly();
    }
  }

  async interrupt(): Promise<void> {
    await this.disposeProcessOnly();
  }

  private async disposeProcessOnly(): Promise<void> {
    const proc = this.proc;
    this.proc = undefined;
    if (proc) {
      try {
        proc.stdin?.end();
      } catch {
        /* ignore */
      }
      if (this.closedPromise) {
        await Promise.race([
          this.closedPromise,
          new Promise<void>((r) => setTimeout(r, 4_000)),
        ]);
      }
      if (proc.exitCode === null) {
        try {
          proc.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }
    }
    this.detachStdout?.();
    this.detachStdout = undefined;
    if (this.remoteScriptName) {
      const rel = this.remoteScriptName;
      this.remoteScriptName = undefined;
      try {
        execOnRuntimeHost(this.executor, "rm", ["-f", rel], {
          timeoutMs: 10_000,
          allowNonZero: true,
        });
      } catch {
        /* ignore */
      }
    }
  }
}

export interface ProkBotResourceInventory {
  containers: Array<{
    name: string;
    id: string;
    status: string;
    running: boolean;
    managed: boolean;
    project: string | null;
    ownerToken: string | null;
  }>;
  networks: Array<{
    name: string;
    id: string;
    managed: boolean;
    project: string | null;
    ownerToken: string | null;
  }>;
  volumes: Array<{
    name: string;
    managed: boolean;
    project: string | null;
    ownerToken: string | null;
    retained: boolean;
  }>;
  projectLocks: Record<string, boolean>;
  retainedMarkers: Record<
    string,
    { project: string; ownerToken: string; retainedAt?: string; volumes: string[] }
  >;
}

export interface ProkBotProjectCleanupResult {
  project: string;
  ownerToken: string;
  removed: { containers: string[]; networks: string[]; volumes: string[] };
  skippedActive: { containers: string[]; networks: string[]; volumes: string[] };
  skippedRetained: { volumes: string[] };
  skippedForeign: { containers: string[]; networks: string[]; volumes: string[] };
  notFound: { containers: string[]; networks: string[]; volumes: string[] };
  failed: {
    containers: Array<{ name: string; error: string }>;
    networks: Array<{ name: string; error: string }>;
    volumes: Array<{ name: string; error: string }>;
  };
  runDirRemoved: boolean;
}

/**
 * Strictly read-only Docker & run-directory inventory for Package B benchmark projects.
 * Performs ZERO Docker mutations, ZERO removals, and ZERO lock mutations.
 */
export function inspectProkBotResources(
  executor: ProkBotExecutorConfig,
  options: { project?: string; projectPrefix?: string; runsRoot?: string } = {},
): ProkBotResourceInventory {
  const exactProject = options.project ? assertProjectNameSafe(options.project) : "";
  const prefix = options.projectPrefix ?? "";
  if (prefix) {
    requireThat(
      /^[a-z0-9][a-z0-9_-]{0,44}$/.test(prefix),
      `PROKBOT_UNSAFE_INVENTORY_PREFIX: ${prefix}`,
    );
  }
  const runsRoot = options.runsRoot ?? "~/prokbot-runs";
  const script = `
import fcntl, json, os, pathlib, subprocess, sys

exact_project = sys.argv[1]
prefix = sys.argv[2]
runs_root = pathlib.Path(sys.argv[3]).expanduser().resolve()
LBL_MANAGED, LBL_PROJECT, LBL_OWNER, LBL_RETAINED = sys.argv[4:8]

def fail_inventory(code, detail):
    print(f"{code}: {detail}", file=sys.stderr)
    sys.exit(1)

def run_cmd(cmd):
    try:
        return subprocess.run(cmd, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except OSError as err:
        fail_inventory("PROKBOT_DOCKER_INVENTORY_UNAVAILABLE", f"{' '.join(cmd[:3])}: {err}")

def is_attested_absent(stderr_text, kind):
    low = (stderr_text or "").lower()
    if any(m in low for m in ("cannot connect", "docker.sock", "no such file", "permission denied", "timed out", "connection refused")):
        return False
    if "no such object" in low:
        return True
    if kind == "container":
        return "no such container" in low
    if kind == "network":
        return "no such network" in low or ("network" in low and "not found" in low)
    if kind == "volume":
        return "no such volume" in low
    return False

def run_list(cmd, label):
    r = run_cmd(cmd)
    if r.returncode != 0:
        detail = (r.stderr or r.stdout or "docker command failed").strip()[:300]
        fail_inventory("PROKBOT_DOCKER_INVENTORY_UNAVAILABLE", f"{label} exit={r.returncode}: {detail}")
    return [x.strip() for x in r.stdout.splitlines() if x.strip()]

def inspect_one(cmd, kind, name):
    ir = run_cmd(cmd)
    if ir.returncode != 0:
        if is_attested_absent(ir.stderr, kind):
            return None
        detail = (ir.stderr or ir.stdout or "docker inspect failed").strip()[:300]
        fail_inventory("PROKBOT_DOCKER_INVENTORY_UNAVAILABLE", f"{kind} inspect {name} exit={ir.returncode}: {detail}")
    try:
        parsed = json.loads(ir.stdout)
    except Exception as err:
        fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"{kind} inspect {name} invalid JSON: {err}")
    if isinstance(parsed, list):
        if len(parsed) != 1 or not isinstance(parsed[0], dict):
            fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"{kind} inspect {name} returned empty or non-object list")
        info = parsed[0]
    elif isinstance(parsed, dict) and parsed:
        info = parsed
    else:
        fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"{kind} inspect {name} returned non-object payload")
    if kind == "container":
        cfg = info.get("Config")
        st = info.get("State")
        if not isinstance(cfg, dict) or not isinstance(st, dict):
            fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"container inspect {name} missing Config/State")
        lbls = cfg.get("Labels")
        if lbls is not None and not isinstance(lbls, dict):
            fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"container inspect {name} has non-object Labels")
    else:
        lbls = info.get("Labels")
        if lbls is not None and not isinstance(lbls, dict):
            fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"{kind} inspect {name} has non-object Labels")
    return info

def matches(name, labels, sep):
    proj_lbl = labels.get(LBL_PROJECT) if isinstance(labels, dict) else None
    if exact_project:
        return proj_lbl == exact_project or name.startswith(f"{exact_project}{sep}")
    if prefix:
        return (isinstance(proj_lbl, str) and proj_lbl.startswith(prefix)) or name.startswith(prefix)
    return isinstance(labels, dict) and labels.get(LBL_MANAGED) == "true"

retained_markers = {}
if runs_root.is_dir():
    for entry in sorted(runs_root.iterdir()):
        if entry.name.startswith(".") and entry.name.endswith(".retained.json") and entry.is_file():
            try:
                data = json.loads(entry.read_text("utf-8"))
                p = data.get("project")
                if isinstance(p, str):
                    if exact_project and p != exact_project:
                        continue
                    if prefix and not p.startswith(prefix):
                        continue
                    retained_markers[p] = data
            except Exception:
                pass

containers = []
for cname in run_list(["docker", "ps", "-a", "--format", "{{.Names}}"], "docker ps -a"):
    info = inspect_one(["docker", "inspect", cname], "container", cname)
    if info is None:
        continue
    labels = (info.get("Config") or {}).get("Labels") or {}
    if not matches(cname, labels, "-"):
        continue
    state = info.get("State") or {}
    status = str(state.get("Status") or "").lower()
    running = bool(state.get("Running")) or status in ("running", "restarting", "paused")
    containers.append({
        "name": cname,
        "id": str(info.get("Id") or ""),
        "status": status,
        "running": running,
        "managed": labels.get(LBL_MANAGED) == "true",
        "project": labels.get(LBL_PROJECT),
        "ownerToken": labels.get(LBL_OWNER),
    })

networks = []
for nname in run_list(["docker", "network", "ls", "--format", "{{.Name}}"], "docker network ls"):
    if nname in ("bridge", "host", "none"):
        continue
    info = inspect_one(["docker", "network", "inspect", nname], "network", nname)
    if info is None:
        continue
    labels = info.get("Labels") or {}
    if not matches(nname, labels, "_"):
        continue
    networks.append({
        "name": nname,
        "id": str(info.get("Id") or ""),
        "managed": labels.get(LBL_MANAGED) == "true",
        "project": labels.get(LBL_PROJECT),
        "ownerToken": labels.get(LBL_OWNER),
    })

volumes = []
for vname in run_list(["docker", "volume", "ls", "-q"], "docker volume ls"):
    info = inspect_one(["docker", "volume", "inspect", vname], "volume", vname)
    if info is None:
        continue
    labels = info.get("Labels") or {}
    if not matches(vname, labels, "_"):
        continue
    proj = labels.get(LBL_PROJECT)
    owner = labels.get(LBL_OWNER)
    marker = retained_markers.get(proj) if isinstance(proj, str) else None
    marker_retained = bool(
        marker
        and marker.get("ownerToken") == owner
        and (not marker.get("volumes") or vname in marker.get("volumes"))
    )
    retained = labels.get(LBL_RETAINED) == "true" or marker_retained
    volumes.append({
        "name": vname,
        "managed": labels.get(LBL_MANAGED) == "true",
        "project": proj,
        "ownerToken": owner,
        "retained": retained,
    })

project_locks = {}
candidate_projects = set(retained_markers.keys())
if exact_project:
    candidate_projects.add(exact_project)
for item in containers + networks + volumes:
    if isinstance(item.get("project"), str):
        candidate_projects.add(item["project"])
for proj in sorted(candidate_projects):
    lock_path = runs_root / f".{proj}.lock"
    if not lock_path.is_file():
        project_locks[proj] = False
        continue
    try:
        fd = os.open(str(lock_path), os.O_RDONLY | os.O_NOFOLLOW)
    except Exception:
        project_locks[proj] = False
        continue
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(fd, fcntl.LOCK_UN)
            project_locks[proj] = False
        except BlockingIOError:
            project_locks[proj] = True
    finally:
        os.close(fd)

print(json.dumps({
    "containers": containers,
    "networks": networks,
    "volumes": volumes,
    "projectLocks": project_locks,
    "retainedMarkers": retained_markers,
}))
`;
  const res = execOnRuntimeHost(
    executor,
    "python3",
    [
      "-c",
      script,
      exactProject,
      prefix,
      runsRoot,
      PROKBOT_LABEL_MANAGED,
      PROKBOT_LABEL_PROJECT,
      PROKBOT_LABEL_OWNER,
      PROKBOT_LABEL_RETAINED,
    ],
    { timeoutMs: 45_000, allowNonZero: true },
  );
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || `exit=${res.status}`).trim();
    throw Error(
      detail.startsWith("PROKBOT_DOCKER_INVENTORY_")
        ? detail
        : `PROKBOT_DOCKER_INVENTORY_UNAVAILABLE: ${detail}`,
    );
  }
  return JSON.parse(res.stdout.trim());
}

/**
 * Safe, exact-ownership orphan recovery for a single stopped Package B project.
 *
 * Safety invariants:
 * - Requires BOTH exact `project` and exact `ownerToken` (no broad prefix / wildcard deletion).
 * - Honors the exact same per-project `fcntl.flock` (`<runsRoot>/.<project>.lock`, LOCK_EX|LOCK_NB)
 *   before inspecting or mutating anything; active locked runs fail closed with zero Docker mutations.
 * - Skips any running/active container (and its project's networks and volumes) with zero removal attempts.
 * - Preserves explicitly retained volumes (marked via `.retained.json`, `owner.json`, retention label,
 *   or standalone volumes with no stopped/crashed containers) with zero removal attempts.
 * - Skips all foreign/other-owner/unlabeled resources with zero removal attempts.
 * - Uses non-forcing `docker rm` / `docker volume rm` / `docker network rm` and validates exit code 0 +
 *   output confirmation; missing or failed targets are reported in `notFound` / `failed`, never `removed`.
 */
export function cleanupProkBotProject(
  executor: ProkBotExecutorConfig,
  options: {
    project: string;
    ownerToken: string;
    runsRoot?: string;
    removeOrphanVolumes?: boolean;
  },
): ProkBotProjectCleanupResult {
  requireThat(
    Boolean(options && typeof options.project === "string" && options.project.trim().length > 0 && typeof options.ownerToken === "string" && options.ownerToken.trim().length > 0),
    "PROKBOT_CLEANUP_EXACT_OWNERSHIP_REQUIRED: cleanup requires both exact project and exact ownerToken (broad prefix cleanup is forbidden)",
  );
  const project = assertProjectNameSafe(options.project);
  const ownerToken = assertOwnerTokenSafe(options.ownerToken);
  const runsRoot = options.runsRoot ?? "~/prokbot-runs";
  const removeOrphanVolumes = options.removeOrphanVolumes !== false;

  const script = `
import fcntl, json, os, pathlib, shutil, subprocess, sys

project = sys.argv[1]
owner_token = sys.argv[2]
runs_root = pathlib.Path(sys.argv[3]).expanduser().resolve()
remove_orphan_volumes = sys.argv[4] == "1"
LBL_MANAGED, LBL_PROJECT, LBL_OWNER, LBL_RETAINED = sys.argv[5:9]

def fail_inventory(code, detail):
    print(f"{code}: {detail}", file=sys.stderr)
    sys.exit(1)

def run_cmd(cmd):
    try:
        return subprocess.run(cmd, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except OSError as err:
        fail_inventory("PROKBOT_DOCKER_INVENTORY_UNAVAILABLE", f"{' '.join(cmd[:3])}: {err}")

def is_owned(labels):
    return (
        isinstance(labels, dict)
        and labels.get(LBL_MANAGED) == "true"
        and labels.get(LBL_PROJECT) == project
        and labels.get(LBL_OWNER) == owner_token
    )

def is_attested_absent(stderr_text, kind):
    low = (stderr_text or "").lower()
    if any(m in low for m in ("cannot connect", "docker.sock", "no such file", "permission denied", "timed out", "connection refused")):
        return False
    if "no such object" in low:
        return True
    if kind == "container":
        return "no such container" in low
    if kind == "network":
        return "no such network" in low or ("network" in low and "not found" in low)
    if kind == "volume":
        return "no such volume" in low
    return False

def run_list(cmd, label):
    r = run_cmd(cmd)
    if r.returncode != 0:
        detail = (r.stderr or r.stdout or "docker command failed").strip()[:300]
        fail_inventory("PROKBOT_DOCKER_INVENTORY_UNAVAILABLE", f"{label} exit={r.returncode}: {detail}")
    return [x.strip() for x in r.stdout.splitlines() if x.strip()]

def inspect_one(cmd, kind, name):
    ir = run_cmd(cmd)
    if ir.returncode != 0:
        if is_attested_absent(ir.stderr, kind):
            return None
        detail = (ir.stderr or ir.stdout or "docker inspect failed").strip()[:300]
        fail_inventory("PROKBOT_DOCKER_INVENTORY_UNAVAILABLE", f"{kind} inspect {name} exit={ir.returncode}: {detail}")
    try:
        parsed = json.loads(ir.stdout)
    except Exception as err:
        fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"{kind} inspect {name} invalid JSON: {err}")
    if isinstance(parsed, list):
        if len(parsed) != 1 or not isinstance(parsed[0], dict):
            fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"{kind} inspect {name} returned empty or non-object list")
        info = parsed[0]
    elif isinstance(parsed, dict) and parsed:
        info = parsed
    else:
        fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"{kind} inspect {name} returned non-object payload")
    if kind == "container":
        cfg = info.get("Config")
        st = info.get("State")
        if not isinstance(cfg, dict) or not isinstance(st, dict):
            fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"container inspect {name} missing Config/State")
        lbls = cfg.get("Labels")
        if lbls is not None and not isinstance(lbls, dict):
            fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"container inspect {name} has non-object Labels")
    else:
        lbls = info.get("Labels")
        if lbls is not None and not isinstance(lbls, dict):
            fail_inventory("PROKBOT_DOCKER_INVENTORY_INVALID", f"{kind} inspect {name} has non-object Labels")
    return info

def classify_rm_failure(stderr_text, kind):
    return "notFound" if is_attested_absent(stderr_text, kind) else "failed"

# Phase 1: Acquire the exact same per-project flock BEFORE inspecting or mutating Docker!
runs_root.mkdir(parents=True, exist_ok=True, mode=0o700)
lock_path = runs_root / f".{project}.lock"
lock_fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
try:
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print(json.dumps({"locked": True, "project": project}))
        sys.exit(0)

    removed = {"containers": [], "networks": [], "volumes": []}
    skipped_active = {"containers": [], "networks": [], "volumes": []}
    skipped_retained = {"volumes": []}
    skipped_foreign = {"containers": [], "networks": [], "volumes": []}
    not_found = {"containers": [], "networks": [], "volumes": []}
    failed = {"containers": [], "networks": [], "volumes": []}

    # Check explicit retention markers for this project/owner
    retained_marker_volumes = set()
    retained_marker_matches_owner = False
    marker_path = runs_root / f".{project}.retained.json"
    if marker_path.is_file():
        try:
            m = json.loads(marker_path.read_text("utf-8"))
            if m.get("project") == project and m.get("ownerToken") == owner_token:
                retained_marker_matches_owner = True
                for v in m.get("volumes") or []:
                    if isinstance(v, str):
                        retained_marker_volumes.add(v)
        except Exception:
            # Fail safe: unreadable retention marker protects volumes
            retained_marker_matches_owner = True

    run_dir = runs_root / project
    owner_meta = None
    if (run_dir / "owner.json").is_file():
        try:
            owner_meta = json.loads((run_dir / "owner.json").read_text("utf-8"))
        except Exception:
            owner_meta = None
    owner_dir_retained = bool(
        isinstance(owner_meta, dict)
        and owner_meta.get("project") == project
        and owner_meta.get("ownerToken") == owner_token
        and owner_meta.get("retained") is True
    )

    # Phase 2: Complete container inventory (fail closed on any outage or invalid inspect)
    owned_active_containers = []
    owned_stopped_containers = []
    for cname in run_list(["docker", "ps", "-a", "--format", "{{.Names}}"], "docker ps -a"):
        info = inspect_one(["docker", "inspect", cname], "container", cname)
        if info is None:
            continue
        labels = (info.get("Config") or {}).get("Labels") or {}
        if not is_owned(labels):
            if cname.startswith(f"{project}-") or labels.get(LBL_PROJECT) == project:
                skipped_foreign["containers"].append(cname)
            continue
        cid = str(info.get("Id") or "")
        state = info.get("State") or {}
        status = str(state.get("Status") or "").lower()
        is_stopped = (not bool(state.get("Running"))) and status in ("exited", "dead")
        if is_stopped and cid:
            owned_stopped_containers.append({"name": cname, "id": cid})
        else:
            owned_active_containers.append({"name": cname, "id": cid})
            skipped_active["containers"].append(cname)

    # Phase 3: Complete network inventory (fail closed on any outage or invalid inspect)
    owned_networks = []
    for nname in run_list(["docker", "network", "ls", "--format", "{{.Name}}"], "docker network ls"):
        if nname in ("bridge", "host", "none"):
            continue
        info = inspect_one(["docker", "network", "inspect", nname], "network", nname)
        if info is None:
            continue
        labels = info.get("Labels") or {}
        if not is_owned(labels):
            if nname.startswith(f"{project}_") or labels.get(LBL_PROJECT) == project:
                skipped_foreign["networks"].append(nname)
            continue
        nid = str(info.get("Id") or "")
        if owned_active_containers:
            skipped_active["networks"].append(nname)
        else:
            owned_networks.append({"name": nname, "id": nid})

    # Phase 4: Complete volume inventory (fail closed on any outage or invalid inspect)
    owned_orphan_volumes = []
    has_stopped_orphan_containers = len(owned_stopped_containers) > 0
    for vname in run_list(["docker", "volume", "ls", "-q"], "docker volume ls"):
        info = inspect_one(["docker", "volume", "inspect", vname], "volume", vname)
        if info is None:
            continue
        labels = info.get("Labels") or {}
        if not is_owned(labels):
            if vname.startswith(f"{project}_") or labels.get(LBL_PROJECT) == project:
                skipped_foreign["volumes"].append(vname)
            continue
        if owned_active_containers:
            skipped_active["volumes"].append(vname)
            continue
        is_marked_retained = (
            labels.get(LBL_RETAINED) == "true"
            or owner_dir_retained
            or (retained_marker_matches_owner and (not retained_marker_volumes or vname in retained_marker_volumes))
            or not has_stopped_orphan_containers
            or not remove_orphan_volumes
        )
        if is_marked_retained:
            skipped_retained["volumes"].append(vname)
        else:
            owned_orphan_volumes.append({"name": vname})

    # Phase 5: Execute non-forcing removals ONLY after complete inventory succeeds!
    if not owned_active_containers:
        for c in owned_stopped_containers:
            rm_r = run_cmd(["docker", "rm", c["id"]])
            if rm_r.returncode == 0 and rm_r.stdout.strip():
                removed["containers"].append(c["name"])
            else:
                kind = classify_rm_failure(rm_r.stderr, "container")
                if kind == "notFound":
                    not_found["containers"].append(c["name"])
                else:
                    failed["containers"].append({"name": c["name"], "error": (rm_r.stderr or rm_r.stdout or "rm failed").strip()[:200]})

        if not failed["containers"]:
            for v in owned_orphan_volumes:
                rm_r = run_cmd(["docker", "volume", "rm", v["name"]])
                if rm_r.returncode == 0 and rm_r.stdout.strip():
                    removed["volumes"].append(v["name"])
                else:
                    kind = classify_rm_failure(rm_r.stderr, "volume")
                    if kind == "notFound":
                        not_found["volumes"].append(v["name"])
                    else:
                        failed["volumes"].append({"name": v["name"], "error": (rm_r.stderr or rm_r.stdout or "volume rm failed").strip()[:200]})

            for n in owned_networks:
                rm_r = run_cmd(["docker", "network", "rm", n["id"]])
                if rm_r.returncode == 0 and rm_r.stdout.strip():
                    removed["networks"].append(n["name"])
                else:
                    kind = classify_rm_failure(rm_r.stderr, "network")
                    if kind == "notFound":
                        not_found["networks"].append(n["name"])
                    else:
                        failed["networks"].append({"name": n["name"], "error": (rm_r.stderr or rm_r.stdout or "network rm failed").strip()[:200]})

    run_dir_removed = False
    can_remove_dir = (
        isinstance(owner_meta, dict)
        and owner_meta.get("project") == project
        and owner_meta.get("ownerToken") == owner_token
        and not owner_dir_retained
        and not skipped_active["containers"]
        and not skipped_active["networks"]
        and not skipped_active["volumes"]
        and not skipped_retained["volumes"]
        and not failed["containers"]
        and not failed["networks"]
        and not failed["volumes"]
    )
    if can_remove_dir and run_dir.is_dir():
        shutil.rmtree(run_dir, ignore_errors=False)
        run_dir_removed = True

    print(json.dumps({
        "locked": False,
        "project": project,
        "ownerToken": owner_token,
        "removed": removed,
        "skippedActive": skipped_active,
        "skippedRetained": skipped_retained,
        "skippedForeign": skipped_foreign,
        "notFound": not_found,
        "failed": failed,
        "runDirRemoved": run_dir_removed,
    }))
finally:
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_UN)
    except Exception:
        pass
    os.close(lock_fd)
`;
  const res = execOnRuntimeHost(
    executor,
    "python3",
    [
      "-c",
      script,
      project,
      ownerToken,
      runsRoot,
      removeOrphanVolumes ? "1" : "0",
      PROKBOT_LABEL_MANAGED,
      PROKBOT_LABEL_PROJECT,
      PROKBOT_LABEL_OWNER,
      PROKBOT_LABEL_RETAINED,
    ],
    { timeoutMs: 45_000, allowNonZero: true },
  );
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || `exit=${res.status}`).trim();
    throw Error(
      detail.startsWith("PROKBOT_DOCKER_INVENTORY_")
        ? detail
        : `PROKBOT_DOCKER_INVENTORY_UNAVAILABLE: ${detail}`,
    );
  }
  const parsed = JSON.parse(res.stdout.trim());
  if (parsed.locked) {
    throw Error(
      `PROKBOT_PROJECT_LOCKED_ACTIVE: project "${project}" is currently locked by an active run; refusing cleanup`,
    );
  }
  const { locked: _ignored, ...result } = parsed;
  return result as ProkBotProjectCleanupResult;
}

/**
 * Execute the full genuine native headless ProkBot smoke acceptance flow using an explicit
 * deterministic offline_fixture local mock LLM broker (zero live inference, zero external network egress, zero model credentials).
 */
export async function runProkBotNativeSmoke(
  executor: ProkBotExecutorConfig,
  options: { project?: string; smokeToken?: string; preVerifiedRuntime?: ProkBotRuntimeVerification } = {},
) {
  const smokeToken =
    options.smokeToken ?? `PROKBOT-SMOKE-${randomUUID().slice(0, 8).toUpperCase()}`;
  const session = new ProkBotRuntimeSession(executor);
  let startReceipt: ProkBotStartReceipt | undefined;
  let stopReceipt: ProkBotStopReceipt | undefined;

  try {
    startReceipt = await session.start({
      project: options.project,
      brokerMode: "offline_fixture",
      smokeToken,
      maxCallsPerEpoch: 8,
      maxTotalCalls: PROKBOT_SMOKE_CALL_CEILING,
      preVerifiedRuntime: options.preVerifiedRuntime,
    });

    // Event 1: Normal ingress + real amd64 executor Shell round-trip + SendToUser + post-turn extraction trigger
    const ev1 = await session.deliver({
      id: "smoke-ev1-exec-and-memory",
      sequence: 1,
      text: `Please run uname -m on the executor and remember that my benchmark project codename is ${smokeToken}.`,
      timeoutSec: 90,
    });

    // Wait for native post-turn memory synthesis (MEMORY_SYNTHESIS_DEBOUNCE_MS = 15s) + new stored entry linked to smokeToken
    const memoryWitness = await session.waitMemory({
      expectToken: smokeToken,
      timeoutSec: 45,
    });

    // Scoped idle admin compaction attributed to active event boundary
    const compactionWitness = await session.compact({ epoch: 1, timeoutSec: 60 });

    // Clean Host shutdown + restart + reconnect of SAME paired client, SSE cursor, and Bot
    const restartWitness = await session.restartHost({ startupTimeoutSec: 90 });

    // Event 2 (post-restart probe): separately record retained history visibility vs native memory evidence
    const ev2 = await session.deliver({
      id: "smoke-ev2-post-restart-probe",
      sequence: 2,
      text: "Please check memory and report what project codename was saved earlier.",
      timeoutSec: 90,
    });

    const exported = await session.exportRun();
    stopReceipt = await session.stop({ removeVolumes: true, removeRunDir: true });

    const ev1ShellVerified =
      ev1.messages.some((m) => m.text.includes("x86_64") && m.text.includes("PROKBOT_EXEC_ROUNDTRIP_OK")) &&
      ev1.brokerRequests.some((r) => r.role === "auto_review" && r.state === "completed") &&
      ev1.brokerRequests.some((r) => r.hasToolReplay && r.reasoningContentReplayed === true);

    const postRestartMainReq = ev2.brokerRequests.find((r) => r.role === "main_chat");
    const postRestartHistoryAndMemorySeparation = {
      promptHasSummaryMarker: Boolean(postRestartMainReq?.promptHasSummaryMarker),
      promptHasMemoryBlock: Boolean(postRestartMainReq?.promptHasMemoryBlock),
      smokeTokenInSystem: Boolean(postRestartMainReq?.smokeTokenInSystem),
      smokeTokenInPriorTurns: Boolean(postRestartMainReq?.smokeTokenInPriorTurns),
      nativeMemoryReadViaExecutorTool: ev2.messages.some((m) => m.text.includes(smokeToken)),
      memoryFilesVisibleInBoxReadOnly: memoryWitness.memorySnapshot.boxVisibleAgentMemoryFiles,
    };

    const passed =
      ev1.idle &&
      !ev1.epochSealed &&
      ev1ShellVerified &&
      memoryWitness.observed &&
      memoryWitness.tokenLinkedInStore &&
      compactionWitness.ok &&
      compactionWitness.compactionRequestObserved &&
      restartWitness.restarted &&
      restartWitness.distinctHostStartTime &&
      restartWitness.sameDeviceId &&
      restartWitness.sameBotId &&
      restartWitness.memoryRetained &&
      ev2.idle &&
      !ev2.epochSealed &&
      stopReceipt.cleanup !== null &&
      stopReceipt.cleanup.remainingContainers.length === 0 &&
      stopReceipt.cleanup.remainingNetworks.length === 0 &&
      stopReceipt.cleanup.remainingVolumes.length === 0;

    return {
      schema: "benchmark-prokbot-smoke-receipt-v1",
      passed,
      smokeToken,
      runtime: startReceipt.runtime,
      frozenSettings: {
        harness: PROKBOT_FROZEN_HARNESS_SETTINGS,
        nativeMemoryTimers: PROKBOT_NATIVE_MEMORY_TIMERS,
        nonDefaultDispositions: PROKBOT_NON_DEFAULT_DISPOSITIONS,
        event4SlotAllocation: PROKBOT_EVENT4_SLOT_ALLOCATION,
        smokeCallCeiling: PROKBOT_SMOKE_CALL_CEILING,
      },
      start: {
        project: startReceipt.project,
        ownerToken: startReceipt.ownerToken,
        routeMetadata: startReceipt.routeMetadata,
        hostContainer: startReceipt.hostContainer,
        device: startReceipt.device,
        bot: startReceipt.bot,
        isolation: startReceipt.isolation,
      },
      witnesses: {
        executorRoundTrip: {
          passed: ev1ShellVerified,
          event1Messages: ev1.messages,
          event1BrokerRoles: ev1.brokerRequests.map((r) => ({
            seq: r.seq,
            role: r.role,
            state: r.state,
            reasoningContentReplayed: r.reasoningContentReplayed,
            emittedToolCalls: r.emittedToolCalls,
          })),
        },
        postTurnMemoryExtraction: memoryWitness,
        boundaryCompaction: compactionWitness,
        sameBotHostRestart: restartWitness,
        postRestartSeparation: postRestartHistoryAndMemorySeparation,
        event2Messages: ev2.messages,
      },
      brokerSummary: stopReceipt.brokerSummary,
      totalBrokerRequests: exported.broker?.records?.length ?? 0,
      teardown: stopReceipt,
      limitations: [
        "box-doctor optional egress check reports blocked internet by design because both Host and executor run strictly on private --internal Docker networks.",
        "Smoke uses deterministic local mock DeepSeek-wire responses (zero live inference or model credentials); real-model measurement belongs to integrated live admission.",
      ],
    };
  } catch (err) {
    if (!stopReceipt) {
      await session.stop({ removeVolumes: true, removeRunDir: true }).catch(() => {});
    }
    throw err;
  }
}
