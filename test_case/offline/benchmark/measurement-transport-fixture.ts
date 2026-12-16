// A short pair of low-level scripted protocol drivers uses v3's unscored
// pressure workload. It has no CLI, candidate selection or grading phase.
import {
  assemble,
  disabledJudge,
  type WindowOptions,
} from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import {
  windowVersion,
  windowWorkloadV4,
} from "../../online/benchmark/measurement/formal/schedule/window.ts";
export { disabledJudge };
export function transportFixture(o: WindowOptions) {
  const w = windowWorkloadV4(o);
  const runs = (["secretary", "prokbot"] as const).map((arm) => ({
    id: "W-" + arm,
    block: "W",
    branch: "W",
    arm,
    repeat: 1,
  }));
  return assemble(o, {
    runs,
    windowVersion,
    keys: [],
    work: new Map([["W", w]]),
    audit: null,
    materials: w.sha256,
    controls: disabledJudge,
    scorer: disabledJudge,
    protectedTexts: [],
    canaries: [],
  });
}
