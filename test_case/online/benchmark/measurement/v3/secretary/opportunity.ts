import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { Snapshot, SourceRequest } from "./observer.ts";
import type { First, Retry } from "./native.ts";

/** Join the worker's private read and the independent v4 diagnostic read.
 * After settle has joined in-flight work only a scheduled retry is actionable. */
export function eligibility(first: First, s: Snapshot, input: SourceRequest) {
  check(
    first.state === "CAPACITY_BLOCKED" &&
      first.state === s.identity.state &&
      first.session === s.identity.session_id &&
      s.core.overview.session?.state === first.state &&
      s.cursor.sequence === first.sequence &&
      s.cursor.digest === first.digest,
    "S_NATIVE_BOUNDARY",
  );
  check(
    first.active.length === 0 && !first.unresolved.length,
    "S_NATIVE_UNKNOWN",
  );
  const b = first.block;
  check(
    b &&
      !b.payload.sent &&
      b.payload.sent === false &&
      b.payload.purpose === "MAIN" &&
      b.payload.request_budget?.role === "main" &&
      !!b.payload.loop_id,
    "S_NATIVE_BLOCK",
  );
  const pending = first.backlog;
  check(
    pending.length &&
      pending.every(
        (i) =>
          i.session_id === first.session &&
          (i.state === "ACCEPTED" ||
            (i.state === "CLAIMED" && i.loop_id === b.payload.loop_id)),
      ) &&
      pending.some(
        (i) => i.id === input.inputId && i.producer === input.producer,
      ),
    "S_NATIVE_PENDING",
  );
  const [j] = first.jobs;
  check(
    first.jobs.length === 1 &&
      j.session_id === first.session &&
      j.mode === "WORKING_MEMORY" &&
      j.state === "FAILED" &&
      j.source_start_sequence === first.prefix &&
      j.source_end_sequence &&
      j.source_end_sequence > first.prefix &&
      j.source_end_sequence < b.sequence &&
      j.source_event_ids.length &&
      j.next_attempt_at &&
      j.validation_errors.length,
    "S_NATIVE_OWNER",
  );
  const cycles = s.core.maintenance
    .flatMap((p) => p.cycles)
    .filter((c) => c.owner.id === j.id);
  const c = cycles[0];
  check(
    cycles.length === 1 &&
      c.owner.revision === j.revision &&
      c.owner.state === j.state &&
      c.state === "PENDING" &&
      c.source_boundary.start_sequence === first.prefix &&
      c.source_boundary.end_sequence === j.source_end_sequence,
    "S_NATIVE_CYCLE",
  );
  const due = Date.parse(j.next_attempt_at);
  const failure = Date.parse(j.updated_at),
    blocked = Date.parse(b.at);
  check(
    Number.isFinite(due) && failure <= blocked && failure < due,
    "S_NATIVE_DUE",
  );
  return {
    failure,
    blocked,
    due,
    cycle: c.id,
    owner: j.id,
    block: b.id,
    loop: b.payload.loop_id,
    prefix: first.prefix,
    upper: j.source_end_sequence,
    generation: j.retry_generation,
    round: j.retry_round,
  };
}

export async function awaitRetry(
  due: number,
  deadline: number,
  signal: AbortSignal,
  now = Date.now,
  mono = () => performance.now(),
  sleep = (ms: number) => delay(ms, undefined, { signal }),
) {
  signal.throwIfAborted();
  const start = now(),
    began = mono();
  const limit = began + Math.max(0, due - start) + 5000;
  check(Number.isFinite(due) && due < deadline, "S_NATIVE_EXPIRED");
  for (;;) {
    signal.throwIfAborted();
    const time = now();
    check(
      time <= due + 5000 && time < deadline && mono() <= limit,
      "S_NATIVE_NO_START",
    );
    if (time >= due) return { start, end: time, elapsedMs: mono() - began };
    await sleep(Math.max(1, Math.min(due - time, limit - mono(), 1000)));
  }
}

