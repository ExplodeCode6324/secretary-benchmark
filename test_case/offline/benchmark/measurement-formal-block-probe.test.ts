/** Read-only synthetic Store and host boundaries. No process, PG or endpoint. */
import assert from "node:assert/strict";
import test from "node:test";
import { sha } from "../../online/benchmark/io.ts";
import { formalDigest } from "../../online/benchmark/measurement/formal/contract.ts";
import type { EvidenceRef } from "../../online/benchmark/measurement/v3/contract.ts";
import type { Frame } from "../../online/benchmark/measurement/v3/secretary/index.ts";
import {
  initialBlock,
  blockedState,
  retryRejections,
} from "../../online/benchmark/measurement/v3/secretary/native.ts";
import { eligibility } from "../../online/benchmark/measurement/v3/secretary/opportunity.ts";
import {
  blockProbe,
  retryFailure,
} from "../../online/benchmark/measurement/v3/secretary/block-probe.ts";
import { nativeSchedule } from "../../online/benchmark/measurement/v3/secretary/native-schedule.ts";
import { closedTraffic } from "../../online/benchmark/measurement/v3/secretary/block-boundary.ts";

const input = {
  inputId: "original",
  producer: "MASTER",
  request: "r",
  source: "d",
  sequence: 7,
  text: "fixture",
  channel: "messages:MASTER",
};
const state = "CAPACITY_BLOCKED",
  session = "a",
  digest = sha("position");
const iso = (ms: number) => new Date(ms).toISOString();
const owner = {
  session_id: session,
  source_start_sequence: 12,
  source_end_sequence: 31,
  revision: 5,
};
const job = {
  ...owner,
  id: "summary",
  mode: "WORKING_MEMORY",
  state: "FAILED",
  record_type: "CompactionJob",
  next_attempt_at: iso(301000),
  validation_errors: ["REPAIR"],
  source_event_ids: ["previous"],
  updated_at: iso(1000),
};
const cycle = {
  ...owner,
  record_type: "MaintenanceCycle",
  id: "maintenance",
  state: "PENDING",
  owner_type: "CompactionJob",
  owner_id: job.id,
  extraction_job_ids: [] as string[],
  required_source_keys: ["s"],
  next_attempt_at: job.next_attempt_at,
};
const delivery = (state: string) => ({
  id: input.inputId,
  session_id: session,
  producer: input.producer,
  revision: 3,
  state,
  loop_id: "original",
});
const feedback = {
  ...delivery("CLAIMED"),
  id: "feedback",
  producer: "SCHEDULER",
  loop_id: "feedback-loop",
};
function worker(handled = true) {
  const original = delivery(handled ? "HANDLED" : "CLAIMED");
  const rows: Record<string, unknown[]> = {
    Input: handled ? [original, feedback] : [original],
    CompactionJob: [job],
    MaintenanceCycle: [cycle],
    Operation: [],
    ModelCall: [],
    MemoryExtractionJob: [],
  };
  const app = {
    host: {
      sessionID: session,
      session: { state, consciousness_id: "memory" },
    },
    store: {
      epoch: 2,
      digest,
      sequence: 60,
      get: () => ({ covered_event_sequence: 12 }),
      all: (type: string) => rows[type],
      events: () => [
        {
          scope: { session_id: session },
          event_id: "block",
          sequence: 55,
          occurred_at: iso(1500),
        },
      ],
      read: () => ({
        sent: false,
        loop_id: handled ? "feedback-loop" : "original",
        purpose: "MAIN",
        request_budget: { role: "main" },
      }),
      find: () => original,
    },
  } as unknown as Parameters<typeof initialBlock>[0];
  return { app, rows };
}
const ref = (source: string) =>
  ({ source: "secretary." + source, sequence: 8 }) as EvidenceRef;
