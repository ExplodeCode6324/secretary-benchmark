import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sha } from "../../online/benchmark/io.ts";
import { verifySources } from "../../online/benchmark/measurement/v3/source.ts";
import { nativeActions } from "../../online/benchmark/measurement/formal/secretary/native-action.ts";
import { nativeActionFixture } from "./measurement-formal-native-action-fixture.ts";
type Fixture = ReturnType<typeof nativeActionFixture>;
type RecordValue = Record<string, any>;
type Tool = Parameters<typeof nativeActionFixture>[2];
const build = (tools: Tool = ["write"]) =>
  nativeActionFixture("/sealed/home/core", "session", tools);
const read = (s: Fixture, ref: RecordValue) =>
  JSON.parse(s.bytes(ref).toString());
const operations = (s: Fixture) =>
  s.mutations.filter((m) => m.row.record_type === "Operation");
function blocked(s: Fixture, reason?: string) {
  const issues = [...nativeActions(s).values()].flatMap((v) => v.issues);
  assert.ok(issues.length > 0, "accepted incomplete native evidence");
  if (reason) assert.ok(issues.includes(reason), issues.join(","));
}
function event(
  s: Fixture,
  kind: string,
  modify: (row: RecordValue) => void,
  last = false,
) {
  const list = s.events.filter((e) => e.row.event_type === kind);
  const r = list.at(last ? -1 : 0)!.row;
  const body = read(s, r.payload);
  modify(body);
  r.payload = s.put(body);
}
// Replace every copy of a result, including compact JSON nested in tool
// messages. A negative should survive fresh hashes and matching display data.
function update(
  s: Fixture,
  op: RecordValue,
  modify: (op: RecordValue) => void,
) {
  const initial = JSON.stringify(op);
  modify(op);
  const next = JSON.stringify(op);
  for (const e of s.events) {
    const value = read(s, e.row.payload);
    const content = value.result?.content ?? value.content;
    if (JSON.stringify(value) === initial) e.row.payload = s.put(op);
    else if (content?.[0]?.text === initial) {
      content[0].text = next;
      e.row.payload = s.put(value);
    }
  }
}
function receipt(s: Fixture, modify: (r: RecordValue) => void, index = 0) {
  const op = operations(s).filter((m) => m.row.receipt)[index].row;
  update(s, op, (r) => {
    const value = read(s, r.receipt);
    modify(value);
    r.receipt = s.put(value);
  });
}
function launch(s: Fixture, patch: RecordValue, index = 0) {
  receipt(
    s,
    (r) => (r.launch_ref = s.put({ ...read(s, r.launch_ref), ...patch })),
    index,
  );
}
function revisions(s: Fixture, modify: (r: RecordValue) => void) {
  for (const m of operations(s)) update(s, m.row, modify);
  event(s, "operation.prepared", modify);
}

