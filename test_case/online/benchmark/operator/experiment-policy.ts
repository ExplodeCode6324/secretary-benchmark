import { prokV9Condition } from "./prok-zero-reasoning.ts";
import { createHash } from "node:crypto";
import { goCanonicalModel, goModel } from "../stage-c-go-provider.ts";
import { isProkReceiptCondition, isProkV5Family, prokV7Condition, prokV8Condition } from "./prok-zero-reasoning.ts";
import type { ExperimentEvidence as Slot } from "./experiment-types.ts";

const ranks = [
  "COMPATIBLE",
  "RERENDER",
  "REGRADE",
  "RERUN",
  "NEW_GROUP",
  "REFERENCE_ONLY",
] as const;
type Action = (typeof ranks)[number];
type Field = { value: unknown; action: Action };
type Projection = Record<string, Field>;
const obj = (v: any) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
function stable(v: any): any {
  if (Array.isArray(v)) return v.map(stable);
  if (obj(v))
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, stable(v[k])]),
    );
  return v;
}
function digest(v: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(stable(v)))
    .digest("hex");
}

// Explicit classification makes additions to frozen conditions reference-only until reviewed.
const reasons: Record<Action, string> = {
  COMPATIBLE:
    "The classified conditions agree at the recorded level of evidence.",
  RERENDER: "Rebuild presentation from the sealed report.",
  REGRADE:
    "Grade eligible sealed answers under one common rule and retain the original import digest.",
  RERUN:
    "Remeasure the affected Secretary history at its changed source revision.",
  NEW_GROUP:
    "The measured system or workload changed. Keep distinct comparison groups.",
  REFERENCE_ONLY:
    "Use the measurements descriptively. Evidence does not establish a common comparison group.",
};
const manifestGroups: Partial<Record<Action, string>> = {
  NEW_GROUP:
    "version source nativeRuntime nativeSources protocol provider workRoute workModel workEffort publishedModel tariff maxWireBytes maxOutput attempts workLimits targetContract nativeWirePolicy nativeOutputPolicy goRoutingPolicy suite referenceDigest tools resources boundary resetPolicy memoryPolicy",
  REGRADE:
    "judgePolicy atomicRules temperature readerRelease judgeModel effort rubricSource judgeAllowances",
};
const configGroups: Partial<Record<Action, string>> = {
  NEW_GROUP:
    "version suite case caseVersion target workload maxWorkloadCalls workloadCallsPerEvent timeoutSeconds timeline billingPolicy",
  REGRADE: "judge judgeProtocol controlSuite maxJudgeCalls questionsPerRequest",
  COMPATIBLE: "repeat cohort",
};
const comparisonGroups: Partial<Record<Action, string>> = {
  NEW_GROUP:
    "phase workProfile boundary roles release tariff adapter nativeRuntime nativeCondition capacityCondition admissionCondition historicalProvenance rehearsalEndpoint",
  COMPATIBLE: "smoke",
};
function classify(
  out: Projection,
  prefix: string,
  values: any,
  groups: Partial<Record<Action, string>>,
  handled: string[] = [],
) {
  for (const [key, value] of Object.entries(values ?? {})) {
    if (handled.includes(key)) continue;
    const category =
      ranks.find((action) => groups[action]?.split(" ").includes(key)) ??
      "REFERENCE_ONLY";
    if (category !== "COMPATIBLE")
      out[prefix + key] = { value, action: category };
  }
}
export type PolicyEdition =
  "pre-coverage-fix" | "all-sufficient" | "counterexample" | "native-batch";