const refs: [EvidenceRef, EvidenceRef, EvidenceRef] = [
  ref("delivery"),
  ref("block"),
  ref("block-frame"),
];
const firstRef = ref("native-first");
function sample(handled = true) {
  const { app } = worker(handled);
  const result = initialBlock(app, input.inputId);
  const frame = {
    generation: 2,
    ...(handled ? { receipt: { id: "fixture" } } : {}),
    wire: handled
      ? [
          { role: "main", seq: 23 },
          { role: "task", seq: 24 },
          { role: "main", seq: 25 },
        ]
      : [],
    snapshot: {
      identity: { session_id: session, state },
      cursor: { sequence: 60, digest },
      operations: [],
      requests: [
        {
          receipt: { request_id: "r" },
          resources: [
            {
              type: "Input",
              id: input.inputId,
              revision: "3",
              state: result.feedback.input!.state,
            },
          ],
        },
      ],
      core: {
        overview: { session: { state } },
        maintenance: [
          {
            cycles: [
              {
                id: cycle.id,
                state: "PENDING",
                owner: job,
                source_boundary: { start_sequence: 12, end_sequence: 31 },
              },
            ],
          },
        ],
      },
    },
  } as unknown as Frame;
  const boundary = {
    head: { count: 23 },
    ledger: { effects: ["prior"] },
    owners: new Set(["endpoint", "domain"]),
  };
  const records: unknown[] = [];
  const commands: string[] = [];
  const p: Parameters<typeof blockProbe>[0] = {
    frame,
    input,
    owner: "owner",
    refs,
    timer: false,
    boundary: () => boundary,
    read: async () => {
      commands.push("blocked");
      return result;
    },
    record: (row) => {
      records.push(row);
      return firstRef;
    },
  };
  return { p, frame, result, boundary, records, commands };
}

test("the initial observation cannot pump, change a revision or alter the original native projection", () => {
  const { app, rows } = worker();
  const prior = structuredClone(rows);
  const { native, feedback } = initialBlock(app, input.inputId);
  const { at, ...first } = native;
  const { at: last, ...final } = blockedState(app);
  assert.deepEqual(first, final);
  assert.ok(last >= at);
  assert.deepEqual(rows, prior);
  assert.equal(feedback.input?.state, "HANDLED");
  assert.equal(feedback.schedule?.earliestDue, 301000);
  assert.deepEqual(
    feedback.schedule?.rows.map((r) => r.id),
    [job.id, cycle.id],
  );
});

test("feedback evidence binds the four exact members, Main ordinals and startup, never offering a retry", async () => {
  const { p, result, records, commands } = sample();
  const { at, ...first } = result.native;
  const { rows, earliestDue } = result.feedback.schedule!;
  const probe = blockProbe(p);
  const reason = "FORMAL_SECRETARY_FEEDBACK_OBSERVED";
  await assert.rejects(probe.collect(), (error: Error) => {
    assert.equal(error.message, reason);
    assert.deepEqual(probe.failure(error), {
      state,
      delivery: "d",
      reason,
      digest: sha(reason),
      version: "feedback-v1",
      stage: "OBSERVED",
      refs: [...refs, firstRef].map(formalDigest),
      observed: { main: [23, 25], receipt: true, input: "HANDLED" },
      causeDigest: null,
      schedule: { digest: formalDigest(rows), earliestDue },
      timer: false,
    });
    return true;
  });
  await assert.rejects(probe.collect(), /S_NATIVE_DUPLICATE/);
  assert.deepEqual(commands, ["blocked"]);
  assert.deepEqual(records, [
    {
      first,
      at,
      generation: 2,
      owner: "owner",
      input,
      feedback: result.feedback,
    },
  ]);
});

test("Main only, receipt only, snapshot or native handling alone each veto original eligibility", async () => {
  for (const evidence of ["main", "receipt", "snapshot", "native"]) {
    const { p, frame, records, commands } = sample(
      evidence === "snapshot" || evidence === "native",
    );
    frame.wire =
      evidence === "main"
        ? [{ role: "main", seq: 3 } as NonNullable<Frame["wire"]>[number]]
        : [];
    if (evidence === "receipt")
      frame.receipt = { id: "receipt" } as Frame["receipt"];
    else delete frame.receipt;
    if (evidence === "native") frame.snapshot!.requests = [];
    await assert.rejects(
      blockProbe(p).collect(),
      /FORMAL_SECRETARY_FEEDBACK_OBSERVED/,
    );
    assert.deepEqual(commands, ["blocked"]);
    assert.equal(records.length, 1);
  }
});