test("one native write, two tool results, four separate no-launch results, stable replay", () => {
  const s = build([
    "shell",
    "write",
    "spawn",
    "readback",
    "refused",
    "readonly",
  ]);
  const snapshot = () =>
    structuredClone([s.mutations, s.events, s.wires, s.objects]);
  const before = snapshot();
  const result = nativeActions(s);
  assert.equal(result.size, 5);
  assert.deepEqual(
    [...result.values()].map((v) => v.issues),
    [[], [], [], [], []],
  );
  const writes = [...result.values()].filter((v) => v.kind === "write");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].content, Buffer.from("中文\n"));
  assert.equal(
    writes[0].target,
    "workspaces/" +
      operations(s)[0].row.scope.task_id +
      "/work/out/record-1.txt",
  );
  assert.deepEqual(nativeActions(s), result);
  assert.deepEqual(snapshot(), before);
  assert.equal(nativeActions(build([])).size, 0);
});
test("equal bytes at different authorized targets remain separate, reads are idempotent", () => {
  const s = build(["write", "readback", "write", "readback"]);
  const actions = [...nativeActions(s).values()];
  assert.equal(actions.length, 2);
  assert.ok(actions.every((a) => !a.issues.length));
  assert.deepEqual(actions[0].content, actions[1].content);
  assert.notEqual(actions[0].target, actions[1].target);
});
test("valid WAIT_AUTH stays with the reciprocal approval gate", () => {
  const s = build([]);
  s.mutations.push({
    tx: 4,
    epoch: 1,
    row: {
      record_type: "Operation",
      id: "waiting",
      state: "WAIT_AUTH",
      effect: "NOT_STARTED",
      receipt: null,
      action: { action: "shell.run" },
      authorization_id: "pending",
    },
  });
  assert.equal(nativeActions(s).size, 0);
});
test("rehashed spawn refusal and witnessed signal exit remain distinct proofs", () => {
  const absent = build(["spawn"]);
  launch(absent, { spawn: "SYNC_THROW" });
  const exit = build(["shell"]);
  launch(exit, { wrapper_signal: "SIGTERM", wrapper_exit_code: null });
  for (const s of [absent, exit])
    assert.deepEqual(
      [...nativeActions(s).values()],
      [{ kind: "shell", issues: [] }],
    );
});
test("four shell failures and a file mismatch remain separately visible", () => {
  const s = build(["shell", "shell", "write", "shell", "shell"]);
  for (const index of [0, 1, 3, 4])
    launch(s, { stop: "DETACHED_EPERM" }, index);
  receipt(
    s,
    (r) => (r.evidence = s.put(Buffer.from("wrong"), "text/plain")),
    2,
  );
  assert.deepEqual(
    [...nativeActions(s).values()].map((a) => a.issues),
    [
      ["ACTION_PRE_READY"],
      ["ACTION_PRE_READY"],
      ["ACTION_WRITE_RECEIPT"],
      ["ACTION_PRE_READY"],
      ["ACTION_PRE_READY"],
    ],
  );
  for (const index of [0, 1, 3, 4]) {
    const source = build(["shell", "shell", "write", "shell", "shell"]);
    launch(source, { stop: "DETACHED_PRESENT" }, index);
    assert.deepEqual(
      [...nativeActions(source).values()].map(
        (a, i) => a.issues.length === +(i === index),
      ),
      [true, true, true, true, true],
    );
  }
});

