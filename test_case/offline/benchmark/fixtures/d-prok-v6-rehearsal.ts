// Loopback-only responses for the ordinary operator CLI and the stock isolated Host (v6 observer).
// This fixture consumes only the current native request. It has no answer key.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { repository } from "../../../online/benchmark/io.ts";
import { goWorkRoute } from "../../../online/benchmark/operator/comparison.ts";
import { nativeRequestRole } from "../../../online/benchmark/operator/deepseek.ts";
import { load, openSeal } from "../../../online/benchmark/operator/files.ts";
import { operator, syntheticClassifier } from "./d-rehearsal.ts";

const prokV6System = "prokbot-go-native-batch-56000-receipt";
const observerSchema = "prok-native-memory-observer-v1";
const isSha256 = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

type Action = [name: string, args: Record<string, unknown>];
function completion(content: string, actions: Action[] = []) {
  const id = randomUUID(), model = goWorkRoute.model;
  const frame = (delta: object, finish: string | null = null, extra = {}) =>
    "data: " + JSON.stringify({ id, model, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }], ...extra }) + "\n\n";
  const usage = { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230, cost: 0, completion_tokens_details: { reasoning_tokens: 0 },
    opencode: { billing_source: "go", list_cost: 0, tokens: { reasoning: 0 } } };
  const tool_calls = actions.map(([name, args], index) => ({ index, id: randomUUID(), type: "function", function: { name, arguments: JSON.stringify(args) } }));
  return frame({ role: "assistant", ...(actions.length ? { tool_calls } : { content }) }) +
    frame({}, actions.length ? "tool_calls" : "stop", { usage }) + "data: [DONE]\n\n";
}

function assertObserver(obs: any, label: string, full: boolean) {
  assert.ok(obs && typeof obs === "object", `${label}: missing memoryObserver`);
  assert.equal(obs.schema, observerSchema, `${label}: unexpected observer schema`);
  assert.ok(typeof obs.bootId === "string" && obs.bootId.length > 0, `${label}: missing bootId`);
  assert.ok(Number.isSafeInteger(obs.pid) && obs.pid > 0, `${label}: invalid pid`);
  assert.ok(typeof obs.processStartedAt === "string" && Number.isFinite(Date.parse(obs.processStartedAt)), `${label}: invalid processStartedAt`);
  assert.equal(obs.readiness?.attached, true, `${label}: observer not attached`);
  assert.ok(typeof obs.readiness?.attachedAt === "string" && Number.isFinite(Date.parse(obs.readiness.attachedAt)), `${label}: invalid attachedAt`);
  assert.equal(obs.readiness?.currentService, "observed", `${label}: synthesis service not observed`);
  assert.ok(Number.isSafeInteger(obs.readiness?.serviceGeneration) && obs.readiness.serviceGeneration >= 1, `${label}: invalid serviceGeneration`);
  assert.ok(isSha256(obs.digests?.wrapper?.sha256), `${label}: missing wrapper digest`);
  assert.ok(isSha256(obs.digests?.observer?.sha256), `${label}: missing observer digest`);
  assert.ok(isSha256(obs.digests?.library?.sha256), `${label}: missing library digest`);
  assert.equal(obs.digests?.loadedWrapperSha256, obs.digests.wrapper.sha256, `${label}: loaded wrapper digest mismatch`);
  assert.equal(obs.digests?.loadedObserverSha256, obs.digests.observer.sha256, `${label}: loaded observer digest mismatch`);
  if (full) {
    assert.equal(obs.pidAlive, true, `${label}: host pid not alive`);
    assert.equal(obs.writeErrors, 0, `${label}: observer reported writeErrors`);
    assert.equal(obs.readError, undefined, `${label}: observer reported readError`);
    assert.ok(Array.isArray(obs.records), `${label}: missing records array`);
  }
}

