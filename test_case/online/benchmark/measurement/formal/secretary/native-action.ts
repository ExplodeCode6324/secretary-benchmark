import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import {
  authority,
  json,
  one,
  rows,
  taskEvent,
  uuid,
  verifyCall,
  type ActionSource,
  type Call,
  type Entry,
  type Log,
  type Row,
  type Source,
} from "./native-action-task.ts";
import { shellLaunch, shellParameters } from "./native-action-shell.ts";
export type { ActionSource } from "./native-action-task.ts";

type Action = {
  kind: "shell" | "write";
  issues: string[];
  target?: string;
  content?: Buffer;
};
type Result = Map<string, Action>;
const native = (name: string) => name === "write" || name === "bash";
const kind = (action: string) =>
  action === "file.write"
    ? "write"
    : action === "shell.run"
      ? "shell"
      : undefined;
export function stable(value: string) {
  const h = sha(value);
  return (
    h.slice(0, 8) +
    "-" +
    h.slice(8, 12) +
    "-4" +
    h.slice(13, 16) +
    "-8" +
    h.slice(17, 20) +
    "-" +
    h.slice(20, 32)
  );
}
function intent(s: Source, eid: string, tool: Call["tool"], tx: number) {
  const byCall =
    tool.name === "bash" ||
    s.mutations.some(
      (m) =>
        m.row.record_type === "Guidance" &&
        m.row.execution_id === eid &&
        m.tx < tx,
    );
  return stable(
    eid +
      ":" +
      tool.name +
      ":" +
      (byCall ? tool.id : JSON.stringify(tool.parsedArguments)),
  );
}

// The only built-in prepare path stores AUTHORIZED revision 1 and logs the
// unprivileged PREPARED object in the same transaction. Guarded shell commits
// have exactly one or two process revisions before their single result.
function operation(s: Source, chain: Entry[], write: boolean) {
  const first = chain[0],
    final = chain.at(-1)!;
  const op = final.row,
    { id, scope, action } = op;
  check(
    uuid(id) &&
      uuid(scope.task_id) &&
      uuid(scope.execution_id) &&
      uuid(op.attempt_id) &&
      uuid(op.generating_call_id) &&
      equal(scope, {
        session_id: null,
        task_id: scope.task_id,
        execution_id: scope.execution_id,
      }) &&
      equal(action, {
        action: write ? "file.write" : "shell.run",
        resource: action.resource,
        parameters_ref: action.parameters_ref,
        parameters_hash: action.parameters_ref.sha256,
        expected_resource_revision: write ? "ABSENT" : null,
        intent_id: action.intent_id,
      }),
    "ACTION_SCOPE",
  );
  check(
    write ? chain.length === 3 : chain.length === 4 || chain.length === 5,
    "ACTION_REVISIONS",
  );
  const initial = {
    schema_version: 1,
    record_type: "Operation",
    id,
    scope,
    action,
    authorization_id: null,
    rule_id: op.rule_id,
    rule_revision: 1,
    owner_epoch: op.owner_epoch,
    attempt_id: op.attempt_id,
    retry_of: null,
    generating_call_id: op.generating_call_id,
    receipt: null,
    effect: "NOT_STARTED",
    error: null,
  };
  const effects = s.logs.filter(
    (l) =>
      l.row.event_type.startsWith("operation.") &&
      (l.value.id === id || l.value.operation_id === id),
  );
  check(effects.length === 3, "ACTION_EVENT_COUNT");
  for (const [i, m] of chain.entries()) {
    const r = m.row;
    const expected = {
      ...initial,
      revision: i + 1,
      updated_at: r.updated_at,
      state: i === 0 ? "AUTHORIZED" : "DISPATCHED",
      ...(!write && i >= 2 ? { process: r.process } : {}),
      ...(m === final
        ? {
            state: write ? "SUCCEEDED" : "FAILED",
            effect: write ? "APPLIED" : "NOT_APPLIED",
            receipt: op.receipt,
          }
        : {}),
    };
    check(
      m.epoch === op.owner_epoch &&
        (!i || chain[i - 1].tx < m.tx) &&
        Number.isFinite(Date.parse(r.updated_at)) &&
        equal(r, expected),
      "ACTION_REVISION",
    );
    const records = s.mutations.filter((x) => x.tx === m.tx);
    const events = s.events.filter((l) => l.tx === m.tx);
    const e =
      i === 0
        ? effects[0]
        : i === 1
          ? effects[1]
          : m === final
            ? effects[2]
            : undefined;
    check(
      records.length === 1 && events.length === (e ? 1 : 0),
      "ACTION_TRANSACTION",
    );
    if (!e) continue;
    taskEvent(e, op, "HOST");
    check(
      e.tx === m.tx &&
        e.row.event_type ===
          (i === 0
            ? "operation.prepared"
            : i === 1
              ? "operation.dispatched"
              : "operation.result") &&
        equal(
          e.value,
          i === 0
            ? { ...r, state: "PREPARED", rule_id: null, rule_revision: null }
            : r,
        ),
      "ACTION_EVENT",
    );
  }
  check(
    !s.logs.some(
      (e) =>
        e.row.event_type.startsWith("authorization.") &&
        (e.value.operation_id === id || e.value.result?.operation_id === id),
    ),
    "ACTION_AUTHORIZATION",
  );
  return { op, first, final };
}

