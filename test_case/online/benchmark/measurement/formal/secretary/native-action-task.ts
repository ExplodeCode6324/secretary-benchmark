import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { FormalWire } from "../transport.ts";

// Only the already verified journal projection, immutable CAS and audited wires
// are available here. In particular there is no API, clock or workspace reader.
export type Row = Record<string, any>;
export type Entry = { tx: number; epoch: number; row: Row };
export type Log = Entry & { value: Row };
export type ActionSource = {
  session: string;
  core: string;
  mutations: Entry[];
  events: Entry[];
  bytes: (ref: Row, media?: string) => Buffer;
  wires: FormalWire[];
};
export type Source = ActionSource & { logs: Log[] };

export function json(s: ActionSource, ref: Row): Row {
  // Store.put uses compact JSON. Reject duplicate keys, malformed UTF-8 and
  // alternate representations even if the supplied object hash was updated.
  const raw = s.bytes(ref, "application/json");
  const value = JSON.parse(raw.toString());
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      raw.equals(Buffer.from(JSON.stringify(value))),
    "ACTION_JSON",
  );
  return value;
}
export function one<T>(matches: T[], code: string): T {
  check(matches.length === 1, code);
  return matches[0];
}
export function rows(s: Source, type: string, id: string) {
  return s.mutations.filter(
    (m) => m.row.record_type === type && m.row.id === id,
  );
}
export function taskEvent(
  e: Log,
  op: Row,
  actor: string,
  cause: string | null = null,
) {
  const r = e.row;
  check(
    e.epoch === op.owner_epoch &&
      r.actor === actor &&
      r.stream === "TASK" &&
      equal(r.scope, op.scope) &&
      r.correlation_id === op.scope.execution_id &&
      r.causation_id === cause &&
      equal(r.related_object_ids, actor === "EXECUTOR" && cause ? [cause] : []),
    "ACTION_EVENT_SCOPE",
  );
}
export const uuid = (v: unknown) =>
  typeof v === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    v,
  );
function mode(r: Row) {
  return [
    r.task_mode,
    r.task_mode_source,
    r.task_mode_revision,
    r.task_mode_updated_by,
    r.task_mode_updated_at,
  ];
}