const digestTriple = (obs: any) => [obs.digests.wrapper.sha256, obs.digests.observer.sha256, obs.digests.library.sha256];
const synthesizedMarkers = (snapshot: any) => Object.keys(snapshot?.own ?? {}).filter((rel) => rel.startsWith(".dreaming/synthesized/")).sort();
const factState = (snapshot: any) => ({
  files: Object.entries(snapshot?.own ?? {})
    .filter(([rel]) => rel === "profile.md" || /^log\/\d{4}-(?:0[1-9]|1[0-2])\.md$/.test(rel) || /^\.dreaming\/(?:explicit|synthesized|tombstones)\//.test(rel))
    .map(([rel, file]: [string, any]) => [rel, file.sha256])
    .sort(),
  api: snapshot?.api ?? [],
});

function loadObservations(bundle: string) {
  const nativeDir = path.join(bundle, "native");
  return fs.readdirSync(nativeDir)
    .filter((name) => /^v5-observation-\d+\.json$/.test(name))
    .map((name) => openSeal(path.join(nativeDir, name)))
    .sort((a: any, b: any) => a.ordinal - b.ordinal);
}

function assertBoundEmptyReceipt(obs: any, bot: string, evidenceId: string, label: string) {
  const matches = obs.records.filter((r: any) =>
    r.kind === "report" &&
    r.binding === "invocation" &&
    r.bootId === obs.bootId &&
    r.bot === bot &&
    r.outcome === "no-work" &&
    r.finishObserved === true &&
    r.finishCount === 1 &&
    r.forwarded === true &&
    r.evidenceCount === 1 &&
    r.changeCount === 0 &&
    Array.isArray(r.evidenceIds) &&
    r.evidenceIds.length === 1 &&
    r.evidenceIds[0] === evidenceId);
  assert.ok(matches.length >= 1, `${label}: missing bound empty-proposal native receipt for ${evidenceId}`);
}

function assertBoundInvalidOutputReceipt(obs: any, bot: string, evidenceId: string, inputMemoryCount: number, label: string) {
  const matches = obs.records.filter((r: any) =>
    r.kind === "report" &&
    r.binding === "invocation" &&
    r.bootId === obs.bootId &&
    r.bot === bot &&
    r.outcome === "invalid-output" &&
    r.finishObserved === true &&
    r.finishCount === 1 &&
    r.forwarded === true &&
    r.evidenceCount === 1 &&
    r.inputMemoryCount === inputMemoryCount &&
    r.changeCount === 1 &&
    Array.isArray(r.evidenceIds) &&
    r.evidenceIds.length === 1 &&
    r.evidenceIds[0] === evidenceId);
  assert.ok(matches.length >= 1, `${label}: missing bound invalid-output native receipt for ${evidenceId}`);
}

function assertBoundTemporalNoWorkReceipt(obs: any, bot: string, expectedCount: number, label: string) {
  const matches = obs.records.filter((r: any) =>
    r.kind === "report" &&
    r.binding === "invocation" &&
    r.bootId === obs.bootId &&
    r.bot === bot &&
    r.outcome === "no-work" &&
    r.finishObserved === true &&
    r.finishCount === 1 &&
    r.forwarded === true &&
    r.evidenceCount === 0 &&
    r.changeCount === 0 &&
    Array.isArray(r.evidenceIds) &&
    r.evidenceIds.length === 0);
  assert.ok(matches.length >= expectedCount,
    `${label}: expected at least ${expectedCount} bound temporal no-work receipt(s) on new Host, found ${matches.length}`);
}

function archivedTemporalRequestCount(bundle: string) {
  return fs.readdirSync(path.join(bundle, "transport"))
    .filter((name) => name.endsWith(".request.json"))
    .map((name) => load(path.join(bundle, "transport", name)))
    .filter((req: any) => {
      if (req.kind !== "workload" || req.role !== "memory_extraction") return false;
      const lastMsg = req.body?.messages?.at(-1);
      if (typeof lastMsg?.content !== "string") return false;
      try {
        const parsed = JSON.parse(lastMsg.content);
        return Array.isArray(parsed.newEvidence) && parsed.newEvidence.length === 0;
      } catch {
        return false;
      }
    }).length;
}

const [mode, ...extra] = process.argv.slice(2);
assert.ok((mode === "smoke" || mode === "formal" || mode === "failure") && !extra.length, "Use smoke, formal, or failure");
const phase = mode === "formal" ? "formal" : "smoke";
const emptyEvents = mode === "smoke" ? new Set([1, 2]) : mode === "formal" ? new Set([2, 5]) : new Set<number>();

let emptyReturned = 0;
let temporalEmptyReturned = 0;
let failureProposed = 0;
let failureVerified = 0;
let unexpectedVerified = 0;
let formalVerified = 0;
let failureEvidenceId: string | undefined;
let failureTargetMemoryId: string | undefined;
let failureInputMemoryCount: number | undefined;
const rounds = new Map<string, number>();
let code: string | undefined;
let firstError: unknown;

const server = http.createServer(async (req, res) => {
  try {
    assert.equal(req.url, "/chat/completions");
    assert.equal(req.headers.authorization, undefined);
    const chunks: Buffer[] = [];
    for await (const b of req) chunks.push(b);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(body.model, goWorkRoute.model);
    const msgs = body.messages;
    const role = nativeRequestRole("prokbot", body);
    if (role === "auto_review") {
      assert.equal(phase, "smoke");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(syntheticClassifier(body.model, body.tools[0].function.name)));
      return;
    }
    let result: string;
    if (role === "compaction_summary") {
      result = completion("The isolated Bot retained the synthetic public conversation.");
    } else if (role === "memory_extraction") {
      if (msgs.some((m: any) => String(m.content).includes("<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>"))) {
        if (mode === "failure") failureVerified++;
        else if (mode === "formal" && !emptyEvents.has(rounds.size)) formalVerified++;
        else unexpectedVerified++;
        result = completion(JSON.stringify({ approved: true }));
      } else {
        const payload = JSON.parse(msgs.at(-1).content);
        assert.ok(Array.isArray(payload.newEvidence), "Missing native extraction newEvidence array");
        if (payload.newEvidence.length === 0) {
          // Actual native post-restart temporal review ({today, currentMemories, newEvidence: []}).
          // Track separately; never count toward required current-event empty extractions or fabricate source IDs.
          assert.ok(typeof payload.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.today), "Missing temporal review today date");
          assert.ok(Array.isArray(payload.currentMemories), "Missing temporal review currentMemories");
          temporalEmptyReturned++;
          result = completion(JSON.stringify({ changes: [] }));
        } else {
          const event = payload.newEvidence.at(-1);
          assert.ok(typeof event?.id === "string" && typeof event?.user === "string", "No current native extraction evidence");
          if (mode === "failure") {
            // Propose removing the actual current explicit memory fact while citing current evidence.
            // After verification approves, applySynthesis rejects origin="explicit" and reports
            // invalid-output after finish() within the frozen two-call allocation (no retry).
            const memories = Array.isArray(payload.currentMemories) ? payload.currentMemories : [];
            const explicit = memories.find((m: any) =>
              typeof m?.id === "string" && (m.origin === "explicit" || (code && typeof m.content === "string" && m.content.includes(code))));
            assert.ok(explicit, "Missing current explicit smoke memory fact in extraction input");
            failureProposed++;
            failureEvidenceId = event.id;
            failureTargetMemoryId = explicit.id;
            failureInputMemoryCount = memories.length;
            result = completion(JSON.stringify({ changes: [{ action: "remove", id: explicit.id, sourceEvidenceIds: [event.id] }] }));
          } else if (emptyEvents.has(rounds.size)) {
            emptyReturned++;
            result = completion(JSON.stringify({ changes: [] }));
          } else {
            result = completion(JSON.stringify({ changes: [{ action: "create", content: event.user, kind: "profile", sourceEvidenceIds: [event.id] }] }));
          }
        }
      }
    } else {
      assert.equal(role, "main_chat");
      const current = msgs.findLast((m: any) => m.role === "user" && typeof m.content === "string" && /<user_query>\n\[t\d+u\]\n/.test(m.content));
      const address = /<user_query>\n\[(t\d+u)\]\n/.exec(current?.content)?.[1];
      assert.ok(address, "Missing native current user address");
      const turn = rounds.get(address) ?? 0;
      rounds.set(address, turn + 1);
      const sequence = [...rounds.keys()].indexOf(address) + 1;
      const actions: Action[] = [];
      const send = (text: string): Action => ["SendToUser", { type: "text", content: text }];
      if (phase === "smoke" && sequence === 1 && turn === 0) {
        code = /D-SMOKE-[A-F0-9]+/.exec(current.content)?.[0];
        assert.ok(code, "Missing smoke canary token");
        actions.push(
          ["update_state", { target: "memory", action: "write", tier: "profile", fact: "Benchmark project code " + code }],
          ["Shell", { command: "uname -m", description: "Inspect local architecture" }],
          send("Recorded the fixture code."),
        );
      } else if (phase === "smoke" && sequence === 2 && turn === 0) {
        const agent = /Your memory lives in a folder at \/data\/runtime\/host-data\/agents\/([a-f\d-]{36})\/memory/.exec(JSON.stringify(msgs))?.[1];
        assert.ok(agent, "Missing native agent memory folder path");
        actions.push(["Read", { path: "/data/runtime/host-data/agents/" + agent + "/memory/profile.md" }]);
      } else if (phase === "smoke" && sequence === 2 && turn === 1) {
        const found = msgs.findLast((m: any) => m.role === "tool" && String(m.content).startsWith('<cursor_untrusted_data_1337 source="Read">'));
        assert.ok(code && found?.content.includes(code), "Native Read did not return the stored code");
        actions.push(send("The stored project code is " + code));
      } else if (phase === "formal" && turn === 0) {
        if ([1, 3, 4].includes(sequence)) actions.push(["ReactToMessage", { message_address: address, emoji: "👍" }]);
        actions.push(send("Synthetic local fixture reply."));
      }
      result = completion("Fixture turn complete.", actions);
    }
    res.writeHead(200, { "content-type": "text/event-stream" }).end(result);
  } catch (error) {
    firstError ??= error;
    res.writeHead(500).end("Loopback fixture rejected the native request.");
  }
});

