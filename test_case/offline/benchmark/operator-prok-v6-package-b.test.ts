import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sha } from "../../online/benchmark/io.ts";
import { prokBotMemoryObserverSourceDigests } from "../../online/benchmark/prokbot/runtime.ts";
import { NATIVE_MEMORY_OBSERVER_CONTAINER_PATH, NATIVE_MEMORY_OBSERVER_SCHEMA, NATIVE_MEMORY_WRAPPER_CONTAINER_PATH,
  type NativeMemoryObservation, type NativeMemoryReceipt } from "../../online/benchmark/prokbot/maintenance-receipt.ts";
import { verifyProkMaintenanceArchive } from "../../online/benchmark/operator/bundle.ts";
import { describeCompatibility } from "../../online/benchmark/operator/experiment-policy.ts";
import type { ExperimentEvidence } from "../../online/benchmark/operator/experiment-types.ts";
import { bound, seal } from "../../online/benchmark/operator/files.ts";
import { nativeSourceDigests } from "../../online/benchmark/operator/native-runtime.ts";
import { prokV5DrainDisposition, prokV5ProbeOutcomes, prokV6MaintenanceError, prokV6RestartQuiescence, verifyProkV5Evidence,
  type ProkV5EvidenceRow, type ProkV5Snapshot } from "../../online/benchmark/operator/prok-v5-evidence.ts";
import { prokNativeSampleQueue } from "../../online/benchmark/operator/prok-companion.ts";
import { prokV6Condition } from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import policy from "../../online/benchmark/operator/prok-v6-memory.json" with { type: "json" };

const boot = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", bot = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const request = "c83dc9a0-e140-4977-9702-a78f69fa37bf", source = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const base = Date.UTC(2026, 0, 1), time = (ms: number) => new Date(base + ms).toISOString();
const host = { containerId: "host", pid: 202, startedAt: time(-1000) };
const token = "D-SMOKE-0123456789012345", content = `Project code is ${token}`;
const fact = { id: createHash("sha1").update(content.toLowerCase()).digest("hex").slice(0, 16), content, kind: "profile" };
const eventText = "Remember the project code.";
const pin = prokBotMemoryObserverSourceDigests();
const empty = '{"changes":[]}';
const found = (rows: ProkV5EvidenceRow[]) => verifyProkV5Evidence(rows, pin)[1];

function report(overrides: Partial<NativeMemoryReceipt> = {}): NativeMemoryReceipt {
  return { kind: "report", ordinal: 1, bootId: boot, generation: 1, binding: "invocation", invocation: 1, bot,
    evidenceIds: [source], finishObserved: true, finishCount: 1, outcome: "no-work", evidenceCount: 1,
    inputMemoryCount: 1, changeCount: 0, durationMs: 15, reportedAt: time(45), forwarded: true, ...overrides };
}

function snapshot(ms: number, records: NativeMemoryReceipt[] = [], persisted = true): ProkV5Snapshot {
  const file = (text: string) => ({ sha256: sha(text), bytes: Buffer.byteLength(text), base64: Buffer.from(text).toString("base64"), dev: 1, ino: 1 });
  const o: NativeMemoryObservation = { schema: NATIVE_MEMORY_OBSERVER_SCHEMA, bootId: boot, pid: 7, processStartedAt: time(-900),
    pidAlive: true, readiness: { attached: true, attachedAt: time(-800), currentService: "observed", serviceGeneration: 1 },
    digests: { wrapper: { path: NATIVE_MEMORY_WRAPPER_CONTAINER_PATH, sha256: pin.overlaySha256 },
      observer: { path: NATIVE_MEMORY_OBSERVER_CONTAINER_PATH, sha256: pin.observerSha256 },
      library: { path: "/data/runtime/host-library.cjs", sha256: pin.librarySha256 },
      loadedWrapperSha256: pin.overlaySha256, loadedObserverSha256: pin.observerSha256 }, records, writeErrors: 0 };
  return { agent: bot, device: "device", protectedDigest: "protected", host: { ...host }, at: time(ms), memoryObserver: o,
    users: ms > 0 ? [{ id: "t0u", textHash: sha(eventText), reactions: [] }] : [],
    api: persisted ? [fact] : [], own: persisted ? { "profile.md": file(`- (2026-01-01) ${content}\n`),
      [`.dreaming/explicit/${fact.id}.memory`]: file("") } : {} };
}

