import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { sha } from "../../online/benchmark/io.ts";
import { go } from "../../online/benchmark/measurement/formal/contract.ts";
import { parseResponse, workload } from "../../online/benchmark/measurement/formal/wire.ts";
import { extractAssistantToolCallsFromResponseText } from "../../online/benchmark/measurement/v2/wire-forwarder.ts";
import { encodeReply } from "../../online/benchmark/measurement/v3/runtime/script.ts";
import { segmentHashes } from "../../online/benchmark/measurement/v3/secretary/budget.ts";
import { now, coreBudget, budgetReadback, endpoint, type Journal } from "./measurement-formal-feedback-journal.ts";
import { row, revise, session, type Row, type Store } from "./measurement-formal-feedback-store.ts";

const world =
  "<derived-world-profile>fixture</derived-world-profile><world-recall-data>[]</world-recall-data>";
export function system(names: string[], task = false) {
  return {
    role: "system",
    content: task ? "TASK_EXECUTOR" : "You are the sole main session.\n" + world,
    timestamp: 0,
    toolsAdded: names.map((name) => ({
      name,
      description: "fixture " + name,
      parameters: { type: "object", properties: {} },
    })),
  };
}

// Core stores individual Pi messages as well as a compact list of their references.
export function context(s: Store, messages: Row[], fields: Row) {
  const refs = messages.map((m) => s.put(m));
  return row("Context", {
    messages: messages.map((m, i) => ({
      message_id: id(),
      role: m.role === "toolResult" ? "tool" : m.role,
      content: refs[i],
      tool_call_id: m.toolCallId ?? null,
      source_event_ids: [],
    })),
    raw_context: s.put(
      { encoding: "message-refs-v1", messages: refs },
      "application/vnd.secretary.message-list+json",
    ),
    tools_schema: s.put(messages[0].toolsAdded),
    call_id: id(),
    ...fields,
  });
}
export function budget(j: Journal, messages: Row[], task = false) {
  const b = j.spec.plan.profile.roles.find((b) => b.role === (task ? "task" : "main"))!;
  const d = coreBudget(b, false, b.toolReserve),
    world_reserve_tokens = task ? 0 : b.worldReserve - Buffer.byteLength(world);
  const estimated_tokens =
    Buffer.byteLength(JSON.stringify({ model: b.model, messages })) +
    256 +
    32 * messages.length +
    world_reserve_tokens;
  return {
    ...d,
    policy_id: budgetReadback(j).find((x) => x.role === b.role)!.empty.policy_id,
    count_source: "conservative_fallback",
    fallback_reason: "UNCALIBRATED_PROVIDER_BYTE_FALLBACK",
    estimated_tokens,
    world_reserve_tokens,
    occupancy: estimated_tokens / d.usable_input_tokens,
  };
}
function providerMessage({ role, content, toolCallId }: Row) {
  if (role === "toolResult") return { role: "tool", tool_call_id: toolCallId, content: content[0].text };
  if (role === "assistant" && content[0].type === "toolCall") {
    const { id, name, arguments: args } = content[0];
    return {
      role,
      content: null,
      tool_calls: [{ type: "function", id, function: { name, arguments: JSON.stringify(args) } }],
    };
  }
  return { role, content: role === "assistant" ? content[0].text : content };
}
export type Tool = { name: string; id: string; args: Row };