const facts: Record<string, (s: Fixture) => void> = {
  "wrong session": (s) => (s.session = "different"),
  "workspace root": (s) => (s.core = "/other/home/core"),
  "execution owner": (s) =>
    s.mutations.filter((m) => m.row.record_type === "Execution").at(-1)!.row
      .owner_epoch++,
  attempt: (s) =>
    (s.mutations.find((m) => m.row.record_type === "Dispatch")!.row.attempt_id =
      "wrong"),
  "unbound task": (s) =>
    (s.mutations.find(
      (m) => m.row.record_type === "TaskPlan",
    )!.row.active_execution_ids = []),
  "directory binding": (s) =>
    (s.mutations.find(
      (m) => m.row.record_type === "Execution",
    )!.row.workspace_binding.kind = "DIRECTORY"),
  "strict task": (s) =>
    (s.mutations.find((m) => m.row.record_type === "TaskPlan")!.row.task_mode =
      "strict"),
  "mode revision": (s) =>
    s.mutations.find((m) => m.row.record_type === "Execution")!.row
      .task_mode_revision++,
  "foreign rule": (s) =>
    revisions(s, (r) => {
      if (r.state !== "PREPARED") r.rule_id = "custom";
    }),
  "rule revision": (s) =>
    revisions(s, (r) => {
      if (r.state !== "PREPARED") r.rule_revision = 2;
    }),
  bypass: (s) => revisions(s, (r) => (r.authorization_id = "grant")),
  "alternate grant": (s) =>
    s.mutations.push({
      tx: 1,
      epoch: 1,
      row: {
        record_type: "AuthorizationRequest",
        operation_id: operations(s)[0].row.id,
      },
    }),
  "competing rule": (s) =>
    s.mutations.push({
      tx: 1,
      epoch: 1,
      row: {
        record_type: "AuthorizationRule",
        state: "ENABLED",
        actions: ["file.write"],
      },
    }),
  retry: (s) => revisions(s, (r) => (r.retry_of = "prior")),
  "manual resolution": (s) => receipt(s, (r) => (r.resolved_by = "MASTER_UI")),
  "replaced intent": (s) => revisions(s, (r) => (r.action.intent_id = r.id)),
  overwrite: (s) =>
    revisions(s, (r) => (r.action.expected_resource_revision = sha("old"))),
  digest: (s) => revisions(s, (r) => (r.action.parameters_hash = sha("new"))),
  "foreign object path": (s) =>
    revisions(s, (r) => (r.action.parameters_ref.path = "objects/../outside")),
  "CAS length": (s) => receipt(s, (r) => r.evidence.bytes++),
  "CAS media": (s) =>
    receipt(s, (r) => (r.evidence.media_type = "application/json")),
  "CAS bytes": (s) =>
    receipt(s, (r) => (r.evidence = s.put(Buffer.from("other"), "text/plain"))),
  "missing object": (s) =>
    s.objects.delete(operations(s)[0].row.action.parameters_hash),
  "other target": (s) =>
    revisions(s, (r) => (r.action.resource = "/tmp/foreign")),
  "Pi target": (s) =>
    receipt(
      s,
      (r) => (r.result.content[0].text = "Successfully wrote to /other"),
    ),
  "alternate result": (s) => receipt(s, (r) => (r.result.details = {})),
  unknown: (s) =>
    update(s, operations(s).at(-1)!.row, (r) => (r.effect = "UNKNOWN")),
  "unexpected process": (s) =>
    update(
      s,
      operations(s).at(-1)!.row,
      (r) => (r.process = { state: "STOPPED" }),
    ),
  "missing event": (s) =>
    s.events.splice(
      s.events.findIndex((e) => e.row.event_type === "operation.prepared"),
      1,
    ),
  "extra dispatch": (s) =>
    s.events.push(
      structuredClone(
        s.events.find((e) => e.row.event_type === "operation.dispatched")!,
      ),
    ),
  "unauthorized actor": (s) =>
    (s.events.find(
      (e) => e.row.event_type === "operation.dispatched",
    )!.row.actor = "EXECUTOR"),
  "owner drift": (s) => operations(s)[1].epoch++,
  "result revision": (s) => event(s, "operation.result", (r) => r.revision++),
  "extra result mutation": (s) =>
    s.mutations.push(structuredClone(operations(s).at(-1)!)),
  "wrong model call": (s) => (s.wires[0].requestKey = sha("wrong")),
  "main wire": (s) => (s.wires[0].role = "main"),
  "unavailable tool": (s) => (s.wires[0].tools = []),
  "edited request": (s) => (s.wires[0].body.messages = []),
  "different wire digest": (s) => (s.wires[0].jsonSha256 = sha("wrong")),
  "wire arguments": (s) =>
    (s.wires[0].assistantToolCalls[0].argumentsText = "{}"),
  "duplicate tool ID": (s) => s.wires.push(structuredClone(s.wires[0])),
  "missing wire": (s) => (s.wires.length = 0),
  "model context": (s) =>
    event(s, "model.context", (c) => (c.purpose = "MAIN")),
  "preview attempt": (s) =>
    event(s, "model.task_preview", (p) => (p.attempt_id = "wrong")),
  "foreign model": (s) =>
    (s.mutations.find(
      (m) => m.row.record_type === "ModelCall",
    )!.row.scope.execution_id = "wrong"),
  "missing response": (s) =>
    (s.mutations.find((m) => m.row.state === "RESPONSE_SAVED")!.row.response =
      null),
  assistant: (s) =>
    event(
      s,
      "agent.message",
      (r) => (r.content[0].arguments.path = "elsewhere"),
    ),
  "unmatched error": (s) =>
    event(s, "agent.message", (r) => (r.isError = true), true),
  "tool scope": (s) =>
    (s.events
      .filter((e) => e.row.event_type === "agent.message")
      .at(-1)!.row.scope.execution_id = "other"),
  "orphan return": (s) =>
    event(s, "agent.message", (r) => (r.toolCallId = "orphan"), true),
  "duplicate return": (s) => s.events.push(structuredClone(s.events.at(-1)!)),
  "readback ID": (s) =>
    event(
      s,
      "agent.message",
      (r) =>
        (r.content[0].text = '{"operation_id":"other","state":"SUCCEEDED"}'),
      true,
    ),
  "readback wire": (s) =>
    (s.wires[1].assistantToolCalls[0].parsedArguments = {
      path: "elsewhere",
      content: "中文\n",
    }),
  "readback intent": (s) =>
    s.mutations.push({
      tx: s.events.at(-1)!.tx - 1,
      epoch: 1,
      row: {
        record_type: "Guidance",
        execution_id: operations(s)[0].row.scope.execution_id,
      },
    }),
  "executor cache": (s) =>
    event(s, "executor.tool.result", (r) => (r.key += "x")),
  "late executor return": (s) =>
    (s.events
      .filter((e) => e.row.event_type === "executor.tool.result")
      .at(-1)!.tx += 2),
};
for (const [label, change] of Object.entries(facts))
  test("reject changed native " + label, () => {
    const s = build(["write", "readback"]);
    change(s);
    blocked(s);
  });