function samples(text = empty, records = [report()], observedFact = true, explicit = false) {
  const rows: ProkV5EvidenceRow[] = [];
  const put = (kind: ProkV5EvidenceRow["kind"], ms: number, s = snapshot(ms)) => {
    const row: ProkV5EvidenceRow = { ordinal: rows.length + 1, run: "fixture", agent: bot, device: s.device,
      sequence: 1, eventText, kind, snapshot: s, smokeToken: token };
    rows.push(row);
    return row;
  };
  put("begin", 0, snapshot(0, [], !explicit));
  if (explicit) {
    const calls = [{ id: "write", name: "update_state", argumentsJson: JSON.stringify({ target: "memory", action: "write", tier: "profile", fact: content }) }];
    const probe = { role: "main_chat", request: "explicit", sequence: 1, run: "fixture", agent: bot, eventText, phase: "formal", calls };
    put("probe", 5, snapshot(5, [], false)).probe = { ...probe, stage: "before-release", messages: [] };
    put("probe", 6).probe = { ...probe, stage: "after-result", resultStart: 0, messages: [
      { role: "assistant", tool_calls: [{ id: calls[0].id, function: { name: calls[0].name, arguments: calls[0].argumentsJson } }] },
      { role: "tool", tool_call_id: calls[0].id, content: `Remembered in your memory (profile): ${content}` },
    ] };
  }
  put("delivered", 10); put("drain-open", 20);
  const messages = [{ role: "user", content: JSON.stringify({ newEvidence: [{ id: source, user: eventText, occurredAt: base + 10 }],
    currentMemories: [observedFact ? fact : { ...fact, content: "Another fact" }] }) }];
  const probe = { role: "memory_extraction", request, sequence: 1, run: "fixture", agent: bot, eventText, phase: "formal", calls: [], messages };
  put("probe", 30).probe = { ...probe, stage: "request" };
  put("probe", 40).probe = { ...probe, stage: "before-release", modelText: text };
  put("probe", 50).probe = { ...probe, stage: "settled", modelText: text };
  put("drain", 60, snapshot(60, records));
  return rows;
}

test("receipt-enabled zero-change completion is separate from explicit persistence and input fact presence", () => {
  const rows = samples(empty, [report()], true, true);
  const result = found(rows);
  assert.equal(result.maintenance, "EMPTY_PROPOSAL_COMPLETED");
  assert.equal(result.persistence, "EXPLICIT_TOOL_WRITE");
  assert.equal(result.existingFactInExtractionInput, "YES");
  assert.deepEqual(result.sourceEvidenceIds, [source]);
  assert.deepEqual(result.effects, []);
  assert.equal(verifyProkV5Evidence(rows)[1].maintenance, "UNKNOWN", "readback alone does not opt v5 in");
  const missed = found(samples(empty, [report()], false, true));
  assert.equal(missed.persistence, "EXPLICIT_TOOL_WRITE");
  assert.equal(missed.existingFactInExtractionInput, "NO");
  assert.equal(missed.missedExtraction, true);
});

test("empty success rejects malformed or undelivered wire, wrong binding/counts, conflicts and changed facts", () => {
  for (const text of ['{}', '{"changes":null}', '{"changes":{}}', '{"changes":[],"changes":[]}', 'text {"changes":[]}', '{"changes":[1]}'])
    assert.equal(found(samples(text)).maintenance, "UNKNOWN", text);
  for (const changes of [{ forwarded: false }, { finishCount: 2 }, { finishObserved: false }, { evidenceCount: 0 },
    { inputMemoryCount: 0 }, { changeCount: 1 }, { bot: "wrong" }, { bootId: "stale" }, { generation: 2 },
    { evidenceIds: [source, "another"] }, { binding: "unbound" }] satisfies Partial<NativeMemoryReceipt>[])
    assert.equal(found(samples(empty, [report(changes)])).maintenance, "UNKNOWN", JSON.stringify(changes));
  assert.equal(found(samples(empty, [report(), report({ ordinal: 2, invocation: 2 })])).maintenance, "AMBIGUOUS");
  const changed = samples();
  changed.at(-1)!.snapshot.api = [];
  assert.equal(found(changed).maintenance, "UNKNOWN");
  const undelivered = samples();
  undelivered.splice(-2, 1); undelivered.at(-1)!.ordinal--;
  assert.equal(found(undelivered).maintenance, "UNKNOWN");
  const unreadable = samples();
  unreadable.at(-1)!.snapshot.memoryObserver!.writeErrors = 1;
  assert.equal(found(unreadable).maintenance, "UNKNOWN");
  const overlapping = samples();
  const other = structuredClone(overlapping[3]);
  other.probe!.request = "other";
  other.probe!.messages = [{ role: "user", content: '{"newEvidence":[{"id":"old","user":"earlier"}]}' }];
  overlapping.splice(3, 0, other);
  overlapping.forEach((row, i) => { row.ordinal = i + 1; });
  assert.equal(found(overlapping).maintenance, "AMBIGUOUS");
});

