/** A Task submission is not an Operation. Its authority is the actual
 * Dispatch and Execution, and its result and outbox are one transaction. */
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import { flattenContent } from "../../v3/runtime/script.ts";
import { stable } from "./native-action.ts";
import {
  one,
  rows,
  verifyCall,
  executionAuthority,
  json,
  taskEvent,
  uuid,
  type Row,
} from "./native-action-task.ts";
import {
  changes,
  logs,
  mainScope,
  receipt,
  type Span,
} from "./native-feedback-input.ts";
import type { Calls } from "./native-feedback-calls.ts";

function tool(calls: Calls, name: string) {
  return one(
    calls.flatMap((c) =>
      c.wire.assistantToolCalls
        .filter((t) => t.name === name)
        .map((tool) => ({ ...c, tool })),
    ),
    "FEEDBACK_TOOL",
  );
}
function proposal(s: Span, calls: Calls, handled: number) {
  const { wire, tool: t, assistant, index } = tool(calls, "task_propose");
  const args = t.parsedArguments as Row;
  check(
    wire.role === "main" &&
      assistant &&
      t.id &&
      typeof args.goal === "string" &&
      args.goal.trim() &&
      Object.keys(args).every(
        (k) =>
          args[k] == null ||
          [
            "goal",
            "title_candidate",
            "task_mode",
            "constraints",
            "materials",
            "acceptance_criteria",
            "deadline",
          ].includes(k),
      ),
    "FEEDBACK_PROPOSAL",
  );
  const loop = one(
    changes(s, "Context").filter((m) => m.tx === assistant.tx),
    "FEEDBACK_PROPOSAL",
  ).row.loop_id;
  const key = [loop, index, t.id, t.name, sha(JSON.stringify(args))].join(":");
  const request = stable(key);
  const options = Object.fromEntries(
    Object.entries(args)
      .filter(([k, v]) => k !== "goal" && v != null)
      .map(([k, v]) => [k === "acceptance_criteria" ? "acceptance" : k, v])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  const hash = sha(
    JSON.stringify({
      version: 2,
      goal: args.goal,
      options,
      sessionID: s.session,
    }),
  );
  const initial = one(
    changes(s, "TaskPlan").filter((m) => m.row.revision === 1),
    "FEEDBACK_PROPOSAL",
  );
  const plan = initial.row;
  const p = json(s, plan.proposal_ref);
  const accepted = one(logs(s, "task.request.accepted"), "FEEDBACK_PROPOSAL");
  const proposed = one(logs(s, "task.proposed"), "FEEDBACK_PROPOSAL");
  receipt(s, initial.tx, request, hash, plan.id);
  check(
    assistant.tx < initial.tx &&
      accepted.tx === initial.tx &&
      proposed.tx === initial.tx &&
      equal(accepted.value, {
        request_id: request,
        task_id: plan.id,
        occurrence_key: request,
        proposal_ref: plan.proposal_ref,
      }) &&
      equal(proposed.row.scope, {
        ...mainScope(s.session),
        task_id: plan.id,
      }) &&
      proposed.row.actor === "MAIN" &&
      equal(proposed.row.payload, plan.proposal_ref) &&
      equal(proposed.value, p) &&
      uuid(plan.id) &&
      plan.state === "INITIALIZING" &&
      plan.proposal_request_id === request &&
      p.request_id === request &&
      p.request_hash === hash &&
      p.session_id === s.session &&
      p.goal === args.goal &&
      p.title_candidate === (args.title_candidate ?? undefined) &&
      p.reuse_task_id === null &&
      p.trigger.kind === "IMMEDIATE" &&
      p.task_mode === (args.task_mode ?? "default") &&
      p.task_mode_source ===
        (args.task_mode == null ? "DEFAULT_NORMALIZED" : "MAIN_DERIVED") &&
      (p.deadline ?? null) === (args.deadline ?? null) &&
      !p.acceptance_checks &&
      !p.parent_execution_id &&
      equal(p.constraints, args.constraints ?? []) &&
      equal(
        p.acceptance_criteria,
        args.acceptance_criteria ?? [
          "Return a saved, queryable result and evidence",
        ],
      ) &&
      equal(
        p.context_refs.map((r: Row) => s.bytes(r, "text/plain").toString()),
        args.materials ?? [],
      ),
    "FEEDBACK_PROPOSAL",
  );
  const result = one(
    logs(s, "main.tool.result").filter((l) =>
      /:task_propose:[a-f0-9]{64}$/.test(l.value.key),
    ),
    "FEEDBACK_PROPOSAL_RESULT",
  );
  const message = one(
    logs(s, "main.message").filter((l) => l.value.toolCallId === t.id),
    "FEEDBACK_PROPOSAL_RESULT",
  );
  const { content } = result.value.result;
  const { acceptance, ...returned } = JSON.parse(content[0].text);
  check(
    result.value.key === key &&
      result.row.actor === "MAIN" &&
      equal(result.row.scope, mainScope(s.session)) &&
      initial.tx < result.tx &&
      result.tx < message.tx &&
      message.tx < handled &&
      message.value.role === "toolResult" &&
      message.value.toolName === t.name &&
      message.value.isError === false &&
      equal(message.value.content, content) &&
      content.length === 1 &&
      content[0].type === "text" &&
      rows(s, "TaskPlan", plan.id).some(
        (m) => m.tx < result.tx && equal(m.row, returned),
      ) &&
      Object.entries(accepted.value).every(([k, v]) =>
        equal(v, acceptance[k]),
      ) &&
      acceptance.state === "ACCEPTED" &&
      acceptance.execution_id === null &&
      acceptance.reason === null,
    "FEEDBACK_PROPOSAL_RESULT",
  );
  return { plan, p, tx: initial.tx };
}

export function successfulTask(s: Span, calls: Calls, handled: number) {
  const { plan, p, tx } = proposal(s, calls, handled);
  const { wire, tool: t, dto, request } = tool(calls, "submit_result");
  const task = plan.id;
  const dispatch = one(changes(s, "Dispatch"), "FEEDBACK_DISPATCH");
  const d = dispatch.row,
    eid = d.execution_id;
  const scope = { session_id: null, task_id: task, execution_id: eid };
  const attempt = {
    scope,
    owner_epoch: d.owner_epoch,
    attempt_id: d.attempt_id,
  };
  const execution = rows(s, "Execution", eid);
  const created = execution[0];
  const result = one(changes(s, "TaskResult"), "FEEDBACK_RESULT");
  const r = result.row;
  const finish = one(logs(s, "execution.finished"), "FEEDBACK_RESULT");
  const assistant = one(
    logs(s, "agent.message").filter((l) => l.row.causation_id === dto.id),
    "FEEDBACK_SUBMIT",
  );
  check(
    t.id &&
      wire.role === "task" &&
      uuid(eid) &&
      uuid(d.attempt_id) &&
      tx < created.tx &&
      created.tx < dispatch.tx &&
      created.row.state === "CREATED" &&
      created.row.occurrence_key === p.request_id &&
      equal(created.row.proposal_ref, plan.proposal_ref) &&
      equal(d.executor, p.executor) &&
      changes(s, "Execution").every((m) => m.row.id === eid) &&
      execution.every(
        (m) =>
          m.row.occurrence_key === p.request_id &&
          m.row.owner_epoch === d.owner_epoch,
      ) &&
      calls
        .filter((c) => c.wire.role === "task")
        .every(
          (c) =>
            c.dto.execution_id === eid &&
            c.dto.task_id === task &&
            c.context.tx > dispatch.tx &&
            c.saved.tx < result.tx,
        ) &&
      assistant.tx < result.tx &&
      logs(s, "agent.message").filter(
        (l) =>
          l.value.role === "assistant" &&
          l.value.content.some(
            (x: Row) => x.type === "toolCall" && x.name === "submit_result",
          ),
      ).length === 1,
    "FEEDBACK_DISPATCH",
  );
  // submit_result terminates an authorized Execution. It is not a native
  // Operation and carries no ACTION_AUTHORITY operation rule.
  const start = executionAuthority(
    s,
    attempt,
    path.join(s.core, "workspaces", task, "work"),
    assistant.tx,
    result.tx - 1,
  );
  verifyCall(s, attempt, { wire, tool: t }, assistant, start);
  const packet = (messages: Row[]) =>
    one(
      messages
        .filter((m) => m.role === "user")
        .map((m) => flattenContent(m.content))
        .filter((text) => text.includes('"secretary.agent-task.v1"')),
      "FEEDBACK_PACKET",
    );
  const raw = packet(wire.body.messages as Row[]);
  const data = JSON.parse(raw);
  const criteria = p.acceptance_criteria.map((text: string, i: number) => ({
    id: "C" + (i + 1),
    text,
  }));
  check(
    raw === packet(request.messages) &&
      data.protocol === "secretary.agent-task.v1" &&
      equal(data.identity, { task_id: task, execution_id: eid }) &&
      data.task_mode === p.task_mode &&
      data.isolation.world_access === false &&
      data.isolation.os_sandbox === true &&
      data.assignment.goal === p.goal &&
      equal(data.assignment.constraints, p.constraints) &&
      equal(data.assignment.acceptance_criteria, criteria),
    "FEEDBACK_PACKET",
  );
  const args = t.parsedArguments as Row;
  const content = [
    {
      type: "text",
      text: JSON.stringify({
        saved: true,
        outcome: "SUCCEEDED",
        verified_by: "NOT_VERIFIED",
      }),
    },
  ];
  const toolResult = one(
    logs(s, "executor.tool.result").filter((l) =>
      /:submit_result:[a-f0-9]{64}$/.test(l.value.key),
    ),
    "FEEDBACK_SUBMIT",
  );
  const message = one(
    logs(s, "agent.message").filter((l) => l.value.toolCallId === t.id),
    "FEEDBACK_SUBMIT",
  );
  taskEvent(toolResult, attempt, "EXECUTOR");
  taskEvent(message, attempt, "EXECUTOR");
  check(
    toolResult.tx > result.tx &&
      message.tx > toolResult.tx &&
      equal(toolResult.value, {
        key: [eid, t.id, t.name, sha(JSON.stringify(args))].join(":"),
        result: { content, terminate: true },
      }) &&
      message.value.role === "toolResult" &&
      message.value.toolName === t.name &&
      message.value.isError === false &&
      equal(message.value.content, content) &&
      args.outcome === "SUCCEEDED" &&
      typeof args.summary === "string" &&
      args.summary &&
      Array.isArray(args.criteria) &&
      Array.isArray(args.limitations) &&
      args.criteria.length === criteria.length &&
      criteria.every(({ id }: { id: string }) =>
        args.criteria.some((c: Row) => c.id === id && c.met !== false),
      ) &&
      equal(args.artifacts, []) &&
      equal(json(s, r.detail_ref), { structured_result: args, artifacts: [] }),
    "FEEDBACK_SUBMIT",
  );
  const completed = one(
    execution.filter((m) => m.tx === result.tx),
    "FEEDBACK_RESULT",
  );
  check(
    uuid(r.id) &&
      r.revision === 1 &&
      r.execution_id === eid &&
      r.task_id === task &&
      r.scope_id === null &&
      r.outcome === "SUCCEEDED" &&
      !r.needs_action &&
      r.verified_by === "NOT_VERIFIED" &&
      r.summary === args.summary &&
      equal(r.limitations, [
        ...args.limitations,
        "Model output is not independent verification",
      ]) &&
      equal(r.artifacts, []) &&
      equal(r.evidence, [r.detail_ref]) &&
      finish.tx === result.tx &&
      equal(finish.value, r) &&
      equal(finish.row.scope, scope) &&
      execution
        .filter((m) => m.tx < completed.tx)
        .every((m) => m.row.result_id === null) &&
      execution
        .filter((m) => m.tx >= completed.tx)
        .every(
          ({ row: e }) =>
            e.state === "SUCCEEDED" &&
            e.result_id === r.id &&
            e.task_id === task &&
            e.attempt_id === d.attempt_id &&
            e.cancel_requested === false &&
            equal(e.proposal_ref, plan.proposal_ref),
        ),
    "FEEDBACK_RESULT",
  );
  const f = one(
    changes(s, "Feedback").filter((m) => m.row.revision === 1),
    "FEEDBACK_QUEUE",
  );
  const q = f.row;
  check(
    f.tx === finish.tx &&
      q.id === stable("task-feedback:RESULT:" + r.id) &&
      q.kind === "RESULT" &&
      q.state === "QUEUED" &&
      q.execution_id === eid &&
      q.task_id === task &&
      q.result_id === r.id &&
      q.summary === r.summary &&
      q.input_id === null &&
      q.decision_request_id === null &&
      !q.authorization_id &&
      equal(q.detail_ref, r.detail_ref) &&
      Number.isFinite(Date.parse(q.created_at)),
    "FEEDBACK_QUEUE",
  );
  return f;
}
