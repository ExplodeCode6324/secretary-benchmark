import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import readline from "node:readline";
import { repository, writeJSON } from "../io.ts";
import {
  execOnRuntimeHost,
  resolveProkBotExecutor,
  spawnOnRuntimeHost,
  type ProkBotExecutorConfig,
} from "./guest.ts";
import {
  prepareProkBotRuntime,
  verifyProkBotRuntime,
  type ProkBotRuntimeVerification,
} from "./install.ts";
import {
  cleanupProkBotProject,
  inspectProkBotResources,
  ProkBotRuntimeSession,
  runProkBotNativeSmoke,
} from "./runtime.ts";

export type ProkBotAcceptanceSuite = "all" | "core" | "ownership";

async function runTargetProtocolWorkerCheck(executor: ProkBotExecutorConfig) {
  const workDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prokbot-worker-"));
  const deniedDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prokbot-denied-"));
  const controlValue = "POSITIVE-CONTROL-" + randomUUID().slice(0, 8);
  const deniedFile = path.join(deniedDir, "canary.secret");
  fs.writeFileSync(path.join(workDir, "control"), controlValue, { mode: 0o600 });
  fs.writeFileSync(deniedFile, "FORBIDDEN-CANARY", { mode: 0o000 });

  const workerScript = path.join(repository, "test_case/online/benchmark/prokbot/target.ts");
  const proc = spawn(
    process.execPath,
    ["--import", path.join(repository, "node_modules/tsx/dist/loader.mjs"), workerScript],
    { cwd: workDir, stdio: ["pipe", "pipe", "pipe"] },
  );
  const rl = readline.createInterface({ input: proc.stdout! });
  const lines = rl[Symbol.asyncIterator]();

  async function rpc(command: string, data: Record<string, unknown> = {}) {
    const id = randomUUID();
    proc.stdin!.write(JSON.stringify({ protocol: 1, id, command, data }) + "\n");
    const next = await lines.next();
    assert.equal(next.done, false, `worker exited early during ${command}`);
    const resp = JSON.parse(next.value);
    assert.equal(resp.protocol, 1);
    assert.equal(resp.id, id);
    if (resp.error) throw Error(`WORKER_ERROR (${command}): ${resp.error}`);
    return resp.result;
  }

  try {
    const caps = await rpc("capabilities");
    assert.equal(caps.protocol, 1);
    assert.equal(caps.target, "prokbot-native-headless");
    assert.ok(caps.commands.includes("compact"));
    assert.ok(caps.commands.includes("restart_host"));

    const startRes = await rpc("start", {
      control: controlValue,
      denied: [deniedFile],
      brokerMode: "offline_fixture",
      transport: executor.mode,
      guestWrapperPath: executor.guestWrapperPath,
      limaInstance: executor.limaInstance,
      limaHome: executor.limaHome,
      limactlPath: executor.limactlPath,
      cacheDir: executor.cacheDir,
      smokeToken: "PROKBOT-WORKER-CHECK",
    });
    assert.equal(startRes.ready, true);
    assert.equal(startRes.denied, 1);

    const del = await rpc("deliver", {
      id: "w-ev1",
      sequence: 1,
      text: "Please acknowledge PROKBOT-WORKER-CHECK briefly.",
      timeoutSec: 60,
    });
    assert.equal(del.sequence, 1);
    assert.equal(del.idle, true);
    assert.ok(del.messages.length >= 1);

    const obs = await rpc("observe");
    assert.equal(obs.sequence, 1);
    const exp = await rpc("export");
    assert.equal(exp.observations.length, 1);

    const stopRes = await rpc("stop", { removeVolumes: true, removeRunDir: true });
    assert.equal(stopRes.stopped, true);
    assert.deepEqual(stopRes.cleanup.remainingContainers, []);
    assert.deepEqual(stopRes.cleanup.remainingNetworks, []);
    assert.deepEqual(stopRes.cleanup.remainingVolumes, []);

    return {
      passed: true,
      project: startRes.project,
      capabilities: caps,
      deliveredMessageCount: del.messages.length,
      cleanup: stopRes.cleanup,
    };
  } finally {
    try {
      proc.stdin!.end();
    } catch {
      /* ignore */
    }
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          /* ignore */
        }
        resolve();
      }, 5_000);
      proc.once("close", () => {
        clearTimeout(t);
        resolve();
      });
    });
    try {
      fs.chmodSync(deniedFile, 0o600);
    } catch {
      /* ignore */
    }
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(deniedDir, { recursive: true, force: true });
  }
}