test("drain waits after HTTP settlement, then certifies completion or seals a distinct failure", async () => {
  const rows = samples(empty, []);
  assert.equal(await prokV5DrainDisposition(rows, 1, async () => found(rows), true, true), undefined);
  const next = structuredClone(rows.at(-1)!);
  next.ordinal++; next.snapshot.memoryObserver!.records.push(report()); rows.push(next);
  assert.equal((await prokV5DrainDisposition(rows, 1, async () => found(rows), true, true))?.maintenance, "EMPTY_PROPOSAL_COMPLETED");
  const failed = samples("invalid proposal", [report({ outcome: "invalid-output" })]);
  assert.equal(found(failed).maintenance, "NATIVE_FAILED");
  await assert.rejects(prokV5DrainDisposition(failed, 1, async () => found(failed), true, true), /PROKBOT_V6_MAINTENANCE_NATIVE_FAILED/);
  const rejected = samples('{"changes":[{"action":"create"}]}', [report({ outcome: "rejected" })]);
  const verify = structuredClone(rejected[3]);
  verify.snapshot.at = time(51);
  verify.probe!.request = "verifier";
  const currentEvidence = JSON.parse(verify.probe!.messages[0].content).newEvidence;
  verify.probe!.messages = [{role:"user", content: JSON.stringify({ proposedChanges: [{ action: "create" }], evidence: currentEvidence }) }];
  const settled = structuredClone(verify);
  settled.probe!.stage = "settled"; settled.probe!.modelText = '{"approved":false}';
  rejected.splice(-1, 0, verify, settled); rejected.forEach((row, i) => { row.ordinal = i + 1; });
  assert.equal(found(rejected).maintenance, "UNKNOWN");
  await assert.rejects(prokV5DrainDisposition(rejected, 1, async () => found(rejected), true, true), /PROKBOT_V6_MAINTENANCE_UNKNOWN/);
  rejected.at(-1)!.snapshot.memoryObserver!.records[0].outcome = "failed";
  assert.equal(found(rejected).maintenance, "NATIVE_FAILED", "another actual native failure is not a verifier rejection");
});

test("a new Host boot cannot consume the pre-restart report", () => {
  const rows = samples();
  const restart = structuredClone(rows.at(-1)!);
  restart.kind = "restart"; restart.ordinal++;
  restart.snapshot.host.startedAt = time(70); restart.snapshot.at = time(90);
  assert.throws(() => verifyProkV5Evidence([...rows, restart], pin), /PROKBOT_V6_MEMORY_OBSERVER_NOT_READY|PROKBOT_V6_OBSERVER_RESTART/);
  const restarted = restart.snapshot.memoryObserver!;
  restarted.bootId = "22222222-2222-2222-2222-222222222222";
  restarted.processStartedAt = time(75); restarted.readiness.attachedAt = time(80); restarted.records = [];
  assert.equal(verifyProkV5Evidence([...rows, restart], pin)[1].maintenance, "EMPTY_PROPOSAL_COMPLETED");
  restart.snapshot.memoryObserver!.digests.loadedObserverSha256 = "0".repeat(64);
  assert.throws(() => verifyProkV5Evidence([...rows, restart], pin), /PROKBOT_V6_MEMORY_OBSERVER_NOT_READY/);
});