// Task scope has no session_id. Prove continuity through both proposal
// references, the dispatch for this attempt, and the active execution.
export function executionAuthority(
  s: Source,
  op: Row,
  cwd: string,
  from: number,
  through: number,
) {
  const { task_id: task, execution_id: eid } = op.scope;
  const dispatch = one(
    s.mutations.filter(
      (m) =>
        m.row.record_type === "Dispatch" && m.row.attempt_id === op.attempt_id,
    ),
    "ACTION_ATTEMPT",
  );
  const d = dispatch.row;
  const plans = rows(s, "TaskPlan", task);
  const plan = plans.filter((m) => m.tx < dispatch.tx).at(-1)?.row;
  check(
    plan &&
      plan.revision === d.plan_revision &&
      d.task_id === task &&
      d.execution_id === eid &&
      dispatch.epoch === op.owner_epoch &&
      d.owner_epoch === dispatch.epoch &&
      dispatch.tx < from &&
      d.workspace === cwd &&
      d.executor.kind === "AGENT" &&
      d.revision === 1 &&
      equal(d.operation_ids, []) &&
      d.task_mode === "default" &&
      ["DEFAULT_NORMALIZED", "MAIN_DERIVED", "MASTER_EXPLICIT"].includes(
        d.task_mode_source,
      ) &&
      Number.isSafeInteger(d.task_mode_revision) &&
      d.task_mode_revision > 0 &&
      Number.isFinite(Date.parse(d.task_mode_updated_at)) &&
      ["MAIN", "CORE", "MASTER_UI"].includes(d.task_mode_updated_by),
    "ACTION_DISPATCH",
  );
  const proposal = json(s, plan.proposal_ref);
  check(
    proposal.record_type === "TaskProposal" &&
      proposal.session_id === s.session &&
      proposal.request_id === plan.proposal_request_id &&
      equal(mode(proposal), mode(plans[0].row)) &&
      proposal.scope_id === null &&
      equal(proposal.executor, plan.executor),
    "ACTION_SESSION",
  );
  for (const p of plans.filter((m) => m.tx <= through)) {
    check(
      p.row.workspace === task &&
        p.row.scope_id === null &&
        equal(p.row.proposal_ref, plan.proposal_ref),
      "ACTION_WORKSPACE",
    );
    if (p.row.revision >= plan.revision)
      check(
        equal(mode(p.row), mode(d)) &&
          p.row.state === "ACTIVE" &&
          p.row.active_execution_ids.includes(eid),
        "ACTION_MODE",
      );
  }
  const revisions = rows(s, "Execution", eid).filter((m) => m.tx <= through);
  const bound = one(
    revisions.filter((m) => m.tx === dispatch.tx),
    "ACTION_EXECUTION",
  ).row;
  const effective = json(s, bound.proposal_ref);
  check(
    bound.state === "DISPATCHING" &&
      effective.record_type === "TaskProposal" &&
      effective.session_id === s.session &&
      effective.scope_id === null &&
      equal(effective.executor, d.executor) &&
      (equal(bound.proposal_ref, plan.proposal_ref) ||
        effective.reuse_task_id === task),
    "ACTION_EXECUTION",
  );
  const start = revisions.filter((m) => m.tx <= from).at(-1)!;
  check(
    start.tx > dispatch.tx && start.row.state === "RUNNING",
    "ACTION_EXECUTION",
  );
  for (const { tx, epoch, row: r } of revisions) {
    check(
      r.task_id === task &&
        r.scope_id === null &&
        equal(r.workspace_binding, {
          kind: "NONE",
          root_path: cwd,
          notes_path: null,
        }) &&
        equal(r.proposal_ref, bound.proposal_ref),
      "ACTION_WORKSPACE",
    );
    if (tx >= dispatch.tx)
      check(
        epoch === op.owner_epoch &&
          r.owner_epoch === epoch &&
          r.attempt_id === op.attempt_id &&
          equal(mode(r), mode(d)) &&
          r.cancel_requested === false &&
          (tx === dispatch.tx || r.state === "RUNNING"),
        "ACTION_EXECUTION",
      );
  }
  return dispatch.tx;
}

export function authority(
  s: Source,
  op: Row,
  cwd: string,
  from: number,
  through: number,
) {
  const tx = executionAuthority(s, op, cwd, from, through);
  // A built-in grant cannot account for a one-shot approval, an enabled
  // competing rule or a manually resolved or retried operation.
  check(
    !s.mutations.some(
      ({ row: r, tx }) =>
        (r.record_type === "AuthorizationRequest" &&
          (r.operation_id === op.id ||
            r.action?.intent_id === op.action.intent_id)) ||
        (r.record_type === "AuthorizationRule" &&
          tx <= through &&
          r.state === "ENABLED" &&
          r.actions.includes(op.action.action)) ||
        (r.record_type === "Operation" &&
          r.id !== op.id &&
          (r.retry_of === op.id || r.action.intent_id === op.action.intent_id)),
    ),
    "ACTION_AUTHORITY",
  );
  return tx;
}