function writeReceipt(
  s: Source,
  op: Row,
  params: Row,
  cwd: string,
  receipt: Row,
) {
  const { path: relative, content } = params;
  check(
    op.rule_id === "builtin:workspace-write" &&
      typeof relative === "string" &&
      typeof content === "string" &&
      equal(params, { path: relative, content }) &&
      !/^[ @~\/]|[\\\0]/.test(relative) &&
      relative.split("/").every((p) => p && p !== "." && p !== "..") &&
      Buffer.from(relative).toString() === relative &&
      Buffer.from(content).toString() === content &&
      op.action.resource === path.join(cwd, relative),
    "ACTION_PATH",
  );
  const target = path.join("workspaces", op.scope.task_id, "work", relative);
  check(
    !s.mutations.some(
      (m) =>
        m.row.record_type === "Operation" &&
        m.row.id !== op.id &&
        m.row.action.action === "file.write" &&
        m.row.action.resource === op.action.resource,
    ),
    "ACTION_TARGET_REUSE",
  );
  const data = Buffer.from(content);
  check(
    equal(receipt, {
      result: {
        content: [
          { type: "text", text: "Successfully wrote to " + op.action.resource },
        ],
      },
      evidence: receipt.evidence,
    }) && s.bytes(receipt.evidence, "text/plain").equals(data),
    "ACTION_WRITE_RECEIPT",
  );
  return { target, content: data };
}

