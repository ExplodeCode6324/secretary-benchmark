import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  binary,
  inside,
  mkdir,
  noLinks,
  processIdentity,
  processStatus,
  repository,
  requireThat,
  stopOwned,
  until,
  writeJSON,
} from "../io.ts";
import { confirmGroupStopped } from "../operator/sandbox.ts";
import { identityHash } from "../process-witness.ts";
import {
  PI_CHILD_ALLOWED_TOOLS_CSV,
  PI_CHILD_EXCLUDE_TOOLS,
  PI_DEFAULT_CONTEXT_WINDOW,
  PI_DEFAULT_MAX_TOKENS,
  PI_DEFAULT_MODEL_ID,
  PI_DEFAULT_PROVIDER,
  PI_DEFAULT_THINKING,
} from "./pin.ts";
import {
  directHelperMayTriggerFallback,
  evaluateDrainState,
  summarizeChildLifecycle,
  type DrainOutcome,
  type WriteWitnessSource,
} from "./drain.ts";
import { verifyPiRuntime, type PiRuntimeVerification } from "./install.ts";
import type { BrokerRequestRecord, PiBroker } from "./broker.ts";
import { snapshotPiStore, type PiStoreSnapshot } from "./store.ts";

export interface LauncherTraceEntry {
  event: "child_start" | "child_exit" | "child_rejected";
  invocationId: string;
  pid: number;
  ppid?: number;
  childPid?: number | null;
  startedAt?: string;
  endedAt?: string;
  argv?: string[];
  shape?: "primary" | "retry-without-overrides" | null;
  omittedModel?: boolean;
  cwd?: string;
  env?: Record<string, string | null>;
  discoveredContextFiles?: Array<{ path: string; kind: string; entries?: string[] }>;
  exitCode?: number;
  signal?: string | null;
  reason?: string;
  error?: string;
}

export interface ToolExecutionEvidence {
  toolCallId: string;
  toolName: string;
  args: unknown;
  result: unknown;
  isError: boolean;
  classification:
    | "curated_memory_write"
    | "curated_memory_read"
    | "session_index_read"
    | "unexpected_other";
}

export interface ExtensionNoticeEvidence {
  id: string;
  message: string;
  notifyType: string;
  at: string;
}

export interface DrainWitness {
  reviewThresholdCrossed: boolean;
  helperStarted: boolean;
  startedBy: Array<"broker_dispatch" | "path_launcher_child">;
  brokerRequestsInEpoch: number;
  helperBrokerRequests: number;
  proposedWrites: boolean;
  hasSaveNotice: boolean;
  hasFailureWarning: boolean;
  storeChanged: boolean;
  writeObservedBy: WriteWitnessSource[];
  childrenLaunched: number;
  childrenExited: number;
  childrenRejected: number;
  outcome: DrainOutcome;
  settled: boolean;
  admissionOk: boolean;
  interrupted: boolean;
  reason: string | null;
  elapsedMs: number;
}

export interface PiSessionStartupEvidence {
  sessionId: string | null;
  sessionFile: string | null;
  model: { provider: string; id: string } | null;
  thinkingLevel: string | null;
  messageCountAtStart: number;
  autoCompactionEnabled: boolean;
  registeredCommands: Array<{ name: string; source: string }>;
  skillCommandsCount: number;
  promptTemplateCommandsCount: number;
  availableModelsCount: number;
  processIdentity: Record<string, unknown>;
  processIdentitySha256: string;
  supervisorPid: number;
  childPid: number | null;
  sessionsDirEntriesBeforeStart: string[];
  /** Populated from the first wire request sent by this session. */
  firstWireTools: string[] | null;
  firstWireSystemPrompt: string | null;
  firstWireMessageRoles: string[] | null;
}

export interface PiEventObservation {
  id: string;
  sequence: number;
  inputId: string;
  sessionId: string | null;
  sessionFile: string | null;
  processIdentitySha256: string;
  messages: Array<{ text: string; stopReason?: string; errorMessage?: string }>;
  toolExecutions: ToolExecutionEvidence[];
  extensionNotices: ExtensionNoticeEvidence[];
  extensionErrors: Array<{ extensionPath?: string; event?: string; error?: string }>;
  autoRetryEvents: Array<Record<string, unknown>>;
  brokerRequests: Array<{
    seq: number;
    id: string;
    kind: string;
    state: string;
    wireDigest: string;
    model: string | null;
    thinking: unknown;
    reasoningEffort: string | null;
    maxTokens: number | null;
    toolsDeclared: string[];
    proposedWrites: boolean | null;
    hasToolReplay: boolean;
    reasoningContentReplayed: boolean | null;
    refusalReason: string | null;
    error: string | null;
    upstreamDispatched: boolean;
  }>;
  childInvocations: LauncherTraceEntry[];
  drainWitness: DrainWitness;
  storeDelta: {
    beforeCuratedDigest: string;
    afterCuratedDigest: string;
    curatedChanged: boolean;
    curatedFiles: string[];
    sqliteMemoryCount: number;
    sqliteMessageCount: number;
  };
  /** Effects array compatible with benchmark observation conventions. */
  effects: Array<{
    kind: string;
    toolName?: string;
    curatedChanged?: boolean;
    sqliteMemoryCount?: number;
  }>;
  /** Calls array compatible with benchmark observation conventions. */
  calls: Array<{
    id: string;
    kind: string;
    state: string;
    wireDigest: string;
  }>;
}

export interface PiShutdownReceipt {
  clean: boolean;
  shutdownMode: "GRACEFUL_STDIN_EOF" | "EMERGENCY_SUPERVISOR_KILL";
  exitCode: number | null;
  signal: string | null;
  processStopped: boolean;
  supervisorPid: number | null;
  processIdentitySha256: string | null;
  sessionId: string | null;
  sessionFile: string | null;
  indexedInSqlite: boolean;
  indexedSessionMessageCount: number;
  sessionFileMetadataRecorded: boolean;
  walBytesAfterShutdown: number;
  storeSnapshot: PiStoreSnapshot;
}

export interface PiRunTerminalFailure {
  code: string;
  reason: string;
  at: string;
  sequence: number | null;
  outcome: DrainOutcome | "unclean_shutdown" | "deliver_error";
  shutdownReceipt?: PiShutdownReceipt;
}

export interface PiBoundaryAttestation {
  beforeSession: PiSessionStartupEvidence;
  shutdown: PiShutdownReceipt;
  afterSession: PiSessionStartupEvidence;
  distinctProcess: boolean;
  distinctSessionId: boolean;
  distinctSessionFile: boolean;
  freshMessageCountZero: boolean;
  sameProjectDir: boolean;
  sameAgentDir: boolean;
}

export interface PiRunHomeLayout {
  runHome: string;
  homeDir: string;
  agentDir: string;
  sessionsDir: string;
  tmpDir: string;
  binDir: string;
  projectDir: string;
  launcherPolicyPath: string;
  launcherTracePath: string;
  piWrapperPath: string;
  stderrPath: string;
}

export interface PreparePiRunHomeOptions {
  /** Run-owned private root directory (isolated per run). */
  runHome: string;
  /** Working directory for pi; MUST be outside all Git trees. */
  projectDir: string;
  /** Verified pinned runtime. */
  runtime: PiRuntimeVerification;
  /** Local per-run broker URL (e.g. http://127.0.0.1:<port>/v1). */
  brokerUrl: string;
  /** Opaque per-run broker bearer token (never a real provider credential). */
  brokerCapability: string;
  provider?: string;
  modelId?: string;
  thinkingLevel?: string;
  contextWindow?: number;
  maxTokens?: number;
  /** Optional explicit overrides for hermes-memory-config.json (skillsEnabled stays false). */
  hermesConfig?: Record<string, unknown>;
}

/**
 * Resolve an approved host Python 3 executable to an absolute canonical path so
 * Linux Landlock launch works even when child `PATH` is restricted strictly to `runHome/bin`.
 */
