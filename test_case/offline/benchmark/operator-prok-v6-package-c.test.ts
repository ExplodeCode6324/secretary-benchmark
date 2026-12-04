import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { sha } from "../../online/benchmark/io.ts";
import { prokBotMemoryObserverSourceDigests } from "../../online/benchmark/prokbot/runtime.ts";
import {
  NATIVE_MEMORY_OBSERVER_CONTAINER_PATH,
  NATIVE_MEMORY_OBSERVER_SCHEMA,
  NATIVE_MEMORY_WRAPPER_CONTAINER_PATH,
  type NativeMemoryObservation,
  type NativeMemoryReceipt,
} from "../../online/benchmark/prokbot/maintenance-receipt.ts";
import {
  prokV5DrainDisposition,
  verifyProkV5Evidence,
  type ProkV5EvidenceRow,
  type ProkV5Snapshot,
} from "../../online/benchmark/operator/prok-v5-evidence.ts";

const boot = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const bot = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const request = "c83dc9a0-e140-4977-9702-a78f69fa37bf";
const source = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const priorSource = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
const base = Date.UTC(2026, 0, 1);
const time = (ms: number) => new Date(base + ms).toISOString();
const host = { containerId: "host", pid: 202, startedAt: time(-1000) };
const token = "D-SMOKE-0123456789012345";
const content = `Benchmark project code ${token}`;
const fact = { id: createHash("sha1").update(content.toLowerCase()).digest("hex").slice(0, 16), content, kind: "profile" };
const eventText = "Remember the benchmark project code.";
const pin = prokBotMemoryObserverSourceDigests();
const empty = '{"changes":[]}';
const found = (rows: ProkV5EvidenceRow[]) => verifyProkV5Evidence(rows, pin)[1];

function report(overrides: Partial<NativeMemoryReceipt> = {}): NativeMemoryReceipt {
  return {
    kind: "report",
    ordinal: 1,
    bootId: boot,
    generation: 1,
    binding: "invocation",
    invocation: 1,
    bot,
    evidenceIds: [source],
    finishObserved: true,
    finishCount: 1,
    outcome: "no-work",
    evidenceCount: 1,
    inputMemoryCount: 1,
    changeCount: 0,
    durationMs: 12,
    reportedAt: time(45),
    forwarded: true,
    ...overrides,
  };
}

function snapshot(ms: number, records: NativeMemoryReceipt[] = [], persisted = true): ProkV5Snapshot {
  const file = (text: string) => ({
    sha256: sha(text),
    bytes: Buffer.byteLength(text),
    base64: Buffer.from(text).toString("base64"),
    dev: 1,
    ino: 1,
  });
  const o: NativeMemoryObservation = {
    schema: NATIVE_MEMORY_OBSERVER_SCHEMA,
    bootId: boot,
    pid: 7,
    processStartedAt: time(-900),
    pidAlive: true,
    readiness: { attached: true, attachedAt: time(-800), currentService: "observed", serviceGeneration: 1 },
    digests: {
      wrapper: { path: NATIVE_MEMORY_WRAPPER_CONTAINER_PATH, sha256: pin.overlaySha256 },
      observer: { path: NATIVE_MEMORY_OBSERVER_CONTAINER_PATH, sha256: pin.observerSha256 },
      library: { path: "/data/runtime/host-library.cjs", sha256: pin.librarySha256 },
      loadedWrapperSha256: pin.overlaySha256,
      loadedObserverSha256: pin.observerSha256,
    },
    records,
    writeErrors: 0,
  };
  return {
    agent: bot,
    device: "device",
    protectedDigest: "protected",
    host: { ...host },
    at: time(ms),
    memoryObserver: o,
    users: ms > 0 ? [{ id: "t0u", textHash: sha(eventText), reactions: [] }] : [],
    api: persisted ? [fact] : [],
    own: persisted
      ? {
          "profile.md": file(`- (2026-01-01) ${content}\n`),
          [`.dreaming/explicit/${fact.id}.memory`]: file(""),
        }
      : {},
  };
}

