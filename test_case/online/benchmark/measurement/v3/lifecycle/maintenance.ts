import { isDeepStrictEqual } from "node:util";
import { requireThat } from "../../../io.ts";
import { assertInstant, type FrozenPlan } from "../contract.ts";
import type {
  Cycle,
  LifecycleFrame,
  NativeSignal,
  Transition,
} from "./types.ts";

export function uniqueById<T extends { id: string }>(items: T[]) {
  const indexed = new Map<string, T>();
  for (const item of items) {
    const old = indexed.get(item.id);
    requireThat(
      item.id && (!old || isDeepStrictEqual(old, item)),
      "M_ID_CONFLICT",
    );
    indexed.set(item.id, item);
  }
  return [...indexed.values()];
}
const full = (s: {
  total: number | null;
  items: unknown[];
  truncated: boolean;
}) => s.truncated === false && s.total === s.items.length;
const setEqual = (a: string[], b: string[]) =>
  a.length === b.length &&
  new Set(a).size === a.length &&
  new Set(b).size === b.length &&
  a.every((id) => b.includes(id));

/** Keep Core's verdict separate from what the observer can independently verify. */
export function cycleStatus(c: Cycle) {
  if (c.state !== "COMPLETE") return c.state;
  const {
    keys: k,
    stages: s,
    sources,
    proof,
    association,
    proposals,
    dispositions,
  } = c;
  if (
    !c.processing_completion?.verified ||
    c.processing_completion.state !== "COMPLETE" ||
    sources?.status !== "available" ||
    !full(sources) ||
    proof?.status !== "available" ||
    !proof.reference ||
    !proof.completion_journal_sequence ||
    c.owner?.status !== "available" ||
    !c.source_boundary ||
    c.source_boundary.end_sequence < c.source_boundary.start_sequence ||
    !full(c.withdrawn_source_ids) ||
    association?.status !== "available" ||
    association.complete !== true ||
    k?.status !== "available" ||
    k.truncated !== false ||
    k.required_total !== k.required.length ||
    k.completed_total !== k.completed.length ||
    k.pending_total !== 0 ||
    k.pending.length ||
    proposals?.status !== "available" ||
    !full(proposals) ||
    proposals.pending !== 0 ||
    dispositions?.status !== "available" ||
    !full(dispositions)
  )
    return "UNRESOLVED";
  const withdrawn = sources.items.filter((v) => v.withdrawn);
  const active = sources.items.filter((v) => !v.withdrawn);
  const waived = new Set(
    withdrawn.flatMap((v) => (v.extraction_key ? [v.extraction_key] : [])),
  );
  const effective = k.required.filter((key) => !waived.has(key));
  if (
    proof.processed_source_count !== active.length ||
    !setEqual(
      withdrawn.map((v) => v.id),
      c.withdrawn_source_ids.items,
    ) ||
    sources.items.some(
      (v) => !v.id || !v.identity_hash || !v.message?.content_version,
    ) ||
    new Set(sources.items.map((v) => v.id)).size !== sources.items.length ||
    k.waived_total !== waived.size ||
    !setEqual(effective, k.completed) ||
    !proposals.items.every(
      (p) =>
        p.pending === false &&
        dispositions.items.some(
          (d) =>
            d.proposal_id === p.proposal_id &&
            d.action !== "defer" &&
            d.resolved !== false &&
            d.operation_id,
        ),
    ) ||
    !(
      s.summary.state === "COMMITTED" ||
      (!active.length && s.summary.state === "NOT_REQUIRED")
    )
  )
    return "UNRESOLVED";
  if (effective.length) {
    if (
      s.extraction.state !== "SUCCEEDED" ||
      s.merge.state !== "MERGED" ||
      !c.extraction_jobs?.length ||
      c.extraction_jobs.some(
        (job) =>
          job.status !== "available" ||
          job.state !== "SUCCEEDED" ||
          job.merged !== true,
      )
    )
      return "UNRESOLVED";
  } else if (
    s.extraction.state !== "NOT_REQUIRED" ||
    s.merge.state !== "NOT_REQUIRED"
  )
    return "UNRESOLVED";
  return "COMPLETE";
}

