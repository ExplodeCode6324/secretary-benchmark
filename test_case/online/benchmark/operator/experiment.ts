import fs from "node:fs";
import { OwnedTargetExitPending } from "./sandbox.ts";
import path from "node:path";
import {
  repository,
  deploymentGuard,
  lease,
  LeaseBusy,
  requireThat,
  noLinks,
  sha,
} from "../io.ts";
import {
  bound,
  config,
  dir,
  load,
  openSeal,
  put,
  rootFor,
  seal,
} from "./files.ts";
import {
  emitReports,
  evaluateOperatorChild,
  meter,
  operatorCommand,
  prepareOperatorChild,
  writeReport,
} from "./cli.ts";
import { accountDirectory, checkRoute } from "./transport.ts";
import { initialOutcomes } from "./series.ts";
import { verifyBundle } from "./bundle.ts";
import {
  describeCompatibility,
  historicalPolicyEdition,
  evaluatePolicy,
  validateExperimentPolicy,
} from "./experiment-policy.ts";
import type { ExperimentEvidence } from "./experiment-types.ts";

interface Reference {
  name: string;
  path: string;
  sha256: string;
}
interface Slot {
  repeat: number;
  id: string;
  digest: string;
}
interface FrozenExperiment {
  reportVersion?: 2;
  comparisonEdition?: "native-batch";
  kind: "experiment";
  version: 1;
  id: string;
  childInputSha256: string;
  accountScope: string | null;
  questionIds: string[];
  slots: Slot[];
  resumeAfterReconciliation: boolean;
  policy: any;
  references: Omit<Reference, "path">[];
  limits: {
    workload: number;
    judge: number;
    perSlot: { workload: number; judge: number };
  };
  target: string;
  workload: string;
  judge: string;
}
interface FinishedSlot {
  repeat: number;
  id: string;
  status: string;
  error: string | null;
  startedAt: string;
  endedAt: string;
  previousGapMs: number | null;
  requests: ReturnType<typeof meter>;
  manifestDigest: string;
  reportDigest: string | null;
  executionDigest?: string | null;
}
const parentFolder = (id: string) => {
  requireThat(
    typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(id),
    "Invalid experiment id",
  );
  const root = path.join(repository, ".local/benchmark/experiments", id);
  deploymentGuard(repository, root);
  return root;
};
const slotFile = (root: string, n: number, name: string) =>
  path.join(root, "slots", String(n), name + ".json");
const dateNow = () => new Date().toISOString();
function exactKeys(row: any, allowed: string[]) {
  requireThat(
    row &&
      typeof row === "object" &&
      !Array.isArray(row) &&
      Object.keys(row).every((k) => allowed.includes(k)),
    "Invalid experiment configuration fields",
  );
}
function verifyOrSeal(file: string, data: unknown) {
  if (fs.existsSync(file))
    requireThat(
      bound(openSeal(file)) === bound(data),
      "Experiment binding changed: " + path.basename(file),
    );
  else seal(file, data);
}
function questionIds(m: any): string[] {
  return (
    m.suite.timeline
      ?.filter((e: any) => e.type === "question")
      .map((e: any) => e.id) ?? [m.config.case]
  );
}
function prepare(file: string) {
  const raw = load(path.resolve(file));
  exactKeys(raw, [
    "kind",
    "version",
    "id",
    "child",
    "repeats",
    "references",
    "policy",
    "resumeAfterReconciliation",
  ]);
  const root = parentFolder(raw.id);
  const count = raw.repeats ?? 1;
  requireThat(
    raw.kind === "experiment" &&
      raw.version === 1 &&
      (raw.resumeAfterReconciliation === undefined ||
        typeof raw.resumeAfterReconciliation === "boolean") &&
      typeof raw.child === "string" &&
      raw.child.length &&
      Number.isSafeInteger(count) &&
      count > 0 &&
      count <= 1000,
    "Expected experiment v1, one child config and 1..1000 repeats",
  );
  const base = path.dirname(path.resolve(file));
  const childFile = path.resolve(base, raw.child);
  const child = config(childFile);
  const live = ["opencode-go", "deepseek"].includes(child.workload);
  const account =
    live || process.env.BENCHMARK_OPERATOR_ACCOUNT
      ? accountDirectory()
      : undefined;
  let accountScope: string | null = null;
  if (account) {
    const stat = fs.statSync(account, { bigint: true });
    accountScope = bound([
      fs.realpathSync(account),
      stat.dev.toString(),
      stat.ino.toString(),
    ]);
  }
  requireThat(
    child.comparison?.phase !== "smoke",
    "Experiment measurements require a formal condition",
  );
  const refs: Reference[] = raw.references ?? [];
  requireThat(Array.isArray(refs), "Expected a reference list");
  const names = new Set<string>();
  const references = refs.map((r) => {
    exactKeys(r, ["name", "path", "sha256"]);
    requireThat(
      typeof r.name === "string" &&
        /^[a-z0-9][a-z0-9-]{0,63}$/.test(r.name) &&
        !names.has(r.name) &&
        typeof r.path === "string" &&
        r.path.length &&
        /^[a-f0-9]{64}$/.test(r.sha256),
      "Invalid reference descriptor",
    );
    names.add(r.name);
    return { ...r, path: path.resolve(base, r.path) };
  });
  const childInputSha256 = sha(fs.readFileSync(childFile));
  const identity = bound({
    id: raw.id,
    childInputSha256,
    accountScope,
    resumeAfterReconciliation: raw.resumeAfterReconciliation ?? false,
    child: bound(child),
    count,
    references: references.map(({ name, sha256 }) => ({ name, sha256 })),
    policy: raw.policy ?? null,
  });
  const children = Array.from({ length: count }, (_, i) => {
    const cohort = "experiment-" + identity.slice(0, 32) + "-" + (i + 1);
    return prepareOperatorChild({ ...child, cohort }, false);
  });
  const ids = questionIds(children[0].m);
  if (raw.policy !== undefined) validateExperimentPolicy(raw.policy, ids);
  const perSlot = {
    workload: child.maxWorkloadCalls,
    judge: child.maxJudgeCalls,
  };
  const slots = children.map(({ m }, i) => {
    const digest = bound(m);
    const h = bound(["experiment-child-v1", identity, i + 1, digest]);
    const id = [
      h.slice(0, 8),
      h.slice(8, 12),
      h.slice(12, 16),
      h.slice(16, 20),
      h.slice(20, 32),
    ].join("-");
    return { repeat: i + 1, id, digest };
  });
  const plan: FrozenExperiment = {
    reportVersion: 2,
    comparisonEdition: "native-batch",
    kind: "experiment",
    version: 1,
    id: raw.id,
    childInputSha256,
    accountScope,
    questionIds: ids,
    slots,
    resumeAfterReconciliation: raw.resumeAfterReconciliation ?? false,
    references: references.map(({ name, sha256 }) => ({ name, sha256 })),
    policy: raw.policy ?? null,
    limits: {
      workload: perSlot.workload * count,
      judge: perSlot.judge * count,
      perSlot,
    },
    target: child.target,
    workload: child.workload,
    judge: child.judge,
  };
  requireThat(
    Number.isSafeInteger(plan.limits.workload) &&
      Number.isSafeInteger(plan.limits.judge),
    "Aggregate limit overflow",
  );
  return { plan, children, references, root, childFile, account };
}