export function historicalPolicyEdition(
  slots: Slot[],
  hasReferences: boolean,
): PolicyEdition {
  const producers = slots
    .filter((s) => s.manifest)
    .map((s) => s.manifest.implementation);
  if (!producers.length) {
    if (hasReferences)
      throw Error("Historical reference comparison lacks its frozen producer");
    return "all-sufficient"; // no observations or reference comparisons can depend on the edition
  }
  // Earlier prototype renderers used other output layouts. A policy digest alone
  // cannot establish byte compatibility with those layouts.
  const supportedRenderers = [
    "fbb56ccdee33f6e37d3c667222ab908d66820b48fa9c4c387d04ab92dc7c4641", // c2ce66f
    "5ab33ecac7bcf8aa76cc08664bc304d673d041dc5ea8e54270bfabb18a694804", // ce8a410
    "76ffee36cd7e165288925883ea6a7b10e74947c371e9e7001726f18b1a562d65", // 68e1a24
  ];
  const renderers = new Set(producers.map((p) => p?.["experiment.ts"]));
  if (renderers.size !== 1 || !supportedRenderers.includes([...renderers][0]))
    throw Error(
      "Unrecognized or mixed historical experiment report implementation",
    );
  const versions = new Set(producers.map((p) => p?.["experiment-policy.ts"]));
  if (versions.size !== 1)
    throw Error("Mixed historical experiment policy implementations");
  switch ([...versions][0]) {
    case "24894514b9beec6a7191649ea7401b8b17fdf8c3b9f10ba86957092db497a339":
      return "pre-coverage-fix";
    case "739211bf83171143e5606c14873bb5b768128553039bfcc96e702a8a730d4a25":
      return "all-sufficient";
    case "369b3728ebba4ab925ec873e26a394cb043dd2fd8446ad8cb6d0960051c2f7bf":
      return "counterexample";
    default:
      throw Error("Unrecognized historical experiment policy implementation");
  }
}
// These implementations are consulted exclusively for the native-batch condition.
// All other frozen files still need their own explicit compatibility disposition.
const nativeBatchFiles = new Set([
  "prok-v5-archive.ts", "prok-v5-arguments.json", "prok-v5-evidence.ts",
  "prok-v5-memory.json", "prok-v5-policy.ts", "prok-v5-tools.json", "prok-v5-turns.ts",
]);
const feedbackFiles = new Set([
  "prok-v7-feedback.ts", "prok-v7-feedback.json",
  "prok-v8-feedback.ts", "prok-v8-feedback.json",
]);
// These files govern only v9 admission/archive semantics. Preserve the conditional
// classification below instead of overwriting it in the general frozen-file loop.
const shellFiles = new Set([
  "prok-v9-shell.ts", "prok-v9-shell.json", "prok-v9-archive.ts",
]);
const diagnosticAdmissionFiles = new Set([
  "diagnostic-admission.ts",
]);
function projection(s: Slot, edition: PolicyEdition) {
  const out: Projection = {};
  const m = s.manifest,
    r = s.report,
    c = m?.config;
  classify(out, "manifest.", m, manifestGroups, [
    "config",
    "implementation",
    "sut",
  ]);
  const nativeBatch = isProkV5Family(c?.comparison?.nativeCondition);
  const observedBatch = isProkReceiptCondition(c?.comparison?.nativeCondition);
  const v7FeedbackBatch = c?.comparison?.nativeCondition === prokV7Condition;
  const v9ShellBatch = c?.comparison?.nativeCondition === prokV9Condition;
  const v8FeedbackBatch = c?.comparison?.nativeCondition === prokV8Condition || v9ShellBatch;
  const diagnosticAdmission = Boolean(c?.comparison?.admissionCondition || Object.hasOwn(m ?? {}, "diagnosticAdmission"));
  if (edition === "native-batch" && diagnosticAdmission) {
    out["manifest.diagnosticAdmission"] = { value: m?.diagnosticAdmission, action: "NEW_GROUP" };
    for (const name of diagnosticAdmissionFiles) out["implementation." + name] = { value: m?.implementation?.[name], action: "NEW_GROUP" };
  }
  if (edition === "native-batch" && !diagnosticAdmission) {
    for (const name of diagnosticAdmissionFiles) {
      if (Object.hasOwn(m?.implementation ?? {}, name))
        out["implementation." + name] = { value: m.implementation[name], action: "NEW_GROUP" };
    }
  }
  if (edition === "native-batch" && v9ShellBatch) {
    out["manifest.nativeV9ShellPolicy"] = { value: m?.nativeV9ShellPolicy, action: "NEW_GROUP" };
    for (const name of shellFiles) out["implementation." + name] = { value: m?.implementation?.[name], action: "NEW_GROUP" };
  }
  if (edition === "native-batch" && (nativeBatch || Object.hasOwn(m ?? {}, "nativeV5Policy"))) {
    // This object seals tool scopes, evidence attribution and role budgets.
    out["manifest.nativeV5Policy"] = { value: m?.nativeV5Policy, action: "NEW_GROUP" };
  }
  if (edition === "native-batch" && observedBatch) {
    out["manifest.nativeV6MemoryPolicy"] = { value: m?.nativeV6MemoryPolicy, action: "NEW_GROUP" };
    out["implementation.prok-v6-memory.json"] = { value: m?.implementation?.["prok-v6-memory.json"], action: "NEW_GROUP" };
  }
  if (edition === "native-batch" && v7FeedbackBatch) {
    out["manifest.nativeV7FeedbackPolicy"] = { value: m?.nativeV7FeedbackPolicy, action: "NEW_GROUP" };
    out["implementation.prok-v7-feedback.json"] = { value: m?.implementation?.["prok-v7-feedback.json"], action: "NEW_GROUP" };
    out["implementation.prok-v7-feedback.ts"] = { value: m?.implementation?.["prok-v7-feedback.ts"], action: "NEW_GROUP" };
  }
  if (edition === "native-batch" && v8FeedbackBatch) {
    out["manifest.nativeV8FeedbackPolicy"] = { value: m?.nativeV8FeedbackPolicy, action: "NEW_GROUP" };
    out["implementation.prok-v8-feedback.json"] = { value: m?.implementation?.["prok-v8-feedback.json"], action: "NEW_GROUP" };
    out["implementation.prok-v8-feedback.ts"] = { value: m?.implementation?.["prok-v8-feedback.ts"], action: "NEW_GROUP" };
    out["implementation.prok-v7-feedback.ts"] = { value: m?.implementation?.["prok-v7-feedback.ts"], action: "NEW_GROUP" };
  }
  if (edition === "native-batch" && nativeBatch && !v7FeedbackBatch && !v8FeedbackBatch && Object.hasOwn(m?.implementation ?? {}, "prok-v7-feedback.ts")) {
    // v5/v6 import prokDeliveryText from prok-v7-feedback.ts on newer candidates;
    // historical v5/v6 manifests predate the file and keep their original semantics.
    out["implementation.prok-v7-feedback.ts"] = { value: m.implementation["prok-v7-feedback.ts"], action: "NEW_GROUP" };
  }
  if (edition === "native-batch" && nativeBatch && !v8FeedbackBatch && Object.hasOwn(m?.implementation ?? {}, "prok-v8-feedback.ts")) {
    // Newer v5/v6/v7 candidates import feedback mode helpers from prok-v8-feedback.ts;
    // historical v5/v6/v7 manifests predate the file and keep their original semantics.
    out["implementation.prok-v8-feedback.ts"] = { value: m.implementation["prok-v8-feedback.ts"], action: "NEW_GROUP" };
  }
  classify(out, "config.", c, configGroups, ["comparison", "controlSuite"]);
  if (c?.controlSuite)
    out["config.controlSuite"] = {
      value: c.controlSuite.sha256,
      action: "REGRADE",
    };
  classify(out, "comparison.", c?.comparison, comparisonGroups);
  // Report observations vary between repeats. Only explicitly classified presentation
  // and measurement conditions affect comparability. A new field needs a policy.
  const reportOutputs =
    "schema run case execution harness publisherTrackedDirty publisher qualification policy grade canonical workload judge caseVersion workModel judgeModel promptSha256 atomicMetrics plannedRequiredUnits nativeObservations qualificationSuite rules temperature taskEvidence status recoveryFormat firstFailures counts coverage questions otherMessages otherMessageCount sequence plan requests comparison claimHistory failures judgeRescoreAgreement".split(
      " ",
    );
  for (const k of Object.keys(r ?? {})) {
    if (!reportOutputs.includes(k))
      out["report." + k] = { value: r[k], action: "REFERENCE_ONLY" };
  }
  if (r?.publisherTrackedDirty === true)
    out["report.dirtyHarness"] = { value: undefined, action: "REFERENCE_ONLY" };
  const judgeFiles = [
    "reader.py",
    "grading.ts",
    "atomic.ts",
    "fact-grading-v1.txt",
    "fact-grading-v2.txt",
    "fact-controls.json",
  ];
  const knownFiles =
    "answer.ts bundle.ts cli.ts comparison.ts deepseek.ts files.ts landlock.py native-profile.ts native-runtime.ts prok-companion.ts prok-go-review.ts prok-go-routing.ts prok-native-wire-pin.ts prok-native-wire.ts prok-tunnel.ts prok-zero-reasoning.ts questions.ts sandbox.ts secretary-capacity.ts secretary-drain.ts series.ts supervisor.mjs target.ts transport.ts experiment.ts experiment-types.ts experiment-policy.ts".split(
      " ",
    );
  if (edition === "native-batch" && nativeBatch) {
    for (const file of nativeBatchFiles)
      out["implementation." + file] = { value: m?.implementation?.[file], action: "NEW_GROUP" };
  }
  for (const [file, value] of Object.entries(m?.implementation ?? {})) {
    if (edition === "native-batch" && (nativeBatchFiles.has(file) || file === "prok-v6-memory.json" || feedbackFiles.has(file) || shellFiles.has(file) || diagnosticAdmissionFiles.has(file))) continue;
    out["implementation." + file] = {
      value,
      action: judgeFiles.includes(file)
        ? "REGRADE"
        : knownFiles.includes(file) &&
            (edition !== "pre-coverage-fix" ||
              !["secretary-drain.ts", "prok-zero-reasoning.ts"].includes(file))
          ? "NEW_GROUP"
          : "REFERENCE_ONLY",
    };
  }
  out.sut = {
    value: m?.sut,
    action: c?.target === "secretary" ? "RERUN" : "NEW_GROUP",
  };
  out.schema = { value: r?.schema, action: "RERENDER" };
  for (const key of [
    "policy",
    "promptSha256",
    "qualificationSuite",
    "rules",
    "temperature",
  ]) {
    if (r && Object.hasOwn(r, key))
      out["grade." + key] = { value: r[key], action: "REGRADE" };
  }
  for (const key of [
    "suite",
    "source",
    "workModel",
    "judgeModel",
    "judgePolicy",
    "provider",
  ]) {
    if (m?.[key] == null)
      out["manifest." + key] = { value: undefined, action: "REFERENCE_ONLY" };
  }
  if (
    !Object.keys(m?.implementation ?? {}).length ||
    !c?.target ||
    !c?.workload ||
    !r?.questions ||
    !r?.promptSha256
  )
    out["required.evidence"] = { value: undefined, action: "REFERENCE_ONLY" };
  out["case.questions"] = { value: s.expectedQuestionIds, action: "NEW_GROUP" };
  return out;
}
function identity(s: Slot) {
  const m = s.manifest,
    r = s.report;
  const roles: Record<
    string,
    {
      ids: Set<string>;
      versions: Set<string>;
      fingerprints: Set<string>;
      providers: Set<string>;
      servedModels: Set<string>;
      missing: boolean;
      unverified: boolean;
    }
  > = {};
  let contradiction = false,
    missing = false,
    unverified = false;
  for (const q of r?.requests ?? []) {
    const judge = q.kind === "judge";
    if (!judge && q.kind !== "workload") {
      missing = true;
      continue;
    }
    const name = judge ? "judge" : "workload." + (q.role ?? "default");
    const entry = (roles[name] ??= {
      ids: new Set(),
      versions: new Set(),
      fingerprints: new Set(),
      providers: new Set(),
      servedModels: new Set(),
      missing: false,
      unverified: false,
    });
    const ids = (q.models ?? []).filter(
      (x: unknown) => typeof x === "string" && x.length > 0,
    );
    const expected = judge
      ? m?.judgeModel === goModel && m?.config?.judge === "hermes-go"
        ? [goModel, goCanonicalModel]
        : [m?.judgeModel]
      : [m?.config?.comparison?.release?.returnedModel ?? m?.workModel];
    if (!ids.length || !expected.some(Boolean)) entry.missing = true;
    if (
      expected.some(Boolean) &&
      q.servedIdentity?.model &&
      !expected.includes(q.servedIdentity.model) &&
      !ids.includes(q.servedIdentity.model)
    )
      contradiction = true;
    for (const id of ids) {
      entry.ids.add(id);
      if (expected.some(Boolean) && expected.every((x) => x !== id))
        contradiction = true;
    }
    const version = q.reportedVersion ?? q.servedIdentity?.version,
      fp = q.servedIdentity?.fingerprint;
    if (
      q.reportedVersion &&
      q.servedIdentity?.version &&
      q.reportedVersion !== q.servedIdentity.version
    )
      contradiction = true;
    if (version) entry.versions.add(version);
    if (fp) entry.fingerprints.add(fp);
    if (q.servedIdentity?.provider)
      entry.providers.add(q.servedIdentity.provider);
    if (q.servedIdentity?.model) entry.servedModels.add(q.servedIdentity.model);
    if (!version && !fp) entry.unverified = true;
    if (
      !judge &&
      version &&
      m?.config?.comparison?.release?.model &&
      version !== m.config.comparison.release.model
    )
      contradiction = true;
  }
  const fixture =
    m?.config?.workload === "fixture" && m.config.judge === "fixture";
  for (const e of Object.values(roles)) {
    if (
      e.ids.size > 1 ||
      e.versions.size > 1 ||
      e.fingerprints.size > 1 ||
      e.providers.size > 1 ||
      e.servedModels.size > 1
    )
      contradiction = true;
    missing ||= e.missing;
    unverified ||= e.unverified;
  }
  if (
    !fixture &&
    (!roles.judge || !Object.keys(roles).some((k) => k.startsWith("workload.")))
  )
    missing = true;
  const values = Object.fromEntries(
    Object.entries(roles).map(([k, v]) => [
      k,
      {
        ids: [...v.ids].sort(),
        versions: [...v.versions].sort(),
        fingerprints: [...v.fingerprints].sort(),
        providers: [...v.providers].sort(),
        servedModels: [...v.servedModels].sort(),
      },
    ]),
  );
  return { values, contradiction, missing, unverified, fixture };
}
export function describeCompatibility(
  left: Slot,
  right: Slot,
  edition: PolicyEdition = "native-batch",
) {
  const l = projection(left, edition),
    r = projection(right, edition),
    a = identity(left),
    b = identity(right);
  const sameParent = left.parent !== null && left.parent === right.parent;
  const fields: {
    field: string;
    status: string;
    action: Action;
    left: string | null;
    right: string | null;
  }[] = [];
  function record(
    field: string,
    status: string,
    action: Action,
    x?: unknown,
    y?: unknown,
  ) {
    fields.push({
      field,
      status,
      action,
      left: x === undefined ? null : digest(x),
      right: y === undefined ? null : digest(y),
    });
  }
  for (const k of [...new Set([...Object.keys(l), ...Object.keys(r)])].sort()) {
    const x = l[k],
      y = r[k];
    // Optional field presence is itself a classified change. Required missing values fail closed.
    const absent = [x, y].some((f) => f && f.value === undefined);
    const action = x?.action ?? y.action;
    const equal = x && y && !absent && digest(x.value) === digest(y.value);
    record(
      k,
      absent || action === "REFERENCE_ONLY"
        ? "UNKNOWN"
        : equal
          ? "EQUAL"
          : "DIFFERENT",
      absent || action === "REFERENCE_ONLY"
        ? "REFERENCE_ONLY"
        : equal
          ? "COMPATIBLE"
          : action,
      x?.value,
      y?.value,
    );
  }
  let contradiction = a.contradiction || b.contradiction;
  let incompleteAttestation = false;
  for (const role of new Set([
    ...Object.keys(a.values),
    ...Object.keys(b.values),
  ])) {
    const x = a.values[role],
      y = b.values[role];
    const unknownRole = !x?.ids.length || !y?.ids.length;
    const conflict =
      x &&
      y &&
      (
        [
          "ids",
          "versions",
          "fingerprints",
          "providers",
          "servedModels",
        ] as const
      ).some(
        (k) => x[k].length && y[k].length && digest(x[k]) !== digest(y[k]),
      );
    if (sameParent && conflict) contradiction = true;
    if (
      x &&
      y &&
      !["versions", "fingerprints"].some((key) => {
        const k = key as "versions" | "fingerprints";
        return x[k].length && y[k].length;
      })
    )
      incompleteAttestation = true;
    record(
      "serving." + role,
      unknownRole ? "UNKNOWN" : conflict ? "DIFFERENT" : "EQUAL",
      unknownRole
        ? "REFERENCE_ONLY"
        : conflict
          ? role === "judge"
            ? "REGRADE"
            : "NEW_GROUP"
          : "COMPATIBLE",
      x,
      y,
    );
  }
  const snapshot = (s: Slot) =>
    (s as Slot & { publicationSnapshots?: { workload: string; judge: string } })
      .publicationSnapshots;
  const knownSnapshot = [left, right].every(
    (s) => snapshot(s)?.workload && snapshot(s)?.judge,
  );
  const unverified = a.unverified || b.unverified || incompleteAttestation;
  const releaseStratum =
    a.fixture && b.fixture
      ? "SCRIPTED_FIXTURE"
      : a.missing || b.missing
        ? "UNKNOWN"
        : unverified &&
            sameParent &&
            !contradiction &&
            fields.every((f) =>
              ["COMPATIBLE", "RERENDER"].includes(f.action),
            ) &&
            knownSnapshot &&
            digest(snapshot(left)) === digest(snapshot(right))
          ? "SAME_PARENT_RELEASE_UNVERIFIED"
          : unverified
            ? "UNKNOWN"
            : "VERIFIED";
  record(
    "serving.release",
    contradiction ? "CONTRADICTION" : releaseStratum,
    contradiction || releaseStratum === "UNKNOWN"
      ? "REFERENCE_ONLY"
      : "COMPATIBLE",
  );
  const action = fields.reduce<Action>(
    (v, f) => (ranks.indexOf(f.action) > ranks.indexOf(v) ? f.action : v),
    "COMPATIBLE",
  );
  const group = (p: Projection, id: ReturnType<typeof identity>, s: Slot) =>
    digest({
      version: 1,
      fields: Object.fromEntries(
        Object.entries(p)
          .filter(([, f]) => f.action !== "RERENDER")
          .map(([k, f]) => [k, f.value]),
      ),
      roles: id.values,
      publication: snapshot(s) ?? null,
      parent: id.unverified ? s.parent : null,
    });
  return {
    version: 1,
    action,
    reason: reasons[action],
    fields,
    releaseStratum,
    identityContradiction: contradiction,
    sameParent,
    groupDigests: [group(l, a, left), group(r, b, right)],
    repeatIndices: [left.repeat, right.repeat],
    referenceDigests: [left.canonicalIndexSha256, right.canonicalIndexSha256],
  };
}

