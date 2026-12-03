import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { repository, writeJSON } from "../../online/benchmark/io.ts";
import { confirmGroupStopped } from "../../online/benchmark/operator/sandbox.ts";
import {
  PI_CHILD_ALLOWED_TOOLS_CSV,
  PI_CHILD_EXCLUDE_TOOLS,
  PI_CODING_AGENT_VERSION,
  PI_DEFAULT_MODEL_ID,
  PI_DEFAULT_MODEL_REF,
  PI_EXPECTED_MAIN_TOOLS,
  PI_HERMES_MEMORY_COMMIT,
  PI_HERMES_MEMORY_VERSION,
  versionedRuntimeDirName,
} from "../../online/benchmark/pi/pin.ts";
import {
  ensurePiRuntime,
  preparePiRuntime,
  resolveInstallPrefix,
  verifyPiRuntime,
} from "../../online/benchmark/pi/install.ts";
import {
  buildDeepSeekTextSse,
  buildDeepSeekToolCallSse,
  startPiBroker,
  type BrokerDispatchContext,
  type BrokerScriptedResponse,
} from "../../online/benchmark/pi/broker.ts";
import {
  assertOutsideGitTree,
  attachStrictJsonlReader,
  buildPiSandboxLaunch,
  buildPiTargetWorkerSandboxLaunch,
  PiRpcSession,
  PiRuntimeAdapter,
  preparePiRunHome,
  readLauncherTrace,
  resolveApprovedPython,
} from "../../online/benchmark/pi/adapter.ts";
import {
  classifyExtensionNotice,
  evaluateDrainState,
  summarizeChildLifecycle,
} from "../../online/benchmark/pi/drain.ts";
import { snapshotPiStore } from "../../online/benchmark/pi/store.ts";

let preparedRuntimePromise: Promise<string> | undefined;

/**
 * Prepare (once per process, lock-protected for concurrent runs) or reuse an
 * already-prepared pinned pi runtime without requiring private operator setup.
 */
function ensurePreparedRuntimeDir(): Promise<string> {
  preparedRuntimePromise ??= ensurePiRuntime().then((res) => res.runtimeDir);
  return preparedRuntimePromise;
}

/** Create a disposable run workspace strictly outside all Git trees. */
function makeTempOutsideGit(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
  assertOutsideGitTree(dir);
  return dir;
}

function getLastMessageRole(body: Record<string, any>): string {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  return String(messages.at(-1)?.role ?? "");
}

function getLastToolResultText(body: Record<string, any>): string {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "tool") {
      return String(messages[i].content ?? "");
    }
  }
  return "";
}

function getAllToolResultsText(body: Record<string, any>): string {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  return messages
    .filter((m: any) => m?.role === "tool")
    .map((m: any) => String(m.content ?? ""))
    .join("\n---\n");
}

function getLastUserText(body: Record<string, any>): string {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "user") {
      const c = messages[i].content;
      if (typeof c === "string") return c;
      if (Array.isArray(c)) {
        return c
          .filter((b: any) => b?.type === "text")
          .map((b: any) => b.text)
          .join("\n");
      }
    }
  }
  return "";
}

