// Standalone Target Protocol v1 worker for stock pi + pi-hermes-memory.
// Strictly isolated: zero imports of oracle, future inputs, classifier, fixtures, or controller.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  assertMinimumNodeVersion,
  PI_CHILD_ALLOWED_TOOLS_CSV,
  PI_CHILD_EXCLUDE_TOOLS,
  PI_CLI_BUNDLE_REL,
  PI_CLI_BUNDLE_SHA256,
  PI_CODING_AGENT_VERSION,
  PI_DEFAULT_CONTEXT_WINDOW,
  PI_DEFAULT_MAX_TOKENS,
  PI_DEFAULT_MODEL_ID,
  PI_DEFAULT_PROVIDER,
  PI_DEFAULT_THINKING,
  PI_HERMES_MEMORY_ENTRY_REL,
  PI_RUNTIME_LOCKFILE_SHA256,
  PI_RUNTIME_SCHEMA,
} from "./pin.ts";
import {
  evaluateDrainState,
  isFailureWarningNotice,
  isSaveNotice,
  summarizeChildLifecycle,
  type DrainOutcome,
  type HelperBrokerSummaryInput,
  type WriteWitnessSource,
} from "./drain.ts";

const WORKER_DIR = path.dirname(fileURLToPath(import.meta.url));
const LAUNCHER_MJS = path.join(WORKER_DIR, "launcher.mjs");

const COMMANDS = [
  "capabilities",
  "start",
  "deliver",
  "observe",
  "wait_drain",
  "reopen",
  "export",
  "stop",
] as const;

const home = process.cwd();

function sha256(bytes: Buffer | string): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function attachStrictJsonl(
  stream: NodeJS.ReadableStream,
  onLine: (line: string) => void,
): () => void {
  const decoder = new StringDecoder("utf8");
  let buffer = "";
  const onData = (chunk: Buffer | string) => {
    buffer += typeof chunk === "string" ? chunk : decoder.write(chunk);
    for (;;) {
      const idx = buffer.indexOf("\n");
      if (idx === -1) break;
      let line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.length > 0) onLine(line);
    }
  };
  const onEnd = () => {
    buffer += decoder.end();
    if (buffer.length > 0) {
      const line = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
      buffer = "";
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

function assertOutsideGitTree(dirPath: string): void {
  let current = path.resolve(dirPath);
  for (;;) {
    if (fs.existsSync(path.join(current, ".git"))) {
      throw Error(`PI_PROJECT_DIR_INSIDE_GIT_TREE: ${current}`);
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

function verifyRuntimeForWorker(runtimeDir: string): {
  piCliPath: string;
  hermesEntryPath: string;
  manifest: any;
} {
  assertMinimumNodeVersion();
  const resolved = path.resolve(runtimeDir);
  const manifestPath = path.join(resolved, "runtime-manifest.json");
  if (!fs.existsSync(manifestPath)) throw Error("PI_RUNTIME_MANIFEST_MISSING");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.schema !== PI_RUNTIME_SCHEMA) throw Error("PI_RUNTIME_SCHEMA_MISMATCH");
  if (
    manifest.node?.modules !== process.versions.modules ||
    manifest.node?.platform !== process.platform ||
    manifest.node?.arch !== process.arch
  ) {
    throw Error("PI_RUNTIME_ABI_MISMATCH");
  }
  const piCliPath = path.join(resolved, PI_CLI_BUNDLE_REL);
  const hermesEntryPath = path.join(resolved, PI_HERMES_MEMORY_ENTRY_REL);
  if (!fs.existsSync(piCliPath) || sha256(fs.readFileSync(piCliPath)) !== PI_CLI_BUNDLE_SHA256) {
    throw Error("PI_CLI_BUNDLE_DIGEST_MISMATCH");
  }
  if (!fs.existsSync(hermesEntryPath)) throw Error("PI_HERMES_ENTRY_MISSING");

  const bindingPath = path.join(resolved, manifest.sqlite.bindingRel);
  if (!fs.existsSync(bindingPath) || sha256(fs.readFileSync(bindingPath)) !== manifest.sqlite.bindingSha256) {
    throw Error("PI_SQLITE_BINDING_DIGEST_MISMATCH");
  }
  const lockPath = path.join(resolved, "package-lock.json");
  if (
    !fs.existsSync(lockPath) ||
    sha256(fs.readFileSync(lockPath)) !== PI_RUNTIME_LOCKFILE_SHA256 ||
    manifest.lockfileSha256 !== PI_RUNTIME_LOCKFILE_SHA256
  ) {
    throw Error("PI_LOCKFILE_DIGEST_MISMATCH");
  }

  // Isolated run-owned preflight HOME/TMPDIR/PI_CODING_AGENT_DIR inside `home` so Linux Landlock
  // (which denies /etc/passwd) never fails uv_os_homedir() with EACCES and no ambient host state is read.
  const preflightHome = path.join(home, "pi-preflight-home");
  const preflightTmp = path.join(home, "pi-preflight-tmp");
  const preflightAgent = path.join(home, "pi-preflight-agent");
  for (const dir of [preflightHome, preflightTmp, preflightAgent]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  // Direct ABI load check (empty PATH -> no runtime rebuild possible).
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      [
        'const { createRequire } = require("node:module");',
        'const req = createRequire(process.argv[1]);',
        'const Database = req("better-sqlite3");',
        'const db = new Database(":memory:");',
        "db.exec(\"CREATE VIRTUAL TABLE t USING fts5(content, tokenize='trigram');\");",
        "db.close();",
      ].join("\n"),
      path.join(resolved, "node_modules/pi-hermes-memory/src/store/db.ts"),
    ],
    {
      cwd: home,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        PATH: "",
        HOME: preflightHome,
        TMPDIR: preflightTmp,
        PI_CODING_AGENT_DIR: preflightAgent,
        LANG: "C",
        TZ: "UTC",
        NODE_NO_WARNINGS: "1",
        OPENSSL_CONF: "/dev/null",
      },
    },
  );
  if (probe.error || probe.status !== 0) {
    const detail = [
      probe.status !== null ? `status=${probe.status}` : null,
      probe.signal ? `signal=${probe.signal}` : null,
      probe.error?.message ? `error=${probe.error.message}` : null,
      probe.stderr?.trim() ? `stderr=${probe.stderr.trim()}` : null,
      probe.stdout?.trim() ? `stdout=${probe.stdout.trim()}` : null,
    ]
      .filter(Boolean)
      .join(" ");
    throw Error(`PI_SQLITE_ABI_PREFLIGHT_FAILED: ${detail.slice(0, 300)}`);
  }

  const ver = spawnSync(process.execPath, [piCliPath, "--version"], {
    cwd: home,
    encoding: "utf8",
    timeout: 10_000,
    env: {
      PATH: "",
      HOME: preflightHome,
      TMPDIR: preflightTmp,
      PI_CODING_AGENT_DIR: preflightAgent,
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
      PI_TELEMETRY: "0",
      LANG: "C",
      TZ: "UTC",
      NODE_NO_WARNINGS: "1",
      OPENSSL_CONF: "/dev/null",
    },
  });
  if (ver.error || ver.status !== 0 || ver.stdout.trim() !== PI_CODING_AGENT_VERSION) {
    const detail = [
      ver.status !== null ? `status=${ver.status}` : null,
      ver.signal ? `signal=${ver.signal}` : null,
      ver.error?.message ? `error=${ver.error.message}` : null,
      ver.stdout?.trim() ? `stdout=${ver.stdout.trim()}` : null,
      ver.stderr?.trim() ? `stderr=${ver.stderr.trim()}` : null,
    ]
      .filter(Boolean)
      .join(" ");
    throw Error(`PI_VERSION_PREFLIGHT_FAILED: ${detail.slice(0, 300)}`);
  }

  return { piCliPath, hermesEntryPath, manifest };
}

function readCuratedDigest(agentDir: string): { digest: string; files: string[] } {
  const files: Array<[string, string]> = [];
  const hermesDir = path.join(agentDir, "pi-hermes-memory");
  for (const name of ["MEMORY.md", "USER.md", "failures.md", "STANDING.md"]) {
    const p = path.join(hermesDir, name);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      files.push([`pi-hermes-memory/${name}`, sha256(fs.readFileSync(p))]);
    }
  }
  const projRoot = path.join(agentDir, "projects-memory");
  if (fs.existsSync(projRoot) && fs.statSync(projRoot).isDirectory()) {
    for (const proj of fs.readdirSync(projRoot).sort()) {
      const pDir = path.join(projRoot, proj);
      if (!fs.statSync(pDir).isDirectory()) continue;
      for (const name of ["MEMORY.md", "failures.md"]) {
        const p = path.join(pDir, name);
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          files.push([`projects-memory/${proj}/${name}`, sha256(fs.readFileSync(p))]);
        }
      }
    }
  }
  return { digest: sha256(JSON.stringify(files)), files: files.map(([f]) => f) };
}

