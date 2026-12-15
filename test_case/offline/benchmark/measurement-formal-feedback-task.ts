/** Task proposal, execution and feedback outbox. No Operation is synthesized
 * for submit_result. The execution finishes before its tool returns. */
import { randomUUID as id } from "node:crypto";
import { sha } from "../../online/benchmark/io.ts";
import { go } from "../../online/benchmark/measurement/formal/contract.ts";
import { coreRoot } from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import { now, type Journal } from "./measurement-formal-feedback-journal.ts";
import {
  main,
  row,
  revise,
  session,
  stable,
  type Row,
  type Store,
} from "./measurement-formal-feedback-store.ts";
import { system, send, type Tool } from "./measurement-formal-feedback-transport.ts";

export function proposal(): Tool {
  return {
    id: id(),
    name: "task_propose",
    args: {
      goal: "Report the sample",
      constraints: ["No files"],
      acceptance_criteria: ["Describe the sample"],
    },
  };
}
function toolMessage(tool: Tool, content: Row[]) {
  return {
    role: "toolResult",
    toolCallId: tool.id,
    toolName: tool.name,
    content,
    isError: false,
    timestamp: Date.parse(now),
  };
}
export function proposeTask(j: Journal, s: Store, loop: string, index: number, tool: Tool, fault: string) {
  const { event, commit, put } = s;
  const key = [loop, index, tool.id, tool.name, sha(JSON.stringify(tool.args))].join(":");
  const request_id = stable(key),
    task_id = id(),
    execution_id = id(),
    attempt_id = id();
  const { goal, constraints, acceptance_criteria } = tool.args;
  const options = { acceptance: acceptance_criteria, constraints };
  const request_hash = sha(JSON.stringify({ version: 2, goal, options, sessionID: session }));
  const mode = {
    task_mode: "default",
    task_mode_revision: 1,
    task_mode_source: "DEFAULT_NORMALIZED",
    task_mode_updated_by: "CORE",
    task_mode_updated_at: now,
  };
  const executor = {
    kind: "AGENT",
    agent_profile: go.model,
    program_id: null,
    program_revision: null,
    parameters: {},
  };
  const trigger = {
    kind: "IMMEDIATE",
    at: null,
    interval_seconds: null,
    anchor_at: null,
    timezone: "Etc/UTC",
    event_source: null,
    predicate_id: null,
    missed_policy: "REPORT_ONLY",
    overlap_policy: "QUEUE",
  };
  const p = {
    schema_version: 1,
    record_type: "TaskProposal",
    request_id,
    request_hash,
    session_id: session,
    scope_id: null,
    submitted_at: now,
    goal,
    constraints,
    acceptance_criteria,
    preconditions: [],
    deadline: null,
    reuse_task_id: null,
    parent_execution_id: null,
    context_refs: [],
    source_context_refs: [],
    executor,
    trigger,
    ...mode,
  };
  const proposal_ref = put(p);
  const accepted = { request_id, task_id, occurrence_key: request_id, proposal_ref };
  const init = row("TaskPlan", {
    id: task_id,
    scope_id: null,
    state: "INITIALIZING",
    title: goal,
    proposal_request_id: request_id,
    proposal_ref,
    workspace: task_id,
    trigger,
    executor,
    active_execution_ids: [],
    ...mode,
  });
  commit(
    [init],
    [event("task.request.accepted", accepted), event("task.proposed", p, { ...main, task_id }, "MAIN")],
    {
      request_id,
      request_hash: fault === "proposal-receipt" ? sha("other") : request_hash,
      object_id: task_id,
    },
  );
  const plan = revise(init, { state: "ACTIVE" });
  commit([plan]);
  const root = coreRoot(j.domain) + "/workspaces/" + task_id + "/work";
  const acceptance = {
    ...accepted,
    title: goal,
    execution_id: null,
    execution_round: null,
    state: "ACCEPTED",
    reason: null,
  };
  const content = [{ type: "text", text: JSON.stringify({ ...plan, acceptance }) }];
  commit(
    [],
    [
      event(
        "main.tool.result",
        { key: fault === "proposal-index" ? key + ":0" : key, result: { content } },
        main,
        "MAIN",
      ),
    ],
  );

  function execute(action: string, seq: number, wide: boolean) {
    const scope = { session_id: null, task_id, execution_id };
    const active = revise(plan, { active_execution_ids: [execution_id] });
    const common = { owner_epoch: s.epoch(), task_id, plan_revision: active.revision, ...mode };
    const created = row("Execution", {
      id: execution_id,
      ...common,
      scope_id: null,
      state: "CREATED",
      proposal_ref,
      occurrence_key: request_id,
      workspace_binding: { kind: "NONE", root_path: root, notes_path: null },
      cancel_requested: false,
      result_id: null,
      attempt_id: null,
    });
    commit([active, created]);
    const dispatch = row("Dispatch", {
      ...common,
      execution_id,
      attempt_id,
      executor,
      workspace: root,
      operation_ids: [],
    });
    let e = revise(created, {
      state: "DISPATCHING",
      attempt_id: fault === "attempt" ? id() : attempt_id,
      started_at: now,
    });
    commit([dispatch, e]);
    e = revise(e, { state: "RUNNING" });
    commit([e]);
    const packet = {
      protocol: "secretary.agent-task.v1",
      identity: { task_id, execution_id },
      task_mode: mode.task_mode,
      isolation: { world_access: false, os_sandbox: true },
      assignment: {
        goal,
        constraints,
        acceptance_criteria: [{ id: "C1", text: acceptance_criteria[0] }],
        deadline: null,
      },
    };
    const summary = "Synthetic sample." + " example".repeat(wide ? 2380 : 2180);
    const args = {
      outcome: "SUCCEEDED",
      summary,
      criteria: [{ id: "C1", met: true, evidence: "Synthetic fixture only" }],
      artifacts: [],
      limitations: [],
    };
    const submit = { name: "submit_result", id: id(), args };
    const messages = [
      system(["submit_result"], true),
      { role: "user", content: JSON.stringify(packet), timestamp: 0 },
    ];
    const sent = send(
      j,
      s,
      action,
      seq,
      scope,
      messages,
      { loop_id: execution_id, attempt_id, input_ids: [] },
      submit,
    );
    const announce = (message: Row, cause: string | null = null) => {
      e = revise(e, { checkpoint_id: id() });
      commit([e], [event("agent.message", message, scope, "EXECUTOR", cause)]);
    };
    announce(sent.message, sent.call.id);
    const detail_ref = put({
      structured_result: fault === "submission" ? { ...args, summary: "different" } : args,
      artifacts: [],
    });
    const result = row("TaskResult", {
      scope_id: null,
      task_id,
      execution_id,
      summary,
      outcome: "SUCCEEDED",
      limitations: ["Model output is not independent verification"],
      detail_ref,
      evidence: [detail_ref],
      verified_by: "NOT_VERIFIED",
      needs_action: false,
      artifacts: [],
      observed_at: now,
    });
    const feedback = row("Feedback", {
      id: fault === "feedback-id" ? id() : stable("task-feedback:RESULT:" + result.id),
      scope_id: null,
      task_id,
      execution_id,
      state: "QUEUED",
      kind: fault === "kind" ? "UNKNOWN" : "RESULT",
      result_id: fault === "other-result" ? id() : result.id,
      summary,
      detail_ref,
      decision_request_id: null,
      input_id: null,
      created_at: now,
    });
    e = revise(e, {
      state: fault === "execution-failed" ? "FAILED" : "SUCCEEDED",
      result_id: fault === "execution-result" ? id() : result.id,
      ended_at: now,
    });
    const finished = event("execution.finished", result, scope);
    if (fault === "split-feedback") {
      commit([result, e], [finished]);
      commit([feedback]);
    } else if (fault === "split-execution") {
      commit([result, feedback], [finished]);
      commit([e]);
    } else commit([result, e, feedback], [finished]);
    const content = [
      {
        type: "text",
        text: JSON.stringify({
          saved: fault !== "tool-failed",
          outcome: "SUCCEEDED",
          verified_by: "NOT_VERIFIED",
        }),
      },
    ];
    const key = [execution_id, submit.id, "submit_result", sha(JSON.stringify(args))].join(":");
    const returned = () =>
      event("executor.tool.result", { key, result: { content, terminate: true } }, scope, "EXECUTOR");
    commit([], fault === "duplicate-submit" ? [returned(), returned()] : [returned()]);
    announce(toolMessage(submit, content));
    const dto = { ...mode, id: e.id, state: e.state, result_id: result.id };
    const diagnostic = { executions: [{ ...dto, call_ids: [sent.call.id], waiting_kind: null }] };
    const task = {
      task: { ...active, id: task_id, baseline: p },
      summary: mode,
      executions: [{ dto, diagnostic }],
    };
    return { task, feedback, sent };
  }
  return { message: toolMessage(tool, content), execute };
}
