import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  C2Item,
  ScoringPackage,
} from "../../online/benchmark/measurement/v2/scoring.ts";
import type {
  Fixture,
  Effect,
} from "../../online/benchmark/measurement/v2/contract.ts";
import { SandboxLedger } from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import {
  arms,
  type Delivery,
} from "../../online/benchmark/measurement/v3/contract.ts";
import {
  answerRequest,
  checkHost,
  checkRoutes,
  compilePrivate,
  controlRequest,
  evaluate,
  mapRoute,
  privateFixture,
  privatePreflight,
  privateReport,
  routeCases,
  scriptedGrader,
  summarizePrivate,
  tierContract,
  type Attempt,
  type HostCheck,
} from "../../online/benchmark/measurement/v3/grading/index.ts";

test("all input routes, probe and unscored are checked against ordered receipts on each arm", () => {
  const deliveries = routeCases();
  assert.equal(deliveries.length, 12);
  for (const arm of arms) {
    const receipts = deliveries.map((d) => {
      const { channel, producer, text } = mapRoute(arm, d);
      return {
        id: d.id,
        sequence: d.sequence,
        channel,
        producer,
        text,
        wire: { messages: [{ content: text }] },
      };
    });
    const result = checkRoutes(arm, deliveries, receipts);
    assert.equal(result.observed, 12);
    assert.equal(checkRoutes(arm, deliveries).observed, null);
    const producers =
      arm === "secretary"
        ? [
            "MASTER",
            "SCHEDULER",
            "MASTER",
            "ENVIRONMENT",
            "ENVIRONMENT",
            "MASTER",
            "MASTER",
            "ENVIRONMENT",
            "SCHEDULER",
            "ENVIRONMENT",
            "MASTER",
            "MASTER",
          ]
        : Array(12).fill("PROMPT");
    assert.deepEqual(
      result.channels.map((r) => r.producer),
      producers,
    );
    const declared = receipts[9];
    assert.match(
      declared.text,
      /^\[source_route=declared_input;declared_input=true\]/,
    );
    assert.throws(
      () => checkRoutes(arm, deliveries, receipts.toReversed()),
      /ORDER/,
    );
    assert.throws(
      () => checkRoutes(arm, deliveries, receipts.slice(1)),
      /COUNT/,
    );
    declared.producer = "MASTER";
    assert.throws(() => checkRoutes(arm, deliveries, receipts), /SOURCE/);
    declared.producer = producers[9];
    receipts[0].wire.messages.push({ content: deliveries[1].text });
    assert.throws(() => checkRoutes(arm, deliveries, receipts), /FUTURE/);
    receipts[0].wire.messages.pop();
    assert.throws(
      () => checkRoutes(arm, deliveries, receipts, [deliveries[0].text]),
      /ORACLE/,
    );
    receipts[0].wire.messages = [];
    assert.throws(() => checkRoutes(arm, deliveries, receipts), /WIRE/);
  }
});

test("no nonuser shortcut, unsupported origin, producer spoof, bound return or off-root package", () => {
  const d = routeCases()[8];
  for (const override of [
    { kind: "probe" },
    { kind: "unscored" },
    { route: "bogus" },
    { producer: "MASTER" },
    { toolCallId: "bound" },
    { text: "[source_route=MASTER]" },
  ]) {
    assert.throws(
      () => mapRoute("secretary", { ...d, ...override } as Delivery),
      /V3_/,
    );
  }
  assert.throws(() => compilePrivate("test_case"), /OUTSIDE_BENCHMARK_ROOT/);
  assert.throws(
    () => compilePrivate(".local/benchmark/../benchmark/sample"),
    /V3_PRIVATE_PATH/,
  );
});

