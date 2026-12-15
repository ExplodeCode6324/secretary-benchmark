import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { FormalWire } from "../../formal/transport.ts";
import type { Frame } from "./index.ts";
import type { Snapshot, SourceRequest } from "./observer.ts";
import type { First, Retry, InitialBlock } from "./native.ts";

/** Join the worker's private read and the independent v4 diagnostic read.
 * After settle has joined in-flight work only a scheduled retry is actionable. */
export function unstopped(o: Snapshot["operations"][number]) {
  return o.process_state != null
    ? o.process_state !== "STOPPED"
    : ["shell.run", "program.run"].includes(o.action?.action) &&
        ["SUCCEEDED", "FAILED"].includes(o.state);
}
// Keep the original precedence for concurrent failures. The optional live
// supplement can only veto a pending original, never establish eligibility.
export function pendingOriginal(
  first: First,
  s: Snapshot,
  input: SourceRequest,
  live?: { source: InitialBlock["feedback"]["input"]; request: boolean },
) {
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
    first.active.length === 0 &&
      !first.unresolved.length &&
      Array.isArray(s.operations) &&
      !s.operations.some(unstopped),
    "S_NATIVE_UNKNOWN",
  );
  const b = first.block;
  check(
    b &&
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
  if (live) {
    const { source, request } = live;
    const matches = pending.filter((i) => i.id === input.inputId);
    check(
      source &&
        (input.producer !== "MASTER" || request) &&
        matches.length === 1 &&
        matches[0].state === source.state &&
        matches[0].revision === source.revision,
      "S_NATIVE_PENDING",
    );
  }
  return { first, snapshot: s, block: b };
}
export function eligibility(first: First, s: Snapshot, input: SourceRequest) {
  return retrySchedule(pendingOriginal(first, s, input));
}
export function retrySchedule({
  first,
  snapshot: s,
  block: b,
}: ReturnType<typeof pendingOriginal>) {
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
  frame?: Pick<Frame, "core" | "wire">,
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
    (c) => c.role === "main" && !s.core.calls.some((old) => old.id === c.id),
  );
  check(
    successors.length &&
      successors.every(
        (c) =>
          c.loop_id === a.loop &&
          c.session_id === first.session &&
          c.state === "RESPONSE_SAVED" &&
          c.budget &&
          c.budget.estimated_tokens < c.budget.usable_input_tokens &&
          first.backlog.every((i) => c.sources.input_ids.includes(i.id)),
      ),
    "S_NATIVE_SUCCESSOR",
  );
  // The first request processes this backlog. Every further Main request
  // must consume all tool results of its unique immediate predecessor.
  const wire = frame?.wire?.filter((w) => w.role === "main") ?? [];
  const chain = wire.map(
    (w) => frame!.core?.links?.find((l) => l.seq === w.seq)?.callId,
  );
  if (frame) {
    check(
      wire.length === successors.length &&
        successors.every(
          (c) => chain.filter((id) => id === c.id).length === 1,
        ) &&
        wire.every((w, i) => {
          if (
            !w.complete ||
            !w.jsonSha256 ||
            !successors.some(
              (c) =>
                c.id === chain[i] &&
                c.request_evidence.reference?.content_version === w.jsonSha256,
            )
          )
            return false;
          if (!i) return true;
          const previous = wire[i - 1];
          const tools = previous.assistantToolCalls;
          const messages = w.body.messages;
          if (
            !Array.isArray(messages) ||
            !tools.length ||
            (previous as FormalWire).finish !== "tool_calls" ||
            previous.seq >= w.seq
          )
            return false;
          const last = messages.findLastIndex((m) => m.role === "assistant");
          const calls = messages[last]?.tool_calls;
          const replies = messages.slice(last + 1);
          return (
            Array.isArray(calls) &&
            calls.length === tools.length &&
            replies.length === tools.length &&
            tools.every(
              (t) =>
                t.id &&
                calls.filter(
                  (c) => c.id === t.id && c.function?.name === t.name,
                ).length === 1 &&
                replies.filter(
                  (m) => m.role === "tool" && m.tool_call_id === t.id,
                ).length === 1,
            )
          );
        }) &&
        !wire.at(-1)?.assistantToolCalls.length,
      "S_NATIVE_CONTINUATION",
    );
  } else check(successors.length === 1, "S_NATIVE_NON_UNIQUE");
  const successor = frame ? chain[0]! : successors[0].id;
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
    successor,
    continuations: chain.slice(1),
    handled: inputs.map((x) => x.input.id),
  };
}