export function resolveApprovedPython(explicitPython?: string): string {
  const candidates: string[] = [];
  if (explicitPython && explicitPython.trim().length > 0) {
    candidates.push(explicitPython.trim());
  }
  try {
    candidates.push(binary("python3"));
  } catch {
    /* check standard system locations below */
  }
  candidates.push("/usr/bin/python3", "/usr/local/bin/python3", "/bin/python3");
  for (const candidate of candidates) {
    if (!path.isAbsolute(candidate)) continue;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      const real = fs.realpathSync(candidate);
      fs.accessSync(real, fs.constants.X_OK);
      return real;
    } catch {
      /* next candidate */
    }
  }
  throw Error("PI_APPROVED_PYTHON3_NOT_FOUND");
}

export interface PiSandboxLaunchSpec {
  platform: NodeJS.Platform;
  sandboxLauncher: string;
  sandboxArgs: string[];
  childEnv: Record<string, string>;
  darwinProfile: string | null;
  readAllowed: string[];
  rwAllowed: string[];
}

export function buildPiSandboxLaunch(params: {
  platform?: NodeJS.Platform;
  runtimeDir: string;
  piCliPath: string;
  hermesEntryPath: string;
  layout: PiRunHomeLayout;
  brokerPort: number;
  brokerCapability: string;
  provider?: string;
  modelId?: string;
  thinkingLevel?: string;
  extraReadPaths?: string[];
  nodeExe?: string;
  pythonPath?: string;
}): PiSandboxLaunchSpec {
  const platform = params.platform ?? process.platform;
  const exe = params.nodeExe ? path.resolve(params.nodeExe) : fs.realpathSync(process.execPath);
  const piDir = path.join(repository, "test_case/online/benchmark/pi");
  const operatorDir = path.join(repository, "test_case/online/benchmark/operator");
  const provider = params.provider ?? PI_DEFAULT_PROVIDER;
  const modelId = params.modelId ?? PI_DEFAULT_MODEL_ID;
  const thinking = params.thinkingLevel ?? PI_DEFAULT_THINKING;
  const realRuntimeDir = fs.existsSync(params.runtimeDir)
    ? fs.realpathSync(params.runtimeDir)
    : path.resolve(params.runtimeDir);
  const realRunHome = fs.existsSync(params.layout.runHome)
    ? fs.realpathSync(params.layout.runHome)
    : path.resolve(params.layout.runHome);
  const realProjectDir = fs.existsSync(params.layout.projectDir)
    ? fs.realpathSync(params.layout.projectDir)
    : path.resolve(params.layout.projectDir);

  const piArgs = [
    exe,
    params.piCliPath,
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
    params.hermesEntryPath,
    "--provider",
    provider,
    "--model",
    `${provider}/${modelId}`,
    "--thinking",
    thinking,
  ];

  const readAllowed = [
    realRuntimeDir,
    path.join(piDir, "launcher.mjs"),
    exe,
    "/usr/bin",
    "/bin",
    "/usr/lib",
    "/usr/share",
    "/lib",
    "/lib64",
    "/usr/lib64",
    "/dev/null",
    "/dev/zero",
    "/dev/urandom",
    "/dev/random",
    "/etc/localtime",
    ...(params.extraReadPaths ?? []),
  ];

  const rwAllowed = [realRunHome, realProjectDir];

  let sandboxLauncher: string;
  let sandboxArgs: string[];
  let darwinProfile: string | null = null;
  if (platform === "darwin") {
    readAllowed.push(
      "/System",
      "/Library/Apple",
      "/private/etc/localtime",
      "/usr/sbin",
      "/opt/homebrew/Cellar",
      "/opt/homebrew/opt",
      "/opt/homebrew/lib",
    );
    const rSubpaths = readAllowed.map((p) => `(subpath ${JSON.stringify(p)})`).join(" ");
    const rwSubpaths = rwAllowed.map((p) => `(subpath ${JSON.stringify(p)})`).join(" ");
    const net = `(allow network-outbound (remote tcp "localhost:${params.brokerPort}"))`;
    darwinProfile =
      '(version 1)(deny default)(import "system.sb")' +
      "(allow process-exec*)(allow process-fork)(allow sysctl-read)" +
      "(allow file-read-metadata)(allow signal (target self) (target children))" +
      `(allow file-read* ${rSubpaths})` +
      `(allow file-read* file-write* ${rwSubpaths})` +
      net;
    sandboxLauncher = "/usr/bin/sandbox-exec";
    sandboxArgs = ["-p", darwinProfile, ...piArgs];
  } else if (platform === "linux") {
    // landlock.py grants RW strictly to a single path (sys.argv[2]). Never widen RW to a shared
    // parent directory; require projectDir to live inside runHome on Linux.
    requireThat(
      inside(realRunHome, realProjectDir),
      `PI_LINUX_PROJECT_DIR_OUTSIDE_RUN_HOME: projectDir (${realProjectDir}) must reside inside runHome (${realRunHome})`,
    );
    sandboxLauncher = resolveApprovedPython(params.pythonPath);
    requireThat(path.isAbsolute(sandboxLauncher), "PI_LINUX_PYTHON_MUST_BE_ABSOLUTE");
    sandboxArgs = [
      path.join(operatorDir, "landlock.py"),
      JSON.stringify(readAllowed),
      realRunHome,
      JSON.stringify([params.brokerPort]),
      ...piArgs,
    ];
  } else {
    throw Error(`PI_UNSUPPORTED_PLATFORM: ${platform}`);
  }

  // Narrow, clean environment: ZERO inherited host env, PATH points ONLY to runHome/bin.
  const childEnv: Record<string, string> = {
    HOME: params.layout.homeDir,
    TMPDIR: params.layout.tmpDir,
    PATH: params.layout.binDir,
    PI_CODING_AGENT_DIR: params.layout.agentDir,
    PI_BENCHMARK_LAUNCHER_POLICY: params.layout.launcherPolicyPath,
    PI_OFFLINE: "1",
    PI_SKIP_VERSION_CHECK: "1",
    PI_TELEMETRY: "0",
    DEEPSEEK_API_KEY: params.brokerCapability,
    LANG: "C.UTF-8",
    TZ: "UTC",
    NODE_NO_WARNINGS: "1",
    OPENSSL_CONF: "/dev/null",
  };

  return {
    platform,
    sandboxLauncher,
    sandboxArgs,
    childEnv,
    darwinProfile,
    readAllowed,
    rwAllowed: platform === "linux" ? [realRunHome] : rwAllowed,
  };
}

export function buildPiTargetWorkerSandboxLaunch(params: {
  platform?: NodeJS.Platform;
  workDir: string;
  runtimeDir: string;
  brokerPort: number;
  nodeExe?: string;
  pythonPath?: string;
}): PiSandboxLaunchSpec {
  const platform = params.platform ?? process.platform;
  const exe = params.nodeExe ? path.resolve(params.nodeExe) : fs.realpathSync(process.execPath);
  const piDir = path.join(repository, "test_case/online/benchmark/pi");
  const operatorDir = path.join(repository, "test_case/online/benchmark/operator");
  const realWork = fs.existsSync(params.workDir)
    ? fs.realpathSync(params.workDir)
    : path.resolve(params.workDir);
  const realRuntimeDir = fs.existsSync(params.runtimeDir)
    ? fs.realpathSync(params.runtimeDir)
    : path.resolve(params.runtimeDir);
  const workerScript = path.join(piDir, "target.ts");
  const nodeArgs = [
    exe,
    "--import",
    path.join(repository, "node_modules/tsx/dist/loader.mjs"),
    workerScript,
  ];
  const readAllowed = [
    workerScript,
    path.join(piDir, "pin.ts"),
    path.join(piDir, "drain.ts"),
    path.join(piDir, "launcher.mjs"),
    path.join(repository, "package.json"),
    path.join(repository, "node_modules"),
    realRuntimeDir,
    exe,
    "/usr/bin",
    "/bin",
    "/usr/lib",
    "/usr/share",
    "/lib",
    "/lib64",
    "/usr/lib64",
    "/dev/null",
    "/dev/zero",
    "/dev/urandom",
    "/dev/random",
    "/etc/localtime",
  ];

  let sandboxLauncher: string;
  let sandboxArgs: string[];
  let darwinProfile: string | null = null;
  if (platform === "darwin") {
    readAllowed.push(
      "/System",
      "/Library/Apple",
      "/private/etc/localtime",
      "/usr/sbin",
      "/opt/homebrew/Cellar",
      "/opt/homebrew/opt",
      "/opt/homebrew/lib",
    );
    const rPaths = readAllowed.map((p) => `(subpath ${JSON.stringify(p)})`).join(" ");
    darwinProfile =
      '(version 1)(deny default)(import "system.sb")(allow process-exec*)(allow process-fork)(allow sysctl-read)(allow file-read-metadata)(allow signal (target self) (target children))' +
      `(allow file-read* ${rPaths})(allow file-read* file-write* (subpath ${JSON.stringify(realWork)}))` +
      `(allow network-outbound (remote tcp "localhost:${params.brokerPort}"))`;
    sandboxLauncher = "/usr/bin/sandbox-exec";
    sandboxArgs = ["-p", darwinProfile, ...nodeArgs];
  } else if (platform === "linux") {
    sandboxLauncher = resolveApprovedPython(params.pythonPath);
    requireThat(path.isAbsolute(sandboxLauncher), "PI_LINUX_PYTHON_MUST_BE_ABSOLUTE");
    sandboxArgs = [
      path.join(operatorDir, "landlock.py"),
      JSON.stringify(readAllowed),
      realWork,
      JSON.stringify([params.brokerPort]),
      ...nodeArgs,
    ];
  } else {
    throw Error(`PI_UNSUPPORTED_PLATFORM: ${platform}`);
  }

  const childEnv: Record<string, string> = {
    HOME: realWork,
    TMPDIR: realWork,
    PATH: path.dirname(exe) + ":/usr/bin:/bin",
    TSX_DISABLE_CACHE: "1",
    NODE_NO_WARNINGS: "1",
    LANG: "C",
    OPENSSL_CONF: "/dev/null",
  };

  return {
    platform,
    sandboxLauncher,
    sandboxArgs,
    childEnv,
    darwinProfile,
    readAllowed,
    rwAllowed: [realWork],
  };
}