test("guards, invalid or failed reads, mutable races and storage faults preserve the first failing stage", async () => {
  for (const [fault, stage, code] of [
    ["guard", "GUARD", "UNSTABLE"],
    ["timeout", "READ", "READ_FAILED"],
    ["input", "READ", "READ_FAILED"],
    ["schedule", "READ", "READ_FAILED"],
    ["watermark", "VERIFY", "DRIFT"],
    ["timer", "VERIFY", "DRIFT"],
    ["ack", "VERIFY", "DRIFT"],
    ["owners", "VERIFY", "DRIFT"],
    ["host", "VERIFY", "DRIFT"],
    ["head", "VERIFY", "DRIFT"],
    ["record", "RECORD", "RECORD_FAILED"],
  ]) {
    const { p, result, boundary, records, commands } = sample();
    if (fault === "guard")
      p.boundary = () => {
        throw Error("cancelled");
      };
    if (fault === "record")
      p.record = () => {
        throw Error("disk");
      };
    if (fault === "timer" || fault === "ack")
      p.timer = fault === "timer" ? true : null;
    const read = p.read;
    p.read = async () => {
      await read();
      if (fault === "timeout")
        throw new DOMException("timeout", "TimeoutError");
      if (fault === "watermark") result.native.sequence++;
      if (fault === "input") result.feedback.input = null;
      if (fault === "schedule") result.feedback.schedule = null;
      if (fault === "owners") boundary.owners.delete("domain");
      if (fault === "host") boundary.ledger.effects.push("late");
      if (fault === "head") boundary.head.count++;
      return result;
    };
    const probe = blockProbe(p);
    await assert.rejects(probe.collect(), (error: Error) => {
      const row = probe.failure(error);
      assert.ok("stage" in row);
      assert.equal(row.reason, "FORMAL_SECRETARY_FEEDBACK_" + code, fault);
      assert.match(row.reason, /^(S_NATIVE|FORMAL_SECRETARY)_[A-Z_]+$/);
      assert.equal(row.stage, stage, fault);
      assert.equal(row.digest, sha(row.reason));
      assert.equal(row.causeDigest, sha(error.message));
      assert.deepEqual(row.refs, [...refs.map(formalDigest), null]);
      return true;
    });
    assert.deepEqual(commands, fault === "guard" ? [] : ["blocked"]);
    assert.deepEqual(records, []);
  }
});

test("the original pending branch retains first-record bytes, eligibility, timing errors and refusal bytes", async () => {
  const { p, result, records } = sample(false);
  const { at, ...first } = result.native;
  const proof = await blockProbe(p).collect();
  assert.equal(proof.proof, firstRef);
  assert.equal(
    JSON.stringify(records[0]),
    JSON.stringify({ first, at, generation: 2, owner: "owner", input }),
  );
  assert.equal(eligibility(proof.first, p.frame.snapshot!, input).due, 301000);
  for (const elapsed of [3711, 5000, 5001]) {
    const result = retryRejections(
      first,
      proof.first,
      301000 + elapsed,
      310000,
    );
    assert.equal(result.late, Number(elapsed > 5000));
    assert.equal(Object.values(result).some(Boolean), elapsed > 5000);
  }
  for (const message of [
    "S_NATIVE_UNKNOWN",
    "S_NATIVE_EXPIRED",
    "S_NATIVE_NO_START",
    "S_WORKER_retry_FAILED",
    "S_NATIVE_STILL_BLOCKED",
  ]) {
    const reason = message.includes("retry") ? "UNRESOLVED" : message;
    assert.equal(
      JSON.stringify(retryFailure("d", Error(message))),
      '{"state":"CAPACITY_BLOCKED","delivery":"d","reason":"' +
        reason +
        '","digest":"' +
        sha(message) +
        '"}',
    );
  }
  for (const fault of ["missing", "request", "read", "withdrawn", "active"]) {
    const { p, result } = sample(false);
    if (fault === "request") p.frame.snapshot!.requests = [];
    if (fault === "missing") {
      result.feedback.input = null;
      result.native.backlog = [];
    }
    if (fault === "withdrawn") {
      result.feedback.input!.state = "WITHDRAWN";
      p.frame.snapshot!.requests = [];
    }
    if (fault === "read")
      p.read = async () => {
        throw Error("S_WORKER_blocked_FAILED");
      };
    if (fault === "active") result.native.active.push("active");
    const probe = blockProbe(p);
    await assert.rejects(
      async () => {
        const { first } = await probe.collect();
        eligibility(first, p.frame.snapshot!, input);
      },
      (e: Error) => {
        const reason =
          fault === "read"
            ? "UNRESOLVED"
            : fault === "active"
              ? "S_NATIVE_UNKNOWN"
              : "S_NATIVE_PENDING";
        assert.deepEqual(probe.failure(e), {
          state,
          delivery: "d",
          reason,
          digest: sha(fault === "read" ? "S_WORKER_blocked_FAILED" : reason),
        });
        return true;
      },
    );
  }
});