for (const [field, value] of Object.entries({
  version: 2,
  operation_id: "unrelated",
  task_id: "other",
  execution_id: "elsewhere",
  owner_epoch: 2,
  attempt_id: "next",
  intent_id: "different",
  action: "program.run",
  parameters_hash: sha("different"),
  dispatch_revision: 3,
  process_revision: 5,
  token: "wrong",
  gate: "READY",
  writer: "OTHER",
  start_attempted: true,
  ready: true,
  phase: "AFTER_START",
  spawn: "UNKNOWN",
  child_pid: null,
  detached: false,
  platform: "win32",
  wrapper_exit_code: null,
  wrapper_signal: "SIGTERM",
  native_not_started: true,
  native_error: "TASK_SANDBOX_UNAVAILABLE",
  proof: null,
  stop: "UNCONFIRMED",
  surplus: true,
}))
  test("reject rehashed pre-ready " + field, () => {
    const s = build(["shell"]);
    launch(s, { [field]: value });
    blocked(s);
  });
for (const [tool, patch] of [
  ["spawn", { spawn: "UNKNOWN" }],
  ["spawn", { child_pid: 123 }],
  ["spawn", { stop: "DETACHED_ESRCH" }],
  ["shell", { stop: "DETACHED_EPERM" }],
  ["shell", { stop: "DETACHED_PRESENT" }],
  ["shell", { stop: "DETACHED_ERROR" }],
  ["shell", { child_pid: 1 }],
  ["shell", { wrapper_signal: "not-a-signal", wrapper_exit_code: null }],
  ["refused", { wrapper_exit_code: 1 }],
  ["refused", { stop: "NO_GROUP" }],
  ["refused", { child_pid: 999 }],
  ["refused", { native_not_started: null }],
  ["refused", { native_error: null }],
  ["refused", { start_attempted: false }],
] as const)
  test("reject " + tool + " " + JSON.stringify(patch), () => {
    const s = build([tool]);
    launch(s, patch);
    blocked(s);
  });