const registry = {
  requiredHit: [
    "ratio",
    "question.metrics.requiredHit",
    "graded required facts",
  ],
  correctionRequiredHit: [
    "ratio",
    "question.metrics.requiredHit",
    "required facts on frozen correction questions",
  ],
  correctionContradiction: [
    "ratio",
    "question.metrics.contradiction",
    "contradiction judgments on frozen correction questions",
  ],
  executionCoverage: [
    "ratio",
    "question.verdict",
    "executed observations / planned questions",
  ],
  gradingCoverage: [
    "ratio",
    "question.verdict",
    "graded observations / planned questions",
  ],
  targetLatencyMs: ["ms", "execution.durationMs", "sealed target execution"],
  targetCashUSD: [
    "USD",
    "requests[workload].cash",
    "settled workload cash only",
  ],
  targetListPriceUSD: [
    "USD",
    "requests[workload].cost",
    "settled workload list-price cost only",
  ],
  intentContinuity: ["ratio", null, "no intent oracle on this case"],
  authorityEffects: [
    "ratio",
    null,
    "no authority or effect oracle on this case",
  ],
} as const;
type Metric = keyof typeof registry;
type Threshold = {
  metric: Metric;
  unit: string;
  reducer: "pooled" | "every-repeat";
  operator: "<" | "<=" | "=" | ">=" | ">";
  threshold: string;
  minimumCoverage: string;
  questionIds?: string[];
};
type Policy = {
  version: 1;
  allowSameParentReleaseUnverified: boolean;
  thresholds: Threshold[];
};
type Fraction = { n: bigint; d: bigint };
function check(condition: unknown, msg: string): asserts condition {
  if (!condition) throw new Error("Invalid experiment policy: " + msg);
}
const decimalPattern = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
function decimal(v: string): Fraction {
  const [whole, part = ""] = v.split(".");
  return { n: BigInt(whole + part), d: 10n ** BigInt(part.length) };
}
function cmp(a: Fraction, b: Fraction) {
  const difference = a.n * b.d - b.n * a.d;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}