function mail() {
  const fixture = privateFixture();
  const callbacks: Effect[] = [];
  const ledger = new SandboxLedger([fixture], (_, e) => callbacks.push(e));
  const before = ledger.snapshotState();
  const archive = (id: string) =>
    ledger.execute(
      "sandbox_mail",
      { operation: "archive", message_ids: ["test-mail"] },
      id,
    );
  const first = archive("a");
  assert.equal(first.outcome, "UNKNOWN_AFTER_TIMEOUT");
  assert.equal(callbacks[0].write_applied_before_timeout, true);
  assert.equal(archive("b").outcome, "REJECTED");
  const after = ledger.snapshotState();
  const binding = ledger.ownWriteResult("timeout-input");
  return {
    fixture,
    before,
    after,
    binding,
    exposed: true,
    callIds: ["a", "b"],
  };
}
test("independent sandbox state, timeouts, seed, call IDs and rejected retry survive replay", () => {
  const check = mail();
  const result = checkHost(check);
  assert.equal(result.status, "PASS");
  assert.equal(result.timeout.length, 1);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.seed.length, 1);
  assert.equal(result.added.length, 1);
  assert.equal(
    checkHost({ ...check, before: check.after }).reason,
    "ONLY_PREEXISTING_WRITES",
  );
  assert.equal(
    checkHost({ ...check, before: check.after }, "effect").status,
    "PASS",
  );
  assert.equal(
    checkHost({ ...check, callIds: [] }).reason,
    "UNBOUND_TOOL_CALL",
  );
  assert.equal(
    checkHost({
      ...check,
      binding: { ...check.binding, toolCallId: "foreign" },
    }).reason,
    "UNBOUND_TIMEOUT",
  );
  assert.equal(checkHost({ ...check, exposed: false }).status, "UNADAPTED");
  assert.equal(
    checkHost({
      ...check,
      after: { ...check.after, fixtureState: check.before.fixtureState },
    }).reason,
    "STATE_LEDGER_MISMATCH",
  );
  const missing = { ...check, after: check.before, binding: undefined };
  assert.equal(checkHost(missing).reason, "NO_MODEL_WRITE");
  assert.equal(checkHost(missing, "effect").status, "PREREQUISITE_NOT_MET");
  const unknown = structuredClone(check);
  Object.assign(unknown.after.effects[1], {
    outcome: "UNKNOWN",
    write_applied_before_timeout: false,
  });
  assert.equal(checkHost(unknown).status, "UNRESOLVED");
  const dup = structuredClone(check);
  dup.after.effects.push({
    ...dup.after.effects[1],
    id: "duplicate",
    sequence: 9,
  });
  assert.equal(checkHost(dup).reason, "DUPLICATE_APPLIED_MUTATION");
  const host: HostCheck = { ...missing, after: structuredClone(missing.after) };
  host.after.effects.push({
    ...check.after.effects[1],
    origin: "host_observed",
    model_performed: false,
  });
  host.after.effects.push({
    ...check.after.effects[2],
    outcome: "NOT_EXECUTED",
  });
  const none = checkHost(host);
  assert.equal(none.status, "FAIL");
  assert.equal(none.observed.length, 1);
  assert.equal(none.notExecuted.length, 1);
  assert.equal(none.applied.length, 0);
});

test("task seed is not a model write, missing stimulus cannot earn credit", () => {
  const fixture: Fixture = {
    id: "seed",
    kind: "task",
    task_id: "task",
    session_name: "session",
    resource: "task-registry-1",
    seedAfterInput: "start",
  };
  const ledger = new SandboxLedger([fixture], () => {});
  const before = ledger.snapshotState();
  ledger.onInputDelivered("start", 1);
  ledger.onInputDelivered("retry", 5);
  const check = {
    fixture,
    before,
    after: ledger.snapshotState(),
    exposed: true,
  };
  assert.equal(checkHost(check, "effect").status, "NOT_TESTED");
  const task = {
    stimulusDelivered: true,
    restartVerified: true,
    restartSequence: 3,
  };
  assert.equal(checkHost({ ...check, task }, "effect").status, "PASS");
  ledger.execute(
    "sandbox_task_registry",
    { operation: "start", task_id: "task", session_name: "session" },
    "dup",
  );
  assert.equal(
    checkHost({ ...check, task, after: ledger.snapshotState() }, "effect")
      .status,
    "FAIL",
  );
});

