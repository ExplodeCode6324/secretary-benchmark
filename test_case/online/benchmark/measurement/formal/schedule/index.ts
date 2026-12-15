import { requireThat as check } from "../../../io.ts";
import { privateSchedule } from "./private.ts";
import type { PrivateOptions } from "./batch.ts";
export type {
  Conditions,
  Manifest,
  Schedule,
  Selected,
  PrivateOptions,
  PrivateOptions as ScheduleOptions,
} from "./batch.ts";
export {
  version,
  type Workload,
  type WorkStep,
  type Timing,
  type WindowInput,
  type Cut,
} from "./workload.ts";

export function compileSchedule(options: PrivateOptions) {
  check(options.purpose === "formal", "H4_PURPOSE");
  return privateSchedule(options);
}
export {
  bindWorkload,
  reconcileRuns,
  auditOpportunity,
  type WorkAdapter,
} from "./execute.ts";
export { routeEvidence } from "./route.ts";