type RecordAt = { cycle: Cycle; frame: LifecycleFrame };
function history(records: RecordAt[], cutoff: string) {
  const { cycle: c } = records.at(-1)!;
  const status = cycleStatus(c);
  const first = (predicate: (c: Cycle) => boolean) =>
    records.find((r) => predicate(r.cycle))?.frame.at ?? null;
  const firstError = records.find(
    ({ cycle: x }) => x.first_error.status === "available",
  );
  const firstSeen = records[0].frame.at;
  return {
    id: c.id,
    revision: c.revision,
    status,
    firstSeen,
    // v4 does not expose a creation timestamp for each cycle.
    ageLowerBoundMs: Date.parse(cutoff) - Date.parse(firstSeen),
    firstSuccess: first(
      (x) =>
        ["SAVED", "COMMITTED"].includes(x.stages.summary.state) ||
        x.stages.extraction.state === "SUCCEEDED",
    ),
    committed: first((x) => x.stages.summary.state === "COMMITTED"),
    extracted: first((x) => x.stages.extraction.state === "SUCCEEDED"),
    merged: first((x) => x.stages.merge.state === "MERGED"),
    completed: first((x) => cycleStatus(x) === "COMPLETE"),
    firstError: firstError
      ? { at: firstError.frame.at, ...firstError.cycle.first_error }
      : null,
    retryAt: c.retry.next_attempt_at,
    supersededBy: c.superseded_by,
    timeline: records.map(({ cycle: x, frame: f }) => ({
      sequence: f.sequence,
      phase: f.phase,
      at: f.at,
      revision: x.revision,
      state: x.state,
      summary: x.stages.summary.state,
      extraction: x.stages.extraction.state,
      merge: x.stages.merge.state,
      owner: x.owner.state,
      retry: x.retry,
      reason: x.reason,
      jobs: x.extraction_jobs,
      nextStep: x.next_step,
    })),
    // Actual exit is a moving observation even when the revision does not change.
    latest: c,
  };
}
export function cyclesAt(frames: LifecycleFrame[]) {
  const seen = new Map<string, RecordAt[]>();
  let last: LifecycleFrame | undefined;
  for (const frame of frames) {
    const pages = frame.core?.maintenance;
    if (!pages?.length) continue;
    const all = pages.flatMap((p) => p.cycles);
    if (
      pages.at(-1)!.next_cursor !== null ||
      pages.some((p) => p.total !== all.length) ||
      new Set(all.map((c) => c.id)).size !== all.length
    )
      continue;
    last = frame;
    for (const cycle of all) {
      const rows = seen.get(cycle.id) ?? [];
      const previous = rows.at(-1)?.cycle;
      if (previous) {
        requireThat(
          previous.revision <= cycle.revision &&
            isDeepStrictEqual(
              previous.source_boundary,
              cycle.source_boundary,
            ) &&
            previous.sources.manifest.content_version ===
              cycle.sources.manifest.content_version &&
            (previous.revision !== cycle.revision ||
              previous.state === cycle.state),
          "M_CYCLE_FORK",
        );
        if (isDeepStrictEqual(previous, cycle)) continue;
      }
      rows.push({ cycle, frame });
      seen.set(cycle.id, rows);
    }
  }
  const cycles = [...seen.values()].map((rows) => history(rows, last!.at));
  const snapshot = last?.core?.maintenance?.[0];
  const boundaries = snapshot?.boundaries ?? null;
  const verified = cycles.filter(
    (r) =>
      r.status === "COMPLETE" &&
      r.latest.owner.type === "CompactionJob" &&
      r.latest.owner.mode === "WORKING_MEMORY" &&
      r.latest.sources.items.some((s) => !s.withdrawn),
  );
  // A replay/supersession of the same interval or source set never adds pressure.
  const sourceSets = new Set<string>(),
    ranges = new Set<string>();
  const distinct = verified.filter(({ latest: c }) => {
    const ids = JSON.stringify(
      c.sources.items
        .filter((s) => !s.withdrawn)
        .map((s) => s.id)
        .sort(),
    );
    const range = [
      c.source_boundary.start_sequence,
      c.source_boundary.end_sequence,
    ].join("-");
    if (sourceSets.has(ids) || ranges.has(range)) return false;
    sourceSets.add(ids);
    ranges.add(range);
    return true;
  });
  const completeCoverage =
    !!snapshot && snapshot.total === cycles.length && last === frames.at(-1);
  return {
    cycles,
    boundaries,
    distinct: distinct.map((c) => c.id),
    coverage: completeCoverage ? "observed" : "unknown",
    observedAt: last?.at ?? null,
    backlog: completeCoverage
      ? cycles.filter((r) => r.status === "PENDING").length
      : null,
    unresolved: completeCoverage
      ? cycles.filter((r) => r.status === "UNRESOLVED").length
      : null,
  };
}