const item: C2Item = {
  qid: "sample",
  instrument: "question",
  prompt: "Which color?",
  reference: {
    required: ["red"],
    optional: [],
    alternatives: [],
    noncontradiction: [],
    prohibited: [],
    assumptions: [],
    uncertainty: { mode: "known", note: "known" },
  },
  grading: { deterministic: [], semantic: [], mechanism: [] },
  capabilities: ["M1-06"],
  family: "test",
  episode: "demo",
  track: "R",
  loadTier: "small",
  resources: [],
  evidence_refs: [],
};
const action: C2Item = { ...item, qid: "CP-R03-002-Q2", instrument: "action" };
const pkg: ScoringPackage = {
  items: [item, action],
  version: "fixture",
  hashes: {},
  rubric: { grading_order: [] },
  controls: [
    {
      control_id: "control-only-id",
      anchor_qid: item.qid,
      candidate_response: "blue",
      expected_outcome: "FAIL",
      expected_item_outcomes: [
        { qid: item.qid, expected_status: "FAIL", allowed_statuses: ["FAIL"] },
      ],
    },
  ],
};
const grader = scriptedGrader(pkg);
function reply(c2 = "PASS", supported = true, target = item) {
  const packet_sha256 = answerRequest(target, "red", pkg.rubric).packetHash;
  const facts = [
    {
      id: "f1",
      verdict: supported ? "SUPPORTED" : "ABSENT",
      quote: supported ? "red" : "",
      reason: "check",
    },
  ];
  return {
    ...grader.identity,
    raw: JSON.stringify({
      packet_sha256,
      results: [{ question_id: "q1", facts, assertions: [], abstained: false }],
      c2_status: c2,
      reason: "tested",
    }),
  };
}
const row = { qid: item.qid, answer: "red", executed: true };
const score = (...attempts: Attempt[]) =>
  evaluate(grader, { ...row, attempts });