function readTraceEntries(tracePath: string): any[] {
  if (!fs.existsSync(tracePath)) return [];
  return fs
    .readFileSync(tracePath, "utf8")
    .split("\n")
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

interface WorkerState {
  started: boolean;
  runtimeDir: string;
  piCliPath: string;
  hermesEntryPath: string;
  projectDir: string;
  homeDir: string;
  agentDir: string;
  tmpDir: string;
  binDir: string;
  launcherPolicyPath: string;
  launcherTracePath: string;
  provider: string;
  modelId: string;
  thinkingLevel: string;
  capability: string;
  turnTimeoutMs: number;
  shutdownTimeoutMs: number;
  proc: ChildProcess | undefined;
  detachStdout: (() => void) | undefined;
  closedPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | undefined;
  pendingResponses: Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>;
  listeners: Set<(ev: any) => void>;
  notices: Array<{ id: string; message: string; notifyType: string; at: string }>;
  sessionInfo: {
    pid: number;
    sessionId: string | null;
    sessionFile: string | null;
    thinkingLevel: string | null;
    messageCountAtStart: number;
    skillCommandsCount: number;
    promptTemplateCommandsCount: number;
  } | null;
  userTurnCount: number;
  turnsSinceReview: number;
  toolCallsSinceReview: number;
  nudgeInterval: number;
  nudgeToolCalls: number;
  observations: any[];
  lastDeliverCursor: {
    sequence: number;
    traceBefore: number;
    noticeBefore: number;
    preCuratedDigest: string;
    reviewThresholdCrossed: boolean;
  } | null;
  lastDrainResult: {
    sequence: number | null;
    settled: boolean;
    admissionOk: boolean;
    outcome: DrainOutcome;
    reason: string | null;
    hasSaveNotice: boolean;
    hasFailureWarning: boolean;
    storeChanged: boolean;
    writeObservedBy: WriteWitnessSource[];
  } | null;
  lastShutdownReceipt: {
    clean: boolean;
    exitCode: number | null;
    signal: string | null;
    shutdownMode: "GRACEFUL_STDIN_EOF" | "EMERGENCY_KILL";
    processStopped: boolean;
    pid: number | null;
  } | null;
  terminalFailure: {
    code: string;
    reason: string;
    at: string;
    sequence: number | null;
    outcome: DrainOutcome | "unclean_shutdown" | "deliver_error";
    shutdownReceipt?: {
      clean: boolean;
      exitCode: number | null;
      signal: string | null;
      shutdownMode: "GRACEFUL_STDIN_EOF" | "EMERGENCY_KILL";
      processStopped: boolean;
      pid: number | null;
    };
  } | null;
}

const state: WorkerState = {
  started: false,
  runtimeDir: "",
  piCliPath: "",
  hermesEntryPath: "",
  projectDir: "",
  homeDir: "",
  agentDir: "",
  tmpDir: "",
  binDir: "",
  launcherPolicyPath: "",
  launcherTracePath: "",
  provider: PI_DEFAULT_PROVIDER,
  modelId: PI_DEFAULT_MODEL_ID,
  thinkingLevel: PI_DEFAULT_THINKING,
  capability: "",
  turnTimeoutMs: 120_000,
  shutdownTimeoutMs: 30_000,
  proc: undefined,
  detachStdout: undefined,
  closedPromise: undefined,
  pendingResponses: new Map(),
  listeners: new Set(),
  notices: [],
  sessionInfo: null,
  userTurnCount: 0,
  turnsSinceReview: 0,
  toolCallsSinceReview: 0,
  nudgeInterval: 10,
  nudgeToolCalls: 15,
  observations: [],
  lastDeliverCursor: null,
  lastDrainResult: null,
  lastShutdownReceipt: null,
  terminalFailure: null,
};

function latchWorkerTerminalFailure(
  failure: NonNullable<WorkerState["terminalFailure"]>,
): void {
  state.terminalFailure ??= failure;
}

function assertWorkerAdmissible(
  codePrefix: "PI_RUN_FAILED_CLOSED" | "PI_REOPEN_BLOCKED_BY_FAILED_DRAIN",
): void {
  if (state.terminalFailure) {
    throw Error(
      `${codePrefix}: ${state.terminalFailure.code} (${state.terminalFailure.reason})`,
    );
  }
  if (state.lastDrainResult && !state.lastDrainResult.admissionOk) {
    const reason = `outcome=${state.lastDrainResult.outcome} reason=${state.lastDrainResult.reason ?? "unadmitted"}`;
    latchWorkerTerminalFailure({
      code: "PI_RUN_FAILED_CLOSED",
      reason,
      at: new Date().toISOString(),
      sequence: state.lastDrainResult.sequence,
      outcome: state.lastDrainResult.outcome,
    });
    throw Error(`${codePrefix}: ${reason}`);
  }
  if (
    state.lastDeliverCursor?.reviewThresholdCrossed &&
    (!state.lastDrainResult || state.lastDrainResult.sequence !== state.lastDeliverCursor.sequence)
  ) {
    throw Error(`${codePrefix}: UNDRAINED_BACKGROUND_REVIEW`);
  }
  const traceSince = state.lastDeliverCursor?.traceBefore ?? 0;
  const noticeSince = state.lastDeliverCursor?.noticeBefore ?? 0;
  const liveChildren = summarizeChildLifecycle(
    readTraceEntries(state.launcherTracePath).slice(traceSince),
  );
  if (!liveChildren.allChildrenExited) {
    throw Error(
      `${codePrefix}: CHILD_PROCESS_STILL_RUNNING (pending=${liveChildren.pendingCount})`,
    );
  }
  const liveNotices = state.notices.slice(noticeSince);
  const liveStoreChanged =
    state.lastDeliverCursor !== null &&
    readCuratedDigest(state.agentDir).digest !== state.lastDeliverCursor.preCuratedDigest;
  const liveSaveNotice = liveNotices.some(isSaveNotice);
  if (liveNotices.some(isFailureWarningNotice) && !liveStoreChanged && !liveSaveNotice) {
    latchWorkerTerminalFailure({
      code: "PI_RUN_FAILED_CLOSED",
      reason: "outcome=failed_warning_no_write reason=DRAIN_WARNING_WITHOUT_WRITE",
      at: new Date().toISOString(),
      sequence: state.lastDeliverCursor?.sequence ?? null,
      outcome: "failed_warning_no_write",
    });
    throw Error(`${codePrefix}: DRAIN_WARNING_WITHOUT_WRITE`);
  }
  if (liveChildren.anyChildFailed && !liveStoreChanged && !liveSaveNotice) {
    latchWorkerTerminalFailure({
      code: "PI_RUN_FAILED_CLOSED",
      reason: "outcome=failed_child_incomplete reason=DRAIN_CHILD_FAILED_OR_REJECTED",
      at: new Date().toISOString(),
      sequence: state.lastDeliverCursor?.sequence ?? null,
      outcome: "failed_child_incomplete",
    });
    throw Error(`${codePrefix}: DRAIN_CHILD_FAILED_OR_REJECTED`);
  }
}

async function rpc(type: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<any> {
  if (!state.proc || state.proc.exitCode !== null) throw Error("PI_CHILD_NOT_RUNNING");
  const id = crypto.randomUUID();
  const promise = new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => {
      state.pendingResponses.delete(id);
      reject(Error(`PI_RPC_TIMEOUT: ${type}`));
    }, timeoutMs);
    state.pendingResponses.set(id, {
      resolve: (resp) => {
        clearTimeout(timer);
        if (!resp.success) reject(Error(`PI_RPC_ERROR (${type}): ${resp.error ?? "failed"}`));
        else resolve(resp.data ?? {});
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
  });
  state.proc.stdin!.write(JSON.stringify({ id, type, ...params }) + "\n");
  return promise;
}

async function launchPiProcess(): Promise<NonNullable<WorkerState["sessionInfo"]>> {
  const args = [
    state.piCliPath,
    "--mode",
    "rpc",
    "--offline",
    "--no-context-files",
    "--no-skills",
    "--no-prompt-templates",
    "--no-themes",
    "--no-builtin-tools",
    "--no-extensions",
    "-e",
    state.hermesEntryPath,
    "--provider",
    state.provider,
    "--model",
    `${state.provider}/${state.modelId}`,
    "--thinking",
    state.thinkingLevel,
  ];
  const proc = spawn(process.execPath, args, {
    cwd: state.projectDir,
    env: {
      HOME: state.homeDir,
      TMPDIR: state.tmpDir,
      PATH: state.binDir,
      PI_CODING_AGENT_DIR: state.agentDir,
      PI_BENCHMARK_LAUNCHER_POLICY: state.launcherPolicyPath,
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
      PI_TELEMETRY: "0",
      DEEPSEEK_API_KEY: state.capability,
      LANG: "C.UTF-8",
      TZ: "UTC",
      NODE_NO_WARNINGS: "1",
      OPENSSL_CONF: "/dev/null",
    },
    stdio: ["pipe", "pipe", "inherit"],
  });

  state.proc = proc;
  state.userTurnCount = 0;
  state.turnsSinceReview = 0;
  state.toolCallsSinceReview = 0;

  state.closedPromise = new Promise((resolve) => {
    proc.once("close", (code, signal) => {
      for (const [, waiter] of state.pendingResponses) {
        waiter.reject(Error(`PI_EXITED (code=${code}, signal=${signal})`));
      }
      state.pendingResponses.clear();
      resolve({ code, signal });
    });
  });

  state.detachStdout = attachStrictJsonl(proc.stdout!, (line) => {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type === "response" && typeof msg.id === "string") {
      const waiter = state.pendingResponses.get(msg.id);
      if (waiter) {
        state.pendingResponses.delete(msg.id);
        waiter.resolve(msg);
        return;
      }
    }
    if (msg.type === "extension_ui_request" && msg.method === "notify") {
      state.notices.push({
        id: String(msg.id ?? crypto.randomUUID()),
        message: String(msg.message ?? ""),
        notifyType: String(msg.notifyType ?? "info"),
        at: new Date().toISOString(),
      });
    }
    if (msg.type === "message_end" && msg.message?.role === "user") {
      state.userTurnCount++;
    }
    if (msg.type === "turn_end") {
      state.turnsSinceReview++;
      const content = msg.message?.content;
      if (msg.message?.role === "assistant" && Array.isArray(content)) {
        for (const block of content) {
          if (block && typeof block === "object" && block.type === "toolCall") {
            state.toolCallsSinceReview++;
          }
        }
      }
    }
    for (const listener of state.listeners) listener(msg);
  });

  const st = await rpc("get_state");
  const cmds = await rpc("get_commands");
  const list: Array<{ source: string }> = cmds.commands ?? [];
  const skillCommandsCount = list.filter((c) => c.source === "skill").length;
  const promptTemplateCommandsCount = list.filter((c) => c.source === "prompt").length;
  if (st.messageCount !== 0) throw Error("PI_FRESH_SESSION_NOT_EMPTY");
  if (skillCommandsCount !== 0 || promptTemplateCommandsCount !== 0) {
    throw Error("PI_UNEXPECTED_SKILLS_OR_PROMPTS_LOADED");
  }

  state.sessionInfo = {
    pid: proc.pid!,
    sessionId: st.sessionId ?? null,
    sessionFile: st.sessionFile ?? null,
    thinkingLevel: st.thinkingLevel ?? null,
    messageCountAtStart: st.messageCount ?? 0,
    skillCommandsCount,
    promptTemplateCommandsCount,
  };
  return state.sessionInfo;
}

function isPidGone(pid: number | undefined): boolean {
  if (!pid) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err: any) {
    return err?.code === "ESRCH";
  }
}

