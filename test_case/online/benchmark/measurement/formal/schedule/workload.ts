/** Host only. A WorkStep is never a model prompt. */
import { requireThat as check } from "../../../io.ts";
import type { Fixture, VisibleResource } from "../../v2/contract.ts";
import {
  assertInstant,
  type Delivery,
  type Opportunity,
} from "../../v3/contract.ts";
import { checkRoutes } from "../../v3/grading/routes.ts";
import { formalDigest, immutable, type FormalAction } from "../contract.ts";

import { pairPolicy, priorPairPolicy } from "../../v3/pair.ts";
export const version = pairPolicy;
export const pressureVersion = "inventory-pair-8x2-v1";
export type Timing = Omit<Opportunity, "phase">;
export type WindowInput = Timing & { semanticTime: string; seed: string };
export type WorkStep = { phase: string } & (
  | { action: "open" | "close" }
  | { action: "deliver"; delivery: Delivery }
  | {
      action: "advance";
      opportunity: Opportunity;
      boundary: string;
      afterInputs: number;
    }
  | { action: "restart"; boundary: string; afterInputs: number }
  | { action: "inspect"; boundary: string; afterInputs: number }
  | { action: "resource"; resource: VisibleResource }
  | { action: "binding"; inputId: string; sequence: number }
  | { action: "snapshot"; checkpoint: string }
);
export type CheckpointItem = {
  qid: string;
  instrument: "question" | "action" | "effect" | "mechanism";
  checkpoint: string;
  snapshotStep: number;
  deliveryStep: number | null;
};
export type Workload = ReturnType<typeof finish>;
export type Cut = {
  phase: string;
  sequence: number;
  afterInputs: number;
  /** Fixed delivery identities, not inferred journal positions. */
  source: string;
  upper: string;
  sources: string[];
  following: string;
};

export function opportunity(t: Timing, phase: string): Opportunity {
  const { deadline, maxSteps, maxDurationMs } = t;
  assertInstant(deadline);
  check(
    [maxSteps, maxDurationMs].every((n) => Number.isSafeInteger(n) && n > 0),
    "H4_OPPORTUNITY",
  );
  return { phase, deadline, maxSteps, maxDurationMs };
}

export function finish(options: {
  semanticTime: string;
  steps: WorkStep[];
  fixtures: Fixture[];
  items: CheckpointItem[];
  targets?: [string, string];
  historical?: boolean;
}) {
  const { steps, semanticTime, fixtures, items, targets } = options;
  assertInstant(semanticTime);
  const deliveries = steps.flatMap((s) =>
    s.action === "deliver" ? [s.delivery] : [],
  );
  for (const arm of ["secretary", "prokbot"] as const)
    checkRoutes(arm, deliveries);
  const actions: FormalAction[] = steps.map((s, i) => ({
    sequence: i + 1,
    key: "step-" + (i + 1),
    phase: s.phase,
    inputSha256: formalDigest(s),
  }));
  const opportunities = steps.flatMap((s) =>
    s.action === "advance" ? [s.opportunity] : [],
  );
  const cuts: Cut[] = [];
  if (targets) {
    check(
      opportunities.length === 2 && targets[0] !== targets[1],
      "H4_CUT_COUNT",
    );
    let from = 0;
    for (const [i, step] of steps.entries()) {
      if (step.action !== "advance") continue;
      const segment = steps
        .slice(from, i)
        .flatMap((s) => (s.action === "deliver" ? [s.delivery.id] : []));
      const following = steps.slice(i + 1).find((s) => s.action === "deliver");
      const source = targets[cuts.length];
      check(
        segment.includes(source) &&
          following?.action === "deliver" &&
          steps.slice(from, i).filter((s) => s.phase === "pressure").length ===
            8,
        "H4_CUT",
      );
      cuts.push({
        phase: step.phase,
        sequence: i + 1,
        afterInputs: step.afterInputs,
        source,
        upper: segment.at(-1)!,
        sources: segment,
        following: following.delivery.id,
      });
      from = i + 1;
    }
    const restart = steps.findIndex((s) => s.action === "restart");
    check(
      restart > cuts[1].sequence &&
        steps
          .slice(cuts[1].sequence, restart)
          .some((s) => s.action === "deliver") &&
        steps.slice(restart + 1).some((s) => s.action === "deliver"),
      "H4_NO_FOLLOWUP",
    );
  }
  const data = {
    version: options.historical ? priorPairPolicy : version,
    semanticTime,
    steps,
    actions,
    fixtures,
    items,
    opportunities,
    cuts,
    pressure: targets ? pressureVersion : null,
  };
  return immutable({ ...data, sha256: formalDigest(data) });
}