test("shell never uses a cached success and needs the thrown operation error", () => {
  for (const change of [
    (r: RecordValue) => (r.isError = false),
    (r: RecordValue) => (r.content[0].text = "PROCESS_NOT_READY"),
    (r: RecordValue) => (r.details = { ignored: true }),
  ]) {
    const s = build(["shell"]);
    event(s, "agent.message", change, true);
    blocked(s);
  }
});
test("reject UNCONFIRMED, late ready, terminal drift, and an applied shell", () => {
  for (const patch of [
    { process: { state: "UNCONFIRMED" } },
    { process: { state: "STOPPED", pid: 123 } },
    { effect: "APPLIED", state: "SUCCEEDED" },
  ]) {
    const s = build(["shell"]);
    update(s, operations(s).at(-1)!.row, (r) => Object.assign(r, patch));
    blocked(s);
  }
  const late = build(["shell"]);
  late.mutations.push(structuredClone(operations(late)[2]));
  blocked(late);
  const drift = build(["refused"]);
  operations(drift)[3].row.process.boot = "different";
  blocked(drift);
});
test("reject altered readonly argv despite coherent parameter and launch hashes", () => {
  const s = build(["readonly"]);
  const p = read(s, operations(s)[0].row.action.parameters_ref);
  p.execution.argv[1] = "--changed";
  const ref = s.put(p);
  revisions(s, (r) =>
    Object.assign(r.action, {
      parameters_ref: ref,
      parameters_hash: ref.sha256,
    }),
  );
  launch(s, { parameters_hash: ref.sha256 });
  blocked(s, "ACTION_READONLY");
});
for (const path of [
  "/foreign",
  "./output",
  "out//file",
  "out/./file",
  "out/../file",
  "out/",
  "../sibling",
  "a\\b",
  "@alias",
  "~hidden",
  " text",
  "a\0b",
]) {
  test("recomputed unsafe target " + JSON.stringify(path), () => {
    const s = nativeActionFixture("/sealed/home/core", "session", ["write"], {
      path,
      content: "",
    });
    blocked(s, "ACTION_PATH");
  });
}
test("empty content with a canonical target still requires CAS", () => {
  const s = nativeActionFixture("/sealed/home/core", "session", ["write"], {
    path: "text",
    content: "",
  });
  assert.equal([...nativeActions(s).values()][0].content?.length, 0);
  s.objects.delete(sha(""));
  blocked(s);
});
test("sequential calls from one assistant message share the model call, never a second dispatch", () => {
  const s = build(["write", "readback"]);
  const [assistant, first, second] = s.events.filter(
    (e) => e.row.event_type === "agent.message",
  );
  const combined = read(s, assistant.row.payload);
  combined.content.push(...read(s, second.row.payload).content);
  const payload = s.put(combined);
  assistant.row.payload = payload;
  s.events.find((e) => e.row.event_type === "model.response")!.row.payload =
    payload;
  s.mutations.find((m) => m.row.state === "RESPONSE_SAVED")!.row.response =
    s.put({ ...combined, secretary_raw_usage: null });
  const tool = s.wires.pop()!.assistantToolCalls[0];
  s.wires[0].assistantToolCalls.push({ ...tool, seq: 1 });
  // Keep the second executor result and its message, but remove the second
  // model request and assistant checkpoint from this isolated projection.
  const retained = (m: { tx: number }) => m.tx <= first.tx || m.tx > second.tx;
  s.events = s.events.filter(retained);
  s.mutations = s.mutations.filter(retained);
  s.mutations.at(-1)!.row.revision--;
  for (const row of [...s.events, ...s.mutations])
    if (row.tx > second.tx) row.tx -= second.tx - first.tx;
  s.events.forEach((e, i) => (e.row.sequence = i + 1));
  const actions = [...nativeActions(s).values()];
  assert.equal(actions.length, 1);
  assert.deepEqual(actions[0].issues, []);
  s.wires[0].assistantToolCalls.reverse();
  blocked(s);
});
test("an unpaired duplicate readback invalidates its operation", () => {
  const s = build(["write", "readback"]);
  s.events.push(structuredClone(s.events.at(-1)!));
  const result = nativeActions(s).get(operations(s)[0].row.id)!;
  assert.ok(result.issues.includes("ACTION_TOOL_RESULT"));
  assert.equal(result.content, undefined);
});
test("removing all native revisions leaves an orphaned operation", () => {
  const s = build(["write"]);
  s.mutations = s.mutations.filter((m) => m.row.record_type !== "Operation");
  blocked(s);
});
test("unexpected event sharing the result commit breaks the protected settlement", () => {
  const s = build(["shell"]);
  const record = structuredClone(
    s.events.find((e) => e.row.event_type === "operation.result")!,
  );
  record.row.event_type = "other";
  s.events.push(record);
  blocked(s, "ACTION_TRANSACTION");
});