async function stopPiProcess(): Promise<NonNullable<WorkerState["lastShutdownReceipt"]>> {
  if (!state.proc || !state.closedPromise) {
    if (state.lastShutdownReceipt) return state.lastShutdownReceipt;
    return {
      clean: true,
      exitCode: 0,
      signal: null,
      shutdownMode: "GRACEFUL_STDIN_EOF",
      processStopped: true,
      pid: null,
    };
  }
  const proc = state.proc;
  const pid = proc.pid ?? null;
  let shutdownMode: "GRACEFUL_STDIN_EOF" | "EMERGENCY_KILL" = "GRACEFUL_STDIN_EOF";
  let code: number | null = null;
  let signal: NodeJS.Signals | null = null;
  try {
    if (!proc.stdin!.destroyed) proc.stdin!.end();
    let timer: NodeJS.Timeout | undefined;
    const res = await Promise.race([
      state.closedPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("PI_SHUTDOWN_TIMEOUT")), state.shutdownTimeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));
    code = res.code;
    signal = res.signal;
  } catch {
    shutdownMode = "EMERGENCY_KILL";
    try {
      proc.kill("SIGKILL");
    } catch {
      /* ignore */
    }
    const res = await Promise.race([
      state.closedPromise,
      delay(3_000).then(() => ({ code: null, signal: "SIGKILL" as NodeJS.Signals })),
    ]);
    code = res.code;
    signal = res.signal ?? "SIGKILL";
  } finally {
    state.detachStdout?.();
    state.detachStdout = undefined;
    state.proc = undefined;
    state.closedPromise = undefined;
  }
  const processStopped = isPidGone(pid ?? undefined);
  const receipt: NonNullable<WorkerState["lastShutdownReceipt"]> = {
    clean: shutdownMode === "GRACEFUL_STDIN_EOF" && code === 0 && signal === null && processStopped,
    exitCode: code,
    signal,
    shutdownMode,
    processStopped,
    pid,
  };
  state.lastShutdownReceipt = receipt;
  if (!receipt.clean) {
    latchWorkerTerminalFailure({
      code: "PI_UNCLEAN_SHUTDOWN",
      reason: `shutdownMode=${receipt.shutdownMode} exitCode=${receipt.exitCode} signal=${receipt.signal} processStopped=${receipt.processStopped}`,
      at: new Date().toISOString(),
      sequence: state.lastDeliverCursor?.sequence ?? null,
      outcome: "unclean_shutdown",
      shutdownReceipt: receipt,
    });
  }
  return receipt;
}

