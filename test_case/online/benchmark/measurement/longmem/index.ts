import { report } from "./report.ts";
import { requireThat as check } from "../../io.ts";
import { plan } from "./plan.ts";
import { work } from "./work.ts";
export { safe } from "../formal/host/store.ts";
export async function command(args: string[]) {
  const [op, arg, opt] = args;
  process.env.BENCHMARK_DISABLE_JUDGE = "1";
  if (op !== "run") process.env.BENCHMARK_DISABLE_TARGET = "1";
  check(arg && args.length <= 3, "LONGMEM_USAGE");
  if (op === "plan" && !opt) return plan(arg);
  if (op === "run") return work(arg, opt);
  if (op === "watch" && !opt) return report(arg, true);
  if (op === "report" || op === "score") return report(arg, false, opt);
  throw Error("LONGMEM_USAGE");
}
