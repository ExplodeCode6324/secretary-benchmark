import path from "node:path";
import { sha } from "../../online/benchmark/io.ts";
import type { ActionSource } from "../../online/benchmark/measurement/formal/secretary/native-action.ts";
import type { FormalWire } from "../../online/benchmark/measurement/formal/transport.ts";

type Row = Record<string, any>;
type Tool = "write" | "readback" | "shell" | "spawn" | "refused" | "readonly";
const time = "2026-12-01T00:00:00.000Z";

// Minimal private Store projection. No paths are opened, and no commands run.
// Separate SHA-based IDs also make cross-referenced mutations reproducible.
export function nativeActionFixture(
  core: string,
  session: string,
  tools: Tool[] = ["write", "readback", "shell"],
  file?: { path: string; content: string },
) {
  let n = 0,
    tx = 0,
    writes = 0;
  const stable = (value: string) => {
    const hex = sha(value);
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      "4" + hex.slice(13, 16),
      "8" + hex.slice(17, 20),
      hex.slice(20, 32),
    ].join("-");
  };
  const id = () => stable("fixture-" + ++n);
  const objects = new Map<string, Buffer>();
  const put = (value: unknown, media_type = "application/json") => {
    const raw = Buffer.isBuffer(value)
      ? value
      : Buffer.from(JSON.stringify(value));
    const sha256 = sha(raw);
    objects.set(sha256, raw);
    return { path: "objects/" + sha256, sha256, bytes: raw.length, media_type };
  };
  const bytes = (ref: Row, media = "application/json") => {
    const raw = objects.get(ref.sha256);
    if (
      !raw ||
      raw.length !== ref.bytes ||
      sha(raw) !== ref.sha256 ||
      ref.media_type !== media ||
      ref.path !== "objects/" + ref.sha256
    )
      throw Error("INVALID_OBJECT");
    return raw;
  };
  const mutations: ActionSource["mutations"] = [],
    events: ActionSource["events"] = [],
    wires: FormalWire[] = [];
  const task = id(),
    execution = id(),
    attempt = id();
  const root = path.join(core, "workspaces", task, "work");
  const scope = { session_id: null, task_id: task, execution_id: execution };
  const row = (record_type: string, values: Row) => ({
    schema_version: 1,
    record_type,
    id: id(),
    revision: 1,
    updated_at: time,
    ...values,
  });
  const event = (
    event_type: string,
    value: Row,
    actor = "HOST",
    causation_id: string | null = null,
  ) => ({
    record_type: "OperationLogRecord",
    schema_version: 1,
    event_id: id(),
    sequence: events.length + 1,
    stream: "TASK",
    scope,
    actor,
    event_type,
    occurred_at: time,
    recorded_at: time,
    payload: put(value),
    causation_id,
    correlation_id: execution,
    related_object_ids:
      actor === "EXECUTOR" && causation_id ? [causation_id] : [],
  });
  const commit = (records: Row[], log?: Row) => {
    tx++;
    for (const record of records)
      mutations.push({ tx, epoch: 1, row: structuredClone(record) });
    if (log) events.push({ tx, epoch: 1, row: structuredClone(log) });
  };
  const mode = {
    task_mode: "default",
    task_mode_source: "DEFAULT_NORMALIZED",
    task_mode_updated_at: time,
    task_mode_updated_by: "CORE",
    task_mode_revision: 1,
  };
  const executor = {
    kind: "AGENT",
    agent_profile: "script",
    program_id: null,
    program_revision: null,
    parameters: {},
  };
  const request_id = id();
  const proposal_ref = put({
    schema_version: 1,
    record_type: "TaskProposal",
    scope_id: null,
    session_id: session,
    request_id,
    reuse_task_id: null,
    executor,
    ...mode,
  });
  commit([
    row("TaskPlan", {
      id: task,
      proposal_request_id: request_id,
      proposal_ref,
      workspace: task,
      scope_id: null,
      executor,
      state: "ACTIVE",
      active_execution_ids: [execution],
      ...mode,
    }),
  ]);
  const e = row("Execution", {
    id: execution,
    task_id: task,
    state: "DISPATCHING",
    owner_epoch: 1,
    scope_id: null,
    attempt_id: attempt,
    proposal_ref,
    workspace_binding: { kind: "NONE", root_path: root, notes_path: null },
    cancel_requested: false,
    ...mode,
  });
  commit([
    e,
    row("Dispatch", {
      owner_epoch: 1,
      task_id: task,
      execution_id: execution,
      attempt_id: attempt,
      plan_revision: 1,
      executor,
      workspace: root,
      operation_ids: [],
      ...mode,
    }),
  ]);
  const progress = (patch: Row) =>
    Object.assign(e, patch, { revision: e.revision + 1 });
  commit([progress({ state: "RUNNING" })]);
  let saved: Row | undefined;
  for (const tool of tools) {
    const write = tool === "write" || tool === "readback";
    if (tool === "write") writes++;
    const args: { path?: string; content?: string; command?: string } = write
      ? (file ?? { path: "out/record-" + writes + ".txt", content: "中文\n" })
      : { command: tool === "readonly" ? "ls -la" : "printf sample" };
    const call = id(),
      toolID = id(),
      name = write ? "write" : "bash",
      seq = wires.length + 1;
    const schema = [name, "read"].map((key) => ({
      name: key,
      description: "fixture " + key,
      parameters: { type: "object", properties: {} },
    }));
    const user = { role: "user", content: "fixture " + seq };
    const messages = [
      { role: "system", content: "", toolsAdded: schema },
      user,
    ];
    const body = {
      messages: [user],
      tools: schema.map((t) => ({
        type: "function",
        function: { ...t, strict: false },
      })),
    };
    const payload_ref = put(body);
    const message = {
      role: "assistant",
      stopReason: "toolUse",
      content: [{ type: "toolCall", id: toolID, name, arguments: args }],
    };
    wires.push({
      seq,
      id: "wire-" + seq,
      startedAt: time,
      stream: true,
      endpoint: "loopback",
      announced: "script",
      role: "task",
      channel: "target",
      requestKey: sha(call),
      body,
      jsonSha256: payload_ref.sha256,
      jsonBytes: payload_ref.bytes,
      tools: structuredClone(
        schema.map(({ name, parameters }) => ({ name, parameters })),
      ),
      assistantToolCalls: [
        {
          seq,
          id: toolID,
          name,
          argumentsText: JSON.stringify(args),
          parsedArguments: args,
        },
      ],
      http: 200,
      complete: true,
      finish: "tool_calls",
    });
    const context = row("Context", {
      purpose: "TASK",
      call_id: call,
      loop_id: execution,
      execution_id: execution,
      session_id: null,
      capture_kind: "MODEL_REQUEST",
      messages: messages.map((m) => ({
        role: m.role,
        content: put(m),
        tool_call_id: null,
      })),
      tools_schema: put(schema),
    });
    commit([context], event("model.context", context));
    const model = row("ModelCall", {
      id: call,
      context_id: context.id,
      scope,
      state: "PREPARED",
      request: put({ messages }),
      response: null,
      started_at: null,
      completed_at: null,
      error: null,
      transport_attempt: 1,
    });
    commit([model]);
    const active = {
      ...model,
      revision: 2,
      state: "IN_FLIGHT",
      started_at: time,
    };
    commit(
      [active],
      event(
        "model.task_preview",
        { call_id: call, attempt_id: attempt, preview_epoch: id() },
        "HOST",
        call,
      ),
    );
    commit(
      [],
      event("model.payload", {
        call_id: call,
        context_id: context.id,
        role: "task",
        payload_ref,
      }),
    );
    commit(
      [
        {
          ...active,
          revision: 3,
          state: "RESPONSE_SAVED",
          response: put({ ...message, secretary_raw_usage: null }),
          completed_at: time,
        },
      ],
      event("model.response", message, "HOST", call),
    );
    const announce = (value: Row, cause: string | null = null) =>
      commit(
        [progress({ checkpoint_id: id() })],
        event("agent.message", value, "EXECUTOR", cause),
      );
    announce(message, call);

    let op: Row, failure: string | undefined;
    if (tool === "readback") {
      if (!saved) throw Error("NO_WRITE");
      op = saved;
    } else {
      const resource = write ? path.join(root, args.path!) : root;
      const params = write
        ? args
        : {
            command: args.command,
            timeout: 120,
            cwd: root,
            ...(tool === "readonly"
              ? {
                  execution: {
                    argv: ["/bin/ls", "-la"],
                    policy_version: 1,
                    env: {
                      PATH: "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin",
                      LANG: "en_US.UTF-8",
                    },
                  },
                }
              : {}),
          };
      const ref = put(params);
      const intent_id = stable(
        execution + ":" + name + ":" + (write ? JSON.stringify(args) : toolID),
      );
      const action = {
        action: write ? "file.write" : "shell.run",
        resource,
        parameters_ref: ref,
        parameters_hash: ref.sha256,
        expected_resource_revision: write ? "ABSENT" : null,
        intent_id,
      };
      const prepared = row("Operation", {
        scope,
        state: "PREPARED",
        action,
        authorization_id: null,
        rule_id: null,
        rule_revision: null,
        owner_epoch: 1,
        attempt_id: attempt,
        retry_of: null,
        generating_call_id: call,
        receipt: null,
        effect: "NOT_STARTED",
        error: null,
      });
      op = {
        ...prepared,
        state: "AUTHORIZED",
        rule_id:
          "builtin:" +
          (write
            ? "workspace-write"
            : tool === "readonly"
              ? "readonly-shell"
              : "task-default-shell"),
        rule_revision: 1,
      };
      commit([op], event("operation.prepared", prepared));
      op = { ...op, revision: 2, state: "DISPATCHED" };
      commit([op], event("operation.dispatched", op));
      if (write) {
        const receipt = put({
          result: {
            content: [
              { type: "text", text: "Successfully wrote to " + resource },
            ],
          },
          evidence: put(Buffer.from(args.content!), "text/plain"),
        });
        op = {
          ...op,
          revision: 3,
          state: "SUCCEEDED",
          effect: "APPLIED",
          receipt,
        };
        saved = op;
      } else {
        const token = id(),
          child = 220 + seq,
          spawn = tool === "spawn",
          ready = tool === "refused";
        op = { ...op, revision: 3, process: { token, state: "STARTING" } };
        commit([op]);
        if (ready) {
          op = {
            ...op,
            revision: 4,
            process: {
              token,
              state: "RUNNING",
              pid: child,
              pgid: child,
              machine: "local",
              boot: "boot",
              start: "start",
            },
          };
          commit([op]);
        }
        failure = spawn
          ? "PROCESS_SPAWN_FAILED"
          : ready
            ? "TASK_SANDBOX_UNAVAILABLE"
            : "PROCESS_NOT_READY";
        const launch_ref = put({
          phase: spawn ? "SPAWN" : ready ? "AFTER_START" : "BEFORE_READY",
          gate: "CLOSED",
          start_attempted: ready,
          writer: "CORE_FD3",
          ready,
          spawn: spawn ? "ENOENT" : "CREATED",
          child_pid: spawn ? null : child,
          platform: "linux",
          detached: true,
          wrapper_exit_code: spawn ? null : ready ? 0 : 1,
          wrapper_signal: null,
          native_not_started: ready ? true : null,
          native_error: ready ? failure : null,
          stop: spawn
            ? "NO_GROUP"
            : ready
              ? "IDENTITY_STOPPED"
              : "DETACHED_ESRCH",
          proof: spawn
            ? "NO_CHILD"
            : ready
              ? "WRAPPER_NOT_STARTED"
              : "PRE_READY_EXIT",
          version: 1,
          operation_id: op.id,
          owner_epoch: 1,
          task_id: task,
          execution_id: execution,
          attempt_id: attempt,
          intent_id,
          action: action.action,
          parameters_hash: ref.sha256,
          dispatch_revision: 2,
          process_revision: op.revision,
          token,
        });
        const receipt = put({
          command: args.command,
          cwd: root,
          stdout: "",
          stderr: "",
          exit_code: null,
          signal: null,
          timed_out: false,
          truncated: false,
          error: failure,
          not_started: true,
          cleanup_errors: [],
          launch_ref,
        });
        op = {
          ...op,
          revision: op.revision + 1,
          state: "FAILED",
          effect: "NOT_APPLIED",
          process: { ...op.process, state: "STOPPED" },
          receipt,
        };
      }
      commit([op], event("operation.result", op));
    }
    const returned =
      write && tool !== "readback"
        ? op
        : {
            operation_id: op.id,
            state: op.state,
            ...(failure ? { error: failure } : {}),
          };
    const content = [{ type: "text", text: JSON.stringify(returned) }];
    if (write)
      commit(
        [],
        event(
          "executor.tool.result",
          {
            key:
              execution +
              ":" +
              toolID +
              ":" +
              name +
              ":" +
              sha(JSON.stringify(args)),
            result: { content, terminate: false },
          },
          "EXECUTOR",
        ),
      );
    announce({
      role: "toolResult",
      toolCallId: toolID,
      toolName: name,
      content,
      ...(failure ? { details: {} } : {}),
      isError: !!failure,
      timestamp: Date.parse(time),
    });
  }
  return { core, session, wires, objects, bytes, put, mutations, events };
}