function importReference(ref: Reference, target?: string) {
  const index = path.join(ref.path, "bundle.json");
  noLinks(index);
  requireThat(
    sha(fs.readFileSync(index)) === ref.sha256,
    "Reference bundle index mismatch",
  );
  verifyBundle(ref.path);
  if (!target) return;
  const members = openSeal(index).members;
  for (const [name, digest] of Object.entries({
    ...members,
    "bundle.json": ref.sha256,
  })) {
    const src = path.join(ref.path, name),
      dest = path.join(target, name);
    noLinks(src);
    noLinks(dest);
    const bytes = fs.readFileSync(src);
    requireThat(sha(bytes) === digest, "Reference changed during import");
    if (fs.existsSync(dest))
      requireThat(
        sha(fs.readFileSync(dest)) === digest,
        "Invalid private reference copy",
      );
    else put(dest, bytes);
  }
  verifyBundle(target);
}

function publicationSnapshots(source: string, judgeFile: string) {
  const workFile = path.join(source, "route.json");
  if (!fs.existsSync(workFile) || !fs.existsSync(judgeFile)) return {};
  const work = load(workFile),
    judge = openSeal(judgeFile);
  const workload = work.release?.catalogueSha256 ?? work.provenance_sha256;
  if (
    typeof workload !== "string" ||
    typeof judge.provenance_sha256 !== "string"
  )
    return {};
  return { publicationSnapshots: { workload, judge: judge.provenance_sha256 } };
}
function evidence(
  root: string,
  plan: FrozenExperiment,
  slot: Slot,
): ExperimentEvidence {
  const source = rootFor(slot.id);
  const finished = slotFile(root, slot.repeat, "finished");
  const result: FinishedSlot | null = fs.existsSync(finished)
    ? openSeal(finished)
    : null;
  const manifestFile = path.join(source, "manifest.json");
  const m = fs.existsSync(manifestFile) ? openSeal(manifestFile) : null;
  requireThat(!m || bound(m) === slot.digest, "Foreign child manifest");
  const execution = path.join(source, "execution.json");
  let e =
    result?.executionDigest !== null && fs.existsSync(execution)
      ? openSeal(execution)
      : null;
  if (typeof result?.executionDigest === "string") {
    requireThat(
      e && bound(e) === result.executionDigest,
      "Changed execution at slot closure",
    );
  } else if (
    result &&
    !result.reportDigest &&
    result.executionDigest === undefined &&
    e?.partial &&
    e.schema === 2
  ) {
    // Older receipts omitted the execution binding. A recovered prefix records
    // its sealing time as the original series start plus its wall-clock duration.
    const start = openSeal(path.join(source, "series-started.json"));
    requireThat(
      start.id === slot.id &&
        start.manifest === slot.digest &&
        Number.isFinite(start.at) &&
        Number.isFinite(e.durationMs),
      "Foreign recovered prefix",
    );
    const sealedAt = start.at + e.durationMs;
    if (sealedAt > Date.parse(result.endedAt)) e = null;
  }
  requireThat(
    !e || (e.id === slot.id && bound(e.manifest) === slot.digest),
    "Foreign child execution",
  );
  let report = null;
  if (result?.reportDigest) {
    const dest = path.join(root, "child-reports", String(slot.repeat));
    const r = writeReport(source, "original", dest);
    requireThat(
      sha(fs.readFileSync(r.json)) === result.reportDigest,
      "Changed canonical child report",
    );
    report = load(r.json);
  } else if (result && e?.manifest.suite.timeline) {
    const questions = initialOutcomes(e);
    report = {
      status: "UNGRADED",
      questions,
      requests: result.requests,
      coverage: {
        planned: questions.length,
        executed: questions.filter((q) => q.inputId).length,
        graded: 0,
      },
    };
  }
  return {
    repeat: slot.repeat,
    parent: bound(plan),
    manifest: m,
    report,
    durationMs: e?.durationMs ?? null,
    expectedQuestionIds: plan.questionIds,
    canonicalIndexSha256: null,
    ...publicationSnapshots(
      source,
      slotFile(root, slot.repeat, "judge-publication"),
    ),
  };
}
function referenceEvidence(
  root: string,
  ref: FrozenExperiment["references"][number],
): ExperimentEvidence {
  const source = path.join(root, "references", ref.name);
  const index = path.join(source, "bundle.json");
  requireThat(
    sha(fs.readFileSync(index)) === ref.sha256,
    "Changed imported index",
  );
  const e = verifyBundle(source);
  const original = writeReport(
    source,
    "original",
    path.join(root, "reference-reports", ref.name),
  );
  return {
    parent: null,
    repeat: e.manifest.config.repeat,
    manifest: e.manifest,
    report: load(original.json),
    expectedQuestionIds: questionIds(e.manifest),
    durationMs: e.durationMs ?? null,
    canonicalIndexSha256: ref.sha256,
  };
}
function verifiedReportInputs(root: string, plan: FrozenExperiment) {
  return {
    slots: plan.slots.map((s) => evidence(root, plan, s)),
    references: plan.references.map((r) => referenceEvidence(root, r)),
    receipts: receiptDigest(root, plan),
  };
}
function terminalReport(
  root: string,
  plan: FrozenExperiment,
  inputs: ReturnType<typeof verifiedReportInputs>,
) {
  const { slots, references } = inputs;
  requireThat(
    (plan.reportVersion === undefined && plan.comparisonEdition === undefined) ||
      (plan.reportVersion === 2 && (plan.comparisonEdition === undefined || plan.comparisonEdition === "native-batch")),
    "Unknown experiment report version",
  );
  const edition =
    plan.reportVersion === 2
      ? plan.comparisonEdition ?? "counterexample"
      : historicalPolicyEdition(slots, references.length > 0);
  const rows = plan.slots.map((slot, i) => {
    const end = slotFile(root, slot.repeat, "finished");
    const receipt: FinishedSlot | null = fs.existsSync(end)
      ? openSeal(end)
      : null;
    const report = slots[i].report;
    const questions = plan.questionIds.map((id) => {
      const q = report?.questions?.find((v: any) => v.id === id);
      return {
        id,
        verdict: q?.verdict ?? report?.verdict ?? "NOT_EXECUTED",
        executed: q
          ? Boolean(q.inputId)
          : Boolean(report?.coverage?.executed === 1 && !report?.questions),
      };
    });
    return {
      repeat: slot.repeat,
      run: slot.id,
      status: receipt?.status ?? "NOT_STARTED",
      error: receipt?.error ?? null,
      continuation: fs.existsSync(slotFile(root, slot.repeat, "continuation"))
        ? openSeal(slotFile(root, slot.repeat, "continuation"))
        : null,
      startedAt: receipt?.startedAt ?? null,
      endedAt: receipt?.endedAt ?? null,
      gapSincePriorSlotMs: receipt?.previousGapMs ?? null,
      executionMs: slots[i].durationMs,
      reportSha256: receipt?.reportDigest ?? null,
      questions,
      coverage: report?.coverage ?? {
        planned: plan.questionIds.length,
        executed: 0,
        graded: 0,
      },
      roleLedger: roleLedger(receipt?.requests ?? []),
      firstFailures: report?.firstFailures ?? report?.failures ?? [],
      metrics: report?.atomicMetrics ?? null,
      observedEffects: report?.taskEvidence ?? report?.effects ?? null,
    };
  });
  const coverage = rows.reduce(
    (a, r) => ({
      planned: a.planned + r.coverage.planned,
      executed: a.executed + r.coverage.executed,
      graded: a.graded + r.coverage.graded,
    }),
    { planned: 0, executed: 0, graded: 0 },
  );
  return {
    schema: 1,
    experiment: plan.id,
    freeze: bound(plan),
    status: rows.every((r) => r.status === "COMPLETE")
      ? "COMPLETE"
      : "INCOMPLETE",
    target: plan.target,
    workload: plan.workload,
    judge: plan.judge,
    limits: plan.limits,
    roleLedger: roleLedger(
      plan.slots.flatMap((s) => {
        const end = slotFile(root, s.repeat, "finished");
        return fs.existsSync(end) ? openSeal(end).requests : [];
      }),
    ),
    coverage,
    slots: rows,
    compatibility: references.map((r, i) => ({
      reference: plan.references[i],
      coverage: r.report?.coverage ?? null,
      metrics: r.report?.atomicMetrics ?? null,
      observedEffects: r.report?.taskEvidence ?? r.report?.effects ?? null,
      durationMs: r.durationMs,
      roleLedger: roleLedger(r.report?.requests ?? []),
      questions: r.expectedQuestionIds.map((id) => ({
        id,
        verdict:
          r.report?.questions?.find((q: any) => q.id === id)?.verdict ??
          r.report?.verdict ??
          "NOT_EXECUTED",
      })),
      decisions: slots.map((s) => describeCompatibility(s, r, edition)),
      retrospectivePolicy: plan.policy
        ? evaluatePolicy(
            plan.policy,
            [r],
            {
              retrospective: true,
              parent: bound(plan),
            },
            edition,
          )
        : null,
    })),
    qualification: plan.policy
      ? evaluatePolicy(
          plan.policy,
          slots,
          {
            retrospective: false,
            parent: bound(plan),
          },
          edition,
        )
      : {
          qualification: "UNASSESSED",
          productUsability: "UNASSESSED",
          thresholds: [],
        },
  };
}
function roleLedger(requests: ReturnType<typeof meter>) {
  const groups = [...new Set(requests.map((q) => q.role ?? q.kind))];
  return groups.map((role) => {
    const rows = requests.filter((q) => (q.role ?? q.kind) === role);
    const total = (get: (q: (typeof rows)[number]) => unknown) => {
      const numbers = rows
        .map(get)
        .filter(
          (v): v is number => typeof v === "number" && Number.isFinite(v),
        );
      return {
        known: numbers.length ? numbers.reduce((a, b) => a + b, 0) : null,
        unknown: rows.length - numbers.length,
      };
    };
    return {
      role,
      reserved: rows.length,
      settled: rows.filter((q) => q.settled).length,
      returnedModelIds: [...new Set(rows.flatMap((q) => q.models))],
      promptTokens: total((q) => q.usage?.prompt_tokens),
      outputTokens: total((q) => q.usage?.completion_tokens),
      cacheHitTokens: total(
        (q) =>
          q.usage?.prompt_cache_hit_tokens ??
          q.usage?.prompt_tokens_details?.cached_tokens,
      ),
      cashUSD: total((q) => q.cash),
      listUSD: total((q) => q.cost),
      requestLatencyMs: total((q) => q.elapsedMs),
    };
  });
}
function buildExperimentReport(
  root: string,
  plan: FrozenExperiment,
  inputs = verifiedReportInputs(root, plan),
) {
  const report = terminalReport(root, plan, inputs);
  const md = [
    "# Benchmark experiment " + plan.id,
    "",
    report.status,
    "",
    "| Repeat | Status | Executed / graded / planned | Target duration (ms) | First error |",
    "|---|---|---|---:|---|",
    ...report.slots.map(
      (r) =>
        `| ${r.repeat} | ${r.status} | ${r.coverage.executed} / ${r.coverage.graded} / ${r.coverage.planned} | ${r.executionMs ?? "unknown"} | ${(r.error ?? "").replace(/[|\n]/g, " ")} |`,
    ),
    "",
    "| Repeat | Question | Verdict |",
    "|---|---|---|",
    ...report.slots.flatMap((s) =>
      s.questions.map((q) => `| ${s.repeat} | ${q.id} | ${q.verdict} |`),
    ),
    "",
    "## Comparisons",
    "",
    ...report.compatibility.map(
      (c) =>
        `- ${c.reference.name}: ${c.decisions.map((d) => d.action).join(", ")}. ${c.questions.map((q) => q.id + " " + q.verdict).join(", ")}.`,
    ),
    "",
    "## Qualification",
    "",
    report.qualification
      ? JSON.stringify(report.qualification, null, 2)
      : "No prospective policy was configured.",
    "",
    "The JSON report includes role accounting, per-question coverage and field-level compatibility evidence.",
    "",
  ].join("\n");
  return { report, md };
}
type ExperimentReport = ReturnType<typeof buildExperimentReport>;
function deliverReport(destination: string, snapshot: ExperimentReport) {
  const { report, md } = snapshot;
  emitReports(destination, report, md);
  return {
    experiment: report.experiment,
    status: report.status,
    coverage: report.coverage,
    report: path.join(destination, "report.md"),
    json: path.join(destination, "report.json"),
  };
}
function renderExperiment(
  root: string,
  plan: FrozenExperiment,
  destination: string,
) {
  return deliverReport(destination, buildExperimentReport(root, plan));
}
function receiptDigest(root: string, plan: FrozenExperiment) {
  return bound(
    plan.slots.map((slot) =>
      ["finished", "continuation", "judge-publication"].map((name) => {
        const file = slotFile(root, slot.repeat, name);
        return fs.existsSync(file) ? openSeal(file) : null;
      }),
    ),
  );
}
export async function regradeExperimentReference(
  id: string,
  name: string,
  output: string,
  approval?: string,
) {
  requireThat(
    process.env.BENCHMARK_DISABLE_TARGET === "1",
    "Disable the target for a reference regrade",
  );
  const root = parentFolder(id),
    plan: FrozenExperiment = openSeal(path.join(root, "plan.json"));
  const ref = plan.references.find((r) => r.name === name);
  requireThat(
    ref && typeof output === "string" && output.length,
    "Choose a frozen reference name and new output directory",
  );
  const destination = path.resolve(output),
    source = path.join(root, "references", name);
  noLinks(destination);
  requireThat(
    !fs.existsSync(destination) && !destination.startsWith(root + path.sep),
    "Choose a new diagnostic directory outside the experiment",
  );
  const original = { ...ref!, path: source };
  importReference(original, destination);
  seal(path.join(destination, "reference-origin.json"), {
    experiment: bound(plan),
    bundleIndexSha256: ref!.sha256,
    kind: "diagnostic",
  });
  const result: any = await operatorCommand("regrade", [
    "--bundle",
    destination,
    ...(approval ? ["--approval", approval] : []),
  ]);
  seal(path.join(destination, "reference-grade.json"), {
    originalIndexSha256: ref!.sha256,
    grade: result.grade,
    status: result.status ?? null,
  });
  return { ...result, sourceBundleSha256: ref!.sha256 };
}
function pendingChildRecovery(root: string, slot: Slot, output?: string) {
  const notice = openSeal(slotFile(root, slot.repeat, "recovery-required"));
  requireThat(
    notice.run === slot.id && notice.freeze === slot.digest,
    "Foreign child recovery notice",
  );
  const destination = output
    ? path.resolve(output)
    : path.join(root, "pending", String(slot.repeat), "recovery");
  const markdown = [
    "# Child recovery required",
    "",
    notice.experiment + " · repeat " + slot.repeat,
    "",
    "After the owned target exits, run the following command to seal its stopped state. Then reissue the identical parent evaluation.",
    "",
    "```sh",
    "npm run benchmark -- " + notice.recoverArgs.join(" "),
    "```",
    "",
  ].join("\n");
  emitReports(destination, notice, markdown);
  return {
    ...notice,
    report: path.join(destination, "report.md"),
    json: path.join(destination, "report.json"),
  };
}

