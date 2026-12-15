/** Independent replay of one stopped action. No SUT imports, timer, path
 * reads, service access or dispatch authority. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { RoleBudget } from "../../v3/contract.ts";
import { usableInput } from "../../v3/config.ts";
import type { Frame } from "../../v3/secretary/index.ts";
import type { First, InitialBlock } from "../../v3/secretary/native.ts";
import { nativeSchedule } from "../../v3/secretary/native-schedule.ts";
import type { Snapshot, SourceRequest } from "../../v3/secretary/observer.ts";
import {
  json,
  one,
  transcriptTools,
  type ActionSource,
  type Entry,
  type Row,
} from "./native-action-task.ts";
import {
  changes,
  claim,
  contextMessages,
  current,
  logs,
  mainScope,
  master,
  type Span,
} from "./native-feedback-input.ts";
import { nativeCalls } from "./native-feedback-calls.ts";
import { successfulTask } from "./native-feedback-task.ts";
import type { Point } from "./native-store.ts";

type Observation = {
  frame: Frame;
  input: SourceRequest;
  first: First;
  feedback: InitialBlock["feedback"];
  held: Row[];
};
export type FeedbackProof = (o: Observation) => {
  earliestDue: number;
  estimate: number;
  usable: number;
};

// This is the first request of a new Main loop. There is no preceding usage
// baseline in that stream. Only the ordinary uncalibrated text path is known.
export function refusedBudget(
  role: RoleBudget,
  empty: Row,
  request: Row,
  tools: Row,
  payload: Row,
) {
  const { messages } = request;
  check(
    role.role === "main" &&
      role.provider === "opencode-go" &&
      role.generation &&
      equal(Object.keys(request), ["messages"]) &&
      Array.isArray(messages) &&
      messages.every(
        (m: Row) =>
          typeof m.content === "string" ||
          (Array.isArray(m.content) &&
            m.content.every((p: Row) =>
              ["text", "thinking", "toolCall"].includes(p.type),
            )),
      ) &&
      payload.model === role.model &&
      payload.provider === role.provider &&
      payload.api === "openai-completions" &&
      empty.count_method === "utf8_bytes_upper_estimate_v1" &&
      empty.effective_output_tokens === role.generation.requestOutputTokens &&
      empty.generation_policy?.tier === "initial" &&
      !empty.vision_profile_id &&
      !empty.baseline_call_id,
    "FEEDBACK_ESTIMATOR",
  );
  const resolved = [...transcriptTools(messages).values()];
  check(resolved.length && equal(resolved, tools), "FEEDBACK_TOOLS");
  // claim() binds index zero to this loop's MainPromptSnapshot by hash.
  // Core budget.ts also uses this exact marker to activate its World reserve.
  // Never infer the Main identity by searching for it in arbitrary text.
  const first = messages[0];
  const main =
    typeof first?.content === "string"
      ? first.content
      : JSON.stringify(first?.content);
  check(
    first?.role === "system" && main?.includes("sole main session"),
    "FEEDBACK_WORLD",
  );
  let rendered = 0;
  for (const match of main.matchAll(
    /<(?:derived-world-profile|world-recall-data)>[\s\S]*?<\/(?:derived-world-profile|world-recall-data)>/g,
  ))
    rendered += Buffer.byteLength(match[0]);
  const world = Math.max(0, role.worldReserve - rendered);
  const estimate =
    Buffer.byteLength(JSON.stringify({ model: role.model, messages })) +
    256 +
    32 * messages.length +
    world;
  const output = role.generation.requestOutputTokens;
  const usable = usableInput(role, output);
  const error =
    "Error: CAPACITY_BLOCKED: input=" +
    estimate +
    ", usable=" +
    usable +
    ", output=" +
    output;
  check(
    usable > 0 &&
      estimate > usable &&
      payload.error === error &&
      equal(payload.request_budget, {
        ...empty,
        world_reserve_tokens: world,
        count_source: "conservative_fallback",
        fallback_reason: "UNCALIBRATED_PROVIDER_BYTE_FALLBACK",
        estimated_tokens: estimate,
        usable_input_tokens: usable,
        tool_reserve_tokens: role.toolReserve,
        occupancy: estimate / usable,
      }),
    "FEEDBACK_BUDGET",
  );
  return { estimate, usable };
}

function scheduleAt(s: Span, snapshot: Snapshot, session: Row, first: First) {
  const memory = one(
    current(s, "Consciousness").filter(
      (m) => m.id === session.consciousness_id,
    ),
    "FEEDBACK_PREFIX",
  );
  const prefix = memory.covered_event_sequence ?? 0;
  const jobs = current(s, "CompactionJob").filter(
    (j) =>
      j.session_id === s.session &&
      j.mode === "WORKING_MEMORY" &&
      (j.source_start_sequence ?? 0) === prefix &&
      !["COMMITTED", "STALE"].includes(j.state),
  );
  const cycles = current(s, "MaintenanceCycle"),
    extractions = current(s, "MemoryExtractionJob");
  // nativeSchedule requires FAILED for every current compaction, a unique
  // PENDING owner cycle and all applicable extraction retry times.
  const schedule = nativeSchedule(
    s.session,
    prefix,
    jobs as Parameters<typeof nativeSchedule>[2],
    cycles as Parameters<typeof nativeSchedule>[3],
    extractions as Parameters<typeof nativeSchedule>[4],
  );
  const pages = snapshot.core.maintenance;
  const projected = pages.flatMap((p) => p.cycles);
  check(
    schedule &&
      equal(jobs, first.jobs) &&
      first.prefix === prefix &&
      pages.every(
        (p) =>
          p.session_id === s.session &&
          equal(p.watermark, snapshot.core.overview.watermark) &&
          p.total === projected.length,
      ) &&
      projected.filter(
        (c) =>
          c.state === "PENDING" &&
          c.owner.type === "CompactionJob" &&
          c.source_boundary.start_sequence === prefix,
      ).length === jobs.length,
    "FEEDBACK_SCHEDULE",
  );
  for (const j of jobs) {
    const cycle = one(
      cycles.filter((c) => c.owner_id === j.id && c.state === "PENDING"),
      "FEEDBACK_CYCLE",
    );
    const view = one(
      projected.filter((c) => c.id === cycle.id),
      "FEEDBACK_CYCLE",
    );
    check(
      j.source_end_sequence > prefix &&
        j.source_end_sequence < first.block!.sequence &&
        Date.parse(j.updated_at) < Date.parse(j.next_attempt_at) &&
        view.state === cycle.state &&
        view.revision === cycle.revision &&
        view.retry.next_attempt_at === cycle.next_attempt_at &&
        equal(view.owner, {
          type: "CompactionJob",
          id: j.id,
          status: "available",
          state: j.state,
          mode: j.mode,
          revision: j.revision,
        }) &&
        equal(view.source_boundary, {
          start_sequence: prefix,
          end_sequence: j.source_end_sequence,
        }) &&
        view.extraction_jobs.length === cycle.extraction_job_ids.length,
      "FEEDBACK_CYCLE",
    );
    for (const id of cycle.extraction_job_ids) {
      const job = one(
        extractions.filter((e) => e.id === id),
        "FEEDBACK_EXTRACTION",
      );
      const projection = one(
        view.extraction_jobs.filter((e) => e.id === id),
        "FEEDBACK_EXTRACTION",
      );
      check(
        projection.status === "available" &&
          projection.state === job.state &&
          projection.merged === job.merged &&
          projection.next_attempt_at === (job.next_attempt_at ?? null) &&
          projection.merge_next_attempt_at ===
            (job.merge_next_attempt_at ?? null),
        "FEEDBACK_EXTRACTION",
      );
    }
  }
  return schedule;
}

const events = new Set([
  "model.context",
  "model.payload",
  "model.response",
  "model.task_preview",
  "model.capacity_blocked",
  "host.blocked",
  "main.message",
  "main.tool.result",
  "agent.message",
  "executor.tool.result",
  "task.request.accepted",
  "task.proposed",
  "execution.finished",
  "input.accepted",
  "input.handled",
  "feedback.delivered",
]);

// The previous snapshot and final generation are chosen by replayNative,
// never by a reported failure payload. Keep object readers private.
export function terminalProof(
  source: ActionSource,
  receipts: Entry[],
  points: Point[],
  snapshot: Snapshot,
  after: number,
  step: number,
  role: RoleBudget,
): FeedbackProof {
  return ({ frame, first, feedback, input, held }) => {
    const end = points.at(-1)!;
    const s: Span = {
      ...source,
      receipts,
      after,
      wires: source.wires
        .filter((w) => w.request?.sequence === step)
        .sort((a, b) => a.seq - b.seq),
      logs: source.events
        .filter((e) => e.tx > after && events.has(e.row.event_type))
        .map((e) => ({ ...e, value: json(source, e.row.payload) })),
    };
    check(
      after >= points[0].sequence - 1 &&
        after < end.sequence &&
        frame.sequence === step &&
        equal(frame.snapshot, snapshot) &&
        end.sequence === first.sequence &&
        end.digest === first.digest &&
        logs(s, "input.accepted").length === 2 &&
        s.receipts.filter((m) => m.tx > after).length === 2 &&
        changes(s, "Input").length === 5 &&
        changes(s, "Feedback").length === 2 &&
        changes(s, "MainPromptSnapshot").length === 2 &&
        current(s, "ModelCall").every((c) => c.state === "RESPONSE_SAVED") &&
        current(s, "Execution").every((e) =>
          ["SUCCEEDED", "FAILED", "EXPIRED", "CANCELLED"].includes(e.state),
        ),
      "FEEDBACK_BOUNDARY",
    );
    const original = master(s, input, snapshot);
    const calls = nativeCalls(s, frame, snapshot, held, points, original);
    const queued = successfulTask(s, calls, original.handled.tx);
    const q = queued.row;
    const delivered = one(logs(s, "feedback.delivered"), "FEEDBACK_DELIVERY");
    const update = one(
      changes(s, "Feedback").filter(
        (m) => m.row.id === q.id && m.row.revision === 2,
      ),
      "FEEDBACK_DELIVERY",
    );
    const id = update.row.input_id;
    check(
      id !== input.inputId &&
        queued.tx < update.tx &&
        delivered.tx === update.tx &&
        equal(update.row, {
          ...q,
          revision: 2,
          updated_at: update.row.updated_at,
          state: "DELIVERED",
          input_id: id,
        }) &&
        delivered.row.actor === "SCHEDULER" &&
        equal(delivered.row.scope, {
          ...mainScope(s.session),
          task_id: q.task_id,
        }) &&
        equal(delivered.value, q) &&
        current(s, "Feedback").every(
          (f) => f.id === q.id || !["QUEUED", "DELIVERED"].includes(f.state),
        ),
      "FEEDBACK_DELIVERY",
    );
    const text = JSON.stringify({
      summary: q.summary,
      feedback_kind: "RESULT",
      reported_at: q.created_at,
      verification:
        "Historical summary. Use task_query with this execution_id for criterion_results before reporting.",
      execution_id: q.execution_id,
      detail_ref: q.detail_ref,
      decision_request_id: null,
    });
    const pending = claim(s, id, text, q.id, q);
    const backlog = current(s, "Input").filter((i) =>
      ["CLAIMED", "ACCEPTED"].includes(i.state),
    );
    const session = one(current(s, "Session"), "FEEDBACK_SESSION");
    check(
      pending.first.tx === update.tx &&
        pending.claimed.tx > original.handled.tx &&
        pending.id !== original.id &&
        equal(backlog, [pending.claimed.row]) &&
        equal(first.backlog, backlog) &&
        session.state === "CAPACITY_BLOCKED" &&
        session.active_loop_id === pending.id &&
        equal(session.claimed_input_ids, [id]) &&
        session.model_blocked_call === null,
      "FEEDBACK_BACKLOG",
    );
    const refusal = one(logs(s, "model.capacity_blocked"), "FEEDBACK_REFUSAL");
    const p = refusal.value;
    const stop = one(logs(s, "host.blocked"), "FEEDBACK_REFUSAL");
    // Pi turns a rejected stream into one local, zero-usage assistant
    // message. Its checkpoint advances Session.last_context_id without any
    // transport slot. The refusal still points at the *preceding* checkpoint.
    const failure = one(
      logs(s, "main.message").filter(
        (e) => e.value.role === "assistant" && !e.value.display_call_id,
      ),
      "FEEDBACK_LOCAL_ERROR",
    );
    const final = one(
      pending.checkpoints.filter((m) => m.tx > refusal.tx),
      "FEEDBACK_LOCAL_ERROR",
    );
    const before = pending.checkpoints.findLast((m) => m.tx < refusal.tx)!;
    const empty = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    check(
      failure.tx === final.tx &&
        final.tx < stop.tx &&
        session.last_context_id === final.row.id &&
        equal(failure.row.scope, mainScope(s.session)) &&
        failure.row.actor === "MAIN" &&
        Number.isSafeInteger(failure.value.timestamp) &&
        equal(failure.value, {
          role: "assistant",
          content: [{ type: "text", text: "" }],
          api: p.api,
          provider: p.provider,
          model: p.model,
          usage: { ...empty, totalTokens: 0, cost: { ...empty, total: 0 } },
          stopReason: "error",
          errorMessage: p.error.slice("Error: ".length),
          timestamp: failure.value.timestamp,
        }) &&
        equal(contextMessages(s, final), [
          ...contextMessages(s, before),
          failure.value,
        ]),
      "FEEDBACK_LOCAL_ERROR",
    );
    check(
      refusal.tx < stop.tx &&
        pending.claimed.tx < refusal.tx &&
        equal(refusal.row.scope, mainScope(s.session)) &&
        p.loop_id === pending.id &&
        p.purpose === "MAIN" &&
        p.sent === false &&
        p.source_context_id === before.row.id &&
        equal(Object.keys(p).sort(), [
          "api",
          "error",
          "loop_id",
          "model",
          "provider",
          "purpose",
          "request_budget",
          "request_ref",
          "sent",
          "source_context_id",
        ]) &&
        equal(first.block, {
          id: refusal.row.event_id,
          at: refusal.row.occurred_at,
          sequence: refusal.row.sequence,
          payload: p,
        }) &&
        equal(stop.value, { error: session.recovery_error }) &&
        session.recovery_error === p.error &&
        changes(s, "Session").some(
          (m) =>
            m.tx === stop.tx &&
            m.row.state === session.state &&
            m.row.active_loop_id === pending.id &&
            m.row.recovery_error === session.recovery_error &&
            m.row.last_context_id === final.row.id,
        ) &&
        !changes(s, "Context").some(
          (m) =>
            m.row.loop_id === pending.id && m.row.capture_kind !== "CHECKPOINT",
        ) &&
        !s.logs.some(
          (l) =>
            l.tx > refusal.tx &&
            l !== failure &&
            ["model.payload", "main.message", "main.tool.result"].includes(
              l.row.event_type,
            ),
        ),
      "FEEDBACK_REFUSAL",
    );
    const request = json(s, p.request_ref);
    pending.request(request.messages, p.source_context_id, refusal.tx);
    const main = calls.find((c) => c.wire.role === "main")!;
    const budget = refusedBudget(
      role,
      one(
        frame.budget.filter((b) => b.role === "main"),
        "FEEDBACK_BUDGET",
      ).empty,
      request,
      [...transcriptTools(main.request.messages).values()],
      p,
    );
    const schedule = scheduleAt(s, snapshot, session, first);
    check(
      equal(feedback, {
        input: {
          id: input.inputId,
          revision: original.handled.row.revision,
          session_id: s.session,
          producer: "MASTER",
          state: "HANDLED",
        },
        schedule,
      }),
      "FEEDBACK_FIRST",
    );
    return { ...budget, earliestDue: schedule.earliestDue };
  };
}