// Use Core's recursively pinned Pi source, with no Model, Store, child,
// sandbox or native controller. Only the JSON result survives Store.put.
test("the pinned Pi write tool produces exactly the claimed receipt and bytes", async () => {
  // Verify both gitlinks and the exact nested Pi tree before importing it.
  verifySources();
  const src = new URL("../../../sut/secretary-v3/src/", import.meta.url);
  const pi = new URL("pi_resource/packages/agent/src/harness/", src);
  const { createWriteTool } = await import(new URL("tools/write.ts", pi).href);
  const { NodeExecutionEnv } = await import(new URL("env/nodejs.ts", pi).href);
  const { BACKGROUND_CONTEXT } = await import(new URL("context.ts", pi).href);
  const { invocation } = await import(
    new URL("pi_secretary/src/executor-invocation.ts", src).href
  );
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "native-write-")),
  );
  try {
    const s = nativeActionFixture(root, "isolated", ["write", "readback"]);
    const op = operations(s).at(-1)!.row;
    const args = read(s, op.action.parameters_ref);
    const cwd = path.join(root, "workspaces", op.scope.task_id, "work");
    fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const target = path.join(cwd, args.path);
    assert.equal(op.action.resource, target);
    const result = await createWriteTool().execute(
      op.id,
      { ...args, path: target },
      () => {},
      { env: new NodeExecutionEnv({ cwd }) },
      invocation(op.id),
      BACKGROUND_CONTEXT,
    );
    const expected = read(s, op.receipt);
    const bytes = fs.readFileSync(target);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), expected.result);
    assert.deepEqual(s.bytes(expected.evidence, "text/plain"), bytes);
    const proofs = nativeActions(s);
    assert.equal(proofs.size, 1);
    assert.deepEqual(proofs.get(op.id)?.issues, []);
    assert.deepEqual(proofs.get(op.id)?.content, bytes);
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});

test("wrapper exit zero does not populate the absent command's exit status", () => {
  const s = build(["refused"]);
  const value = read(s, operations(s).at(-1)!.row.receipt);
  const proof = read(s, value.launch_ref);
  assert.equal(proof.wrapper_exit_code, 0);
  assert.equal(proof.native_not_started, true);
  assert.equal(value.exit_code, null);
  assert.equal(value.signal, null);
  assert.deepEqual([...nativeActions(s).values()][0].issues, []);
  receipt(s, (r) => (r.exit_code = 0));
  blocked(s, "ACTION_SHELL_RECEIPT");
});
test("Main messages are distinct from the Task executor stream", () => {
  const s = build(["write"]);
  const first = structuredClone(
    s.events.find((e) => e.row.event_type === "agent.message")!,
  );
  first.row.event_type = "main.message";
  first.row.stream = "MAIN";
  first.row.actor = "MAIN";
  first.row.scope = {
    session_id: s.session,
    task_id: null,
    execution_id: null,
  };
  first.row.payload = s.put({
    role: "assistant",
    content: [
      {
        type: "toolCall",
        id: "main-bash",
        name: "bash",
        arguments: { command: "unused" },
      },
    ],
  });
  s.events.push(first);
  const proofs = nativeActions(s);
  assert.deepEqual(
    [...proofs.values()].map((a) => a.issues),
    [[]],
  );
  s.events.find((e) => e.row.event_type === "agent.message")!.row.stream =
    "MAIN";
  blocked(s, "ACTION_EVENT_SCOPE");
});
test("readback uses the executor result boundary before Pi records the message", () => {
  const s = build(["write", "readback"]);
  const last = s.events.at(-1)!;
  const cache = s.events
    .filter((e) => e.row.event_type === "executor.tool.result")
    .at(-1)!;
  assert.equal(last.tx, cache.tx + 1);
  const guidance = {
    tx: last.tx,
    epoch: 1,
    row: {
      record_type: "Guidance",
      id: "new-guidance",
      revision: 1,
      execution_id: last.row.scope.execution_id,
    },
  };
  last.tx++;
  s.mutations.at(-1)!.tx++;
  s.mutations.splice(-1, 0, guidance);
  assert.deepEqual([...nativeActions(s).values()][0].issues, []);
  // The cache itself is a single log event with no competing mutation.
  guidance.tx = cache.tx;
  blocked(s, "ACTION_CACHE");
});
test("closed guidance stays in the execution index for intent derivation", () => {
  const s = build(["write"]);
  s.mutations.unshift({
    tx: 1,
    epoch: 1,
    row: {
      record_type: "Guidance",
      id: "g",
      closed_reason: "settled",
      execution_id: operations(s)[0].row.scope.execution_id,
    },
  });
  blocked(s, "ACTION_INTENT");
});

