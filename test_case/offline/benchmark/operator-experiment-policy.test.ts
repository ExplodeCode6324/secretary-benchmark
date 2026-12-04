import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import type { ExperimentEvidence } from "../../online/benchmark/operator/experiment-types.ts";
import { prokV5Condition, prokV6Condition, prokV7Condition, prokV8Condition, prokV9Condition } from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import {
  describeCompatibility,
  evaluatePolicy,
  validateExperimentPolicy,
} from "../../online/benchmark/operator/experiment-policy.ts";

function slot(repeat = 1): ExperimentEvidence & {
  publicationSnapshots: { workload: string; judge: string };
} {
  return {
    repeat,
    parent: "parent",
    durationMs: 100,
    expectedQuestionIds: ["initial", "correction"],
    canonicalIndexSha256: "index",
    publicationSnapshots: { workload: "1".repeat(64), judge: "2".repeat(64) },
    manifest: {
      source: "rev",
      suite: { id: "sample", timeline: ["initial", "correction"] },
      provider: "deepseek",
      workModel: "work",
      judgeModel: "judge",
      judgePolicy: "grade",
      implementation: { "cli.ts": "impl" },
      sut: { commit: "sut" },
      config: {
        target: "secretary",
        workload: "deepseek",
        judge: "hermes-go",
        comparison: {
          roles: { main: { effort: "low" } },
          boundary: "secretary-reopen",
          release: {
            model: "release",
            returnedModel: "work",
            checkedAt: "time",
            source: "publication",
          },
        },
      },
    },
    report: {
      schema: 2,
      promptSha256: "prompt",
      questions: ["initial", "correction"].map((id) => ({
        id,
        verdict: "PASS",
        metrics: {
          requiredHit: { numerator: 1, denominator: 3 },
          contradiction: { numerator: 0, denominator: 2 },
        },
      })),
      requests: [
        {
          kind: "workload",
          role: "main",
          models: ["work"],
          cash: 0.1,
          cost: 0.2,
          settled: true,
        },
        {
          kind: "workload",
          role: "main",
          models: ["work"],
          cash: 0.2,
          cost: 0.3,
          settled: true,
        },
        {
          kind: "judge",
          models: ["judge"],
          cash: 999,
          cost: 888,
          settled: true,
        },
      ],
    },
  };
}
function threshold(changes: Record<string, unknown> = {}) {
  return {
    metric: "requiredHit",
    unit: "ratio",
    reducer: "every-repeat",
    operator: ">",
    threshold: "0.3333333333333333333",
    minimumCoverage: "1",
    ...changes,
  };
}
function policy(...thresholds: any[]) {
  return { version: 1, allowSameParentReleaseUnverified: false, thresholds };
}
const context = { parent: "parent", retrospective: false };
test("comparison reports all fields, ranked actions and stable repeat-independent groups", () => {
  const a = slot(),
    b = slot(2);
  for (const s of [a, b])
    for (const q of s.report.requests)
      q.servedIdentity = { fingerprint: "fingerprint" };
  const before = JSON.stringify(a);
  const pair = describeCompatibility(a, b);
  assert.equal(pair.action, "COMPATIBLE");
  assert.equal(pair.groupDigests[0], pair.groupDigests[1]);
  assert.equal(pair.releaseStratum, "VERIFIED");
  b.report.schema = 3;
  assert.equal(describeCompatibility(a, b).action, "RERENDER");
  b.report.promptSha256 = "new";
  assert.equal(describeCompatibility(a, b).action, "REGRADE");
  b.manifest.sut.commit = "changed";
  assert.equal(describeCompatibility(a, b).action, "RERUN");
  b.manifest.config.comparison.roles.main.effort = "high";
  assert.equal(describeCompatibility(a, b).action, "NEW_GROUP");
  b.report.futureField = 1;
  const mismatch = describeCompatibility(a, b);
  assert.equal(mismatch.action, "REFERENCE_ONLY");
  assert.ok(mismatch.fields.filter((f) => f.status !== "EQUAL").length >= 5);
  assert.equal(JSON.stringify(a), before);
});
test("pooling of an unverified release requires a fresh parent, both publication snapshots and prospective opt-in", () => {
  const a = slot(),
    b = slot(2),
    p = policy(threshold({ reducer: "pooled" }));
  assert.equal(
    describeCompatibility(a, b).releaseStratum,
    "SAME_PARENT_RELEASE_UNVERIFIED",
  );
  const status = () => evaluatePolicy(p, [a, b], context).thresholds[0].status;
  assert.equal(status(), "INSUFFICIENT_EVIDENCE");
  p.allowSameParentReleaseUnverified = true;
  assert.equal(status(), "PASS");
  b.publicationSnapshots.judge = "";
  assert.equal(status(), "INSUFFICIENT_EVIDENCE");
  b.publicationSnapshots.judge = a.publicationSnapshots.judge;
  b.parent = null;
  assert.equal(describeCompatibility(a, b).action, "REFERENCE_ONLY");
  assert.equal(status(), "INSUFFICIENT_EVIDENCE");
});
test("absent identity, receipt conflict and prior role identity drift remain distinct", () => {
  const a = slot(),
    b = slot(2);
  b.report.requests[0].models = [];
  let pair = describeCompatibility(a, b);
  assert.equal(pair.identityContradiction, false);
  assert.equal(pair.releaseStratum, "UNKNOWN");
  b.report.requests[0].models = ["unexpected"];
  assert.equal(describeCompatibility(a, b).identityContradiction, true);
  b.report.requests[0].models = ["work"];
  a.report.requests[2].servedIdentity = { fingerprint: "1" };
  b.report.requests[2].servedIdentity = { fingerprint: "2" };
  assert.equal(describeCompatibility(a, b).identityContradiction, true);
  b.parent = null;
  assert.equal(describeCompatibility(a, b).identityContradiction, false);
});
test("policy validates exact thresholds, supported units, reducers and predeclared subsets", () => {
  for (const changes of [
    { threshold: "1e-2" },
    { threshold: 0.5 },
    { minimumCoverage: "1.1" },
    { operator: "!=" },
    { reducer: undefined },
    { metric: "targetLatencyMs", unit: "ms", reducer: "pooled" },
    { metric: "targetCashUSD", unit: "ratio" },
    { metric: "correctionRequiredHit" },
    { questionIds: ["unknown"] },
  ]) {
    assert.throws(() =>
      validateExperimentPolicy(policy(threshold(changes)), [
        "initial",
        "correction",
      ]),
    );
  }
});
test("sealed measures compare exact scalar and ratio boundaries and omit judge costs", () => {
  const a = slot(),
    b = slot(2);
  const costs = (metric: string, cutoff: string) =>
    threshold({ metric, unit: "USD", operator: "=", threshold: cutoff });
  const p = policy(
    threshold(),
    threshold({ threshold: "0.3333333333333333334" }),
    costs("targetCashUSD", "0.3"),
    costs("targetListPriceUSD", "0.5"),
    threshold({
      metric: "targetLatencyMs",
      unit: "ms",
      operator: "<",
      threshold: "100",
    }),
    threshold({
      metric: "correctionContradiction",
      questionIds: ["correction"],
      operator: "<=",
      threshold: "0",
    }),
  );
  const result = evaluatePolicy(p, [a, b], context);
  assert.deepEqual(
    result.thresholds.map((t) => t.status),
    ["PASS", "FAIL", "PASS", "PASS", "FAIL", "PASS"],
  );
  assert.deepEqual(result.thresholds[2].evidence[0].roles, ["main"]);
  a.report.requests[0].cash = null;
  assert.equal(
    evaluatePolicy(p, [a, b], context).thresholds[2].status,
    "INSUFFICIENT_EVIDENCE",
  );
});
test("unobserved slots, missing metrics and unsupported dimensions retain unavailable status", () => {
  const a = slot(),
    b = slot(2),
    p = policy(
      threshold(),
      threshold({ metric: "executionCoverage", operator: "=", threshold: "1" }),
      threshold({ metric: "gradingCoverage", operator: "=", threshold: "1" }),
      threshold({ metric: "authorityEffects" }),
      threshold({ metric: "intentContinuity" }),
    );
  b.report.questions[1].verdict = "JUDGE_FAILED";
  let result = evaluatePolicy(p, [a, b], context);
  assert.deepEqual(
    result.thresholds.map((t) => t.status),
    ["INSUFFICIENT_EVIDENCE", "PASS", "FAIL", "UNSUPPORTED", "UNSUPPORTED"],
  );
  b.report = null;
  assert.equal(evaluatePolicy(p, [a, b], context).qualification, "UNASSESSED");
  a.report.questions[0].metrics.requiredHit.denominator = 0;
  assert.equal(
    evaluatePolicy(p, [a], context).thresholds[0].status,
    "INSUFFICIENT_EVIDENCE",
  );
  result = evaluatePolicy(
    policy(threshold({ metric: "executionCoverage" })),
    [a],
    { ...context, retrospective: true },
  );
  assert.equal(result.retrospective, true);
  assert.equal(result.productUsability, "UNASSESSED");
});