export function verifyRetry(
  first: First,
  s: Snapshot,
  input: SourceRequest,
  result: Retry,
  after: Snapshot,
) {
  const a = eligibility(first, s, input);
  const { job, inputs, cycles, extractions, crops, started, finished } = result;
  check(
    started >= a.due && started <= a.due + 5000 && finished >= started,
    "S_NATIVE_LATE",
  );
  for (const state of [result.middle, result.after])
    check(
      state.session === first.session &&
        state.epoch === first.epoch &&
        equal(state.block, first.block) &&
        !state.unresolved.length &&
        !state.active.length &&
        state.state === "IDLE",
      "S_NATIVE_STILL_BLOCKED",
    );
  check(
    job.id === a.owner &&
      job.session_id === first.session &&
      job.state === "COMMITTED" &&
      job.source_start_sequence === a.prefix &&
      job.source_end_sequence === a.upper &&
      equal(job.source_event_ids, first.jobs[0].source_event_ids) &&
      job.retry_generation === a.generation &&
      job.retry_round === (a.round ?? 0) + 1 &&
      job.revision > first.jobs[0].revision &&
      result.after.prefix >= a.upper,
    "S_NATIVE_RETRY",
  );
  const final = after.core.maintenance
    .flatMap((p) => p.cycles)
    .filter((c) => c.id === a.cycle);
  const [cycle] = cycles;
  check(
    cycles.length === 1 &&
      cycle.id === a.cycle &&
      cycle.owner_id === a.owner &&
      cycle.state === "COMPLETE" &&
      cycle.proof_ref &&
      cycle.source_end_sequence === a.upper &&
      cycle.summary_state === "COMMITTED" &&
      final.length === 1 &&
      final[0].owner.id === a.owner &&
      final[0].state === "COMPLETE" &&
      final[0].processing_completion.verified &&
      ["SUCCEEDED", "NOT_REQUIRED"].includes(
        final[0].stages.extraction.state,
      ) &&
      ["MERGED", "NOT_REQUIRED"].includes(final[0].stages.merge.state) &&
      extractions.length === cycle.extraction_job_ids.length &&
      cycle.extraction_job_ids.every((id) =>
        extractions.some(
          (x) => x.id === id && x.merged && x.state === "SUCCEEDED" && !x.error,
        ),
      ),
    "S_NATIVE_COMPLETION",
  );
  check(
    result.after.backlog.length === 0 &&
      inputs.length === first.backlog.length &&
      first.backlog.every(
        (old) =>
          inputs.filter(
            (x) =>
              x.input.id === old.id &&
              x.input.state === "HANDLED" &&
              x.input.session_id === old.session_id &&
              x.input.producer === old.producer &&
              x.input.dedupe_key === old.dedupe_key &&
              equal(x.input.payload, old.payload) &&
              (old.state !== "CLAIMED" || x.input.loop_id === old.loop_id) &&
              x.accepted.length === 1 &&
              x.handled.length === 1,
          ).length === 1,
      ),
    "S_NATIVE_HANDLING",
  );
  check(
    after.identity.data_domain_id === s.identity.data_domain_id &&
      after.identity.instance_id === s.identity.instance_id &&
      after.identity.session_id === first.session &&
      after.identity.state === "IDLE" &&
      after.cursor.sequence === result.after.sequence &&
      after.cursor.digest === result.after.digest,
    "S_NATIVE_WATERMARK",
  );
  const successors = after.core.calls.filter(
    (c) =>
      !s.core.calls.some((old) => old.id === c.id) &&
      c.role === "main" &&
      c.loop_id === a.loop &&
      first.backlog.every((i) => c.sources.input_ids.includes(i.id)),
  );
  const [successor] = successors;
  check(
    successor?.budget &&
      successor.state === "RESPONSE_SAVED" &&
      successor.budget.estimated_tokens < successor.budget.usable_input_tokens,
    "S_NATIVE_SUCCESSOR",
  );
  const actual = crops.filter(
    (c) =>
      c.session === first.session &&
      c.upper &&
      c.upper >= a.upper &&
      c.before.estimated_tokens > c.after.estimated_tokens,
  );
  check(actual.length, "S_NATIVE_CROP");
  return {
    ...a,
    started,
    finished,
    elapsedFromFailure: finished - a.failure,
    elapsedFromBlock: finished - a.blocked,
    crops: actual.map((c) => c.event),
    successor: successor.id,
    handled: inputs.map((x) => x.input.id),
  };
}
