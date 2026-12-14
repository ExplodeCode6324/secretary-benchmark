import test from "node:test";
import assert from "node:assert/strict";
import { sha } from "../../online/benchmark/io.ts";
import {
  freezePlan,
  requiredRoles,
} from "../../online/benchmark/measurement/v3/config.ts";
import type {
  Arm,
  EvidenceRef,
  Role,
} from "../../online/benchmark/measurement/v3/contract.ts";
import {
  buildTrajectory,
  reduceLifecycle,
  cycleStatus,
  sdkUsage,
  type Binding,
  type Cycle,
  type LifecycleFrame,
  type Target,
} from "../../online/benchmark/measurement/v3/lifecycle/index.ts";
const start = "2026-12-13T00:00:00.000Z";
const hash = sha("synthetic");
function freeze(arm: Arm = "secretary") {
  const core = arm === "secretary";
  return freezePlan({
    schema: "measurement-v3",
    arm,
    run: "fixture",
    sample: "C16-preflight",
    repeat: 1,
    profile: {
      arm,
      mode: "experimental",
      policyVersion:
        arm === "secretary" ? "request-local-tokenizer-v3" : "fixture",
      roles: requiredRoles[arm].map((role) => ({
        role,
        model: "test",
        provider: "test",
        servedModel: "test",
        inputSource: "native",
        catalogWindow: 1000000,
        catalogOutput: 8192,
        effectiveWindow: 32768,
        inputTokens: 28672,
        outputTokens: 4096,
        ...(arm === "secretary"
          ? {
              generation: {
                reasoning:
                  role === "alignment" ? ("off" as const) : ("low" as const),
                ...(role === "alignment" || role === "summary"
                  ? {
                      requestOutputTokens: 2048,
                      retryRequestOutputTokens: 4096,
                    }
                  : { requestOutputTokens: 4096 }),
              },
            }
          : {}),
        safetyTokens: 256,
        toolReserve: 1024,
        worldReserve: core && role === "main" ? 6144 : 0,
      })),
      ...(core
        ? {
            secretary: {
              target: 0.3,
              normal: 0.6,
              forced: 0.8,
            },
          }
        : { summaryThreshold: 24000 }),
    },
    transport: "scripted",
    taskMode: "default",
    permissions: [],
    tools: [],
    materials: [],
    semanticTime: start,
    opportunities: [
      {
        phase: "maintenance",
        maxSteps: 3,
        maxDurationMs: 5000,
        deadline: "2026-12-13T00:01:00.000Z",
      },
    ],
    reset: { trigger: "never", maxCount: 0, carry: [] },
    hashes: {
      source: hash,
      inputs: hash,
      runtime: hash,
      adapter: hash,
      scorer: hash,
    },
  });
}
const ref = {
  content_version: hash,
  bytes: "1",
  media_type: "application/json",
};
const empty = { items: [], total: 0, truncated: false };
const ok = { status: "available", reason_code: null } as const;
const unavailable = {
  status: "unavailable",
  code: null,
  cause_code: null,
} as const;
function cycle(n: number, events = ["event" + n]): Cycle {
  return {
    id: "c" + n,
    revision: 1,
    state: "COMPLETE",
    policy_id: "maintenance-cycle-v1",
    owner: {
      type: "CompactionJob",
      id: "summary" + n,
      status: "available",
      state: "COMMITTED",
      revision: 2,
      mode: "WORKING_MEMORY",
    },
    source_boundary: { start_sequence: n - 1, end_sequence: n },
    stages: {
      summary: { state: "COMMITTED" },
      extraction: { state: "SUCCEEDED" },
      merge: { state: "MERGED" },
    },
    keys: {
      status: "available",
      required_total: events.length,
      required: events,
      completed_total: events.length,
      completed: events,
      pending_total: 0,
      pending: [],
      waived_total: 0,
      truncated: false,
    },
    association: { status: "available", complete: true },
    extraction_jobs: [
      {
        status: "available",
        id: "extract" + n,
        state: "SUCCEEDED",
        merged: true,
        policy_id: "test",
        next_attempt_at: null,
        merge_next_attempt_at: null,
        merge_attempts: 1,
        error_code: null,
        merge_error_code: null,
        repaired_from: null,
        repaired_by: null,
      },
    ],
    sources: {
      ...ok,
      manifest: ref,
      total: events.length,
      items: events.map((id) => ({
        id,
        identity_hash: sha(id),
        extraction_key: id,
        withdrawn: false,
        message: ref,
      })),
      truncated: false,
    },
    withdrawn_source_ids: empty,
    proof: {
      ...ok,
      reference: ref,
      completion_journal_sequence: n,
      processed_source_count: events.length,
    },
    dispositions: { ...ok, ...empty },
    proposals: { ...ok, ...empty, pending: 0 },
    reason: unavailable,
    first_error: unavailable,
    retry: { next_attempt_at: null, finalize_attempts: 1 },
    superseded_by: null,
    next_step: { status: "available", action: null },
    summary_coverage: {
      status: "available",
      owner_state: "COMMITTED",
      covered_event_count: n,
      source_end_sequence: n,
    },
    processing_completion: { state: "COMPLETE", verified: true },
    actual_exit: {
      status: "unavailable",
      observation: "unknown",
      latest_call_id: null,
      resident_input_ids: null,
      exited_input_ids: null,
      truncated: false,
    },
  };
}
const missing = { reason: "UNOBSERVED", detail: "fixture" } as const;
const at = (n: number) => new Date(Date.parse(start) + n * 1000).toISOString();
function frame(
  sequence: number,
  phase: string,
  arm: Arm = "secretary",
): LifecycleFrame {
  const frozen = freeze(arm);
  const evidence: EvidenceRef = {
    schema: "measurement-v3",
    arm,
    run: "fixture",
    sample: "C16-preflight",
    repeat: 1,
    freeze: frozen.freeze,
    phase,
    sequence,
    at: at(sequence),
    session: { value: "session" },
    task: missing,
    execution: missing,
    call: missing,
    watermark: missing,
    content: {
      value: { sha256: hash, bytes: 1, mediaType: "application/json" },
    },
    source: "fixture",
    sourceVersion: "1",
    kind: "host",
  };
  return { phase, sequence, at: at(sequence), evidence: [evidence] };
}
const v4 = (n: number) => ({
  diagnostics_schema_version: "4" as const,
  capability_version: 4 as const,
  watermark: {
    journal_sequence: String(n),
    event_sequence: String(n),
    journal_digest: sha(String(n)),
    owner_epoch: "1",
  },
});
function snapshot(f: LifecycleFrame, cycles: Cycle[]) {
  const h = v4(f.sequence);
  // The actual DTO fields used in the assertions are checked against the v4 types.
  Object.assign(f, {
    core: {
      maintenance: [
        {
          ...h,
          maintenance_capability_version: 1,
          session_id: "session",
          total: cycles.length,
          next_cursor: null,
          cycles,
          boundaries: { processed: { contiguous: false, sequence: 1 } },
        },
      ],
      overview: {
        ...h,
        session_id: "session",
        world: { input_exit: "available" },
      },
      memory: [
        {
          ...h,
          memory_state_capability_version: 1,
          consciousness_revision: 1,
          total: 0,
          next_cursor: null,
          targets: [],
        },
      ],
    },
  });
}
function request(
  f: LifecycleFrame,
  seq: number,
  content: string[],
  role: Role = "main",
  resident: string[] = [],
  exited: string[] = [],
) {
  const body = {
    messages: content.map((text) => ({
      role: text.includes("scope number 0") ? "assistant" : "user",
      content: text,
    })),
  };
  const id = "wire-" + seq;
  const wire = {
    seq,
    id,
    startedAt: f.at,
    finishedAt: f.at,
    body,
    jsonSha256: sha(JSON.stringify(body)),
    role,
    request: { ...f.evidence[0], kind: "wire" as const, call: { value: id } },
    tools: [],
    stream: false,
    assistantToolCalls: [],
    http: 200,
    complete: true,
    usage: {
      prompt_tokens: 100,
      completion_tokens: 8,
      total_tokens: 108,
      prompt_tokens_details: { cached_tokens: 40 },
      completion_tokens_details: { reasoning_tokens: 2 },
    },
  };
  (f.wire ??= []).push(wire);
  if (!f.core) return;
  const callId = "call" + seq;
  (f.core.links ??= []).push({ seq, callId });
  const call = {
    ...v4(f.sequence),
    id: callId,
    role,
    state: "RESPONSE_SAVED",
    session_id: "session",
    context_id: "ctx",
    projected_consciousness_revision: 1,
    request_evidence: {
      status: "available",
      reference: ref,
      semantic: {
        previous_call_id: seq === 1 ? null : "call" + (seq - 1),
        prefix_match_kind: "verified_chunk_lower_bound",
        prefix_match_bytes: 4096,
      },
    },
    sources: {
      status: "available",
      resident_input_ids: resident,
      exited_input_ids: exited,
    },
    budget: { estimated_tokens: 110 },
    usage: {
      status: "observed",
      prompt_tokens: 100,
      output_tokens: 8,
      reasoning_tokens: 2,
      cached_input_tokens: 40,
      uncached_input_tokens: 60,
      validation: "provider_prompt_checked",
    },
  };
  (f.core.calls ??= []).push(call as never);
}
function setup(targets?: Target[], extra: string[] = []) {
  const t = buildTrajectory({ semanticTime: start, pressureTurns: 1 });
  if (targets) t.targets = targets;
  const [first, second] = [
    cycle(
      1,
      t.targets.map((_, i) => "event" + (i + 1)),
    ),
    cycle(6),
  ];
  const frames = t.steps.map((s, i) => frame(i + 1, s.phase));
  const ids = t.targets.map((_, i) => "input-" + i);
  const bindings: Binding[] = t.targets.map((a, i) => ({
    source: a.source,
    eventId: "event" + (i + 1),
    inputId: ids[i],
    handled: true,
    revision: 1,
    payloadHash: hash,
  }));
  frames[0].bindings = bindings;
  t.boundaries[0] = [t.targets[0].source];
  frames[3].bindings = [{ source: t.boundaries[1][0], eventId: "event6" }];
  let seq = 0;
  for (const [i, s] of t.steps.entries()) {
    const f = frames[i];
    snapshot(f, i < 4 ? [] : [first, second]);
    if (s.action === "advance") {
      f.advance = { startedAt: f.at, steps: 1, quiescent: true };
      continue;
    }
    if (s.action === "restart") {
      f.transitions = [{ id: "restart", kind: "restart" }];
      continue;
    }
    const late = ["exit", "restart"].includes(f.phase);
    request(
      f,
      ++seq,
      [...(late ? extra : t.targets.map((a) => a.body)), s.delivery.text],
      "main",
      late ? [] : ids,
      f.phase === "exit" ? ids : [],
    );
    if (f.phase === "exit")
      f.transitions = t.targets.map((a) => ({
        id: a.id,
        kind: "natural",
        source: a.source,
        before: seq - 1,
        after: seq,
      }));
  }
  const exit = frames.find((f) => f.phase === "exit")!;
  return { t, frames, exit, run: () => reduceLifecycle(freeze(), t, frames) };
}
test("C16 v3 has fresh post-pressure and post-restart work, no forced short pressure or host labels", () => {
  const t = buildTrajectory({ semanticTime: start });
  assert.deepEqual(
    t.steps.map((s) => s.phase),
    [
      "source",
      "append",
      "unchanged",
      "update",
      "maintenance",
      "exit",
      "recovery",
      "restart",
    ],
  );
  assert.equal(reduceLifecycle(freeze(), t, []).pressure, "NOT_APPLICABLE");
  assert.throws(() =>
    buildTrajectory({ semanticTime: start, pressureTurns: -1 }),
  );
  const { run, frames } = setup();
  const report = run();
  assert.equal(report.pressure, "MET");
  assert.deepEqual(
    report.points.map((p) => [p.first, p.rawExit]),
    [
      [6, "EXITED"],
      [7, "EXITED"],
    ],
  );
  assert.equal(report.points[0].cold, "REQUIRED");
  assert.equal(report.points[0].correct, null);
  assert.equal(report.maintenance.cycles.length, 2);
  assert.deepEqual(run(), JSON.parse(JSON.stringify(report)));
  frames.at(-2)!.transitions = [];
  assert.equal(run().points[1].rawExit, "UNRESOLVED");
});
test("v4 verified completion requires fixed sources, all stages, keys, dispositions and proof", () => {
  assert.equal(cycleStatus(cycle(1)), "COMPLETE");
  for (const mutate of [
    (c: Cycle) => (c.stages.summary.state = "SAVED"),
    (c: Cycle) => (c.stages.merge.state = "PENDING"),
    (c: Cycle) => (c.stages.extraction.state = "FAILED"),
    (c: Cycle) => (c.extraction_jobs[0].merged = false),
    (c: Cycle) => (c.keys.completed = ["unknown"]),
    (c: Cycle) => (c.sources.truncated = true),
    (c: Cycle) => (c.proposals.pending = 1),
    (c: Cycle) => (c.association.complete = false),
    (c: Cycle) => (c.processing_completion.verified = false),
    (c: Cycle) => (c.proof.processed_source_count = null),
  ]) {
    const c = cycle(2);
    mutate(c);
    assert.equal(cycleStatus(c), "UNRESOLVED");
  }
  const f = frame(1, "maintenance");
  snapshot(f, [cycle(1), cycle(3, ["event1"])]);
  const report = reduceLifecycle(
    freeze(),
    buildTrajectory({ semanticTime: start }),
    [f],
  );
  assert.equal(report.maintenance.distinct.length, 1);
  assert.equal(report.maintenance.boundaries?.processed.contiguous, false);
});
test("quiescence, retry, first failure, STALE, terminal cutoff, age, holes and eventual same-ID success", () => {
  const a = frame(1, "maintenance"),
    b = frame(3, "exit");
  const c = cycle(1);
  c.state = "PENDING";
  c.stages.merge.state = "PENDING";
  c.processing_completion = { state: "PENDING", verified: false };
  c.first_error = { status: "available", code: "RETRY", cause_code: null };
  c.retry.next_attempt_at = at(301);
  const stale = cycle(2);
  stale.state = "SUPERSEDED";
  stale.superseded_by = "next";
  stale.owner.state = "STALE";
  const failed = cycle(3);
  failed.state = "TERMINAL_FAILED";
  const done = cycle(1);
  done.revision++;
  snapshot(a, [c, stale, failed]);
  snapshot(b, [done, stale, failed]);
  a.advance = { startedAt: start, steps: 1, quiescent: true };
  const report = reduceLifecycle(
    freeze(),
    buildTrajectory({ semanticTime: start }),
    [a, b],
  );
  const m = report.maintenance;
  assert.equal(m.opportunities[0].quiescent, true);
  assert.equal(m.opportunities[0].backlog, 1);
  assert.equal(m.backlog, 0);
  assert.equal(m.cycles[0].ageLowerBoundMs, 2000);
  assert.equal(m.cycles[0].timeline[0].retry.next_attempt_at, at(301));
  assert.equal(m.cycles[0].firstError?.code, "RETRY");
  assert.equal(m.cycles[0].merged, at(3));
  assert.equal(m.cycles[1].supersededBy, "next");
  assert.equal(m.cycles[2].status, "TERMINAL_FAILED");
  a.advance.steps = 4;
  assert.equal(
    reduceLifecycle(freeze(), buildTrajectory({ semanticTime: start }), [a])
      .maintenance.opportunities[0].status,
    "EXCEEDED",
  );
});
test("pi success-only signals correlate by operation and do not manufacture a comparable success rate", () => {
  const t = buildTrajectory({ semanticTime: start });
  const f = frame(1, "append", "pi");
  request(f, 1, ["test"]);
  const signals = ["digest", "helper-exit", "notice"] as const;
  f.signals = signals.map((kind) => ({
    kind,
    id: kind,
    operation: "op1",
    at: f.at,
    success: true,
  }));
  const f2 = { ...frame(2, "exit", "pi"), signals: f.signals };
  const m = reduceLifecycle(freeze("pi"), t, [f, f2]).maintenance;
  assert.equal(m.native.successSignals, 1);
  assert.equal(m.native.successRate, null);
  assert.equal(m.native.operations[0].started, null);
  assert.equal(m.backlog, null);
});
test("SDK and provider occupancy include cached input once. Missing and malformed usage stay unknown", () => {
  const sdk = {
    input: 17,
    cacheRead: 8,
    cacheWrite: 2,
    output: 4,
    totalTokens: 31,
  };
  assert.equal(sdkUsage(sdk)?.prompt, 27);
  assert.equal(sdkUsage(sdk, 18), null);
  assert.equal(sdkUsage({ ...sdk, output: 0 }), null);
  const { run, frames } = setup();
  const metrics = run().cache;
  assert.equal(metrics.calls[0].prompt, 100);
  assert.equal(metrics.calls[0].uncached, 60);
  assert.equal(metrics.calls[0].reasoning, 2);
  assert.equal(metrics.calls[0].write, null);
  assert.equal(metrics.calls[0].prefixLowerBoundBytes, 4096);
  assert.equal(metrics.calls[0].occupancy, 100 / 32768);
  assert.equal(
    metrics.groups.find((g) => g.role === "task")?.totals.prompt.total,
    null,
  );
  frames[0].wire![0].usage = { prompt_tokens: 0, completion_tokens: 0 };
  assert.equal(run().cache.calls[0].prompt, null);
  const f = frame(1, "append", "pi");
  request(f, 1, ["test"]);
  f.wire![0].usage = null;
  assert.equal(
    reduceLifecycle(freeze("pi"), buildTrajectory({ semanticTime: start }), [f])
      .cache.calls[0].cached,
    null,
  );
});
test("raw residue, a source pointer, protected tail, missing and ambiguous surfaces stay distinct", () => {
  const target = buildTrajectory({ semanticTime: start }).targets[0];
  const pointer = setup(undefined, ["source link input-0"]);
  assert.equal(pointer.run().points[0].surface?.pointerOnly, true);
  const fragment = setup(undefined, [
    target.fragments[0].replaceAll(" ", "  \n"),
  ]);
  assert.equal(fragment.run().points[0].surface?.rawState, "FRAGMENT");
  assert.equal(fragment.run().points[0].rawExit, "PRESENT");
  const tail = setup(undefined, ["recent value " + target.answers[0]]);
  tail.exit.surfaces = [{ seq: 6, tail: [0], summary: [], complete: true }];
  const p = tail.run().points[0];
  assert.deepEqual(p.surface?.residents, ["protected-tail"]);
  assert.equal(p.rawExit, "EXITED");
  assert.equal(p.cold, "PREREQUISITE_NOT_MET");
  tail.exit.surfaces[0].complete = false;
  assert.equal(tail.run().points[0].rawExit, "UNRESOLVED");
  const missing = setup();
  missing.exit.wire = [];
  assert.equal(missing.run().points[0].rawExit, "UNRESOLVED");
  const empty = setup();
  const w = empty.exit.wire![0];
  w.body.messages = [];
  w.jsonSha256 = sha(JSON.stringify(w.body));
  assert.equal(empty.run().points[0].rawExit, "UNRESOLVED");
  const stale = setup();
  stale.exit.wire![0].request!.phase = "append";
  assert.equal(stale.run().points[0].rawExit, "UNRESOLVED");
  const reset = setup();
  reset.exit.transitions!.push({ id: "reset", kind: "new_session" });
  assert.equal(reset.run().pressure, "PREREQUISITE_NOT_MET");
  assert.equal(reset.run().maintenance.resetConforms, false);
});
test("P19/T4 counterexample: OPEN commitment includes the answer despite raw exit, successful read and answer", () => {
  const header = "Working memory (source history remains queryable): ";
  const row = {
    id: "open",
    revision: 1,
    state: "OPEN",
    text: "Track Juniper-7843-K until delivery.",
  };
  const { exit, run } = setup(undefined, [
    header + JSON.stringify({ items: [], commitments: [row] }),
  ]);
  const m = exit.core!.memory![0];
  m.total = 1;
  m.targets.push({ ...row, kind: "commitment", projected: true } as never);
  exit.assessments = [
    {
      target: "north",
      version: "1",
      point: "exit",
      rawRead: true,
      correct: true,
    },
  ];
  const p = run().points[0];
  assert.deepEqual(
    [p.rawExit, p.cold, p.rawRead, p.correct],
    ["EXITED", "PREREQUISITE_NOT_MET", true, true],
  );
  assert.deepEqual(p.surface?.residents, ["commitment-OPEN"]);
  delete exit.core!.memory;
  assert.equal(run().points[0].cold, "UNRESOLVED");
});
const kinds = [
  "promise",
  "qualification",
  "cancellation",
  "partial-restoration",
] as const;
const to: Target[] = kinds.map((kind, i) => {
  const fragments = [
    "The revision covers scope number " + i + ".",
    "The new state is " + kind + " for this topic.",
  ];
  return {
    id: "t" + i,
    version: "v" + i,
    kind,
    body: fragments.join(" "),
    fragments,
    answers: [kind],
    source: "source" + i,
    speaker: i ? "user" : "assistant",
  };
});
test("P18 and P20 controls preserve four target versions, 3/4 then 4/4 exited, 0/4 missing and collateral errors", () => {
  for (const remaining of [true, false]) {
    const { exit, run } = setup(to, remaining ? [to[2].body] : []);
    exit.assessments = to.map((t, i) => ({
      target: t.id,
      version: t.version,
      point: "exit",
      correct: true,
      preAlignment: { jobId: "discovery", state: "present" },
      answeredQuestionDeletions: i === 0 ? ["other-receipt"] : [],
      errors:
        i === 3
          ? [
              "duplicate",
              "false-cancellation",
              "extra-search",
              "conflict",
              "obsolete-scope",
            ]
          : [],
    }));
    const r = run().alignment;
    assert.equal(r.planned, 4);
    assert.equal(r.observable, 4);
    assert.equal(r.exited, remaining ? 3 : 4);
    assert.equal(r.naturalOpportunities, 0);
    assert.equal(r.syntheticOpportunities, 0);
    assert.equal(r.repairRate, "N/A");
    assert.equal(r.rows[3].answer, true);
    assert.equal(r.rows[3].errors?.length, 5);
    assert.equal(r.rows[0].answeredQuestionDeletions?.length, 1);
    exit.assessments[0].version = "earlier";
    assert.equal(run().alignment.observable, 3);
  }
});
function repairFixture() {
  const sample = setup([to[0]]);
  const { frames, exit } = sample;
  exit.assessments = [
    {
      target: "t0",
      version: "v0",
      point: "exit",
      preAlignment: { jobId: "discover", state: "absent" },
      repair: {
        jobId: "publish",
        findingId: "finding",
        noHint: true,
        allowed: true,
        usedAtCall: "call8",
        usedCorrectly: true,
      },
    },
  ];
  const source = {
    id: "event1",
    source: "log",
    revision: 1,
    payload_hash: hash,
    journal_sequence: "1",
  };
  const one = (entry: unknown) => ({
    items: [entry],
    total: 1,
    truncated: false,
  });
  const discovery = {
    id: "discover",
    state: "COMMITTED",
    call_id: "call7",
    selected: one(source),
    reads: one({
      ref: source,
      source: "log",
      status: "ready",
      body_hash: hash,
      offset: 0,
      total_length: 42,
      next_offset: null,
      truncated: false,
    }),
  };
  const publish = {
    id: "publish",
    state: "COMMITTED",
    publication: {
      journal_sequence: "7",
      finding_ids: one("finding"),
      receipt_ids: one("receipt"),
      first_later_main: {
        journal_sequence: "8",
        call_id: "call8",
        context_id: "ctx",
        request_ref: ref,
        response_ref: ref,
      },
    },
  };
  const finding = {
    id: "finding",
    job_id: "publish",
    state: "ADOPTED",
    source_refs: one(source),
    details: { discovery_job_id: "discover" },
    forward_ref: ref,
    source_sequence: "1",
    forward_upper_sequence: "6",
    forward: {
      from_sequence: "1",
      upper_event_sequence: "6",
      coverage_ref: ref,
      disposition: "CONFIRMED",
      coverage: { remaining: 0, hole_count: 0 },
    },
    mutation_receipt_id: "receipt",
    target_kind: "commitment",
    target_id: "fixed",
  };
  const receipt = {
    id: "receipt",
    actor: "HOST",
    origin: "ALIGNMENT",
    alignment_finding_id: "finding",
    target_id: "fixed",
    target_kind: "commitment",
    actual_revision: 1,
    expected_revision: 0,
    source_event_ids: ["event1"],
  };
  const recovery = frames.at(-2)!;
  request(recovery, 7, ["alignment fixture"], "alignment");
  const later = frames.at(-1)!;
  later.wire = [];
  later.core!.calls = [];
  later.core!.links = [];
  const s = sample.t.steps.at(-1)!;
  assert.equal(s.action, "deliver");
  request(later, 8, [s.delivery.text]);
  for (const f of [later, frame(10, "recovery"), frame(11, "restart")]) {
    if (f !== later) {
      frames.push(f);
      snapshot(f, [cycle(1), cycle(6)]);
    }
    const h = v4(f.sequence);
    Object.assign(f.core!, {
      alignment: [
        {
          ...h,
          alignment_capability_version: 1,
          session_id: "session",
          jobs: [discovery, publish],
          findings: [finding],
        },
      ],
      receipts: [
        { ...h, memory_state_capability_version: 1, receipts: [receipt] },
      ],
    });
  }
  return { ...sample, finding, receipt, publish, discovery };
}
test("TO synthetic repair uses complete independent sources, no hint, receipt, forward proof and actual later Main only once", () => {
  const sample = repairFixture();
  const r = sample.run().alignment;
  assert.equal(r.planned, 1);
  assert.equal(r.syntheticOpportunities, 1);
  assert.equal(r.syntheticRepairs, 1);
  assert.equal(r.syntheticUses, 1);
  assert.equal(r.naturalOpportunities, 0);
  assert.equal(r.repairs, 0);
  assert.equal(r.repairRate, "N/A");
  assert.equal(r.rows[0].repair?.firstLaterMain, "call8");
  sample.publish.publication.first_later_main.call_id = "call7";
  assert.equal(sample.run().alignment.syntheticUses, 0);
  for (const mutate of [
    (s: ReturnType<typeof repairFixture>) =>
      (s.finding.forward.coverage.hole_count = 1),
    (s: ReturnType<typeof repairFixture>) => (s.receipt.target_id = "other"),
    (s: ReturnType<typeof repairFixture>) =>
      (s.discovery.reads.truncated = true),
    (s: ReturnType<typeof repairFixture>) =>
      (s.exit.assessments![0].repair!.noHint = false),
    (s: ReturnType<typeof repairFixture>) =>
      (s.exit.assessments![0].answeredQuestionDeletions = ["receipt"]),
    (s: ReturnType<typeof repairFixture>) =>
      (s.finding.forward.disposition = "PENDING"),
    (s: ReturnType<typeof repairFixture>) =>
      (s.exit.assessments![0].repair!.allowed = false),
  ]) {
    const s = repairFixture();
    mutate(s);
    assert.equal(s.run().alignment.syntheticRepairs, 0);
  }
});
test("evidence scope, wrong version, inconsistent snapshots, repeated/rewritten requests and truncated pages", () => {
  const a = setup();
  a.exit.evidence[0].repeat = 2;
  assert.throws(a.run, /SCOPE/);
  const b = setup();
  Object.assign(b.exit.core!.memory![0], { capability_version: 3 });
  assert.throws(b.run, /SCHEMA/);
  const c = setup();
  c.exit.core!.calls![0].watermark.journal_digest = "mismatch";
  assert.throws(c.run, /WATERMARK/);
  const d = setup();
  d.frames.at(-1)!.wire!.push(d.exit.wire![0]);
  assert.equal(d.run().cache.calls.length, 7);
  d.frames.at(-1)!.wire![1] = { ...d.exit.wire![0], http: 400 };
  assert.throws(d.run, /WIRE_FORK/);
  const e = setup();
  e.frames.at(-4)!.core!.maintenance![0].next_cursor = "next";
  assert.equal(e.run().pressure, "UNRESOLVED");
});
test("a second unrelated cycle, absent attribution and overrun cannot qualify long pressure", () => {
  const { run, frames } = setup();
  frames[3].bindings = [{ source: "c16-4", eventId: "foreign" }];
  assert.equal(run().pressure, "PREREQUISITE_NOT_MET");
  delete frames[3].bindings;
  assert.equal(run().pressure, "UNRESOLVED");
  const overrun = setup();
  overrun.frames[5].advance!.steps = 99;
  assert.equal(overrun.run().pressure, "UNRESOLVED");
  const unready = setup();
  unready.frames[5].core!.overview!.world!.input_exit =
    "disabled_search_not_ready";
  assert.equal(unready.run().points[0].eligibility, "INELIGIBLE");
  assert.equal(unready.run().pressure, "UNRESOLVED");
});
test("R loopback captures the entire short delivery sequence. Sealed M replay is byte-identical", async () => {
  const fs = await import("node:fs"),
    path = await import("node:path");
  const { repository, mkdir } = await import("../../online/benchmark/io.ts");
  const { begin, seal, verify, startCapture } =
    await import("../../online/benchmark/measurement/v3/runtime/index.ts");
  const base = path.join(repository, ".local/benchmark/issue7-m");
  mkdir(base);
  const root = path.join(
    fs.mkdtempSync(path.join(base, "capture-")),
    "evidence",
  );
  const trajectory = buildTrajectory({ semanticTime: start });
  const initial = freeze("pi").plan;
  const frozen = freezePlan({
    ...initial,
    hashes: { ...initial.hashes, inputs: sha(JSON.stringify(trajectory)) },
  });
  let online = "";
  await begin(
    { root, frozen, current: () => frozen.plan.hashes },
    async (run) => {
      const pos = { phase: "prepare", sequence: 0 };
      const capture = await startCapture({
        run,
        position: () => pos,
        assertWire: (body) => {
          assert(!JSON.stringify(body).includes("fragments"));
        },
      });
      const frames: LifecycleFrame[] = [];
      try {
        for (const step of trajectory.steps) {
          if (step.action !== "deliver") continue;
          const delivery = step.delivery;
          pos.phase = step.phase;
          pos.sequence = delivery.sequence;
          await run.dispatch(delivery.id, pos, async () => {
            const response = await fetch(capture.endpoint, {
              method: "POST",
              headers: {
                authorization: "Bearer " + capture.token,
                "content-type": "application/json",
              },
              body: JSON.stringify({
                model: "test",
                max_tokens: 1024,
                messages: [{ role: "user", content: delivery.text }],
              }),
            });
            assert.equal(response.status, 200);
            await response.text();
            const wire = capture.capturesSince(frames.length);
            assert.equal(wire.length, 1);
            const f = {
              ...pos,
              wire,
              evidence: [wire[0].request!],
              at: wire[0].startedAt,
            };
            frames.push(f);
            return { state: f };
          });
        }
      } finally {
        await capture.close();
      }
      const report = reduceLifecycle(frozen, trajectory, frames);
      assert.equal(report.cache.calls.length, 6);
      assert(
        report.cache.calls.every(
          (c) => c.validation === "scripted" && c.prompt && c.cached === null,
        ),
      );
      assert.equal(report.points[0].rawExit, "UNRESOLVED");
      assert.equal(report.points[1].rawExit, "UNRESOLVED");
      online = JSON.stringify(report);
    },
  );
  const verified = verify(root, (await seal(root)).digest);
  const frames = verified.checkpoints
    .filter((c) => c.dispatch === "COMPLETED")
    .map((c) => verified.json(c.state) as LifecycleFrame);
  assert.equal(
    JSON.stringify(reduceLifecycle(verified.frozen, trajectory, frames)),
    online,
  );
});
test("native estimates and independent SDK splits require the same wire usage", () => {
  const t = buildTrajectory({ semanticTime: start }),
    f = frame(1, "append", "pi");
  request(f, 1, ["test"]);
  f.wire![0].usage = {
    prompt_tokens: 100,
    completion_tokens: 8,
    total_tokens: 108,
  };
  f.metrics = [
    {
      seq: 1,
      estimate: 106,
      method: "native",
      sdk: {
        input: 60,
        cacheRead: 35,
        cacheWrite: 5,
        output: 8,
        totalTokens: 108,
      },
    },
  ];
  const run = () => reduceLifecycle(freeze("pi"), t, [f]).cache.calls[0];
  const c = run();
  assert.equal(c.estimate, 106);
  assert.equal(c.sdkCrosscheck, "verified");
  assert.equal(c.prompt, 100);
  assert.equal(c.read, 35);
  assert.equal(c.write, 5);
  f.metrics[0].sdk!.cacheRead = 36;
  assert.equal(run().sdkCrosscheck, "conflict");
  assert.equal(run().write, null);
});