function signals(items: NativeSignal[]) {
  const groups = new Map<string, NativeSignal[]>();
  for (const s of uniqueById(items)) {
    assertInstant(s.at);
    const group = s.operation ? "op:" + s.operation : "unlinked:" + s.id;
    groups.set(group, [...(groups.get(group) ?? []), s]);
  }
  const operations = [...groups].map(([id, events]) => ({
    id,
    events,
    started: events.find((e) => e.kind === "start")?.at ?? null,
    firstSuccess:
      events
        .filter((e) => e.success === true)
        .map((e) => e.at)
        .sort()[0] ?? null,
    firstFailure:
      events
        .filter((e) => e.kind === "failed" || e.success === false)
        .map((e) => e.at)
        .sort()[0] ?? null,
  }));
  return {
    operations,
    successSignals: operations.filter((g) => g.firstSuccess !== null).length,
    startCoverage: "unknown",
    successRate: null,
  };
}
export function maintenance(frozen: FrozenPlan, frames: LifecycleFrame[]) {
  const transitions = uniqueById<Transition>(
    frames.flatMap((f) => f.transitions ?? []),
  );
  const resets = transitions.filter(
    (t) => t.kind === "reset" || t.kind === "new_session",
  );
  const policy = frozen.plan.reset;
  const resetConforms =
    resets.length <= policy.maxCount &&
    resets.every(
      (t) =>
        t.trigger === policy.trigger &&
        t.carry &&
        setEqual(policy.carry, t.carry),
    );
  const opportunities = frozen.plan.opportunities.map((o) => {
    const selected = frames.filter((f) => f.phase === o.phase && f.advance);
    if (frozen.plan.lifecyclePolicy)
      requireThat(selected.length <= 1, "M_OPPORTUNITY_REPLAY");
    const start = selected[0]?.advance?.startedAt;
    const end = selected.at(-1)?.at;
    for (const f of selected) {
      assertInstant(f.advance!.startedAt);
      requireThat(
        f.advance!.startedAt <= f.at &&
          Number.isSafeInteger(f.advance!.steps) &&
          f.advance!.steps >= 0,
        "M_ADVANCE_INVALID",
      );
    }
    const steps = selected.reduce((sum, f) => sum + f.advance!.steps, 0);
    const elapsed = start && end ? Date.parse(end) - Date.parse(start) : null;
    const status =
      elapsed === null
        ? "NOT_TESTED"
        : steps > o.maxSteps ||
            (selected[0]?.advance?.elapsedMs ?? 0) > o.maxDurationMs ||
            elapsed > o.maxDurationMs ||
            end! > o.deadline
          ? "EXCEEDED"
          : "WITHIN";
    const atEnd = end
      ? cyclesAt(frames.slice(0, frames.indexOf(selected.at(-1)!) + 1))
      : null;
    return {
      ...o,
      status,
      steps: elapsed === null ? null : steps,
      elapsed,
      quiescent: selected.at(-1)?.advance?.quiescent ?? null,
      backlog: atEnd?.backlog ?? null,
      cutoff: end ?? null,
    };
  });
  requireThat(
    frames.every(
      (f) => !f.advance || opportunities.some((o) => o.phase === f.phase),
    ),
    "M_ADVANCE_UNPLANNED",
  );
  return {
    ...cyclesAt(frames),
    opportunities,
    transitions,
    resetConforms,
    native: signals(frames.flatMap((f) => f.signals ?? [])),
  };
}