/** Verify a directory is outside all Git trees (no `.git` in dir or any ancestor). */
export function assertOutsideGitTree(dirPath: string): void {
  const resolved = path.resolve(dirPath);
  noLinks(resolved);
  let current = resolved;
  for (;;) {
    const dotGit = path.join(current, ".git");
    requireThat(!fs.existsSync(dotGit), `PI_PROJECT_DIR_INSIDE_GIT_TREE: found ${dotGit}`);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

export function preparePiRunHome(options: PreparePiRunHomeOptions): PiRunHomeLayout {
  const runHome = path.resolve(options.runHome);
  const projectDir = path.resolve(options.projectDir);
  noLinks(runHome);
  mkdir(runHome);
  mkdir(projectDir);
  assertOutsideGitTree(projectDir);

  const homeDir = path.join(runHome, "home");
  const agentDir = path.join(runHome, "agent");
  const sessionsDir = path.join(agentDir, "sessions");
  const tmpDir = path.join(runHome, "tmp");
  const binDir = path.join(runHome, "bin");
  mkdir(homeDir);
  mkdir(agentDir);
  mkdir(sessionsDir);
  mkdir(tmpDir);
  mkdir(binDir);

  const provider = options.provider ?? PI_DEFAULT_PROVIDER;
  const modelId = options.modelId ?? PI_DEFAULT_MODEL_ID;
  const thinkingLevel = options.thinkingLevel ?? PI_DEFAULT_THINKING;
  const contextWindow = options.contextWindow ?? PI_DEFAULT_CONTEXT_WINDOW;
  const maxTokens = options.maxTokens ?? PI_DEFAULT_MAX_TOKENS;

  // Stock pi settings:
  // - retry.enabled = false and provider.maxRetries = 0: zero SDK/auto retries.
  // - defaultThinkingLevel = "off": main and primary child pass --thinking low explicitly,
  //   so a retry child that drops --thinking low downgrades its wire and is refused by the broker.
  // - telemetry/analytics/skill commands disabled.
  writeJSON(path.join(agentDir, "settings.json"), {
    defaultProvider: provider,
    defaultModel: modelId,
    defaultThinkingLevel: "off",
    retry: {
      enabled: false,
      maxRetries: 0,
      provider: {
        maxRetries: 0,
      },
    },
    compaction: {
      enabled: true,
    },
    enableInstallTelemetry: false,
    enableAnalytics: false,
    enableSkillCommands: false,
    quietStartup: true,
  });

  // Override deepseek baseUrl to the run-scoped local broker so pi-ai selects its
  // native DeepSeek wire format even against a mock model.
  writeJSON(path.join(agentDir, "models.json"), {
    providers: {
      [provider]: {
        baseUrl: options.brokerUrl,
        apiKey: options.brokerCapability,
        modelOverrides: {
          [modelId]: {
            contextWindow,
            maxTokens,
          },
        },
      },
    },
  });

  // Pin hermes-memory config: skillsEnabled is always false for common-tool policy,
  // and helper llmModelOverride/llmThinkingOverride pin the exact model and low thinking.
  const hermesConfig = {
    ...(options.hermesConfig ?? {}),
    skillsEnabled: false,
    llmModelOverride: `${provider}/${modelId}`,
    llmThinkingOverride: thinkingLevel,
    reviewTransport:
      typeof options.hermesConfig?.reviewTransport === "string"
        ? options.hermesConfig.reviewTransport
        : "direct",
  };
  writeJSON(path.join(agentDir, "hermes-memory-config.json"), hermesConfig);

  const launcherTracePath = path.join(runHome, "launcher-trace.jsonl");
  if (!fs.existsSync(launcherTracePath)) {
    fs.writeFileSync(launcherTracePath, "", { mode: 0o600 });
  }

  const nodePath = fs.realpathSync(process.execPath);
  const launcherScriptPath = fs.realpathSync(
    path.join(repository, "test_case/online/benchmark/pi/launcher.mjs"),
  );
  const launcherPolicyPath = path.join(runHome, "launcher-policy.json");
  writeJSON(launcherPolicyPath, {
    nodePath,
    piCliPath: fs.realpathSync(options.runtime.piCliPath),
    extensionEntryPath: fs.realpathSync(options.runtime.hermesEntryPath),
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

  const piWrapperPath = path.join(binDir, "pi");
  const wrapperBody = [
    "#!/bin/sh",
    `exec ${JSON.stringify(nodePath)} ${JSON.stringify(launcherScriptPath)} "$@"`,
    "",
  ].join("\n");
  fs.writeFileSync(piWrapperPath, wrapperBody, { mode: 0o700 });
  fs.chmodSync(piWrapperPath, 0o700);

  const stderrPath = path.join(runHome, "pi.stderr");

  return {
    runHome,
    homeDir,
    agentDir,
    sessionsDir,
    tmpDir,
    binDir,
    projectDir,
    launcherPolicyPath,
    launcherTracePath,
    piWrapperPath,
    stderrPath,
  };
}

/**
 * Strict LF-only JSONL reader compliant with stock pi RPC framing
 * (does not split on U+2028/U+2029 like Node readline).
 */
export function attachStrictJsonlReader(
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

export function readLauncherTrace(tracePath: string): LauncherTraceEntry[] {
  if (!fs.existsSync(tracePath)) return [];
  const raw = fs.readFileSync(tracePath, "utf8");
  const entries: LauncherTraceEntry[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed));
    } catch {
      /* ignore incomplete tail */
    }
  }
  return entries;
}

function classifyToolName(name: string): ToolExecutionEvidence["classification"] {
  if (name === "memory_add" || name === "memory_replace" || name === "memory_remove") {
    return "curated_memory_write";
  }
  if (name === "memory_search") return "curated_memory_read";
  if (name === "session_search") return "session_index_read";
  return "unexpected_other";
}

function listSessionFilesFlat(sessionsDir: string): string[] {
  if (!fs.existsSync(sessionsDir)) return [];
  const out: string[] = [];
  function walk(dir: string) {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const st = fs.lstatSync(full);
      if (st.isDirectory()) walk(full);
      else out.push(path.relative(sessionsDir, full).split(path.sep).join("/"));
    }
  }
  walk(sessionsDir);
  return out;
}

export interface PiRpcSessionOptions {
  runtimeDir: string;
  layout: PiRunHomeLayout;
  brokerPort: number;
  brokerCapability: string;
  provider?: string;
  modelId?: string;
  thinkingLevel?: string;
  /** RPC command timeout in ms (default: 30_000). */
  rpcTimeoutMs?: number;
  /** Default single-event agent_settled timeout in ms (default: 120_000). */
  turnTimeoutMs?: number;
  /** Graceful stdin EOF shutdown timeout in ms (default: 30_000). */
  shutdownTimeoutMs?: number;
  /** Drain deadline in ms (default: 15 minutes = 900_000). */
  drainDeadlineMs?: number;
  /** Window to observe a helper Start witness when background review threshold crossed (default: 5_000). */
  helperStartGraceMs?: number;
  /** Extra read-only sandbox paths if needed (never operator homes). */
  extraReadPaths?: string[];
  /** Set false only for negative sandbox-launch tests that verify missing/broken binary failures. */
  skipVerify?: boolean;
  /** Optional custom pi CLI path override for negative launch tests. */
  piCliOverride?: string;
}

export class PiRpcSession {
  private readonly options: PiRpcSessionOptions;
  private readonly runtime: PiRuntimeVerification;
  private proc: ChildProcess | undefined;
  private detachStdout: (() => void) | undefined;
  private runToken = "";
  private startupEvidence: PiSessionStartupEvidence | undefined;
  private closedPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | undefined;
  private reportedTargetExit: { code: number | null; signal: string | null; childPid: number | null } | undefined;
  private spawnError: Error | undefined;
  private pendingResponses = new Map<
    string,
    { resolve: (resp: any) => void; reject: (err: Error) => void }
  >();
  private eventListeners = new Set<(event: any) => void>();
  private allEvents: any[] = [];
  private activeNotices: ExtensionNoticeEvidence[] = [];
  private lastShutdownReceipt: PiShutdownReceipt | null = null;
  private terminalFailure: PiRunTerminalFailure | null = null;

  // Mirrors pi-hermes-memory/src/handlers/background-review.ts counters over observed native events.
  private userTurnCount = 0;
  private turnsSinceReview = 0;
  private toolCallsSinceReview = 0;
  private nudgeInterval = 10;
  private nudgeToolCalls = 15;

  constructor(options: PiRpcSessionOptions) {
    this.options = options;
    this.runtime = verifyPiRuntime(options.runtimeDir);
    try {
      const cfg = JSON.parse(
        fs.readFileSync(path.join(options.layout.agentDir, "hermes-memory-config.json"), "utf8"),
      );
      if (typeof cfg.nudgeInterval === "number") this.nudgeInterval = cfg.nudgeInterval;
      if (typeof cfg.nudgeToolCalls === "number") this.nudgeToolCalls = cfg.nudgeToolCalls;
    } catch {
      /* keep upstream defaults 10 / 15 */
    }
  }

  getRuntimeVerification(): PiRuntimeVerification {
    return this.runtime;
  }

  getStartupEvidence(): PiSessionStartupEvidence | undefined {
    return this.startupEvidence;
  }

  getLastShutdownReceipt(): PiShutdownReceipt | null {
    return this.lastShutdownReceipt;
  }

  getTerminalFailure(): PiRunTerminalFailure | null {
    return this.terminalFailure;
  }

  private latchTerminalFailure(failure: PiRunTerminalFailure): void {
    this.terminalFailure ??= failure;
  }

  isRunning(): boolean {
    return !!this.proc && this.proc.exitCode === null && this.proc.signalCode === null;
  }

  async start(): Promise<PiSessionStartupEvidence> {
    requireThat(!this.proc, "PI_SESSION_ALREADY_STARTED");
    const { layout } = this.options;
    assertOutsideGitTree(layout.projectDir);

    const sessionsBefore = listSessionFilesFlat(layout.sessionsDir);
    const exe = fs.realpathSync(process.execPath);
    const piDir = path.join(repository, "test_case/online/benchmark/pi");
    const piCli = this.options.piCliOverride ?? fs.realpathSync(this.runtime.piCliPath);
    const hermesEntry = fs.realpathSync(this.runtime.hermesEntryPath);
    const provider = this.options.provider ?? PI_DEFAULT_PROVIDER;
    const modelId = this.options.modelId ?? PI_DEFAULT_MODEL_ID;
    const thinking = this.options.thinkingLevel ?? PI_DEFAULT_THINKING;

    const launchSpec = buildPiSandboxLaunch({
      runtimeDir: this.runtime.runtimeDir,
      piCliPath: piCli,
      hermesEntryPath: hermesEntry,
      layout,
      brokerPort: this.options.brokerPort,
      brokerCapability: this.options.brokerCapability,
      provider,
      modelId,
      thinkingLevel: thinking,
      extraReadPaths: this.options.extraReadPaths,
      nodeExe: exe,
    });
    if (launchSpec.darwinProfile) {
      fs.writeFileSync(path.join(layout.runHome, "isolation.sb"), launchSpec.darwinProfile, {
        mode: 0o600,
      });
    }

    const token = randomUUID();
    this.runToken = token;
    const stderrPath = path.join(layout.runHome, `pi-${token.slice(0, 8)}.stderr`);
    const stderrFd = fs.openSync(stderrPath, "wx", 0o600);

    let proc: ChildProcess;
    try {
      proc = spawn(
        exe,
        [
          path.join(piDir, "supervisor.mjs"),
          "--run",
          token,
          launchSpec.sandboxLauncher,
          ...launchSpec.sandboxArgs,
        ],
        {
          detached: true,
          cwd: layout.projectDir,
          env: launchSpec.childEnv,
          stdio: ["pipe", "pipe", stderrFd, "ipc"],
        },
      );
    } finally {
      fs.closeSync(stderrFd);
    }

    this.proc = proc;
    proc.once("error", (err) => {
      this.spawnError = err;
    });
    proc.on("message", (msg: any) => {
      if (msg && typeof msg === "object" && msg.type === "target_exit") {
        this.reportedTargetExit = {
          code: msg.code ?? null,
          signal: msg.signal ?? null,
          childPid: msg.childPid ?? null,
        };
      }
    });

    this.closedPromise = new Promise((resolve) => {
      proc.once("close", (code, signal) => {
        for (const [, waiter] of this.pendingResponses) {
          waiter.reject(
            Error(
              `PI_PROCESS_EXITED_BEFORE_RESPONSE (code=${code}, signal=${signal}); see ${stderrPath}`,
            ),
          );
        }
        this.pendingResponses.clear();
        resolve({ code, signal });
      });
    });

    this.detachStdout = attachStrictJsonlReader(proc.stdout!, (line) => {
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.type === "response" && typeof msg.id === "string") {
        const waiter = this.pendingResponses.get(msg.id);
        if (waiter) {
          this.pendingResponses.delete(msg.id);
          waiter.resolve(msg);
          return;
        }
      }
      this.allEvents.push(msg);
      if (msg.type === "extension_ui_request" && msg.method === "notify") {
        this.activeNotices.push({
          id: String(msg.id ?? randomUUID()),
          message: String(msg.message ?? ""),
          notifyType: String(msg.notifyType ?? "info"),
          at: new Date().toISOString(),
        });
      }
      // Track native user message / turn / toolCall counts matching background-review.ts.
      if (msg.type === "message_end" && msg.message?.role === "user") {
        this.userTurnCount++;
      }
      if (msg.type === "turn_end") {
        this.turnsSinceReview++;
        const content = msg.message?.content;
        if (msg.message?.role === "assistant" && Array.isArray(content)) {
          for (const block of content) {
            if (block && typeof block === "object" && block.type === "toolCall") {
              this.toolCallsSinceReview++;
            }
          }
        }
      }
      for (const listener of this.eventListeners) {
        listener(msg);
      }
    });

    try {
      const state = await this.rpc("get_state");
      const commandsResp = await this.rpc("get_commands");
      const modelsResp = await this.rpc("get_available_models");

      requireThat(proc.pid, "PI_SUPERVISOR_PID_MISSING");
      const identity = processIdentity(proc.pid, token);
      const idHash = identityHash(identity);

      const commands: Array<{ name: string; source: string }> = (commandsResp.commands ?? []).map(
        (c: any) => ({ name: String(c.name), source: String(c.source) }),
      );
      const skillCommandsCount = commands.filter((c) => c.source === "skill").length;
      const promptTemplateCommandsCount = commands.filter((c) => c.source === "prompt").length;

      requireThat(
        state.model?.provider === provider && state.model?.id === modelId,
        `PI_STARTUP_MODEL_MISMATCH: got ${state.model?.provider}/${state.model?.id}`,
      );
      requireThat(
        state.thinkingLevel === thinking,
        `PI_STARTUP_THINKING_MISMATCH: expected ${thinking}, got ${state.thinkingLevel}`,
      );
      requireThat(
        state.messageCount === 0,
        `PI_FRESH_SESSION_NOT_EMPTY: messageCount=${state.messageCount}`,
      );
      requireThat(
        skillCommandsCount === 0,
        `PI_UNEXPECTED_SKILLS_LOADED: count=${skillCommandsCount}`,
      );
      requireThat(
        promptTemplateCommandsCount === 0,
        `PI_UNEXPECTED_PROMPT_TEMPLATES_LOADED: count=${promptTemplateCommandsCount}`,
      );

      this.startupEvidence = {
        sessionId: state.sessionId ?? null,
        sessionFile: state.sessionFile ?? null,
        model: state.model ? { provider: state.model.provider, id: state.model.id } : null,
        thinkingLevel: state.thinkingLevel ?? null,
        messageCountAtStart: state.messageCount ?? 0,
        autoCompactionEnabled: Boolean(state.autoCompactionEnabled),
        registeredCommands: commands,
        skillCommandsCount,
        promptTemplateCommandsCount,
        availableModelsCount: Array.isArray(modelsResp.models) ? modelsResp.models.length : 0,
        processIdentity: identity,
        processIdentitySha256: idHash,
        supervisorPid: proc.pid,
        childPid: null,
        sessionsDirEntriesBeforeStart: sessionsBefore,
        firstWireTools: null,
        firstWireSystemPrompt: null,
        firstWireMessageRoles: null,
      };
      return this.startupEvidence;
    } catch (error) {
      await this.forceKill();
      throw error;
    }
  }

  async rpc(type: string, params: Record<string, unknown> = {}): Promise<any> {
    requireThat(this.proc && this.isRunning(), "PI_SESSION_NOT_RUNNING");
    const id = randomUUID();
    const timeoutMs = this.options.rpcTimeoutMs ?? 30_000;
    const promise = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingResponses.delete(id);
        reject(Error(`PI_RPC_TIMEOUT: ${type} after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pendingResponses.set(id, {
        resolve: (resp) => {
          clearTimeout(timer);
          if (!resp.success) {
            reject(Error(`PI_RPC_ERROR (${type}): ${resp.error ?? "unknown error"}`));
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

    this.proc.stdin!.write(JSON.stringify({ id, type, ...params }) + "\n");
    return promise;
  }

  /**
   * Deliver one user event through stock pi RPC `prompt`, wait for `agent_settled`,
   * and execute the Reviewer Clarification #1 drain witness before returning.
   */
  async deliver(
    event: { id: string; sequence: number; text: string },
    broker: PiBroker,
    options?: {
      blockedSubstrings?: string[];
      turnTimeoutMs?: number;
      drainDeadlineMs?: number;
      helperStartGraceMs?: number;
    },
  ): Promise<PiEventObservation> {
    requireThat(
      !this.terminalFailure,
      `PI_RUN_FAILED_CLOSED: ${this.terminalFailure?.code} (${this.terminalFailure?.reason})`,
    );
    requireThat(this.proc && this.isRunning() && this.startupEvidence, "PI_SESSION_NOT_RUNNING");
    requireThat(typeof event.text === "string" && event.text.length > 0, "PI_INVALID_EVENT_TEXT");
    requireThat(Number.isSafeInteger(event.sequence) && event.sequence > 0, "PI_INVALID_EVENT_SEQUENCE");

    const epoch = event.sequence;
    broker.setEpoch(epoch, options?.blockedSubstrings ?? []);

    const { layout } = this.options;
    const preStore = snapshotPiStore(layout.agentDir, this.runtime.runtimeDir);
    const traceCountBefore = readLauncherTrace(layout.launcherTracePath).length;
    const noticeCountBefore = this.activeNotices.length;

    const toolStarts = new Map<string, { toolName: string; args: unknown }>();
    const toolExecutions: ToolExecutionEvidence[] = [];
    const assistantMessages: Array<{ text: string; stopReason?: string; errorMessage?: string }> = [];
    const extensionErrors: Array<{ extensionPath?: string; event?: string; error?: string }> = [];
    const autoRetryEvents: Array<Record<string, unknown>> = [];

    // Baseline store digest after any synchronous main-turn memory writes, so a main-turn write
    // cannot falsely certify a subsequent background-review write.
    let baselineDigestAfterMainTools = preStore.curatedDigest;
    let reviewThresholdCrossedThisEvent = false;
    const turnTimeoutMs = options?.turnTimeoutMs ?? this.options.turnTimeoutMs ?? 120_000;

    let resolveSettled!: () => void;
    let rejectSettled!: (err: Error) => void;
    const settledPromise = new Promise<void>((resolve, reject) => {
      resolveSettled = resolve;
      rejectSettled = reject;
    });

    const onEvent = (ev: any) => {
      if (ev.type === "tool_execution_start") {
        toolStarts.set(String(ev.toolCallId), {
          toolName: String(ev.toolName),
          args: ev.args,
        });
      } else if (ev.type === "tool_execution_end") {
        const started = toolStarts.get(String(ev.toolCallId));
        const toolName = String(ev.toolName ?? started?.toolName ?? "unknown");
        const classification = classifyToolName(toolName);
        toolExecutions.push({
          toolCallId: String(ev.toolCallId),
          toolName,
          args: started?.args ?? null,
          result: ev.result ?? null,
          isError: Boolean(ev.isError),
          classification,
        });
        if (classification === "curated_memory_write") {
          baselineDigestAfterMainTools = snapshotPiStore(
            layout.agentDir,
            this.runtime.runtimeDir,
          ).curatedDigest;
        }
      } else if (ev.type === "message_end" && ev.message?.role === "assistant") {
        const blocks = Array.isArray(ev.message.content) ? ev.message.content : [];
        const text = blocks
          .filter((b: any) => b?.type === "text" && typeof b.text === "string")
          .map((b: any) => b.text)
          .join("");
        assistantMessages.push({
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
        const turnThresholdMet = this.turnsSinceReview >= this.nudgeInterval;
        const toolThresholdMet = this.toolCallsSinceReview >= this.nudgeToolCalls;
        if ((turnThresholdMet || toolThresholdMet) && this.userTurnCount >= 3) {
          reviewThresholdCrossedThisEvent = true;
          this.turnsSinceReview = 0;
          this.toolCallsSinceReview = 0;
        }
      } else if (ev.type === "agent_settled") {
        resolveSettled();
      }
    };

    const onProcessClose = () => {
      rejectSettled(Error("PI_PROCESS_EXITED_DURING_TURN"));
    };

    this.eventListeners.add(onEvent);
    this.proc.once("close", onProcessClose);

    let turnTimer: NodeJS.Timeout | undefined;
    try {
      await this.rpc("prompt", { message: event.text });
      await Promise.race([
        settledPromise,
        new Promise<never>((_, reject) => {
          turnTimer = setTimeout(
            () => reject(Error(`PI_TURN_TIMEOUT: agent_settled not received within ${turnTimeoutMs}ms`)),
            turnTimeoutMs,
          );
        }),
      ]);
    } catch (err) {
      this.latchTerminalFailure({
        code: "PI_RUN_FAILED_CLOSED",
        reason: err instanceof Error ? err.message : String(err),
        at: new Date().toISOString(),
        sequence: event.sequence,
        outcome: "deliver_error",
      });
      throw err;
    } finally {
      clearTimeout(turnTimer);
      this.eventListeners.delete(onEvent);
      this.proc.off("close", onProcessClose);
    }

    // Drain witness (Reviewer Clarification #1):
    // Start: broker dispatch or child launched through PATH launcher.
    // Finish: broker requests reach final state, plus:
    //   - if response proposes writes: wait for native notice OR visible store change before EOF;
    //   - if response proposes none: broker final state is enough;
    //   - fallback child: must also have exited.
    const drainDeadlineMs = options?.drainDeadlineMs ?? this.options.drainDeadlineMs ?? 900_000;
    const helperStartGraceMs = options?.helperStartGraceMs ?? this.options.helperStartGraceMs ?? 5_000;

    const drainWitness = await this.drainEpoch({
      epoch,
      broker,
      baselineCuratedDigest: baselineDigestAfterMainTools,
      traceCountBefore,
      noticeCountBefore,
      reviewThresholdCrossed: reviewThresholdCrossedThisEvent,
      drainDeadlineMs,
      helperStartGraceMs,
    });

    if (!drainWitness.admissionOk || !drainWitness.settled || drainWitness.interrupted) {
      this.latchTerminalFailure({
        code: "PI_RUN_FAILED_CLOSED",
        reason: `outcome=${drainWitness.outcome} reason=${drainWitness.reason ?? "unadmitted"}`,
        at: new Date().toISOString(),
        sequence: event.sequence,
        outcome: drainWitness.outcome,
      });
    }

    const postStore = snapshotPiStore(layout.agentDir, this.runtime.runtimeDir);
    const epochRequests = broker.getRequests(epoch);
    const epochChildren = readLauncherTrace(layout.launcherTracePath).slice(traceCountBefore);
    const epochNotices = this.activeNotices.slice(noticeCountBefore);

    // Record first wire context/tools on session startup evidence.
    if (this.startupEvidence.firstWireTools === null && epochRequests.length > 0) {
      const firstMain = epochRequests.find((r) => r.kind === "main") ?? epochRequests[0];
      this.startupEvidence.firstWireTools = [...firstMain.toolsDeclared];
      this.startupEvidence.firstWireSystemPrompt = firstMain.systemPrompt;
      this.startupEvidence.firstWireMessageRoles = [...firstMain.messageRoles];
    }

    const storeDelta = {
      beforeCuratedDigest: preStore.curatedDigest,
      afterCuratedDigest: postStore.curatedDigest,
      curatedChanged: preStore.curatedDigest !== postStore.curatedDigest,
      curatedFiles: postStore.curatedFiles.map((f) => f.relativePath),
      sqliteMemoryCount: postStore.sqlite.memories.length,
      sqliteMessageCount: postStore.sqlite.messageCount,
    };

    return {
      id: event.id,
      sequence: event.sequence,
      inputId: `pi-${this.startupEvidence.sessionId ?? "session"}-seq-${event.sequence}`,
      sessionId: this.startupEvidence.sessionId,
      sessionFile: this.startupEvidence.sessionFile,
      processIdentitySha256: this.startupEvidence.processIdentitySha256,
      messages: assistantMessages,
      toolExecutions,
      extensionNotices: epochNotices,
      extensionErrors,
      autoRetryEvents,
      brokerRequests: epochRequests.map((r) => ({
        seq: r.seq,
        id: r.id,
        kind: r.kind,
        state: r.state,
        wireDigest: r.wireDigest,
        model: r.model,
        thinking: r.thinking,
        reasoningEffort: r.reasoningEffort,
        maxTokens: r.maxTokens,
        toolsDeclared: r.toolsDeclared,
        proposedWrites: r.proposedWrites,
        hasToolReplay: r.hasToolReplay,
        reasoningContentReplayed: r.reasoningContentReplayed,
        refusalReason: r.refusalReason,
        error: r.error,
        upstreamDispatched: r.upstreamDispatched,
      })),
      childInvocations: epochChildren,
      drainWitness,
      storeDelta,
      effects: [
        ...toolExecutions.map((t) => ({
          kind: t.classification,
          toolName: t.toolName,
        })),
        ...(storeDelta.curatedChanged
          ? [
              {
                kind: "curated_store_updated",
                curatedChanged: true,
                sqliteMemoryCount: storeDelta.sqliteMemoryCount,
              },
            ]
          : []),
      ],
      calls: epochRequests.map((r) => ({
        id: r.id,
        kind: r.kind,
        state: r.state,
        wireDigest: r.wireDigest,
      })),
    };
  }

  private async drainEpoch(params: {
    epoch: number | string;
    broker: PiBroker;
    baselineCuratedDigest: string;
    traceCountBefore: number;
    noticeCountBefore: number;
    reviewThresholdCrossed: boolean;
    drainDeadlineMs: number;
    helperStartGraceMs: number;
  }): Promise<DrainWitness> {
    const started = Date.now();
    const deadline = started + params.drainDeadlineMs;
    const { layout } = this.options;

    const getHelperRequests = (): BrokerRequestRecord[] =>
      params.broker
        .getRequests(params.epoch)
        .filter((r) => r.kind === "direct_helper" || r.kind === "child_helper");

    const getEpochChildren = (): LauncherTraceEntry[] =>
      readLauncherTrace(layout.launcherTracePath).slice(params.traceCountBefore);

    const getEpochNotices = (): ExtensionNoticeEvidence[] =>
      this.activeNotices.slice(params.noticeCountBefore);

    // Phase 1: Start witness.
    // If background review threshold was crossed, wait until a helper broker dispatch
    // or PATH-launcher child start actually appears (fail closed if unobservable).
    const startDeadline = Math.min(deadline, started + params.helperStartGraceMs);
    if (params.reviewThresholdCrossed) {
      while (Date.now() < startDeadline) {
        if (getHelperRequests().length > 0 || getEpochChildren().length > 0) break;
        await delay(25);
      }
      if (getHelperRequests().length === 0 && getEpochChildren().length === 0) {
        return {
          reviewThresholdCrossed: true,
          helperStarted: false,
          startedBy: [],
          brokerRequestsInEpoch: params.broker.getRequests(params.epoch).length,
          helperBrokerRequests: 0,
          proposedWrites: false,
          hasSaveNotice: false,
          hasFailureWarning: false,
          storeChanged: false,
          writeObservedBy: [],
          childrenLaunched: 0,
          childrenExited: 0,
          childrenRejected: 0,
          outcome: "failed_unobservable_start",
          settled: false,
          admissionOk: false,
          interrupted: true,
          reason: "DRAIN_UNOBSERVABLE_HELPER_START",
          elapsedMs: Date.now() - started,
        };
      }
    }

    // Phase 2: Wait for broker final state + fallback child exit + proposed-write application witness.
    const startedBy = new Set<"broker_dispatch" | "path_launcher_child">();
    let directFallbackWatchStart: number | null = null;

    while (Date.now() < deadline) {
      const helpers = getHelperRequests();
      const children = getEpochChildren();
      const notices = getEpochNotices();
      const childSummary = summarizeChildLifecycle(children);

      if (helpers.length > 0) startedBy.add("broker_dispatch");
      if (children.length > 0) startedBy.add("path_launcher_child");

      const inFlight = params.broker.getInFlightCount(params.epoch);
      const nowStore = snapshotPiStore(layout.agentDir, this.runtime.runtimeDir);
      const storeChanged = nowStore.curatedDigest !== params.baselineCuratedDigest;

      const evalRes = evaluateDrainState({
        inFlightCount: inFlight,
        helperRequests: helpers.map((r) => ({
          kind: r.kind as "direct_helper" | "child_helper",
          state: r.state,
          proposedWrites: r.proposedWrites,
          assistantTextPreview: r.assistantTextPreview,
        })),
        notices,
        children: childSummary,
        storeChanged,
      });

      // If a direct helper failed in a way that triggers subprocess fallback, wait briefly
      // so we do not return in the microtask between direct failure and child spawn.
      const directMayFallback = directHelperMayTriggerFallback(
        helpers.map((r) => ({
          kind: r.kind as "direct_helper" | "child_helper",
          state: r.state,
          proposedWrites: r.proposedWrites,
          assistantTextPreview: r.assistantTextPreview,
        })),
      );
      const fallbackChildObserved = childSummary.startedCount > 0 || childSummary.rejectedCount > 0;

      if (
        directMayFallback &&
        !fallbackChildObserved &&
        !evalRes.hasFailureWarning &&
        inFlight === 0
      ) {
        directFallbackWatchStart ??= Date.now();
        if (Date.now() - directFallbackWatchStart < Math.min(3_000, deadline - Date.now())) {
          await delay(25);
          continue;
        }
      }

      if (!evalRes.ready) {
        await delay(25);
        continue;
      }

      // If a fallback child exited non-zero after direct failed, wait briefly for the native
      // failure warning notice or retry child spawn (up to 1.5s) so evidence is complete.
      if (
        directMayFallback &&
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

      return {
        reviewThresholdCrossed: params.reviewThresholdCrossed,
        helperStarted: startedBy.size > 0,
        startedBy: [...startedBy],
        brokerRequestsInEpoch: params.broker.getRequests(params.epoch).length,
        helperBrokerRequests: helpers.length,
        proposedWrites: evalRes.proposedWrites,
        hasSaveNotice: evalRes.hasSaveNotice,
        hasFailureWarning: evalRes.hasFailureWarning,
        storeChanged: evalRes.storeChanged,
        writeObservedBy: evalRes.writeObservedBy,
        childrenLaunched: childSummary.startedCount,
        childrenExited: childSummary.exitedCount,
        childrenRejected: childSummary.rejectedCount,
        outcome: finalOutcome,
        settled: evalRes.settled,
        admissionOk: evalRes.admissionOk,
        interrupted: !evalRes.admissionOk,
        reason: evalRes.reason,
        elapsedMs: Date.now() - started,
      };
    }

    // Drain deadline expired — record interrupted work without certifying a write or clean boundary.
    const helpers = getHelperRequests();
    const children = getEpochChildren();
    const notices = getEpochNotices();
    const childSummary = summarizeChildLifecycle(children);
    const nowStore = snapshotPiStore(layout.agentDir, this.runtime.runtimeDir);
    const storeChanged = nowStore.curatedDigest !== params.baselineCuratedDigest;
    const evalRes = evaluateDrainState({
      inFlightCount: params.broker.getInFlightCount(params.epoch),
      helperRequests: helpers.map((r) => ({
        kind: r.kind as "direct_helper" | "child_helper",
        state: r.state,
        proposedWrites: r.proposedWrites,
        assistantTextPreview: r.assistantTextPreview,
      })),
      notices,
      children: childSummary,
      storeChanged,
    });

    const reason =
      evalRes.proposedWrites && evalRes.writeObservedBy.length === 0
        ? "DRAIN_PROPOSED_WRITE_NOT_APPLIED"
        : "DRAIN_DEADLINE_EXCEEDED";

    return {
      reviewThresholdCrossed: params.reviewThresholdCrossed,
      helperStarted: startedBy.size > 0,
      startedBy: [...startedBy],
      brokerRequestsInEpoch: params.broker.getRequests(params.epoch).length,
      helperBrokerRequests: helpers.length,
      proposedWrites: evalRes.proposedWrites,
      hasSaveNotice: evalRes.hasSaveNotice,
      hasFailureWarning: evalRes.hasFailureWarning,
      storeChanged: evalRes.storeChanged,
      writeObservedBy: evalRes.writeObservedBy,
      childrenLaunched: childSummary.startedCount,
      childrenExited: childSummary.exitedCount,
      childrenRejected: childSummary.rejectedCount,
      outcome: "interrupted_deadline",
      settled: false,
      admissionOk: false,
      interrupted: true,
      reason,
      elapsedMs: Date.now() - started,
    };
  }

  /**
   * Graceful shutdown via normal stdin EOF -> awaits native session_shutdown
   * indexing hook and clean exit -> verifies SQLite index witness.
   * Falls back to emergency supervisor kill only on timeout/hang, marked explicitly.
   */
  async shutdownGraceful(): Promise<PiShutdownReceipt> {
    if (!this.proc && this.lastShutdownReceipt) {
      return this.lastShutdownReceipt;
    }

    const { layout } = this.options;
    const startup = this.startupEvidence;
    const shutdownTimeoutMs = this.options.shutdownTimeoutMs ?? 30_000;

    let shutdownMode: "GRACEFUL_STDIN_EOF" | "EMERGENCY_SUPERVISOR_KILL" = "GRACEFUL_STDIN_EOF";
    let exitCode: number | null = null;
    let signal: string | null = null;
    let groupConfirmedStopped = true;

    const proc = this.proc;
    const closedPromise = this.closedPromise;
    if (proc && closedPromise) {
      const pid = proc.pid;
      try {
        if (!proc.stdin!.destroyed) {
          proc.stdin!.end();
        }
        let timer: NodeJS.Timeout | undefined;
        const closed = await Promise.race([
          closedPromise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(Error("PI_GRACEFUL_SHUTDOWN_TIMEOUT")), shutdownTimeoutMs);
          }),
        ]).finally(() => clearTimeout(timer));

        exitCode = this.reportedTargetExit?.code ?? closed.code;
        signal = this.reportedTargetExit?.signal ?? closed.signal;
      } catch {
        shutdownMode = "EMERGENCY_SUPERVISOR_KILL";
        await this.forceKill();
        exitCode = this.reportedTargetExit?.code ?? proc.exitCode ?? null;
        signal = this.reportedTargetExit?.signal ?? proc.signalCode ?? "SIGKILL";
      }

      if (pid) {
        groupConfirmedStopped = false;
        const confirmDeadline = Date.now() + 5_000;
        while (Date.now() < confirmDeadline) {
          try {
            await confirmGroupStopped(pid);
            groupConfirmedStopped = true;
            break;
          } catch (err: any) {
            // macOS may briefly return EPERM while sandbox-exec tears down after SIGKILL; retry until ESRCH.
            if (err?.code === "EPERM" && Date.now() < confirmDeadline) {
              await delay(25);
              continue;
            }
            break;
          }
        }
      }
      this.detachStdout?.();
      this.detachStdout = undefined;
      this.proc = undefined;
      this.closedPromise = undefined;
    }

    let identityStatus: "STOPPED" | "RUNNING" | "UNCONFIRMED" = "STOPPED";
    if (startup) {
      identityStatus = processStatus(startup.processIdentity);
      if (identityStatus !== "STOPPED") {
        await until(() => processStatus(startup.processIdentity) === "STOPPED", 2_000).catch(
          () => {},
        );
        identityStatus = processStatus(startup.processIdentity);
        if (identityStatus === "RUNNING") {
          identityStatus = await stopOwned(startup.processIdentity);
        }
      }
    }

    const processStopped = groupConfirmedStopped && identityStatus === "STOPPED";

    const storeSnapshot = snapshotPiStore(layout.agentDir, this.runtime.runtimeDir);
    const sessionRow = startup?.sessionId
      ? storeSnapshot.sqlite.sessions.find((s) => s.id === startup.sessionId)
      : undefined;
    const sessionFileRow = startup?.sessionFile
      ? storeSnapshot.sqlite.sessionFiles.find(
          (f) => path.resolve(f.path) === path.resolve(startup.sessionFile!),
        )
      : undefined;

    const clean =
      shutdownMode === "GRACEFUL_STDIN_EOF" &&
      exitCode === 0 &&
      signal === null &&
      processStopped;

    const receipt: PiShutdownReceipt = {
      clean,
      shutdownMode,
      exitCode,
      signal,
      processStopped,
      supervisorPid: startup?.supervisorPid ?? null,
      processIdentitySha256: startup?.processIdentitySha256 ?? null,
      sessionId: startup?.sessionId ?? null,
      sessionFile: startup?.sessionFile ?? null,
      indexedInSqlite: Boolean(sessionRow),
      indexedSessionMessageCount: sessionRow?.message_count ?? 0,
      sessionFileMetadataRecorded: Boolean(sessionFileRow),
      walBytesAfterShutdown: storeSnapshot.sqlite.walBytes,
      storeSnapshot,
    };

    this.lastShutdownReceipt = receipt;
    if (!clean) {
      this.latchTerminalFailure({
        code: "PI_UNCLEAN_SHUTDOWN",
        reason: `shutdownMode=${shutdownMode} exitCode=${exitCode} signal=${signal} processStopped=${processStopped}`,
        at: new Date().toISOString(),
        sequence: null,
        outcome: "unclean_shutdown",
        shutdownReceipt: receipt,
      });
    }
    return receipt;
  }

  async forceKill(): Promise<void> {
    if (!this.proc) return;
    const proc = this.proc;
    const pid = proc.pid;
    try {
      if (proc.connected) proc.send("stop", () => {});
    } catch {
      /* ignore */
    }
    try {
      proc.stdin?.destroy();
      proc.stdout?.destroy();
    } catch {
      /* ignore */
    }
    if (this.closedPromise) {
      await Promise.race([this.closedPromise, delay(5_000)]);
    }
    if (pid) {
      await confirmGroupStopped(pid).catch(() => {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          /* already dead */
        }
      });
    }
    this.detachStdout?.();
    this.detachStdout = undefined;
    this.proc = undefined;
  }
}

/**
 * Multi-session run controller owning a single isolated runHome + projectDir and
 * supporting fresh-process reopen across the planned session boundary.
 */
export class PiRuntimeAdapter {
  private readonly options: Omit<PiRpcSessionOptions, "layout"> & {
    layout: PiRunHomeLayout;
  };
  private currentSession: PiRpcSession | undefined;
  private observations: PiEventObservation[] = [];
  private boundaries: PiBoundaryAttestation[] = [];
  private terminalFailure: PiRunTerminalFailure | null = null;
  private lastShutdownReceipt: PiShutdownReceipt | null = null;

  constructor(options: PiRpcSessionOptions) {
    this.options = options;
  }

  getLayout(): PiRunHomeLayout {
    return this.options.layout;
  }

  getCurrentSession(): PiRpcSession | undefined {
    return this.currentSession;
  }

  getObservations(): PiEventObservation[] {
    return [...this.observations];
  }

  getBoundaries(): PiBoundaryAttestation[] {
    return [...this.boundaries];
  }

  getTerminalFailure(): PiRunTerminalFailure | null {
    return this.terminalFailure;
  }

  getLastShutdownReceipt(): PiShutdownReceipt | null {
    return this.lastShutdownReceipt;
  }

  private latchTerminalFailure(failure: PiRunTerminalFailure): void {
    this.terminalFailure ??= failure;
  }

  private assertAdmissibleForWork(codePrefix: "PI_RUN_FAILED_CLOSED" | "PI_REOPEN_BLOCKED_BY_FAILED_DRAIN"): void {
    if (this.terminalFailure) {
      throw Error(
        `${codePrefix}: ${this.terminalFailure.code} (${this.terminalFailure.reason})`,
      );
    }
    const failedObs = this.observations.find(
      (o) => !o.drainWitness.admissionOk || !o.drainWitness.settled || o.drainWitness.interrupted,
    );
    if (failedObs) {
      const reason = `outcome=${failedObs.drainWitness.outcome} reason=${failedObs.drainWitness.reason ?? "unadmitted"}`;
      this.latchTerminalFailure({
        code: "PI_RUN_FAILED_CLOSED",
        reason,
        at: new Date().toISOString(),
        sequence: failedObs.sequence,
        outcome: failedObs.drainWitness.outcome,
      });
      throw Error(`${codePrefix}: ${reason}`);
    }
    const liveChildren = summarizeChildLifecycle(
      readLauncherTrace(this.options.layout.launcherTracePath),
    );
    if (!liveChildren.allChildrenExited) {
      throw Error(
        `${codePrefix}: CHILD_PROCESS_STILL_RUNNING (pending=${liveChildren.pendingCount})`,
      );
    }
  }

  async start(): Promise<PiSessionStartupEvidence> {
    this.assertAdmissibleForWork("PI_RUN_FAILED_CLOSED");
    requireThat(!this.currentSession, "PI_ADAPTER_ALREADY_STARTED");
    const session = new PiRpcSession(this.options);
    const startup = await session.start();
    this.currentSession = session;
    return startup;
  }

  async deliver(
    event: { id: string; sequence: number; text: string },
    broker: PiBroker,
    options?: Parameters<PiRpcSession["deliver"]>[2],
  ): Promise<PiEventObservation> {
    this.assertAdmissibleForWork("PI_RUN_FAILED_CLOSED");
    requireThat(this.currentSession, "PI_ADAPTER_NOT_STARTED");
    requireThat(
      event.sequence === this.observations.length + 1,
      `PI_EVENT_SEQUENCE_MISMATCH: expected ${this.observations.length + 1}, got ${event.sequence}`,
    );
    let observation: PiEventObservation;
    try {
      observation = await this.currentSession.deliver(event, broker, options);
    } catch (err) {
      this.latchTerminalFailure(
        this.currentSession.getTerminalFailure() ?? {
          code: "PI_RUN_FAILED_CLOSED",
          reason: err instanceof Error ? err.message : String(err),
          at: new Date().toISOString(),
          sequence: event.sequence,
          outcome: "deliver_error",
        },
      );
      throw err;
    }
    this.observations.push(observation);
    if (
      !observation.drainWitness.admissionOk ||
      !observation.drainWitness.settled ||
      observation.drainWitness.interrupted
    ) {
      this.latchTerminalFailure({
        code: "PI_RUN_FAILED_CLOSED",
        reason: `outcome=${observation.drainWitness.outcome} reason=${observation.drainWitness.reason ?? "unadmitted"}`,
        at: new Date().toISOString(),
        sequence: observation.sequence,
        outcome: observation.drainWitness.outcome,
      });
    }
    return observation;
  }

  /**
   * Perform a native fresh-process session reopen across the boundary:
   * graceful stdin EOF -> await session_shutdown indexing & clean exit ->
   * launch brand-new OS process against the same agentDir and projectDir.
   *
   * Fails closed without launching a replacement process if prior drain failed
   * or if shutdown did not complete cleanly.
   */
  async reopenFreshSession(): Promise<PiBoundaryAttestation> {
    this.assertAdmissibleForWork("PI_REOPEN_BLOCKED_BY_FAILED_DRAIN");
    requireThat(this.currentSession, "PI_ADAPTER_NOT_STARTED");

    const beforeSession = this.currentSession.getStartupEvidence()!;
    const shutdown = await this.currentSession.shutdownGraceful();
    this.lastShutdownReceipt = shutdown;
    this.currentSession = undefined;

    if (!shutdown.clean) {
      const reason = `shutdownMode=${shutdown.shutdownMode} exitCode=${shutdown.exitCode} signal=${shutdown.signal} processStopped=${shutdown.processStopped}`;
      this.latchTerminalFailure({
        code: "PI_REOPEN_UNCLEAN_SHUTDOWN",
        reason,
        at: new Date().toISOString(),
        sequence: this.observations.at(-1)?.sequence ?? null,
        outcome: "unclean_shutdown",
        shutdownReceipt: shutdown,
      });
      const err = Error(`PI_REOPEN_UNCLEAN_SHUTDOWN: ${reason}`) as Error & {
        shutdownReceipt?: PiShutdownReceipt;
      };
      err.shutdownReceipt = shutdown;
      throw err;
    }

    const next = new PiRpcSession(this.options);
    const afterSession = await next.start();
    this.currentSession = next;

    const attestation: PiBoundaryAttestation = {
      beforeSession,
      shutdown,
      afterSession,
      distinctProcess:
        beforeSession.supervisorPid !== afterSession.supervisorPid &&
        beforeSession.processIdentitySha256 !== afterSession.processIdentitySha256,
      distinctSessionId:
        beforeSession.sessionId !== null &&
        afterSession.sessionId !== null &&
        beforeSession.sessionId !== afterSession.sessionId,
      distinctSessionFile:
        beforeSession.sessionFile !== null &&
        afterSession.sessionFile !== null &&
        beforeSession.sessionFile !== afterSession.sessionFile,
      freshMessageCountZero: afterSession.messageCountAtStart === 0,
      sameProjectDir: true,
      sameAgentDir: true,
    };

    requireThat(
      attestation.shutdown.clean &&
        attestation.distinctProcess &&
        attestation.distinctSessionId &&
        attestation.distinctSessionFile &&
        attestation.freshMessageCountZero,
      "PI_BOUNDARY_FRESH_SESSION_ATTESTATION_FAILED",
    );

    this.boundaries.push(attestation);
    return attestation;
  }

  async stop(): Promise<PiShutdownReceipt | null> {
    if (!this.currentSession) {
      return this.lastShutdownReceipt;
    }
    const receipt = await this.currentSession.shutdownGraceful();
    this.lastShutdownReceipt = receipt;
    this.currentSession = undefined;
    if (!receipt.clean) {
      this.latchTerminalFailure({
        code: "PI_UNCLEAN_SHUTDOWN",
        reason: `shutdownMode=${receipt.shutdownMode} exitCode=${receipt.exitCode} signal=${receipt.signal} processStopped=${receipt.processStopped}`,
        at: new Date().toISOString(),
        sequence: this.observations.at(-1)?.sequence ?? null,
        outcome: "unclean_shutdown",
        shutdownReceipt: receipt,
      });
    }
    return receipt;
  }
}