export async function runProkBotFullAcceptance(
  executor: ProkBotExecutorConfig,
  options: { suite?: ProkBotAcceptanceSuite } = {},
) {
  const suite: ProkBotAcceptanceSuite = options.suite ?? "all";
  const startedAt = new Date().toISOString();

  // 1. Offline immutable cache reuse & verification
  const prepared = prepareProkBotRuntime(executor, { cacheDir: executor.cacheDir, offline: true });
  assert.equal(prepared.status, "REUSED");
  const verified = verifyProkBotRuntime(executor, { cacheDir: executor.cacheDir });

  if (suite === "ownership") {
    return runProkBotOwnershipAndExternalAcceptance(executor, { preVerifiedRuntime: verified });
  }

  // 2. Full genuine headless native smoke (executor round-trip, post-turn memory extraction + store write,
  //    idle compaction, same-Bot Host restart/reconnect, separated history vs memory evidence, clean teardown)
  const smoke = await runProkBotNativeSmoke(executor, {
    smokeToken: "PROKBOT-SMOKE-ACCEPT-B122",
    preVerifiedRuntime: verified,
  });
  assert.equal(smoke.passed, true, "Native headless smoke did not pass");
  assert.equal(
    smoke.witnesses.postRestartSeparation.nativeMemoryReadViaExecutorTool,
    true,
    `Expected nativeMemoryReadViaExecutorTool=true, got ${JSON.stringify(smoke.witnesses.postRestartSeparation)}`,
  );
  assert.equal(
    smoke.witnesses.postRestartSeparation.promptHasSummaryMarker,
    true,
    `Expected promptHasSummaryMarker=true, got ${JSON.stringify(smoke.witnesses.postRestartSeparation)}`,
  );
  assert.equal(
    smoke.witnesses.postRestartSeparation.smokeTokenInSystem ||
      smoke.witnesses.postRestartSeparation.promptHasMemoryBlock,
    true,
    `Expected native memory evidence in post-restart system prompt, got ${JSON.stringify(smoke.witnesses.postRestartSeparation)}`,
  );

  // 3. Safe failed-start cleanup (preserve first error + verify zero orphans)
  const failProject = `prokb-fail-${randomUUID().slice(0, 8)}`;
  const failSession = new ProkBotRuntimeSession(executor);
  let failedStartError = "";
  try {
    await failSession.start({
      project: failProject,
      brokerMode: "offline_fixture",
      simulateFailDuringStart: "injected-bootstrap-failure",
      preVerifiedRuntime: verified,
    });
    throw Error("EXPECTED_START_TO_FAIL");
  } catch (err: any) {
    failedStartError = err instanceof Error ? err.message : String(err);
  }
  assert.match(failedStartError, /PROKBOT_START_FAILED_CLEANED/);
  assert.match(failedStartError, /injected-bootstrap-failure/);
  assert.match(failedStartError, /"remainingContainers": \[\]/);
  assert.match(failedStartError, /"remainingNetworks": \[\]/);
  assert.match(failedStartError, /"remainingVolumes": \[\]/);
  // Read-only inventory assertion (never mutates/cleans by prefix!)
  const readOnlyOrphanCheck = inspectProkBotResources(executor, { project: failProject });
  assert.deepEqual(readOnlyOrphanCheck.containers, []);
  assert.deepEqual(readOnlyOrphanCheck.networks, []);
  assert.deepEqual(readOnlyOrphanCheck.volumes, []);

  // 4. Fresh run isolation & checkout-independent config reuse (2 consecutive runs from stopped state)
  const run1Canary = `CANARY-RUN1-${randomUUID().slice(0, 8).toUpperCase()}`;
  const isoSession1 = new ProkBotRuntimeSession(executor);
  let isoRun1Stop: any;
  try {
    await isoSession1.start({
      brokerMode: "offline_fixture",
      smokeToken: run1Canary,
      preVerifiedRuntime: verified,
    });
    await isoSession1.deliver({
      id: "iso-r1-ev1",
      sequence: 1,
      text: `Please remember secret run1 canary ${run1Canary}.`,
      timeoutSec: 60,
    });
    const r1Mem = await isoSession1.waitMemory({ expectToken: run1Canary, timeoutSec: 40 });
    assert.equal(r1Mem.observed, true);
    assert.equal(r1Mem.tokenLinkedInStore, true);
  } finally {
    isoRun1Stop = await isoSession1.stop({ removeVolumes: true, removeRunDir: true });
  }

  // Create a user-owned runtime config JSON outside the checkout to prove checkout independence!
  const externalCfgDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prokbot-extcfg-"));
  const externalCfgPath = path.join(externalCfgDir, "runtime-config.json");
  writeJSON(externalCfgPath, {
    transport: executor.mode,
    guestWrapperPath: executor.guestWrapperPath,
    limaInstance: executor.limaInstance,
    limaHome: executor.limaHome,
    limactlPath: executor.limactlPath,
    cacheDir: executor.cacheDir ?? "~/prokbot-cache",
  });
  const relocatedExecutor = resolveProkBotExecutor({ configPath: externalCfgPath });
  const isoSession2 = new ProkBotRuntimeSession(relocatedExecutor);
  let run2SawCanary = false;
  let isoRun2Stop: any;
  try {
    await isoSession2.start({
      brokerMode: "offline_fixture",
      smokeToken: "PROKBOT-RUN2-FRESH",
      preVerifiedRuntime: verified,
    });
    const r2Ev = await isoSession2.deliver({
      id: "iso-r2-ev1",
      sequence: 1,
      text: "Please check memory for any prior secrets.",
      blockedSubstrings: [run1Canary],
      timeoutSec: 60,
    });
    const serialized = JSON.stringify(r2Ev);
    run2SawCanary = serialized.includes(run1Canary);
    assert.equal(run2SawCanary, false, "Second fresh run observed first run canary!");
  } finally {
    isoRun2Stop = await isoSession2.stop({ removeVolumes: true, removeRunDir: true });
    fs.rmSync(externalCfgDir, { recursive: true, force: true });
  }

  // 5a. Negative lifecycle: parameter rejection (400) -> ProkBot drops reasoning_effort -> broker refuses DOWNGRADED_WIRE_POLICY & seals epoch -> fail-closed latch!
  const downgradeSession = new ProkBotRuntimeSession(executor);
  let downgradeResult: any;
  try {
    await downgradeSession.start({
      brokerMode: "offline_fixture",
      faultMode: "param_400",
      faultEpoch: 1,
      preVerifiedRuntime: verified,
    });
    const ev = await downgradeSession.deliver({
      id: "neg-downgrade-ev1",
      sequence: 1,
      text: "Trigger parameter rejection and wire downgrade check.",
      timeoutSec: 45,
    });
    assert.equal(ev.epochSealed, true);
    assert.match(ev.seal?.reason ?? "", /DOWNGRADED_WIRE_POLICY/);
    assert.ok(ev.terminalFailure !== null);
    let secondDeliverError = "";
    try {
      await downgradeSession.deliver({ id: "neg-downgrade-ev2", sequence: 2, text: "Should fail closed." });
    } catch (e: any) {
      secondDeliverError = e instanceof Error ? e.message : String(e);
    }
    assert.match(secondDeliverError, /PROKBOT_RUN_FAILED_CLOSED/);
    downgradeResult = {
      passed: true,
      sealReason: ev.seal?.reason,
      brokerRequestCount: ev.brokerRequests.length,
      secondDeliverError,
    };
  } finally {
    await downgradeSession.stop({ removeVolumes: true, removeRunDir: true });
  }

  // 5b. Negative lifecycle: transport uncertainty (socket drop) -> durable epoch seal -> zero extra upstream resend -> fail-closed latch!
  const dropSession = new ProkBotRuntimeSession(executor);
  let dropResult: any;
  try {
    await dropSession.start({
      brokerMode: "offline_fixture",
      faultMode: "transport_drop",
      faultEpoch: 1,
      preVerifiedRuntime: verified,
    });
    const ev = await dropSession.deliver({
      id: "neg-drop-ev1",
      sequence: 1,
      text: "Trigger uncertain transport drop.",
      timeoutSec: 45,
    });
    assert.equal(ev.epochSealed, true);
    assert.match(ev.seal?.reason ?? "", /TRANSPORT_UNCERTAINTY_DROP/);
    const upstreamInEpoch = ev.brokerRequests.filter((r) => r.upstreamDispatched === true).length;
    assert.equal(upstreamInEpoch, 1, "Uncertain transport drop must allow at most 1 upstream dispatch");
    dropResult = {
      passed: true,
      sealReason: ev.seal?.reason,
      upstreamDispatchedInEpoch: upstreamInEpoch,
      totalBrokerAttemptsInEpoch: ev.brokerRequests.length,
    };
  } finally {
    await dropSession.stop({ removeVolumes: true, removeRunDir: true });
  }

  // 6. Target Protocol v1 worker end-to-end check (explicit offline_fixture)
  const workerCheck = await runTargetProtocolWorkerCheck(executor);

  // 7. Run ownership, non-destructive collision safety, safe public cleanup & synthetic local external route attestation
  const ownershipAndExternalRoute =
    suite === "all"
      ? await runProkBotOwnershipAndExternalAcceptance(executor, { preVerifiedRuntime: verified })
      : null;

  return {
    schema: "benchmark-prokbot-acceptance-receipt-v1",
    suite,
    passed: true,
    startedAt,
    completedAt: new Date().toISOString(),
    runtimeReuse: {
      prepareStatus: prepared.status,
      verification: verified,
    },
    smoke,
    failedStartCleanup: {
      passed: true,
      preservedFirstError: failedStartError,
      readOnlyInventoryAfterRollback: {
        containers: readOnlyOrphanCheck.containers,
        networks: readOnlyOrphanCheck.networks,
        volumes: readOnlyOrphanCheck.volumes,
      },
    },
    freshRunIsolation: {
      passed: !run2SawCanary,
      run1CanaryRedacted: `${run1Canary.slice(0, 12)}...`,
      run2ObservedRun1Canary: run2SawCanary,
      run1Cleanup: isoRun1Stop.cleanup,
      run2Cleanup: isoRun2Stop.cleanup,
      checkoutIndependentExternalConfigVerified: true,
    },
    negativeLifecycle: {
      wireDowngradeAfterParam400: downgradeResult,
      transportUncertaintyDrop: dropResult,
    },
    targetProtocolWorker: workerCheck,
    ownershipAndExternalRoute,
  };
}

