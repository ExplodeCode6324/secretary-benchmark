/** Join one command's sent requests to immutable native calls by identity.
 * No ordering requirement between unrelated roles or response completions. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { Frame } from "../../v3/secretary/index.ts";
import type { Snapshot } from "../../v3/secretary/observer.ts";
import type { Point } from "./native-store.ts";
import {
  changes,
  contextMessages,
  logs,
  mainScope,
  type Span,
  type master,
} from "./native-feedback-input.ts";
import {
  json,
  one,
  rows,
  taskTools,
  uuid,
  type Row,
} from "./native-action-task.ts";

export function nativeCalls(
  s: Span,
  frame: Frame,
  snapshot: Snapshot,
  held: Row[],
  points: Point[],
  original: ReturnType<typeof master>,
) {
  const calls = changes(s, "ModelCall");
  const payloads = logs(s, "model.payload");
  const responses = logs(s, "model.response");
  const contexts = changes(s, "Context").filter(
    (m) => m.row.capture_kind === "MODEL_REQUEST",
  );
  const count = s.wires.length;
  check(
    count &&
      calls.length === 3 * count &&
      contexts.length === count &&
      payloads.length === count &&
      responses.length === count &&
      held.length === count &&
      frame.assembly?.length === count,
    "FEEDBACK_CALL_COUNT",
  );
  const result = s.wires.map((wire, index) => {
    const dto = one(
      snapshot.core.calls.filter((d) => sha(d.id) === wire.requestKey),
      "FEEDBACK_CALL",
    );
    const id = dto.id;
    const history = rows(s, "ModelCall", id);
    const [initial, flight, saved] = history;
    const m = initial.row;
    const context = one(
      contexts.filter((x) => x.row.id === m.context_id),
      "FEEDBACK_CONTEXT",
    );
    const c = context.row;
    const payload = one(
      payloads.filter((l) => l.value.call_id === id),
      "FEEDBACK_PAYLOAD",
    );
    const response = one(
      responses.filter((l) => l.row.causation_id === id),
      "FEEDBACK_RESPONSE",
    );
    const { secretary_raw_usage: usage, ...message } = json(
      s,
      saved.row.response,
    );
    const p = payload.value;
    const budget = {
      ...c.request_budget,
      ...p.request_budget,
      ...p.budget_override,
    };
    if (p.budget_override && !p.budget_override.baseline_call_id)
      delete budget.baseline_call_id;
    check(
      uuid(id) &&
        history.length === 3 &&
        m.revision === 1 &&
        m.transport_attempt === 1 &&
        context.tx < initial.tx &&
        initial.tx < flight.tx &&
        flight.tx < payload.tx &&
        payload.tx < saved.tx &&
        saved.tx === response.tx &&
        m.state === "PREPARED" &&
        m.response === null &&
        m.started_at === null &&
        m.completed_at === null &&
        m.error === null &&
        equal(flight.row, {
          ...m,
          state: "IN_FLIGHT",
          started_at: flight.row.started_at,
          revision: 2,
          updated_at: flight.row.updated_at,
        }) &&
        equal(saved.row, {
          ...flight.row,
          state: "RESPONSE_SAVED",
          response: saved.row.response,
          completed_at: saved.row.completed_at,
          revision: 3,
          updated_at: saved.row.updated_at,
        }) &&
        Number.isFinite(Date.parse(flight.row.started_at)) &&
        Date.parse(flight.row.started_at) <=
          Date.parse(saved.row.completed_at) &&
        equal(m.scope, {
          session_id: dto.session_id,
          task_id: dto.task_id,
          execution_id: dto.execution_id,
        }) &&
        equal(payload.row.scope, m.scope) &&
        equal(response.row.scope, m.scope) &&
        p.context_id === c.id &&
        c.call_id === id &&
        p.role === wire.role &&
        dto.context_id === c.id &&
        dto.loop_id === c.loop_id &&
        dto.purpose === c.purpose &&
        dto.role === wire.role &&
        dto.state === "RESPONSE_SAVED" &&
        equal(dto.budget, budget) &&
        equal(frame.assembly![index], {
          id,
          context: c.id,
          budget: c.request_budget,
        }) &&
        c.request_budget.role === wire.role &&
        c.request_budget.estimated_tokens > 0 &&
        c.request_budget.estimated_tokens <=
          c.request_budget.usable_input_tokens &&
        c.request_budget.usable_input_tokens ===
          dto.budget?.usable_input_tokens &&
        c.request_budget.effective_output_tokens === wire.maxTokens &&
        s.bytes(p.payload_ref).equals(Buffer.from(JSON.stringify(wire.body))) &&
        equal(response.value, message) &&
        usage !== undefined &&
        message.role === "assistant" &&
        ((message.stopReason === "toolUse" && wire.finish === "tool_calls") ||
          (message.stopReason === "stop" && wire.finish === "stop") ||
          (message.stopReason === "length" && wire.finish === "length")),
      "FEEDBACK_CALL",
    );
    const h = one(
      held.filter((r) => r.seq === wire.seq),
      "FEEDBACK_GUARD",
    );
    const { sequence, digest, owner, token } = h.cursor;
    const point = points.find((x) => x.sequence === sequence);
    check(
      point &&
        point.digest === digest &&
        owner === snapshot.cursor.owner &&
        payload.tx <= sequence &&
        sequence < saved.tx &&
        equal(JSON.parse(Buffer.from(token, "base64url").toString()), {
          owner_id: owner,
          sequence,
          digest,
        }) &&
        snapshot.transactions.filter((t) => t.cursor === token).length === 1 &&
        h.session === s.session &&
        h.call.id === id &&
        h.call.context_id === c.id &&
        h.call.loop_id === c.loop_id &&
        h.call.purpose === c.purpose &&
        h.call.projected_consciousness_revision ===
          dto.projected_consciousness_revision &&
        equal(h.call.budget, dto.budget) &&
        h.call.state === "IN_FLIGHT" &&
        h.memory.length &&
        h.memory.every(
          (page: Row) =>
            page.watermark.journal_sequence === String(sequence) &&
            page.watermark.journal_digest === digest &&
            page.watermark.event_sequence === String(point.events) &&
            page.watermark.owner_epoch === String(initial.epoch) &&
            page.consciousness_revision === h.memory[0].consciousness_revision,
        ),
      "FEEDBACK_GUARD",
    );
    const request = json(s, m.request);
    const parts = message.content.filter((p: Row) => p.type === "toolCall");
    check(
      parts.length === wire.assistantToolCalls.length &&
        parts.every((p: Row, i: number) => {
          const t = wire.assistantToolCalls[i];
          return (
            t.id === p.id &&
            t.name === p.name &&
            JSON.stringify(p.arguments) === JSON.stringify(t.parsedArguments)
          );
        }),
      "FEEDBACK_ARGUMENTS",
    );
    if (wire.role !== "main") return { wire, dto, context, saved, request };
    check(
      c.purpose === "MAIN" &&
        c.loop_id === original.id &&
        equal(m.scope, mainScope(s.session)) &&
        equal(c.input_ids, [original.first.row.id]) &&
        equal(c.input_ids, dto.sources.input_ids) &&
        c.source_context_id === dto.sources.source_context_id &&
        c.request_budget.policy_id ===
          frame.budget.find((b) => b.role === "main")?.empty.policy_id &&
        equal(contextMessages(s, context), request.messages),
      "FEEDBACK_MAIN",
    );
    taskTools(s, c, request, wire);
    original.request(request.messages, c.source_context_id, context.tx);
    const assistant = one(
      logs(s, "main.message").filter((l) => l.value.display_call_id === id),
      "FEEDBACK_ASSISTANT",
    );
    const cp = one(
      original.checkpoints.filter((m) => m.tx === assistant.tx),
      "FEEDBACK_ASSISTANT",
    );
    check(
      assistant.tx > saved.tx &&
        assistant.tx < original.handled.tx &&
        assistant.row.actor === "MAIN" &&
        equal(assistant.row.scope, m.scope) &&
        equal(assistant.value, { ...message, display_call_id: id }) &&
        equal(contextMessages(s, cp).at(-1), message),
      "FEEDBACK_ASSISTANT",
    );
    return {
      wire,
      dto,
      context,
      saved,
      request,
      assistant,
      index: cp.row.messages.length - 1,
    };
  });
  const mains = result.filter((c) => c.wire.role === "main");
  check(
    mains.length &&
      mains.at(-1)!.wire.finish === "stop" &&
      mains.every((m, i) => !i || mains[i - 1].assistant!.tx < m.context.tx) &&
      logs(s, "main.message").filter(
        (e) => e.value.role === "assistant" && e.value.display_call_id,
      ).length === mains.length,
    "FEEDBACK_MAIN_CHAIN",
  );
  return result;
}
export type Calls = ReturnType<typeof nativeCalls>;