export function replayExperiment(id: string, output?: string) {
  const root = parentFolder(id),
    plan: FrozenExperiment = openSeal(path.join(root, "plan.json"));
  const end = path.join(root, "closed.json");
  let destination = path.join(root, "reports");
  if (fs.existsSync(end)) {
    const closed = openSeal(end);
    requireThat(
      closed.freeze === bound(plan) && plan.id === id,
      "Closed experiment binding mismatch",
    );
    if (plan.reportVersion === 2) {
      requireThat(
        closed.snapshot?.report?.freeze === closed.freeze &&
          closed.snapshot.report.experiment === plan.id &&
          typeof closed.snapshot.md === "string" &&
          closed.inputs === bound(verifiedReportInputs(root, plan)),
        "Changed closed experiment report or slot receipts",
      );
      const original = deliverReport(destination, closed.snapshot);
      return output
        ? deliverReport(path.resolve(output), closed.snapshot)
        : original;
    }
    // Older closures only bound the plan. Verify their original files against
    // an independent reconstruction using the policy frozen in the child.
    const snapshot = buildExperimentReport(root, plan);
    const original = deliverReport(destination, snapshot);
    return output ? deliverReport(path.resolve(output), snapshot) : original;
  } else {
    const recovery = plan.slots.find(
      (s) =>
        fs.existsSync(slotFile(root, s.repeat, "recovery-required")) &&
        !fs.existsSync(slotFile(root, s.repeat, "finished")),
    );
    if (recovery) return pendingChildRecovery(root, recovery, output);
    const waiting = plan.slots.find((s) => {
      const file = slotFile(root, s.repeat, "finished");
      return (
        fs.existsSync(file) &&
        openSeal(file).status === "AWAITING_RECONCILIATION" &&
        !fs.existsSync(slotFile(root, s.repeat, "continuation"))
      );
    });
    requireThat(waiting, "Experiment has no sealed report yet");
    destination = path.join(root, "pending", String(waiting!.repeat));
  }
  return renderExperiment(
    root,
    plan,
    output ? path.resolve(output) : destination,
  );
}
function outstanding(requests: ReturnType<typeof meter>) {
  if (
    requests.some(
      (r) =>
        r.http === 402 ||
        r.http === 429 ||
        /quota|insufficient.balance/i.test(String(r.hold)),
    )
  )
    return "Provider quota limit; notify Master";
  if (requests.some((r) => !r.settled || r.hold))
    return "Unsettled or uncertain request; reconcile its original receipt";
  return null;
}
function noteFailure(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

// Only requests with the original operator-account reservation support its public
// reconcile-call command. Native work-broker reservations have no such receipt.
function hasOriginalReservations(
  account: string | undefined,
  slot: Slot,
  requests: ReturnType<typeof meter>,
) {
  if (!account || !requests.length) return false;
  const held = requests.filter((r) => !r.settled || r.hold);
  if (
    !held.length ||
    held.some(
      (r) =>
        r.hold &&
        !/^(Incomplete provider stream|Unverified tariff|Provider HTTP 5[0-9]{2})$/.test(
          r.hold,
        ),
    )
  )
    return false;
  const claimFile = path.join(account, "claims", slot.digest + ".json");
  if (!fs.existsSync(claimFile)) return false;
  const claim = load(claimFile);
  if (claim.run !== slot.id || claim.digest !== slot.digest) return false;
  return held.every((r) => {
    const file = path.join(account, "requests", r.id + ".reservation.json");
    if (!fs.existsSync(file)) return false;
    const reservation = load(file);
    return (
      reservation.id === r.id &&
      reservation.run === slot.id &&
      reservation.freeze === slot.digest &&
      reservation.kind === r.kind &&
      reservation.wireDigest === r.wireDigest
    );
  });
}
function hasAccountOnlyReservation(
  account: string | undefined,
  slot: Slot,
  requests: ReturnType<typeof meter>,
) {
  if (!account) return false;
  const ledger = path.join(account, "requests");
  if (!fs.existsSync(ledger)) return false;
  const ids = new Set(requests.map((r) => r.id));
  return fs
    .readdirSync(ledger)
    .filter((n) => n.endsWith(".reservation.json"))
    .some((n) => {
      const record = load(path.join(ledger, n));
      return (
        record.run === slot.id &&
        record.freeze === slot.digest &&
        !ids.has(record.id)
      );
    });
}
function reconciliationEvidence(
  account: string | undefined,
  slot: Slot,
  receipt: FinishedSlot,
) {
  if (
    !fs.existsSync(path.join(rootFor(slot.id), "stopped.json")) ||
    !hasOriginalReservations(account, slot, receipt.requests)
  )
    return null;
  const verified = [];
  for (const request of receipt.requests.filter((r) => !r.settled || r.hold)) {
    const ledger = path.join(account!, "requests", request.id);
    const accountFile = ledger + ".reconciled.json",
      localFile = path.join(
        rootFor(slot.id),
        "transport",
        request.id + ".reconciled.json",
      );
    if (!fs.existsSync(accountFile) || !fs.existsSync(localFile)) return null;
    const resolution = load(accountFile),
      reservation = load(ledger + ".reservation.json");
    requireThat(
      bound(resolution) === bound(load(localFile)) &&
        resolution.run === slot.id &&
        resolution.attempt === request.id &&
        resolution.freeze === slot.digest &&
        resolution.wireDigest === request.wireDigest &&
        resolution.disposition === "retain-full-ceiling" &&
        resolution.cost === reservation.ceiling &&
        resolution.hold === null &&
        /^[0-9a-f]{64}$/.test(resolution.evidence),
      "Reconciliation does not bind the original request",
    );
    verified.push({
      attempt: request.id,
      receipt: bound(resolution),
      cost: resolution.cost,
      evidence: resolution.evidence,
    });
  }
  return verified;
}

function awaitChildRecovery(
  root: string,
  plan: FrozenExperiment,
  slot: Slot,
  requests: ReturnType<typeof meter>,
  reason?: "OWNED_TARGET_EXIT_PENDING",
) {
  verifyOrSeal(slotFile(root, slot.repeat, "recovery-required"), {
    experiment: plan.id,
    status: "INCOMPLETE",
    phase: "AWAITING_CHILD_RECOVERY",
    ...(reason ? { reason } : {}),
    repeat: slot.repeat,
    run: slot.id,
    freeze: slot.digest,
    attempts: requests
      .filter((r) => !r.settled || r.hold)
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        wireDigest: r.wireDigest,
      })),
    unstarted: plan.slots.slice(slot.repeat).map((s) => s.id),
    recoverArgs: ["recover-run", "--run", slot.id, "--stop-only", "true"],
  });
  return pendingChildRecovery(root, slot);
}

