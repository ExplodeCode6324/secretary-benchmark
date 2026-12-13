import { isDeepStrictEqual } from "node:util";
import { requireThat, sha } from "../../../io.ts";
import { verifyPlan } from "../config.ts";
import {
  assertDelivery,
  assertEvidenceRef,
  assertInstant,
  type FrozenPlan,
} from "../contract.ts";
import { alignment } from "./alignment.ts";
import { maintenance, cyclesAt } from "./maintenance.ts";
import { requests, cacheReport } from "./requests.ts";
import { auditPoint, binding } from "./exit.ts";
import type { Trajectory, LifecycleFrame } from "./types.ts";

export * from "./types.ts";
export { buildTrajectory } from "./trajectory.ts";
export { sdkUsage } from "./requests.ts";
export { cycleStatus } from "./maintenance.ts";

function validate(frozen: FrozenPlan, t: Trajectory, frames: LifecycleFrame[]) {
  verifyPlan(frozen, frozen.plan.hashes);
  requireThat(
    t.version === "C16-v3" &&
      t.semanticTime === frozen.plan.semanticTime &&
      t.targets.length,
    "M_TRAJECTORY",
  );
  const keys = new Set<string>();
  for (const target of t.targets) {
    const key = JSON.stringify([target.id, target.version]);
    requireThat(
      !keys.has(key) &&
        target.id &&
        target.version &&
        target.source &&
        target.fragments.length >= 2 &&
        target.fragments.every(
          (span) => span.trim().length >= 8 && target.body.includes(span),
        ) &&
        target.answers.length &&
        target.answers.every((a) => a.trim()),
      "M_TARGET",
    );
    keys.add(key);
  }
  for (const step of t.steps)
    if (step.action === "deliver") assertDelivery(step.delivery);
  let previous: LifecycleFrame | undefined;
  const sessions = new Set<string>(),
    digests = new Map<string, string>();
  let last = 0n;
  for (const f of frames) {
    assertInstant(f.at);
    requireThat(
      f.phase &&
        Number.isSafeInteger(f.sequence) &&
        f.sequence >= 0 &&
        (!previous || (previous.sequence < f.sequence && previous.at <= f.at)),
      "M_FRAME_ORDER",
    );
    for (const ref of f.evidence) assertEvidenceRef(ref, frozen);
    if (
      f.surfaces?.length ||
      f.metrics?.length ||
      f.assessments?.length ||
      f.transitions?.length ||
      f.signals?.length ||
      f.core ||
      f.advance ||
      f.bindings?.length
    )
      requireThat(
        f.evidence.some((e) => "value" in e.content && e.kind !== "wire"),
        "M_FRAME_UNSUPPORTED",
      );
    const core = f.core;
    if (core) {
      requireThat(frozen.plan.arm === "secretary", "M_CORE_ARM");
      let watermark;
      for (const p of [
        ...(core.calls ?? []),
        ...(core.maintenance ?? []),
        ...(core.alignment ?? []),
        ...(core.memory ?? []),
        ...(core.receipts ?? []),
        ...(core.overview ? [core.overview] : []),
      ]) {
        requireThat(
          p.diagnostics_schema_version === "4" &&
            p.capability_version === 4 &&
            (!("cycles" in p) || p.maintenance_capability_version === 1) &&
            (!("jobs" in p) || p.alignment_capability_version === 1) &&
            (!("targets" in p || "receipts" in p) ||
              p.memory_state_capability_version === 1),
          "M_SCHEMA",
        );
        if (
          "session_id" in p &&
          p.session_id &&
          (!("role" in p) || p.role === "main")
        )
          sessions.add(p.session_id);
        const w = p.watermark;
        requireThat(
          w &&
            (!watermark || isDeepStrictEqual(watermark, w)) &&
            BigInt(w.journal_sequence) >= last &&
            (!digests.has(w.journal_sequence) ||
              digests.get(w.journal_sequence) === w.journal_digest) &&
            sessions.size <= 1,
          "M_WATERMARK",
        );
        digests.set(w.journal_sequence, w.journal_digest);
        watermark = w;
        last = BigInt(w.journal_sequence);
      }
    }
    previous = f;
  }
}