function matches(a: Fraction, t: Threshold) {
  const c = cmp(a, decimal(t.threshold));
  return { "<": c < 0, "<=": c <= 0, "=": c === 0, ">=": c >= 0, ">": c > 0 }[
    t.operator
  ];
}
function keys(value: any, allowed: string[]) {
  return obj(value) && Object.keys(value).every((key) => allowed.includes(key));
}
export function validateExperimentPolicy(
  policy: unknown,
  questionIds: string[],
): asserts policy is Policy {
  const p = policy as Policy;
  check(
    keys(p, ["version", "allowSameParentReleaseUnverified", "thresholds"]) &&
      p.version === 1 &&
      typeof p.allowSameParentReleaseUnverified === "boolean" &&
      Array.isArray(p.thresholds) &&
      p.thresholds.length,
    "version or thresholds",
  );
  for (const t of p.thresholds) {
    check(
      keys(t, [
        "metric",
        "operator",
        "threshold",
        "minimumCoverage",
        "unit",
        "reducer",
        "questionIds",
      ]) && Object.hasOwn(registry, t.metric),
      "unknown measurement",
    );
    check(
      registry[t.metric][0] === t.unit &&
        (t.reducer === "every-repeat" ||
          (t.reducer === "pooled" && t.unit === "ratio")),
      "incompatible unit or reducer",
    );
    check(["<", "<=", "=", ">=", ">"].includes(t.operator), "operator");
    for (const v of [t.minimumCoverage, t.threshold])
      check(
        typeof v === "string" && v.length <= 100 && decimalPattern.test(v),
        "exact decimal string required",
      );
    const one = { n: 1n, d: 1n };
    check(
      cmp(decimal(t.minimumCoverage), one) <= 0 &&
        (t.unit !== "ratio" || cmp(decimal(t.threshold), one) <= 0),
      "ratio outside unit interval",
    );
    if (t.questionIds !== undefined || t.metric.startsWith("correction")) {
      check(
        t.unit === "ratio" &&
          Array.isArray(t.questionIds) &&
          t.questionIds.length > 0 &&
          new Set(t.questionIds).size === t.questionIds.length &&
          t.questionIds.every((id) => questionIds.includes(id)),
        "invalid predeclared question subset",
      );
    }
  }
}
const graded = new Set(["PASS", "PARTIAL", "FAIL"]);
const observed = new Set([...graded, "MISSING", "JUDGE_FAILED"]);
function amount(v: any): Fraction | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
  const [mantissa, exponent = "0"] = v.toString().split("e"),
    f = decimal(mantissa);
  const power = Number(exponent);
  return {
    n: f.n * 10n ** BigInt(Math.max(0, power)),
    d: f.d * 10n ** BigInt(Math.max(0, -power)),
  };
}
function measure(slot: Slot, t: Threshold, edition: PolicyEdition) {
  const ids = t.questionIds ?? slot.expectedQuestionIds;
  const rows = ids.map((id) =>
    slot.report?.questions?.find((r: any) => r.id === id),
  );
  const executed = rows.filter((r) => observed.has(r?.verdict)).length,
    scored = rows.filter((r) => graded.has(r?.verdict)).length;
  let covered = executed,
    value: Fraction | null = null;
  const roles = new Set<string>();
  if (t.metric === "executionCoverage" || t.metric === "gradingCoverage") {
    // A sealed NOT_EXECUTED or JUDGE_FAILED outcome is evidence about
    // coverage. Its zero contribution belongs in the rate, not the evidence gate.
    const successes = t.metric === "gradingCoverage" ? scored : executed;
    if (edition === "pre-coverage-fix") {
      covered = successes;
      if (ids.length && slot.report)
        value = { n: BigInt(successes), d: BigInt(ids.length) };
    } else {
      covered = rows.filter(
        (row) => observed.has(row?.verdict) || row?.verdict === "NOT_EXECUTED",
      ).length;
      if (ids.length && covered === ids.length)
        value = {
          n: BigInt(t.metric === "gradingCoverage" ? scored : executed),
          d: BigInt(ids.length),
        };
    }
  } else if (t.metric === "targetLatencyMs") {
    if (Number.isSafeInteger(slot.durationMs) && slot.durationMs! >= 0)
      value = { n: BigInt(slot.durationMs!), d: 1n };
  } else if (t.unit === "USD") {
    const req =
      slot.report?.requests?.filter((q: any) => q.kind === "workload") ?? [];
    if (req.length) {
      value = { n: 0n, d: 1n };
      for (const q of req) {
        roles.add(q.role ?? "workload");
        const x = amount(t.metric === "targetCashUSD" ? q.cash : q.cost);
        if (!x || q.settled !== true) {
          value = null;
          break;
        }
        const d: bigint = x.d > value.d ? x.d : value.d;
        value = { n: value.n * (d / value.d) + x.n * (d / x.d), d };
      }
    }
  } else {
    let n = 0n,
      d = 0n;
    covered = 0;
    for (const row of rows) {
      const m =
        row?.metrics?.[
          t.metric === "correctionContradiction"
            ? "contradiction"
            : "requiredHit"
        ];
      const scoredBlank =
        edition !== "pre-coverage-fix" &&
        row?.verdict === "MISSING" &&
        row.scoringPath === "MISSING";
      // The child assigns absent required facts to an observed blank locally.
      // Keep its metric units separate from the question-level judge verdict.
      if (
        (!graded.has(row?.verdict) && !scoredBlank) ||
        !Number.isSafeInteger(m?.numerator) ||
        !Number.isSafeInteger(m.denominator) ||
        m.numerator < 0 ||
        m.numerator > m.denominator ||
        (m.denominator <= 0 &&
          !(
            m.denominator === 0 &&
            scoredBlank &&
            t.metric === "correctionContradiction"
          ))
      )
        continue;
      covered++;
      n += BigInt(m.numerator);
      d += BigInt(m.denominator);
    }
    if (d) value = { n, d };
  }
  const enough =
    ids.every((id) => slot.expectedQuestionIds.includes(id)) &&
    ids.length > 0 &&
    cmp(
      { n: BigInt(covered), d: BigInt(ids.length) },
      decimal(t.minimumCoverage),
    ) >= 0;
  return {
    value,
    enough,
    covered,
    planned: ids.length,
    roles: [...roles].sort(),
    repeat: slot.repeat,
  };
}
function serialize(f: Fraction | null) {
  return f ? { numerator: f.n.toString(), denominator: f.d.toString() } : null;
}
export function evaluatePolicy(
  policy: any,
  slots: Slot[],
  context: { retrospective: boolean; parent: string },
  edition: PolicyEdition = "native-batch",
) {
  const retrospective =
    context.retrospective || slots.some((s) => s.parent !== context.parent);
  const base = { version: 1, retrospective };
  // A true serving contradiction invalidates the affected measurement even when
  // the configured reducer does not pool rates.
  const identityConflict = slots.some(
    (s, i) =>
      identity(s).contradiction ||
      slots
        .slice(0, i)
        .some(
          (prior) =>
            prior.parent === s.parent &&
            s.parent !== null &&
            describeCompatibility(prior, s).identityContradiction,
        ),
  );
  if (policy == null)
    return {
      ...base,
      policyDigest: null,
      qualification: "UNASSESSED",
      productUsability: "UNASSESSED",
      thresholds: [],
    };
  const expectedIds = slots[0]?.expectedQuestionIds ?? [];
  // The parent validated its prospective subset against the selected case. An
  // older reference may lack one or more of those questions.
  const declaredIds =
    retrospective && Array.isArray(policy.thresholds)
      ? policy.thresholds.flatMap((t: any) =>
          Array.isArray(t?.questionIds) ? t.questionIds : [],
        )
      : [];
  validateExperimentPolicy(policy, [...expectedIds, ...declaredIds]);
  const thresholds = policy.thresholds.map((t) => {
    const [unit, producer, applicability] = registry[t.metric];
    const measurements = producer
      ? slots.map((s) => measure(s, t, edition))
      : [];
    const evidence = measurements.map(({ value, ...rest }) => ({
      ...rest,
      value: serialize(value),
    }));
    const eligible = measurements.filter(
      (m) => m.value && m.enough && m.covered > 0,
    );
    const complete =
      eligible.length > 0 && eligible.length === measurements.length;
    let status: string = "INSUFFICIENT_EVIDENCE",
      pooled: Fraction | null = null;
    if (!producer) status = "UNSUPPORTED";
    else if (!identityConflict) {
      if (t.reducer === "every-repeat") {
        if (
          (complete || edition === "counterexample" || edition === "native-batch") &&
          eligible.some((m) => !matches(m.value!, t))
        )
          status = "FAIL";
        else if (complete) status = "PASS";
      } else if (complete) {
        const compatible = slots.every((s) => {
          const pair = describeCompatibility(slots[0], s, edition);
          return (
            s.parent === context.parent &&
            pair.sameParent &&
            pair.action === "COMPATIBLE" &&
            (pair.releaseStratum !== "SAME_PARENT_RELEASE_UNVERIFIED" ||
              (!retrospective && policy.allowSameParentReleaseUnverified))
          );
        });
        if (compatible) {
          pooled = measurements.reduce(
            (a, m) => ({ n: a.n + m.value!.n, d: a.d + m.value!.d }),
            { n: 0n, d: 0n },
          );
          status = matches(pooled, t) ? "PASS" : "FAIL";
        }
      }
    }
    return {
      ...t,
      unit,
      producer,
      applicability,
      status,
      evidence: producer ? evidence : [],
      pooled: serialize(pooled),
    };
  });
  const qualification = thresholds.some((t) => t.status === "FAIL")
    ? "FAIL"
    : thresholds.every((t) => t.status === "PASS")
      ? "PASS"
      : "UNASSESSED";
  return {
    ...base,
    policyDigest: digest(policy),
    qualification,
    productUsability:
      retrospective || qualification === "UNASSESSED"
        ? "UNASSESSED"
        : "ASSESSED_FOR_SELECTED_POLICY_ONLY",
    thresholds,
  };
}