// The pinned Core saves the transcript, the resolved schema and the provider
// payload separately. Rebuild Pi's getCurrentTools over the sealed bytes,
// without loading any SUT code in the offline reader.
export function transcriptTools(messages: Row[]) {
  const tools = new Map<string, Row>();
  for (const message of messages) {
    const { role } = message;
    if (role !== "system") continue;
    const { toolsRemoved = [], toolsAdded = [] } = message;
    check(
      Array.isArray(toolsRemoved) && Array.isArray(toolsAdded),
      "ACTION_DELTA",
    );
    // set replaces in place. Only deletion followed by addition moves a key.
    for (const tool of toolsRemoved) {
      check(
        typeof tool.name === "string" && tool.name.length > 0,
        "ACTION_DELTA",
      );
      tools.delete(tool.name);
    }
    for (const tool of toolsAdded) {
      check(
        typeof tool.name === "string" &&
          tool.name.length > 0 &&
          typeof tool.description === "string" &&
          tool.parameters &&
          typeof tool.parameters === "object" &&
          !Array.isArray(tool.parameters) &&
          equal(Object.keys(tool), ["name", "description", "parameters"]),
        "ACTION_DELTA",
      );
      tools.set(tool.name, tool);
    }
  }

  return tools;
}

export function taskTools(
  s: Source,
  c: Row,
  request: Row,
  w: FormalWire,
  target?: string,
) {
  check(
    equal(Object.keys(request), ["messages"]) &&
      Array.isArray(request.messages) &&
      Array.isArray(c.messages) &&
      request.messages.length === c.messages.length,
    "ACTION_CONTEXT",
  );
  for (const [i, message] of request.messages.entries()) {
    const entry = c.messages[i];
    const { role } = message;
    const savedRole =
      role === "toolResult"
        ? "tool"
        : role === "assistant" || role === "system"
          ? role
          : "user";
    check(
      typeof role === "string" &&
        role.length > 0 &&
        entry.role === savedRole &&
        entry.tool_call_id ===
          (role === "toolResult" ? message.toolCallId : null) &&
        (role !== "toolResult" ||
          (typeof message.toolCallId === "string" &&
            message.toolCallId.length > 0)) &&
        s
          .bytes(entry.content, "application/json")
          .equals(Buffer.from(JSON.stringify(message))),
      "ACTION_CONTEXT",
    );
  }
  const tools = transcriptTools(request.messages);

  // A byte comparison to the compact replay array also rejects duplicate
  // keys, noncanonical encoding and changed key order in the schema CAS.
  const raw = s.bytes(c.tools_schema, "application/json");
  const schema = JSON.parse(raw.toString());
  const resolved = [...tools.values()];
  check(
    Array.isArray(schema) &&
      raw.equals(Buffer.from(JSON.stringify(schema))) &&
      raw.equals(Buffer.from(JSON.stringify(resolved))),
    "ACTION_SCHEMA",
  );
  // Pinned OpenAI completions with strict=false uses unmodified parameters.
  const provider = resolved.map(({ name, description, parameters }) => ({
    type: "function",
    function: { name, description, parameters, strict: false },
  }));
  const projection = resolved.map(({ name, parameters }) => ({
    name,
    parameters,
  }));
  check(
    JSON.stringify(w.body.tools) === JSON.stringify(provider) &&
      JSON.stringify(w.tools) === JSON.stringify(projection) &&
      (target === undefined || tools.has(target)) &&
      w.assistantToolCalls.every((call) => tools.has(call.name)),
    "ACTION_TOOLS",
  );
}