test("historical references preserve unavailable subsets and cannot opt in after acquisition", () => {
  const a = slot(),
    b = slot(2),
    p = policy(threshold({ reducer: "pooled" }));
  p.allowSameParentReleaseUnverified = true;
  assert.equal(
    evaluatePolicy(p, [a, b], { ...context, retrospective: true }).thresholds[0]
      .status,
    "INSUFFICIENT_EVIDENCE",
  );
  b.parent = null;
  b.expectedQuestionIds = ["initial"];
  b.report.questions.pop();
  const res = evaluatePolicy(
    policy(
      threshold({
        metric: "correctionRequiredHit",
        questionIds: ["initial", "correction"],
        minimumCoverage: "0",
      }),
    ),
    [b],
    context,
  );
  assert.equal(res.retrospective, true);
  assert.equal(res.thresholds[0].status, "INSUFFICIENT_EVIDENCE");
});

test("every file frozen by the operator has a reviewed compatibility classification", () => {
  const a = slot(),
    b = slot(2);
  const files = readdirSync(
    new URL("../../online/benchmark/operator/", import.meta.url),
  ).filter((f) => /\.(?:ts|py|mjs|txt|json)$/.test(f));
  for (const s of [a, b]) {
    s.manifest.implementation = Object.fromEntries(
      files.map((f) => [f, "same"]),
    );
    for (const q of s.report.requests)
      q.servedIdentity = { fingerprint: "pinned" };
  }
  const same = describeCompatibility(a, b);
  assert.deepEqual(
    same.fields
      .filter((f) => f.action === "REFERENCE_ONLY")
      .map((f) => f.field),
    [],
  );
  assert.equal(
    evaluatePolicy(policy(threshold({ reducer: "pooled" })), [a, b], context)
      .thresholds[0].status,
    "PASS",
  );
  for (const name of ["prok-zero-reasoning.ts", "secretary-drain.ts"]) {
    b.manifest.implementation[name] = "changed";
    assert.equal(describeCompatibility(a, b).action, "NEW_GROUP");
    b.manifest.implementation[name] = "same";
  }
  for (const s of [a, b])
    s.manifest.implementation["future-unclassified.ts"] = "same";
  assert.equal(describeCompatibility(a, b).action, "REFERENCE_ONLY");
});