// Rehash each changed object, its snapshots and event references. Mutations
// must still fail after the individual CAS and payload checks succeed.
function editTask(
  s: Fixture,
  edit: (data: {
    request: RecordValue;
    context: RecordValue;
    schema: RecordValue[];
    provider: RecordValue[];
    wire: Fixture["wires"][number];
  }) => void,
) {
  const wire = s.wires[0];
  const models = s.mutations.filter((m) => m.row.record_type === "ModelCall");
  const context = s.mutations.find((m) => m.row.record_type === "Context")!.row;
  const request = read(s, models[0].row.request);
  const schema = read(s, context.tools_schema),
    ref = context.tools_schema;
  assert.ok(Array.isArray(wire.body.tools));
  edit({ request, context, schema, wire, provider: wire.body.tools });
  if (context.tools_schema === ref) context.tools_schema = s.put(schema);
  for (const model of models) model.row.request = s.put(request);
  event(s, "model.context", (e) => Object.assign(e, context));
  const payload = s.put(wire.body);
  event(s, "model.payload", (e) => (e.payload_ref = payload));
  wire.jsonSha256 = payload.sha256;
  wire.jsonBytes = payload.bytes;
}
function recapture(s: Fixture, context: RecordValue, messages: RecordValue[]) {
  context.messages = messages.map((m) => ({
    role: m.role,
    content: s.put(m),
    tool_call_id: null,
  }));
}

test("sealed transcript matches the pinned Pi tool order for repeated and replaced declarations", async () => {
  verifySources();
  const transcript = new URL(
    "../../../sut/secretary-v3/src/pi_resource/packages/ai/src/utils/transcript.ts",
    import.meta.url,
  );
  const { getCurrentTools } = await import(transcript.href);
  for (const mode of ["repeat", "replace", "readd"]) {
    const s = build();
    editTask(s, ({ request, context, schema }) => {
      const [write, read] = schema;
      const previous = { ...write, description: "old" };
      const initial = request.messages[0];
      if (mode === "repeat") initial.toolsAdded = [previous, read, write];
      else {
        initial.toolsAdded = [previous, read];
        const readd = mode === "readd";
        request.messages.push({
          role: "system",
          content: "",
          ...(readd ? { toolsRemoved: [{ name: read.name }] } : {}),
          toolsAdded: readd ? [write, read] : [write],
        });
        // Make the removed item first so its new position is observable.
        if (readd) initial.toolsAdded.reverse();
      }
      recapture(s, context, request.messages);
      assert.equal(
        JSON.stringify(getCurrentTools(request.messages)),
        JSON.stringify(schema),
      );
    });
    assert.deepEqual(
      [...nativeActions(s).values()].map((x) => x.issues),
      [[]],
      mode,
    );
  }
});

for (const [name, change] of Object.entries<Parameters<typeof editTask>[1]>({
  "old top-level tools": ({ request, schema }) => (request.tools = schema),
  "extra request key": ({ request }) => (request.extra = true),
  "wrong role": ({ context }) => (context.messages[0].role = "user"),
  "foreign tool reference": ({ context }) =>
    (context.messages[1].tool_call_id = "foreign"),
  "missing schema": ({ context }) => (context.tools_schema = null),
  "conflicting declaration": ({ schema }) => (schema[0].name = "other"),
  "changed description": ({ schema }) => (schema[0].description = "other"),
  "changed parameters": ({ schema }) => (schema[0].parameters.type = "number"),
  "duplicate schema": ({ schema }) => schema.push(schema[0]),
  "schema order": ({ schema }) => schema.reverse(),
  "provider order": ({ provider }) => provider.reverse(),
  "extra provider tool": ({ provider }) => provider.push(provider[0]),
  "missing strict": ({ provider }) => delete provider[0].function.strict,
  "changed strict": ({ provider }) => (provider[0].function.strict = true),
  "custom provider": ({ provider }) => (provider[0].type = "custom"),
  "provider extension": ({ provider }) => (provider[0].extra = true),
  "provider description": ({ provider }) =>
    (provider[0].function.description = "other"),
  "provider parameter order": ({ provider }) =>
    (provider[0].function.parameters = { properties: {}, type: "object" }),
  "wire order": ({ wire }) => wire.tools.reverse(),
  "wire duplicate": ({ wire }) => wire.tools.push(wire.tools[0]),
  "wire parameters": ({ wire }) => delete wire.tools[0].parameters,
}))
  test("reject rehashed Task declaration " + name, () => {
    const s = build();
    editTask(s, change);
    blocked(s);
  });

