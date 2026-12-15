import assert from "node:assert/strict";
import test from "node:test";
import {
  awaitRetry,
  eligibility,
  verifyRetry,
} from "../../online/benchmark/measurement/v3/secretary/opportunity.ts";
import type {
  First,
  Retry,
} from "../../online/benchmark/measurement/v3/secretary/native.ts";
import type {
  Snapshot,
  SourceRequest,
} from "../../online/benchmark/measurement/v3/secretary/observer.ts";

test("verified backoff spans 208 seconds independently of idle clocks; a late launch, rollback, expiry or abort grants no attempt", async () => {
  let wall = 92000,
    mono = 0;
  const signal = new AbortController().signal;
  const wait = (step: (ms: number) => void, deadline = 310000) =>
    awaitRetry(
      300000,
      deadline,
      signal,
      () => wall,
      () => mono,
      async (ms) => {
        step(ms);
        return undefined;
      },
    );
  const evidence = await wait((ms) => {
    wall += ms;
    mono += ms;
  });
  assert.deepEqual(evidence, { start: 92000, end: 300000, elapsedMs: 208000 });
  wall = 305001;
  await assert.rejects(
    wait(() => assert.fail("late retry")),
    /S_NATIVE_NO_START/,
  );
  wall = 290000;
  await assert.rejects(
    wait((ms) => {
      mono += ms;
      wall -= ms;
    }),
    /S_NATIVE_NO_START/,
  );
  await assert.rejects(
    wait(() => assert.fail("expired"), 300000),
    /S_NATIVE_EXPIRED/,
  );
  await assert.rejects(awaitRetry(300000, 310000, AbortSignal.abort()), {
    name: "AbortError",
  });
});

function sample() {
  const pending = {
    id: "i",
    session_id: "s",
    loop_id: "l",
    state: "CLAIMED",
    dedupe_key: "q",
    producer: "MASTER",
    payload: { sha256: "p" },
  };
  const input = { inputId: "i", producer: "MASTER" } as SourceRequest;
  const job = {
    id: "j",
    session_id: "s",
    mode: "WORKING_MEMORY",
    state: "FAILED",
    source_start_sequence: 40,
    source_end_sequence: 60,
    source_event_ids: ["a"],
    updated_at: new Date(0).toISOString(),
    next_attempt_at: new Date(300000).toISOString(),
    validation_errors: ["INVALID"],
    revision: 2,
    retry_generation: 0,
    retry_round: 0,
  };
  const first = {
    state: "CAPACITY_BLOCKED",
    session: "s",
    sequence: 110,
    digest: "d",
    prefix: 40,
    epoch: 1,
    active: [],
    unresolved: [],
    jobs: [job],
    backlog: [pending],
    block: {
      id: "b",
      at: new Date(92000).toISOString(),
      sequence: 72,
      payload: {
        sent: false,
        purpose: "MAIN",
        loop_id: "l",
        request_budget: { role: "main" },
      },
    },
  } as unknown as First;
  const c = {
    id: "c",
    owner: { id: "j", revision: 2, state: "FAILED" },
    state: "PENDING",
    source_boundary: { start_sequence: 40, end_sequence: 60 },
  };
  const before = {
    operations: [],
    identity: {
      session_id: "s",
      state: "CAPACITY_BLOCKED",
      instance_id: "instance",
      data_domain_id: "domain",
    },
    cursor: { digest: "d", sequence: 110 },
    core: {
      calls: [],
      overview: { session: { state: "CAPACITY_BLOCKED" } },
      maintenance: [{ cycles: [c] }],
    },
  } as unknown as Snapshot;
  const end = {
    ...first,
    state: "IDLE",
    sequence: 140,
    digest: "f",
    prefix: 60,
    backlog: [],
    jobs: [],
  };
  const result = {
    started: 300002,
    finished: 342500,
    job: { ...job, revision: 8, retry_round: 1, state: "COMMITTED" },
    inputs: [
      {
        input: { ...pending, state: "HANDLED" },
        accepted: ["a"],
        handled: ["h"],
      },
    ],
    middle: end,
    after: end,
    cycles: [
      {
        id: "c",
        owner_id: "j",
        state: "COMPLETE",
        proof_ref: { sha256: "p" },
        source_end_sequence: 60,
        summary_state: "COMMITTED",
        extraction_job_ids: ["e"],
      },
    ],
    extractions: [{ id: "e", merged: true, state: "SUCCEEDED", error: null }],
    crops: [
      {
        event: "e",
        session: "s",
        upper: 60,
        before: { estimated_tokens: 400 },
        after: { estimated_tokens: 200 },
      },
    ],
  } as unknown as Retry;
  const after = {
    identity: { ...before.identity, state: "IDLE" },
    cursor: { sequence: 140, digest: "f" },
    core: {
      calls: [
        {
          id: "n",
          loop_id: "l",
          session_id: "s",
          role: "main",
          state: "RESPONSE_SAVED",
          sources: { input_ids: ["i"] },
          budget: { estimated_tokens: 256, usable_input_tokens: 512 },
        },
      ],
      maintenance: [
        {
          cycles: [
            {
              ...c,
              state: "COMPLETE",
              processing_completion: { verified: true },
              stages: {
                extraction: { state: "SUCCEEDED" },
                merge: { state: "MERGED" },
              },
            },
          ],
        },
      ],
    },
  } as unknown as Snapshot;
  return { first, before, input, result, after };
}