test("shutdown schedule binds current prefix, pending cycle and earliest extraction or merge retry", () => {
  const extraction = {
    record_type: "MemoryExtractionJob",
    revision: 3,
    id: "e",
    state: "FAILED",
    session_id: session,
    source_keys: ["s"],
    owner_id: "another-loop",
    merged: false,
    next_attempt_at: iso(99000),
  };
  const c = {
    ...cycle,
    extraction_job_ids: ["e"],
    next_attempt_at: extraction.next_attempt_at,
  };
  const project = (j: unknown[], m: unknown[], e: unknown[]) =>
    nativeSchedule(
      ...([session, 12, j, m, e] as unknown as Parameters<
        typeof nativeSchedule
      >),
    );
  assert.equal(project([job], [c], [extraction])?.earliestDue, 99000);
  assert.equal(
    project(
      [job],
      [c],
      [
        {
          ...extraction,
          state: "SUCCEEDED",
          next_attempt_at: null,
          merge_next_attempt_at: iso(99000),
        },
      ],
    )?.earliestDue,
    99000,
  );
  assert.equal(
    project(
      [job],
      [{ ...c, next_attempt_at: iso(501000) }],
      [{ ...extraction, next_attempt_at: iso(501000) }],
    )?.earliestDue,
    301000,
  );
  for (const invalid of [
    project([job], [c], []),
    project([job], [cycle], [extraction]),
    project([job], [{ ...cycle, owner_id: "other" }], []),
    project([job], [cycle, cycle], []),
    project([job], [{ ...cycle, next_attempt_at: iso(1) }], []),
    project([{ ...job, next_attempt_at: null }], [cycle], []),
    project([{ ...job, state: "SUMMARIZING" }], [cycle], []),
    project([job], [c], [{ ...extraction, next_attempt_at: "bad" }]),
    project([job], [c], [{ ...extraction, session_id: "other" }]),
    project([{ ...job, source_start_sequence: 4 }], [cycle], []),
  ])
    assert.equal(invalid, null);
});

test("closed reservations and captures match by identity, including out-of-order prior completions", () => {
  const step = { phase: "source", sequence: 2, key: "active" };
  const prior = { phase: "open", sequence: 1, key: "past" };
  const wires = [1, 2, 3].map((seq) => {
    const action = seq === 3 ? step : prior;
    const id = "wire-" + seq;
    const member = (name: string) => ({
      source: "capture." + name,
      phase: action.phase,
      sequence: action.sequence,
      call: { value: id },
      content: { value: { sha256: sha(name + seq) } },
    });
    return {
      id,
      seq,
      complete: true,
      requestKey: sha("key" + seq),
      request: member("request"),
      response: member("response"),
      receipt: member("receipt"),
      responseIDs: ["id" + seq],
    };
  });
  const h = {
    pending: step.key,
    frozen: { spec: { actions: [prior, step] } },
    wire: new Map(
      wires.map((w) => [
        w.requestKey,
        {
          key: w.requestKey,
          action: w.seq === 3 ? step.key : prior.key,
          ids: w.responseIDs,
          status: "COMPLETED",
          request: w.request.content.value.sha256,
        },
      ]),
    ),
    refs: wires.flatMap((w) => [w.request, w.response, w.receipt]),
  };
  const capture = { inFlight: 0, failures: [], captures: [wires[2]] };
  const guard = (store = h, traffic = capture, issues: string[] = []) =>
    closedTraffic(
      ...([
        store,
        { assertOpen() {}, state: () => traffic },
        [wires[1], wires[0]],
        { wire: [wires[2]], issues },
      ] as unknown as Parameters<typeof closedTraffic>),
    );
  assert.equal(guard(), capture);
  for (const field of ["status", "request", "ids", "key", "action"]) {
    const changed = structuredClone(h);
    Object.assign(changed.wire.get(wires[2].requestKey)!, { [field]: "other" });
    assert.throws(() => guard(changed), /NATIVE_UNKNOWN/);
  }
  assert.throws(() => guard({ ...h, refs: h.refs.slice(1) }), /NATIVE_UNKNOWN/);
  assert.throws(
    () => guard({ ...h, refs: h.refs.concat(h.refs[0]) }),
    /NATIVE_UNKNOWN/,
  );
  assert.throws(() => guard(h, { ...capture, inFlight: 1 }), /NATIVE_UNKNOWN/);
  assert.throws(
    () => guard(h, capture, ["UNBOUND_HOST_EFFECT:late"]),
    /NATIVE_UNKNOWN/,
  );
});
