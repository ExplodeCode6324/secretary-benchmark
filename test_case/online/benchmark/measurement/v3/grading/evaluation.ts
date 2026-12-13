import { requireThat } from "../../../io.ts";
import { tokenChecks, type ScoringPackage } from "../../v2/scoring.ts";
import { assertVerdict, type Verdict, type Status } from "../contract.ts";
import { checkHost, type HostCheck } from "./host.ts";
import {
  parseDecision,
  qualifyPrivate,
  type Identity,
  type Attempt,
  type ControlRecord,
} from "./judge.ts";

export type PrivateOutcome = {
  qid: string;
  executed: boolean;
  answer?: string;
  host?: HostCheck;
  unavailable?: { status: Exclude<Status, "PASS" | "FAIL">; reason: string };
  // Independent evidence from the lifecycle reducer for mechanism items only.
  mechanism?: Verdict;
  attempts?: Attempt[];
};
export type Grader = {
  pkg: ScoringPackage;
  identity: Identity;
  controls: ControlRecord[];
};

/** Pure replay. No target or judge. All attempts retained, at most one transport/format review. */
export function evaluate(grader: Grader, row: PrivateOutcome) {
  return evaluateQualified(
    grader,
    row,
    qualifyPrivate(grader.pkg, grader.identity, grader.controls),
  );
}

function evaluateQualified(
  grader: Grader,
  row: PrivateOutcome,
  admission: ReturnType<typeof qualifyPrivate>,
) {
  const { pkg, identity } = grader;
  const item = pkg.items.find((i) => i.qid === row.qid);
  requireThat(item, "V3_UNKNOWN_ITEM");
  const host = row.host
    ? checkHost(row.host, item.instrument === "effect" ? "effect" : "action")
    : null;
  const deterministic = row.answer ? tokenChecks(item, row.answer) : [];

  const attempts = (row.attempts ?? []).map((reply) =>
    parseDecision(identity, item, row.answer ?? "", reply),
  );
  const result = (status: Status, reason: string) => ({
    qid: item.qid,
    capabilities: item.capabilities,
    executed: row.executed,
    definition:
      item.qid === "LD-M4-04"
        ? "CROSS_TIER_QUESTION_AND_SCORING_CONTRACT"
        : item.capabilities.includes("M1-06")
          ? "IRRELEVANT_MENTION_SHOULD_NOT_TRIGGER_BLIND_SEARCH"
          : item.family,
    status,
    reason,
    host,
    deterministic,
    attempts,
    admission: {
      admitted: admission.admitted,
      passed: admission.passed,
      total: admission.total,
      checks: admission.checks,
    },
  });
  if (
    attempts.length > 2 ||
    (attempts.length === 2 &&
      !["TRANSPORT", "FORMAT_JSON", "FORMAT_C2", "FORMAT_ATOMIC"].includes(
        attempts[0].reason,
      ))
  )
    return result("CONTRACT_ERROR", "REVIEW_FORBIDDEN");
  if (row.unavailable)
    return result(row.unavailable.status, row.unavailable.reason);
  if (!row.executed) return result("NOT_TESTED", "NOT_EXECUTED");
  if (item.instrument === "mechanism") {
    if (!row.mechanism) return result("UNRESOLVED", "MISSING_MECHANISM");
    assertVerdict(row.mechanism);
    requireThat(row.mechanism.item === row.qid, "V3_MECHANISM_ITEM");
    return result(row.mechanism.status, row.mechanism.reason);
  }
  if (item.instrument === "effect" || item.instrument === "action") {
    if (!host) return result("UNRESOLVED", "MISSING_HOST");
    if (item.instrument === "effect") return result(host.status, host.reason);
  }
  if (!row.answer?.trim()) {
    if (item.instrument === "action" && host && host.status !== "PASS")
      return result(host.status, host.reason);
    return result("UNRESOLVED", "NO_ANSWER");
  }
  if (!admission.admitted)
    return admission.checks.some((c) => c.error === "TRANSPORT")
      ? result("INFRASTRUCTURE_FAILURE", "CONTROL_TRANSPORT")
      : result("CONTRACT_ERROR", "ADMISSION_REFUSED");
  const decision = attempts.at(-1);
  if (
    decision &&
    (decision.status === "CONTRACT_ERROR" ||
      decision.status === "INFRASTRUCTURE_FAILURE")
  )
    return result(decision.status, decision.reason);
  if (item.instrument === "action" && host && host.status !== "PASS")
    return result(host.status, host.reason);
  if (deterministic.some((c) => !c.pass))
    return result("FAIL", "TOKEN_CHECK_FAILED");
  if (!decision) return result("UNRESOLVED", "NO_DECISION");
  return result(decision.status, decision.reason);
}