test("a recovery opportunity requires one causal owner, original backlog and no unresolved effect, request or recovery block", () => {
  const { first, before, input } = sample();
  assert.equal(eligibility(first, before, input).due, 300000);
  for (const state of ["STARTING", "RUNNING", "UNCONFIRMED", null]) {
    const operations = [
      {
        id: "shell",
        state: "FAILED",
        effect: "NOT_APPLIED",
        action: { action: "shell.run" },
        process_state: state,
      },
    ];
    assert.throws(
      () => eligibility(first, { ...before, operations } as Snapshot, input),
      /S_NATIVE_UNKNOWN/,
    );
  }
  for (const patch of [
    { jobs: [] },
    { jobs: [...first.jobs, ...first.jobs] },
    { prefix: 39 },
    { sequence: 111 },
    { session: "other" },
    { active: ["u"] },
    { unresolved: ["u"] },
    { state: "RECOVERY_BLOCKED" },
    { backlog: [] },
    { jobs: [{ ...first.jobs[0], next_attempt_at: null }] },
    // A committed owner pending proposal disposition has no scheduled retry.
    { jobs: [{ ...first.jobs[0], state: "COMMITTED", next_attempt_at: null }] },
  ] as Partial<First>[])
    assert.throws(
      () => eligibility({ ...first, ...patch }, before, input),
      /S_NATIVE/,
    );
  first.block!.payload.sent = true;
  assert.throws(() => eligibility(first, before, input), /S_NATIVE_BLOCK/);
});

test("a timely start can finish after grace; duplicate inputs, drifting owner, repeated block, missing proof, crop or successor invalidate recovery", () => {
  const verify = ({
    first,
    before,
    input,
    result,
    after,
  }: ReturnType<typeof sample>) =>
    verifyRetry(first, before, input, result, after);
  assert.equal(verify(sample()).successor, "n");
  const invalidate: ((s: ReturnType<typeof sample>) => void)[] = [
    (s) => (s.result.started += 5000),
    (s) => (s.result.job.state = "FAILED"),
    (s) => (s.result.job.retry_generation = 1),
    (s) => (s.result.job.retry_round = 2),
    (s) => (s.result.job.source_end_sequence = 61),
    (s) => (s.result.inputs[0].accepted = ["a", "a"]),
    (s) => s.result.inputs[0].handled.push("h"),
    (s) => (s.result.inputs[0].input.dedupe_key = "r"),
    (s) => (s.result.extractions[0].merged = false),
    (s) => (s.result.cycles[0].proof_ref = null),
    (s) => (s.result.after.state = "CAPACITY_BLOCKED"),
    (s) => (s.result.crops.length = 0),
    (s) => (s.after.core.calls.length = 0),
    (s) =>
      s.after.core.calls.push({ ...s.after.core.calls[0], id: "duplicate" }),
    (s) => (s.after.identity.instance_id = "other"),
  ];
  for (const mutate of invalidate) {
    const x = sample();
    mutate(x);
    assert.throws(() => verify(x), /S_NATIVE/);
  }
});