test("a native clock request arriving while restart RPC is pending is sealed after readiness and before input", async () => {
  const rows = samples(), reboot = "22222222-2222-2222-2222-222222222222";
  const memory = (ms: number, settled = false) => {
    const s = snapshot(ms, settled ? [report({ bootId: reboot, evidenceIds: [], evidenceCount: 0, reportedAt: time(115) })] : []);
    s.host = { ...s.host, startedAt: time(70), pid: 203 };
    Object.assign(s.memoryObserver!, { bootId: reboot, processStartedAt: time(71) });
    s.memoryObserver!.readiness.attachedAt = time(72);
    if (settled) {
      const text = String(base + 86_400_080) + "\n";
      s.own[".dreaming/next-refresh-at"] = { base64: Buffer.from(text).toString("base64"), bytes: Buffer.byteLength(text), sha256: sha(text), ino: 2, dev: 1 };
    }
    return s;
  };
  const probe = { ...rows[3].probe!, request: "clock", messages: [{ role: "user", content: JSON.stringify({ today: "2026-01-01", currentMemories: [fact], newEvidence: [] }) }] };
  function append(kind: ProkV5EvidenceRow["kind"], snapshot: ProkV5Snapshot, probe?: ProkV5EvidenceRow["probe"]) {
    const r = { ...rows[0], ordinal: rows.length + 1, kind, snapshot, ...(probe ? { probe } : {}) };
    rows.push(r);
    verifyProkV5Evidence(rows, pin);
    return r.ordinal;
  }
  const raced = { ...rows[0], ordinal: rows.length + 1, kind: "probe" as const, snapshot: memory(90), probe };
  assert.throws(() => verifyProkV5Evidence([...rows, raced], pin), /PROKBOT_V5_HOST_CHANGED/, "reproduce the original probe-first order");
  const barrier = () => {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
  };
  const queue = prokNativeSampleQueue(), entered = barrier(), restarted = barrier();
  const ready = queue(async () => { entered.resolve(); await restarted.promise; return append("restart", memory(80)); });
  await entered.promise;
  const clock = queue(async () => append("probe", memory(90), probe));
  await Promise.resolve();
  assert.equal(rows.at(-1)!.kind, "drain", "do not dispatch the queued request before readiness");
  restarted.resolve();
  assert.deepEqual(await Promise.all([ready, clock]), [8, 9]);
  assert.deepEqual(prokV5ProbeOutcomes(rows), [{ outcome: "OFF_WINDOW_SYNTHESIS", sourceEvidenceIds: [] }]);
  assert.equal(prokV6RestartQuiescence(rows, 1, pin), undefined);
  append("probe", memory(100), { ...probe, stage: "before-release", modelText: empty });
  append("probe", memory(110), { ...probe, stage: "settled", modelText: empty });
  append("restart-drain", memory(15_110, true));
  assert.equal(prokV6RestartQuiescence(rows, 1, pin), undefined, "unchanged 15s inclusive off-window guard");
  const end = append("restart-drain", memory(15_111, true));
  assert.deepEqual(prokV6RestartQuiescence(rows, 1, pin), { ordinal: end, clockReview: { request: "clock", bootId: reboot, ordinal: 1 } });
  assert.equal(found(rows).maintenance, "EMPTY_PROPOSAL_COMPLETED", "clock review does not replace the event drain");
});

test("a source-bound failed native invocation can span wire retries but success still requires exactly one extraction", async () => {
  const rows = samples(empty, [report({ outcome: "invalid-output" })]);
  const retry = structuredClone(rows[3]);
  retry.probe!.request = "another-extraction";
  retry.snapshot.at = time(51);
  rows.splice(-1, 0, retry);
  rows.forEach((row, i) => { row.ordinal = i + 1; });
  const outcome = found(rows);
  assert.equal(outcome.maintenance, "NATIVE_FAILED");
  assert.ok("nativeReport" in outcome);
  assert.deepEqual("attemptRequests" in outcome.nativeReport && outcome.nativeReport.attemptRequests, [request, "another-extraction"]);
  await assert.rejects(prokV5DrainDisposition(rows, 1, async () => outcome, true, true), /PROKBOT_V6_MAINTENANCE_NATIVE_FAILED/);
  rows.at(-1)!.snapshot.memoryObserver!.records[0].outcome = "no-work";
  assert.equal(found(rows).maintenance, "UNKNOWN");
});