// The held read belongs between model.payload and model.response. It is
// recorded before reservation but linked into frame.evidence after delivery.
export function send(
  j: Journal,
  s: Store,
  action: string,
  seq: number,
  scope: Row,
  messages: Row[],
  fields: Row,
  tool?: Tool,
  fault = "",
) {
  const { event, commit, put } = s;
  const task = !!scope.execution_id;
  const role = task ? "task" : "main";
  const b = j.spec.plan.profile.roles.find((b) => b.role === role)!;
  const model = { provider: b.provider, api: "openai-completions", model: b.model };
  const d = budget(j, messages, task);
  assert.ok(d.estimated_tokens <= d.usable_input_tokens);
  const ctx = context(s, messages, {
    session_id: scope.session_id,
    execution_id: scope.execution_id,
    purpose: role.toUpperCase(),
    provider_profile: b.model,
    capture_kind: "MODEL_REQUEST",
    request_budget: d,
    ...fields,
  });
  commit([ctx], [event("model.context", ctx, scope)]);
  const callId = ctx.call_id,
    context_id = ctx.id;
  const initial = row("ModelCall", {
    id: callId,
    context_id,
    scope,
    transport_attempt: 1,
    state: "PREPARED",
    request: put({ messages }),
    response: null,
    started_at: null,
    completed_at: null,
    error: null,
  });
  commit([initial]);
  const active = revise(initial, { state: "IN_FLIGHT", started_at: now });
  commit(
    [active],
    task
      ? [
          event(
            "model.task_preview",
            { call_id: callId, attempt_id: fields.attempt_id, preview_epoch: id() },
            scope,
            "HOST",
            callId,
          ),
        ]
      : [],
  );
  const body = {
    model: b.model,
    stream: true,
    stream_options: { include_usage: true },
    thinking: { type: "disabled" },
    max_tokens: d.requested_output_tokens,
    messages: messages.map(providerMessage),
    tools: messages[0].toolsAdded.map((t: Row) => ({
      type: "function",
      function: { ...t, strict: false },
    })),
  };
  const payload_ref = put(body),
    digest = payload_ref.sha256;
  commit(
    [],
    [
      event(
        "model.payload",
        { call_id: callId, context_id, role, payload_ref, count_method: d.count_method },
        scope,
      ),
    ],
  );
  const request = j.record("capture.request", body, seq);
  const segments = segmentHashes(body),
    raw = Buffer.from(JSON.stringify(body));
  const wire_chunks = [];
  for (let i = 0; i < raw.length; i += 4096) {
    const part = raw.subarray(i, i + 4096);
    wire_chunks.push({ bytes: part.length, sha256: sha(JSON.stringify(part.toString("base64"))) });
  }
  const blocks = segments.map(({ sha256, bytes, kind, message }, index) => ({
    sha256,
    bytes,
    index,
    kind:
      kind !== "message"
        ? kind
        : messages[message!].secretary_turn_context
          ? "dynamic_turn_context"
          : messages[message!].secretary_memory_header
            ? "working_memory"
            : "conversation_history",
  }));
  const cursor = s.cursor();
  const call: Row = {
    ...scope,
    role,
    model,
    id: callId,
    context_id,
    loop_id: ctx.loop_id,
    purpose: ctx.purpose,
    budget: d,
    sources: { input_ids: ctx.input_ids, source_context_id: ctx.source_context_id ?? null },
    projected_consciousness_revision: ctx.consciousness_revision ?? null,
    wire_generation: {
      output_field: "max_tokens",
      output_tokens: body.max_tokens,
      thinking_type: "disabled",
      reasoning_effort: null,
    },
    request_evidence: {
      status: "available",
      reference: { content_version: digest, bytes: String(raw.length), media_type: "application/json" },
      semantic: { role, model_config: model, blocks, wire_chunks },
    },
  };
  const memory = [
    { watermark: s.watermark(), targets: [], consciousness_revision: ctx.consciousness_revision ?? 1 },
  ];
  const held = { cursor, memory, session, issues: [], seq, digest, call: { ...call, state: "IN_FLIGHT" } };
  if (fault === "ancestor")
    held.cursor = {
      ...cursor,
      token: Buffer.from(
        JSON.stringify({ owner_id: "unrelated", sequence: cursor.sequence, digest }),
      ).toString("base64url"),
    };
  const ref = j.record("secretary.request-" + (task ? "budget" : "memory"), held, seq, {
    kind: "diagnostic",
    call: { value: callId },
    watermark: { value: held.cursor },
  });
  const reservation = { type: "wire", key: sha(callId), action, request: digest };
  j.event({ ...reservation, status: "RESERVED", ids: [] });
  const { request: req, budget: live } = workload(j.spec, seq, body);
  const reply = encodeReply(
    go.served,
    req,
    tool ? { calls: [tool] } : { text: "Acknowledged." },
    Date.parse(now) / 1000,
  );
  const response = j.record("capture.response", reply.bytes, seq);
  const { ids, finish, usage } = parseResponse(reply.bytes.toString(), true, true);
  const assistantToolCalls = extractAssistantToolCallsFromResponseText(reply.bytes.toString(), seq);
  assert.ok(usage!.completion_tokens <= body.max_tokens);
  j.event({ ...reservation, status: "COMPLETED", ids });
  const capture = {
    request,
    response,
    requestKey: reservation.key,
    seq,
    id: "wire-" + seq,
    startedAt: now,
    firstByteAt: now,
    finishedAt: now,
    endpoint,
    channel: "target",
    requestedModel: b.model,
    servedModel: go.served,
    announced: go.announced,
    role,
    kind: role,
    http: 200,
    stream: true,
    maxTokens: body.max_tokens,
    complete: true,
    responseIDs: ids,
    tools: req.tools,
    assistantToolCalls,
    usage,
    finish,
    jsonSha256: digest,
    jsonBytes: raw.length,
    liveBudget: { ...live, status: "WITHIN_FIXTURE" },
  };
  const wire = { ...capture, receipt: j.record("capture.receipt", capture, seq), body };
  const message = {
    role: "assistant",
    content: tool
      ? [{ type: "toolCall", id: tool.id, name: tool.name, arguments: tool.args }]
      : [{ type: "text", text: "Acknowledged." }],
    stopReason: tool ? "toolUse" : "stop",
    timestamp: Date.parse(now),
  };
  const saved = revise(active, {
    state: "RESPONSE_SAVED",
    completed_at: now,
    response: put({ ...message, secretary_raw_usage: usage }),
  });
  commit([saved], [event("model.response", message, scope, "HOST", callId)]);
  const prompt_tokens = usage!.prompt_tokens;
  call.state = saved.state;
  call.usage = {
    status: "observed",
    prompt_tokens,
    uncached_input_tokens: prompt_tokens,
    cached_input_tokens: 0,
  };
  return { wire, call, message, ref, memory, link: { seq, callId, serialization: "exact", segments } };
}
export type Exchange = ReturnType<typeof send>;