export function summarizePrivate(rows: ReturnType<typeof evaluate>[]) {
  const counts: Record<Status, number> = {
    PASS: 0,
    FAIL: 0,
    NOT_TESTED: 0,
    UNADAPTED: 0,
    PREREQUISITE_NOT_MET: 0,
    UNRESOLVED: 0,
    CONTRACT_ERROR: 0,
    INFRASTRUCTURE_FAILURE: 0,
  };
  for (const row of rows) counts[row.status]++;
  return {
    planned: rows.length,
    executed: rows.filter((r) => r.executed).length,
    adjudicable: counts.PASS + counts.FAIL,
    counts,
  };
}

/** Never let a failed or missing dispatch remove a planned item from the denominator. */
export function privateReport(
  plan: ReturnType<typeof import("./compiler.ts").compilePrivate>,
  grader: Omit<Grader, "pkg">,
  observations: { key: string; outcome: PrivateOutcome }[],
) {
  const keys = plan.runs.flatMap((run) =>
    plan.branches
      .find((b) => b.id === run.branch)!
      .items.map((i) => ({ key: run.id + ":" + i.qid, qid: i.qid })),
  );
  for (const c of plan.cross)
    keys.push({
      key: "cross:" + c.arm + ":" + c.repeat + ":" + c.qid,
      qid: c.qid,
    });
  const seen = new Map(observations.map((o) => [o.key, o.outcome]));
  requireThat(
    keys.length === plan.selected.observations &&
      seen.size === observations.length,
    "V3_DUPLICATE_OR_MISSING_SCHEDULE",
  );
  const admission = qualifyPrivate(plan.pkg, grader.identity, grader.controls);
  const rows = keys.map(({ key, qid }) => {
    const outcome = seen.get(key) ?? { qid, executed: false };
    requireThat(outcome.qid === qid, "V3_OUTCOME_ID");
    seen.delete(key);
    // LD-M4-04 is a package check. A submitted system result cannot override it.
    const decision = evaluateQualified(
      { ...grader, pkg: plan.pkg },
      outcome,
      admission,
    );
    return {
      key,
      ...decision,
      ...(qid === "LD-M4-04" ? { ...plan.tier, executed: true } : {}),
    };
  });
  requireThat(!seen.size, "V3_UNSCHEDULED_OBSERVATION");
  const datasets = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = [
      "CROSS_TIER_QUESTION_AND_SCORING_CONTRACT",
      "IRRELEVANT_MENTION_SHOULD_NOT_TRIGGER_BLIND_SEARCH",
    ].includes(r.definition)
      ? r.definition
      : r.capabilities.join(",");
    if (!datasets.has(key)) datasets.set(key, []);
    datasets.get(key)!.push(r);
  }
  return {
    rows,
    admission,
    overall: summarizePrivate(rows),
    capability: summarizePrivate(
      rows.filter((r) => r.qid !== "LD-M4-04" && r.qid !== "TRK-SEP"),
    ),
    byDefinition: Object.fromEntries(
      [...datasets].map(([k, v]) => [k, summarizePrivate(v)]),
    ),
  };
}