function samples(text = empty, records = [report()], explicit = false) {
  const rows: ProkV5EvidenceRow[] = [];
  const put = (kind: ProkV5EvidenceRow["kind"], ms: number, s = snapshot(ms)) => {
    const row: ProkV5EvidenceRow = {
      ordinal: rows.length + 1,
      run: "fixture",
      agent: bot,
      device: s.device,
      sequence: 1,
      eventText,
      kind,
      snapshot: s,
      smokeToken: token,
    };
    rows.push(row);
    return row;
  };
  put("begin", 0, snapshot(0, [], !explicit));
  if (explicit) {
    const calls = [{ id: "write", name: "update_state", argumentsJson: JSON.stringify({ target: "memory", action: "write", tier: "profile", fact: content }) }];
    const probe = { role: "main_chat", request: "explicit", sequence: 1, run: "fixture", agent: bot, eventText, phase: "smoke", calls };
    put("probe", 5, snapshot(5, [], false)).probe = { ...probe, stage: "before-release", messages: [] };
    put("probe", 6).probe = {
      ...probe,
      stage: "after-result",
      resultStart: 0,
      messages: [
        { role: "assistant", tool_calls: [{ id: calls[0].id, function: { name: calls[0].name, arguments: calls[0].argumentsJson } }] },
        { role: "tool", tool_call_id: calls[0].id, content: `Remembered in your memory (profile): ${content}` },
      ],
    };
  }
  put("delivered", 10);
  put("drain-open", 20);
  const messages = [{ role: "user", content: JSON.stringify({ newEvidence: [{ id: source, user: eventText, occurredAt: base + 10 }], currentMemories: [fact] }) }];
  const probe = { role: "memory_extraction", request, sequence: 1, run: "fixture", agent: bot, eventText, phase: "smoke", calls: [], messages };
  put("probe", 30).probe = { ...probe, stage: "request" };
  put("probe", 40).probe = { ...probe, stage: "before-release", modelText: text };
  put("probe", 50).probe = { ...probe, stage: "settled", modelText: text };
  put("drain", 60, snapshot(60, records));
  return rows;
}

test("pre-request stale ordinal, late prior-event, temporal no-work, and non-matching outcomes never certify empty completion", () => {
  // Stale ordinal already present at extraction request time must not satisfy current drain.
  const stale = samples(empty, [report()]);
  const requestIdx = stale.findIndex((r) => r.probe?.stage === "request");
  for (let i = requestIdx; i < stale.length; i++) stale[i].snapshot.memoryObserver!.records = [report()];
  assert.equal(found(stale).maintenance, "UNKNOWN");

  // Temporal no-work receipt (evidenceIds: [], evidenceCount: 0) cannot certify current-event empty completion.
  assert.equal(found(samples(empty, [report({ evidenceIds: [], evidenceCount: 0 })])).maintenance, "UNKNOWN");

  // Late receipt from a prior event's evidence ID cannot certify current-event empty completion.
  assert.equal(found(samples(empty, [report({ evidenceIds: [priorSource] })])).maintenance, "UNKNOWN");

  // Missing/zero invocation ordinal or non-no-work non-failure outcomes stay UNKNOWN.
  for (const overrides of [
    { invocation: null },
    { invocation: 0 },
    { outcome: "dropped" },
    { outcome: "stale" },
    { outcome: "committed" },
  ] satisfies Partial<NativeMemoryReceipt>[]) {
    assert.equal(found(samples(empty, [report(overrides)])).maintenance, "UNKNOWN", JSON.stringify(overrides));
  }
});

test("observer readError, dead pid, history mutation, and mid-boot bootId drift fail closed", () => {
  const readErr = samples();
  readErr.at(-1)!.snapshot.memoryObserver!.readError = "JSONL_CORRUPT";
  assert.equal(found(readErr).maintenance, "UNKNOWN");

  const deadPid = samples();
  deadPid.at(-1)!.snapshot.memoryObserver!.pidAlive = false;
  assert.equal(found(deadPid).maintenance, "UNKNOWN");

  // Shrinking or mutating observer records within the same boot must throw.
  const mutated = samples();
  mutated[3].snapshot.memoryObserver!.records = [report({ ordinal: 1, evidenceIds: [priorSource] })];
  mutated[4].snapshot.memoryObserver!.records = [report({ ordinal: 1, evidenceIds: [priorSource] })];
  mutated[5].snapshot.memoryObserver!.records = [report({ ordinal: 1, evidenceIds: [priorSource] })];
  mutated[6].snapshot.memoryObserver!.records = [report({ ordinal: 1, evidenceIds: [source] })];
  assert.throws(() => verifyProkV5Evidence(mutated, pin), /PROKBOT_V6_OBSERVER_HISTORY_CHANGED/);

  // Changing observer bootId on a non-restart row must throw.
  const drifted = samples();
  drifted.at(-1)!.snapshot.memoryObserver!.bootId = "22222222-2222-2222-2222-222222222222";
  assert.throws(() => verifyProkV5Evidence(drifted, pin), /PROKBOT_V6_OBSERVER_BOOT_CHANGED/);
});

