/** Minimal Core history for a plain MASTER input and a distinct scheduler loop. */
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { usableInput } from "../../online/benchmark/measurement/v3/config.ts";
import { sha } from "../../online/benchmark/io.ts";
import { formalDigest, go } from "../../online/benchmark/measurement/formal/contract.ts";
import type { SourceRequest } from "../../online/benchmark/measurement/v3/secretary/observer.ts";
import { now, type Journal } from "./measurement-formal-feedback-journal.ts";
import {
  main,
  owner,
  row,
  revise,
  session,
  stable,
  type Row,
  type Store,
} from "./measurement-formal-feedback-store.ts";
import { proposal, proposeTask } from "./measurement-formal-feedback-task.ts";
import {
  budget,
  context,
  system,
  send,
  type Exchange,
  type Tool,
} from "./measurement-formal-feedback-transport.ts";

export const state = "CAPACITY_BLOCKED";
export function core(j: Journal, s: Store, fault: string) {
  const { event, put, commit } = s;
  const memory = row("Consciousness", { session_id: session, covered_event_sequence: 0 });
  let host = row("Session", {
    id: session,
    owner_epoch: 1,
    state: "IDLE",
    active_loop_id: null,
    claimed_input_ids: [],
    consciousness_id: memory.id,
  });
  commit([row("CoreIdentity", { owner_id: owner }), memory, host]);
  const all: Exchange[] = [],
    requests: Row[] = [],
    messages: Row[] = [];
  const update = (fields: Row) => (host = revise(host, fields));

  function claim(accepted: Row, text: string, loop_id = id()) {
    const systemMessage = system([...j.spec.plan.tools, "task_propose", "task_query"]);
    const turnText = "<host-turn-context>\nfixture\n</host-turn-context>";
    const turn = {
      role: "user",
      content: turnText,
      timestamp: 0,
      secretary_turn_context: { version: 1, session_id: session, loop_id, content_sha256: sha(turnText) },
    };
    const headerText = 'Working memory (source history remains queryable): {"items":[],"commitments":[]}';
    const header = {
      role: "user",
      content: headerText,
      timestamp: 0,
      secretary_memory_header: {
        version: 2,
        session_id: session,
        consciousness_id: memory.id,
        revision: 1,
        content_sha256: sha(headerText),
      },
    };
    const prompt = row("MainPromptSnapshot", {
      id: loop_id,
      session_id: session,
      system_message: put(systemMessage),
      turn_context_message: put(turn),
      turn_context_hash: sha(turnText),
      memory_message_ref: put(header),
      memory_layout_version: 2,
    });
    const input = revise(accepted, { state: "CLAIMED", loop_id });
    const input_ids = [input.id];
    commit([
      prompt,
      input,
      update({ state: "RUNNING", active_loop_id: loop_id, claimed_input_ids: input_ids }),
    ]);
    const message = {
      role: "user",
      content: text,
      timestamp: Date.parse(input.received_at),
      secretary_input: {
        version: 1,
        session_id: session,
        input_id: input.id,
        content_sha256: input.payload.sha256,
      },
    };
    // Negative fixture only. Scale synthetic history for this byte-fallback
    // estimate. This is not a tokenizer model or a measured W trajectory.
    const mainBudget = j.spec.plan.profile.roles.find((b) => b.role === "main")!;
    const history = 11500 + (usableInput(mainBudget) - 109312) / " history".length;
    const raw: Row[] = [
      systemMessage,
      { role: "user", content: " history".repeat(history), timestamp: 0 },
      turn,
      message,
    ];
    const fields = {
      loop_id,
      input_ids,
      consciousness_revision: 1,
      memory_message_ref: prompt.memory_message_ref,
    };
    const request = (): Row[] => [...raw.slice(0, 2), header, ...raw.slice(2)];
    function checkpoint(m?: Row, display_call_id?: string) {
      if (m) raw.push(m);
      const c = context(s, raw, {
        purpose: "MAIN",
        provider_profile: go.model,
        session_id: session,
        execution_id: null,
        capture_kind: "CHECKPOINT",
        protected_from_index: 2,
        ...fields,
      });
      const logs = [event("model.context", c, main)];
      if (m) logs.push(event("main.message", { ...m, display_call_id }, main, "MAIN"));
      commit([c, update({ last_context_id: c.id })], logs);
      return c.id;
    }
    checkpoint();
    const event_id = stable("main.input.message:" + input.id);
    commit([], [{ ...event("main.message", message, main, "MAIN"), event_id }]);
    return { input, fields, checkpoint, request, raw };
  }

  function deliver(input: SourceRequest, action: string, complete: boolean, early: boolean) {
    const { request: request_id, inputId, text, producer } = input;
    const resource_ids = [{ type: "Input", id: inputId }],
      body = { request_id, text };
    const receipt = {
      request_id,
      command: "messages",
      acceptance: "ACCEPTED",
      state: "ACCEPTED",
      revision: fault === "ack" ? "2" : "1",
      resource_ids,
      error_code: null,
    };
    const command = row("ApiCommand", {
      id: request_id,
      owner_id: owner,
      command: "messages",
      state: "ACCEPTED",
      resource_ids,
      request_hash: formalDigest({ owner, path: "messages", body }),
      arguments_ref: put(body),
      error_code: null,
      result_ref: null,
    });
    const accepted = row("Input", {
      id: inputId,
      session_id: session,
      dedupe_key: request_id,
      producer,
      state: "ACCEPTED",
      payload: put(text, "text/plain"),
      received_at: now,
      loop_id: null,
      feedback_id: null,
    });
    commit([accepted, command], [event("input.accepted", accepted, main, "MASTER_UI")], {
      request_id,
      request_hash: fault === "input-hash" ? sha("borrowed") : sha(JSON.stringify({ text, producer })),
      object_id: inputId,
    });
    const loop = claim(accepted, text);
    function invoke(tool?: Tool) {
      const source_context_id = loop.checkpoint();
      const sent = send(
        j,
        s,
        action,
        all.length + 1,
        main,
        loop.request(),
        { ...loop.fields, source_context_id },
        tool,
        fault,
      );
      all.push(sent);
      loop.checkpoint(sent.message, sent.call.id);
    }
    function propose() {
      const tool = proposal();
      invoke(tool);
      const p = proposeTask(j, s, loop.input.loop_id, loop.raw.length - 1, tool, fault);
      loop.checkpoint(p.message);
      return () => {
        const out = p.execute(action, all.length + 1, early);
        all.push(out.sent);
        return out;
      };
    }
    // A read-only Main tool before the first proposal changes both the
    // checkpoint index and wire ordinals. The Task can finish before HANDLED.
    if (!complete && early) {
      const query = { id: id(), name: "task_query", args: {} };
      invoke(query);
      const key = [loop.input.loop_id, loop.raw.length - 1, query.id, query.name, sha("{}")].join(":");
      const content = [{ type: "text", text: JSON.stringify({ plans: [], programs: [] }) }];
      commit([], [event("main.tool.result", { key, result: { content } }, main, "MAIN")]);
      loop.checkpoint({
        role: "toolResult",
        toolCallId: query.id,
        toolName: query.name,
        content,
        isError: false,
        timestamp: Date.parse(now),
      });
    }
    const execute = !complete && propose();
    let task = execute && early && execute();
    invoke();
    const handled = revise(loop.input, { state: fault === "original-pending" ? "CLAIMED" : "HANDLED" });
    commit(
      [handled, update({ state: "IDLE", active_loop_id: null, claimed_input_ids: [] })],
      [event("input.handled", { inputs: [inputId] }, main)],
    );
    requests.push({ receipt, resources: [{ ...resource_ids[0], state: "HANDLED", revision: "3" }] });
    messages.push({
      text,
      persistence: "durable",
      source_kind: "master_input",
      request_id,
      source_event_id: stable("main.input.message:" + inputId),
    });
    if (!execute) return;
    if (!task) task = execute();
    const { feedback } = task;
    const feedbackText = JSON.stringify({
      summary: feedback.summary,
      feedback_kind: feedback.kind,
      reported_at: feedback.created_at,
      verification:
        "Historical summary. Use task_query with this execution_id for criterion_results before reporting.",
      execution_id: feedback.execution_id,
      detail_ref: feedback.detail_ref,
      decision_request_id: null,
    });
    const item = row("Input", {
      session_id: session,
      dedupe_key: feedback.id,
      producer: fault === "producer" ? "MASTER" : "SCHEDULER",
      state: "ACCEPTED",
      payload: put(feedbackText, "text/plain"),
      received_at: now,
      feedback_id: feedback.id,
      loop_id: null,
    });
    const delivered = revise(feedback, {
      state: "DELIVERED",
      input_id: fault === "reverse-link" ? id() : item.id,
    });
    const scope = { ...main, task_id: feedback.task_id };
    commit(
      [item, delivered],
      [
        event("input.accepted", item, { ...scope, execution_id: feedback.execution_id }, "SCHEDULER"),
        event("feedback.delivered", fault === "new-feedback" ? delivered : feedback, scope, "SCHEDULER"),
      ],
    );
    const next = claim(item, feedbackText);
    const refused = block(next, loop.input.loop_id);
    return { task: task.task, handled, ...refused };
  }

  function block(next: ReturnType<typeof claim>, prior: string) {
    const source_context_id = next.checkpoint();
    const backlog = [next.input];
    if (fault === "backlog") {
      const extra = {
        ...next.input,
        id: id(),
        revision: 1,
        state: "ACCEPTED",
        loop_id: null,
        dedupe_key: id(),
      };
      commit([extra]);
      backlog.push(extra);
    }
    const earliestDue = Date.parse(now) + (fault === "due" ? 0 : fault === "crossed" ? 5 : 300000);
    const times = {
      next_attempt_at: new Date(earliestDue).toISOString(),
      source_start_sequence: 0,
      source_end_sequence: Number(s.watermark().event_sequence),
    };
    let job = row("CompactionJob", {
      updated_at: new Date(earliestDue - 300000).toISOString(),
      session_id: session,
      mode: "WORKING_MEMORY",
      state: "FAILED",
      source_event_ids: [messages.at(-1)!.source_event_id],
      retry_round: 0,
      retry_generation: 0,
      validation_errors: ["INVALID"],
      ...times,
    });
    const cycle = row("MaintenanceCycle", {
      session_id: session,
      owner_type: "CompactionJob",
      owner_id: job.id,
      state: "PENDING",
      required_source_keys: [],
      extraction_job_ids: [],
      ...times,
    });
    commit([job, cycle]);
    if (fault === "summarizing" || fault === "running") {
      job = revise(job, { state: fault === "summarizing" ? "SUMMARIZING" : "RUNNING" });
      commit([job]);
    }
    const request = structuredClone(next.request());
    if (fault === "substitute")
      request.at(-1)!.secretary_input = { ...request.at(-1)!.secretary_input, input_id: id() };
    if (fault === "content-hash") request.at(-1)!.secretary_input.content_sha256 = sha("foreign");
    const d = budget(j, request);
    if (fault === "estimator") d.count_source = "usage_derived_estimate";
    if (fault === "policy") d.policy_id = sha("foreign policy");
    if (fault === "estimate") {
      d.estimated_tokens++;
      d.occupancy = d.estimated_tokens / d.usable_input_tokens;
    }
    if (fault === "world") d.world_reserve_tokens++;
    assert.ok(d.estimated_tokens > d.usable_input_tokens);
    const error =
      "Error: CAPACITY_BLOCKED: input=" +
      d.estimated_tokens +
      ", usable=" +
      d.usable_input_tokens +
      ", output=" +
      d.effective_output_tokens;
    const payload = {
      loop_id: fault === "stale-loop" ? prior : next.input.loop_id,
      purpose: "MAIN",
      model: go.model,
      provider: "opencode-go",
      api: "openai-completions",
      request_ref: put({ messages: request }),
      request_budget: d,
      source_context_id,
      error,
      sent: fault === "sent",
      ...(fault === "final" ? { stage: "final" } : {}),
    };
    const [blocked] = commit([], [event("model.capacity_blocked", payload, main)]);
    if (fault === "extra-payload")
      commit([], [event("model.payload", {
        call_id: id(),
        loop_id: next.input.loop_id,
        context_id: source_context_id,
        payload_ref: payload.request_ref,
        role: "main",
      }, main)]);
    if (fault === "extra-call")
      commit([row("ModelCall", { scope: main, state: "IN_FLIGHT", context_id: source_context_id })]);
    // Pi Agent.handleRunFailure emits a local assistant and a checkpoint,
    // without creating another ModelCall or reserving an HTTP request.
    if (fault !== "no-local-error") {
      const counters = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      const usage = { ...counters, totalTokens: 0, cost: { ...counters, total: 0 } };
      next.checkpoint({
        role: "assistant",
        content: [{ type: "text", text: "" }],
        api: payload.api,
        provider: payload.provider,
        model: payload.model,
        usage,
        stopReason: "error",
        errorMessage: error.slice(7),
        timestamp: Date.parse(now),
      });
    }
    commit(
      [update({
        state,
        recovery_error: error,
        model_blocked_call: null,
        ...(fault === "active-loop" ? { active_loop_id: prior } : {}),
        ...(fault === "claimed-inputs" ? { claimed_input_ids: [] } : {}),
      })],
      [event("host.blocked", { error })],
    );
    const { sequence, digest } = s.cursor();
    const first = {
      session,
      state,
      epoch: s.epoch(),
      sequence,
      digest,
      prefix: fault === "prefix" ? 1 : 0,
      backlog,
      jobs: [job],
      active: [],
      unresolved: [],
      block: { id: blocked.event_id, at: now, sequence: blocked.sequence, payload },
    };
    const page = {
      session_id: session,
      total: 1,
      watermark: s.watermark(),
      cycles: [
        {
          extraction_jobs: [],
          id: cycle.id,
          revision: cycle.revision,
          state: cycle.state,
          owner: {
            type: "CompactionJob",
            id: job.id,
            status: "available",
            state: job.state,
            revision: job.revision,
            mode: job.mode,
          },
          source_boundary: { start_sequence: 0, end_sequence: times.source_end_sequence },
          retry: { next_attempt_at: fault === "cycle-drift" ? null : times.next_attempt_at },
          sources: { items: [] },
        },
      ],
    };
    const short = ({ record_type, id, revision, state, next_attempt_at }: Row) => ({
      record_type,
      id,
      revision,
      state,
      next_attempt_at,
    });
    const schedule = {
      earliestDue,
      rows: [short(job), { ...short(cycle), owner_id: job.id, extraction_job_ids: [] }],
    };
    return { first, page, schedule };
  }
  function resume() {
    s.resume();
    commit([update({ owner_epoch: s.epoch() })]);
  }
  return { deliver, all, requests, messages, resume };
}