/** Pure replay on already verified, sealed evidence. No clock, target or judge. */
export function reduceLifecycle(
  frozen: FrozenPlan,
  trajectory: Trajectory,
  frames: LifecycleFrame[],
) {
  validate(frozen, trajectory, frames);
  const ordered = requests(frozen, frames);
  const core = frozen.plan.arm === "secretary";
  const upkeep = maintenance(frozen, frames);
  const points = trajectory.targets.flatMap((target) =>
    (["exit", "restart"] as const).map((point) =>
      auditPoint(trajectory, frames, ordered, core, target, point),
    ),
  );
  const cutoff = frames.findIndex((f) => f.phase === "exit");
  const ordinary = cyclesAt(frames.slice(0, cutoff < 0 ? 0 : cutoff));
  const exits = points.filter((p) => p.point === "exit");
  const coverage = trajectory.boundaries.map((group) => {
    const events = new Set(
      group
        .map((id) => binding(frames.slice(0, Math.max(0, cutoff)), id)?.eventId)
        .filter(Boolean),
    );
    const cycles = ordinary.cycles.filter(
      (c) =>
        ordinary.distinct.includes(c.id) &&
        c.latest.sources.items.some((s) => !s.withdrawn && events.has(s.id)),
    );
    return {
      sources: group,
      bound: events.size > 0,
      cycles: cycles.map((c) => c.id),
    };
  });
  let lastEnd = -1;
  const advanced =
    coverage.length >= 2 &&
    coverage.every((group) => {
      const match = ordinary.cycles
        .filter(
          (c) =>
            group.cycles.includes(c.id) &&
            c.latest.source_boundary.start_sequence >= lastEnd &&
            c.latest.source_boundary.end_sequence > lastEnd,
        )
        .sort(
          (a, b) =>
            a.latest.source_boundary.end_sequence -
            b.latest.source_boundary.end_sequence,
        )[0];
      if (!match) return false;
      lastEnd = match.latest.source_boundary.end_sequence;
      return true;
    });
  function pressure() {
    if (!trajectory.long) return "NOT_APPLICABLE";
    if (!core) return "UNADAPTED";
    if (
      ordinary.coverage === "unknown" ||
      ordinary.unresolved ||
      exits.some((p) => p.rawExit === "UNRESOLVED")
    )
      return "UNRESOLVED";
    if (ordinary.distinct.length < 2 || !exits.every((p) => p.natural))
      return "PREREQUISITE_NOT_MET";
    if (coverage.some((g) => !g.bound)) return "UNRESOLVED";
    if (!advanced) return "PREREQUISITE_NOT_MET";
    if (
      !exits.every((p) => p.cycle && p.eligibility === "OBSERVED_ELIGIBLE") ||
      !upkeep.resetConforms ||
      upkeep.opportunities.some((o) => o.status !== "WITHIN")
    )
      return "UNRESOLVED";
    return "MET";
  }
  return {
    schema: "measurement-v3-lifecycle",
    freeze: frozen.freeze,
    trajectoryHash: sha(JSON.stringify(trajectory)),
    pressure: pressure(),
    coverage,
    cyclesBeforeExit: ordinary.distinct,
    maintenance: upkeep,
    points,
    alignment: alignment(
      trajectory.targets,
      points,
      frames,
      ordered,
      frozen.plan.transport === "scripted",
    ),
    cache: cacheReport(frozen, trajectory, ordered),
    evidence: frames.map((f) => ({
      phase: f.phase,
      sequence: f.sequence,
      at: f.at,
      refs: f.evidence,
    })),
  };
}