export type Call = {
  wire: FormalWire;
  tool: FormalWire["assistantToolCalls"][number];
};
// Tie Task transport to the native model request, saved response and the
// actual assistant message. Do not use the UI's abbreviated message text.
export function verifyCall(
  s: Source,
  op: Row,
  call: Call,
  assistant: Log,
  dispatch: number,
) {
  const { wire: w, tool } = call,
    id = assistant.row.causation_id;
  const logs = (type: string) =>
    s.logs.filter((l) => l.row.event_type === type);
  const history = rows(s, "ModelCall", id);
  check(
    uuid(id) &&
      history.length === 3 &&
      history.every(
        (m, i) =>
          m.row.revision === i + 1 &&
          m.epoch === op.owner_epoch &&
          equal(m.row.scope, op.scope) &&
          m.row.error === null,
      ),
    "ACTION_MODEL",
  );
  const [initial, flight, saved] = history;
  const m = initial.row;
  const context = one(rows(s, "Context", m.context_id), "ACTION_CONTEXT");
  const c = context.row;
  const preview = one(
    logs("model.task_preview").filter((l) => l.value.call_id === id),
    "ACTION_PREVIEW",
  );
  const payload = one(
    logs("model.payload").filter((l) => l.value.call_id === id),
    "ACTION_PAYLOAD",
  );
  const response = one(
    logs("model.response").filter((l) => l.row.causation_id === id),
    "ACTION_RESPONSE",
  );
  const captured = one(
    logs("model.context").filter((l) => l.value.id === c.id),
    "ACTION_CONTEXT",
  );
  taskEvent(captured, op, "HOST");
  taskEvent(preview, op, "HOST", id);
  taskEvent(payload, op, "HOST");
  taskEvent(response, op, "HOST", id);
  taskEvent(assistant, op, "EXECUTOR", id);
  check(
    dispatch < context.tx &&
      captured.tx === context.tx &&
      context.epoch === op.owner_epoch &&
      context.tx < initial.tx &&
      initial.tx < flight.tx &&
      flight.tx === preview.tx &&
      preview.value.attempt_id === op.attempt_id &&
      flight.tx < payload.tx &&
      payload.tx < saved.tx &&
      saved.tx === response.tx &&
      saved.tx < assistant.tx,
    "ACTION_MODEL_ORDER",
  );
  check(
    c.capture_kind === "MODEL_REQUEST" &&
      c.purpose === "TASK" &&
      c.call_id === id &&
      c.execution_id === op.scope.execution_id &&
      c.loop_id === c.execution_id &&
      c.session_id === null &&
      equal(captured.value, c) &&
      m.state === "PREPARED" &&
      m.response === null &&
      m.started_at === null &&
      m.completed_at === null &&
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
      Number.isFinite(Date.parse(saved.row.completed_at)),
    "ACTION_MODEL",
  );
  const request = json(s, m.request);
  taskTools(s, c, request, w, tool.name);
  const ref = payload.value.payload_ref;
  check(
    w.requestKey === sha(id) &&
      s.wires.filter(
        (wire) => wire.requestKey === w.requestKey || wire.seq === w.seq,
      ).length === 1 &&
      w.channel === "target" &&
      w.role === "task" &&
      w.http === 200 &&
      w.complete &&
      !w.error &&
      payload.value.context_id === c.id &&
      payload.value.role === "task" &&
      ref.sha256 === w.jsonSha256 &&
      ref.bytes === w.jsonBytes &&
      s
        .bytes(ref, "application/json")
        .equals(Buffer.from(JSON.stringify(w.body))),
    "ACTION_WIRE",
  );
  const { secretary_raw_usage: usage, ...message } = json(
    s,
    saved.row.response,
  );
  check(
    usage !== undefined &&
      message.role === "assistant" &&
      message.stopReason === "toolUse" &&
      w.finish === "tool_calls" &&
      response.row.payload.sha256 === assistant.row.payload.sha256 &&
      equal(message, assistant.value) &&
      logs("agent.message").filter((l) => l.row.causation_id === id).length ===
        1,
    "ACTION_ASSISTANT",
  );
  const parts: Row[] = message.content.filter(
    (p: Row) => p.type === "toolCall",
  );
  check(
    parts.length === w.assistantToolCalls.length &&
      parts.every((p, i) => {
        const t = w.assistantToolCalls[i];
        return (
          t.seq === w.seq &&
          t.id === p.id &&
          t.name === p.name &&
          JSON.stringify(p.arguments) === JSON.stringify(t.parsedArguments) &&
          JSON.stringify(p.arguments) ===
            JSON.stringify(JSON.parse(t.argumentsText))
        );
      }),
    "ACTION_ARGUMENTS",
  );
}