export async function handlePiTarget(command: string, data: any = {}): Promise<any> {
  if (command === "capabilities") {
    return { protocol: 1, target: "pi-hermes-memory", commands: [...COMMANDS] };
  }
  if (command === "start") {
    if (state.started) throw Error("TARGET_ALREADY_STARTED");
    if (typeof data?.control !== "string" || !Array.isArray(data?.denied)) {
      throw Error("TARGET_ISOLATION_PREFLIGHT_ARGS_REQUIRED");
    }
    if (fs.readFileSync(path.join(home, "control"), "utf8") !== data.control) {
      throw Error("TARGET_POSITIVE_CONTROL_FAILED");
    }
    for (const forbidden of data.denied) {
      try {
        fs.readFileSync(forbidden);
      } catch (error: any) {
        if (["EACCES", "EPERM"].includes(error?.code)) continue;
        throw error;
      }
      throw Error("TARGET_CANARY_READABLE");
    }
    if (typeof data.runtimeDir !== "string" || !data.runtimeDir) {
      throw Error("PI_RUNTIME_DIR_REQUIRED");
    }
    if (typeof data.gateway !== "string" || typeof data.capability !== "string") {
      throw Error("PI_GATEWAY_AND_CAPABILITY_REQUIRED");
    }
    const verified = verifyRuntimeForWorker(data.runtimeDir);

    const projectDir = path.resolve(data.projectDir ?? path.join(home, "project"));
    fs.mkdirSync(projectDir, { recursive: true, mode: 0o700 });
    assertOutsideGitTree(projectDir);

    const homeDir = path.join(home, "pi-home");
    const agentDir = path.join(home, "pi-agent");
    const tmpDir = path.join(home, "pi-tmp");
    const binDir = path.join(home, "pi-bin");
    for (const d of [homeDir, agentDir, path.join(agentDir, "sessions"), tmpDir, binDir]) {
      fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    }

    const provider = data.provider ?? PI_DEFAULT_PROVIDER;
    const modelId = data.modelId ?? PI_DEFAULT_MODEL_ID;
    const thinkingLevel = data.thinkingLevel ?? PI_DEFAULT_THINKING;
    const contextWindow = data.contextWindow ?? PI_DEFAULT_CONTEXT_WINDOW;
    const maxTokens = data.maxTokens ?? PI_DEFAULT_MAX_TOKENS;

    fs.writeFileSync(
      path.join(agentDir, "settings.json"),
      JSON.stringify(
        {
          defaultProvider: provider,
          defaultModel: modelId,
          defaultThinkingLevel: "off",
          retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } },
          compaction: { enabled: true },
          enableInstallTelemetry: false,
          enableAnalytics: false,
          enableSkillCommands: false,
          quietStartup: true,
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );

    fs.writeFileSync(
      path.join(agentDir, "models.json"),
      JSON.stringify(
        {
          providers: {
            [provider]: {
              baseUrl: data.gateway,
              apiKey: data.capability,
              modelOverrides: { [modelId]: { contextWindow, maxTokens } },
            },
          },
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );

    const hermesCfg = {
      ...(data.hermesConfig && typeof data.hermesConfig === "object" ? data.hermesConfig : {}),
      skillsEnabled: false,
      llmModelOverride: `${provider}/${modelId}`,
      llmThinkingOverride: thinkingLevel,
      reviewTransport:
        typeof data.hermesConfig?.reviewTransport === "string"
          ? data.hermesConfig.reviewTransport
          : "direct",
    };
    fs.writeFileSync(
      path.join(agentDir, "hermes-memory-config.json"),
      JSON.stringify(hermesCfg, null, 2) + "\n",
      { mode: 0o600 },
    );
    if (typeof (hermesCfg as any).nudgeInterval === "number") {
      state.nudgeInterval = (hermesCfg as any).nudgeInterval;
    }
    if (typeof (hermesCfg as any).nudgeToolCalls === "number") {
      state.nudgeToolCalls = (hermesCfg as any).nudgeToolCalls;
    }

    const launcherTracePath = path.join(home, "launcher-trace.jsonl");
    fs.writeFileSync(launcherTracePath, "", { mode: 0o600 });
    const launcherPolicyPath = path.join(home, "launcher-policy.json");
    const nodePath = fs.realpathSync(process.execPath);
    fs.writeFileSync(
      launcherPolicyPath,
      JSON.stringify(
        {
          nodePath,
          piCliPath: fs.realpathSync(verified.piCliPath),
          extensionEntryPath: fs.realpathSync(verified.hermesEntryPath),
          expectedModel: `${provider}/${modelId}`,
          expectedThinking: thinkingLevel,
          allowedTools: PI_CHILD_ALLOWED_TOOLS_CSV,
          expectedExcludeTools: PI_CHILD_EXCLUDE_TOOLS,
          expectedCwd: fs.realpathSync(projectDir),
          expectedAgentDir: fs.realpathSync(agentDir),
          expectedHome: fs.realpathSync(homeDir),
          expectedTmpDir: fs.realpathSync(tmpDir),
          traceLogPath: fs.realpathSync(launcherTracePath),
        },
        null,
        2,
      ) + "\n",
      { mode: 0o400 },
    );

    const wrapperPath = path.join(binDir, "pi");
    fs.writeFileSync(
      wrapperPath,
      `#!/bin/sh\nexec ${JSON.stringify(nodePath)} ${JSON.stringify(fs.realpathSync(LAUNCHER_MJS))} "$@"\n`,
      { mode: 0o700 },
    );

    state.started = true;
    state.runtimeDir = path.resolve(data.runtimeDir);
    state.piCliPath = verified.piCliPath;
    state.hermesEntryPath = verified.hermesEntryPath;
    state.projectDir = projectDir;
    state.homeDir = homeDir;
    state.agentDir = agentDir;
    state.tmpDir = tmpDir;
    state.binDir = binDir;
    state.launcherPolicyPath = launcherPolicyPath;
    state.launcherTracePath = launcherTracePath;
    state.provider = provider;
    state.modelId = modelId;
    state.thinkingLevel = thinkingLevel;
    state.capability = data.capability;
    if (typeof data.turnTimeoutMs === "number") state.turnTimeoutMs = data.turnTimeoutMs;
    if (typeof data.shutdownTimeoutMs === "number") state.shutdownTimeoutMs = data.shutdownTimeoutMs;

    const session = await launchPiProcess();
    return {
      ready: true,
      denied: data.denied.length,
      session,
      runtime: {
        piVersion: verified.manifest.pi.version,
        extensionVersion: verified.manifest.extension.version,
        sqliteVersion: verified.manifest.sqlite.sqliteVersion,
        nodeModulesAbi: verified.manifest.node.modules,
      },
    };
  }

  if (!state.started) throw Error("TARGET_NOT_STARTED");

  if (command === "deliver") {
    assertWorkerAdmissible("PI_RUN_FAILED_CLOSED");
    if (!state.proc || state.proc.exitCode !== null) {
      throw Error("PI_CHILD_NOT_RUNNING");
    }
    if (typeof data?.text !== "string" || data.sequence !== state.observations.length + 1) {
      throw Error("TARGET_EVENT_SEQUENCE");
    }
    const preStore = readCuratedDigest(state.agentDir);
    let baselineDigestAfterMainTools = preStore.digest;
    const traceBefore = readTraceEntries(state.launcherTracePath).length;
    const noticeBefore = state.notices.length;
    const toolStarts = new Map<string, { toolName: string; args: unknown }>();
    const toolExecutions: any[] = [];
    const messages: Array<{ text: string; stopReason?: string; errorMessage?: string }> = [];
    const extensionErrors: Array<{ extensionPath?: string; event?: string; error?: string }> = [];
    const autoRetryEvents: any[] = [];
    let reviewThresholdCrossed = false;

    let done!: () => void;
    let fail!: (e: Error) => void;
    const settled = new Promise<void>((res, rej) => {
      done = res;
      fail = rej;
    });
    const onEv = (ev: any) => {
      if (ev.type === "tool_execution_start") {
        toolStarts.set(String(ev.toolCallId), { toolName: String(ev.toolName), args: ev.args });
      } else if (ev.type === "tool_execution_end") {
        const st = toolStarts.get(String(ev.toolCallId));
        const toolName = String(ev.toolName ?? st?.toolName ?? "unknown");
        toolExecutions.push({
          toolCallId: String(ev.toolCallId),
          toolName,
          args: st?.args ?? null,
          result: ev.result ?? null,
          isError: Boolean(ev.isError),
        });
        if (
          toolName === "memory_add" ||
          toolName === "memory_replace" ||
          toolName === "memory_remove"
        ) {
          baselineDigestAfterMainTools = readCuratedDigest(state.agentDir).digest;
        }
      } else if (ev.type === "message_end" && ev.message?.role === "assistant") {
        const blocks = Array.isArray(ev.message.content) ? ev.message.content : [];
        const text = blocks
          .filter((b: any) => b?.type === "text" && typeof b.text === "string")
          .map((b: any) => b.text)
          .join("");
        messages.push({
          text,
          stopReason: ev.message.stopReason,
          errorMessage: ev.message.errorMessage,
        });
      } else if (ev.type === "extension_error") {
        extensionErrors.push({
          extensionPath: ev.extensionPath,
          event: ev.event,
          error: ev.error,
        });
      } else if (ev.type === "auto_retry_start" || ev.type === "auto_retry_end") {
        autoRetryEvents.push(ev);
      } else if (ev.type === "turn_end") {
        if (
          (state.turnsSinceReview >= state.nudgeInterval ||
            state.toolCallsSinceReview >= state.nudgeToolCalls) &&
          state.userTurnCount >= 3
        ) {
          reviewThresholdCrossed = true;
          state.turnsSinceReview = 0;
          state.toolCallsSinceReview = 0;
        }
      } else if (ev.type === "agent_settled") {
        done();
      }
    };
    const onClose = () => fail(Error("PI_EXITED_DURING_DELIVER"));
    state.listeners.add(onEv);
    state.proc?.once("close", onClose);
    let timer: NodeJS.Timeout | undefined;
    try {
      await rpc("prompt", { message: data.text });
      await Promise.race([
        settled,
        new Promise<never>((_, rej) => {
          timer = setTimeout(() => rej(Error("PI_TURN_TIMEOUT")), state.turnTimeoutMs);
        }),
      ]);
    } catch (err) {
      latchWorkerTerminalFailure({
        code: "PI_RUN_FAILED_CLOSED",
        reason: err instanceof Error ? err.message : String(err),
        at: new Date().toISOString(),
        sequence: data.sequence,
        outcome: "deliver_error",
      });
      throw err;
    } finally {
      clearTimeout(timer);
      state.listeners.delete(onEv);
      state.proc?.off("close", onClose);
    }

    const postStore = readCuratedDigest(state.agentDir);
    const inputId = `pi-${state.sessionInfo?.sessionId ?? "session"}-seq-${data.sequence}`;
    const drainCursor = {
      sequence: data.sequence,
      traceBefore,
      noticeBefore,
      preCuratedDigest: baselineDigestAfterMainTools,
      reviewThresholdCrossed,
    };
    state.lastDeliverCursor = drainCursor;
    state.lastDrainResult = null;
    const observation = {
      id: data.id,
      sequence: data.sequence,
      inputId,
      session: state.sessionInfo,
      messages,
      toolExecutions,
      extensionErrors,
      autoRetryEvents,
      extensionNotices: state.notices.slice(noticeBefore),
      childInvocations: readTraceEntries(state.launcherTracePath).slice(traceBefore),
      reviewThresholdCrossed,
      drainCursor,
      storeBefore: preStore,
      storeAfter: postStore,
      calls: [],
      effects: toolExecutions.map((t) => ({ kind: t.toolName, isError: t.isError })),
    };
    state.observations.push(observation);
    return {
      id: data.id,
      sequence: data.sequence,
      inputId,
      reviewThresholdCrossed,
      drainCursor: observation.drainCursor,
    };
  }

  if (command === "wait_drain") {
    const cursor = state.lastDeliverCursor;
    const traceBefore =
      typeof data?.traceBefore === "number" ? data.traceBefore : (cursor?.traceBefore ?? 0);
    const noticeBefore =
      typeof data?.noticeBefore === "number" ? data.noticeBefore : (cursor?.noticeBefore ?? 0);
    const preDigest =
      typeof data?.preCuratedDigest === "string"
        ? data.preCuratedDigest
        : (cursor?.preCuratedDigest ?? readCuratedDigest(state.agentDir).digest);

    // An earlier terminal failure or timeout can NEVER be erased by calling wait_drain again
    // with different inputs. Preserve the fail-closed evidence and live signal counts.
    if (state.terminalFailure) {
      const children = readTraceEntries(state.launcherTracePath).slice(traceBefore);
      const childSummary = summarizeChildLifecycle(children);
      const notices = state.notices.slice(noticeBefore);
      const curStore = readCuratedDigest(state.agentDir);
      const prior = state.lastDrainResult;
      return {
        settled: false,
        admissionOk: false,
        outcome: prior?.outcome ?? (state.terminalFailure.outcome === "unclean_shutdown" || state.terminalFailure.outcome === "deliver_error" ? "failed_warning_no_write" : state.terminalFailure.outcome),
        reason: prior?.reason ?? `${state.terminalFailure.code}: ${state.terminalFailure.reason}`,
        terminalFailure: state.terminalFailure,
        childrenLaunched: childSummary.startedCount,
        childrenExited: childSummary.exitedCount,
        childrenRejected: childSummary.rejectedCount,
        hasSaveNotice: notices.some(isSaveNotice),
        hasFailureWarning: notices.some(isFailureWarningNotice),
        storeChanged: curStore.digest !== preDigest,
        writeObservedBy: [] as WriteWitnessSource[],
        curatedFiles: curStore.files,
        notices,
        childInvocations: children,
      };
    }

    const timeoutMs = typeof data?.timeoutMs === "number" ? data.timeoutMs : 30_000;
    const helperStartGraceMs =
      typeof data?.helperStartGraceMs === "number" ? data.helperStartGraceMs : 3_000;
    const expectedWrite = Boolean(data?.expectedWrite);
    const brokerInFlight = typeof data?.brokerInFlight === "number" ? data.brokerInFlight : 0;
    const brokerFailed = Boolean(data?.brokerFailed);
    const brokerHelperRequests: HelperBrokerSummaryInput[] = Array.isArray(data?.helperRequests)
      ? data.helperRequests
      : [];
    const reviewThresholdCrossed =
      typeof data?.reviewThresholdCrossed === "boolean"
        ? data.reviewThresholdCrossed
        : Boolean(cursor?.reviewThresholdCrossed);
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;

    // Wait briefly for helper child/notice/store activity when background review threshold crossed
    // and caller did not supply broker helper records.
    if (reviewThresholdCrossed && brokerHelperRequests.length === 0) {
      const graceEnd = Math.min(deadline, startedAt + helperStartGraceMs);
      while (Date.now() < graceEnd) {
        const children = readTraceEntries(state.launcherTracePath).slice(traceBefore);
        const notices = state.notices.slice(noticeBefore);
        const curStore = readCuratedDigest(state.agentDir);
        if (
          children.length > 0 ||
          notices.length > 0 ||
          curStore.digest !== preDigest ||
          brokerFailed
        ) {
          break;
        }
        await delay(25);
      }
    }

    while (Date.now() < deadline) {
      const children = readTraceEntries(state.launcherTracePath).slice(traceBefore);
      const childSummary = summarizeChildLifecycle(children);
      const notices = state.notices.slice(noticeBefore);
      const curStore = readCuratedDigest(state.agentDir);
      const storeChanged = curStore.digest !== preDigest;

      const evalRes = evaluateDrainState({
        inFlightCount: brokerInFlight,
        helperRequests: brokerHelperRequests,
        expectedWrite,
        brokerFailed,
        notices,
        children: childSummary,
        storeChanged,
      });

      if (!evalRes.ready) {
        await delay(25);
        continue;
      }

      // If a child exited non-zero without a failure warning notice yet, wait briefly for the
      // native warning notice so classification is deterministic.
      if (
        childSummary.anyChildFailed &&
        !evalRes.hasFailureWarning &&
        childSummary.lastExitEndedAtMs !== null &&
        Date.now() - childSummary.lastExitEndedAtMs < Math.min(1_500, deadline - Date.now())
      ) {
        await delay(25);
        continue;
      }

      const finalOutcome: DrainOutcome =
        evalRes.outcome === "pending" ? "interrupted_deadline" : evalRes.outcome;
      const result = {
        settled: evalRes.settled,
        admissionOk: evalRes.admissionOk,
        outcome: finalOutcome,
        reason: evalRes.reason,
        childrenLaunched: childSummary.startedCount,
        childrenExited: childSummary.exitedCount,
        childrenRejected: childSummary.rejectedCount,
        hasSaveNotice: evalRes.hasSaveNotice,
        hasFailureWarning: evalRes.hasFailureWarning,
        storeChanged: evalRes.storeChanged,
        writeObservedBy: evalRes.writeObservedBy,
        curatedFiles: curStore.files,
        notices,
        childInvocations: children,
      };
      state.lastDrainResult = {
        sequence: cursor?.sequence ?? null,
        settled: result.settled,
        admissionOk: result.admissionOk,
        outcome: result.outcome,
        reason: result.reason,
        hasSaveNotice: result.hasSaveNotice,
        hasFailureWarning: result.hasFailureWarning,
        storeChanged: result.storeChanged,
        writeObservedBy: result.writeObservedBy,
      };
      if (!result.admissionOk) {
        latchWorkerTerminalFailure({
          code: "PI_RUN_FAILED_CLOSED",
          reason: `outcome=${result.outcome} reason=${result.reason ?? "unadmitted"}`,
          at: new Date().toISOString(),
          sequence: cursor?.sequence ?? null,
          outcome: result.outcome,
        });
      }
      return result;
    }

    const children = readTraceEntries(state.launcherTracePath).slice(traceBefore);
    const childSummary = summarizeChildLifecycle(children);
    const notices = state.notices.slice(noticeBefore);
    const curStore = readCuratedDigest(state.agentDir);
    const storeChanged = curStore.digest !== preDigest;
    const hasSaveNotice = notices.some(isSaveNotice);
    const hasFailureWarning = notices.some(isFailureWarningNotice);
    const reason =
      expectedWrite && !hasSaveNotice && !storeChanged
        ? "DRAIN_PROPOSED_WRITE_NOT_APPLIED"
        : "DRAIN_DEADLINE_EXCEEDED";
    const timeoutResult = {
      settled: false,
      admissionOk: false,
      outcome: "interrupted_deadline" as DrainOutcome,
      reason,
      childrenLaunched: childSummary.startedCount,
      childrenExited: childSummary.exitedCount,
      childrenRejected: childSummary.rejectedCount,
      hasSaveNotice,
      hasFailureWarning,
      storeChanged,
      writeObservedBy: [] as WriteWitnessSource[],
      curatedFiles: curStore.files,
      notices,
      childInvocations: children,
    };
    state.lastDrainResult = {
      sequence: cursor?.sequence ?? null,
      settled: false,
      admissionOk: false,
      outcome: "interrupted_deadline",
      reason,
      hasSaveNotice,
      hasFailureWarning,
      storeChanged,
      writeObservedBy: [],
    };
    latchWorkerTerminalFailure({
      code: "PI_RUN_FAILED_CLOSED",
      reason: `outcome=interrupted_deadline reason=${reason}`,
      at: new Date().toISOString(),
      sequence: cursor?.sequence ?? null,
      outcome: "interrupted_deadline",
    });
    return timeoutResult;
  }

  if (command === "reopen") {
    assertWorkerAdmissible("PI_REOPEN_BLOCKED_BY_FAILED_DRAIN");
    if (!state.proc || state.proc.exitCode !== null) {
      throw Error("PI_CHILD_NOT_RUNNING");
    }

    const before = state.sessionInfo;
    const shutdown = await stopPiProcess();
    if (!shutdown.clean) {
      latchWorkerTerminalFailure({
        code: "PI_REOPEN_UNCLEAN_SHUTDOWN",
        reason: `shutdownMode=${shutdown.shutdownMode} exitCode=${shutdown.exitCode} signal=${shutdown.signal} processStopped=${shutdown.processStopped}`,
        at: new Date().toISOString(),
        sequence: state.lastDeliverCursor?.sequence ?? null,
        outcome: "unclean_shutdown",
        shutdownReceipt: shutdown,
      });
      throw Error(
        `PI_REOPEN_UNCLEAN_SHUTDOWN: shutdownMode=${shutdown.shutdownMode} exitCode=${shutdown.exitCode} signal=${shutdown.signal} processStopped=${shutdown.processStopped}`,
      );
    }
    state.lastDeliverCursor = null;
    state.lastDrainResult = null;
    const after = await launchPiProcess();
    return {
      before,
      shutdown,
      after,
      distinctProcess: before?.pid !== after.pid,
      distinctSessionId: before?.sessionId !== after.sessionId,
      distinctSessionFile: before?.sessionFile !== after.sessionFile,
    };
  }

  if (command === "observe") {
    return state.observations.at(-1) ?? null;
  }

  if (command === "export") {
    return state.observations;
  }

  if (command === "stop") {
    const shutdown = await stopPiProcess();
    return { stopped: true, shutdown, terminalFailure: state.terminalFailure };
  }

  throw Error("UNSUPPORTED_COMMAND");
}

function runWorker() {
let queue = Promise.resolve();
attachStrictJsonl(process.stdin, (line) => {
  queue = queue.then(async () => {
    let request: any;
    try {
      request = JSON.parse(line);
    } catch {
      process.stdout.write(
        JSON.stringify({ id: null, protocol: 1, error: "INVALID_JSON" }) + "\n",
      );
      return;
    }
    try {
      if (
        request.protocol !== 1 ||
        !(COMMANDS as readonly string[]).includes(request.command)
      ) {
        throw Error("PROTOCOL_VERSION_OR_COMMAND");
      }
      const result = await handlePiTarget(request.command, request.data);
      process.stdout.write(
        JSON.stringify({ id: request.id, protocol: 1, result }) + "\n",
      );
    } catch (error: any) {
      process.stdout.write(
        JSON.stringify({
          id: request.id,
          protocol: 1,
          error: String(error?.message ?? error).slice(0, 240),
        }) + "\n",
      );
    }
    if (request.command === "stop") {
      process.exit(0);
    }
  });
});

process.stdin.on("end", () => {
  queue = queue.finally(async () => {
    await stopPiProcess();
  });
});
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runWorker();