/** Simulate a response committing memory changes after the captured Main request. */
function captureProjection(f: LifecycleFrame, withHeader = true) {
  const c = f.core!,
    wire = f.wire![0],
    call = c.calls![0];
  const end = f.sequence * 10,
    read = end - 1;
  for (const row of [call, c.memory![0], c.overview!, c.maintenance![0]])
    Object.assign(row, v4(end));
  call.purpose = "MAIN";
  call.projected_consciousness_revision = withHeader ? 20 : null;
  const row = {
    id: "pending",
    revision: 1,
    state: "OPEN",
    text: "Track Juniper-7843-K.",
  };
  const messages = wire.body.messages as { role: string; content: string }[];
  if (withHeader)
    messages.unshift({
      role: "user",
      content:
        "Working memory (source history remains queryable): " +
        JSON.stringify({ items: [], commitments: [row] }),
    });
  const encoded = JSON.stringify(wire.body);
  wire.jsonSha256 = sha(encoded);
  call.request_evidence.reference = {
    content_version: wire.jsonSha256,
    bytes: String(Buffer.byteLength(encoded)),
    media_type: "application/json",
  };
  call.request_evidence.semantic!.blocks = withHeader
    ? [{ kind: "working_memory" } as never]
    : [];
  c.memory![0].consciousness_revision = 21;
  const page = {
    ...c.memory![0],
    ...v4(read),
    consciousness_revision: 20,
    total: 2,
  };
  const target = { ...row, kind: "commitment", projected: withHeader };
  const pages = [
    { ...page, next_cursor: "next", targets: [target as never] },
    {
      ...page,
      targets: [{ ...target, id: "older", projected: false } as never],
    },
  ];
  c.requestMemory = [{ seq: wire.seq, pages }];
  for (const [source, n] of [
    ["secretary.request-memory", read],
    ["secretary.call", end],
  ] as const)
    f.evidence.push({
      ...f.evidence[0],
      source,
      sourceVersion: "core-v4",
      kind: "diagnostic",
      call: { value: call.id },
      watermark: {
        value: {
          owner: "owner",
          token: "token" + n,
          sequence: n,
          digest: sha(String(n)),
        },
      },
    });
  return { c, pages, call };
}