test("empty proposal with unexpected verification request or tampered settled text stays UNKNOWN", () => {
  const withVerify = samples();
  const verifyReq = structuredClone(withVerify[3]);
  verifyReq.snapshot.at = time(52);
  verifyReq.probe!.request = "unexpected-verifier";
  verifyReq.probe!.messages = [{ role: "user", content: JSON.stringify({ proposedChanges: [], evidence: [{ id: source, user: eventText }] }) }];
  withVerify.splice(-1, 0, verifyReq);
  withVerify.forEach((row, i) => { row.ordinal = i + 1; });
  assert.equal(found(withVerify).maintenance, "UNKNOWN");

  const tamperedSettled = samples();
  const settledRow = tamperedSettled.find((r) => r.probe?.stage === "settled")!;
  settledRow.probe!.modelText = '{"changes":[{"action":"create"}]}';
  assert.equal(found(tamperedSettled).maintenance, "UNKNOWN");
});

test("settled off-window temporal review within 15s tail is AMBIGUOUS; settled off-window outside 15s tail does not block", () => {
  // Temporal review ({newEvidence: []}) settled 5s before begin -> within 15s overlap window -> AMBIGUOUS.
  const overlap = samples();
  const baseTemporal = structuredClone(overlap[3]);
  baseTemporal.snapshot.at = time(15);
  baseTemporal.probe!.request = "temporal-overlap";
  baseTemporal.probe!.messages = [{ role: "user", content: JSON.stringify({ today: "2026-01-01", currentMemories: [fact], newEvidence: [] }) }];
  const temporalSettled = structuredClone(baseTemporal);
  temporalSettled.snapshot.at = time(18);
  temporalSettled.probe!.stage = "settled";
  temporalSettled.probe!.modelText = empty;
  overlap.splice(2, 0, baseTemporal, temporalSettled);
  overlap.forEach((row, i) => { row.ordinal = i + 1; });
  assert.equal(found(overlap).maintenance, "AMBIGUOUS");

  // Off-window request settled >15s before event 2's begin does not contaminate event 2.
  const twoEvents = samples();
  const seq2Offset = 20_000;
  const seq2Source = "ffffffff-ffff-ffff-ffff-ffffffffffff";
  const seq2Text = "Second event after quiescent gap.";
  const seq2Rows: ProkV5EvidenceRow[] = [
    { ordinal: 0, run: "fixture", agent: bot, device: "device", sequence: 2, eventText: seq2Text, kind: "begin", snapshot: snapshot(seq2Offset, [report()]), smokeToken: token },
    { ordinal: 0, run: "fixture", agent: bot, device: "device", sequence: 2, eventText: seq2Text, kind: "delivered", snapshot: snapshot(seq2Offset + 10, [report()]), smokeToken: token },
    { ordinal: 0, run: "fixture", agent: bot, device: "device", sequence: 2, eventText: seq2Text, kind: "drain-open", snapshot: snapshot(seq2Offset + 20, [report()]), smokeToken: token },
  ];
  const seq2Msg = [{ role: "user", content: JSON.stringify({ newEvidence: [{ id: seq2Source, user: seq2Text, occurredAt: base + seq2Offset + 10 }], currentMemories: [fact] }) }];
  const seq2Probe = { role: "memory_extraction", request: "seq2-req", sequence: 2, run: "fixture", agent: bot, eventText: seq2Text, phase: "smoke", calls: [], messages: seq2Msg };
  seq2Rows.push(
    { ordinal: 0, run: "fixture", agent: bot, device: "device", sequence: 2, eventText: seq2Text, kind: "probe", snapshot: snapshot(seq2Offset + 30, [report()]), probe: { ...seq2Probe, stage: "request" }, smokeToken: token },
    { ordinal: 0, run: "fixture", agent: bot, device: "device", sequence: 2, eventText: seq2Text, kind: "probe", snapshot: snapshot(seq2Offset + 40, [report()]), probe: { ...seq2Probe, stage: "before-release", modelText: empty }, smokeToken: token },
    { ordinal: 0, run: "fixture", agent: bot, device: "device", sequence: 2, eventText: seq2Text, kind: "probe", snapshot: snapshot(seq2Offset + 50, [report()]), probe: { ...seq2Probe, stage: "settled", modelText: empty }, smokeToken: token },
    { ordinal: 0, run: "fixture", agent: bot, device: "device", sequence: 2, eventText: seq2Text, kind: "drain", snapshot: snapshot(seq2Offset + 60, [report(), report({ ordinal: 2, invocation: 2, evidenceIds: [seq2Source], reportedAt: time(seq2Offset + 55) })]), smokeToken: token },
  );
  // Insert a settled off-window temporal review during event 1 (at +15ms/+18ms), >15s before event 2 begin (+20_000ms).
  const earlyTemporal = structuredClone(twoEvents[3]);
  earlyTemporal.snapshot.at = time(15);
  earlyTemporal.probe!.request = "early-temporal";
  earlyTemporal.probe!.messages = [{ role: "user", content: JSON.stringify({ today: "2026-01-01", currentMemories: [fact], newEvidence: [] }) }];
  const earlySettled = structuredClone(earlyTemporal);
  earlySettled.snapshot.at = time(18);
  earlySettled.probe!.stage = "settled";
  earlySettled.probe!.modelText = empty;
  twoEvents.splice(2, 0, earlyTemporal, earlySettled);
  const combined = [...twoEvents, ...seq2Rows];
  combined.forEach((row, i) => { row.ordinal = i + 1; });
  const verified = verifyProkV5Evidence(combined, pin);
  assert.equal(verified[1].maintenance, "AMBIGUOUS");
  assert.equal(verified[2].maintenance, "EMPTY_PROPOSAL_COMPLETED");
});