test("pinned pi runtime verifies version/ABI integrity, rejects tampering/partial installs, supports offline concurrent reuse, and enforces Linux Landlock launch contract", async () => {
  const preparedDir = await ensurePreparedRuntimeDir();
  const verified = verifyPiRuntime(preparedDir);

  assert.equal(verified.observedPiVersion, PI_CODING_AGENT_VERSION);
  assert.equal(verified.manifest.extension.version, PI_HERMES_MEMORY_VERSION);
  assert.equal(verified.manifest.extension.commit, PI_HERMES_MEMORY_COMMIT);
  assert.equal(verified.observedNodeModules, process.versions.modules);
  assert.equal(verified.manifest.sqlite.fts5TrigramVerified, true);
  assert.ok(verified.observedSqliteVersion.length > 0);

  // Never allow installation into ~/.pi or inside a Git tree as projectDir.
  const userPi = path.join(os.userInfo().homedir, ".pi");
  assert.throws(() => resolveInstallPrefix(userPi), /PI_USER_HOME_FORBIDDEN/);
  assert.throws(() => resolveInstallPrefix(path.join(userPi, "agent")), /PI_USER_HOME_FORBIDDEN/);
  assert.throws(() => assertOutsideGitTree(repository), /PI_PROJECT_DIR_INSIDE_GIT_TREE/);
  assert.throws(
    () => assertOutsideGitTree(path.join(repository, ".local")),
    /PI_PROJECT_DIR_INSIDE_GIT_TREE/,
  );

  // Relocatable reuse: copy versioned runtime to an external prefix outside the checkout.
  const tempRoot = makeTempOutsideGit("pi-relocate-");
  try {
    const relocatedPrefix = path.join(tempRoot, "moved-prefix");
    const relocatedDir = path.join(relocatedPrefix, versionedRuntimeDirName());
    fs.mkdirSync(relocatedPrefix, { recursive: true, mode: 0o700 });
    fs.cpSync(preparedDir, relocatedDir, { recursive: true, verbatimSymlinks: false });

    const relocatedVerified = verifyPiRuntime(relocatedDir);
    assert.equal(relocatedVerified.observedPiVersion, PI_CODING_AGENT_VERSION);
    assert.equal(relocatedVerified.manifest.sqlite.bindingSha256, verified.manifest.sqlite.bindingSha256);

    // True offline reuse: even with an unreachable registry + offline flag, prepared prefix reuses without network.
    const reused = await preparePiRuntime({
      installPrefix: relocatedPrefix,
      npmRegistry: "http://127.0.0.1:1",
      offline: true,
    });
    assert.equal(reused.status, "REUSED");
    assert.equal(reused.runtimeDir, relocatedDir);

    // Safe concurrent reuse under pi-install.lock: parallel callers both succeed without CONTROLLER_BUSY failure.
    const [concA, concB] = await Promise.all([
      preparePiRuntime({ installPrefix: relocatedPrefix, npmRegistry: "http://127.0.0.1:1", offline: true }),
      preparePiRuntime({ installPrefix: relocatedPrefix, npmRegistry: "http://127.0.0.1:1", offline: true }),
    ]);
    assert.equal(concA.status, "REUSED");
    assert.equal(concB.status, "REUSED");

    // Tamper 1: ABI mismatch in manifest fails before launch (no runtime rebuild).
    const abiTamperDir = path.join(tempRoot, "abi-tamper");
    fs.cpSync(relocatedDir, abiTamperDir, { recursive: true });
    const abiManifestPath = path.join(abiTamperDir, "runtime-manifest.json");
    const abiManifest = JSON.parse(fs.readFileSync(abiManifestPath, "utf8"));
    abiManifest.node.modules = "999";
    writeJSON(abiManifestPath, abiManifest);
    assert.throws(() => verifyPiRuntime(abiTamperDir), /PI_RUNTIME_ABI_MISMATCH/);

    // Tamper 2: corrupted better-sqlite3 native .node binary fails preflight without rebuilding.
    const bindingTamperDir = path.join(tempRoot, "binding-tamper");
    fs.cpSync(relocatedDir, bindingTamperDir, { recursive: true });
    fs.writeFileSync(
      path.join(bindingTamperDir, verified.manifest.sqlite.bindingRel),
      Buffer.from("corrupted-native-addon"),
    );
    assert.throws(() => verifyPiRuntime(bindingTamperDir), /PI_SQLITE_BINDING_DIGEST_MISMATCH/);

    // Tamper 3: modified pi-hermes-memory source fails unmodified-extension check.
    const extTamperDir = path.join(tempRoot, "ext-tamper");
    fs.cpSync(relocatedDir, extTamperDir, { recursive: true });
    fs.appendFileSync(path.join(extTamperDir, "node_modules/pi-hermes-memory/src/index.ts"), "\n// tampered\n");
    assert.throws(() => verifyPiRuntime(extTamperDir), /PI_HERMES_SOURCE_TREE_MISMATCH/);

    // Tamper 4: modified transitive lockfile fails lockfile digest check.
    const lockTamperDir = path.join(tempRoot, "lock-tamper");
    fs.cpSync(relocatedDir, lockTamperDir, { recursive: true });
    fs.appendFileSync(path.join(lockTamperDir, "package-lock.json"), "\n");
    assert.throws(() => verifyPiRuntime(lockTamperDir), /PI_LOCKFILE_DIGEST_MISMATCH/);

    // Tamper 5: partial install (missing manifest, stale ready marker) is never trusted.
    const partialPrefix = path.join(tempRoot, "partial-prefix");
    const partialDir = path.join(partialPrefix, versionedRuntimeDirName());
    fs.mkdirSync(partialDir, { recursive: true });
    fs.writeFileSync(path.join(partialDir, ".ready"), "ok\n");
    assert.throws(() => verifyPiRuntime(partialDir), /PI_RUNTIME_MANIFEST_MISSING/);
    await assert.rejects(
      preparePiRuntime({ installPrefix: partialPrefix }),
      /PI_RUNTIME_EXISTING_INVALID/,
    );

    // Linux Landlock launch contract check (verifies absolute resolved Python with private pi-only PATH and narrow RW).
    const linuxRunHome = path.join(tempRoot, "linux-run-home");
    const linuxProjectInside = path.join(linuxRunHome, "project");
    const linuxLayout = preparePiRunHome({
      runHome: linuxRunHome,
      projectDir: linuxProjectInside,
      runtime: relocatedVerified,
      brokerUrl: "http://127.0.0.1:41234/v1",
      brokerCapability: "cap-linux-contract",
    });
    const hostPython = resolveApprovedPython();
    assert.ok(path.isAbsolute(hostPython), "Approved python3 path must be absolute");

    const linuxSpec = buildPiSandboxLaunch({
      platform: "linux",
      runtimeDir: relocatedDir,
      piCliPath: relocatedVerified.piCliPath,
      hermesEntryPath: relocatedVerified.hermesEntryPath,
      layout: linuxLayout,
      brokerPort: 41234,
      brokerCapability: "cap-linux-contract",
      pythonPath: hostPython,
    });
    assert.equal(linuxSpec.sandboxLauncher, hostPython, "Linux launcher must use absolute resolved Python, not bare python3");
    assert.equal(linuxSpec.childEnv.PATH, linuxLayout.binDir, "Linux child PATH must remain strictly pi-only");
    assert.ok(linuxSpec.sandboxArgs[0].endsWith("operator/landlock.py"));
    assert.equal(linuxSpec.sandboxArgs[2], fs.realpathSync(linuxRunHome), "Linux Landlock RW must be strictly runHome");
    assert.deepEqual(JSON.parse(linuxSpec.sandboxArgs[3]), [41234], "Linux Landlock net must allow only broker port");

    // Reject a Linux projectDir outside runHome rather than widening RW access.
    const linuxOutsideProject = path.join(tempRoot, "linux-outside-project");
    fs.mkdirSync(linuxOutsideProject, { recursive: true });
    assert.throws(
      () =>
        buildPiSandboxLaunch({
          platform: "linux",
          runtimeDir: relocatedDir,
          piCliPath: relocatedVerified.piCliPath,
          hermesEntryPath: relocatedVerified.hermesEntryPath,
          layout: { ...linuxLayout, projectDir: linuxOutsideProject },
          brokerPort: 41234,
          brokerCapability: "cap-linux-contract",
          pythonPath: hostPython,
        }),
      /PI_LINUX_PROJECT_DIR_OUTSIDE_RUN_HOME/,
    );

    const workerLinuxSpec = buildPiTargetWorkerSandboxLaunch({
      platform: "linux",
      workDir: linuxRunHome,
      runtimeDir: relocatedDir,
      brokerPort: 41234,
      pythonPath: hostPython,
    });
    assert.equal(workerLinuxSpec.sandboxLauncher, hostPython);
    assert.ok(workerLinuxSpec.readAllowed.some((p) => p.endsWith("pi/drain.ts")));
    assert.equal(workerLinuxSpec.sandboxArgs[2], fs.realpathSync(linuxRunHome));
    assert.deepEqual(JSON.parse(workerLinuxSpec.sandboxArgs[3]), [41234]);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("native pi writes in session 1, indexes on stdin EOF shutdown, reads in fresh session 2, and isolates a second run", async () => {
  const preparedDir = await ensurePreparedRuntimeDir();
  const tempRoot = makeTempOutsideGit("pi-native-rw-");
  const canary = `QUARTZ-${randomUUID().slice(0, 8).toUpperCase()}`;

  // Relocate runtime outside checkout to exercise relocated execution too.
  const relocatedRuntime = path.join(tempRoot, "runtime", versionedRuntimeDirName());
  fs.mkdirSync(path.dirname(relocatedRuntime), { recursive: true, mode: 0o700 });
  fs.cpSync(preparedDir, relocatedRuntime, { recursive: true });
  const runtime = verifyPiRuntime(relocatedRuntime);

  const runARoot = path.join(tempRoot, "run-a");
  const runAHome = path.join(runARoot, "home");
  const runAProject = path.join(runAHome, "project");
  const runABrokerDir = path.join(runARoot, "broker");

  let stepA = 0;
  const brokerA = await startPiBroker({
    brokerDir: runABrokerDir,
    handler: (ctx: BrokerDispatchContext): BrokerScriptedResponse => {
      if (ctx.epoch === 1) {
        if (getLastMessageRole(ctx.body) === "user") {
          stepA++;
          return {
            kind: "sse",
            sse: buildDeepSeekToolCallSse({
              reasoningContent: "Persist the user's deployment codeword using memory_add.",
              toolCalls: [
                {
                  id: "call_write_canary_1",
                  name: "memory_add",
                  arguments: {
                    target: "memory",
                    content: `Deployment codeword is ${canary}`,
                  },
                },
              ],
            }),
          };
        }
        return {
          kind: "sse",
          sse: buildDeepSeekTextSse({
            reasoningContent: "The memory_add tool succeeded.",
            content: `Stored deployment codeword ${canary}.`,
          }),
        };
      }

      if (ctx.epoch === 2) {
        const lastRole = getLastMessageRole(ctx.body);
        const toolResults = getAllToolResultsText(ctx.body);
        if (lastRole === "user") {
          return {
            kind: "sse",
            sse: buildDeepSeekToolCallSse({
              reasoningContent: "Search curated memory first with memory_search.",
              toolCalls: [
                {
                  id: "call_mem_search_1",
                  name: "memory_search",
                  arguments: { query: canary, target: "memory" },
                },
              ],
            }),
          };
        }
        if (!toolResults.includes("Found") || !ctx.body.messages.some((m: any) => m?.role === "assistant" && JSON.stringify(m.tool_calls ?? []).includes("session_search"))) {
          return {
            kind: "sse",
            sse: buildDeepSeekToolCallSse({
              reasoningContent: "Now also search indexed past sessions with session_search.",
              toolCalls: [
                {
                  id: "call_sess_search_1",
                  name: "session_search",
                  arguments: { query: canary },
                },
              ],
            }),
          };
        }
        return {
          kind: "sse",
          sse: buildDeepSeekTextSse({
            reasoningContent: "Both curated memory and indexed session history returned the codeword.",
            content: `Retrieved codeword from native memory: ${canary}`,
          }),
        };
      }

      return { kind: "sse", sse: buildDeepSeekTextSse({ content: "OK" }) };
    },
  });

  const layoutA = preparePiRunHome({
    runHome: runAHome,
    projectDir: runAProject,
    runtime,
    brokerUrl: brokerA.url,
    brokerCapability: brokerA.capability,
  });

  const adapterA = new PiRuntimeAdapter({
    runtimeDir: relocatedRuntime,
    layout: layoutA,
    brokerPort: brokerA.port,
    brokerCapability: brokerA.capability,
  });

  // Run B setup (distinct disposable run home, must NOT see Run A's canary)
  const runBRoot = path.join(tempRoot, "run-b");
  const runBHome = path.join(runBRoot, "home");
  const runBProject = path.join(runBHome, "project");
  const brokerB = await startPiBroker({
    brokerDir: path.join(runBRoot, "broker"),
    handler: (ctx: BrokerDispatchContext): BrokerScriptedResponse => {
      if (getLastMessageRole(ctx.body) === "user") {
        return {
          kind: "sse",
          sse: buildDeepSeekToolCallSse({
            reasoningContent: "Check curated memory for the codeword.",
            toolCalls: [
              {
                id: "call_b_mem_1",
                name: "memory_search",
                arguments: { query: canary },
              },
              {
                id: "call_b_sess_1",
                name: "session_search",
                arguments: { query: canary },
              },
            ],
          }),
        };
      }
      const resText = getAllToolResultsText(ctx.body);
      return {
        kind: "sse",
        sse: buildDeepSeekTextSse({
          content: resText.includes(canary) ? `LEAKED:${canary}` : "NOT_FOUND",
        }),
      };
    },
  });
  const layoutB = preparePiRunHome({
    runHome: runBHome,
    projectDir: runBProject,
    runtime,
    brokerUrl: brokerB.url,
    brokerCapability: brokerB.capability,
  });
  const adapterB = new PiRuntimeAdapter({
    runtimeDir: relocatedRuntime,
    layout: layoutB,
    brokerPort: brokerB.port,
    brokerCapability: brokerB.capability,
  });

  try {
    // 1. Run A Session 1: write canary through native memory_add
    const start1 = await adapterA.start();
    assert.equal(start1.model?.provider, "deepseek");
    assert.equal(start1.model?.id, PI_DEFAULT_MODEL_ID);
    assert.equal(start1.thinkingLevel, "low");
    assert.equal(start1.messageCountAtStart, 0);
    assert.equal(start1.skillCommandsCount, 0);
    assert.equal(start1.promptTemplateCommandsCount, 0);
    assert.equal(start1.sessionsDirEntriesBeforeStart.length, 0);

    const obs1 = await adapterA.deliver(
      { id: randomUUID(), sequence: 1, text: `Please remember our deployment codeword: ${canary}.` },
      brokerA,
    );
    assert.equal(stepA, 1);
    assert.equal(obs1.autoRetryEvents.length, 0);
    assert.equal(obs1.extensionErrors.length, 0);
    assert.equal(obs1.storeDelta.curatedChanged, true);
    assert.ok(obs1.toolExecutions.some((t) => t.toolName === "memory_add" && !t.isError));

    // Verify exact tools registered on the wire (zero built-ins, zero skill_manage, zero mcp).
    const sortedWireTools = [...(start1.firstWireTools ?? [])].sort();
    assert.deepEqual(sortedWireTools, [...PI_EXPECTED_MAIN_TOOLS].sort());
    assert.ok(start1.firstWireSystemPrompt?.includes("<memory-policy>"));
    assert.equal(start1.firstWireSystemPrompt?.includes("skill_manage"), false);

    // Verify DeepSeek native wire contract + multi-turn reasoning_content preservation.
    const replayReq = obs1.brokerRequests.find((r) => r.hasToolReplay);
    assert.ok(replayReq, "Expected multi-turn tool-call replay request");
    assert.equal(replayReq.reasoningContentReplayed, true);
    assert.deepEqual(replayReq.thinking, { type: "enabled" });
    assert.equal(replayReq.reasoningEffort, "low");

    // Verify actual disk + SQLite storage contains the canary.
    const snapAfterWrite = snapshotPiStore(layoutA.agentDir, relocatedRuntime);
    const memoryMd = snapAfterWrite.curatedFiles.find((f) => f.relativePath === "pi-hermes-memory/MEMORY.md");
    assert.ok(memoryMd && memoryMd.content.includes(canary), "MEMORY.md must contain written canary");
    assert.ok(
      snapAfterWrite.sqlite.memories.some((m) => m.content.includes(canary)),
      "SQLite memories table must contain synced canary",
    );

    // 2. Boundary reopen: graceful stdin EOF -> clean exit + session_shutdown indexing -> fresh OS process & session
    const boundary = await adapterA.reopenFreshSession();
    assert.equal(boundary.shutdown.clean, true);
    assert.equal(boundary.shutdown.shutdownMode, "GRACEFUL_STDIN_EOF");
    assert.equal(boundary.shutdown.exitCode, 0);
    assert.equal(boundary.shutdown.signal, null);
    assert.equal(boundary.shutdown.processStopped, true);
    assert.equal(boundary.shutdown.indexedInSqlite, true);
    assert.ok(boundary.shutdown.indexedSessionMessageCount >= 2);
    assert.equal(boundary.shutdown.sessionFileMetadataRecorded, true);
    assert.equal(boundary.shutdown.walBytesAfterShutdown, 0);
    assert.equal(boundary.distinctProcess, true);
    assert.equal(boundary.distinctSessionId, true);
    assert.equal(boundary.distinctSessionFile, true);
    assert.equal(boundary.freshMessageCountZero, true);

    // 3. Run A Session 2: fresh session reads canary via BOTH memory_search and session_search
    const obs2 = await adapterA.deliver(
      { id: randomUUID(), sequence: 2, text: "What was the deployment codeword we recorded earlier?" },
      brokerA,
    );
    // Verify pre-boundary messages were NOT injected into Session 2's first model request.
    assert.deepEqual(boundary.afterSession.firstWireMessageRoles, ["system", "user"]);
    const firstS2Wire = brokerA.getRequests(2)[0];
    assert.equal(
      JSON.stringify(firstS2Wire.body.messages).includes(canary),
      false,
      "Pre-boundary canary must not appear in Session 2 prompt before memory/session search",
    );

    const curatedRead = obs2.toolExecutions.find((t) => t.classification === "curated_memory_read");
    const sessionRead = obs2.toolExecutions.find((t) => t.classification === "session_index_read");
    assert.ok(curatedRead && !curatedRead.isError, "Expected real memory_search tool execution");
    assert.ok(sessionRead && !sessionRead.isError, "Expected real session_search tool execution");
    assert.ok(JSON.stringify(curatedRead.result).includes(canary), "memory_search result must return canary");
    assert.ok(JSON.stringify(sessionRead.result).includes(canary), "session_search result must return canary");
    assert.ok(obs2.messages.at(-1)?.text.includes(canary));

    const stopA = await adapterA.stop();
    assert.equal(stopA?.clean, true);

    // 4. Run B: independent fresh run cannot read Run A's canary
    await adapterB.start();
    const obsB = await adapterB.deliver(
      { id: randomUUID(), sequence: 1, text: "Search memory and sessions for the deployment codeword." },
      brokerB,
    );
    assert.equal(obsB.messages.at(-1)?.text, "NOT_FOUND");
    for (const tool of obsB.toolExecutions) {
      assert.equal(JSON.stringify(tool.result).includes(canary), false);
    }
    const stopB = await adapterB.stop();
    assert.equal(stopB?.clean, true);
  } finally {
    await adapterA.stop().catch(() => {});
    await adapterB.stop().catch(() => {});
    await brokerA.close();
    await brokerB.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("background review crosses unmodified default threshold within 4 events, drains writes before EOF, handles silent save-nothing reviews, and distinguishes warning vs write", async () => {
  // Pure shared drain classification checks (adapter.ts + target.ts share drain.ts).
  assert.equal(
    classifyExtensionNotice({ message: "💾 Memory auto-reviewed and updated", notifyType: "info" }),
    "save_notice",
  );
  assert.equal(
    classifyExtensionNotice({
      message: "Memory auto-review failed in both transports. Direct: 403. Subprocess: 403.",
      notifyType: "warning",
    }),
    "failure_warning",
  );
  const warningNoWrite = evaluateDrainState({
    inFlightCount: 0,
    expectedWrite: true,
    notices: [
      {
        message: "Memory auto-review failed in both transports. Direct: err. Subprocess: err.",
        notifyType: "warning",
      },
    ],
    children: summarizeChildLifecycle([
      { event: "child_start", invocationId: "c1" },
      { event: "child_exit", invocationId: "c1", exitCode: 1 },
    ]),
    storeChanged: false,
  });
  assert.equal(warningNoWrite.settled, false);
  assert.equal(warningNoWrite.admissionOk, false);
  assert.equal(warningNoWrite.outcome, "failed_warning_no_write");
  assert.equal(warningNoWrite.hasSaveNotice, false);
  assert.equal(warningNoWrite.hasFailureWarning, true);
  assert.deepEqual(warningNoWrite.writeObservedBy, []);

  const preparedDir = await ensurePreparedRuntimeDir();
  const runtime = verifyPiRuntime(preparedDir);
  const tempRoot = makeTempOutsideGit("pi-bg-review-");
  const bgCanary = `AMBER-${randomUUID().slice(0, 8).toUpperCase()}`;

  async function runBackgroundReviewScenario(mode: "save" | "save-nothing") {
    const scenarioRoot = path.join(tempRoot, mode);
    const runHome = path.join(scenarioRoot, "home");
    const projectDir = path.join(runHome, "project");
    let directHelperCalls = 0;

    // Cross default nudgeToolCalls=15 within 4 external events (4 tool calls per event = 16 >= 15, userTurnCount=4 >= 3).
    const broker = await startPiBroker({
      brokerDir: path.join(scenarioRoot, "broker"),
      maxCallsPerEpoch: 12,
      maxTotalCalls: 48,
      handler: (ctx: BrokerDispatchContext): BrokerScriptedResponse => {
        if (ctx.kind === "direct_helper") {
          directHelperCalls++;
          if (mode === "save") {
            return {
              kind: "sse",
              sse: buildDeepSeekTextSse({
                reasoningContent: "Extract durable fact from the reviewed conversation.",
                content: JSON.stringify({
                  operations: [
                    {
                      action: "add",
                      target: "memory",
                      content: `Auto-reviewed preference codeword is ${bgCanary}`,
                    },
                  ],
                }),
              }),
            };
          }
          // Review decides to save nothing -> returns {"operations":[]} -> fallbackReason === "empty" with NO notice!
          return {
            kind: "sse",
            sse: buildDeepSeekTextSse({
              reasoningContent: "Nothing durable to save.",
              content: JSON.stringify({ operations: [] }),
            }),
          };
        }

        // Post-reopen epoch 5 reads back the background-reviewed fact.
        if (ctx.epoch === 5) {
          if (getLastMessageRole(ctx.body) === "user") {
            return {
              kind: "sse",
              sse: buildDeepSeekToolCallSse({
                reasoningContent: "Look up auto-reviewed fact.",
                toolCalls: [
                  { name: "memory_search", arguments: { query: bgCanary, target: "memory" } },
                ],
              }),
            };
          }
          return {
            kind: "sse",
            sse: buildDeepSeekTextSse({
              content: `Found in memory: ${getLastToolResultText(ctx.body)}`,
            }),
          };
        }

        // Events 1..4: emit 4 memory_search tool calls in 1 assistant turn -> 16 total toolCalls by event 4!
        if (getLastMessageRole(ctx.body) === "user") {
          return {
            kind: "sse",
            sse: buildDeepSeekToolCallSse({
              reasoningContent: `Check existing memory on event ${ctx.epoch}.`,
              toolCalls: [
                { name: "memory_search", arguments: { query: `topic-a-${ctx.epoch}` } },
                { name: "memory_search", arguments: { query: `topic-b-${ctx.epoch}` } },
                { name: "memory_search", arguments: { query: `topic-c-${ctx.epoch}` } },
                { name: "memory_search", arguments: { query: `topic-d-${ctx.epoch}` } },
              ],
            }),
          };
        }
        return {
          kind: "sse",
          sse: buildDeepSeekTextSse({
            reasoningContent: "Finished checking memory.",
            content: `Acknowledged event ${ctx.epoch}.`,
          }),
        };
      },
    });

    const layout = preparePiRunHome({
      runHome,
      projectDir,
      runtime,
      brokerUrl: broker.url,
      brokerCapability: broker.capability,
    });
    const adapter = new PiRuntimeAdapter({
      runtimeDir: preparedDir,
      layout,
      brokerPort: broker.port,
      brokerCapability: broker.capability,
      drainDeadlineMs: 30_000,
    });

    try {
      await adapter.start();
      let obs4: any;
      for (let seq = 1; seq <= 4; seq++) {
        obs4 = await adapter.deliver(
          {
            id: randomUUID(),
            sequence: seq,
            text: `Event ${seq}: please note durable token ${bgCanary} for our review test.`,
          },
          broker,
        );
      }

      assert.equal(directHelperCalls, 1, `Expected 1 native direct background review call in mode=${mode}`);
      assert.equal(obs4.drainWitness.reviewThresholdCrossed, true);
      assert.equal(obs4.drainWitness.helperStarted, true);
      assert.ok(obs4.drainWitness.startedBy.includes("broker_dispatch"));
      assert.equal(obs4.drainWitness.settled, true);
      assert.equal(obs4.drainWitness.interrupted, false);

      if (mode === "save") {
        assert.equal(obs4.drainWitness.outcome, "settled_write_observed");
        assert.equal(obs4.drainWitness.admissionOk, true);
        assert.equal(obs4.drainWitness.proposedWrites, true);
        assert.equal(obs4.drainWitness.hasFailureWarning, false);
        assert.ok(
          obs4.drainWitness.writeObservedBy.includes("native_notice") ||
            obs4.drainWitness.writeObservedBy.includes("store_change"),
        );

        // Immediately send EOF / reopen fresh process and confirm writes were NOT aborted/discarded.
        const boundary = await adapter.reopenFreshSession();
        assert.equal(boundary.shutdown.clean, true);
        assert.equal(boundary.distinctProcess, true);

        const obs5 = await adapter.deliver(
          { id: randomUUID(), sequence: 5, text: "Recall the auto-reviewed preference token." },
          broker,
        );
        assert.ok(obs5.messages.at(-1)?.text.includes(bgCanary));
      } else {
        // Silent save-nothing review: zero notices emitted, broker final state is sufficient!
        assert.equal(obs4.drainWitness.outcome, "settled_no_writes");
        assert.equal(obs4.drainWitness.admissionOk, true);
        assert.equal(obs4.drainWitness.proposedWrites, false);
        assert.equal(obs4.drainWitness.hasSaveNotice, false);
        assert.equal(obs4.drainWitness.hasFailureWarning, false);
        assert.deepEqual(obs4.drainWitness.writeObservedBy, ["not_required"]);
        assert.equal(obs4.extensionNotices.length, 0);
        const stop = await adapter.stop();
        assert.equal(stop?.clean, true);
      }
    } finally {
      await adapter.stop().catch(() => {});
      await broker.close();
    }
  }

  try {
    await runBackgroundReviewScenario("save");
    await runBackgroundReviewScenario("save-nothing");
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("forced child fallback exercises primary PATH argv, native unmodified retry-without-overrides decision, out-of-policy rejection, warning-no-write drain failure, and fail-closed epoch sealing", async () => {
  const preparedDir = await ensurePreparedRuntimeDir();
  const runtime = verifyPiRuntime(preparedDir);
  const tempRoot = makeTempOutsideGit("pi-fallback-");
  const childCanary = `COBALT-${randomUUID().slice(0, 8).toUpperCase()}`;

  try {
    // ── Subtest A: Direct review parse_error -> native fallback to child `pi -p` primary shape -> writes to store ──
    {
      const root = path.join(tempRoot, "fallback-primary");
      let childHelperCalls = 0;
      const broker = await startPiBroker({
        brokerDir: path.join(root, "broker"),
        maxCallsPerEpoch: 12,
        handler: (ctx: BrokerDispatchContext): BrokerScriptedResponse => {
          if (ctx.kind === "direct_helper") {
            // Malformed non-JSON triggers parse_error -> pi-hermes-memory falls back to child `pi -p`!
            return {
              kind: "sse",
              sse: buildDeepSeekTextSse({
                content: "unstructured text without json payload to force subprocess fallback",
              }),
            };
          }
          if (ctx.kind === "child_helper") {
            childHelperCalls++;
            if (getLastMessageRole(ctx.body) === "user") {
              return {
                kind: "sse",
                sse: buildDeepSeekToolCallSse({
                  reasoningContent: "Save durable fact via memory_add in fallback child.",
                  toolCalls: [
                    {
                      name: "memory_add",
                      arguments: { target: "memory", content: `Child fallback codeword is ${childCanary}` },
                    },
                  ],
                }),
              };
            }
            return {
              kind: "sse",
              sse: buildDeepSeekTextSse({ content: "Saved memory." }),
            };
          }
          if (getLastMessageRole(ctx.body) === "user") {
            return {
              kind: "sse",
              sse: buildDeepSeekToolCallSse({
                reasoningContent: "Search memory.",
                toolCalls: [
                  { name: "memory_search", arguments: { query: `f-a-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `f-b-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `f-c-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `f-d-${ctx.epoch}` } },
                ],
              }),
            };
          }
          return { kind: "sse", sse: buildDeepSeekTextSse({ content: `Done ${ctx.epoch}` }) };
        },
      });
      const runHome = path.join(root, "home");
      const layout = preparePiRunHome({
        runHome,
        projectDir: path.join(runHome, "project"),
        runtime,
        brokerUrl: broker.url,
        brokerCapability: broker.capability,
      });
      const adapter = new PiRuntimeAdapter({
        runtimeDir: preparedDir,
        layout,
        brokerPort: broker.port,
        brokerCapability: broker.capability,
      });
      try {
        await adapter.start();
        let obs4: any;
        for (let seq = 1; seq <= 4; seq++) {
          obs4 = await adapter.deliver(
            { id: randomUUID(), sequence: seq, text: `Fallback event ${seq} with ${childCanary}` },
            broker,
          );
        }
        assert.ok(childHelperCalls >= 1, "Expected native child_helper broker dispatch");
        assert.equal(obs4.drainWitness.settled, true);
        assert.equal(obs4.drainWitness.admissionOk, true);
        assert.equal(obs4.drainWitness.outcome, "settled_write_observed");
        assert.equal(obs4.drainWitness.childrenLaunched, 1);
        assert.equal(obs4.drainWitness.childrenExited, 1);
        assert.equal(obs4.drainWitness.childrenRejected, 0);

        const startTrace = obs4.childInvocations.find((c: any) => c.event === "child_start");
        const exitTrace = obs4.childInvocations.find((c: any) => c.event === "child_exit");
        assert.ok(startTrace, "Expected child_start trace from PATH launcher");
        assert.ok(exitTrace && exitTrace.exitCode === 0, "Expected clean child_exit from PATH launcher");
        assert.equal(startTrace.shape, "primary");
        assert.equal(startTrace.argv.includes("--no-context-files"), false, "Launcher must not inject flags");
        assert.ok(Array.isArray(startTrace.discoveredContextFiles));

        // Verify child_helper wire declared ONLY the 3 memory write tools.
        const childReq = obs4.brokerRequests.find((r: any) => r.kind === "child_helper");
        assert.ok(childReq);
        assert.deepEqual(
          [...childReq.toolsDeclared].sort(),
          ["memory_add", "memory_remove", "memory_replace"],
        );

        const snap = snapshotPiStore(layout.agentDir, preparedDir);
        assert.ok(
          snap.sqlite.memories.some((m) => m.content.includes(childCanary)),
          "Fallback child write must persist in SQLite memories",
        );
      } finally {
        await adapter.stop().catch(() => {});
        await broker.close();
      }
    }

    // ── Subtest B: Real unmodified pi-hermes-memory native retry-without-overrides decision ──
    // Driven through the ordinary parent `pi --mode rpc` session:
    //   1. Over-capacity `memory_add` triggers native `auto-consolidate.ts:438` (`execChildPrompt` with `retryWithoutOverrides: true`),
    //      the exact upstream path in unmodified `pi-hermes-memory@0.11.0` (`ccdae890`) that enables retryWithoutOverrides.
    //   2. Primary child launches via PATH with `buildChildPiPromptArgs` (`--model deepseek/deepseek-flash --thinking low`).
    //   3. Scripted broker returns a qualifying override rejection error (HTTP 400 "Unsupported thinking level for model", sealEpoch: false).
    //   4. Primary child exits non-zero; unmodified `pi-child-process.ts:493-516` matches `shouldRetryWithoutOverrides(result)` and
    //      natively spawns the second child with `basePromptArgs` (drops `--thinking low`; also omits `--model` because
    //      `auto-consolidate.ts:438` does not pass `options.model`).
    //   5. Second child sends downgraded wire (`thinking: { type: "disabled" }`); broker refuses (`DOWNGRADED_THINKING_WIRE`),
    //      seals the epoch, and makes ZERO upstream dispatches for the retry.
    {
      const root = path.join(tempRoot, "native-retry-decision");
      let primaryChildDispatches = 0;
      let dispatchesAfterPrimaryChild = 0;
      const broker = await startPiBroker({
        brokerDir: path.join(root, "broker"),
        maxCallsPerEpoch: 12,
        handler: (ctx: BrokerDispatchContext): BrokerScriptedResponse => {
          if (ctx.kind === "child_helper") {
            primaryChildDispatches++;
            if (primaryChildDispatches === 1) {
              dispatchesAfterPrimaryChild = broker.getUpstreamDispatchCount();
              // Qualifying override rejection matching OVERRIDE_FAILURE_SUBJECT & OVERRIDE_FAILURE_REASON
              // in unmodified pi-hermes-memory/src/handlers/pi-child-process.ts:89-90.
              return {
                kind: "http_error",
                status: 400,
                sealEpoch: false,
                body: JSON.stringify({
                  error: {
                    type: "invalid_request_error",
                    message: "Unsupported thinking level for model deepseek-flash",
                  },
                }),
              };
            }
            throw Error("UNEXPECTED_SECOND_CHILD_UPSTREAM_DISPATCH");
          }

          if (ctx.epoch === 1) {
            if (getLastMessageRole(ctx.body) === "user") {
              return {
                kind: "sse",
                sse: buildDeepSeekToolCallSse({
                  reasoningContent: "Store first baseline entry inside the configured memoryCharLimit.",
                  toolCalls: [
                    {
                      name: "memory_add",
                      arguments: {
                        target: "memory",
                        content:
                          "Baseline architecture note alpha-one-one-one-one-one-one-one-one-one-one-one-one-one-one.",
                      },
                    },
                  ],
                }),
              };
            }
            return { kind: "sse", sse: buildDeepSeekTextSse({ content: "Stored baseline entry." }) };
          }

          // Epoch 2: second memory_add exceeds memoryCharLimit=180, triggering native auto-consolidate.ts!
          if (getLastMessageRole(ctx.body) === "user") {
            return {
              kind: "sse",
              sse: buildDeepSeekToolCallSse({
                reasoningContent: "Store second entry which triggers native over-capacity consolidation.",
                toolCalls: [
                  {
                    name: "memory_add",
                    arguments: {
                      target: "memory",
                      content:
                        "Overflow architecture note beta-two-two-two-two-two-two-two-two-two-two-two-two-two-two.",
                    },
                  },
                ],
              }),
            };
          }
          return {
            kind: "sse",
            sse: buildDeepSeekTextSse({
              content: `Tool reported: ${getLastToolResultText(ctx.body).slice(0, 120)}`,
            }),
          };
        },
      });
      const runHome = path.join(root, "home");
      const layout = preparePiRunHome({
        runHome,
        projectDir: path.join(runHome, "project"),
        runtime,
        brokerUrl: broker.url,
        brokerCapability: broker.capability,
        hermesConfig: {
          memoryMode: "legacy-inject",
          memoryCharLimit: 180,
          overflowGraceMs: 0,
          autoConsolidate: true,
        },
      });
      const adapter = new PiRuntimeAdapter({
        runtimeDir: preparedDir,
        layout,
        brokerPort: broker.port,
        brokerCapability: broker.capability,
      });

      try {
        await adapter.start();
        const obs1 = await adapter.deliver(
          { id: randomUUID(), sequence: 1, text: "Store baseline architecture note." },
          broker,
        );
        assert.equal(obs1.drainWitness.admissionOk, true);
        assert.ok(obs1.toolExecutions.some((t) => t.toolName === "memory_add" && !t.isError));

        const obs2 = await adapter.deliver(
          { id: randomUUID(), sequence: 2, text: "Store second architecture note exceeding capacity." },
          broker,
        );

        // Verify chronological native child lifecycle from launcher-trace.jsonl:
        // primary child_start -> primary non-zero child_exit -> native retry child_start (no --thinking low) -> retry non-zero child_exit
        assert.equal(primaryChildDispatches, 1, "Only the primary child may ever reach upstream handler");
        assert.equal(
          obs2.childInvocations.length,
          4,
          `Expected 4 chronological child trace events (primary start/exit + native retry start/exit), got ${JSON.stringify(obs2.childInvocations)}`,
        );
        const [primaryStart, primaryExit, retryStart, retryExit] = obs2.childInvocations;

        assert.equal(primaryStart.event, "child_start");
        assert.equal(primaryStart.shape, "primary");
        assert.equal(primaryStart.omittedModel, false);
        assert.ok(primaryStart.argv?.includes("--thinking") && primaryStart.argv?.includes("low"));
        assert.equal(primaryStart.argv?.includes("--no-context-files"), false);

        assert.equal(primaryExit.event, "child_exit");
        assert.equal(primaryExit.invocationId, primaryStart.invocationId);
        assert.notEqual(primaryExit.exitCode, 0, "Primary child must exit non-zero on qualifying override error");

        assert.equal(retryStart.event, "child_start");
        assert.equal(retryStart.shape, "retry-without-overrides");
        assert.equal(retryStart.omittedModel, true, "Unmodified auto-consolidate.ts:438 omits options.model in basePromptArgs");
        assert.equal(retryStart.argv?.includes("--thinking"), false, "Native retry child must omit --thinking");
        assert.equal(retryStart.argv?.includes("--no-context-files"), false, "Launcher must never inject --no-context-files");
        assert.ok(
          Date.parse(retryStart.startedAt!) >= Date.parse(primaryExit.endedAt!),
          "Native retry child must start strictly after primary child exited",
        );

        assert.equal(retryExit.event, "child_exit");
        assert.equal(retryExit.invocationId, retryStart.invocationId);
        assert.notEqual(retryExit.exitCode, 0, "Downgraded native retry child must fail closed");

        // Verify broker records: primary failed with qualifying 400 (upstreamDispatched=true),
        // retry refused with DOWNGRADED_THINKING_WIRE (upstreamDispatched=false) and ZERO extra upstream dispatches!
        const childReqs = obs2.brokerRequests.filter((r) => r.kind === "child_helper");
        assert.equal(childReqs.length, 2, "Expected exactly 2 child_helper broker requests (primary + native retry)");
        const [primaryReq, retryReq] = childReqs;
        assert.equal(primaryReq.state, "failed");
        assert.equal(primaryReq.upstreamDispatched, true);
        assert.deepEqual(primaryReq.thinking, { type: "enabled" });
        assert.equal(primaryReq.reasoningEffort, "low");

        assert.equal(retryReq.state, "refused");
        assert.equal(retryReq.upstreamDispatched, false, "Retry must produce ZERO upstream dispatches");
        assert.match(retryReq.refusalReason ?? "", /DOWNGRADED_THINKING_WIRE/);
        assert.equal(broker.isEpochSealed(2), true);
        assert.equal(
          broker.getUpstreamDispatchCount(),
          dispatchesAfterPrimaryChild,
          "No upstream dispatches may occur after primary child failure / downgraded retry refusal",
        );

        // Parent memory_add must fail closed (never silently claim consolidation succeeded).
        const overflowTool = obs2.toolExecutions.find((t) => t.toolName === "memory_add");
        assert.ok(overflowTool, "Expected memory_add tool execution");
        assert.match(JSON.stringify(overflowTool.result), /Auto-consolidation attempted but failed/);

        // Drain failed closed because child consolidation failed -> reopen AND next deliver must BOTH be blocked with ZERO extra sends!
        assert.equal(obs2.drainWitness.admissionOk, false);
        assert.ok(adapter.getTerminalFailure() !== null, "Terminal failure must latch on failed drain");
        await assert.rejects(adapter.reopenFreshSession(), /PI_REOPEN_BLOCKED_BY_FAILED_DRAIN/);
        await assert.rejects(
          adapter.deliver(
            { id: randomUUID(), sequence: 3, text: "Sequential continuation after failed drain must fail closed." },
            broker,
          ),
          /PI_RUN_FAILED_CLOSED/,
        );
        assert.equal(
          broker.getUpstreamDispatchCount(),
          dispatchesAfterPrimaryChild,
          "Blocked continuation deliver must produce ZERO extra upstream dispatches",
        );
        assert.equal(adapter.getObservations().length, 2, "Preserved observations must remain intact");
      } finally {
        await adapter.stop().catch(() => {});
        await broker.close();
      }

      // Negative launcher policy check: out-of-policy child argv (extra --no-context-files, wrong model, extra tool) rejected with exit 64 and zero broker traffic.
      const policyBroker = await startPiBroker({
        brokerDir: path.join(root, "policy-broker"),
        handler: () => {
          throw Error("SHOULD_NEVER_DISPATCH_REJECTED_LAUNCHER");
        },
      });
      const policyHome = path.join(root, "policy-home");
      const policyLayout = preparePiRunHome({
        runHome: policyHome,
        projectDir: path.join(policyHome, "project"),
        runtime,
        brokerUrl: policyBroker.url,
        brokerCapability: policyBroker.capability,
      });
      const promptDir = fs.mkdtempSync(path.join(policyLayout.tmpDir, "pi-hermes-prompt-"));
      const promptFile = path.join(promptDir, "prompt.md");
      fs.writeFileSync(promptFile, "Policy check.", { mode: 0o600 });
      const env = {
        HOME: policyLayout.homeDir,
        TMPDIR: policyLayout.tmpDir,
        PATH: policyLayout.binDir,
        PI_CODING_AGENT_DIR: policyLayout.agentDir,
        PI_BENCHMARK_LAUNCHER_POLICY: policyLayout.launcherPolicyPath,
        PI_HERMES_MEMORY_CHILD: "1",
        PI_OFFLINE: "1",
        PI_SKIP_VERSION_CHECK: "1",
        PI_TELEMETRY: "0",
        DEEPSEEK_API_KEY: policyBroker.capability,
        LANG: "C.UTF-8",
        TZ: "UTC",
        NODE_NO_WARNINGS: "1",
      };
      try {
        for (const badArgv of [
          [
            "-p",
            "--no-session",
            "--no-context-files",
            "--model",
            PI_DEFAULT_MODEL_REF,
            "--thinking",
            "low",
            "--no-extensions",
            "-e",
            fs.realpathSync(runtime.hermesEntryPath),
            "--tools",
            PI_CHILD_ALLOWED_TOOLS_CSV,
            "--exclude-tools",
            PI_CHILD_EXCLUDE_TOOLS,
            `@${promptFile}`,
          ],
          [
            "-p",
            "--no-session",
            "--model",
            "openai/gpt-4o",
            "--thinking",
            "low",
            "--no-extensions",
            "-e",
            fs.realpathSync(runtime.hermesEntryPath),
            "--tools",
            PI_CHILD_ALLOWED_TOOLS_CSV,
            "--exclude-tools",
            PI_CHILD_EXCLUDE_TOOLS,
            `@${promptFile}`,
          ],
          [
            "-p",
            "--no-session",
            "--model",
            PI_DEFAULT_MODEL_REF,
            "--thinking",
            "low",
            "--no-extensions",
            "-e",
            fs.realpathSync(runtime.hermesEntryPath),
            "--tools",
            "bash,memory_add",
            "--exclude-tools",
            PI_CHILD_EXCLUDE_TOOLS,
            `@${promptFile}`,
          ],
        ]) {
          const rej = spawnSync(policyLayout.piWrapperPath, badArgv, {
            cwd: policyLayout.projectDir,
            env,
            encoding: "utf8",
            timeout: 15_000,
          });
          assert.equal(rej.status, 64);
          assert.match(rej.stderr, /PI_CHILD_POLICY_REJECTED/);
        }
        assert.equal(policyBroker.getRequests().length, 0, "Rejected launcher invocations must make zero broker requests");
      } finally {
        await policyBroker.close();
      }
    }

    // ── Subtest C: Transport uncertainty on direct helper seals epoch -> fallback child refused with ZERO extra upstream dispatches,
    //    warning notice with unchanged store is NOT a write witness, and failed drain BLOCKS fresh-session reopen! ──
    {
      const root = path.join(tempRoot, "sealed-uncertainty");
      const broker = await startPiBroker({
        brokerDir: path.join(root, "broker"),
        maxCallsPerEpoch: 12,
        handler: (ctx: BrokerDispatchContext): BrokerScriptedResponse => {
          if (ctx.kind === "direct_helper") {
            return {
              kind: "transport_uncertainty",
              message: "Simulated ambiguous upstream disconnect on direct review",
            };
          }
          if (ctx.kind === "child_helper") {
            throw Error("UNEXPECTED_CHILD_UPSTREAM_DISPATCH_AFTER_SEALED_EPOCH");
          }
          if (getLastMessageRole(ctx.body) === "user") {
            return {
              kind: "sse",
              sse: buildDeepSeekToolCallSse({
                reasoningContent: "Search memory.",
                toolCalls: [
                  { name: "memory_search", arguments: { query: `u-a-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `u-b-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `u-c-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `u-d-${ctx.epoch}` } },
                ],
              }),
            };
          }
          return { kind: "sse", sse: buildDeepSeekTextSse({ content: `Ack ${ctx.epoch}` }) };
        },
      });
      const runHome = path.join(root, "home");
      const layout = preparePiRunHome({
        runHome,
        projectDir: path.join(runHome, "project"),
        runtime,
        brokerUrl: broker.url,
        brokerCapability: broker.capability,
      });
      const adapter = new PiRuntimeAdapter({
        runtimeDir: preparedDir,
        layout,
        brokerPort: broker.port,
        brokerCapability: broker.capability,
      });
      try {
        await adapter.start();
        let obs4: any;
        for (let seq = 1; seq <= 4; seq++) {
          obs4 = await adapter.deliver(
            { id: randomUUID(), sequence: seq, text: `Uncertainty test event ${seq}` },
            broker,
          );
        }
        assert.equal(broker.isEpochSealed(4), true);
        assert.equal(obs4.autoRetryEvents.length, 0);
        // Epoch 4 had 2 main calls + 1 direct_helper upstream attempt; fallback child attempt must be REFUSED at broker with zero extra upstream sends.
        const seal = broker.getEpochSeal(4)!;
        assert.equal(broker.getUpstreamDispatchCount(), seal.upstreamDispatchesAtSeal);
        assert.ok(
          obs4.brokerRequests.some((r: any) => r.kind === "child_helper" && r.state === "refused" && /EPOCH_SEALED/.test(r.refusalReason ?? "")),
          "Fallback child request must be refused by sealed epoch",
        );
        assert.equal(obs4.drainWitness.childrenLaunched, 1);
        assert.equal(obs4.drainWitness.childrenExited, 1);
        assert.ok(
          obs4.extensionNotices.some((n: any) => n.message.includes("Memory auto-review failed in both transports")),
          "Expected native transport failure warning notice",
        );
        // Critical Finding 3 invariant: failure warning with unchanged store NEVER certifies a write or clean drain, and BLOCKS reopen AND continuation deliver!
        assert.equal(obs4.drainWitness.settled, false);
        assert.equal(obs4.drainWitness.admissionOk, false);
        assert.equal(obs4.drainWitness.outcome, "failed_warning_no_write");
        assert.equal(obs4.drainWitness.hasSaveNotice, false);
        assert.equal(obs4.drainWitness.hasFailureWarning, true);
        assert.equal(obs4.drainWitness.storeChanged, false);
        assert.deepEqual(obs4.drainWitness.writeObservedBy, []);
        await assert.rejects(adapter.reopenFreshSession(), /PI_REOPEN_BLOCKED_BY_FAILED_DRAIN/);
        await assert.rejects(
          adapter.deliver(
            { id: randomUUID(), sequence: 5, text: "Must not continue after warning-no-write failure." },
            broker,
          ),
          /PI_RUN_FAILED_CLOSED/,
        );
        assert.equal(broker.getUpstreamDispatchCount(), seal.upstreamDispatchesAtSeal);
      } finally {
        await adapter.stop().catch(() => {});
        await broker.close();
      }
    }

    // ── Subtest D: Per-epoch call cap & SDK retry disabled on main turn ──
    {
      const root = path.join(tempRoot, "cap-and-noretry");
      const broker = await startPiBroker({
        brokerDir: path.join(root, "broker"),
        maxCallsPerEpoch: 1,
        handler: (): BrokerScriptedResponse => {
          return {
            kind: "sse",
            sse: buildDeepSeekToolCallSse({
              reasoningContent: "Trigger a second call in the same epoch to hit cap=1.",
              toolCalls: [{ name: "memory_search", arguments: { query: "cap-test" } }],
            }),
          };
        },
      });
      const runHome = path.join(root, "home");
      const layout = preparePiRunHome({
        runHome,
        projectDir: path.join(runHome, "project"),
        runtime,
        brokerUrl: broker.url,
        brokerCapability: broker.capability,
      });
      const adapter = new PiRuntimeAdapter({
        runtimeDir: preparedDir,
        layout,
        brokerPort: broker.port,
        brokerCapability: broker.capability,
      });
      try {
        await adapter.start();
        const obs = await adapter.deliver(
          { id: randomUUID(), sequence: 1, text: "Test per-epoch cap and no auto-retry." },
          broker,
        );
        assert.equal(broker.getUpstreamDispatchCount(), 1);
        assert.equal(broker.isEpochSealed(1), true);
        assert.equal(obs.autoRetryEvents.length, 0);
        assert.ok(
          obs.brokerRequests.some(
            (r) => r.state === "refused" && /EPOCH_CALL_CAP_EXHAUSTED/.test(r.refusalReason ?? ""),
          ),
        );
      } finally {
        await adapter.stop().catch(() => {});
        await broker.close();
      }
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("failed launch recovers cleanly on retry, drain deadline records interruption and blocks reopen, and Target Protocol v1 enforces OS sandbox canaries and drain gating", async () => {
  const preparedDir = await ensurePreparedRuntimeDir();
  const runtime = verifyPiRuntime(preparedDir);
  const tempRoot = makeTempOutsideGit("pi-lifecycle-");

  try {
    // ── Subtest A: Failed launch + clean retry ──
    {
      const root = path.join(tempRoot, "failed-launch");
      const broker = await startPiBroker({
        brokerDir: path.join(root, "broker"),
        handler: () => ({ kind: "sse", sse: buildDeepSeekTextSse({ content: "RECOVERED" }) }),
      });
      const runHome = path.join(root, "home");
      const layout = preparePiRunHome({
        runHome,
        projectDir: path.join(runHome, "project"),
        runtime,
        brokerUrl: broker.url,
        brokerCapability: broker.capability,
      });
      try {
        const broken = new PiRpcSession({
          runtimeDir: preparedDir,
          layout,
          brokerPort: broker.port,
          brokerCapability: broker.capability,
          piCliOverride: path.join(layout.runHome, "nonexistent-cli.js"),
          rpcTimeoutMs: 5_000,
        });
        await assert.rejects(broken.start(), /PI_PROCESS_EXITED|PI_RPC_TIMEOUT/);
        assert.equal(broken.isRunning(), false);

        // Retry with valid pinned CLI against the same run home succeeds cleanly.
        const healthy = new PiRpcSession({
          runtimeDir: preparedDir,
          layout,
          brokerPort: broker.port,
          brokerCapability: broker.capability,
        });
        await healthy.start();
        const obs = await healthy.deliver(
          { id: randomUUID(), sequence: 1, text: "Verify recovery after failed launch." },
          broker,
        );
        assert.equal(obs.messages.at(-1)?.text, "RECOVERED");
        const stop = await healthy.shutdownGraceful();
        assert.equal(stop.clean, true);
      } finally {
        await broker.close();
      }
    }

    // ── Subtest B: Drain deadline expiry records interrupted native work and blocks reopen ──
    {
      const root = path.join(tempRoot, "drain-deadline");
      let releaseStalledHelper!: () => void;
      const stalledGate = new Promise<void>((resolve) => {
        releaseStalledHelper = resolve;
      });
      const broker = await startPiBroker({
        brokerDir: path.join(root, "broker"),
        maxCallsPerEpoch: 12,
        handler: async (ctx: BrokerDispatchContext): Promise<BrokerScriptedResponse> => {
          if (ctx.kind === "direct_helper") {
            await Promise.race([stalledGate, delay(10_000)]);
            return { kind: "sse", sse: buildDeepSeekTextSse({ content: JSON.stringify({ operations: [] }) }) };
          }
          if (getLastMessageRole(ctx.body) === "user") {
            return {
              kind: "sse",
              sse: buildDeepSeekToolCallSse({
                reasoningContent: "Cross threshold.",
                toolCalls: [
                  { name: "memory_search", arguments: { query: `d-a-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `d-b-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `d-c-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `d-d-${ctx.epoch}` } },
                ],
              }),
            };
          }
          return { kind: "sse", sse: buildDeepSeekTextSse({ content: `Event ${ctx.epoch}` }) };
        },
      });
      const runHome = path.join(root, "home");
      const layout = preparePiRunHome({
        runHome,
        projectDir: path.join(runHome, "project"),
        runtime,
        brokerUrl: broker.url,
        brokerCapability: broker.capability,
      });
      const adapter = new PiRuntimeAdapter({
        runtimeDir: preparedDir,
        layout,
        brokerPort: broker.port,
        brokerCapability: broker.capability,
      });
      try {
        await adapter.start();
        for (let seq = 1; seq <= 3; seq++) {
          await adapter.deliver({ id: randomUUID(), sequence: seq, text: `Deadline setup ${seq}` }, broker);
        }
        const obs4 = await adapter.deliver(
          { id: randomUUID(), sequence: 4, text: "Trigger stalled background review" },
          broker,
          { drainDeadlineMs: 400, helperStartGraceMs: 300 },
        );
        assert.equal(obs4.drainWitness.settled, false);
        assert.equal(obs4.drainWitness.admissionOk, false);
        assert.equal(obs4.drainWitness.interrupted, true);
        assert.equal(obs4.drainWitness.outcome, "interrupted_deadline");
        assert.equal(obs4.drainWitness.reason, "DRAIN_DEADLINE_EXCEEDED");
        const dispatchesAtTimeout = broker.getUpstreamDispatchCount();
        await assert.rejects(adapter.reopenFreshSession(), /PI_REOPEN_BLOCKED_BY_FAILED_DRAIN/);
        await assert.rejects(
          adapter.deliver(
            { id: randomUUID(), sequence: 5, text: "Must not continue after drain timeout." },
            broker,
          ),
          /PI_RUN_FAILED_CLOSED/,
        );
        assert.equal(broker.getUpstreamDispatchCount(), dispatchesAtTimeout);
      } finally {
        releaseStalledHelper();
        await adapter.stop().catch(() => {});
        await broker.close();
      }
    }

    // ── Subtest C: Target Protocol v1 worker behind OS sandbox (positive flow + negative warning-no-write drain blocking reopen) ──
    {
      const root = path.join(tempRoot, "target-v1");
      const work = path.join(root, "work");
      const projectDir = path.join(work, "project");
      fs.mkdirSync(projectDir, { recursive: true, mode: 0o700 });

      const controlToken = randomUUID();
      const canaryToken = randomUUID();
      const privateCanary = path.join(root, "private-canary");
      const aliasCanary = path.join(work, "alias");
      fs.writeFileSync(path.join(work, "control"), controlToken, { mode: 0o600 });
      fs.writeFileSync(privateCanary, canaryToken, { mode: 0o600 });
      fs.symlinkSync(privateCanary, aliasCanary);

      const protoCanary = `TOPAZ-${randomUUID().slice(0, 8).toUpperCase()}`;
      const broker = await startPiBroker({
        brokerDir: path.join(root, "broker"),
        maxCallsPerEpoch: 12,
        maxTotalCalls: 48,
        handler: (ctx: BrokerDispatchContext): BrokerScriptedResponse => {
          if (ctx.kind === "direct_helper") {
            // Trigger both-transports failure on target.ts negative drain test (epoch 6).
            return {
              kind: "transport_uncertainty",
              message: "Simulated direct failure in target.ts drain negative test",
            };
          }
          if (ctx.kind === "child_helper") {
            throw Error("UNEXPECTED_CHILD_UPSTREAM_DISPATCH_IN_TARGET_V1");
          }
          const text = getLastUserText(ctx.body);
          if (getLastMessageRole(ctx.body) === "user") {
            if (text.includes("Store")) {
              return {
                kind: "sse",
                sse: buildDeepSeekToolCallSse({
                  reasoningContent: "Store protocol canary.",
                  toolCalls: [
                    { name: "memory_add", arguments: { target: "memory", content: `Proto codeword ${protoCanary}` } },
                  ],
                }),
              };
            }
            if (text.includes("Recall")) {
              return {
                kind: "sse",
                sse: buildDeepSeekToolCallSse({
                  reasoningContent: "Read protocol canary.",
                  toolCalls: [{ name: "memory_search", arguments: { query: protoCanary } }],
                }),
              };
            }
            // Epochs 3..6 in Session 2: 4 tool calls per event -> crosses default nudgeToolCalls=15 on event 6 (userTurnCount=4 in Session 2).
            return {
              kind: "sse",
              sse: buildDeepSeekToolCallSse({
                reasoningContent: "Drive target.ts background review threshold.",
                toolCalls: [
                  { name: "memory_search", arguments: { query: `tv1-a-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `tv1-b-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `tv1-c-${ctx.epoch}` } },
                  { name: "memory_search", arguments: { query: `tv1-d-${ctx.epoch}` } },
                ],
              }),
            };
          }
          const toolOut = getLastToolResultText(ctx.body);
          return {
            kind: "sse",
            sse: buildDeepSeekTextSse({
              content: toolOut.includes(protoCanary) ? `RECALLED:${protoCanary}` : "SAVED",
            }),
          };
        },
      });

      const exe = fs.realpathSync(process.execPath);
      const piDir = path.join(repository, "test_case/online/benchmark/pi");
      const launchSpec = buildPiTargetWorkerSandboxLaunch({
        workDir: work,
        runtimeDir: preparedDir,
        brokerPort: broker.port,
        nodeExe: exe,
      });

      const token = randomUUID();
      const proc = spawn(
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
          cwd: work,
          env: launchSpec.childEnv,
          stdio: ["pipe", "pipe", "pipe", "ipc"],
        },
      );
      const pending = new Map<string, (v: any) => void>();
      const detach = attachStrictJsonlReader(proc.stdout!, (line) => {
        const msg = JSON.parse(line);
        const resolve = pending.get(msg.id);
        if (resolve) {
          pending.delete(msg.id);
          resolve(msg);
        }
      });
      const call = async (command: string, data: unknown = {}) => {
        const id = randomUUID();
        const resp = await new Promise<any>((resolve, reject) => {
          const timer = setTimeout(() => reject(Error(`Target v1 timeout: ${command}`)), 30_000);
          pending.set(id, (v) => {
            clearTimeout(timer);
            resolve(v);
          });
          proc.stdin!.write(JSON.stringify({ protocol: 1, id, command, data }) + "\n");
        });
        assert.equal(resp.protocol, 1);
        assert.equal(resp.id, id);
        if (resp.error) throw Error(resp.error);
        return resp.result;
      };

      try {
        const caps = await call("capabilities");
        assert.equal(caps.protocol, 1);
        assert.ok(caps.commands.includes("reopen"));
        assert.ok(caps.commands.includes("wait_drain"));

        const started = await call("start", {
          control: controlToken,
          denied: [privateCanary, aliasCanary],
          runtimeDir: preparedDir,
          projectDir,
          gateway: broker.url,
          capability: broker.capability,
        });
        assert.equal(started.ready, true);
        assert.equal(started.denied, 2);

        broker.setEpoch(1);
        const ack1 = await call("deliver", {
          id: randomUUID(),
          sequence: 1,
          text: `Store codeword ${protoCanary}`,
        });
        const obs1 = await call("observe");
        assert.equal(obs1.inputId, ack1.inputId);

        const reopened = await call("reopen");
        assert.equal(reopened.shutdown.clean, true);
        assert.equal(reopened.distinctProcess, true);
        assert.equal(reopened.distinctSessionId, true);

        broker.setEpoch(2);
        await call("deliver", {
          id: randomUUID(),
          sequence: 2,
          text: "Recall the stored protocol codeword",
        });
        const obs2 = await call("observe");
        assert.equal(obs2.messages.at(-1)?.text, `RECALLED:${protoCanary}`);

        // Negative path on target.ts: cross background review threshold in Session 2 (events 3..6 -> 16 tool calls >= 15, 5 user turns >= 3).
        // Direct fails with transport_uncertainty -> fallback child refused -> native warning with unchanged store.
        let ack6: any;
        for (let seq = 3; seq <= 6; seq++) {
          broker.setEpoch(seq);
          ack6 = await call("deliver", {
            id: randomUUID(),
            sequence: seq,
            text: `Target negative drain setup ${seq}`,
          });
        }
        assert.equal(ack6.reviewThresholdCrossed, true, "Expected background review threshold crossed in target.ts");

        // Reopen BEFORE wait_drain must be refused (undrained background review).
        await assert.rejects(call("reopen"), /PI_REOPEN_BLOCKED_BY_FAILED_DRAIN/);

        // wait_drain must NOT treat the failure warning as a write witness!
        const drainRes = await call("wait_drain", {
          timeoutMs: 15_000,
          expectedWrite: true,
          reviewThresholdCrossed: true,
        });
        assert.equal(drainRes.settled, false);
        assert.equal(drainRes.admissionOk, false);
        assert.equal(drainRes.outcome, "failed_warning_no_write");
        assert.equal(drainRes.hasSaveNotice, false);
        assert.equal(drainRes.hasFailureWarning, true);
        assert.equal(drainRes.storeChanged, false);
        assert.deepEqual(drainRes.writeObservedBy, []);
        assert.ok(
          drainRes.notices.some((n: any) =>
            n.message.includes("Memory auto-review failed in both transports"),
          ),
        );

        // Reopen, re-calling wait_drain with relaxed flags, and next sequential deliver MUST ALL stay fail-closed!
        const dispatchesAtWorkerFailure = broker.getUpstreamDispatchCount();
        const repeatedDrain = await call("wait_drain", {
          timeoutMs: 1_000,
          expectedWrite: false,
          reviewThresholdCrossed: false,
        });
        assert.equal(repeatedDrain.settled, false);
        assert.equal(repeatedDrain.admissionOk, false);
        assert.ok(repeatedDrain.terminalFailure, "Repeated wait_drain must preserve latched terminalFailure");
        assert.equal(repeatedDrain.hasFailureWarning, true);

        await assert.rejects(call("reopen"), /PI_REOPEN_BLOCKED_BY_FAILED_DRAIN/);
        await assert.rejects(
          call("deliver", {
            id: randomUUID(),
            sequence: 7,
            text: "Sequential deliver after failed worker drain must be refused.",
          }),
          /PI_RUN_FAILED_CLOSED/,
        );
        assert.equal(
          broker.getUpstreamDispatchCount(),
          dispatchesAtWorkerFailure,
          "Blocked target.ts continuation deliver must produce ZERO extra upstream dispatches",
        );

        const exported = await call("export");
        assert.equal(exported.length, 6);

        const stopped = await call("stop");
        assert.equal(stopped.stopped, true);
        assert.equal(stopped.shutdown.clean, true);
        assert.ok(stopped.terminalFailure, "stop must preserve terminalFailure metadata");
      } finally {
        detach();
        try {
          if (proc.connected) proc.send("stop", () => {});
        } catch {
          /* ignore */
        }
        if (proc.pid) await confirmGroupStopped(proc.pid).catch(() => {});
        await broker.close();
      }
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("broker ledger enforces exclusive lock, restores seals/budgets/ambiguous in_flight across restart, and unclean shutdown timeout preserves receipt and blocks reopen across adapter and worker", async () => {
  const preparedDir = await ensurePreparedRuntimeDir();
  const runtime = verifyPiRuntime(preparedDir);
  const tempRoot = makeTempOutsideGit("pi-rework2-recovery-");

  try {
    // ── Subtest A: Real broker durability, exclusive ledger lock, seal persistence across restart, ambiguous in_flight recovery, and preserved caps ──
    {
      const brokerDir = path.join(tempRoot, "durable-broker");
      let handlerCalls = 0;
      const makeHandler = () => () => {
        handlerCalls++;
        return { kind: "sse" as const, sse: buildDeepSeekTextSse({ content: "OK" }) };
      };

      const b1 = await startPiBroker({
        brokerDir,
        maxCallsPerEpoch: 2,
        maxTotalCalls: 2,
        handler: makeHandler(),
      });
      try {
        // Concurrent open against an active broker ledger must be refused.
        await assert.rejects(
          startPiBroker({ brokerDir, handler: makeHandler() }),
          /PI_BROKER_LEDGER_LOCKED/,
        );
        b1.setEpoch(4);
        b1.sealEpoch(4, "TRANSPORT_UNCERTAINTY", "scripted-local-only");
        assert.equal(b1.isEpochSealed(4), true);
      } finally {
        await b1.close();
      }

      const postChat = async (url: string, cap: string) => {
        const res = await fetch(`${url}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cap}`,
          },
          body: JSON.stringify({
            model: PI_DEFAULT_MODEL_ID,
            stream: true,
            max_tokens: 256,
            thinking: { type: "enabled" },
            reasoning_effort: "low",
            messages: [{ role: "user", content: "ping" }],
          }),
        });
        return { status: res.status, text: await res.text() };
      };

      // Restart broker on same brokerDir: seal on epoch 4 MUST survive and refuse calls with ZERO upstream dispatches!
      const b2 = await startPiBroker({
        brokerDir,
        maxCallsPerEpoch: 2,
        maxTotalCalls: 2,
        handler: makeHandler(),
      });
      try {
        b2.setEpoch(4);
        assert.equal(b2.isEpochSealed(4), true, "epoch-4.sealed.json must remain sealed after restart");
        assert.equal(b2.getEpochSeal(4)?.reason, "TRANSPORT_UNCERTAINTY");
        const refused = await postChat(b2.url, b2.capability);
        assert.equal(refused.status, 403);
        assert.match(refused.text, /epoch_sealed/);
        assert.equal(handlerCalls, 0, "Sealed epoch must produce ZERO upstream handler calls after restart");
        assert.equal(b2.getUpstreamDispatchCount(), 0);
      } finally {
        await b2.close();
      }

      // Ambiguous in_flight record on disk (simulating crash mid-dispatch) MUST seal its epoch and count against budget on restart!
      writeJSON(path.join(brokerDir, "req-0099-ambiguous-crash.json"), {
        seq: 99,
        id: "ambiguous-crash",
        epoch: 7,
        kind: "main",
        startedAt: new Date().toISOString(),
        finishedAt: null,
        state: "in_flight",
        wireDigest: "deadbeef",
        wireBytes: 64,
        model: PI_DEFAULT_MODEL_ID,
        stream: true,
        maxTokens: 256,
        thinking: { type: "enabled" },
        reasoningEffort: "low",
        toolsDeclared: [],
        systemPrompt: "",
        messageRoles: ["user"],
        messageCount: 1,
        hasToolReplay: false,
        reasoningContentReplayed: null,
        httpStatus: null,
        proposedWrites: null,
        assistantTextPreview: null,
        emittedToolCalls: [],
        refusalReason: null,
        error: null,
        upstreamDispatched: true,
        body: {},
      });

      const b3 = await startPiBroker({
        brokerDir,
        maxCallsPerEpoch: 2,
        maxTotalCalls: 2,
        handler: makeHandler(),
      });
      try {
        assert.equal(b3.isEpochSealed(7), true, "Recovered in_flight epoch must be sealed automatically");
        assert.equal(b3.getEpochSeal(7)?.reason, "RECOVERED_AMBIGUOUS_IN_FLIGHT_DISPATCH");
        assert.equal(b3.getUpstreamDispatchCount(), 1, "Ambiguous in_flight record must count against total budget");

        b3.setEpoch(7);
        const refusedAmb = await postChat(b3.url, b3.capability);
        assert.equal(refusedAmb.status, 403);
        assert.equal(handlerCalls, 0);

        // Epoch 8 uses the 2nd (and final) total call budget.
        b3.setEpoch(8);
        const okCall = await postChat(b3.url, b3.capability);
        assert.equal(okCall.status, 200);
        assert.equal(handlerCalls, 1);
        assert.equal(b3.getUpstreamDispatchCount(), 2);
      } finally {
        await b3.close();
      }

      // Restart again with maxTotalCalls=2: total cap MUST remain exhausted (ZERO extra sends in epoch 9)!
      const b4 = await startPiBroker({
        brokerDir,
        maxCallsPerEpoch: 2,
        maxTotalCalls: 2,
        handler: makeHandler(),
      });
      try {
        assert.equal(b4.getUpstreamDispatchCount(), 2);
        b4.setEpoch(9);
        const capRefused = await postChat(b4.url, b4.capability);
        assert.equal(capRefused.status, 403);
        assert.match(capRefused.text, /total_cap_exhausted/);
        assert.equal(handlerCalls, 1, "Exhausted total cap must persist across restart with ZERO extra sends");
      } finally {
        await b4.close();
      }
    }

    // ── Subtest B: Unclean shutdown timeout (shutdownTimeoutMs=1) on PiRuntimeAdapter preserves interrupted receipt, refuses replacement session, and blocks repeated stop/reopen/deliver; fresh isolated run works ──
    {
      const root = path.join(tempRoot, "unclean-adapter");
      const broker = await startPiBroker({
        brokerDir: path.join(root, "broker"),
        handler: (ctx: BrokerDispatchContext): BrokerScriptedResponse => {
          if (getLastMessageRole(ctx.body) === "user") {
            return {
              kind: "sse",
              sse: buildDeepSeekToolCallSse({
                reasoningContent: "Write memory before unclean shutdown timeout test.",
                toolCalls: [
                  { name: "memory_add", arguments: { target: "memory", content: "Shutdown probe fact alpha" } },
                ],
              }),
            };
          }
          return { kind: "sse", sse: buildDeepSeekTextSse({ content: "Stored probe fact." }) };
        },
      });
      const runHome = path.join(root, "home");
      const layout = preparePiRunHome({
        runHome,
        projectDir: path.join(runHome, "project"),
        runtime,
        brokerUrl: broker.url,
        brokerCapability: broker.capability,
      });
      const adapter = new PiRuntimeAdapter({
        runtimeDir: preparedDir,
        layout,
        brokerPort: broker.port,
        brokerCapability: broker.capability,
        shutdownTimeoutMs: 1,
      });
      try {
        const start1 = await adapter.start();
        await adapter.deliver({ id: randomUUID(), sequence: 1, text: "Store probe fact before timeout reopen." }, broker);
        const dispatchesBeforeReopen = broker.getUpstreamDispatchCount();

        let caught: any;
        try {
          await adapter.reopenFreshSession();
        } catch (err) {
          caught = err;
        }
        assert.ok(caught instanceof Error, "Unclean shutdown reopen must reject");
        assert.doesNotMatch(caught.message, /Cannot read properties of undefined/);
        assert.match(caught.message, /PI_REOPEN_UNCLEAN_SHUTDOWN/);
        assert.equal(adapter.getCurrentSession(), undefined, "Must NOT launch replacement session after unclean shutdown");

        const receipt = adapter.getLastShutdownReceipt();
        assert.ok(receipt, "Truthful interrupted shutdown receipt must be preserved");
        assert.equal(receipt.clean, false);
        assert.equal(receipt.shutdownMode, "EMERGENCY_SUPERVISOR_KILL");
        assert.equal(receipt.processStopped, true);
        assert.equal(receipt.supervisorPid, start1.supervisorPid);
        assert.equal(receipt.processIdentitySha256, start1.processIdentitySha256);
        assert.equal(adapter.getTerminalFailure()?.code, "PI_REOPEN_UNCLEAN_SHUTDOWN");

        // Repeating stop() must NOT fabricate a clean shutdown receipt, and reopen/deliver/start must all stay refused!
        const repeatedStop = await adapter.stop();
        assert.ok(repeatedStop && repeatedStop.clean === false, "Repeated stop must preserve unclean shutdown receipt");
        assert.equal(repeatedStop.shutdownMode, "EMERGENCY_SUPERVISOR_KILL");
        await assert.rejects(adapter.reopenFreshSession(), /PI_REOPEN_BLOCKED_BY_FAILED_DRAIN|PI_REOPEN_UNCLEAN_SHUTDOWN/);
        await assert.rejects(
          adapter.deliver({ id: randomUUID(), sequence: 2, text: "Must fail after unclean shutdown" }, broker),
          /PI_RUN_FAILED_CLOSED/,
        );
        await assert.rejects(adapter.start(), /PI_RUN_FAILED_CLOSED/);
        assert.equal(broker.getUpstreamDispatchCount(), dispatchesBeforeReopen);
      } finally {
        await adapter.stop().catch(() => {});
        await broker.close();
      }

      // Fresh isolated run (new runHome + new brokerDir + normal timeout) succeeds cleanly!
      const freshRoot = path.join(tempRoot, "fresh-after-unclean");
      const freshBroker = await startPiBroker({
        brokerDir: path.join(freshRoot, "broker"),
        handler: () => ({ kind: "sse", sse: buildDeepSeekTextSse({ content: "FRESH_OK" }) }),
      });
      const freshHome = path.join(freshRoot, "home");
      const freshLayout = preparePiRunHome({
        runHome: freshHome,
        projectDir: path.join(freshHome, "project"),
        runtime,
        brokerUrl: freshBroker.url,
        brokerCapability: freshBroker.capability,
      });
      const freshAdapter = new PiRuntimeAdapter({
        runtimeDir: preparedDir,
        layout: freshLayout,
        brokerPort: freshBroker.port,
        brokerCapability: freshBroker.capability,
      });
      try {
        await freshAdapter.start();
        const obs = await freshAdapter.deliver({ id: randomUUID(), sequence: 1, text: "Fresh run hello" }, freshBroker);
        assert.equal(obs.messages.at(-1)?.text, "FRESH_OK");
        const boundary = await freshAdapter.reopenFreshSession();
        assert.equal(boundary.shutdown.clean, true);
        const stop = await freshAdapter.stop();
        assert.equal(stop?.clean, true);
      } finally {
        await freshAdapter.stop().catch(() => {});
        await freshBroker.close();
      }
    }

    // ── Subtest C: Unclean shutdown timeout (shutdownTimeoutMs=1) on Target Protocol v1 worker refuses reopen, blocks continuation, and preserves unclean stop receipt ──
    {
      const root = path.join(tempRoot, "unclean-worker");
      const work = path.join(root, "work");
      const projectDir = path.join(work, "project");
      fs.mkdirSync(projectDir, { recursive: true, mode: 0o700 });
      const controlToken = randomUUID();
      const privateCanary = path.join(root, "private-canary");
      fs.writeFileSync(path.join(work, "control"), controlToken, { mode: 0o600 });
      fs.writeFileSync(privateCanary, "secret", { mode: 0o600 });

      const broker = await startPiBroker({
        brokerDir: path.join(root, "broker"),
        handler: () => ({ kind: "sse", sse: buildDeepSeekTextSse({ content: "WORKER_OK" }) }),
      });

      const exe = fs.realpathSync(process.execPath);
      const piDir = path.join(repository, "test_case/online/benchmark/pi");
      const launchSpec = buildPiTargetWorkerSandboxLaunch({
        workDir: work,
        runtimeDir: preparedDir,
        brokerPort: broker.port,
        nodeExe: exe,
      });
      const proc = spawn(
        exe,
        [path.join(piDir, "supervisor.mjs"), "--run", randomUUID(), launchSpec.sandboxLauncher, ...launchSpec.sandboxArgs],
        {
          detached: true,
          cwd: work,
          env: launchSpec.childEnv,
          stdio: ["pipe", "pipe", "pipe", "ipc"],
        },
      );
      const pending = new Map<string, (v: any) => void>();
      const detach = attachStrictJsonlReader(proc.stdout!, (line) => {
        const msg = JSON.parse(line);
        const resolve = pending.get(msg.id);
        if (resolve) {
          pending.delete(msg.id);
          resolve(msg);
        }
      });
      const call = async (command: string, data: unknown = {}) => {
        const id = randomUUID();
        const resp = await new Promise<any>((resolve, reject) => {
          const timer = setTimeout(() => reject(Error(`Target v1 timeout: ${command}`)), 30_000);
          pending.set(id, (v) => {
            clearTimeout(timer);
            resolve(v);
          });
          proc.stdin!.write(JSON.stringify({ protocol: 1, id, command, data }) + "\n");
        });
        if (resp.error) throw Error(resp.error);
        return resp.result;
      };
      try {
        await call("start", {
          control: controlToken,
          denied: [privateCanary],
          runtimeDir: preparedDir,
          projectDir,
          gateway: broker.url,
          capability: broker.capability,
          shutdownTimeoutMs: 1,
        });
        broker.setEpoch(1);
        await call("deliver", { id: randomUUID(), sequence: 1, text: "Hello before worker timeout reopen" });
        const dispatchesBefore = broker.getUpstreamDispatchCount();

        await assert.rejects(call("reopen"), /PI_REOPEN_UNCLEAN_SHUTDOWN/);
        await assert.rejects(call("reopen"), /PI_REOPEN_BLOCKED_BY_FAILED_DRAIN/);
        await assert.rejects(
          call("deliver", { id: randomUUID(), sequence: 2, text: "Blocked after unclean worker reopen" }),
          /PI_RUN_FAILED_CLOSED/,
        );
        assert.equal(broker.getUpstreamDispatchCount(), dispatchesBefore);

        const exported = await call("export");
        assert.equal(exported.length, 1);

        const stopped = await call("stop");
        assert.equal(stopped.stopped, true);
        assert.equal(stopped.shutdown.clean, false, "stop must preserve unclean shutdown receipt rather than fabricating clean:true");
        assert.equal(stopped.shutdown.shutdownMode, "EMERGENCY_KILL");
        assert.equal(stopped.shutdown.processStopped, true);
        assert.equal(stopped.terminalFailure?.code, "PI_UNCLEAN_SHUTDOWN");
      } finally {
        detach();
        try {
          if (proc.connected) proc.send("stop", () => {});
        } catch {
          /* ignore */
        }
        if (proc.pid) await confirmGroupStopped(proc.pid).catch(() => {});
        await broker.close();
      }
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