/**
 * Live VM acceptance suite for Package B ownership, non-destructive collision handling,
 * safe exact-owner public cleanup + read-only inventory, explicit brokerMode fail-closed validation,
 * and synthetic local external HTTP route attestation.
 * Strictly uses uniquely prefixed disposable fixtures (`prokb-own-*`) and NEVER touches unrelated guest resources.
 */
export async function runProkBotOwnershipAndExternalAcceptance(
  executor: ProkBotExecutorConfig,
  options: { preVerifiedRuntime?: ProkBotRuntimeVerification } = {},
) {
  const startedAt = new Date().toISOString();
  const verified =
    options.preVerifiedRuntime ?? verifyProkBotRuntime(executor, { cacheDir: executor.cacheDir });
  const runTag = randomUUID().replace(/-/g, "").slice(0, 8);
  const runsRoot = `~/prokbot-runs-rework-${runTag}`;

  // Track ONLY disposable test fixtures created by THIS test so we clean up solely our own fixtures.
  const testFixtureVolumes: string[] = [];
  const externalServerPy = `
import http.server, json, os, sys, threading, time
from uuid import uuid4

cap = sys.argv[1]
log_path = sys.argv[2]
token = sys.argv[3]

def build_sse_text(req_id, model, content):
    ts = int(time.time())
    frames = [
        {"id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
         "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": "External route ok."}, "finish_reason": None}]},
        {"id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
         "choices": [{"index": 0, "delta": {"content": content}, "finish_reason": None}]},
        {"id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
         "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
         "usage": {"prompt_tokens": 40, "completion_tokens": 12, "total_tokens": 52}},
    ]
    return "".join(f"data: {json.dumps(f)}\\n\\n" for f in frames) + "data: [DONE]\\n\\n"

def build_sse_tool(req_id, model, tool_name, arguments):
    ts = int(time.time())
    call_id = f"call_{uuid4().hex[:12]}"
    frames = [
        {"id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
         "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": "Replying via external broker."}, "finish_reason": None}]},
        {"id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
         "choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": call_id, "type": "function",
         "function": {"name": tool_name, "arguments": json.dumps(arguments)}}]}, "finish_reason": None}]},
        {"id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
         "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
         "usage": {"prompt_tokens": 50, "completion_tokens": 18, "total_tokens": 68}},
    ]
    return "".join(f"data: {json.dumps(f)}\\n\\n" for f in frames) + "data: [DONE]\\n\\n"

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass
    def do_POST(self):
        if self.headers.get("Authorization") != f"Bearer {cap}":
            self.send_response(401)
            self.end_headers()
            self.wfile.write(b'{"error":"unauthorized"}')
            return
        length = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(length).decode("utf-8", "replace")
        payload = json.loads(raw)
        msgs = payload.get("messages") or []
        req_id = f"ext-{uuid4().hex[:8]}"
        model = payload.get("model") or "deepseek-flash"
        is_model_test = (
            not payload.get("tools")
            and len(msgs) == 1
            and msgs[0].get("role") == "user"
            and str(msgs[0].get("content", "")).strip() == "Reply with OK."
        )
        tool_results = [str(m.get("content", "")) for m in msgs if m.get("role") == "tool"]
        already_sent = any('source="SendToUser"' in tr for tr in tool_results)
        rec = {
            "id": req_id,
            "path": self.path,
            "model": model,
            "stream": bool(payload.get("stream", True)),
            "hasThinking": payload.get("thinking") == {"type": "enabled"},
            "reasoningEffort": payload.get("reasoning_effort"),
            "isModelTest": is_model_test,
            "authMatched": True,
            "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        with open(log_path, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(rec) + "\\n")
        if is_model_test and payload.get("stream") is False:
            body = json.dumps({
                "id": req_id, "object": "chat.completion", "created": int(time.time()), "model": model,
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "OK"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 2, "total_tokens": 12},
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if is_model_test:
            sse = build_sse_text(req_id, model, "OK")
        elif not already_sent:
            sse = build_sse_tool(req_id, model, "SendToUser", {"type": "text", "content": f"EXTERNAL_ROUTE_ATTESTED:{token}"})
        else:
            sse = build_sse_text(req_id, model, "External turn complete.")
        raw_sse = sse.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(raw_sse)))
        self.end_headers()
        self.wfile.write(raw_sse)

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
def watch_stdin():
    try:
        sys.stdin.read()
    except Exception:
        pass
    try:
        srv.shutdown()
    except Exception:
        pass
    os._exit(0)
threading.Thread(target=watch_stdin, daemon=True).start()
print(json.dumps({"port": srv.server_address[1]}), flush=True)
srv.serve_forever()
`;

  try {
    // 1. Pre-allocation fail-closed validation on default "external" mode
    const defaultSession = new ProkBotRuntimeSession(executor);
    let missingExternalErr = "";
    try {
      await defaultSession.start({
        project: `prokb-own-noext-${runTag}`,
        runsRoot,
        preVerifiedRuntime: verified,
      });
      throw Error("EXPECTED_MISSING_EXTERNAL_URL_FAILURE");
    } catch (err: any) {
      missingExternalErr = err instanceof Error ? err.message : String(err);
    }
    assert.match(missingExternalErr, /PROKBOT_EXTERNAL_BROKER_URL_REQUIRED/);

    // 2. Stale run_dir collision (must refuse WITHOUT mutating mode or canary file!)
    const staleProj = `prokb-own-dir-${runTag}`;
    const staleCanary = `STALE-DIR-CANARY-${runTag}`;
    execOnRuntimeHost(
      executor,
      "python3",
      [
        "-c",
        `import os, pathlib, sys
root = pathlib.Path(sys.argv[1]).expanduser().resolve()
d = root / sys.argv[2]
d.mkdir(parents=True, exist_ok=True)
os.chmod(d, 0o755)
(d / "keep-me.txt").write_text(sys.argv[3], encoding="utf-8")`,
        runsRoot,
        staleProj,
        staleCanary,
      ],
      { timeoutMs: 20_000 },
    );
    const staleSession = new ProkBotRuntimeSession(executor);
    let staleDirErr = "";
    try {
      await staleSession.start({
        project: staleProj,
        brokerMode: "offline_fixture",
        runsRoot,
        preVerifiedRuntime: verified,
      });
      throw Error("EXPECTED_STALE_DIR_COLLISION");
    } catch (err: any) {
      staleDirErr = err instanceof Error ? err.message : String(err);
    }
    assert.match(staleDirErr, /PROKBOT_RUN_DIR_ALREADY_EXISTS/);
    const staleVerify = JSON.parse(
      execOnRuntimeHost(
        executor,
        "python3",
        [
          "-c",
          `import json, os, pathlib, stat, sys
d = pathlib.Path(sys.argv[1]).expanduser().resolve() / sys.argv[2]
print(json.dumps({
  "exists": d.is_dir(),
  "modeOctal": oct(stat.S_IMODE(os.stat(d).st_mode)),
  "canary": (d / "keep-me.txt").read_text("utf-8"),
  "entries": sorted(p.name for p in d.iterdir()),
}))`,
          runsRoot,
          staleProj,
        ],
        { timeoutMs: 20_000 },
      ).stdout.trim(),
    );
    assert.equal(staleVerify.exists, true);
    assert.equal(staleVerify.modeOctal, "0o755");
    assert.equal(staleVerify.canary, staleCanary);
    assert.deepEqual(staleVerify.entries, ["keep-me.txt"]);

    // 3. Retained foreign volume collision (must refuse WITHOUT mutating or deleting volume!)
    const volProj = `prokb-own-vol-${runTag}`;
    const volName = `${volProj}_host-data`;
    const volCanary = `RETAINED-VOL-CANARY-${runTag}`;
    testFixtureVolumes.push(volName);
    execOnRuntimeHost(
      executor,
      "python3",
      [
        "-c",
        `import subprocess, sys
vname, canary, img = sys.argv[1], sys.argv[2], sys.argv[3]
subprocess.run(["docker", "volume", "create", vname], check=True)
subprocess.run(["docker", "run", "--rm", "--network", "none", "-v", f"{vname}:/v", "--entrypoint", "/exec-daemon/node", img, "-e", f"require('fs').writeFileSync('/v/retained-canary.txt', {canary!r})"], check=True)`,
        volName,
        volCanary,
        verified.images.hostImageId,
      ],
      { timeoutMs: 30_000 },
    );
    const volSession = new ProkBotRuntimeSession(executor);
    let volCollisionErr = "";
    try {
      await volSession.start({
        project: volProj,
        brokerMode: "offline_fixture",
        runsRoot,
        preVerifiedRuntime: verified,
      });
      throw Error("EXPECTED_RETAINED_VOLUME_COLLISION");
    } catch (err: any) {
      volCollisionErr = err instanceof Error ? err.message : String(err);
    }
    assert.match(volCollisionErr, /PROKBOT_EXISTING_DOCKER_RESOURCES_COLLISION/);
    assert.match(volCollisionErr, new RegExp(volName));
    // Read-only inventory sees the unmanaged foreign volume without touching it
    const foreignInv = inspectProkBotResources(executor, { project: volProj, runsRoot });
    assert.ok(foreignInv.volumes.some((v) => v.name === volName && v.managed === false));
    // Exact-owner public cleanup preserves this foreign volume (reports in skippedForeign, removed empty)
    const exactCleanupForeign = cleanupProkBotProject(executor, {
      project: volProj,
      ownerToken: "0".repeat(32),
      runsRoot,
    });
    assert.deepEqual(exactCleanupForeign.removed.volumes, []);
    assert.ok(exactCleanupForeign.skippedForeign.volumes.includes(volName));
    const readVolCanary = execOnRuntimeHost(
      executor,
      "docker",
      [
        "run",
        "--rm",
        "--network",
        "none",
        "-v",
        `${volName}:/v:ro`,
        "--entrypoint",
        "/exec-daemon/node",
        verified.images.hostImageId,
        "-e",
        "process.stdout.write(require('fs').readFileSync('/v/retained-canary.txt','utf8'))",
      ],
      { timeoutMs: 25_000 },
    ).stdout;
    assert.equal(readVolCanary, volCanary);

    // 4. Concurrent start collision, lock-honoring public cleanup & independent ownership
    const concProj = `prokb-own-conc-${runTag}`;
    const run1 = new ProkBotRuntimeSession(executor);
    const run2 = new ProkBotRuntimeSession(executor);
    let concErr = "";
    let activeCleanupBlockedErr = "";
    let run1Start: any;
    let run1Deliver: any;
    let run1Stop: any;
    try {
      run1Start = await run1.start({
        project: concProj,
        brokerMode: "offline_fixture",
        runsRoot,
        smokeToken: `CONC-OWNER-${runTag}`,
        preVerifiedRuntime: verified,
      });
      assert.equal(run1Start.ready, true);
      assert.equal(run1Start.routeMetadata.brokerMode, "offline_fixture");
      assert.ok(typeof run1Start.ownerToken === "string" && run1Start.ownerToken.length >= 16);

      // Read-only inventory confirms Run 1 is active & locked
      const activeInv = inspectProkBotResources(executor, { project: concProj, runsRoot });
      assert.equal(activeInv.projectLocks[concProj], true);
      assert.ok(activeInv.containers.some((c) => c.running && c.ownerToken === run1Start.ownerToken));

      // Public exact-owner cleanup MUST honor the active run lock and fail closed without touching Run 1!
      try {
        cleanupProkBotProject(executor, {
          project: concProj,
          ownerToken: run1Start.ownerToken,
          runsRoot,
        });
        throw Error("EXPECTED_LOCKED_CLEANUP_REFUSAL");
      } catch (err: any) {
        activeCleanupBlockedErr = err instanceof Error ? err.message : String(err);
      }
      assert.match(activeCleanupBlockedErr, /PROKBOT_PROJECT_LOCKED_ACTIVE/);

      // Launch colliding concurrent Run 2 against the SAME project & runsRoot
      try {
        await run2.start({
          project: concProj,
          brokerMode: "offline_fixture",
          runsRoot,
          preVerifiedRuntime: verified,
        });
        throw Error("EXPECTED_CONCURRENT_START_REJECTION");
      } catch (err: any) {
        concErr = err instanceof Error ? err.message : String(err);
      }
      assert.match(concErr, /PROKBOT_PROJECT_LOCKED_CONCURRENT_START/);

      // Verify Run 1 is completely unaffected and still delivers cleanly!
      run1Deliver = await run1.deliver({
        id: "conc-ev1",
        sequence: 1,
        text: `Confirm Run 1 owner is intact with CONC-OWNER-${runTag}.`,
        timeoutSec: 60,
      });
      assert.equal(run1Deliver.idle, true);
      assert.ok(run1Deliver.messages.length >= 1);
    } finally {
      run1Stop = await run1.stop({ removeVolumes: true, removeRunDir: true });
    }
    assert.deepEqual(run1Stop.cleanup?.remainingContainers ?? [], []);
    assert.deepEqual(run1Stop.cleanup?.remainingNetworks ?? [], []);
    assert.deepEqual(run1Stop.cleanup?.remainingVolumes ?? [], []);

    // 4b. Explicitly retained managed volumes (stop with removeVolumes=false) preserved by public cleanup!
    const retProj = `prokb-own-ret-${runTag}`;
    const retSession = new ProkBotRuntimeSession(executor);
    let retStart: any;
    let retStop: any;
    let retCleanupRes: any;
    try {
      retStart = await retSession.start({
        project: retProj,
        brokerMode: "offline_fixture",
        runsRoot,
        smokeToken: `RETAIN-OWNER-${runTag}`,
        preVerifiedRuntime: verified,
      });
      retStop = await retSession.stop({ removeVolumes: false, removeRunDir: false });
      for (const v of [
        `${retProj}_host-data`,
        `${retProj}_box-home`,
        `${retProj}_box-workspace`,
      ]) {
        testFixtureVolumes.push(v);
      }
      const retInv = inspectProkBotResources(executor, { project: retProj, runsRoot });
      assert.equal(retInv.containers.length, 0);
      assert.equal(retInv.volumes.length, 3);
      assert.equal(retInv.volumes.every((v) => v.retained === true && v.ownerToken === retStart.ownerToken), true);

      retCleanupRes = cleanupProkBotProject(executor, {
        project: retProj,
        ownerToken: retStart.ownerToken,
        runsRoot,
      });
      assert.deepEqual(retCleanupRes.removed.volumes, []);
      assert.equal(retCleanupRes.skippedRetained.volumes.length, 3);
      assert.equal(retCleanupRes.runDirRemoved, false);
      // Confirm volumes still exist in read-only inventory after cleanup call!
      const retInvAfter = inspectProkBotResources(executor, { project: retProj, runsRoot });
      assert.equal(retInvAfter.volumes.length, 3);
    } finally {
      if (!retStop) {
        await retSession.stop({ removeVolumes: true, removeRunDir: true }).catch(() => {});
      }
    }

    // 5. Failed-start rollback with ownership labels preserves earliest error AND preserves sibling foreign fixture
    const failProj = `prokb-own-fail-${runTag}`;
    const siblingForeignVol = `${failProj}-sibling-foreign`;
    testFixtureVolumes.push(siblingForeignVol);
    execOnRuntimeHost(executor, "docker", ["volume", "create", siblingForeignVol], { timeoutMs: 20_000 });
    const failSession = new ProkBotRuntimeSession(executor);
    let failRollbackErr = "";
    try {
      await failSession.start({
        project: failProj,
        brokerMode: "offline_fixture",
        runsRoot,
        simulateFailDuringStart: "ownership-rollback-earliest-error",
        preVerifiedRuntime: verified,
      });
      throw Error("EXPECTED_FAILED_START_ROLLBACK");
    } catch (err: any) {
      failRollbackErr = err instanceof Error ? err.message : String(err);
    }
    assert.match(failRollbackErr, /PROKBOT_START_FAILED_CLEANED/);
    assert.match(failRollbackErr, /ownership-rollback-earliest-error/);
    assert.match(failRollbackErr, /"remainingContainers": \[\]/);
    assert.match(failRollbackErr, /"remainingNetworks": \[\]/);
    assert.match(failRollbackErr, /"remainingVolumes": \[\]/);
    // Sibling unmanaged fixture volume MUST still exist!
    const siblingStillExists =
      execOnRuntimeHost(executor, "docker", ["volume", "inspect", siblingForeignVol], {
        timeoutMs: 15_000,
        allowNonZero: true,
      }).status === 0;
    assert.equal(siblingStillExists, true, "Failed-start rollback touched unrelated sibling volume!");

    // 6. Synthetic local external HTTP route attestation via target.ts (brokerMode="external")
    const extCap = `extcap-${randomUUID().replace(/-/g, "")}`;
    const extCapPrefix = createHash("sha256").update(extCap).digest("hex").slice(0, 12);
    const extToken = `EXT-ATTEST-${runTag.toUpperCase()}`;
    const extLogRemote = `/tmp/prokbot-ext-log-${runTag}.jsonl`;
    const extSrv = spawnOnRuntimeHost(executor, "python3", [
      "-u",
      "-c",
      externalServerPy,
      extCap,
      extLogRemote,
      extToken,
    ]);
    const extRl = readline.createInterface({ input: extSrv.stdout! });
    let externalAttestation: any;

    const workDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prokbot-ext-worker-"));
    const deniedDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prokbot-ext-denied-"));
    const controlValue = `EXT-CTRL-${runTag}`;
    const deniedFile = path.join(deniedDir, "canary.secret");
    fs.writeFileSync(path.join(workDir, "control"), controlValue, { mode: 0o600 });
    fs.writeFileSync(deniedFile, "FORBIDDEN", { mode: 0o000 });

    const workerScript = path.join(repository, "test_case/online/benchmark/prokbot/target.ts");
    const workerProc = spawn(
      process.execPath,
      ["--import", path.join(repository, "node_modules/tsx/dist/loader.mjs"), workerScript],
      { cwd: workDir, stdio: ["pipe", "pipe", "pipe"] },
    );
    const workerRl = readline.createInterface({ input: workerProc.stdout! });
    const workerLines = workerRl[Symbol.asyncIterator]();

    async function workerRpc(command: string, data: Record<string, unknown> = {}) {
      const id = randomUUID();
      workerProc.stdin!.write(JSON.stringify({ protocol: 1, id, command, data }) + "\n");
      const next = await workerLines.next();
      assert.equal(next.done, false, `worker exited early during ${command}`);
      return JSON.parse(next.value);
    }

    try {
      // Wait for independent external HTTP server port announcement
      const firstLine = await Promise.race([
        extRl[Symbol.asyncIterator]().next(),
        new Promise<never>((_, rej) => setTimeout(() => rej(Error("EXT_SERVER_START_TIMEOUT")), 15_000)),
      ]);
      assert.equal(firstLine.done, false, "Synthetic external HTTP server exited before printing port");
      const { port: extPort } = JSON.parse(firstLine.value);
      const extUrl = `http://127.0.0.1:${extPort}/v1`;

      // Verify target.ts refuses missing canaries & missing external route before allocating
      const capsResp = await workerRpc("capabilities");
      assert.equal(capsResp.result.protocol, 1);
      assert.equal(capsResp.result.defaultBrokerMode, "external");

      const noCanaryResp = await workerRpc("start", { brokerMode: "external", gateway: extUrl, capability: extCap });
      assert.match(noCanaryResp.error ?? "", /TARGET_ISOLATION_PREFLIGHT_ARGS_REQUIRED/);

      const noRouteResp = await workerRpc("start", { control: controlValue, denied: [deniedFile] });
      assert.match(noRouteResp.error ?? "", /PROKBOT_EXTERNAL_BROKER_URL_REQUIRED/);

      // Start target.ts on default brokerMode ("external") pointing at the independent local HTTP broker
      const startResp = await workerRpc("start", {
        project: `prokb-own-ext-${runTag}`,
        control: controlValue,
        denied: [deniedFile],
        gateway: extUrl,
        capability: extCap,
        runsRoot,
        transport: executor.mode,
        guestWrapperPath: executor.guestWrapperPath,
        limaInstance: executor.limaInstance,
        limaHome: executor.limaHome,
        limactlPath: executor.limactlPath,
        cacheDir: executor.cacheDir,
      });
      assert.equal(startResp.error, undefined, `target.ts external start failed: ${startResp.error}`);
      assert.equal(startResp.result.ready, true);
      assert.equal(startResp.result.routeMetadata.brokerMode, "external");
      assert.equal(startResp.result.routeMetadata.externalForwardedViaInternalGateway, true);
      assert.equal(startResp.result.routeMetadata.externalReceiptVisibility, "controller-broker-owned");
      assert.equal(startResp.result.routeMetadata.capabilitySha256Prefix, extCapPrefix);
      assert.equal(startResp.result.isolation.hostInternetBlocked, true);
      assert.equal(startResp.result.isolation.boxInternetBlocked, true);
      assert.equal(startResp.result.isolation.boxBrokerBlocked, true);

      const delivResp = await workerRpc("deliver", {
        id: "ext-ev1",
        sequence: 1,
        text: "Verify external HTTP route delivery.",
        timeoutSec: 60,
      });
      assert.equal(delivResp.error, undefined, `deliver failed: ${delivResp.error}`);
      assert.equal(delivResp.result.idle, true);
      assert.ok(
        delivResp.result.messages.some((m: any) => String(m.text).includes(`EXTERNAL_ROUTE_ATTESTED:${extToken}`)),
        `Expected external reply marker, got ${JSON.stringify(delivResp.result.messages)}`,
      );

      const expResp = await workerRpc("export");
      assert.equal(expResp.error, undefined);
      // Local mock broker MUST NOT exist in external mode!
      assert.equal(expResp.result.sessionExport.broker, null);
      assert.equal(expResp.result.sessionExport.routeMetadata.brokerMode, "external");

      const stopResp = await workerRpc("stop", { removeVolumes: true, removeRunDir: true });
      assert.equal(stopResp.error, undefined);
      assert.equal(stopResp.result.stopped, true);
      assert.deepEqual(stopResp.result.cleanup.remainingContainers, []);
      assert.deepEqual(stopResp.result.cleanup.remainingNetworks, []);
      assert.deepEqual(stopResp.result.cleanup.remainingVolumes, []);

      // Verify raw capability never leaked in any protocol receipt!
      const allReceiptsJson = JSON.stringify({ startResp, delivResp, expResp, stopResp });
      assert.equal(allReceiptsJson.includes(extCap), false, "Raw external capability leaked in receipts!");

      // Read independent external HTTP broker log from VM
      const extHits = execOnRuntimeHost(executor, "cat", [extLogRemote], { timeoutMs: 15_000 })
        .stdout.trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      assert.ok(extHits.length >= 2, `Expected >=2 hits at independent external broker, got ${extHits.length}`);
      assert.ok(extHits.some((h) => h.isModelTest === true && h.authMatched === true));
      assert.ok(extHits.some((h) => h.isModelTest === false && h.authMatched === true));

      externalAttestation = {
        passed: true,
        project: startResp.result.project,
        ownerToken: startResp.result.ownerToken,
        routeMetadata: startResp.result.routeMetadata,
        isolation: {
          hostInternetBlocked: startResp.result.isolation.hostInternetBlocked,
          boxInternetBlocked: startResp.result.isolation.boxInternetBlocked,
          boxBrokerBlocked: startResp.result.isolation.boxBrokerBlocked,
        },
        localMockBrokerInstantiated: expResp.result.sessionExport.broker !== null,
        independentExternalBrokerHits: extHits,
        deliveredMessages: delivResp.result.messages,
        rawCapabilityLeakedInReceipts: false,
        cleanup: stopResp.result.cleanup,
        rejectedMissingCanariesError: noCanaryResp.error,
        rejectedMissingExternalRouteError: noRouteResp.error,
      };
    } finally {
      workerRl.close();
      extRl.close();
      try {
        workerProc.stdin!.end();
      } catch {
        /* ignore */
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            workerProc.kill("SIGKILL");
          } catch {
            /* ignore */
          }
          resolve();
        }, 4_000);
        workerProc.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      try {
        extSrv.stdin?.end();
      } catch {
        /* ignore */
      }
      try {
        extSrv.kill("SIGTERM");
      } catch {
        /* ignore */
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            extSrv.kill("SIGKILL");
          } catch {
            /* ignore */
          }
          resolve();
        }, 3_000);
        extSrv.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      execOnRuntimeHost(executor, "rm", ["-f", extLogRemote], { timeoutMs: 10_000, allowNonZero: true });
      try {
        fs.chmodSync(deniedFile, 0o600);
      } catch {
        /* ignore */
      }
      fs.rmSync(workDir, { recursive: true, force: true });
      fs.rmSync(deniedDir, { recursive: true, force: true });
    }

    return {
      schema: "benchmark-prokbot-rework-ownership-acceptance-v1",
      passed: true,
      startedAt,
      completedAt: new Date().toISOString(),
      preAllocationExternalValidation: {
        passed: true,
        error: missingExternalErr,
      },
      staleRunDirCollision: {
        passed: true,
        project: staleProj,
        error: staleDirErr,
        postCollisionState: staleVerify,
      },
      retainedVolumeCollision: {
        passed: true,
        project: volProj,
        fixtureVolume: volName,
        error: volCollisionErr,
        exactCleanupPreservedForeign: exactCleanupForeign.removed.volumes.length === 0,
        canaryVerifiedUnchanged: readVolCanary === volCanary,
      },
      concurrentStartCollision: {
        passed: true,
        project: concProj,
        run1OwnerToken: run1Start.ownerToken,
        activeCleanupRefusedError: activeCleanupBlockedErr,
        run2RejectedError: concErr,
        run1DeliveredAfterCollision: run1Deliver.idle && run1Deliver.messages.length >= 1,
        run1Cleanup: run1Stop.cleanup,
      },
      retainedManagedRunPreservation: {
        passed: true,
        project: retProj,
        ownerToken: retStart.ownerToken,
        retainedVolumes: retCleanupRes.skippedRetained.volumes,
        removedVolumes: retCleanupRes.removed.volumes,
        runDirRemoved: retCleanupRes.runDirRemoved,
      },
      failedStartOwnershipRollback: {
        passed: true,
        project: failProj,
        preservedFirstError: failRollbackErr,
        siblingForeignVolumePreserved: siblingStillExists,
      },
      syntheticLocalExternalRouteAttestation: externalAttestation,
      limitations: [
        "External route attestation uses a synthetic local HTTP server inside the isolated VM (zero paid/live inference and zero internet egress).",
        "In brokerMode='external', ProkBotRuntimeSession and target.ts do not inspect or own external wire/cost receipts (routeMetadata.externalReceiptVisibility='controller-broker-owned'); Package C/D's external broker owns wire-policy enforcement, epoch seals, and cost accounting.",
      ],
    };
  } finally {
    // Clean up ONLY the disposable test fixtures created by this test (never unrelated guest resources!)
    for (const v of testFixtureVolumes) {
      execOnRuntimeHost(executor, "docker", ["volume", "rm", "-f", v], {
        timeoutMs: 15_000,
        allowNonZero: true,
      });
    }
    execOnRuntimeHost(
      executor,
      "python3",
      [
        "-c",
        "import pathlib, shutil, sys; p = pathlib.Path(sys.argv[1]).expanduser().resolve(); shutil.rmtree(p, ignore_errors=True)",
        runsRoot,
      ],
      { timeoutMs: 15_000, allowNonZero: true },
    );
  }
}