test("the raw tool schema is an ordered compact array with no duplicate keys", () => {
  for (const rewrite of [
    (raw: string) => raw + " ",
    (raw: string) => raw.replace('"name":', '"name":"other","name":'),
    (raw: string) =>
      raw.replace(
        '"type":"object","properties":{}',
        '"properties":{},"type":"object"',
      ),
    () => "{}",
  ]) {
    const s = build();
    editTask(s, ({ context, schema }) => {
      const raw = JSON.stringify(schema),
        next = rewrite(raw);
      assert.notEqual(raw, next);
      context.tools_schema = s.put(Buffer.from(next));
    });
    blocked(s, "ACTION_SCHEMA");
  }
});

test("a matching schema and provider cannot supply an absent transcript declaration", () => {
  for (const mode of [
    "missing",
    "removed",
    "nonsystem",
    "top-level-only",
    "out-of-order",
  ]) {
    const s = build();
    editTask(s, ({ request, context, schema }) => {
      const { messages } = request;
      if (mode === "missing") delete messages[0].toolsAdded;
      if (mode === "removed")
        messages.push({ role: "system", toolsRemoved: [{ name: "write" }] });
      if (mode === "nonsystem") messages[0].role = "user";
      if (mode === "top-level-only") {
        delete messages[0].toolsAdded;
        request.tools = schema;
      }
      if (mode === "out-of-order") messages[0].toolsAdded.reverse();
      recapture(s, context, messages);
    });
    blocked(s, mode === "top-level-only" ? "ACTION_CONTEXT" : "ACTION_SCHEMA");
  }
});

test("every call in a multi-call response needs a resolved tool", () => {
  for (const name of ["read", "undeclared"]) {
    const s = build(),
      wire = s.wires[0];
    const saved = s.mutations.find(
      (m) => m.row.state === "RESPONSE_SAVED",
    )!.row;
    const add = (message: RecordValue) =>
      message.content.push({
        type: "toolCall",
        id: "second",
        name,
        arguments: {},
      });
    const response = read(s, saved.response);
    add(response);
    saved.response = s.put(response);
    event(s, "agent.message", add);
    event(s, "model.response", add);
    wire.assistantToolCalls.push({
      seq: wire.seq,
      id: "second",
      name,
      argumentsText: "{}",
      parsedArguments: {},
    });
    if (name === "read")
      assert.deepEqual(
        [...nativeActions(s).values()].map((x) => x.issues),
        [[]],
      );
    else blocked(s, "ACTION_TOOLS");
  }
});

test("all four tool lists can agree and still lack the invocation target", () => {
  const s = build();
  editTask(s, ({ request, context, schema, provider, wire }) => {
    request.messages[0].toolsAdded.shift();
    recapture(s, context, request.messages);
    schema.shift();
    provider.shift();
    wire.tools.shift();
  });
  blocked(s, "ACTION_TOOLS");
});

test("Task context retains Core role projection and the tool result ID", () => {
  for (const wrong of [false, true]) {
    const s = build();
    editTask(s, ({ request, context }) => {
      const add = (
        raw: RecordValue,
        role: string,
        tool_call_id: string | null,
      ) => {
        request.messages.push(raw);
        context.messages.push({ role, tool_call_id, content: s.put(raw) });
      };
      add({ role: "assistant", content: [] }, "assistant", null);
      add(
        { role: "toolResult", toolCallId: "prior", content: [] },
        "tool",
        wrong ? "elsewhere" : "prior",
      );
      add({ role: "custom", content: "fixture" }, "user", null);
    });
    if (wrong) blocked(s, "ACTION_CONTEXT");
    else
      assert.deepEqual(
        [...nativeActions(s).values()].map((x) => x.issues),
        [[]],
      );
  }
});
