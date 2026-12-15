// Worker only. Read the persisted owner and source at a diagnostic boundary.
// The sole stateful operation below is the product's ordinary settle/pump.
import { isDeepStrictEqual as equal } from "node:util";
import type { App } from "../../../../../../sut/secretary-v3/src/pi_secretary/src/app.ts";
import type {
  CompactionJob,
  Consciousness,
  Context,
  Input,
  MaintenanceCycle,
  MemoryExtractionJob,
  ModelCall,
  Operation,
} from "../../../../../../sut/secretary-v3/src/pi_secretary/src/contracts.ts";
import { retryNow } from "../../../../../../sut/secretary-v3/src/pi_secretary/src/model-retry.ts";

import { nativeSchedule } from "./native-schedule.ts";

type Refusal = {
  loop_id: string;
  purpose: string;
  sent: boolean;
  request_budget: Context["request_budget"] | null;
  stage?: string;
  error: string;
  request_ref?: { sha256: string };
};

export async function settle(app: App) {
  await app.settle();
  while (!app.host.withdrawalIdle) await new Promise((r) => setTimeout(r, 15));
}

function observation(app: App) {
  const { store, host } = app;
  const session = host.sessionID;
  const memory = store.get<Consciousness>(
    "Consciousness",
    host.session.consciousness_id,
  );
  const prefix = memory.covered_event_sequence ?? 0;
  const jobs = store
    .all<CompactionJob>("CompactionJob")
    .filter(
      (j) =>
        j.session_id === session &&
        j.mode === "WORKING_MEMORY" &&
        ["SUMMARIZING", "FAILED"].includes(j.state) &&
        (j.source_start_sequence ?? 0) === prefix,
    );
  const blocked = store
    .events("model.capacity_blocked")
    .findLast((e) => e.scope.session_id === session);
  const backlog = store
    .all<Input>("Input")
    .filter(
      (i) =>
        i.session_id === session && ["ACCEPTED", "CLAIMED"].includes(i.state),
    );
  const unresolved = store
    .all<Operation>("Operation")
    .filter(
      (o) =>
        (o.process != null && o.process.state !== "STOPPED") ||
        (["shell.run", "program.run"].includes(o.action.action) &&
          ["SUCCEEDED", "FAILED"].includes(o.state) &&
          !o.process) ||
        o.effect === "UNKNOWN" ||
        ["RESULT_UNKNOWN", "DISPATCHED"].includes(o.state),
    )
    .map((o) => o.id);
  const active = store
    .all<ModelCall>("ModelCall")
    .filter((c) => c.state === "IN_FLIGHT")
    .map((c) => c.id);
  const block = blocked
    ? {
        id: blocked.event_id,
        at: blocked.occurred_at,
        sequence: blocked.sequence,
        payload: store.read<Refusal>(blocked.payload),
      }
    : null;
  return {
    session,
    state: host.session.state,
    epoch: store.epoch,
    sequence: store.sequence,
    digest: store.digest,
    block,
    backlog,
    prefix,
    jobs,
    active,
    unresolved,
  };
}
export type First = ReturnType<typeof observation>;
export function blockedState(app: App) {
  const first = observation(app);
  return { ...first, at: retryNow(app.store) };
}

// No await, pump or persistence between this observation and its supplements.
// Keep the original First untouched for retries, timers and final reads.
export function initialBlock(app: App, inputId: string) {
  const native = blockedState(app);
  const { store } = app;
  const original = store.find<Input>("Input", inputId);
  const input = original
    ? {
        id: original.id,
        revision: original.revision,
        session_id: original.session_id,
        producer: original.producer,
        state: original.state,
      }
    : null;
  const schedule = nativeSchedule(
    native.session,
    native.prefix,
    store.all<CompactionJob>("CompactionJob"),
    store.all<MaintenanceCycle>("MaintenanceCycle"),
    store.all<MemoryExtractionJob>("MemoryExtractionJob"),
  );
  if (
    native.sequence !== store.sequence ||
    native.digest !== store.digest ||
    native.epoch !== store.epoch
  )
    throw Error("S_NATIVE_WATERMARK");
  return { native, feedback: { input, schedule } };
}
export type InitialBlock = ReturnType<typeof initialBlock>;

export function retryRejections(
  first: First,
  current: First,
  now: number,
  deadline: number,
) {
  const owner = first.jobs[0];
  const due = Date.parse(owner?.next_attempt_at ?? "");
  return {
    observation: Number(!equal(current, first)),
    count: Number(first.jobs.length !== 1),
    state: Number(first.state !== "CAPACITY_BLOCKED"),
    unresolved: Number(!!first.unresolved.length),
    active: Number(!!first.active.length),
    backlog: Number(!first.backlog.length),
    sent: Number(first.block?.payload.sent !== false),
    owner: Number(owner?.state !== "FAILED"),
    due: Number(!Number.isFinite(due)),
    early: Number(now < due),
    late: Number(now > due + 5000),
    expired: Number(now >= deadline),
  };
}
export type WorkerTiming = {
  workerAt: number | null;
  settleAt: number | null;
  nativeAt: number | null;
  starts: number | null;
  rejected: ReturnType<typeof retryRejections> | null;
  costMs: number;
};
export function workerTiming(): WorkerTiming {
  return {
    workerAt: null,
    settleAt: null,
    nativeAt: null,
    starts: null,
    rejected: null,
    costMs: 0,
  };
}