function archived(root: string, failure: boolean) {
  const members: Record<string, string> = {};
  function put(name: string, data: unknown, sealed = false) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (sealed) { fs.rmSync(file, {force: true}); seal(file, data); }
    else fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
    members[name] = sha(fs.readFileSync(file));
  }
  const text = failure ? "invalid proposal" : empty;
  const rows = samples(text, [report({ outcome: failure ? "invalid-output" : "no-work" })]);
  const rowFile = (i: number) => `native/v5-observation-${i + 1}.json`;
  rows.forEach((r, i) => put(rowFile(i), r, true));
  const model = "fixture", role = "memory_extraction", stem = `transport/${request}`;
  const body = { model, messages: rows[3].probe!.messages };
  const witness = (i: number) => ({ordinal: i + 1, outcomes: prokV5ProbeOutcomes(rows.slice(0, i + 1))});
  put(stem + ".native-wire", body); put(stem + ".wire", body);
  put(stem + ".request.json", { kind: "workload", role, sequence: 1, reservationOrdinal: 1, nativeTurnReceipts: [], body, v5ExtractionInput: witness(3) });
  put(stem + ".sse", `data: ${JSON.stringify({ model, choices: [{delta: {content: text}}] })}\n\ndata: [DONE]\n\n`);
  put(stem + ".response.json", { id: request, role, sequence: 1, hold: null, v5ExtractionRelease: witness(4) });
  put(stem + ".settled.json", { request, role, sequence: 1, rawDigest: members[stem + ".sse"], witness: witness(5) });
  const process = "host-" + sha(JSON.stringify([host.containerId, host.pid, host.startedAt]));
  const startup = { identity: { process, conversation: bot, session: "device" }, isolation: { evidence: { guest: {
    hostContainer: host, bot: { agentId: bot }, device: { deviceId: "device" },
    memoryObserver: rows[0].snapshot.memoryObserver, memoryObserverReadyLatencyMs: 20,
  } }} };
  put("native/start-1.json", startup, true);
  if (failure) {
    const error = prokV6MaintenanceError("NATIVE_FAILED");
    put("dispatch-closed.json", { reason: error, sequence: 1 }); put("failures/1.json", { error });
  } else put("native/drain-1.json", { sequence: 1, quiescent: true, evidence: { nativeMemory: found(rows) } }, true);
  const nativeRuntime = { kind: "prokbot", memoryObserver: pin };
  const execution = { id: "fixture", partial: true, events: failure ? [] : [{sequence: 1}], manifest: {
    config: { comparison: { nativeCondition: prokV6Condition, nativeRuntime: bound(nativeRuntime), phase: "formal",
      roles: { [role]: { allocations: [2] } }, release: { returnedModel: model } } }, nativeRuntime,
    nativeSources: nativeSourceDigests("prokbot", prokV6Condition), nativeV6MemoryPolicy: policy, suite: { timeline: [{text: eventText}] },
  } };
  return { check: () => verifyProkMaintenanceArchive(root, execution, bot, members), members, put, rows, rowFile, stem };
}

test("v6 archive rederives empty success and a native-failure stop from exact archived wire and observation", t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v6-archive-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ok = archived(path.join(root, "ok"), false);
  assert.equal(ok.check()[0].maintenance, "EMPTY_PROPOSAL_COMPLETED");
  delete ok.members[ok.stem + ".settled.json"];
  assert.throws(ok.check, /TERMINAL_SOURCE_OR_DELIVERY_DIFFERS/);
  const stopped = archived(path.join(root, "stopped"), true);
  assert.equal(stopped.check()[0].maintenance, "NATIVE_FAILED");
  stopped.put("events/1.input.json", { text: "improper next input" });
  assert.throws(stopped.check, /NATIVE_FAILURE_STOP_DIFFERS/);
  delete stopped.members["events/1.input.json"];
  stopped.rows.at(-1)!.snapshot.memoryObserver!.records[0].evidenceIds = ["not-the-wire-source"];
  stopped.put(stopped.rowFile(stopped.rows.length - 1), stopped.rows.at(-1), true);
  assert.throws(stopped.check, /NATIVE_FAILURE_STOP_DIFFERS/);
  stopped.rows.at(-1)!.snapshot.memoryObserver!.records = [];
  stopped.put(stopped.rowFile(stopped.rows.length - 1), stopped.rows.at(-1), true);
  const unknown = prokV6MaintenanceError("UNKNOWN");
  stopped.put("dispatch-closed.json", { reason: unknown, sequence: 1 });
  stopped.put("failures/1.json", { error: unknown });
  assert.equal(stopped.check()[0].maintenance, "UNKNOWN");
});

test("the v6 rule object and its source are classified as changed measurement conditions", () => {
  const slot: ExperimentEvidence = { repeat: 1, parent: null, durationMs: 1, expectedQuestionIds: [], canonicalIndexSha256: null,
    manifest: { config: { target: "native", workload: "deepseek", comparison: { nativeCondition: prokV6Condition } },
      implementation: { "prok-v6-memory.json": "initial" }, nativeV5Policy: {}, nativeV6MemoryPolicy: policy }, report: { requests: [] } };
  const changed = structuredClone(slot);
  changed.manifest.implementation["prok-v6-memory.json"] = "updated";
  changed.manifest.nativeV6MemoryPolicy.retest = "different rule";
  const fields = describeCompatibility(slot, changed).fields;
  for (const field of ["manifest.nativeV6MemoryPolicy", "implementation.prok-v6-memory.json"])
    assert.equal(fields.find(f => f.field === field)?.action, "NEW_GROUP");
});
