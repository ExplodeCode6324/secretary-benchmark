import { requireThat as check, sha } from "../../../io.ts";
import { privateReport } from "../../v3/grading/index.ts";
import { aggregate } from "../grading/analysis.ts";
import { cross } from "../grading/source.ts";
import { version } from "../grading/profile.ts";
import type { Batch } from "./units.ts";
import type { Grades } from "./consumer.ts";
import type { Bank, Evidence } from "./evidence.ts";

/** Reconstruct every row from the plan, never from the set of completed files. */
export function score(b: Batch, m: Bank, evidence: Evidence[], g: Grades) {
  const { runs, observations } = b.schedule.manifest;
  const origins = evidence.map((e) => ({
    id: e.id,
    complete: e.state === "VERIFIED",
    track: e.track ?? null,
  }));
  const data = new Map(
    evidence.flatMap((e) => e.observations.map((o) => [o.key, o] as const)),
  );
  const keys = new Map(observations.map((k) => [k.key, k]));
  const outcomes = [...data].map(([key, o]) => {
    const attempt = g.attempts.get(key);
    return {
      key,
      outcome: {
        ...o,
        qid: keys.get(key)!.qid,
        attempts: attempt ? [attempt] : [],
      },
    };
  });
  const report = privateReport(m.p, g, outcomes);
  const verdicts = new Map(report.rows.map((r) => [r.key, r]));
  const rows = observations.map((k) => {
    const q = m.p.pkg.items.find((q) => q.qid === k.qid)!;
    const v = verdicts.get(k.key)!;
    const r = runs.find((r) => r.id === k.id);
    const slot = evidence.find((e) => e.id === k.id);
    const obs = data.get(k.key);
    check(
      v && typeof q.load_tier === "string" && (!k.id || (r && slot)),
      "UNIT_KEY",
    );
    let { status, reason, executed } = v;
    let observable = obs?.observable ?? false;
    const needsReader = !!(
      obs?.answer?.trim() &&
      !obs.unavailable &&
      obs.observable
    );
    const gradingMissing =
      needsReader &&
      (!v.attempts.length ||
        !report.admission.admitted ||
        ["CONTRACT_ERROR", "INFRASTRUCTURE_FAILURE"].includes(v.status));
    if (!k.id) {
      const decision = cross(m, { origins }, k);
      ({ status, reason, executed, observable } = decision);
      if (status === "UNRESOLVED") executed = false;
    } else if (!obs) {
      status =
        slot!.state === "INVALID"
          ? "CONTRACT_ERROR"
          : slot!.state === "FAILED"
            ? "INFRASTRUCTURE_FAILURE"
            : "NOT_TESTED";
      reason = slot!.first ?? slot!.blockers?.[0] ?? "NO_OBSERVATION";
    } else if (!obs.unavailable && q.instrument === "action" && v.host) {
      ({ status, reason } = v.host);
    } else if (needsReader && !v.attempts.length) {
      status = "NOT_TESTED";
      reason = g.faults[k.key] ?? g.faults.controls ?? "GRADING_MISSING";
    }
    return {
      ...k,
      version,
      arm: k.arm as "secretary" | "prokbot",
      run: k.run ?? b.config.batch,
      batch: b.config.batch,
      branch: r?.branch ?? "cross",
      order: r?.order ?? "none",
      position: r ? String(r.position) : "none",
      rolling:
        obs?.rolling == null
          ? "unknown"
          : obs.rolling === 0
            ? "before"
            : obs.rolling === 1
              ? "once"
              : "multiple",
      episode: q.episode,
      load: q.load_tier,
      track: q.track,
      family: q.family,
      instrument: q.instrument,
      capabilities: q.capabilities,
      batchIdentity: slot?.meters?.complete && slot.version ? b.digest : null,
      returnedVersion: slot?.version ?? "UNKNOWN",
      sourceDigest: slot?.seal ?? null,
      gradeDigest: g.receipts.get(k.key) ?? null,
      answerSha256: obs?.answer === undefined ? null : sha(obs.answer),
      gradingMissing,
      interruption: obs?.interruption ?? null,
      status,
      reason,
      executed,
      observable,
      staticControl: k.qid === "LD-M4-04",
      deterministic: v.deterministic,
      host: v.host,
      attempts: v.attempts,
    };
  });
  check(
    rows.length === 810 &&
      rows.filter((r) => r.branch === "cross").length === 12,
    "UNIT_DENOMINATOR",
  );
  return {
    rows,
    reader: {
      identity: g.identity,
      controls: g.receipts.get("controls") ?? null,
      admitted: report.admission.admitted,
      passed: report.admission.passed,
      total: report.admission.total,
      faults: g.faults,
    },
  };
}
export function report(b: Batch, scored: ReturnType<typeof score>) {
  const { rows } = scored;
  const table = aggregate(rows, b.config.batch);
  const arms = table.absolute.map((a) => ({
    arm: a.arm,
    all: a.strata.find((x) => x.label === "all")!,
    within: a.strata.find((x) => x.label === "within")!,
    cross: a.strata.find((x) => x.label === "cross")!,
  }));
  const within = rows.filter((r) => r.branch !== "cross");
  const n = within.filter((r) => ["PASS", "FAIL"].includes(r.status)).length;
  return {
    status:
      n === 0
        ? "NO_ADJUDICABLE_WORK"
        : n === 798
          ? "WITHIN_COMPLETE"
          : "PARTIAL",
    fixture: b.config.route.kind === "fixture",
    arms,
    paired: table.paired.find((x) => x.label === "within")!,
    confirmed: table.versionConfirmed.find((x) => x.label === "within")!,
    limits: [
      table.orderCaveat,
      table.versionCaveat,
      "LD-M4-04 is a static package control. TRK-SEP requires evidence from the declared tracks. Neither earns within-arm capability credit.",
      "The revised native-budget-v1 build differs from stock ProkBot. Observed subsets may be selective. Compare only matching frozen conditions and report missingness.",
    ],
    table,
  };
}
