import { setTimeout as delay } from "node:timers/promises";
import { requireThat as check } from "../../../io.ts";
import { formalDigest as hash } from "../contract.ts";
import { materials } from "../grading/source.ts";
import { open, plan, run, slotPath, materialsRoot } from "./units.ts";
import { disabled, pin } from "./store.ts";
import { exists } from "./work.ts";
import { summaries, verify } from "./evidence.ts";
import { consume } from "./consumer.ts";
import { score, report } from "./report.ts";
export { safe } from "./store.ts";

export async function unitCommand(args: string[]) {
  const [cmd, batch, arg] = args;
  if (cmd !== "run") process.env.BENCHMARK_DISABLE_TARGET = "1";
  if (cmd !== "watch" && cmd !== "drain")
    process.env.BENCHMARK_DISABLE_JUDGE = "1";

  if (cmd === "plan" && args.length === 2) return plan(batch);
  check(args.length >= 2 && args.length <= 3, "UNIT_USAGE");
  if (cmd === "run") return run(batch, Number(arg ?? 216));
  const live = cmd === "watch" || cmd === "drain";
  check(
    live ? !!arg : !arg && ["check", "score", "report"].includes(cmd),
    "UNIT_USAGE",
  );
  if (!live) disabled();
  const b = open(batch),
    { digest } = b,
    m = materials(materialsRoot);
  const slots = b.schedule.manifest.runs;
  let last = -1;
  for (;;) {
    const count = slots.filter((r) => exists(slotPath(b.dir, r), "end")).length;
    if (count === last) {
      await delay(5000);
      continue;
    }
    last = count;
    b.recheck();
    const input = verify(b, m);
    const checks = summaries(input.evidence);
    const evidenceFile = "evidence-" + hash({ checks });
    const evidence = pin(b.dir, evidenceFile, { checks });
    const base = {
      batch,
      digest,
      fixture: b.config.route.kind === "fixture",
      evidence,
      evidenceFile,
      terminals: count,
      verified: checks.filter((e) => e.state === "VERIFIED").length,
    };
    if (cmd === "check") return base;
    const grades = await consume(b, m, input, arg);
    const result = score(b, m, input.evidence, grades);
    const snapshot = { ...base, ...result };
    const file = "score-" + hash(snapshot);
    const brief = {
      ...base,
      file,
      score: pin(b.dir, file, snapshot),
      admitted: result.reader.admitted,
      judged: grades.attempts.size,
      faults: grades.faults,
    };
    if (
      cmd === "watch" &&
      count < slots.length &&
      !grades.faults.controls &&
      !grades.pause
    ) {
      console.log(JSON.stringify(brief));
      continue;
    }
    if (cmd !== "report") return brief;
    const { table, ...summary } = report(b, result);
    const analysis = "analysis-" + hash(snapshot);
    return {
      ...brief,
      ...summary,
      analysis,
      table: pin(b.dir, analysis, table),
    };
  }
}