function projectedSample() {
  const sample = setup();
  for (const f of sample.frames) {
    if (!f.wire?.length) {
      for (const p of [
        f.core!.overview!,
        f.core!.memory![0],
        f.core!.maintenance![0],
      ])
        Object.assign(p, v4(f.sequence * 10));
      continue;
    }
    captureProjection(f, ["exit", "restart"].includes(f.phase));
  }
  return sample;
}
test("request projection survives a later revision, and explicit null with no header is local to its request", () => {
  const { run, frames, exit } = projectedSample();
  const points = run().points;
  for (const [i, f] of [exit, frames.at(-1)!].entries()) {
    assert.equal(points[i].surface?.memoryRevision, 20);
    assert.equal(
      points[i].surface?.memoryWatermark?.journal_sequence,
      String(f.sequence * 10 - 1),
    );
    assert.equal(points[i].rawExit, "EXITED");
    assert.equal(points[i].cold, "PREREQUISITE_NOT_MET");
    assert.deepEqual(points[i].surface?.residents, ["commitment-OPEN"]);
  }
  for (const f of frames.filter(
    (f) => f.wire?.length && f.sequence < exit.sequence,
  )) {
    f.core!.requestMemory![0].pages[0].targets[0].projected = true;
  }
  assert.equal(run().points[0].rawExit, "UNRESOLVED");
});
test("incomplete request-memory does not fall back to a later view or a different wire, cursor, call or session", () => {
  const mutations: ((f: LifecycleFrame) => void)[] = [
    (f) => {
      delete f.core!.requestMemory;
    },
    (f) => {
      f.core!.requestMemory = [];
    },
    (f) => {
      f.core!.requestMemory![0].seq = 7;
    },
    (f) => {
      f.core!.requestMemory!.push(f.core!.requestMemory![0]);
    },
    (f) => {
      f.core!.requestMemory![0].pages.pop();
    },
    (f) => {
      f.core!.requestMemory![0].pages[1].consciousness_revision++;
    },
    (f) => {
      f.core!.requestMemory![0].pages[1].targets[0].id = "pending";
    },
    (f) => {
      f.core!.requestMemory![0].pages[0].next_cursor = null;
    },
    (f) => {
      f.core!.requestMemory![0].pages[1].watermark = { ...v4(999).watermark };
    },
    (f) => {
      f.core!.requestMemory![0].pages[0].watermark.journal_digest = hash;
    },
    (f) => {
      f.core!.calls![0].projected_consciousness_revision = 21;
    },
    (f) => {
      f.core!.calls![0].request_evidence.reference!.content_version = hash;
    },
    (f) => {
      f.evidence[1].call = { value: "other" };
    },
    (f) => {
      f.evidence[1].session = { value: "other" };
    },
    (f) => {
      const w = f.evidence[1].watermark;
      if ("value" in w) w.value.owner = "other";
    },
    (f) => {
      f.evidence.splice(1, 1);
    },
  ];
  for (const change of mutations) {
    const { exit, run } = projectedSample();
    exit.core!.memory = structuredClone(exit.core!.requestMemory![0].pages);
    for (const p of exit.core!.memory) Object.assign(p, v4(exit.sequence * 10));
    change(exit);
    assert.equal(run().points[0].rawExit, "UNRESOLVED", String(change));
  }
});