test("approved proposal rejected by applySynthesis emits NATIVE_FAILED while preserving explicit write; unbound failure stays UNKNOWN", async () => {
  const removeProposal = JSON.stringify({ changes: [{ action: "remove", id: fact.id, sourceEvidenceIds: [source] }] });
  const rows = samples(removeProposal, [report({ outcome: "invalid-output", changeCount: 1 })], true);
  const reqRow = rows.find((r) => r.probe?.role === "memory_extraction" && r.probe.stage === "request")!;
  const verifyReq = structuredClone(reqRow);
  verifyReq.snapshot.at = time(52);
  verifyReq.probe!.request = "verify-remove";
  verifyReq.probe!.messages = [{
    role: "user",
    content: JSON.stringify({
      evidence: [{ id: source, user: eventText, occurredAt: base + 10 }],
      currentMemories: [fact],
      proposedChanges: [{ action: "remove", id: fact.id, sourceEvidenceIds: [source] }],
    }),
  }];
  const verifyRelease = structuredClone(verifyReq);
  verifyRelease.snapshot.at = time(54);
  verifyRelease.probe!.stage = "before-release";
  verifyRelease.probe!.modelText = '{"approved":true}';
  const verifySettled = structuredClone(verifyRelease);
  verifySettled.snapshot.at = time(56);
  verifySettled.probe!.stage = "settled";
  rows.splice(-1, 0, verifyReq, verifyRelease, verifySettled);
  rows.forEach((row, i) => { row.ordinal = i + 1; });

  const result = found(rows);
  assert.equal(result.maintenance, "NATIVE_FAILED");
  assert.equal(result.persistence, "EXPLICIT_TOOL_WRITE");
  assert.deepEqual(result.sourceEvidenceIds, [source]);
  await assert.rejects(
    prokV5DrainDisposition(rows, 1, async () => found(rows), true, true),
    /PROKBOT_V6_MAINTENANCE_NATIVE_FAILED/,
  );

  // Unbound or unfinished failure receipt must not fabricate NATIVE_FAILED.
  for (const bad of [{ binding: "unbound" as const }, { finishObserved: false }, { evidenceIds: [priorSource] }]) {
    const copy = structuredClone(rows);
    Object.assign(copy.at(-1)!.snapshot.memoryObserver!.records[0], bad);
    assert.equal(found(copy).maintenance, "UNKNOWN", JSON.stringify(bad));
  }
});