test("v9 shell files group v9 repeats without changing unrelated or historical conditions", () => {
  const files = ["prok-v9-shell.ts", "prok-v9-shell.json", "prok-v9-archive.ts"];
  for (const condition of [undefined, prokV5Condition, prokV6Condition, prokV7Condition, prokV8Condition, prokV9Condition]) {
    const a = slot(), b = slot(2);
    for (const s of [a, b]) {
      for (const request of s.report.requests) request.servedIdentity = { fingerprint: "pinned" };
      s.manifest.implementation = Object.fromEntries(readdirSync(new URL("../../online/benchmark/operator/", import.meta.url))
        .filter((file) => /\.(?:ts|py|mjs|txt|json)$/.test(file)).map((file) => [file, "same"]));
      if (condition) {
        s.manifest.config.comparison.nativeCondition = condition;
        s.manifest.nativeV5Policy = {};
        if (!condition.endsWith("-v5")) s.manifest.nativeV6MemoryPolicy = {};
        if (condition.endsWith("-v7")) s.manifest.nativeV7FeedbackPolicy = {};
        if (/v[89]$/.test(condition)) s.manifest.nativeV8FeedbackPolicy = {};
        if (condition.endsWith("-v9")) s.manifest.nativeV9ShellPolicy = {};
      }
    }
    const before = describeCompatibility(a, b);
    assert.equal(before.action, "COMPATIBLE");
    for (const file of files) {
      b.manifest.implementation[file] = "changed";
      const pair = describeCompatibility(a, b);
      const v9 = condition?.endsWith("-v9");
      assert.equal(pair.action, v9 ? "NEW_GROUP" : "COMPATIBLE", `${condition}: ${file}`);
      assert.equal(pair.groupDigests[0] === pair.groupDigests[1], !v9);
      assert.equal(pair.fields.find((f) => f.field === "implementation." + file)?.action, v9 ? "NEW_GROUP" : undefined);
      b.manifest.implementation[file] = "same";
    }
    assert.equal(describeCompatibility(a, b, "counterexample").action, "REFERENCE_ONLY");
  }
});

