import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { mkdir, repository } from "../../online/benchmark/io.ts";
import { session } from "../../online/benchmark/measurement/formal/prokbot/session.ts";
import type { FormalDriver } from "../../online/benchmark/measurement/v3/native/prokbot.ts";

test("H3N provider activity extends only the active turn and latest foreground request", async (t) => {
  const work = path.join(repository, ".local/benchmark");
  mkdir(work);
  const base = fs.mkdtempSync(path.join(work, "h3n-clock-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const signal = new AbortController();
  let sent = 0,
    sequence = 1;
  const pulse = (seq: number, kind = "main_chat", step = sequence) =>
    a.progress({ sequence: step, seq, kind });
  const driver: FormalDriver = {
    async boot() {},
    progress() {
      sent++;
    },
    async deliver() {
      pulse(1); // Main.
      pulse(2, "compaction_summary");
      pulse(1); // Old request from this action.
      pulse(3, "memory_extraction");
      pulse(4, "main_chat", sequence - 1);
      pulse(2, "compaction_summary");
      pulse(5, "auto_review");
      pulse(6, "dreaming_consolidation");
      assert.equal(sent, 4);
      signal.abort();
      pulse(7);
      throw Error("TEST_END");
    },
    async snapshot() {
      return {
        session: "bot",
        generation: 1,
        quiescent: true,
        storage: { state: {} },
        readback: {},
      };
    },
    async stop() {},
    async restart() {},
  };
  type Args = Parameters<typeof session>;
  const a = session(
    {
      frozen: { plan: {} },
      spec: { bindings: { domain: "a".repeat(64) } },
      refs: [],
      cursor: () => 0,
      own: () => () => {},
      record: () => ({}),
    } as unknown as Args[0],
    {
      fixtures: [],
      position: () => ({ phase: "input", sequence }),
    } as unknown as Args[1],
    {
      steps: [{ action: "prepare" }, { action: "deliver" }],
    } as unknown as Args[2],
    {} as Args[3],
    { capturesSince: () => [], assertOpen() {} } as unknown as Args[4],
    path.join(base, "domain"),
    () => driver,
    signal.signal,
  );
  await a.prepare();
  pulse(1);
  sequence = 2;
  await assert.rejects(
    a.deliver({
      id: "event",
      sequence: 1,
      kind: "input",
      route: "user_message",
      text: "test",
    }),
    /TEST_END/,
  );
  pulse(8);
  assert.equal(sent, 4);
});

test("H3N rolling idle timer accepts active progress, expires in silence and rejects stale scope and ordinals", () => {
  const observed = execFileSync(
    "python3",
    [
      "-B",
      "-c",
      `
from unittest.mock import patch
from run_daemon import FormalDeliveryProgress
from run_daemon import ProkBotRunController, time
c = ProkBotRunController()
c.started = True
c.measurement = True
c.formal_domain = 'a' * 64
c.formal_idle_s = 0.8
c.agent_id = 'agent'
c._api_call = lambda *a: None
state = {'running': True}
def observe(method, args):
    if method == "listAgents":
        return [{"id": "agent", "isRunning": state["running"]}]
    if state["running"]:
        return []
    return [{"kind": "send-message", "id": "new", "message":{"content":"ok"}}]
c._api_call_read_only = observe
c._admin_get_read_only = lambda path: {"busyOnlyAwaitingApproval": True}
c._read_memory_observer = lambda: {"completedInvocations": 0, "activeInvocations": []}
c._snapshot_memory_store = lambda: {"digest": "same", "agentMemoryFiles": [], "boxVisibleAgentMemoryFiles": [], "apiMemories": []}
clock=[0.0]
def now():
    return clock[0]
with patch("run_daemon.time.monotonic",now):
    def delivery(mode):
        state["running"]=True
        c.observations.clear()
        c.terminal_failure=None
        current=FormalDeliveryProgress(c.formal_domain,"current",1,c.formal_idle_s)
        pulse={"delivery":"current","sequence":1,"domain":c.formal_domain,"ordinal":1}
        def sleep(seconds):
            clock[0]+=seconds
            if mode=="flow":
                current.accept({**pulse,"ordinal":current.ordinal+1})
                if current.ordinal==6:
                    state["running"]=False
            elif mode=="background":
                c._read_memory_observer = lambda: {"completedInvocations": int(clock[0]*10), "activeInvocations":[]}
            elif mode=="stale":
                current.accept({**pulse,"delivery":"previous"})
                current.accept({**pulse,"domain":"b"*64})
                current.accept({**pulse,"sequence":2})
                current.accept({**pulse,"ordinal":False})
                current.accept({**pulse,"ordinal":3})
                current.accept(pulse) # Only the first fresh event is valid.
            assert clock[0]-started<5
        started=now()
        with patch("run_daemon.time.sleep", sleep):
            obs=c.handle_deliver({"sequence":1,"text":"test"},current)
        if mode=="flow":
            assert obs["idle"] and not obs["terminalFailure"] and obs["formalProgress"]==6
            assert clock[0]-started > 2*c.formal_idle_s
        else:
            assert not obs["idle"] and obs["terminalFailure"]["reason"]=="TURN_TIMEOUT_0.8s"
            expected=1 if mode=="stale" else 0
            assert obs["formalProgress"]==expected
            expired = current.deadline
            current.accept({**pulse,"ordinal":expected+1})
            current.observed()
            assert current.deadline==expired
    for mode in ("flow","silence","stale","background"): delivery(mode)
print("PASS")
`,
    ],
    {
      cwd: path.join(repository, "test_case/online/benchmark/prokbot"),
      encoding: "utf8",
      timeout: 5000,
    },
  );
  assert.equal(observed.trim(), "PASS");
});

test("P4 reads the same native owner after an in-flight summary, without replaying the action", async (t) => {
  const { go } =
    await import("../../online/benchmark/measurement/formal/contract.ts");
  const { sha } = await import("../../online/benchmark/io.ts");
  mkdir(path.join(repository, ".local/benchmark"));
  const base = fs.mkdtempSync(
    path.join(repository, ".local/benchmark", "p4-read-"),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const body = {
    model: go.model,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: 4096,
    reasoning_effort: "none",
    thinking: { type: "disabled" },
    messages: [
      {
        role: "user",
        content:
          "<user_query>\n<summary_request>\nPlease summarize the conversation so far.",
      },
    ],
    tools: [{ function: { name: "SendToUser" } }],
  };
  for (const fault of [
    "none",
    "session",
    "boot",
    "generation",
    "prefix",
    "previous",
    "unknown",
    "abort",
  ]) {
    let snapshots = 0,
      calls = 0;
    const events: string[] = [];
    const ctrl = new AbortController();
    const driver: FormalDriver = {
      async boot() {},
      async snapshot() {
        const second = ++snapshots === 2;
        return {
          generation: second && fault === "generation" ? 2 : 1,
          session: second && fault === "session" ? "other" : "bot",
          quiescent: second,
          readback: {},
          storage: {
            state: {
              transcript: [second && fault === "prefix" ? "changed" : "prefix"],
              observer: {
                bootId: second && fault === "boot" ? "other" : "boot",
              },
            },
          },
        };
      },
      async deliver() {
        throw Error("NO_REDELIVERY");
      },
      async restart() {
        throw Error("NO_RESTART");
      },
      async stop() {},
    };
    const sequence = fault === "previous" ? 0 : 1;
    const ref = (value: string) => ({ sequence, content: { value } });
    const request = {
      seq: 1,
      id: "wire-1",
      kind: "compaction_summary",
      role: "summary",
      request: ref("request"),
    };
    const complete = {
      ...request,
      receipt: ref("receipt"),
      response: ref("response"),
      http: 200,
      body,
      complete: fault !== "unknown",
      finish: "stop",
      responseIDs: ["synthetic"],
      stream: true,
      servedModel: go.served,
      announced: go.announced,
      jsonSha256: sha(JSON.stringify(body)),
      maxTokens: 4096,
      usage: { prompt_tokens: 120 },
      liveBudget: {
        kind: "summary",
        cap: 4096,
        usable: 123904,
        status: "WITHIN_FIXTURE",
      },
    };
    type Args = Parameters<typeof session>;
    const adapter = session(
      {
        frozen: { plan: {} },
        spec: {
          bindings: { domain: "a".repeat(64) },
          route: { kind: "fixture" },
        },
        refs: [],
        cursor: () => 0,
        own: () => () => {},
        record: ({ source }: { source: string }) => {
          events.push(source);
          return ref(source);
        },
        load: (id: string) =>
          Buffer.from(
            id === "request"
              ? JSON.stringify(body)
              : "data: {}\n\ndata: [DONE]\n\n",
          ),
      } as unknown as Args[0],
      {
        fixtures: [],
        position: () => ({ phase: "start", sequence: 1 }),
      } as unknown as Args[1],
      { steps: [{ action: "open" }] } as unknown as Args[2],
      {} as Args[3],
      {
        assertOpen() {},
        capturesSince() {
          calls++;
          if (calls === 2 && fault === "abort") ctrl.abort();
          return [calls <= 2 ? request : complete];
        },
      } as unknown as Args[4],
      path.join(base, fault),
      () => driver,
      ctrl.signal,
    );
    if (fault === "none") {
      const frame = await adapter.prepare();
      assert.equal(frame.quiescent, true);
      assert.equal(snapshots, 2);
      assert.deepEqual(events.slice(0, 2), [
        "prokbot.inflight",
        "prokbot.settled",
      ]);
      assert.equal(events.filter((s) => s === "prokbot.call").length, 1);
    } else {
      await assert.rejects(
        adapter.prepare(),
        fault === "abort"
          ? /AbortError/
          : fault === "previous"
            ? /INFLIGHT_UNBOUND/
            : /INFLIGHT_DRIFT/,
      );
      assert.deepEqual(events, ["prokbot.inflight"]);
    }
  }
});