export async function experimentCommand(
  command: "freeze" | "evaluate",
  file: string,
  approval?: string,
) {
  const { plan, children, references, root, childFile, account } =
      prepare(file),
    freeze = bound(plan);
  const live = ["deepseek", "opencode-go"].includes(plan.workload);
  if (command === "freeze") {
    references.forEach((r) => importReference(r));
    return { freeze, digest: freeze, plan };
  }
  const pool = account ?? path.dirname(root);
  return lease(
    pool,
    async (shared) =>
      lease(root, async (parent) => {
        const ensureLease = () => {
          shared.assertActive();
          parent.assertActive();
        };
        const planFile = path.join(root, "plan.json");
        if (fs.existsSync(planFile)) {
          requireThat(
            bound(openSeal(planFile)) === freeze,
            "Experiment id is already bound to a different freeze",
          );
          if (fs.existsSync(path.join(root, "closed.json")))
            return replayExperiment(plan.id);
        }
        requireThat(
          !live || approval === freeze,
          "LIVE_EXPERIMENT_FREEZE_REQUIRED: approve the complete ordered parent freeze",
        );
        requireThat(
          process.env.BENCHMARK_DISABLE_TARGET !== "1" &&
            process.env.BENCHMARK_DISABLE_JUDGE !== "1",
          "Experiment endpoints disabled; use report --experiment for offline replay",
        );
        ensureLease();
        if (account) {
          const holds = path.join(account, "experiments", "holds");
          if (fs.existsSync(holds))
            for (const name of fs.readdirSync(holds)) {
              if (
                name !== plan.id &&
                fs
                  .readdirSync(path.join(holds, name))
                  .some(
                    (n) =>
                      !fs.existsSync(path.join(holds, name, n, "cleared.json")),
                  )
              )
                throw Error(
                  "Account reconciliation pending for experiment " + name,
                );
            }
        }
        if (live)
          verifyOrSeal(path.join(pool, "experiments", plan.id + ".json"), {
            freeze,
            root,
          });
        verifyOrSeal(planFile, plan);
        // Verify every imported answer, grade and digest before any facility can start.
        references.forEach((r) =>
          importReference(r, path.join(root, "references", r.name)),
        );
        for (const ref of plan.references) referenceEvidence(root, ref);
        const pending = (slot: Slot) =>
          renderExperiment(
            root,
            plan,
            path.join(root, "pending", String(slot.repeat)),
          );
        for (const slot of plan.slots) {
          ensureLease();
          const prior =
            slot.repeat > 1
              ? openSeal(slotFile(root, slot.repeat - 1, "finished"))
              : null;
          if (
            prior &&
            prior.status !== "COMPLETE" &&
            !fs.existsSync(slotFile(root, slot.repeat - 1, "continuation"))
          )
            break;
          const begin = slotFile(root, slot.repeat, "started"),
            end = slotFile(root, slot.repeat, "finished");
          if (fs.existsSync(end)) {
            const receipt = openSeal(end);
            requireThat(
              receipt.id === slot.id && receipt.manifestDigest === slot.digest,
              "Changed slot identity",
            );
            if (receipt.status === "AWAITING_RECONCILIATION") {
              const proof = reconciliationEvidence(account, slot, receipt);
              if (!proof) return pending(slot);
              const continuation = slotFile(root, slot.repeat, "continuation");
              if (!fs.existsSync(continuation))
                seal(continuation, {
                  id: slot.id,
                  at: dateNow(),
                  requests: proof,
                });
              else
                requireThat(
                  bound(openSeal(continuation).requests) === bound(proof),
                  "Original reconciliation changed",
                );
              verifyOrSeal(
                path.join(
                  account!,
                  "experiments",
                  "holds",
                  plan.id,
                  String(slot.repeat),
                  "cleared.json",
                ),
                { freeze, slot: slot.repeat, proof: bound(proof) },
              );
            } else if (receipt.status !== "COMPLETE") break;
            continue;
          }
          const source = rootFor(slot.id),
            recovered = fs.existsSync(begin);
          let error: string | null = null;
          let exitPending = false;
          let first = dateNow();
          if (recovered) {
            const started = openSeal(begin);
            requireThat(
              started.id === slot.id && started.digest === slot.digest,
              "Changed reserved child",
            );
            first = started.at;
          } else {
            requireThat(
              !fs.existsSync(source),
              "Child domain already exists without its parent reservation",
            );
            seal(begin, { id: slot.id, digest: slot.digest, at: first });
          }
          try {
            if (!recovered) {
              if (live && plan.judge === "hermes-go") {
                seal(
                  slotFile(root, slot.repeat, "judge-publication"),
                  await checkRoute(true),
                );
              }
              const child = children[slot.repeat - 1];
              await evaluateOperatorChild(
                child,
                childFile,
                slot.digest,
                slot.id,
              );
            } else {
              // The parent accounts for an admitted slot once, even across process death.
              // Only the existing child recovery API can finish it; never relaunch the target.
              requireThat(
                fs.existsSync(path.join(source, "manifest.json")) &&
                  bound(openSeal(path.join(source, "manifest.json"))) ===
                    slot.digest,
                "Interrupted before durable child evidence; no target replay",
              );
              const receipts = meter(source);
              const noticeFile = slotFile(
                root,
                slot.repeat,
                "recovery-required",
              );
              if (fs.existsSync(noticeFile)) {
                const notice = openSeal(noticeFile);
                requireThat(
                  notice.run === slot.id &&
                    notice.freeze === slot.digest &&
                    notice.attempts.every(
                      (held: {
                        id: string;
                        kind: string;
                        wireDigest: string;
                      }) =>
                        receipts.some(
                          (r) =>
                            r.id === held.id &&
                            r.kind === held.kind &&
                            r.wireDigest === held.wireDigest,
                        ),
                    ),
                  "Original held request changed before child recovery",
                );
                if (
                  (notice.reason !== "OWNED_TARGET_EXIT_PENDING" ||
                    outstanding(receipts)) &&
                  !fs.existsSync(path.join(source, "stopped.json"))
                )
                  return pendingChildRecovery(root, slot);
              }
              requireThat(
                !hasAccountOnlyReservation(account, slot, receipts),
                "Account reservation lacks its original local request",
              );
              const hold = outstanding(receipts);
              requireThat(!hold, hold ?? "");
              if (
                !fs.existsSync(
                  path.join(source, "grades/original/accounting.json"),
                ) &&
                !fs.existsSync(path.join(source, "incomplete.json"))
              ) {
                await operatorCommand("recover-run", [
                  "--run",
                  slot.id,
                  "--approval",
                  slot.digest,
                ]);
              }
            }
          } catch (e) {
            if (
              recovered &&
              e instanceof LeaseBusy &&
              e.root === source &&
              e.lockName === "controller.lock"
            )
              throw e;
            exitPending = e instanceof OwnedTargetExitPending;
            if (!exitPending) error = noteFailure(e);
          }
          const requests = meter(source);
          const orphanReservation = hasAccountOnlyReservation(
            account,
            slot,
            requests,
          );
          if (orphanReservation)
            error =
              error ?? "Account reservation lacks its original local request";
          const hold = outstanding(requests);
          const onlyTransportFailure =
            error === null ||
            error === hold ||
            requests.some((r) => r.hold === error) ||
            [
              "fetch failed",
              "Incomplete provider stream",
              "The operation was aborted due to timeout",
            ].includes(error);
          if (hold) {
            error = error ? error + "; " + hold : hold;
            console.error(hold);
          }
          const workCount = requests.filter(
            (r) => r.kind === "workload",
          ).length;
          const judgeCount = requests.filter(
            (r) => r.kind !== "workload",
          ).length;
          if (
            workCount > plan.limits.perSlot.workload ||
            judgeCount > plan.limits.perSlot.judge
          )
            error = error ?? "Child request ceiling exceeded";
          const eligible =
            plan.resumeAfterReconciliation &&
            slot.repeat < plan.slots.length &&
            hold?.startsWith("Unsettled") &&
            !orphanReservation &&
            onlyTransportFailure &&
            workCount <= plan.limits.perSlot.workload &&
            judgeCount <= plan.limits.perSlot.judge &&
            hasOriginalReservations(account, slot, requests);
          ensureLease();
          if (eligible) {
            verifyOrSeal(
              path.join(
                account!,
                "experiments",
                "holds",
                plan.id,
                String(slot.repeat),
                "waiting.json",
              ),
              { freeze, slot: slot.repeat },
            );
          }
          if (
            (eligible || (exitPending && !orphanReservation)) &&
            !fs.existsSync(path.join(source, "stopped.json"))
          ) {
            return awaitChildRecovery(
              root,
              plan,
              slot,
              requests,
              exitPending ? "OWNED_TARGET_EXIT_PENDING" : undefined,
            );
          }
          let report: any = null,
            reportDigest: string | null = null;
          if (
            fs.existsSync(
              path.join(source, "grades/original/accounting.json"),
            ) ||
            fs.existsSync(path.join(source, "incomplete.json"))
          ) {
            const result = writeReport(
              source,
              "original",
              path.join(root, "child-reports", String(slot.repeat)),
            );
            report = load(result.json);
            reportDigest = sha(fs.readFileSync(result.json));
          }
          if (report) {
            const m = children[slot.repeat - 1].m;
            const sample: ExperimentEvidence = {
              parent: freeze,
              repeat: slot.repeat,
              manifest: m,
              report,
              expectedQuestionIds: plan.questionIds,
              durationMs: null,
              canonicalIndexSha256: null,
              ...publicationSnapshots(
                source,
                slotFile(root, slot.repeat, "judge-publication"),
              ),
            };
            if (
              [
                sample,
                ...plan.slots
                  .slice(0, slot.repeat - 1)
                  .map((s) => evidence(root, plan, s)),
              ].some(
                (s) => describeCompatibility(s, sample).identityContradiction,
              )
            ) {
              error =
                error ??
                "Returned role identity contradicts frozen or previously observed identity";
            }
          }
          const completed =
            report &&
            (report.status === "COMPLETE" ||
              (!report.status &&
                ["PASS", "FAIL", "PARTIAL"].includes(report.verdict)));
          if (!completed)
            error =
              error ??
              report?.firstFailures?.[0]?.error ??
              report?.failures?.[0]?.error ??
              "Incomplete target execution or original grading";
          const executionFile = path.join(source, "execution.json");
          const receipt: FinishedSlot = {
            repeat: slot.repeat,
            id: slot.id,
            status: eligible
              ? "AWAITING_RECONCILIATION"
              : error
                ? "HALTED"
                : "COMPLETE",
            error,
            startedAt: first,
            endedAt: dateNow(),
            previousGapMs: prior
              ? Date.parse(first) - Date.parse(prior.endedAt)
              : null,
            requests,
            manifestDigest: slot.digest,
            reportDigest,
            // A later stop-only cleanup may seal a new partial child execution.
            // Bind what the parent observed when no graded child report binds it.
            ...(!reportDigest
              ? {
                  executionDigest: fs.existsSync(executionFile)
                    ? bound(openSeal(executionFile))
                    : null,
                }
              : {}),
          };
          ensureLease();
          seal(end, receipt);
          if (eligible) return pending(slot);
          if (error) break;
        }
        ensureLease();
        const inputs = verifiedReportInputs(root, plan);
        const snapshot = buildExperimentReport(root, plan, inputs);
        verifyOrSeal(path.join(root, "closed.json"), {
          freeze,
          inputs: bound(inputs),
          snapshot,
        });
        return replayExperiment(plan.id);
      }),
    "experiment.lock",
  );
}
