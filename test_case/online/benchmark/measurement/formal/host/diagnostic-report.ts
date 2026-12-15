import { requireThat as check } from "../../../io.ts";
import type { Observation } from "../grading/source.ts";
import type { Schedule } from "../schedule/index.ts";
import type { verifyFormal } from "../journal.ts";
import type { measure } from "./campaign.ts";

type Row = ReturnType<typeof measure>;
export function observed(v: ReturnType<typeof verifyFormal>) {
  return v.refs
    .filter((r) => r.source === "formal.observation")
    .map((r) => {
      check("value" in r.content, "DIAGNOSTIC_OBSERVATION");
      return v.json(r.content.value) as Observation;
    });
}
// A sealed NOT_TESTED key is still unanswered. Preserve original denominators
// for every prefix, including runs with no observation record at all.
export function coverage(
  s: Schedule,
  seen: Observation[],
  grades?: readonly {
    key: string;
    status: string;
    gradingMissing: boolean;
    executed: boolean;
  }[],
) {
  const data = new Map(seen.map((r) => [r.key, r]));
  const verdicts = new Map(grades?.map((r) => [r.key, r]));
  check(
    data.size === seen.length &&
      (!grades ||
        (grades.length === s.manifest.denominators.observations &&
          verdicts.size === grades.length)),
    "DIAGNOSTIC_COVERAGE_KEYS",
  );
  const byArm = (arm: "secretary" | "prokbot") => {
    const keys = s.manifest.observations.filter((k) => k.arm === arm);
    const within = keys.filter((k) => k.run);
    const probes = within.filter((k) => {
      const item = s.select(k.run!).workload.items.find((i) => i.qid === k.qid);
      check(item, "DIAGNOSTIC_COVERAGE_KEYS");
      return item.instrument === "question" || item.instrument === "action";
    });
    const answered = probes.filter((k) =>
      data.get(k.key)?.answer?.trim(),
    ).length;
    const judged = keys.filter((k) =>
      ["PASS", "FAIL"].includes(verdicts.get(k.key)?.status ?? ""),
    ).length;
    return {
      arm,
      planned: keys.length,
      // H4 currently fixes the task mode for the entire private schedule.
      // Report the absent comparator explicitly, without estimating a score.
      modes: (["default", "strict"] as const).map((mode) => {
        const slice = keys.filter(
          (k) =>
            (k.run ? s.select(k.run).spec.plan.taskMode : "default") === mode,
        );
        return {
          mode,
          planned: slice.length,
          executed: slice.filter(
            (k) => data.get(k.key)?.executed || verdicts.get(k.key)?.executed,
          ).length,
          adjudicable: slice.filter((k) =>
            ["PASS", "FAIL"].includes(verdicts.get(k.key)?.status ?? ""),
          ).length,
          passed: slice.filter((k) => verdicts.get(k.key)?.status === "PASS")
            .length,
        };
      }),
      within: within.length,
      cross: keys.length - within.length,
      plannedProbes: probes.length,
      terminal: within.filter((k) => data.has(k.key)).length,
      executedWithin: within.filter((k) => data.get(k.key)?.executed).length,
      answered,
      unanswered: probes.length - answered,
      adjudicable: judged,
      passed: keys.filter((k) => verdicts.get(k.key)?.status === "PASS").length,
      unadjudicated: keys.length - judged,
      missingGrades: keys.filter((k) => verdicts.get(k.key)?.gradingMissing)
        .length,
    };
  };
  return [byArm("secretary"), byArm("prokbot")];
}
export function pairClocks(
  rows: Pick<Row, "arm" | "run" | "wallMs" | "resumed" | "result">[],
) {
  const pairs = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const pair = rows.slice(i, i + 2);
    const s = pair.find((r) => r.arm === "secretary"),
      p = pair.find((r) => r.arm === "prokbot");
    check(s && p, "DIAGNOSTIC_CLOCK_PAIR");
    const interrupted = s.resumed || p.resumed;
    const eligible =
      !interrupted &&
      s.result === "COMPLETE" &&
      p.result === "COMPLETE" &&
      s.wallMs !== null &&
      p.wallMs !== null;
    pairs.push({
      pair: i / 2 + 1,
      secretary: s.run,
      prokbot: p.run,
      interrupted,
      rawMs: [s.wallMs, p.wallMs],
      uninterruptedSecretaryMinusProkbotMs: eligible
        ? s.wallMs! - p.wallMs!
        : null,
    });
  }
  return pairs;
}