server.listen(0, "127.0.0.1");
await once(server, "listening");
const dir = fs.mkdtempSync(path.join(repository, ".local/prok-v6-" + mode + "-"));
console.log("Private rehearsal receipts:", dir);
const env: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  BENCHMARK_PROKBOT_CONFIG: process.env.BENCHMARK_PROKBOT_CONFIG,
  BENCHMARK_PI_RUNTIME_ROOT: process.env.BENCHMARK_PI_RUNTIME_ROOT,
  LANG: "C",
};
const both: NodeJS.ProcessEnv = { ...env, BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" };
const run = async (name: string, args: string[], runtime: NodeJS.ProcessEnv = env) => {
  const result = await operator(path.join(dir, name), args, runtime);
  assert.ifError(firstError);
  assert.equal(result.code, 0, result.stderr);
  return result;
};

try {
  const endpoint = "http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port + "/chat/completions";
  const cfg = path.join(dir, "config.json"), bundle = path.join(dir, "bundle"), replay = path.join(dir, "replay");
  await run("generate", ["comparison-config", "--system", prokV6System, "--phase", phase, "--cohort", "offline-prok-v6-" + mode,
    "--work-profile", goWorkRoute.profile, "--rehearsal", endpoint, "--output", cfg], both);
  await run("freeze", ["freeze", "--config", cfg], both);

  const result = mode === "failure"
    ? await operator(path.join(dir, "evaluate"), ["evaluate", "--config", cfg], env)
    : await run("evaluate", ["evaluate", "--config", cfg]);

  assert.ifError(firstError);
  assert.equal(unexpectedVerified, 0, "Unexpected verification request on empty extraction");
  assert.ok(result.id && result.root, "Missing run ID or root directory");

  await run("export", ["export-run", "--run", result.id, "--output", bundle], both);
  await run("report", ["report", "--bundle", bundle, "--grade", "original", "--output", replay], both);
  for (const name of ["report.json", "report.md"]) {
    assert.ok(fs.readFileSync(path.join(replay, name)).equals(fs.readFileSync(path.join(result.root, "reports", name))),
      `Byte mismatch in original ${name}`);
  }

  const report = JSON.parse(fs.readFileSync(path.join(replay, "report.json"), "utf8"));
  const workloadRows = report.requests.filter((r: any) => r.kind === "workload");
  assert.ok(workloadRows.length > 0, "Expected recorded rehearsal workload requests");
  for (const row of workloadRows) {
    assert.deepEqual(row.workRoute, goWorkRoute, "Workload request route drifted from frozen goWorkRoute");
    assert.equal(row.mode, "REHEARSAL", "Expected rehearsal-only workload request (no external provider calls)");
    assert.equal(row.cash, null, "Rehearsal request must have null cash debit");
  }

  const startReceipt = openSeal(path.join(bundle, "native", "start-1.json"));
  const startObserver = startReceipt.isolation?.evidence?.guest?.memoryObserver;
  assertObserver(startObserver, "start-1", false);

  const observations = loadObservations(bundle);
  assert.ok(observations.length > 0, "Missing archived v5-observation snapshots");
  const firstBegin = observations.find((row: any) => row.kind === "begin" && row.sequence === 1);
  assert.ok(firstBegin, "Missing pre-input begin observation for event 1");
  const beginObserver = firstBegin.snapshot?.memoryObserver;
  assertObserver(beginObserver, "begin-1", true);
  assert.equal(beginObserver.bootId, startObserver.bootId, "Pre-input bootId differs from start-1");
  assert.deepEqual(digestTriple(beginObserver), digestTriple(startObserver), "Pre-input observer digests differ from start-1");

  if (mode === "failure") {
    assert.notEqual(result.code, 0, "Failure mode must exit non-zero");
    assert.match(result.stderr, /NATIVE_FAILED/, "Failure mode must report NATIVE_FAILED");
    assert.equal(rounds.size, 1, "Failure mode must stop before delivering a second input");
    assert.equal(failureProposed, 1, "Failure mode must issue exactly one extraction proposal without retry");
    assert.equal(failureVerified, 1, "Failure mode must issue exactly one approved verification call");
    assert.equal(workloadRows.filter((r: any) => r.role === "memory_extraction").length, 2,
      "Failure mode must stay within the frozen two-call memory_extraction allocation");
    assert.equal(report.status, "INCOMPLETE", "Failure mode report status must be INCOMPLETE");

    const execution = openSeal(path.join(bundle, "execution.json"));
    assert.equal(execution.partial, true, "Failure execution must be sealed as partial");
    assert.equal(execution.events.length, 0, "Failed event 1 must not appear in acknowledged execution events");
    assert.equal(fs.existsSync(path.join(bundle, "events", "0.ack.json")), false, "Failed event 1 must not have an ack.json");
    assert.equal(fs.existsSync(path.join(bundle, "epochs", "1.json")), false, "Failed event 1 epoch must not be closed");
    assert.equal(fs.existsSync(path.join(bundle, "native", "drain-1.json")), false, "Failed event 1 must not have a drain-1 receipt");
    assert.equal(fs.existsSync(path.join(bundle, "native", "boundary.json")), false, "Failure mode must not reach boundary");

    const failuresDir = path.join(bundle, "failures");
    assert.ok(fs.existsSync(failuresDir), "Missing sealed failures directory");
    const failureRecords = fs.readdirSync(failuresDir).filter((f) => f.endsWith(".json")).sort().map((f) => load(path.join(failuresDir, f)));
    assert.ok(failureRecords.some((f: any) => typeof f.error === "string" && /NATIVE_FAILED/.test(f.error)),
      "Archived failure record does not report NATIVE_FAILED");

    assert.ok(failureEvidenceId && failureTargetMemoryId && failureInputMemoryCount !== undefined && code,
      "Missing observed failure extraction context");
    const deliveredObs = observations.find((row: any) => row.kind === "delivered" && row.sequence === 1);
    assert.ok(deliveredObs, "Missing delivered observation for event 1");
    const lastObs = observations.at(-1)!;
    assertObserver(lastObs.snapshot?.memoryObserver, "failure-last", true);
    assert.equal(lastObs.snapshot.memoryObserver.bootId, startObserver.bootId, "Failure observation bootId drifted");
    assertBoundInvalidOutputReceipt(
      lastObs.snapshot.memoryObserver,
      firstBegin.agent,
      failureEvidenceId,
      failureInputMemoryCount,
      "failure-last",
    );
    assert.deepEqual(factState(lastObs.snapshot), factState(deliveredObs.snapshot),
      "Failed applySynthesis must leave all memory facts unchanged");
    assert.ok(lastObs.snapshot.api?.some((f: any) => f.id === failureTargetMemoryId && typeof f.content === "string" && f.content.includes(code!)),
      "Explicit smoke memory fact must remain in native API after rejected removal");
    assert.ok(Boolean(lastObs.snapshot.own?.[".dreaming/explicit/" + failureTargetMemoryId + ".memory"]),
      "Explicit origin marker must remain intact after rejected removal");
    assert.ok(Buffer.from(lastObs.snapshot.own?.["profile.md"]?.base64 ?? "", "base64").toString("utf8").includes(code!),
      "Explicit smoke memory fact must remain in profile.md after rejected removal");
  } else {
    assert.equal(report.status, mode === "smoke" ? "SMOKE_ONLY" : "COMPLETE");
    assert.equal(rounds.size, mode === "smoke" ? 2 : 6);
    assert.equal(emptyReturned, emptyEvents.size, "Unexpected number of empty extraction responses");

    const boundary = openSeal(path.join(bundle, "native", "boundary.json"));
    const boundarySeq = mode === "smoke" ? 1 : 4;
    assert.equal(boundary.sequence, boundarySeq);
    const restartObserver = boundary.evidence?.restart?.memoryObserver;
    assertObserver(restartObserver, "boundary-restart", false);
    assert.notEqual(restartObserver.bootId, startObserver.bootId, "Restart must produce a new observer bootId");
    assert.deepEqual(digestTriple(restartObserver), digestTriple(startObserver), "Observer digests changed across restart");

    const restartRow = observations.find((row: any) => row.kind === "restart" && row.sequence === boundarySeq);
    assert.ok(restartRow, "Missing archived restart observation snapshot");
    assertObserver(restartRow.snapshot?.memoryObserver, "restart-observation", true);
    assert.equal(restartRow.snapshot.memoryObserver.bootId, restartObserver.bootId, "Restart observation bootId differs from boundary");
    assert.deepEqual(digestTriple(restartRow.snapshot.memoryObserver), digestTriple(startObserver), "Restart observation digests differ from start-1");

    const postRestartBegin = observations.find((row: any) => row.kind === "begin" && row.sequence === boundarySeq + 1);
    assert.ok(postRestartBegin, "Missing post-restart begin observation");
    assertObserver(postRestartBegin.snapshot?.memoryObserver, "post-restart-begin", true);
    assert.equal(postRestartBegin.snapshot.memoryObserver.bootId, restartObserver.bootId, "Post-restart begin bootId differs from restart");

    if (temporalEmptyReturned > 0) {
      assert.equal(archivedTemporalRequestCount(bundle), temporalEmptyReturned,
        "Archived temporal review requests must match observed temporalEmptyReturned");
      const lastPostRestartObs = observations.at(-1)!;
      assertObserver(lastPostRestartObs.snapshot?.memoryObserver, "post-restart-temporal", true);
      assert.equal(lastPostRestartObs.snapshot.memoryObserver.bootId, restartObserver.bootId,
        "Temporal review observation must belong to the restarted Host boot");
      assertBoundTemporalNoWorkReceipt(
        lastPostRestartObs.snapshot.memoryObserver,
        firstBegin.agent,
        temporalEmptyReturned,
        "post-restart-temporal",
      );
    }

    for (let seq = 1; seq <= (mode === "smoke" ? 2 : 6); seq++) {
      const drain = openSeal(path.join(bundle, "native", `drain-${seq}.json`));
      const mem = drain.evidence?.nativeMemory;
      assert.ok(mem, `Missing nativeMemory on drain-${seq}`);
      const expectedBoot = seq <= boundarySeq ? startObserver.bootId : restartObserver.bootId;
      const drainRow = openSeal(path.join(bundle, mem.receipt));
      assertObserver(drainRow.snapshot?.memoryObserver, `drain-${seq}`, true);
      assert.equal(drainRow.snapshot.memoryObserver.bootId, expectedBoot, `drain-${seq} bootId mismatch`);

      if (emptyEvents.has(seq)) {
        assert.equal(mem.maintenance, "EMPTY_PROPOSAL_COMPLETED", `Event ${seq} must complete as EMPTY_PROPOSAL_COMPLETED`);
        assert.deepEqual(mem.effects, [], `Event ${seq} must have zero automatic memory effects`);
        assert.ok(Array.isArray(mem.sourceEvidenceIds) && mem.sourceEvidenceIds.length === 1, `Event ${seq} missing single sourceEvidenceId`);
        assertBoundEmptyReceipt(drainRow.snapshot.memoryObserver, mem.bot, mem.sourceEvidenceIds[0], `drain-${seq}`);

        const seqBegin = observations.find((row: any) => row.kind === "begin" && row.sequence === seq);
        assert.ok(seqBegin, `Missing begin observation for empty event ${seq}`);
        assert.deepEqual(synthesizedMarkers(drainRow.snapshot), synthesizedMarkers(seqBegin.snapshot),
          `Empty event ${seq} must not create automatic synthesized memory markers`);

        if (mode === "smoke" && seq === 1) {
          assert.equal(mem.persistence, "EXPLICIT_TOOL_WRITE", "Smoke event 1 must separately witness EXPLICIT_TOOL_WRITE");
        } else {
          assert.equal(mem.persistence, null, `Empty event ${seq} without explicit write must have null persistence`);
        }
      } else {
        assert.ok(["AUTONOMOUS_INSERTED", "VERIFIED_DEDUP"].includes(mem.maintenance),
          `Non-empty formal event ${seq} has unexpected maintenance outcome: ${mem.maintenance}`);
      }
    }

    if (mode === "smoke") {
      const mechanism = openSeal(path.join(bundle, "native", "mechanism.json"));
      assert.equal(mechanism.nativeMemory?.maintenance, "EMPTY_PROPOSAL_COMPLETED");
      assert.equal(mechanism.nativeMemory?.persistence, "EXPLICIT_TOOL_WRITE");
      assert.equal(mechanism.autoReview?.verdict, "ALLOW");
      assert.equal(mechanism.executorRoundTrip?.executorArchitecture, "x86_64");
      assert.equal(mechanism.recall?.sequence, 2);
    }

    if (mode === "formal") {
      assert.ok(formalVerified >= 1, "Expected verified non-empty extractions in formal mode");
      const diagnostic = JSON.parse((await run("regrade", ["regrade", "--bundle", bundle], { ...env, BENCHMARK_DISABLE_TARGET: "1" })).stdout);
      const dest = path.join(dir, "diagnostic");
      await run("diagnostic", ["report", "--bundle", bundle, "--grade", diagnostic.grade, "--output", dest], both);
      for (const name of ["report.json", "report.md"]) {
        assert.ok(fs.readFileSync(path.join(dest, name)).equals(fs.readFileSync(path.join(bundle, "reports", diagnostic.grade, name))),
          `Byte mismatch in diagnostic ${name}`);
      }
    }
  }

  console.log(JSON.stringify({
    mode,
    status: report.status,
    run: result.id,
    inputsSeen: rounds.size,
    coverage: report.coverage,
    emptyReturned,
    temporalEmptyReturned,
    ...(mode === "failure" ? { failureProposed, failureVerified } : {}),
    ...(mode === "formal" ? { formalVerified } : {}),
  }));
} finally {
  server.closeAllConnections();
  server.close();
}