function returned(message: Row): Row | undefined {
  try {
    return JSON.parse(message.content[0].text);
  } catch {
    return;
  }
}
function referenced(m: Row) {
  const result = returned(m);
  return (
    result?.operation_id ??
    (result?.record_type === "Operation" ? result.id : undefined)
  );
}
type Invocation = { assistant: Log; result: Log; call: Call; previous: number };
function invocation(s: Source, calls: Call[], toolID: string): Invocation {
  const call = one(
    calls.filter((c) => c.tool.id === toolID),
    "ACTION_TOOL_ID",
  );
  check(
    toolID && native(call.tool.name) && call.wire.role === "task",
    "ACTION_TOOL",
  );
  const messages = s.logs.filter((e) => e.row.event_type === "agent.message");
  const assistant = one(
    messages.filter(
      (e) =>
        e.value.role === "assistant" &&
        Array.isArray(e.value.content) &&
        e.value.content.some(
          (p: Row) => p.type === "toolCall" && p.id === toolID,
        ),
    ),
    "ACTION_TOOL_CALL",
  );
  const result = one(
    messages.filter(
      (e) => e.value.role === "toolResult" && e.value.toolCallId === toolID,
    ),
    "ACTION_TOOL_RESULT",
  );
  const other = messages.filter(
    (e) =>
      e.row.scope.execution_id === assistant.row.scope.execution_id &&
      e.tx > assistant.tx &&
      e.tx < result.tx,
  );
  const index = call.wire.assistantToolCalls.indexOf(call.tool);
  check(
    assistant.tx < result.tx &&
      other.length === index &&
      other.every(
        (e, i) =>
          e.value.role === "toolResult" &&
          e.value.toolCallId === call.wire.assistantToolCalls[i].id,
      ),
    "ACTION_TOOL_ORDER",
  );
  return {
    call,
    assistant,
    result,
    previous: other.at(-1)?.tx ?? assistant.tx,
  };
}
function prove(
  s: Source,
  id: string,
  action: Action,
  invocations: Invocation[],
) {
  const write = action.kind === "write";
  const chain = rows(s, "Operation", id);
  const { op, first, final } = operation(s, chain, write);
  const cwd = path.join(s.core, "workspaces", op.scope.task_id, "work");
  const params = json(s, op.action.parameters_ref);
  const receipt = json(s, op.receipt);
  check(
    invocations.length > 0 && (write || invocations.length === 1),
    "ACTION_TOOL_COUNT",
  );
  const tools = invocations.toSorted((a, b) => a.result.tx - b.result.tx);
  const dispatch = authority(
    s,
    op,
    cwd,
    tools[0].assistant.tx,
    tools.at(-1)!.result.tx,
  );
  check(
    tools[0].assistant.row.causation_id === op.generating_call_id &&
      tools[0].previous < first.tx &&
      final.tx < tools[0].result.tx,
    "ACTION_TOOL_LIFETIME",
  );
  for (const [i, { call, assistant, result, previous }] of tools.entries()) {
    const { tool } = call;
    verifyCall(s, op, call, assistant, dispatch);
    taskEvent(result, op, "EXECUTOR");
    const args = tool.parsedArguments as Row;
    check(
      tool.name === (write ? "write" : "bash") &&
        referenced(result.value) === op.id,
      "ACTION_TOOL_BINDING",
    );
    const payload =
      write && !i
        ? op
        : {
            operation_id: id,
            state: op.state,
            ...(write ? {} : { error: receipt.error }),
          };
    const content = [{ type: "text", text: JSON.stringify(payload) }];
    const { timestamp } = result.value;
    check(
      Number.isSafeInteger(timestamp) &&
        equal(result.value, {
          role: "toolResult",
          toolCallId: tool.id,
          toolName: tool.name,
          content,
          isError: !write,
          timestamp,
          ...(write ? {} : { details: {} }),
        }),
      "ACTION_TOOL_VALUE",
    );
    for (const e of [assistant, result]) {
      const checkpoint = one(
        s.mutations.filter(
          (m) =>
            m.tx === e.tx &&
            m.row.record_type === "Execution" &&
            m.row.id === op.scope.execution_id,
        ),
        "ACTION_AGENT_COMMIT",
      );
      check(uuid(checkpoint.row.checkpoint_id), "ACTION_CHECKPOINT");
    }
    const key = [
      op.scope.execution_id,
      tool.id,
      tool.name,
      sha(JSON.stringify(args)),
    ].join(":");
    const cached = s.logs.filter(
      (e) => e.row.event_type === "executor.tool.result" && e.value.key === key,
    );
    // A fresh intent is fixed by operation.prepared. A successful readback
    // has no new preparation revision. Its latest possible intent boundary
    // is executor.tool.result, before Pi emits the later agent.message.
    let intentTx = first.tx;
    if (write) {
      check(
        JSON.stringify(params) === JSON.stringify(args),
        "ACTION_WRITE_ARGS",
      );
      const saved = one(cached, "ACTION_CACHE");
      taskEvent(saved, op, "EXECUTOR");
      check(
        saved.tx > previous &&
          saved.tx > final.tx &&
          saved.tx < result.tx &&
          !s.mutations.some((m) => m.tx === saved.tx) &&
          s.events.filter((e) => e.tx === saved.tx).length === 1 &&
          equal(saved.value, { key, result: { content, terminate: false } }),
        "ACTION_CACHE",
      );
      if (i) intentTx = saved.tx;
    } else {
      check(!cached.length && op.action.resource === cwd, "ACTION_SHELL");
      shellParameters(s, first.tx, params, args, cwd, op.rule_id);
      shellLaunch(
        s,
        op,
        chain.slice(2, -1).map((m) => m.row.process),
        receipt,
        args.command,
      );
    }
    check(
      intent(s, op.scope.execution_id, tool, intentTx) === op.action.intent_id,
      "ACTION_INTENT",
    );
  }
  if (write) Object.assign(action, writeReceipt(s, op, params, cwd, receipt));
}

