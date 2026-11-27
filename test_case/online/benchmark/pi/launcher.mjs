/**
 * Pinned `pi` child launcher placed on the private per-run PATH.
 *
 * Enforces the exact native pi-hermes-memory child argv shapes without adding any
 * flags (e.g. never injects --no-context-files). Records every invocation's raw argv,
 * matched shape, discovered context files, process identity, and exit status.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

const policyPath = process.env.PI_BENCHMARK_LAUNCHER_POLICY;
if (!policyPath) {
  process.stderr.write("pi-benchmark-launcher: missing PI_BENCHMARK_LAUNCHER_POLICY\n");
  process.exit(64);
}

let policy;
try {
  policy = JSON.parse(fs.readFileSync(policyPath, "utf8"));
} catch (error) {
  process.stderr.write(`pi-benchmark-launcher: failed to read policy: ${error}\n`);
  process.exit(64);
}

function appendTrace(record) {
  const line = JSON.stringify(record) + "\n";
  const fd = fs.openSync(policy.traceLogPath, "a", 0o600);
  try {
    fs.writeFileSync(fd, line, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function isInside(root, target) {
  return target === root || target.startsWith(root + path.sep);
}

function discoverContextFiles(cwd, agentDir) {
  const found = [];
  const candidates = [
    path.join(cwd, "AGENTS.md"),
    path.join(cwd, "CLAUDE.md"),
    path.join(cwd, ".pi"),
    path.join(agentDir, "AGENTS.md"),
    path.join(agentDir, "CLAUDE.md"),
    path.join(agentDir, "skills"),
    path.join(agentDir, "prompts"),
    path.join(agentDir, "extensions"),
  ];
  for (const candidate of candidates) {
    try {
      const st = fs.lstatSync(candidate);
      if (st.isFile() || st.isDirectory()) {
        const entries = st.isDirectory() ? fs.readdirSync(candidate).sort() : undefined;
        found.push({
          path: candidate,
          kind: st.isDirectory() ? "directory" : "file",
          ...(entries ? { entries } : {}),
        });
      }
    } catch {
      /* absent */
    }
  }
  return found;
}

function validatePromptArg(promptArg) {
  if (typeof promptArg !== "string" || promptArg.length === 0) {
    return { ok: false, reason: "empty prompt argument" };
  }
  if (promptArg.startsWith("@")) {
    const fileRef = promptArg.slice(1);
    let resolvedFile;
    let resolvedTmp;
    try {
      resolvedFile = fs.realpathSync(fileRef);
      resolvedTmp = fs.realpathSync(policy.expectedTmpDir);
    } catch (error) {
      return { ok: false, reason: `prompt file unreadable: ${error}` };
    }
    if (!isInside(resolvedTmp, resolvedFile)) {
      return {
        ok: false,
        reason: `prompt file outside isolated TMPDIR: ${resolvedFile}`,
      };
    }
  } else if (promptArg.startsWith("-")) {
    return { ok: false, reason: `unexpected trailing flag: ${promptArg}` };
  }
  return { ok: true };
}

function arrayPrefixEquals(actual, expected) {
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (actual[i] !== expected[i]) return false;
  }
  return true;
}

function classifyChildArgv(argv) {
  // Native primary shape (buildChildPiPromptArgs):
  // -p --no-session --model deepseek/<id> --thinking low --no-extensions -e <ext>
  // --tools memory_add,memory_replace,memory_remove --exclude-tools mcp__* <prompt>
  const primaryPrefix = [
    "-p",
    "--no-session",
    "--model",
    policy.expectedModel,
    "--thinking",
    policy.expectedThinking,
    "--no-extensions",
    "-e",
    policy.extensionEntryPath,
    "--tools",
    policy.allowedTools,
    "--exclude-tools",
    policy.expectedExcludeTools,
  ];
  if (argv.length === primaryPrefix.length + 1 && arrayPrefixEquals(argv.slice(0, primaryPrefix.length), primaryPrefix)) {
    const promptCheck = validatePromptArg(argv[primaryPrefix.length]);
    if (!promptCheck.ok) return { allowed: false, shape: null, omittedModel: false, reason: promptCheck.reason };
    return { allowed: true, shape: "primary", omittedModel: false, reason: null };
  }

  // Native retry-without-overrides shape (basePromptArgs in pi-child-process.ts:320-330):
  // Drops --thinking low (and also omits --model when caller did not pass activeModel,
  // as in unmodified pi-hermes-memory@0.11.0 auto-consolidate.ts:438,504).
  // Broker refuses its downgraded wire and fails closed with zero upstream sends.
  const retryWithModelPrefix = [
    "-p",
    "--no-session",
    "--model",
    policy.expectedModel,
    "--no-extensions",
    "-e",
    policy.extensionEntryPath,
    "--tools",
    policy.allowedTools,
    "--exclude-tools",
    policy.expectedExcludeTools,
  ];
  if (
    argv.length === retryWithModelPrefix.length + 1 &&
    arrayPrefixEquals(argv.slice(0, retryWithModelPrefix.length), retryWithModelPrefix)
  ) {
    const promptCheck = validatePromptArg(argv[retryWithModelPrefix.length]);
    if (!promptCheck.ok) return { allowed: false, shape: null, omittedModel: false, reason: promptCheck.reason };
    return { allowed: true, shape: "retry-without-overrides", omittedModel: false, reason: null };
  }

  const retryWithoutModelPrefix = [
    "-p",
    "--no-session",
    "--no-extensions",
    "-e",
    policy.extensionEntryPath,
    "--tools",
    policy.allowedTools,
    "--exclude-tools",
    policy.expectedExcludeTools,
  ];
  if (
    argv.length === retryWithoutModelPrefix.length + 1 &&
    arrayPrefixEquals(argv.slice(0, retryWithoutModelPrefix.length), retryWithoutModelPrefix)
  ) {
    const promptCheck = validatePromptArg(argv[retryWithoutModelPrefix.length]);
    if (!promptCheck.ok) return { allowed: false, shape: null, omittedModel: true, reason: promptCheck.reason };
    return { allowed: true, shape: "retry-without-overrides", omittedModel: true, reason: null };
  }

  return {
    allowed: false,
    shape: null,
    omittedModel: false,
    reason: `argv did not match native primary or retry-without-overrides child shape: ${JSON.stringify(argv)}`,
  };
}