test("sealed coverage uses classified outcomes as evidence, including measured zero", () => {
  const s = slot();
  s.expectedQuestionIds = ["one", "two", "three"];
  const values = (metric: string, minimumCoverage: string) =>
    evaluatePolicy(
      policy(
        threshold({ metric, operator: ">=", threshold: "1", minimumCoverage }),
      ),
      [s],
      context,
    ).thresholds[0];
  for (const metric of ["executionCoverage", "gradingCoverage"]) {
    s.report = {
      questions: s.expectedQuestionIds.map((id, i) => ({
        id,
        verdict: i === 2 ? "NOT_EXECUTED" : "PASS",
      })),
    };
    let t = values(metric, "1");
    assert.equal(t.status, "FAIL");
    assert.deepEqual(t.evidence[0].value, { numerator: "2", denominator: "3" });
    s.report.questions.forEach((r: any) => (r.verdict = "NOT_EXECUTED"));
    t = values(metric, "0");
    assert.equal(t.status, "FAIL");
    assert.deepEqual(t.evidence[0].value, { numerator: "0", denominator: "3" });
    s.report.questions.pop();
    assert.equal(values(metric, "1").status, "INSUFFICIENT_EVIDENCE");
    s.report = null;
    assert.equal(values(metric, "0").status, "INSUFFICIENT_EVIDENCE");
  }
});

test("sealed blank scores remain factual misses without a semantic grade", () => {
  const s = slot();
  s.report.questions = [
    {
      id: "initial",
      verdict: "PASS",
      metrics: { requiredHit: { numerator: 2, denominator: 2 } },
    },
    {
      id: "correction",
      verdict: "MISSING",
      scoringPath: "MISSING",
      metrics: {
        requiredHit: { numerator: 0, denominator: 2 },
        contradiction: { numerator: 0, denominator: 0 },
      },
    },
  ];
  const p = policy(
    ...[
      "requiredHit",
      "correctionRequiredHit",
      "gradingCoverage",
      "executionCoverage",
    ].map((metric) =>
      threshold({
        metric,
        questionIds: s.expectedQuestionIds,
        minimumCoverage: "0.5",
        operator: "=",
        threshold: "1",
      }),
    ),
  );
  const result = evaluatePolicy(p, [s], context);
  assert.deepEqual(
    result.thresholds.map((t) => t.evidence[0].value),
    [
      { numerator: "2", denominator: "4" },
      { numerator: "2", denominator: "4" },
      { numerator: "1", denominator: "2" },
      { numerator: "2", denominator: "2" },
    ],
  );
  assert.deepEqual(
    result.thresholds.map((t) => t.status),
    ["FAIL", "FAIL", "FAIL", "PASS"],
  );
  assert.equal(result.thresholds[0].evidence[0].covered, 2);
});

