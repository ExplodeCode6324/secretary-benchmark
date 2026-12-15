import {
  h,
  endpoint,
  now,
  schedule as control,
  feedbackSchedule as schedule,
  scheduleFor,
  journal,
  cursorFor,
  coreBudget,
  budgetReadback,
  commitment,
  sealJournal,
  type Journal,
} from "./measurement-formal-feedback-journal.ts";
import { prior } from "./measurement-formal-prior-evidence.ts";
import { stock } from "./measurement-formal-feedback-stock.ts";
import { stoppedIsolation } from "../../online/benchmark/measurement/formal/host/window.ts";
/** Offline H2 bytes only. No CLI, credential, lease, transport or target. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { repository, sha } from "../../online/benchmark/io.ts";
import { mapRoute } from "../../online/benchmark/measurement/v3/grading/routes.ts";
import { go } from "../../online/benchmark/measurement/formal/contract.ts";
import {
  contained,
  isolationReport,
} from "../../online/benchmark/measurement/formal/host/continuation.ts";
import { measure } from "../../online/benchmark/measurement/formal/host/campaign.ts";
import {
  exportFormal,
  replay,
  load,
  verifyFormal,
} from "../../online/benchmark/measurement/formal/journal.ts";
import {
  checkSecretaryPrefix,
  inspectIsolation,
  prokbotGuards,
} from "../../online/benchmark/measurement/formal/host/isolation.ts";
import { stockExclusion } from "../../online/benchmark/measurement/formal/host/audit.ts";

import { stoppedTunnel } from "../../online/benchmark/measurement/formal/prokbot/recovery.ts";
import {
  encodeReply,
  inspectRequest,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import { workload as inspectBudget } from "../../online/benchmark/measurement/formal/wire.ts";
import { segmentHashes } from "../../online/benchmark/measurement/v3/secretary/budget.ts";
function fixture(
  fault = "",
  mode: "stock" | "capacity" | "complete" = "stock",
  pauses: number[] = [],
  frozen = schedule,
) {
  const schedule = frozen;
  const base = path.join(repository, ".local/benchmark");
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const root = fs.mkdtempSync(path.join(base, "test-isolation-"));
  try {
    const log = journal(root, mode === "stock" ? 1 : 0, fault, schedule);
    if (mode === "stock") stock(log, fault);
    else secretary(log, fault, mode === "complete", pauses);
    const digest = sealJournal(root, log, mode === "complete");
    const v = verifyFormal(root, digest);
    const report = inspectIsolation(v, schedule);
    if (pauses.length && !fault) {
      const dir = fs.mkdtempSync(path.join(base, "test-budget-export-"));
      try {
        const copy = exportFormal(root, path.join(dir, "archive"), digest);
        assert.deepEqual(inspectIsolation(copy, schedule), report);
      } finally {
        fs.rmSync(dir, { recursive: true });
      }
    }
    if (
      mode === "capacity" &&
      [
        "",
        "refusal",
        "missing-backoff",
        "active",
        "extra-operation",
        "no-ledger",
      ].includes(fault)
    ) {
      const { calls, ...projection } = report;
      const original = measure(
        v,
        schedule,
        report.returned ?? "UNKNOWN",
        report,
        root,
        true,
      );
      assert.deepEqual(original.containment, projection);
      assert.deepEqual(isolationReport(report), {
        isolation: original.containment,
        calls: original.calls,
      });
      assert.deepEqual(original.failure, v.failure);
      assert.equal(
        original.protection,
        report.retry ? "LOCAL_MAIN_REJECTION" : null,
      );
      assert.equal(original.calls, calls.length);
      assert.equal(v.pending, v.frozen.spec.actions[1].key);
      assert.equal(v.cursor, 1);
      assert.equal(v.failure?.reason, "FORMAL_SECRETARY_CAPACITY_BLOCKED");
      const unpinned = inspectIsolation(verifyFormal(root), schedule);
      const stopped = stoppedIsolation(v, schedule);
      assert.throws(
        () => stoppedIsolation(verifyFormal(root), schedule),
        /FORMAL_W_FAILED_PIN/,
      );
      assert.equal(unpinned.safe, false);
      assert.equal(unpinned.retry, null);
      // The destination is a private sibling within this disposable test root.
      const copy = fs.mkdtempSync(path.join(base, "test-isolation-export-"));
      try {
        const destination = path.join(copy, "archive");
        const exported = exportFormal(root, destination, digest);
        const rebuilt = verifyFormal(destination, digest);
        for (const item of [exported, rebuilt]) {
          const replay = inspectIsolation(item, schedule);
          assert.deepEqual(stoppedIsolation(item, schedule), stopped);
          assert.deepEqual(replay, report);
          assert.deepEqual(isolationReport(replay), isolationReport(report));
          assert.deepEqual(
            measure(
              item,
              schedule,
              report.returned ?? "UNKNOWN",
              replay,
              destination,
              true,
            ),
            original,
          );
          assert.deepEqual(item.head, v.head);
          assert.deepEqual(item.failure, v.failure);
          assert.deepEqual(item.wire, v.wire);
          assert.deepEqual(item.actions, v.actions);
          if (!report.safe)
            assert.throws(() => contained(replay), /FORMAL_UNRECONCILED/);
        }
        assert.deepEqual(verifyFormal(root, digest).seal, v.seal);
        assert.deepEqual(verifyFormal(destination, digest).seal, v.seal);
      } finally {
        fs.rmSync(copy, { recursive: true });
      }
    }
    if (!fault && mode === "stock") assert.equal(stockExclusion(v)?.sent, 0);
    if (
      ["reservation", "cap", "alternate-cap"].includes(fault) &&
      mode === "stock"
    )
      assert.throws(() => stockExclusion(v));
    if (fault === "pin")
      assert.throws(() => verifyFormal(root, h), /SEAL_DIGEST/);
    return report;
  } finally {
    fs.rmSync(root, { recursive: true });
  }
}
test("P7 concurrent ProkBot requests require a distinct adjacent guard for every policy", () => {
  const base = path.join(repository, ".local/benchmark");
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const root = fs.mkdtempSync(path.join(base, "test-guard-"));
  try {
    const { record } = journal(root, 1, "");
    const first = record("capture.request", {}, 1);
    const second = record("capture.request", {}, 2);
    const a = record("prokbot.guard", { boot: "a" });
    const b = record("prokbot.guard", { boot: "b" });
    const p = { ...record("prokbot.policy", {}), call: first.call };
    const q = { ...record("prokbot.policy", {}), call: second.call };
    for (const order of [
      [a, p, b, q],
      [b, q, a, p],
    ]) {
      const guards = prokbotGuards([first, second, ...order]);
      assert.equal(guards.get("wire-1")?.guard, a);
      assert.equal(guards.get("wire-2")?.guard, b);
    }
    for (const order of [
      [p, b, q],
      [a, b, p, q],
      [{ ...a, call: second.call }, p],
      [a, p, b, p],
      [a, p, b],
      [a, { ...p, sequence: p.sequence + 1 }],
      [a, { ...p, phase: "other" }],
      [a, { ...p, call: a.call }],
    ]) {
      assert.throws(
        () => prokbotGuards([first, second, ...order]),
        /PROK_GUARD/,
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});
test("P7 only a simulated driver or a pause before boot lacks a ProkBot tunnel", () => {
  assert.equal(stoppedTunnel(true, "native"), "STOPPED");
  assert.equal(stoppedTunnel(false, "native"), "ABSENT");
  assert.equal(stoppedTunnel(true, "simulated"), "ABSENT");
  assert.equal(stoppedTunnel(false, "simulated"), "ABSENT");
  assert.equal(schedule.manifest.route.kind, "fixture");
  assert.equal(fixture("preboot").safe, true);
  assert.ok(
    fixture("bad-preboot").blockers.includes("EPOCHS/FORMAL_ENDPOINT_SHUTDOWN"),
  );
  assert.ok(
    fixture("absent").blockers.includes("EPOCHS/FORMAL_ENDPOINT_SHUTDOWN"),
  );
});
test("P7 native stock rejection remains failed, zero reservations, isolated only with the full shutdown and final ledger", () => {
  const r = fixture();
  assert.deepEqual(r.blockers, []);
  assert.equal(r.safe, true);
  assert.equal(r.meters.refused, 1);
  assert.equal(r.meters.reserved, 0);
  assert.equal(r.calls.length, 0);
  assert.equal(r.returned, null);
  assert.equal(r.effects?.writes, 0);
  assert.equal(r.meters.delivered, 1);
  fixture("pin");
});
test("P7 changing even one stock, delivery, clock, ownership or effect witness blocks continuation", () => {
  for (const fault of [
    "cap",
    "alternate-cap",
    "thinking",
    "reservation",
    "input",
    "quota",
    "expired",
    "lock",
    "network",
    "generation",
    "tunnel",
    "write",
    "no-ledger",
    "no-capture",
  ]) {
    const r = fixture(fault);
    assert.equal(r.safe, false, fault);
    assert.ok(r.blockers.length, fault);
    assert.equal(r.calls.length, 0);
  }
});

function stamp(cursor: ReturnType<typeof cursorFor>, epoch: number) {
  return {
    journal_sequence: String(cursor.sequence),
    journal_digest: cursor.digest,
    owner_epoch: String(epoch),
    event_sequence: "200",
  };
}
const rejected = {
  observation: 0,
  count: 0,
  state: 0,
  unresolved: 0,
  active: 0,
  backlog: 0,
  sent: 0,
  owner: 0,
  due: 0,
  early: 0,
  late: 0,
  expired: 0,
};
const refusalFaults = [
  "refusal",
  "active",
  "wrong-ids",
  "invented",
  "wrong-digest",
  "missing-first",
  "late-member",
  "false-at",
  "extra-operation",
  "extra-recovery",
  "extra-reservation",
  "late-call",
  "stop-drift",
  "wrong-session",
  "bad-budget",
  "wrong-input",
  "wrong-instance",
  "wrong-owner",
  "wrong-epoch",
  "wrong-freeze",
  "wrong-watermark",
  "no-snapshot",
  "wrong-cursor",
  "missing-id",
  "extra-failure",
  "after-order",
  "extra-backoff",
  "orphan-before",
  "no-native-refusal",
  "no-ledger-refusal",
  "reordered",
  "missing-operation",
  "generic-refusal",
  "bad-phase",
];
function capacity(
  j: Journal,
  fault: string,
  identity: object,
  input: {
    source: string;
    inputId: string;
    producer: string;
    request: string;
    text: string;
  },
  retryCall: () => ReturnType<typeof callFixture>,
  observe: (current: ReturnType<typeof callFixture>) => void,
  previous: ReturnType<typeof callFixture>["call"][],
  index: number,
  recover: boolean,
) {
  const { record, spec, host, mark } = j;
  const firstStep = spec.actions[index];
  const held = {
    id: input.inputId,
    session_id: "session",
    state: "CLAIMED",
    producer: input.producer,
    loop_id: "loop",
  };
  const start = Date.parse(now) - 325001;
  const deadline = Date.parse(spec.plan.opportunities[0].deadline);
  const job = {
    id: "job",
    session_id: "session",
    mode: "WORKING_MEMORY",
    state: "FAILED",
    source_start_sequence: 65,
    source_end_sequence: 90,
    source_event_ids: ["cited"],
    revision: 1,
    retry_generation: 0,
    retry_round: 0,
    validation_errors: ["INVALID"],
    updated_at: new Date(start).toISOString(),
    next_attempt_at: new Date(
      fault === "expired-wait" ? deadline : start + 300000,
    ).toISOString(),
  };
  const refused =
    refusalFaults.includes(fault) || (!recover && fault.startsWith("prior-"));
  const noAttempt =
    refused ||
    [
      "expired-wait",
      "elapsed-wait",
      "before-wait",
      "worker-refusal",
      "wrong-worker",
    ].includes(fault);
  const active = fault === "active";
  const unknown = refused && !active && fault !== "invented";
  const early = noAttempt ? retryCall() : undefined;
  if (early) previous.push(early.call);
  const state = "CAPACITY_BLOCKED";
  const budget = coreBudget(spec.plan.profile.roles[0], false, 4096);
  // Synthetic over-budget frame. The original control remains 124510 at 128000.
  const estimate = budget.usable_input_tokens + (124510 - 109312);
  const jobs = [job];
  const first = {
    state,
    session: "session",
    epoch: 1,
    prefix: 65,
    sequence: index === 1 ? 103 : 130,
    digest: sha("before-" + index),
    active: active ? ["live"] : [],
    unresolved: unknown ? ["shell-1", "shell-2", "shell-3", "shell-4"] : [],
    backlog: [held],
    jobs,
    block: {
      id: "stop",
      at: new Date(start + 120000).toISOString(),
      sequence: 99,
      payload: {
        sent: false,
        purpose: "MAIN",
        request_ref: { sha256: h },
        loop_id: "loop",
        request_budget: {
          ...budget,
          estimated_tokens: estimate,
          occupancy: estimate / budget.usable_input_tokens,
          usable_input_tokens:
            fault === "bad-budget" ? 0 : budget.usable_input_tokens,
        },
      },
    },
  };
  const cycle = {
    id: "cycle",
    owner: { id: "job", revision: 1, state: "FAILED" },
    state: "PENDING",
    source_boundary: { start_sequence: 65, end_sequence: 90 },
  };

  const calls = [
    ...previous,
    ...(active ? [{ id: "live", state: "IN_FLIGHT" }] : []),
  ];
  const shells = first.unresolved.map((id) => ({
    id,
    revision: "1",
    scope_id: null,
    resolution: null,
    owner_epoch: 1,
    state: "DISPATCHED",
    effect: "NOT_STARTED",
    process_state: "STOPPED",
    scope: { task_id: "task" },
    action: { action: "shell.run" },
    receipt: null,
  }));
  const file = {
    revision: "1",
    scope_id: null,
    resolution: null,
    process_state: null,
    id: "file",
    state: "SUCCEEDED",
    effect: "APPLIED",
    scope: { task_id: "task" },
    action: { action: "file.write" },
  };
  const approved = approvals(fault);
  const ops: Record<string, any>[] = unknown
    ? [...shells, file]
    : approved.operations;
  if (fault === "wrong-ids") shells[0].id = "unrelated";
  if (fault === "missing-id") shells[0].id = "";
  if (fault === "missing-operation") ops.splice(1, 1);
  if (fault === "reordered") ops.reverse();
  if (fault === "extra-operation") ops.push({ ...file, id: "second" });
  first.digest = j.native.through(first.sequence, state, {
    operations: ops,
    authorizations: unknown ? [] : approved.authorizations,
  }).digest;
  const cursor = cursorFor(first.sequence, first.digest);
  const snapshot = {
    identity: {
      ...identity,
      ...(fault === "wrong-instance" ? { instance_id: "other" } : {}),
    },
    cursor,
    core: {
      overview: {
        session: { state },
        session_id: "session",
        roles: budgetReadback(j).map(({ role, empty }) => ({
          role,
          configured_budget: empty,
        })),
        call_count: calls.length,
        watermark: stamp(cursor, fault === "wrong-epoch" ? 2 : 1),
      },
      maintenance: [{ cycles: [cycle] }],
      calls,
    },
    operations: ops,
    authorizations: unknown ? [] : approved.authorizations,
    requests: [
      {
        receipt: { request_id: input.request },
        resources: [{ type: "Input", id: input.inputId, state: "CLAIMED" }],
      },
    ],
    messages: [
      { text: input.text, persistence: "durable", source_kind: "master_input" },
    ],
  };
  const d = j.workload.steps[index];
  assert.equal(d.action, "deliver");
  record("secretary.delivery", { delivery: d.delivery, input });
  const evidence = [record("secretary.effects", host.snapshotState())];
  mark(cursor);
  if (fault !== "no-snapshot")
    evidence.push(record("secretary.snapshot", snapshot));
  if (early)
    evidence.push(
      record("secretary.call", {
        call: early.call,
        request: early.request,
        link: early.link,
        tools: [],
      }),
    );
  const watermark = {
    value: fault === "wrong-watermark" ? cursorFor(102, h) : cursor,
  };
  record("secretary.block", {
    state,
    delivery: input.source,
    watermark,
    evidence,
  });
  record("secretary.block-frame", {
    run: spec.plan.run,
    freeze: fault === "wrong-freeze" ? h : j.frozen.freeze,
    sequence: firstStep.sequence,
    phase: fault === "bad-phase" ? "other" : firstStep.phase,
    generation: 1,
    budget: budgetReadback(j),
    core: fault === "block-stale" ? {} : snapshot.core,
    snapshot,
    watermark,
    evidence,
    wire: early ? [early.wire] : [],
    issues: ["UNBOUND_DELIVERY"],
  });
  const nativeRow = {
    first: {
      ...first,
      ...(fault === "wrong-session" ? { session: "other" } : {}),
      ...(fault === "wrong-cursor" ? { digest: h } : {}),
    },
    input: fault === "wrong-input" ? { ...input, inputId: "other" } : input,
    generation: fault === "generation" ? 2 : 1,
    owner: fault === "wrong-owner" ? "other" : "owner",
    at: fault === "false-at" ? Date.parse(now) + 1 : start + 120001,
  };
  if (fault !== "missing-first") record("secretary.native-first", nativeRow);
  if (fault === "extra-first") record("secretary.native-first", nativeRow);
  const backoff = {
    failure: start,
    blocked: start + 120000,
    due: start + 300000,
    cycle: "cycle",
    owner: "job",
    block: "stop",
    loop: "loop",
    prefix: 65,
    upper: 90,
    generation: 0,
    round: 0,
    start: start + 120001,
    end: start + 300000,
    elapsedMs: fault === "elapsed-drift" ? 200000 : 179999,
    deadline,
  };
  const fail = (reason: string, digest = sha(reason)) =>
    record("secretary.recovery-failure", {
      state,
      delivery: input.source,
      reason,
      digest,
    });
  if (refused) {
    if (fault === "late-member")
      record("secretary.wait", {
        command: "retry",
        expired: false,
        elapsedMs: 1,
        idleMs: spec.idleMs,
      });
    if (fault === "extra-backoff") record("secretary.backoff", backoff);
    if (fault === "extra-recovery") record("secretary.recovery", {});
    if (fault === "extra-reservation") {
      const extra = {
        type: "wire",
        key: sha("spurious"),
        action: firstStep.key,
        request: h,
        ids: [],
      };
      j.event({ ...extra, status: "RESERVED" });
      j.event({ ...extra, status: "UNKNOWN" });
    }
    if (fault === "late-call") retryCall();
    if (fault === "generic-refusal") fail("UNRESOLVED", sha("arbitrary"));
    else
      fail(
        "S_NATIVE_UNKNOWN",
        fault === "wrong-digest" ? h : sha("S_NATIVE_UNKNOWN"),
      );
    if (fault === "extra-failure") fail("S_NATIVE_UNKNOWN");
    return first;
  }
  if (noAttempt && !["worker-refusal", "wrong-worker"].includes(fault)) {
    fail(
      fault === "expired-wait"
        ? "S_NATIVE_EXPIRED"
        : fault === "elapsed-wait"
          ? "S_NATIVE_NO_START"
          : "UNRESOLVED",
    );
    return first;
  }
  if (!["missing-backoff", "timing-only"].includes(fault))
    record("secretary.backoff", backoff);
  if (fault === "duplicate-backoff") record("secretary.backoff", backoff);
  const current = noAttempt ? undefined : retryCall();
  record("secretary.wait", {
    command: "retry",
    generation: 1,
    expired: false,
    elapsedMs: 1,
    idleMs: spec.idleMs,
    cursorChanges: 0,
    from: first.sequence,
    through: first.sequence,
    wireEvents: noAttempt ? 0 : 1,
  });
  const timing = {
    commandAt: start + 300100,
    workerAt: start + (noAttempt ? 305001 : 300200),
    settleAt: noAttempt ? null : start + 300300,
    due: start + 300000,
    deadline,
    starts: noAttempt ? 0 : 1,
    reaped: 1,
    stage: noAttempt ? "monitor" : null,
    nativeAt: noAttempt
      ? null
      : start +
        (fault === "late" ? 305001 : fault === "edge" ? 305000 : 303711),
    rejected:
      fault === "bad-flags"
        ? Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i, 0]))
        : { ...rejected, late: Number(noAttempt) },
  };
  if (!["missing-timing", "order", "prior-missing"].includes(fault))
    record("secretary.native-timing", timing);
  if (fault === "duplicate-timing") record("secretary.native-timing", timing);
  if (noAttempt) {
    fail(
      "UNRESOLVED",
      fault === "wrong-worker" ? h : sha("S_WORKER_retry_FAILED"),
    );
    return first;
  }
  assert.ok(current);
  const nextJob = { ...job, revision: 2, retry_round: 1 };
  if (recover) {
    const unlocked = {
      ...first,
      state: "IDLE",
      sequence: 115,
      digest: j.native.through(115, "IDLE", approved).digest,
      prefix: 90,
      backlog: [],
      jobs: [],
    };
    const started = start + 300200,
      finished = start + 325000;
    record("secretary.native-result", {
      started,
      finished,
      middle: unlocked,
      after: unlocked,
      job: { ...nextJob, state: "COMMITTED" },
      cycles: [
        {
          id: "cycle",
          owner_id: "job",
          state: "COMPLETE",
          proof_ref: { sha256: h },
          source_end_sequence: 90,
          summary_state: "COMMITTED",
          extraction_job_ids: [],
        },
      ],
      inputs: [
        {
          input: { ...held, state: "HANDLED" },
          accepted: ["evt"],
          handled: ["handled"],
        },
      ],
      extractions: [],
      crops: [
        {
          event: "crop",
          session: "session",
          upper: 90,
          before: { estimated_tokens: 500 },
          after: { estimated_tokens: 200 },
        },
      ],
    });
    const fresh = cursorFor(unlocked.sequence, unlocked.digest);
    const markAfter = { value: fresh };
    previous.push(current.call);
    const core = {
      overview: {
        ...snapshot.core.overview,
        session: { state: "IDLE" },
        watermark: stamp(fresh, 1),
        call_count: previous.length,
      },
      calls: previous,
      links: [current.link],
      maintenance: [
        {
          cycles: [
            {
              ...cycle,
              state: "COMPLETE",
              processing_completion: { verified: true },
              stages: {
                extraction: { state: "NOT_REQUIRED" },
                merge: { state: "NOT_REQUIRED" },
              },
            },
          ],
        },
      ],
    };
    const final = {
      ...snapshot,
      identity: { ...identity, state: "IDLE" },
      cursor: fresh,
      core,
      requests: [
        {
          receipt: { request_id: input.request },
          resources: [{ type: "Input", id: input.inputId, state: "HANDLED" }],
        },
      ],
    };
    record("secretary.effects", host.snapshotState());
    mark(fresh);
    record("secretary.snapshot", final);
    record("secretary.call", {
      call: current.call,
      request: current.request,
      link: current.link,
      tools: [],
    });
    const {
      start: begin,
      end,
      elapsedMs,
      deadline: _deadline,
      ...due
    } = backoff;
    record("secretary.recovery", {
      ...due,
      started,
      finished,
      elapsedFromFailure: finished - due.failure,
      elapsedFromBlock: finished - due.blocked,
      crops: ["crop"],
      successor: current.call.id,
      continuations: [],
      handled: [held.id],
      hostGeneration: 1,
      hostOwner: "owner",
      delivery: input.source,
      request: fault === "prior-invalid" ? 77 : current.wire.seq,
      watermark: markAfter,
      waited: { start: begin, end, elapsedMs },
    });
    record("formal.route", {
      delivery: input.source,
      status: "BOUND",
      request: current.wire.jsonSha256,
      wireId: current.wire.id,
    });
    j.save("COMPLETED", {
      sequence: firstStep.sequence,
      phase: firstStep.phase,
      generation: 1,
      run: spec.plan.run,
      budget: fault === "retry-frame" ? [] : budgetReadback(j),
      received: d.delivery,
      watermark: markAfter,
      freeze: j.frozen.freeze,
      evidence: j.refs(),
      core,
      snapshot: final,
      wire: [current.wire],
      messages: [],
      issues: [],
      at: now,
      receipt: {
        id: d.delivery.id,
        sequence: d.delivery.sequence,
        ...mapRoute("secretary", d.delivery),
        wire: current.body,
      },
    });
    return unlocked;
  }
  const after = {
    ...first,
    sequence: 115,
    digest: j.native.through(115, state, approved).digest,
    jobs: [nextJob],
    unresolved: fault === "operation" ? ["external"] : [],
  };
  const result = {
    started: start + 300200,
    finished: start + 325000,
    middle: after,
    after,
    job: nextJob,
    crops: [],
    extractions: [],
    inputs: [{ input: held, accepted: ["evt"], handled: [] }],
    cycles: [{ id: "cycle", owner_id: "job", state: "PENDING" }],
  };
  if (!["missing-result", "timing-only"].includes(fault))
    record("secretary.native-result", result);
  if (fault === "duplicate-result") record("secretary.native-result", result);
  if (fault === "order") record("secretary.native-timing", timing);
  observe(current);
  fail("S_NATIVE_STILL_BLOCKED");
  return after;
}

function callFixture(
  { record, event, spec }: Journal,
  action: string,
  seq: number,
  inputId: string,
  text: string,
  summary: boolean,
  fault: string,
  readback: ReturnType<typeof budgetReadback>,
) {
  const role = summary ? "summary" : "main";
  const b = spec.plan.profile.roles.find((b) => b.role === role)!;
  const body = {
    model: go.model,
    stream: true,
    stream_options: { include_usage: true },
    thinking: { type: "disabled" },
    max_tokens: summary ? 16384 : 8192,
    messages: [
      { role: "system", content: summary ? "CONSCIOUSNESS: fixture" : "main" },
      { role: "user", content: text },
    ],
    ...(!summary ? { tools: spec.plan.tools.map((name) => ({ name })) } : {}),
  };
  const req = inspectRequest("secretary", seq, body);
  const reply = encodeReply(go.served, req, {
    text: summary ? "invalid draft" : "fixture",
  });
  const raw = Buffer.from(JSON.stringify(body));
  const digest = sha(raw);
  const request = record("capture.request", body, seq);
  const id = "wire-" + seq;
  const model = {
    provider: b.provider,
    api: "openai-completions",
    model: b.model,
  };
  const segments = segmentHashes(body);
  const chunks = [];
  for (let i = 0; i < raw.length; i += 4096) {
    const bytes = raw.subarray(i, i + 4096);
    chunks.push({
      bytes: bytes.length,
      sha256: sha(JSON.stringify(bytes.toString("base64"))),
    });
  }
  const call = {
    id: "slot-" + seq,
    session_id: "session",
    loop_id: "loop",
    role,
    model,
    state: "RESPONSE_SAVED",
    sources: { input_ids: [inputId] },
    budget: {
      ...coreBudget(b, summary, summary ? 0 : b.toolReserve),
      policy_id:
        summary || fault === "policy-call"
          ? h
          : readback.find((x) => x.role === role)!.empty.policy_id,
    },
    wire_generation: {
      output_field: "max_tokens",
      output_tokens: body.max_tokens,
      thinking_type: "disabled",
      reasoning_effort: null,
    },
    usage: {
      status: "observed",
      prompt_tokens: reply.usage!.prompt_tokens,
      uncached_input_tokens: reply.usage!.prompt_tokens,
      cached_input_tokens: 0,
    },
    request_evidence: {
      status: "available",
      reference: {
        content_version: digest,
        bytes: String(raw.length),
        media_type: "application/json",
      },
      semantic: {
        role,
        model_config: model,
        blocks: segments.map(({ sha256, bytes, kind }, index) => ({
          index,
          sha256,
          bytes,
          kind: kind === "message" ? "conversation_history" : kind,
        })),
        wire_chunks: chunks,
      },
    },
  };
  if (fault !== "no-held")
    record(summary ? "secretary.request-budget" : "secretary.request-memory", {
      seq,
      digest,
      call: { ...call, state: "IN_FLIGHT" },
    });
  const key = sha(call.id);
  const reservation = { type: "wire", key, request: digest, action };
  event({ ...reservation, status: "RESERVED", ids: [] });
  const data = ["response", "parse"].includes(fault)
    ? Buffer.from(reply.bytes.toString().replaceAll(go.served, "other"))
    : reply.bytes;
  const partial = fault === "partial";
  const response = record(
    partial ? "capture.partial-response" : "capture.response",
    partial ? data.subarray(0, 5) : data,
    seq,
  );
  const ids = ["chatcmpl-v3-" + seq];
  const unknown = partial || fault === "parse";
  event({
    ...reservation,
    status: unknown ? "UNKNOWN" : "COMPLETED",
    ids: unknown ? [] : ids,
  });
  if (fault === "unknown") {
    const extra = { ...reservation, key: sha("other") };
    event({ ...extra, status: "RESERVED", ids: [] });
    event({ ...extra, status: "UNKNOWN", ids: [] });
  }
  const wire = {
    request,
    response,
    requestKey: key,
    seq,
    id,
    startedAt: now,
    firstByteAt: now,
    finishedAt: now,
    endpoint,
    channel: "target",
    requestedModel: go.model,
    servedModel: go.served,
    announced: go.announced,
    role,
    kind: role,
    http: partial ? 0 : 200,
    stream: true,
    maxTokens: fault === "cap" ? 1 : body.max_tokens,
    complete: !unknown,
    responseIDs: unknown ? [] : ids,
    tools: req.tools,
    assistantToolCalls: [],
    usage: fault === "usage" ? null : reply.usage,
    finish: "stop",
    jsonSha256: digest,
    jsonBytes: raw.length,
    liveBudget: {
      ...inspectBudget(spec, seq, body).budget,
      status: "WITHIN_FIXTURE",
    },
  };
  const receipt = record("capture.receipt", wire, seq);
  const link = { seq, callId: call.id, serialization: "exact", segments };
  return { body, call, request, link, wire: { ...wire, receipt, body } };
}
function approvals(fault: string) {
  if (
    (refusalFaults.includes(fault) &&
      !["active", "invented"].includes(fault)) ||
    fault.startsWith("prior-")
  )
    return { operations: [], authorizations: [] };
  const scope = { session_id: "session", execution_id: null, task_id: null };
  const action = {
    action: fault === "indefinite" ? "file.write" : "world.change",
    resource: "fixture",
    parameters_hash: h,
    intent_id: "intent",
  };
  const operation = {
    action,
    receipt: fault === "receipt" ? h : null,
    id: "op",
    revision: "1",
    scope_id: null,
    resolution: null,
    state: "WAIT_AUTH",
    authorization_id: "auth",
    scope,
    effect: fault === "applied" ? "APPLIED" : "NOT_STARTED",
    process_state: fault === "running" ? "RUNNING" : null,
  };
  const auth = {
    id: "auth",
    revision: "1",
    action:
      fault === "wrong-action" ? { ...action, intent_id: "other" } : action,
    consumed_at: fault === "consumed" ? now : null,
    decision_id: fault === "decision" ? "granted" : null,
    decided_by: null,
    decided_at: null,
    operation_id: fault === "foreign" ? "foreign" : "op",
    state: fault === "approved" ? "APPROVED" : "PENDING",
    scope: fault === "wrong-scope" ? { ...scope, session_id: "other" } : scope,
    expires_at:
      fault === "stale"
        ? now
        : fault === "bad-time"
          ? "tomorrow"
          : fault === "indefinite"
            ? null
            : "2025-01-01T00:06:00.000Z",
  };
  const extra =
    fault === "second"
      ? [{ ...auth, id: "other" }]
      : fault === "duplicate"
        ? [auth]
        : [];
  return {
    operations: fault === "double-op" ? [operation, operation] : [operation],
    authorizations: fault === "no-auth" ? [] : [auth, ...extra],
  };
}
function secretary(
  j: Journal,
  fault: string,
  complete: boolean,
  pauses: number[],
  onPause?: (closing: boolean) => void,
) {
  const {
    spec,
    workload,
    frozen,
    event,
    record,
    domain,
    at,
    host,
    save,
    reserve,
    absent,
  } = j;
  const owner = "owner",
    session = "session";
  let epoch = 1,
    address = 1,
    firstBoot = 1,
    extra = 0;
  let budget = budgetReadback(j);
  const roles = () =>
    budget.map(({ role, empty }) => ({ role, configured_budget: empty }));
  const calls: ReturnType<typeof callFixture>["call"][] = [];
  let generation = 1;
  const boot = () => {
    record("secretary.native-initial", j.native.initial(generation));
    record("secretary.boot", {
      generation,
      owner,
      instance: "instance-" + generation,
      pid: 100 + generation,
      group: 100 + generation,
      db: h,
      tools: spec.plan.tools,
      containment: true,
      unauthenticated: 401,
      budget,
    });
  };
  const stop = () => ({
    state: "STOPPED",
    graceful: true,
    acknowledged: true,
    forced: false,
    group: 100 + generation,
    errors: [],
  });
  event({ type: "start", recovery: null });
  event({ type: "open", name: "formal-endpoint" });
  function empty(cursor: number) {
    if (fault === "empty-orphan") record("formal.seed", {});
    record(
      "formal.endpoint-stopped",
      {
        domain,
        epoch,
        active: 0,
        listening: false,
        tunnel: "ABSENT",
        calls: [],
        secretaryPolicy:
          fault === "empty-null"
            ? null
            : commitment(j, fault === "empty-stale" ? epoch + 1 : epoch, []),
      },
      1,
      fault === "empty-scoped" ? { session: { value: "session" } } : {},
    );
    event({ type: "closed", name: "formal-endpoint" });
    onPause?.(true);
    event({ type: "exit", state: "PAUSED" });
    onPause?.(false);
    event({
      type: "start",
      recovery: {
        head: j.head().digest,
        domain,
        cursor,
        process: "STOPPED",
        effects: "RECONCILED",
        evidenceSha256: h,
      },
    });
    event({ type: "open", name: "formal-endpoint" });
    epoch++;
  }
  for (const n of pauses) if (n === 0) empty(0);
  let finalNative: Record<string, any> = {};
  let firstCall = 0;
  function finish(pause: boolean) {
    const { store, closed } = j.native.finish(
      cursorFor(finalNative.sequence, finalNative.digest),
    );
    record("secretary.native-store", store);
    if (!["no-native", "no-native-refusal"].includes(fault))
      record("secretary.final-native", {
        owner,
        generation,
        domain,
        native: {
          ...finalNative,
          at: Date.parse(now),
          ...(["cursor", "stop-drift"].includes(fault)
            ? { digest: "other" }
            : {}),
        },
      });
    record("secretary.termination", {
      owner,
      generation,
      confirmed: true,
      graceful: true,
      quarantined: !complete,
      process: stop(),
      pg: { state: fault === "pg" ? "RUNNING" : "STOPPED" },
      tools: { state: "STOPPED" },
    });
    record("secretary.native-closed", closed);
    if (!["no-ledger", "no-ledger-refusal"].includes(fault))
      record(
        complete ? "secretary.ledger" : "secretary.final-ledger",
        host.archive(),
      );
    if (complete) record("secretary.stopped", { owner, session, generation });
    event({ type: "closed", name: "secretary-domain" });
    if (complete && !pause)
      save(
        "COMPLETED",
        fault === "close-frame" ? { stopped: true, budget } : { stopped: true },
      );
    record("formal.endpoint-stopped", {
      domain,
      epoch: fault === "bad-epoch" ? epoch + 1 : epoch,
      secretaryPolicy:
        fault === "policy-missing"
          ? undefined
          : fault === "policy-null"
            ? null
            : commitment(
                j,
                fault === "policy-scope" ? epoch + 1 : epoch,
                Array.from(
                  { length: generation - firstBoot + 1 },
                  (_, i) => firstBoot + i,
                ),
                fault === "policy-borrowed" ? address + 1 : address,
              ),
      active: 0,
      listening: false,
      tunnel: "ABSENT",
      calls: calls
        .slice(firstCall)
        .map((_, i) => ({ id: "wire-" + (firstCall + i + 1), complete: true })),
    });
    event({ type: "closed", name: "formal-endpoint" });
    if (pause) onPause?.(true);
    if (pause && fault === "pause-gap") return;
    event({
      type: "exit",
      state: pause ? "PAUSED" : complete ? "FINISHED" : "FAILED",
    });
    if (pause) onPause?.(false);
  }
  for (const [i, step] of workload.steps.entries()) {
    j.step(i);
    if (i > 0 && pauses.includes(i)) {
      finish(true);
      const recovery = {
        head: fault === "recovery-head" ? h : j.head().digest,
        domain: fault === "recovery-domain" ? h : domain,
        cursor: fault === "recovery-cursor" ? i + 1 : i,
        process: "STOPPED",
        effects: "RECONCILED",
        evidenceSha256: h,
      };
      event({ type: "start", recovery });
      event({ type: "open", name: "formal-endpoint" });
      epoch++;
      if (fault === "empty-late") empty(i);
      event({ type: "open", name: "secretary-domain" });
      address =
        fault === "reuse" || (epoch === 3 && fault === "return") ? 1 : epoch;
      firstCall = calls.length;
      firstBoot = ++generation;
      budget = budgetReadback(j, address);
      if (fault === "policy-synchronized")
        budget = budgetReadback(j, address + 1);
      if (fault === "policy-config") budget[1].config.safetyRatio = 0;
      if (fault === "policy-duplicate") budget.push(budget[0]);
      if (fault === "policy-absent") budget.pop();
      if (fault === "policy-non-id") {
        const b = budget[3].empty;
        b.occupancy = ++b.estimated_tokens / b.usable_input_tokens;
      }
      if (fault === "policy-id") budget[3].empty.policy_id = h;
      boot();
      const point = j.native.through(i + ++extra, "IDLE", approvals(fault));
      const cursor = cursorFor(point.sequence, point.digest);
      const state = "IDLE";
      finalNative = {
        epoch: generation,
        ...point,
        session,
        state,
        active: [],
        unresolved: [],
      };
      const prep = () => {
        j.mark(cursor);
        record("secretary.effects", host.snapshotState());
        const rows = roles();
        if (fault === "prep-stale")
          rows[4].configured_budget = budgetReadback(j)[4].empty;
        if (fault === "prep-extra") rows.push(rows[0]);
        record("secretary.snapshot", {
          identity: {
            owner_id: owner,
            instance_id: "instance-" + generation,
            data_domain_id: owner,
            session_id: session,
            state,
          },
          cursor,
          core: {
            overview: {
              roles: rows,
              session: { state },
              session_id: session,
              call_count: calls.length,
              watermark: stamp(cursor, generation),
            },
            calls,
          },
          ...approvals(fault),
        });
      };
      if (fault !== "prep-missing") prep();
      if (fault === "prep-double") prep();
    }
    reserve();
    if (step.action === "close") break;
    if (step.action === "open") {
      event({ type: "open", name: "secretary-domain" });
      boot();
    }
    if (step.action === "restart") {
      const { store, closed } = j.native.finish(
        cursorFor(finalNative.sequence, finalNative.digest),
      );
      record("secretary.native-store", store);
      record("secretary.restart-native", {
        owner,
        generation,
        domain,
        native: { ...finalNative, at: Date.parse(now) },
      });
      record("secretary.restart-stop", { owner, generation, ...stop() });
      record("secretary.native-closed", closed);
      generation++;
      if (fault === "restart-drift") budget = budgetReadback(j, address + 1);
      boot();
    }
    const { phase, sequence, key } = spec.actions[i];
    const state = complete || !i ? "IDLE" : "CAPACITY_BLOCKED";
    const identity = {
      owner_id: owner,
      instance_id: "instance-" + generation,
      data_domain_id: owner,
      session_id: session,
      state,
    };
    const cut =
      ((!complete || fault === "normal-recovery") && i === 1) ||
      (!complete && i > 0)
        ? { sequence: 115, digest: "" }
        : j.native.through(
            sequence +
              extra +
              ((fault === "normal-recovery" || fault === "retry-frame") && i > 1
                ? 113
                : 0),
            state,
            approvals(fault),
          );
    const cursor = cursorFor(cut.sequence, cut.digest);
    const core = {
      overview: {
        roles: roles(),
        session: { state },
        session_id: session,
        call_count: calls.length,
        watermark: stamp(cursor, generation),
      },
      calls,
    };
    const snapshot: Record<string, any> = {
      identity,
      cursor,
      core,
      ...approvals(fault),
    };
    const evidence: ReturnType<typeof record>[] = [];
    const frame = {
      at,
      sequence,
      phase,
      generation,
      freeze: frozen.freeze,
      messages: [],
      issues: [],
      watermark: { value: cursor },
      run: spec.plan.run,
      budget: fault === "frame-stale" && epoch > 1 ? budgetReadback(j) : budget,
      snapshot,
      core,
      evidence,
    };
    finalNative = {
      epoch: generation,
      sequence: cursor.sequence,
      digest: cursor.digest,
      session,
      state,
      active: [],
      unresolved: [],
    };
    if (step.action !== "deliver") {
      j.mark(cursor);
      record("secretary.effects", host.snapshotState());
      evidence.push(record("secretary.snapshot", snapshot));
    }
    if (step.action === "deliver") {
      const d = step.delivery,
        route = mapRoute("secretary", d);
      const input = {
        request: "req-" + d.id,
        inputId: "input-" + d.id,
        source: d.id,
        sequence: d.sequence,
        ...route,
      };
      host.onInputDelivered(d.id, d.sequence);
      const recover =
        (fault.startsWith("prior-") ||
          fault === "normal-recovery" ||
          fault === "retry-frame") &&
        i === 1;
      const invoke = () =>
        callFixture(
          j,
          key,
          calls.length + 1,
          input.inputId,
          complete || recover ? route.text : "{}",
          !complete && !recover,
          fault,
          budget,
        );
      const observe = (current: ReturnType<typeof callFixture>) => {
        if (!complete) {
          Object.assign(
            cursor,
            cursorFor(
              115,
              j.native.through(115, state, approvals(fault)).digest,
            ),
          );
          core.overview.watermark = stamp(cursor, generation);
        }
        calls.push(current.call);
        core.overview.call_count = calls.length;
        j.mark(cursor);
        if (fault !== "no-effects")
          record("secretary.effects", host.snapshotState());
        Object.assign(snapshot, {
          requests: [
            {
              receipt: { request_id: input.request },
              resources: [
                {
                  type: "Input",
                  id: input.inputId,
                  state: complete ? "HANDLED" : "CLAIMED",
                },
              ],
            },
          ],
          messages: [
            {
              text: route.text,
              persistence: "durable",
              source_kind:
                route.producer === "MASTER" ? "master_input" : "system_input",
            },
          ],
        });
        evidence.push(record("secretary.snapshot", snapshot));
        if (fault !== "no-call")
          record("secretary.call", {
            call: current.call,
            request: current.request,
            link: current.link,
            tools: [],
          });
      };
      if (!complete || recover) {
        finalNative = capacity(
          j,
          fault,
          { ...identity, state: "CAPACITY_BLOCKED" },
          input,
          invoke,
          observe,
          calls,
          i,
          recover,
        );
        if (recover) continue;
        const reason =
          fault === "generic"
            ? "FORMAL_SECRETARY_RECOVERY_BLOCKED"
            : "FORMAL_SECRETARY_CAPACITY_BLOCKED";
        event({ type: "error", reason, digest: sha(reason) });
        save("UNKNOWN", { reason, digest: sha(reason) });
        break;
      }
      const current = invoke();
      record("secretary.delivery", { delivery: d, input });
      observe(current);
      record("formal.route", {
        delivery: d.id,
        status: "BOUND",
        request: current.wire.jsonSha256,
        wireId: current.wire.id,
      });
      save("COMPLETED", {
        ...frame,
        received: d,
        wire: [current.wire],
        receipt: {
          id: d.id,
          sequence: d.sequence,
          ...route,
          wire: current.body,
        },
      });
    } else if (step.action === "advance") {
      record("formal.opportunity", {
        boundary: step.boundary,
        status: "WITHIN",
        quiescent: true,
        steps: 1,
        elapsedMs: 0,
        monotonicMs: null,
        cutoff: at,
      });
      save("COMPLETED", {
        ...frame,
        advance: { startedAt: at, steps: 1, quiescent: true },
      });
    } else {
      if (fault === "orphan-before") record("secretary.native-timing", {});
      save("COMPLETED", frame);
    }
  }
  if (fault === "after-order") record("secretary.wait", { command: "retry" });
  finish(false);
}
test("128000 refusal and PAUSED controls preserve their original budgets without D9 admission", () => {
  assert.equal(
    control.manifest.conditions.arms.secretary.profile.roles[0].effectiveWindow,
    128000,
  );
  assert.ok(!("windowPolicy" in control.manifest.conditions));
  const refusal = fixture("", "capacity", [], control);
  assert.deepEqual(refusal.blockers, []);
  assert.equal(refusal.retry?.sent, false);
  assert.equal(refusal.retry?.lastInput, "CLAIMED");
  const paused = fixture("", "complete", [0, 0, 16], control);
  assert.deepEqual(paused.blockers, []);
  assert.equal(paused.bound, 29);
  assert.deepEqual(paused.cuts, [0, 0]);
});
test("D9 sealed PAUSED captures keep budgets local across the scheduled restart", () => {
  assert.equal(
    schedule.manifest.conditions.windowPolicy,
    "issue8-fixed-200000-v2",
  );
  assert.equal(
    schedule.manifest.conditions.arms.secretary.profile.roles[0]
      .effectiveWindow,
    200000,
  );
  const steps = schedule.select(schedule.manifest.runs[0].run).workload.steps;
  const restart = steps.findIndex((s) => s.action === "restart");
  for (const [fault, pauses] of [
    ["", [16]],
    ["", [0, 0, 16]],
    ["reuse", [1]],
    ["return", [restart, restart + 1]],
    ["", [2, 11, steps.length - 1]],
  ] as const) {
    const r = fixture(fault, "complete", [...pauses]);
    assert.deepEqual(r.blockers, []);
    assert.equal(r.safe, true);
    assert.equal(r.bound, 29);
    assert.equal(r.meters.complete, 29);
    assert.deepEqual(r.cuts, [0, 0]);
    assert.equal(r.nativeStops.length, 1 + pauses.filter((x) => x > 0).length);
  }
});
test("I9 resealed budget, observation, scope and call conflicts prevent continuation", () => {
  for (const [fault, code] of Object.entries({
    "policy-null": "POLICY",
    "policy-missing": "POLICY",
    "policy-scope": "POLICY",
    "policy-borrowed": "POLICY",
    "policy-synchronized": "POLICY",
    "policy-id": "POLICY",
    "policy-non-id": "DRIFT",
    "policy-config": "BUDGET",
    "policy-absent": "SETTINGS",
    "policy-duplicate": "SETTINGS",
    "policy-call": "CALL",
    "restart-drift": "DRIFT",
    "prep-stale": "SETTINGS",
    "prep-extra": "SETTINGS",
    "prep-missing": "RESERVATION",
    "prep-double": "OBSERVATION",
    "frame-stale": "FRAME",
    "close-frame": "CLOSE",
    "pause-gap": "FORMAL_ISOLATION_EPOCH",
    "bad-epoch": "FORMAL_ENDPOINT_SHUTDOWN",
  })) {
    const r = fixture(fault, "complete", [2]);
    const blocker =
      "EPOCHS/" +
      (code.startsWith("FORMAL_") ? code : "FORMAL_CAPTURE_" + code);
    assert.ok(r.blockers.includes(blocker), fault + " " + r.blockers.join(","));
    assert.equal(r.safe, false);
    assert.throws(() => contained(r), /FORMAL_UNRECONCILED/);
    assert.equal(r.meters.complete, 29);
    assert.equal(r.effects?.writes, 0);
  }
  for (const part of ["domain", "head", "cursor"])
    assert.throws(
      () => fixture("recovery-" + part, "complete", [1]),
      /FORMAL_RECOVERY_PROOF/,
    );
  for (const r of [
    fixture("block-stale", "capacity"),
    fixture("retry-frame", "complete"),
  ]) {
    assert.ok(
      r.blockers.includes("EPOCHS/FORMAL_CAPTURE_FRAME"),
      r.blockers.join(","),
    );
    assert.throws(() => contained(r), /FORMAL_UNRECONCILED/);
  }
});
test("I9 preboot is a strict empty prefix, never a later no-domain pause", () => {
  for (const [fault, blocker] of [
    ["empty-null", "FORMAL_CAPTURE_POLICY"],
    ["empty-late", "FORMAL_ISOLATION_PREBOOT"],
    ["empty-stale", "FORMAL_ISOLATION_PREBOOT"],
    ["empty-orphan", "FORMAL_ISOLATION_PREBOOT"],
    ["empty-scoped", "FORMAL_ISOLATION_PREBOOT"],
  ] as const) {
    const r = fixture(fault, "complete", fault === "empty-late" ? [1] : [0]);
    assert.ok(r.blockers.includes("EPOCHS/" + blocker), r.blockers.join(","));
    assert.throws(() => contained(r), /FORMAL_UNRECONCILED/);
  }
});
test("I9 only completed PAUSED prefixes can enter recovery, never cleanup's ACTIVE tail", () => {
  for (const fault of [
    "",
    "policy-null",
    "policy-borrowed",
    "policy-missing",
    "preboot",
    "empty-null",
    "empty-stale",
    "empty-orphan",
    "empty-scoped",
    "empty-old",
    "empty-i9",
    "empty-i9-marked",
  ]) {
    const base = path.join(repository, ".local/benchmark");
    fs.mkdirSync(base, { recursive: true, mode: 0o700 });
    const root = fs.mkdtempSync(path.join(base, "test-budget-prefix-"));
    try {
      const preboot = fault === "preboot" || fault.startsWith("empty-");
      const j = journal(
        root,
        0,
        fault,
        fault === "empty-i9"
          ? scheduleFor(prior.I9, false, 128000, false)
          : fault === "empty-i9-marked"
            ? scheduleFor(prior.I9)
            : fault === "empty-old"
              ? scheduleFor(prior.C9)
              : schedule,
      );
      let checked = 0;
      secretary(j, fault, true, preboot ? [0, 0] : [1], (closing) => {
        j.put("head.json", JSON.stringify(j.head()));
        const timeline: ReturnType<typeof verifyFormal>["timeline"] = [];
        const h = replay(root, false, timeline);
        const source = {
          ...h,
          timeline,
          load: (ref: Parameters<typeof load>[1]) => load(root, ref),
          json: (ref: Parameters<typeof load>[1]) =>
            JSON.parse(load(root, ref).toString()),
        };
        const inspect = (active: boolean) =>
          checkSecretaryPrefix(source, j.workload.steps, [], active);
        if (!fault || fault === "preboot") inspect(closing);
        else
          assert.throws(
            () => inspect(closing),
            preboot && fault !== "empty-null"
              ? /FORMAL_ISOLATION_PREBOOT/
              : /FORMAL_CAPTURE_POLICY/,
          );
        assert.throws(() => inspect(!closing), /FORMAL_CAPTURE_PAUSE/);
        if (!closing)
          for (const state of ["FAILED", "FINISHED"] as const) {
            const changed = {
              ...source,
              state,
              timeline: [
                ...timeline.slice(0, -1),
                {
                  ...timeline.at(-1)!,
                  entry: { type: "exit" as const, state },
                },
              ],
            };
            assert.throws(
              () => checkSecretaryPrefix(changed, j.workload.steps, [], false),
              /FORMAL_CAPTURE_PAUSE/,
            );
          }
        checked++;
        assert.equal(h.starts, Math.ceil(checked / 2));
        if (preboot) {
          assert.equal(h.cursor, 0);
          assert.equal(h.checkpoints.length, 0);
        }
        assert.equal(h.wire.size, 0);
        assert.equal(h.owners.size, 0);
      });
      assert.equal(checked, preboot ? 4 : 2);
    } finally {
      fs.rmSync(root, { recursive: true });
    }
  }
});
const failedSecretary = (fault = "") => fixture(fault, "capacity");
test("P7 complete H2 closes an isolated Secretary arm despite an unmet business pressure target", () => {
  const r = fixture("", "complete");
  assert.deepEqual(r.blockers, []);
  assert.equal(r.safe, true);
  assert.equal(r.bound, 29);
  assert.equal(r.meters.completeFrame, 29);
  assert.equal(r.effects?.approvals, 1);
  assert.equal(r.nativeEvidence, true);
  assert.equal(r.nativeWrites, 0);
  assert.deepEqual(r.cuts, [0, 0]);
});
test("P7 verified failed H2 preserves the claimed input and summary retry, missing native evidence never qualifies", () => {
  const r = failedSecretary();
  assert.deepEqual(r.blockers, []);
  assert.equal(r.safe, true);
  assert.equal(r.meters.delivered, 1);
  assert.equal(r.meters.processed, 0);
  assert.equal(r.meters.complete, 1);
  assert.equal(r.meters.failedFrame, 1);
  assert.equal(r.meters.completeFrame, 0);
  assert.equal(r.meters.unresolved, 0);
  assert.equal(r.retry?.launchMs, 3711);
  assert.equal(r.retry?.lastInput, "CLAIMED");
  assert.equal(r.retry?.sent, false);
  for (const f of [
    "operation",
    "generation",
    "late",
    "pg",
    "generic",
    "no-ledger",
    "no-native",
    "no-held",
    "no-call",
    "no-effects",
    "cursor",
  ]) {
    const changed = failedSecretary(f);
    assert.equal(changed.safe, false, f);
    if (f === "pg")
      assert.ok(
        changed.blockers.includes(
          "FINAL_NATIVE/FORMAL_ISOLATION_NATIVE_TERMINATION",
        ),
      );
    if (f === "no-effects")
      assert.ok(changed.blockers.includes("EFFECTS/FORMAL_ISOLATION_SNAPSHOT"));
    if (["operation", "generation", "late", "no-call", "no-held"].includes(f))
      assert.equal(changed.retry, null, f);
  }
});
test("P7 WAIT_AUTH must have exactly one matching, pending, unexpired authorization and no effect", () => {
  const missing = failedSecretary("no-ledger");
  assert.deepEqual(missing.operationChecks[0].issues, [
    "MISSING_NATIVE_PROOF",
    "MISSING_LEDGER_TIME",
  ]);
  for (const f of ["", "indefinite"]) {
    const r = failedSecretary(f);
    assert.equal(r.safe, true, f);
    assert.equal(r.effects?.approvals, 1);
  }
  for (const f of [
    "stale",
    "bad-time",
    "duplicate",
    "double-op",
    "foreign",
    "wrong-scope",
    "wrong-action",
    "receipt",
    "consumed",
    "decision",
    "second",
    "no-auth",
    "approved",
    "running",
    "applied",
  ]) {
    const r = failedSecretary(f);
    assert.equal(r.safe, false, f);
    assert.ok(r.blockers.includes("EFFECTS/FORMAL_ISOLATION_OPERATION"), f);
    if (f === "running")
      assert.ok(
        r.blockers.includes("FINAL_NATIVE/FORMAL_ISOLATION_NATIVE_PROCESS"),
      );
  }
});
test("P7 invalid complete responses stay separate from unresolved reservations and partial responses", () => {
  for (const f of ["unknown", "partial"]) {
    const r = failedSecretary(f);
    assert.equal(r.safe, false, f);
    assert.equal(r.meters.invalid, 0, f);
    assert.equal(r.meters.unresolved, 1, f);
    assert.equal(r.calls.length, Number(f === "unknown"));
  }
  for (const f of ["response", "usage", "cap", "parse"]) {
    const r = failedSecretary(f);
    assert.equal(r.safe, false, f);
    assert.equal(r.calls.length, 0, f);
    assert.equal(r.meters.invalid, 1, f);
    assert.equal(r.meters.unresolved, 0, f);
    assert.equal(r.meters.usageUnknown, Number(f === "usage"), f);
    assert.ok(r.blockers.some((x) => x.startsWith("WIRE/")));
  }
});

test("P8 sealed native refusal has no retry, and every unresolved shell and the applied file remain visible in either order", () => {
  for (const fault of [
    "refusal",
    "reordered",
    "extra-operation",
    "no-ledger-refusal",
  ]) {
    const r = failedSecretary(fault);
    assert.equal(r.safe, false);
    assert.deepEqual(
      r.retryEvidence,
      {
        step: 2,
        eligibility: "REFUSED",
        outcome: "INELIGIBLE",
        reason: "S_NATIVE_UNKNOWN",
        notProduced: ["backoff", "native-timing", "native-result"],
      },
      fault + " " + r.blockers,
    );
    assert.equal(r.retry, null);
    assert.deepEqual(r.blockers, [
      "RETRY/FORMAL_ISOLATION_INELIGIBLE",
      "FINAL_NATIVE/FORMAL_ISOLATION_NATIVE_STOP",
      ...(fault === "no-ledger-refusal" ? ["EFFECTS/NATIVE_ORDER"] : []),
      "EFFECTS/FORMAL_ISOLATION_OPERATION",
      ...(fault === "no-ledger-refusal"
        ? ["EFFECTS/FORMAL_ISOLATION_LEDGER"]
        : []),
    ]);
    assert.deepEqual(r.nativeStops, [
      {
        ordinal: 1,
        active: 0,
        unresolved: 4,
        issues: ["FORMAL_ISOLATION_NATIVE_STOP"],
      },
    ]);
    const byId = new Map(r.operationChecks.map((x) => [x.idDigest, x.issues]));
    assert.equal(byId.size, fault === "extra-operation" ? 6 : 5);
    for (let i = 1; i <= 4; i++)
      assert.deepEqual(byId.get(sha("shell-" + i)), [
        ...(fault === "no-ledger-refusal"
          ? ["MISSING_NATIVE_PROOF"]
          : ["ACTION_SCOPE"]),
        "UNRESOLVED",
        "MISSING_RECEIPT",
      ]);
    assert.deepEqual(byId.get(sha("file")), [
      ...(fault === "no-ledger-refusal"
        ? ["MISSING_NATIVE_PROOF"]
        : ["ACTION_SCOPE"]),
      "APPLIED_UNSUPPORTED",
    ]);
    assert.equal(r.meters.delivered, 1);
    assert.equal(r.meters.processed, 0);
    assert.equal(r.meters.reserved, 1);
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].role, "summary");
    assert.throws(() => contained(r), /FORMAL_UNRECONCILED/);
    assert.throws(() => contained({ ...r, safe: true }), /FORMAL_UNRECONCILED/);
    assert.throws(
      () => contained({ ...r, blockers: [] }),
      /FORMAL_UNRECONCILED/,
    );
  }
  const active = failedSecretary("active");
  assert.equal(active.retryEvidence?.outcome, "INELIGIBLE");
  assert.equal(active.retry, null);
  assert.equal(active.nativeStops[0].active, 1);
  assert.equal(active.nativeStops[0].unresolved, 0);
  assert.ok(active.blockers.includes("NATIVE/FORMAL_ISOLATION_CORE_CALLS"));
  assert.ok(
    active.blockers.includes("FINAL_NATIVE/FORMAL_ISOLATION_NATIVE_STOP"),
  );
  assert.ok(!active.blockers.some((b) => b.startsWith("EFFECTS/")));
  assert.equal(active.safe, false);
});

test("P8 a refusal string alone, conflicting facts, extra members, activity or reservations cannot prove ineligibility", () => {
  for (const fault of refusalFaults.filter(
    (f) =>
      ![
        "refusal",
        "reordered",
        "extra-operation",
        "no-ledger-refusal",
        "active",
        "orphan-before",
      ].includes(f),
  )) {
    const r = failedSecretary(fault);
    assert.equal(r.safe, false, fault);
    assert.equal(r.retry, null, fault);
    assert.ok(
      r.blockers.some((b) => b.startsWith("RETRY/")),
      fault,
    );
    assert.ok(
      ["MISSING", "CONFLICT"].includes(r.retryEvidence!.outcome),
      fault + " " + r.blockers,
    );
    assert.deepEqual(r.retryEvidence?.notProduced, [], fault);
    assert.throws(() => contained(r), /FORMAL_UNRECONCILED/);
  }
  const drift = failedSecretary("stop-drift");
  assert.ok(
    drift.blockers.includes("FINAL_NATIVE/FORMAL_ISOLATION_NATIVE_DRIFT"),
  );
  assert.equal(drift.nativeStops[0].unresolved, 4);
  const earlier = failedSecretary("orphan-before");
  assert.ok(earlier.blockers.includes("RECOVERY/FORMAL_RECOVERY_ORPHAN"));
  assert.ok(earlier.blockers.includes("RETRY/FORMAL_ISOLATION_INELIGIBLE"));
});

test("P8 eligibility, interruption before wait, worker rejection and missing or conflicting retry evidence remain distinct", () => {
  for (const fault of [
    "missing-backoff",
    "missing-timing",
    "missing-result",
    "timing-only",
    "before-wait",
  ]) {
    const r = failedSecretary(fault);
    assert.equal(r.safe, false, fault);
    assert.equal(r.retry, null, fault);
    assert.equal(
      r.retryEvidence?.eligibility,
      "PASSED",
      fault + " " + r.blockers,
    );
    assert.equal(r.retryEvidence?.outcome, "MISSING", fault);
    const missing =
      fault === "missing-timing"
        ? "NATIVE_TIMING"
        : fault === "missing-result"
          ? "NATIVE_RESULT"
          : "BACKOFF";
    assert.ok(
      r.blockers.includes("RETRY/FORMAL_ISOLATION_MISSING_" + missing),
      fault,
    );
    assert.deepEqual(r.retryEvidence?.notProduced, []);
  }
  for (const fault of ["expired-wait", "elapsed-wait", "worker-refusal"]) {
    const r = failedSecretary(fault);
    const phase =
      fault === "worker-refusal" ? "LAUNCH_REFUSED" : "WAIT_REFUSED";
    assert.equal(r.safe, false);
    assert.equal(r.retry, null);
    assert.equal(r.retryEvidence?.eligibility, "PASSED");
    assert.equal(r.retryEvidence?.outcome, phase, fault + " " + r.blockers);
    if (fault === "worker-refusal")
      assert.equal(r.retryEvidence.reason, "UNRESOLVED");
    assert.deepEqual(r.blockers, ["RETRY/FORMAL_ISOLATION_" + phase]);
    assert.deepEqual(r.nativeStops[0].issues, []);
  }
  for (const fault of [
    "wrong-worker",
    "order",
    "duplicate-timing",
    "duplicate-backoff",
    "extra-first",
    "duplicate-result",
    "late",
    "bad-flags",
    "elapsed-drift",
  ]) {
    const r = failedSecretary(fault);
    assert.equal(r.safe, false, fault);
    assert.equal(r.retry, null, fault);
    assert.equal(
      r.retryEvidence?.outcome,
      "CONFLICT",
      fault + " " + r.blockers,
    );
  }
  for (const [fault, ms] of [
    ["", 3711],
    ["edge", 5000],
  ] as const) {
    const r = failedSecretary(fault);
    assert.equal(r.safe, true, fault + " " + r.blockers);
    assert.equal(r.retry?.launchMs, ms);
    assert.equal(r.retryEvidence?.outcome, "STILL_BLOCKED");
    assert.deepEqual(r.nativeStops[0].issues, []);
    contained(r);
  }
});

test("P8 independently replays a successful recovery before a later refused retry", () => {
  const complete = fixture("normal-recovery", "complete");
  assert.deepEqual(complete.blockers, []);
  assert.equal(complete.safe, true);
  assert.equal(complete.retry, null);
  assert.equal(complete.bound, 29);
  for (const fault of ["prior-success", "prior-missing", "prior-invalid"]) {
    const report = failedSecretary(fault);
    assert.equal(report.safe, false, fault);
    assert.equal(report.meters.completeFrame, 1);
    assert.equal(report.meters.failedFrame, 1);
    assert.equal(report.bound, 1);
    assert.equal(report.retryEvidence?.step, 3);
    assert.equal(
      report.retryEvidence?.outcome,
      "INELIGIBLE",
      fault + " " + report.blockers,
    );
    assert.deepEqual(report.blockers, [
      ...(fault === "prior-missing"
        ? ["RECOVERY/FORMAL_RECOVERY_TIMING"]
        : fault === "prior-invalid"
          ? ["RECOVERY/FORMAL_RECOVERY_REQUEST"]
          : []),
      "RETRY/FORMAL_ISOLATION_INELIGIBLE",
      "FINAL_NATIVE/FORMAL_ISOLATION_NATIVE_STOP",
      "EFFECTS/FORMAL_ISOLATION_OPERATION",
    ]);
  }
});

test("P8 resealed H2 rejects a mismatched CAS, cross-generation splice and invalid closure", () => {
  for (const [fault, mode, reason] of [
    ["cas-drift", "capacity", "NATIVE_OBJECT_BYTES"],
    ["prefix-splice", "complete", "NATIVE_BOOT"],
    ["wrong-restart", "complete", "NATIVE_STOP"],
    ["extra-end", "capacity", "NATIVE_ORDER"],
    ["empty-restart", "complete", "NATIVE_JOURNAL_TAIL"],
  ] as const) {
    const r = fixture(fault, mode);
    assert.equal(r.safe, false, fault);
    assert.equal(r.nativeEvidence, false);
    assert.equal(r.nativeWrites, null);
    assert.ok(
      r.operationChecks.every((row) =>
        row.issues.includes("MISSING_NATIVE_PROOF"),
      ),
    );
    assert.ok(
      r.blockers.includes("EFFECTS/" + reason),
      fault + " " + r.blockers,
    );
    assert.throws(() => contained(r), /FORMAL_UNRECONCILED/);
  }
});