// Audit only. The caller separately checks the initial/stopped workspace,
// projected inventory and isolation policy. Every action gets its own result.
export function nativeActions(source: ActionSource): Result {
  const logs = source.events
    .filter(
      (e) =>
        e.row.event_type.startsWith("operation.") ||
        e.row.event_type.startsWith("authorization.") ||
        [
          "model.payload",
          "model.response",
          "model.context",
          "model.task_preview",
          "agent.message",
          "executor.tool.result",
        ].includes(e.row.event_type),
    )
    .map((e) => ({ ...e, value: json(source, e.row.payload) }));
  const s: Source = { ...source, logs };
  const answers: Result = new Map();
  const ops = s.mutations.filter((m) => m.row.record_type === "Operation");
  const pending = new Set<string>();
  for (const { row: r } of [
    ...ops,
    ...logs
      .filter((l) =>
        ["operation.dispatched", "operation.result"].includes(l.row.event_type),
      )
      .map((l) => ({ row: l.value })),
  ]) {
    const k = kind(r.action?.action);
    if (!k) continue;
    if (
      ["WAIT_AUTH", "CANCELLED"].includes(r.state) &&
      r.effect === "NOT_STARTED" &&
      r.receipt === null
    )
      pending.add(r.id);
    else if (!answers.has(r.id)) answers.set(r.id, { kind: k, issues: [] });
  }
  for (const e of logs) {
    if (e.row.event_type !== "operation.prepared") continue;
    const k = kind(e.value.action?.action);
    if (k && !pending.has(e.value.id) && !answers.has(e.value.id))
      answers.set(e.value.id, { kind: k, issues: ["ACTION_ORPHAN_PREPARE"] });
  }
  const calls = s.wires.flatMap((wire) =>
    wire.assistantToolCalls.map((tool) => ({ wire, tool })),
  );
  const ids = new Map<string, Action["kind"]>();
  const claim = (id: string, name: string) => {
    if (native(name)) ids.set(id, name === "write" ? "write" : "shell");
  };
  for (const { wire, tool } of calls)
    if (wire.role === "task") claim(tool.id, tool.name);
  const groups = new Map<string, Invocation[]>();
  let orphan = 0;
  const issue = (id: string, k: Action["kind"], message: string) => {
    const target = answers.get(id);
    if (target) target.issues.push(message);
    else answers.set("orphan-" + ++orphan, { kind: k, issues: [message] });
  };
  for (const e of logs) {
    const v = e.value;
    if (e.row.event_type === "agent.message") {
      if (v.role === "toolResult") claim(v.toolCallId, v.toolName);
      if (v.role === "assistant" && Array.isArray(v.content))
        for (const part of v.content)
          if (part.type === "toolCall") claim(part.id, part.name);
    }
    if (e.row.event_type === "executor.tool.result") {
      const id = referenced(v.result);
      if (id && pending.has(id) && !answers.has(id)) continue;
      const k =
        answers.get(id)?.kind ??
        (/:write:[a-f0-9]{64}$/.test(v.key)
          ? "write"
          : /:bash:[a-f0-9]{64}$/.test(v.key)
            ? "shell"
            : null);
      if (
        k &&
        (k === "shell" ||
          !answers.has(id) ||
          !calls.some(
            ({ tool }) =>
              tool.name === "write" &&
              tool.parsedArguments !== undefined &&
              v.key ===
                [
                  e.row.scope.execution_id,
                  tool.id,
                  "write",
                  sha(JSON.stringify(tool.parsedArguments)),
                ].join(":"),
          ))
      )
        issue(id, k, "ACTION_ORPHAN_CACHE");
    }
  }
  for (const [toolID, k] of ids) {
    let id;
    try {
      const use = invocation(s, calls, toolID);
      id = referenced(use.result.value);
      if (
        pending.has(id) &&
        !answers.has(id) &&
        returned(use.result.value)?.state === "WAIT_AUTH"
      )
        continue;
      check(answers.has(id), "ACTION_ORPHAN_RESULT");
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id)!.push(use);
    } catch (error) {
      // A duplicate or conflicting readback invalidates the original write
      // too. Locate implicated IDs by both returned value and native intent.
      const implicated = new Set<string>();
      for (const e of logs) {
        if (
          e.row.event_type !== "agent.message" ||
          e.value.role !== "toolResult" ||
          e.value.toolCallId !== toolID
        )
          continue;
        const ref = referenced(e.value);
        if (answers.has(ref)) implicated.add(ref);
      }
      for (const { tool } of calls.filter((c) => c.tool.id === toolID)) {
        for (const { row: r, tx } of ops)
          if (
            answers.has(r.id) &&
            r.action.intent_id === intent(s, r.scope.execution_id, tool, tx)
          )
            implicated.add(r.id);
      }
      if (!implicated.size) issue(id, k, reason(error));
      else for (const opID of implicated) issue(opID, k, reason(error));
    }
  }
  for (const [id, answer] of answers) {
    if (answer.issues.length) continue;
    try {
      prove(s, id, answer, groups.get(id) ?? []);
    } catch (error) {
      answer.issues.push(reason(error));
    }
  }
  return answers;
}
function reason(error: unknown) {
  return error instanceof Error && /^ACTION_[A-Z_]+$/.test(error.message)
    ? error.message
    : "ACTION_INVALID";
}