function nativeStarts(app: App, first: First) {
  return app.store
    .events("consciousness.started")
    .filter(
      (e) =>
        e.sequence > first.block!.sequence &&
        app.store.read<{ job_id: string }>(e.payload).job_id ===
          first.jobs[0].id,
    );
}

export async function pumpRetry(
  app: App,
  first: First,
  deadline: number,
  timing = workerTiming(),
) {
  const { store } = app;
  const now = retryNow(store);
  const owner = first.jobs[0];
  timing.workerAt = now;
  // No other activity can move the branch, the associated backlog or the clock.
  const current = observation(app);
  const began = performance.now();
  timing.rejected = retryRejections(first, current, now, deadline);
  const reject = Object.values(timing.rejected).some(Boolean);
  timing.costMs += performance.now() - began;
  try {
    if (reject) throw Error("S_NATIVE_DRIFT");
    timing.settleAt = Date.now();
    await settle(app);
    const check = () => store.get<CompactionJob>("CompactionJob", owner.id);
    // A second ordinary settle is only for a successfully unlocked queue.
    // Never revisit the failed summary or accept a new input.
    const middle = observation(app);
    if (
      check().state === "COMMITTED" &&
      middle.state === "IDLE" &&
      middle.block?.id === first.block!.id &&
      !middle.active.length &&
      !middle.unresolved.length &&
      middle.backlog.length &&
      middle.backlog.every((i) => first.backlog.some((old) => old.id === i.id))
    )
      await settle(app);
    return result(app, first, now, middle);
  } finally {
    // Use the actual persisted product event, including on a rejected attempt.
    // Observation errors must not mask the original refusal.
    const start = performance.now();
    try {
      if (first.block && owner) {
        const starts = nativeStarts(app, first);
        timing.starts = starts.length;
        if (starts.length === 1)
          timing.nativeAt = Date.parse(starts[0].occurred_at);
      }
    } catch {
      timing.starts = timing.nativeAt = null;
    }
    timing.costMs += performance.now() - start;
  }
}

// Read only. Bind the retry time to Core's event, not to a polling instant.
export function timerResult(app: App, first: First) {
  const starts = nativeStarts(app, first);
  if (starts.length !== 1) throw Error("S_NATIVE_TIMER_START");
  return {
    ...result(app, first, Date.parse(starts[0].occurred_at), observation(app)),
    timerStart: starts[0],
  };
}
function result(app: App, first: First, now: number, middle: First) {
  const { store } = app;
  const job = store.get<CompactionJob>("CompactionJob", first.jobs[0].id);
  const cycles = store
    .all<MaintenanceCycle>("MaintenanceCycle")
    .filter((c) => c.session_id === first.session && c.owner_id === job.id);
  const extractions = store
    .all<MemoryExtractionJob>("MemoryExtractionJob")
    .filter((j) => cycles.some((c) => c.extraction_job_ids.includes(j.id)))
    .map((j) => ({
      id: j.id,
      merged: j.merged,
      state: j.state,
      error: j.merge_error ?? null,
    }));
  const inputs = first.backlog.map((old) => {
    const input = store.get<Input>("Input", old.id);
    const handled = store
      .events("input.handled")
      .filter((e) =>
        store.read<{ inputs: string[] }>(e.payload).inputs.includes(old.id),
      );
    return {
      input,
      accepted: store.inputAcceptedEventIDs(old.id),
      handled: handled.map((e) => e.event_id),
    };
  });
  const crops = store
    .events("context.compacted")
    .filter((e) => e.sequence > first.block!.sequence)
    .map((e) => {
      const p = store.read<{
        job_id: string;
        before: NonNullable<Context["request_budget"]>;
        after: NonNullable<Context["request_budget"]>;
        reason: string;
      }>(e.payload);
      const crop = store.get<CompactionJob>("CompactionJob", p.job_id);
      return {
        at: e.occurred_at,
        event: e.event_id,
        sequence: e.sequence,
        session: crop.session_id,
        upper: crop.source_end_sequence,
        ...p,
      };
    });
  return {
    started: now,
    finished: retryNow(store),
    job,
    cycles,
    extractions,
    crops,
    inputs,
    middle,
    after: observation(app),
  };
}
export type Retry = Awaited<ReturnType<typeof pumpRetry>>;
