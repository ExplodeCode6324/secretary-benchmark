import {
  blind,
  grade,
  joint,
} from "../../online/benchmark/measurement/longmem/pair.ts";
import { directBody } from "../../online/benchmark/measurement/longmem/direct.ts";
import test from "node:test";
import assert from "node:assert/strict";
import type { PublicQuestion } from "../../online/benchmark/dataset.ts";
import {
  project,
  item,
  folder,
} from "../../online/benchmark/measurement/longmem/plan.ts";
import {
  labels,
  summarize,
  usage,
} from "../../online/benchmark/measurement/longmem/report.ts";
import {
  charges,
  aggregateCharges,
} from "../../online/benchmark/measurement/longmem/meter.ts";
import {
  finalReply,
  guardHistory,
  runId,
} from "../../online/benchmark/measurement/longmem/work.ts";
import {
  firstFault,
  classify,
  canContinue,
} from "../../online/benchmark/measurement/longmem/fault.ts";
import { finish } from "../../online/benchmark/measurement/formal/schedule/workload.ts";
import type { Frame } from "../../online/benchmark/measurement/v3/secretary/index.ts";
const q: PublicQuestion = {
  question_id: "ID_abs",
  question_type: "knowledge-update",
  question: "Which session?",
  question_date: "2023/05/01 (Mon) 01:02",
  answer: "GOLD_CANARY",
  answer_session_ids: ["SECRET_SOURCE"],
  haystack_dates: [
    "2023/05/05 (Fri) 15:07",
    "2023/05/01 (Mon) 01:02",
    "2023/04/01 (Sat) 14:03",
  ],
  haystack_sessions: [
    [{ role: "assistant", content: "a", has_answer: true }],
    [{ role: "user", content: "" }],
    [
      { role: "user", content: "c" },
      { role: "assistant", content: "d" },
    ],
  ],
};
test("source order, ties and future dates retained, no annotation or answer projection", () => {
  const { deliveries } = project(q);
  const row = item(q, 0);
  assert.equal(row.cutoff, "PUBLIC_FUTURE_SESSION");
  assert.deepEqual(row.conflicts, [0, 1]);
  assert.equal(row.abstention, true);
  assert.equal(row.type, "knowledge-update");
  assert.deepEqual(
    deliveries.map((d) => d.route),
    ["imported_note", "imported_note", "imported_note", "user_message"],
  );
  const history = deliveries.slice(0, -1);
  assert.deepEqual(
    history.map((d) => JSON.parse(d.text).time.raw),
    q.haystack_dates,
  );
  assert.deepEqual(
    history.flatMap((d) =>
      JSON.parse(d.text).turns.map((t: any) => [t.role, t.content]),
    ),
    [
      ["assistant", "a"],
      ["user", ""],
      ["user", "c"],
      ["assistant", "d"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(history), /Which session\?/);
  assert.doesNotMatch(
    JSON.stringify(deliveries),
    /has_answer|GOLD_CANARY|SECRET_SOURCE|ID_abs|knowledge-update/,
  );
  assert.match(deliveries.at(-1)!.text, /2023\/05\/01 \(Mon\) 01:02/);
  assert.throws(
    () =>
      project({
        ...q,
        haystack_sessions: [[{ role: "invalid", content: "a" }], [], []],
      }),
    /TURN/,
  );
});
test("future question rejected on history requests only", () => {
  const { deliveries } = project(q);
  const w = finish({
    semanticTime: deliveries.at(-1)!.declaredTime!,
    steps: deliveries.map((d) => ({
      action: "deliver",
      delivery: d,
      phase: d.kind,
    })),
    fixtures: [],
    items: [],
  });
  const guard = guardHistory(w, q.question);
  assert.throws(() => guard(4, { payload: { has_answer: true } }), /HOST_LEAK/);
  assert.throws(() => guard(2, { text: q.question }), /FUTURE/);
  guard(4, { text: q.question });
});
test("hypothesis is the completed answer on the probe loop only", () => {
  const message = {
    role: "assistant",
    source_kind: "assistant_response",
    persistence: "durable",
    outcome: "completed",
    truncated: false,
    incomplete: false,
  };
  const frame = {
    wire: [1, 2, 3].map((seq) => ({ seq, role: "main", complete: true })),
    core: {
      links: [1, 2, 3].map((seq) => ({ seq, callId: String(seq) })),
      calls: [
        { id: "1", loop_id: "probe" },
        { id: "2", loop_id: "probe" },
        { id: "3", loop_id: "other" },
      ],
    },
    messages: [
      { ...message, call_id: "1", text: "draft", outcome: "continued" },
      { ...message, call_id: "2", text: "final" },
      { ...message, call_id: "3", text: "wrong" },
    ],
  } as unknown as Frame;
  assert.equal(finalReply(frame), "final");
  frame.messages[1].truncated = true;
  assert.equal(finalReply(frame), null);
  frame.messages[1].truncated = false;
  frame.messages[1].outcome = "continued";
  assert.equal(finalReply(frame), null);
  assert.equal(finalReply({ ...frame, wire: [] }), null);
});
test("prediction binding rejects duplicates, mismatches and mixed judges", () => {
  const a = { question_id: "a", hypothesis: "no" },
    b = { question_id: "b", hypothesis: "yes" };
  const line = (p: typeof a, model = "test") =>
    JSON.stringify({ ...p, autoeval_label: { model, label: false } }) + "\n";
  const rows = [a, b];
  assert.deepEqual([...labels(line(a), rows).result], [["a", false]]);
  for (const text of [
    line(a) + line(a),
    line({ ...a, hypothesis: "other" }),
    line(a) + line(b, "other"),
    line({ ...a, question_id: "other" }),
  ])
    assert.throws(() => labels(text, rows), /LONGMEM_/);
});
test("missing and ungraded questions stay in denominator", () => {
  const common = {
    cutoff: null,
    type: "temporal-reasoning",
    abstention: false,
  };
  const rows = [
    { ...common, hypothesis: "a", label: true },
    { ...common, hypothesis: "b", label: false },
    { ...common, hypothesis: null, label: null },
    { ...common, hypothesis: "c", label: null },
  ];
  const r = summarize(rows);
  assert.equal(r.accuracyJudged, 0.5);
  assert.equal(r.coverage, 0.75);
  assert.equal(r.correctOverPlan, 0.25);
  assert.equal(r.missing, 1);
  assert.equal(r.unjudged, 1);
  assert.equal(summarize([]).accuracyJudged, null);
});
test("cash amount, list price, missing observations, latency are distinct", () => {
  const a = charges([
    { usage: { cost: 0, opencode: { list_cost: 0.01 } } },
    { usage: null },
  ]);
  const b = charges([{ usage: {} }]);
  assert.deepEqual(aggregateCharges([a, b]), {
    debit: { value: 0, reported: 1 },
    list: { value: 0.01, reported: 1 },
  });
  assert.equal(b.debit.value, null);
  assert.equal(usage([]).metered, 0);
});
test("one domain per ordinal, fail closed on unknown work", () => {
  assert.notEqual(runId("batch", 0), runId("batch", 1));
  assert.throws(() => folder("../"), /LONGMEM_BATCH/);
  assert.equal(canContinue("FORMAL_SECRETARY_RECOVERY_BLOCKED", false), true);
  assert.equal(canContinue("FORMAL_UNBOUND_DELIVERY", true), false);
  assert.equal(canContinue("FORMAL_QUOTA_BLOCKED", false), false);
  assert.equal(classify("NO_REPLY").source, "secretary");
  assert.equal(classify("FORMAL_HTTP_403").source, "infrastructure");
});

test("fault attribution prefers the matching original code and protects first failures", () => {
  const first = { reason: "FORMAL_RUNTIME_ERROR", digest: "a" };
  const end = { reason: "S_DELIVERY_ACK", digest: "a" };
  assert.equal(firstFault(first, end), "S_DELIVERY_ACK");
  assert.equal(firstFault(first, { ...end, digest: "other" }), first.reason);
  assert.equal(
    firstFault(first, { ...end, reason: "FORMAL_HOST_ERROR" }),
    first.reason,
  );
  assert.equal(firstFault(first, { ...end, reason: "H4_FUTURE" }), "H4_FUTURE");
  assert.equal(canContinue("H4_FUTURE", false), false);
  for (const fault of [
    "FORMAL_UNBOUND_DELIVERY",
    "FORMAL_MISSING_SNAPSHOT",
    "FORMAL_PROVIDER_OVERFLOW",
  ]) {
    assert.equal(canContinue(fault, false), true);
    assert.equal(canContinue(fault, true), false);
    assert.equal(
      classify(fault).source,
      fault.endsWith("OVERFLOW") ? "model" : "secretary",
    );
  }
});

test("direct is the same ordered projection with one stateless user request", () => {
  const { deliveries } = project(q);
  const r = directBody(deliveries);
  assert.deepEqual(r.messages, [
    { role: "user", content: deliveries.map((d) => d.text).join("\n\n") },
  ]);
  assert.deepEqual(r.thinking, { type: "disabled" });
  assert.equal(r.max_tokens, 8192);
  assert.equal("tools" in r, false);
  assert.equal("reasoning_effort" in r, false);
  assert.doesNotMatch(
    JSON.stringify(r),
    /GOLD_CANARY|SECRET_SOURCE|has_answer|ID_abs/,
  );
});

test("blind packet hides lane and source and binds labels, judge and settings", () => {
  const entry = {
    index: 0,
    seal: "a",
    question: "Question",
    reference: "fact",
    hypothesis: "opinion",
    abstention: false,
  };
  const packets = blind(
    [
      { ...entry, arm: "secretary" },
      { ...entry, arm: "direct" },
    ],
    "batch",
    "salt",
  );
  const [a, b] = packets.map((p) => p.packet);
  assert.deepEqual(Object.keys(a), [
    "id",
    "question",
    "reference",
    "hypothesis",
    "rubric",
  ]);
  assert.notEqual(a.id, b.id);
  const row = {
    id: a.id,
    model: "internal:test",
    label: false,
    settings: "fixed",
  };
  const raw = JSON.stringify(row);
  assert.equal(grade(raw, packets).results.get(a.id), false);
  for (const next of [
    row,
    { ...row, id: "unknown" },
    { ...row, id: b.id, model: "internal:other" },
    { ...row, id: b.id, settings: "different" },
    { ...row, id: b.id, label: "true" },
  ])
    assert.throws(
      () => grade(raw + "\n" + JSON.stringify(next), packets),
      /LONGMEM_BLIND/,
    );
  const unjudged = grade(JSON.stringify({ ...row, label: null }), packets);
  assert.equal(unjudged.results.get(a.id), null);
  assert.equal(unjudged.results.size, 1);
});
test("paired comparison restricts wins and delta to jointly judged answers", () => {
  const overlap = joint([
    { answered: true, secretary: true, direct: false },
    { answered: true, secretary: false, direct: false },
    { answered: false, secretary: null, direct: true },
    { answered: true, secretary: false, direct: null },
  ]);
  assert.equal(overlap.planned, 4);
  assert.equal(overlap.answered, 3);
  assert.equal(overlap.judged, 2);
  assert.equal(overlap.secretaryOnly, 1);
  assert.equal(overlap.directOnly, 0);
  assert.equal(overlap.bothWrong, 1);
  assert.equal(overlap.secretaryMinusDirect, 0.5);
  assert.equal(joint([]).secretaryMinusDirect, null);
});
import {
  meteredRun,
  evidenceFailure,
} from "../../online/benchmark/measurement/longmem/report.ts";
import { versionMatch } from "../../online/benchmark/measurement/longmem/pair.ts";
import { directText } from "../../online/benchmark/measurement/longmem/direct.ts";
test("unresolved wire effects override a single-question failure and retain metering", () => {
  const first = { reason: "FORMAL_UNBOUND_DELIVERY", digest: "first" };
  const end = {
    run: "x",
    digest: "d",
    seal: "s",
    ms: 42,
    error: first,
    models: ["UNKNOWN"],
  };
  const wires: Parameters<typeof meteredRun>[2] = [
    {
      startedAt: "2026-01-01T00:00:00Z",
      finishedAt: "2026-01-01T00:00:01Z",
      complete: true,
      role: "main",
      usage: { prompt_tokens: 300, completion_tokens: 2, cost: 0.05 },
    },
  ];
  for (const status of ["UNKNOWN", "RESERVED", "COMPLETED"]) {
    const record = meteredRun(end, first, wires, [{ status }]);
    const row = evidenceFailure(record, "LONGMEM_DIRECT_EVIDENCE");
    assert.equal(row.record?.first?.reason, first.reason);
    assert.equal(
      row.source,
      status === "COMPLETED" ? "adapter" : "unresolved-effect",
    );
    assert.equal(row.record?.wireUnknown, status === "UNKNOWN" ? 1 : 0);
    assert.equal(row.record?.wireReserved, status === "RESERVED" ? 1 : 0);
    assert.equal(row.record?.usage.prompt, 300);
    assert.equal(row.record?.usage.costsUSD.debit.value, 0.05);
    assert.equal(row.record?.ms, 42);
    assert.equal(row.record?.usage.latencyMs, 1000);
    assert.equal(row.hypothesis, null);
  }
});
test("version uncertainty and malformed direct text are never comparable predictions", () => {
  assert.equal(versionMatch([["r"], ["r"]]), true);
  assert.equal(versionMatch([["r"], ["s"]]), false);
  assert.equal(versionMatch([["r"], ["UNKNOWN"]]), null);
  assert.equal(versionMatch([["r"], undefined]), null);
  assert.equal(
    directText('data: {"choices":[{"delta":{"content":{}}}]}'),
    null,
  );
  assert.equal(
    directText('data: {"choices":[{"delta":{"content":"yes"}}]}'),
    "yes",
  );
});