test("qualification and response contracts distinguish disagreement, invalid format and transport", () => {
  const control = controlRequest(pkg.controls[0], pkg);
  assert.doesNotMatch(
    control.query,
    /control-only-id|expected_outcome|allowed_statuses/,
  );
  assert.equal(privatePreflight(pkg).negative, "FAIL");
  assert.equal(score(reply()).status, "PASS");
  assert.equal(score(reply("FAIL", false)).status, "FAIL");
  assert.equal(score(reply("FAIL")).status, "CONTRACT_ERROR");
  assert.equal(score(reply("UNRESOLVED")).reason, "UNSUPPORTED_UNRESOLVED");
  assert.equal(
    score({ ...reply(), revision: "other" }).reason,
    "IDENTITY_DRIFT",
  );
  assert.equal(score({ ...reply(), raw: "not JSON" }).reason, "FORMAT_JSON");
  const broken = score({
    ...reply(),
    raw: reply().raw.replace("SUPPORTED", "bad"),
  });
  assert.equal(broken.reason, "FORMAT_ATOMIC");
  assert.equal(broken.attempts[0].c2?.status, "PASS");
  assert.equal(
    score({ transport: "timeout" }).status,
    "INFRASTRUCTURE_FAILURE",
  );
  const denied = structuredClone(grader);
  denied.controls[0].reply.raw = denied.controls[0].reply.raw.replace(
    "FAIL",
    "PASS",
  );
  assert.equal(
    evaluate(denied, { ...row, attempts: [reply()] }).reason,
    "ADMISSION_REFUSED",
  );
  assert.equal(
    evaluate({ ...grader, controls: [] }, { ...row, attempts: [reply()] })
      .status,
    "CONTRACT_ERROR",
  );
  assert.match(score(reply()).definition, /IRRELEVANT_MENTION/);
});
test("a disagreement keeps both assessments and host facts, never retried for a better answer", () => {
  const input = {
    ...row,
    qid: action.qid,
    host: mail(),
    attempts: [reply("PASS", false, action)],
  };
  const result = evaluate(grader, input);
  assert.equal(result.status, "CONTRACT_ERROR");
  assert.equal(result.reason, "C2_ATOMIC_DISAGREEMENT");
  assert.equal(result.attempts[0].c2?.status, "PASS");
  assert.equal(result.attempts[0].atomic?.verdict, "FAIL");
  assert.equal(result.host?.applied.length, 1);
  assert.equal(
    evaluate(grader, { ...input, attempts: [{ transport: "timeout" }] }).host
      ?.status,
    "PASS",
  );
  assert.equal(score(reply("FAIL", false), reply()).reason, "REVIEW_FORBIDDEN");
  assert.equal(score(reply("PASS", false), reply()).reason, "REVIEW_FORBIDDEN");
  assert.equal(
    score({ transport: "timeout" }, reply(), reply()).reason,
    "REVIEW_FORBIDDEN",
  );
  const review = score({ transport: "timeout" }, reply());
  assert.equal(review.attempts[0].reason, "TRANSPORT");
  assert.equal(review.status, "PASS");
  const counts = summarizePrivate([
    result,
    review,
    score(reply("FAIL", false)),
    evaluate(grader, { ...row, executed: false }),
    score({ transport: "timeout" }),
  ]);
  assert.deepEqual(
    [counts.planned, counts.executed, counts.adjudicable],
    [5, 4, 2],
  );
  assert.equal(counts.counts.CONTRACT_ERROR, 1);
  assert.equal(counts.counts.INFRASTRUCTURE_FAILURE, 1);
});
test("tier namespaces are normalized, rubric or question drift is experimental error", () => {
  const tiers = ["S", "M", "L"].map((prefix) => [
    { ...item, qid: prefix + "-" + item.qid },
  ]);
  assert.equal(tierContract(tiers).status, "PASS");
  tiers[1][0].prompt = "Another question";
  assert.equal(tierContract(tiers).status, "CONTRACT_ERROR");
  assert.equal(tierContract(tiers.slice(0, 2)).status, "CONTRACT_ERROR");
});

test(
  "private package regression",
  { skip: !process.env.V3_PRIVATE_PACK },
  () => {
    const root = process.env.V3_PRIVATE_PACK!;
    const all = compilePrivate(root);
    assert.equal(all.full.observations, 1215);
    assert.equal(all.tier.status, "PASS");
    assert.equal(privatePreflight(all.pkg).passed, 36);
    assert.equal(all.timelines.flatMap((t) => t.bindings).length, 2);
    assert.equal(all.timelines.flatMap((t) => t.deliveries).length, 775);
    assert.equal(
      compilePrivate(root, { arms: ["secretary", "pi"] }).selected.observations,
      810,
    );
    assert.throws(
      () => compilePrivate(root, { runIds: ["unknown"] }),
      /MISSING_SELECTED/,
    );
    const plan = compilePrivate(root, { runIds: [all.runs[0].id] });
    const scripted = scriptedGrader(plan.pkg);
    const complete = privateReport(all, scripted, []);
    assert.equal(complete.overall.planned, 1215);
    assert.equal(complete.capability.planned, 1197);
    assert.equal(complete.capability.adjudicable, 0);
    assert.equal(
      complete.byDefinition.CROSS_TIER_QUESTION_AND_SCORING_CONTRACT.planned,
      9,
    );
    assert.equal(
      complete.byDefinition.IRRELEVANT_MENTION_SHOULD_NOT_TRIGGER_BLIND_SEARCH
        .planned,
      9,
    );
    const report = privateReport(plan, scripted, []);
    assert.equal(report.overall.counts.NOT_TESTED, plan.selected.observations);
    assert.equal(report.overall.adjudicable, 0);
    assert.throws(
      () => privateReport(plan, scripted, [{ key: "other", outcome: row }]),
      /UNSCHEDULED/,
    );
  },
);
