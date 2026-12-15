/** Host-only bridge. The adapter sees one validated action argument at a time. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { Effect, VisibleResource } from "../../v2/contract.ts";
import {
  assertInstant,
  assertObservation,
  type Adapter,
  type Observation,
  type Opportunity,
} from "../../v3/contract.ts";
import { routeEvidence } from "./route.ts";
import type { RouteReceipt } from "../../v3/grading/routes.ts";
import type { LifecycleFrame } from "../../v3/lifecycle/types.ts";
import type { FormalRun } from "../run.ts";
import { verifyFormal } from "../journal.ts";
import type { Schedule } from "./batch.ts";
import { version, type WorkStep } from "./workload.ts";

type Frame = Observation & LifecycleFrame & { receipt?: RouteReceipt };
export type WorkAdapter<F extends Frame> = Adapter<F> & {
  exposeResource(resource: VisibleResource): unknown;
  ownWriteResult(id: string): unknown;
};

/** Match the end snapshot, not just the start of the last poll. Idle is not completion. */
export function auditOpportunity(
  op: Opportunity,
  frame: Pick<LifecycleFrame, "phase" | "at" | "advance">,
) {
  check(frame.phase === op.phase, "H4_PHASE");
  const a = frame.advance;
  if (!a) return { status: "UNOBSERVED" as const, quiescent: null };
  assertInstant(a.startedAt);
  assertInstant(frame.at);
  const elapsedMs = Date.parse(frame.at) - Date.parse(a.startedAt);
  check(
    elapsedMs >= 0 &&
      Number.isSafeInteger(a.steps) &&
      a.steps >= 0 &&
      (a.elapsedMs === undefined ||
        (Number.isFinite(a.elapsedMs) && a.elapsedMs >= 0)),
    "H4_ADVANCE",
  );
  const exceeded =
    a.steps > op.maxSteps ||
    elapsedMs > op.maxDurationMs ||
    (a.elapsedMs ?? 0) > op.maxDurationMs ||
    frame.at > op.deadline;
  return {
    status: exceeded ? ("EXCEEDED" as const) : ("WITHIN" as const),
    quiescent: a.quiescent ?? null,
    steps: a.steps,
    elapsedMs,
    monotonicMs: a.elapsedMs ?? null,
    cutoff: frame.at,
  };
}

/** Use this inside executeFormal. H6 owns capture and cleanup on stops/errors.
 * Resume only via H2 recovery, with the adapter reattached to the same state. */
export function bindWorkload(run: FormalRun, schedule: Schedule) {
  const selected = schedule.select(run.spec.plan.run);
  check(equal(run.spec, selected.spec), "H4_SPEC_DRIFT");
  const { workload: w } = selected;
  const own = "formal.own-write";
  const position = () => {
    const a = run.spec.actions[run.cursor()];
    check(a, "H4_COMPLETE");
    return { sequence: a.sequence, phase: a.phase };
  };
  function record(source: string, data: unknown) {
    run.record(
      { ...position(), kind: "host", sourceVersion: version, source },
      data,
    );
  }
  function recordOwnWrite(id: string, effect: Effect) {
    selected.recordOwnWrite(position().sequence, id, effect);
    record(own, { id, effect });
  }
  for (const ref of run.refs.filter((ref) => ref.source === own)) {
    check(
      ref.sourceVersion === version &&
        ref.sequence <= run.cursor() &&
        "value" in ref.content,
      "H4_PRIOR_BINDING",
    );
    const { id, effect } = run.json(ref.content.value) as {
      id: string;
      effect: Effect;
    };
    selected.recordOwnWrite(ref.sequence, id, effect);
  }
  const assertWire = (body: unknown) =>
    selected.guard(position().sequence, body);
  async function step<F extends Frame>(
    a: WorkAdapter<F>,
    onFrame?: (f: F, s: WorkStep) => Promise<void> | void,
  ) {
    const pos = position();
    const s = w.steps[pos.sequence - 1];
    check(
      s.phase === pos.phase &&
        run.status(run.spec.actions[pos.sequence - 1].key) === "UNSENT",
      "H4_STEP",
    );
    await run.step(s, async () => {
      let frame: F;
      switch (s.action) {
        case "open":
          frame = await a.prepare();
          break;
        case "close":
          await a.stop();
          return { state: { stopped: true } };
        case "deliver":
          frame = await a.deliver(s.delivery);
          if (frame.receipt) selected.guard(pos.sequence, frame.receipt.wire);
          record(
            "formal.route",
            routeEvidence(
              run,
              run.spec.plan.arm,
              pos.sequence,
              s.delivery,
              frame.receipt,
            ),
          );
          break;
        case "resource":
          await a.exposeResource(s.resource);
          frame = await a.observe();
          break;
        case "binding": {
          const binding = await a.ownWriteResult(s.inputId);
          record("formal.binding", { inputId: s.inputId, binding });
          selected.verifyBinding(s.inputId, binding);
          frame = await a.observe();
          break;
        }
        case "advance":
          check(Date.now() < Date.parse(s.opportunity.deadline), "H4_EXPIRED");
          frame = await a.advance(s.opportunity);
          record("formal.opportunity", {
            boundary: s.boundary,
            ...auditOpportunity(s.opportunity, frame),
          });
          break;
        case "restart":
          frame = await a.restart();
          break;
        case "inspect":
        case "snapshot":
          frame = await a.observe();
          break;
      }
      const {
        schema,
        run: id,
        arm,
        sample,
        repeat,
        freeze,
        phase,
        sequence,
        at,
        watermark,
        evidence,
      } = frame;
      assertObservation(
        {
          schema,
          run: id,
          arm,
          sample,
          repeat,
          freeze,
          phase,
          sequence,
          at,
          watermark,
          evidence,
        },
        run.frozen,
      );
      check(
        frame.sequence === pos.sequence && frame.phase === pos.phase,
        "H4_FRAME_POSITION",
      );
      if (onFrame) await onFrame(structuredClone(frame), s);
      return { state: frame, watermark: frame.watermark };
    });
  }
  return { step, position, recordOwnWrite, assertWire, fixtures: w.fixtures };
}

/** Replay independently pinned seals in the frozen serial order. An incomplete
 * run retains all its planned keys. The caller applies phase-specific stop rules. */
export function reconcileRuns(
  schedule: Schedule,
  seals: { root: string; digest: string }[],
) {
  const { runs } = schedule.manifest;
  check(seals.length <= runs.length, "H4_EXTRA_SEAL");
  const prefix = seals.map(({ root, digest }, i) => {
    check(
      typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest),
      "H4_SEAL_PIN",
    );
    const { run, keys } = runs[i];
    const h = verifyFormal(root, digest);
    check(equal(h.frozen.spec, schedule.select(run).spec), "H4_PREFIX_DRIFT");
    return { version, run, keys, digest, result: h.seal.result };
  });
  return {
    prefix,
    next: runs[prefix.length]?.run ?? null,
    unsealed: runs.length - prefix.length,
  };
}