const rawArgv = process.argv.slice(2);
const invocationId = randomUUID();
const startedAt = new Date().toISOString();
const cwd = fs.realpathSync(process.cwd());
const expectedCwd = fs.realpathSync(policy.expectedCwd);
const agentDir = process.env.PI_CODING_AGENT_DIR ?? "";
const homeDir = process.env.HOME ?? "";
const tmpDir = process.env.TMPDIR ?? "";
const discoveredContextFiles = discoverContextFiles(cwd, agentDir);

const envErrors = [];
if (cwd !== expectedCwd) {
  envErrors.push(`cwd mismatch: got ${cwd}, expected ${expectedCwd}`);
}
if (path.resolve(agentDir) !== path.resolve(policy.expectedAgentDir)) {
  envErrors.push(`PI_CODING_AGENT_DIR mismatch: got ${agentDir}`);
}
if (path.resolve(homeDir) !== path.resolve(policy.expectedHome)) {
  envErrors.push(`HOME mismatch: got ${homeDir}`);
}
if (path.resolve(tmpDir) !== path.resolve(policy.expectedTmpDir)) {
  envErrors.push(`TMPDIR mismatch: got ${tmpDir}`);
}

const classification = classifyChildArgv(rawArgv);

if (envErrors.length > 0 || !classification.allowed) {
  const reason = [...envErrors, ...(classification.reason ? [classification.reason] : [])].join("; ");
  appendTrace({
    event: "child_rejected",
    invocationId,
    pid: process.pid,
    ppid: process.ppid,
    startedAt,
    endedAt: new Date().toISOString(),
    argv: rawArgv,
    shape: classification.shape,
    omittedModel: classification.omittedModel,
    cwd,
    env: {
      PI_HERMES_MEMORY_CHILD: process.env.PI_HERMES_MEMORY_CHILD ?? null,
      PI_CODING_AGENT_DIR: agentDir,
      HOME: homeDir,
      TMPDIR: tmpDir,
      PATH: process.env.PATH ?? null,
    },
    discoveredContextFiles,
    reason,
    exitCode: 64,
  });
  process.stderr.write(`PI_CHILD_POLICY_REJECTED: ${reason}\n`);
  process.exit(64);
}

appendTrace({
  event: "child_start",
  invocationId,
  pid: process.pid,
  ppid: process.ppid,
  startedAt,
  argv: rawArgv,
  shape: classification.shape,
  omittedModel: classification.omittedModel,
  cwd,
  env: {
    PI_HERMES_MEMORY_CHILD: process.env.PI_HERMES_MEMORY_CHILD ?? null,
    PI_CODING_AGENT_DIR: agentDir,
    HOME: homeDir,
    TMPDIR: tmpDir,
    PATH: process.env.PATH ?? null,
  },
  discoveredContextFiles,
});

// Invoke pinned stock pi CLI with the exact received argv — zero added flags.
const child = spawn(policy.nodePath, [policy.piCliPath, ...rawArgv], {
  cwd,
  env: process.env,
  stdio: "inherit",
});

for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(sig, () => {
    try {
      child.kill(sig);
    } catch {
      /* ignore */
    }
  });
}

child.once("error", (error) => {
  appendTrace({
    event: "child_exit",
    invocationId,
    pid: process.pid,
    childPid: child.pid ?? null,
    shape: classification.shape,
    exitCode: 127,
    signal: null,
    error: String(error),
    endedAt: new Date().toISOString(),
  });
  process.stderr.write(`pi-benchmark-launcher: spawn error: ${error}\n`);
  process.exit(127);
});

child.once("close", (code, signal) => {
  const exitCode = typeof code === "number" ? code : signal === "SIGTERM" ? 143 : 1;
  appendTrace({
    event: "child_exit",
    invocationId,
    pid: process.pid,
    childPid: child.pid ?? null,
    shape: classification.shape,
    exitCode,
    signal: signal ?? null,
    endedAt: new Date().toISOString(),
  });
  process.exit(exitCode);
});