test("every-repeat keeps a measured counterexample across unstarted slots", () => {
  const measured = slot(),
    empty = slot(2),
    anotherEmpty = slot(3);
  for (const s of [empty, anotherEmpty]) {
    s.report = null;
    s.durationMs = null;
    s.manifest = null;
  }
  measured.expectedQuestionIds.push("third");
  measured.report.questions.push({ id: "third", verdict: "NOT_EXECUTED" });
  const run = (slots: ExperimentEvidence[], changes: Record<string, unknown>) =>
    evaluatePolicy(policy(threshold(changes)), slots, context).thresholds[0];
  const coverage = {
    metric: "executionCoverage",
    operator: ">=",
    threshold: "1",
  };
  for (const slots of [
    [measured, empty, anotherEmpty],
    [empty, anotherEmpty, measured],
  ]) {
    const result = run(slots, coverage);
    assert.equal(result.status, "FAIL");
    assert.deepEqual(
      result.evidence.map((r) => r.value),
      slots.map((s) =>
        s === measured ? { numerator: "2", denominator: "3" } : null,
      ),
    );
    assert.equal(
      run(slots, { ...coverage, threshold: "0.5" }).status,
      "INSUFFICIENT_EVIDENCE",
    );
    assert.equal(
      run(slots, { ...coverage, reducer: "pooled" }).status,
      "INSUFFICIENT_EVIDENCE",
    );
    const latency = {
      metric: "targetLatencyMs",
      unit: "ms",
      operator: "<",
      threshold: "100",
    };
    assert.equal(
      run(slots, { ...latency, minimumCoverage: "0.5" }).status,
      "FAIL",
    );
    assert.equal(
      run(slots, { ...latency, minimumCoverage: "1" }).status,
      "INSUFFICIENT_EVIDENCE",
    );
  }
  assert.equal(
    run([empty, anotherEmpty], coverage).status,
    "INSUFFICIENT_EVIDENCE",
  );
  measured.report.requests[0].models = ["different-model"];
  assert.equal(
    run([measured, empty], coverage).status,
    "INSUFFICIENT_EVIDENCE",
  );
});

test("native batch sources split active v5 conditions while inactive and earlier report editions retain their semantics", () => {
  const a = slot(), b = slot(2);
  for (const s of [a,b]) for(const req of s.report.requests) req.servedIdentity={fingerprint:"pinned"};
  const files = ["archive.ts", "arguments.json", "evidence.ts", "memory.json", "policy.ts", "tools.json", "turns.ts"]
    .map(name=>"prok-v5-"+name);
  for(const file of files){
    a.manifest.implementation[file]="a"; b.manifest.implementation[file]="b";
  }
  assert.equal(describeCompatibility(a,b).action,"COMPATIBLE");
  assert.equal(describeCompatibility(a,b,"counterexample").action,"REFERENCE_ONLY");
  for(const s of [a,b]){
    s.manifest.config.target="native";
    s.manifest.config.comparison.nativeCondition="prokbot-go-native-batch-56000-v5";
    s.manifest.nativeV5Policy={executableTools:["Shell","Read"]};
  }
  for(const file of files)b.manifest.implementation[file]="a";
  assert.equal(describeCompatibility(a,b).action,"COMPATIBLE");
  for(const file of files){
    b.manifest.implementation[file]="b";
    assert.equal(describeCompatibility(a,b).fields.find(f=>f.field==="implementation."+file)?.action,"NEW_GROUP");
    b.manifest.implementation[file]="a";
  }
  b.manifest.nativeV5Policy.executableTools=["Read"];
  assert.equal(describeCompatibility(a,b).action,"NEW_GROUP");
  delete b.manifest.implementation[files[0]];
  assert.equal(describeCompatibility(a,b).action,"REFERENCE_ONLY");
});
