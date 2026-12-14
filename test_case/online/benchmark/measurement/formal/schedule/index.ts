import { requireThat as check } from "../../../io.ts";
import { formalDigest } from "../contract.ts";
import { privateSchedule, replayPrivate } from "./private.ts";
import {
  windowSchedule,
  replayWindowV3,
  type ScheduleOptions,
} from "./batch.ts";

export {
  windowSchedule,
  replayWindowV1,
  replayWindowV2,
  replayWindowV3,
  disabledJudge,
  type ScheduleOptions,
  type Conditions,
  type Manifest,
  type Schedule,
  type Selected,
  type PrivateOptions,
  type WindowOptions,
} from "./batch.ts";
export {
  windowWorkload,
  windowWorkloadV2,
  windowWorkloadV3,
  windowWorkloadV4,
  windowVersionV3,
  windowVersionV2,
  windowVersion,
} from "./window.ts";
export {
  version,
  type Workload,
  type WorkStep,
  type Timing,
  type WindowInput,
  type Cut,
} from "./workload.ts";

/** Historical material projection only. Never return a dispatch handle. */
export function replayP3(options: ScheduleOptions) {
  return options.purpose === "window"
    ? replayWindowV3(options)
    : replayPrivate(options);
}
export function compileSchedule(options: ScheduleOptions) {
  check(
    ["window", "preflight", "formal"].includes(options.purpose),
    "H4_PURPOSE",
  );
  return options.purpose === "window"
    ? windowSchedule(options)
    : privateSchedule(options);
}

/** Rebuild from current files and settings, without trusting a serialized schedule. */
export function verifySchedule(
  o: ScheduleOptions,
  manifest: unknown,
  expected: string,
) {
  const result = compileSchedule(o);
  check(
    formalDigest(manifest) === expected && expected === result.schedule,
    "H4_SCHEDULE_DRIFT",
  );
  return result;
}
export {
  bindWorkload,
  reconcileRuns,
  auditOpportunity,
  type WorkAdapter,
} from "./execute.ts";
export { routeEvidence } from "./route.ts";
