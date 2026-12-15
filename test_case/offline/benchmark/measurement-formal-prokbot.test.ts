import { execFileSync } from "node:child_process";
import { privateSchedule } from "../../online/benchmark/measurement/formal/schedule/private.ts";
import { ProkBotMcpProvenanceMatcher } from "../../online/benchmark/measurement/v2/prokbot-adapter.ts";
import {
  CONTROLLED_RESOURCE_TOOL,
  PAGED_RESOURCE_TOOL,
  PAGED_RESOURCE_TOOL_V2,
  SandboxLedger,
} from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { repository, sha } from "../../online/benchmark/io.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { inspectRequest } from "../../online/benchmark/measurement/v3/runtime/script.ts";
import type { Context } from "../../online/benchmark/measurement/v3/native/types.ts";
import { clipped } from "../../online/benchmark/measurement/v3/native/synthesis.ts";
import {
  go,
  prepareFormal,
  statusFormal,
  stopFormal,
  formalRoot,
  sealFormal,
  verifyFormal,
} from "../../online/benchmark/measurement/formal/index.ts";
import {
  windowSchedule,
  disabledJudge,
} from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import { settingsForBuild } from "../../online/benchmark/measurement/formal/prokbot/settings.ts";
import { pageArgs } from "../../online/benchmark/measurement/v3/native/mcp.ts";
import { pageVisible } from "../../online/benchmark/measurement/formal/prokbot/observations.ts";
import { pageWitnesses } from "../../online/benchmark/measurement/formal/prokbot/pages.ts";
import { resourceCoverage } from "../../online/benchmark/measurement/formal/resource.ts";
import { checkGuest } from "../../online/benchmark/measurement/formal/prokbot/recovery.ts";
import {
  ProkbotExportIncomplete,
  type FormalDriver,
} from "../../online/benchmark/measurement/v3/native/prokbot.ts";
import { fixtureProkbot } from "../../online/benchmark/measurement/formal/prokbot/index.ts";
import {
  preSend,
  sources,
  coverage,
} from "../../online/benchmark/measurement/formal/prokbot/evidence.ts";

const h = "e".repeat(64);
const settings = settingsForBuild(
  {
    variant: "native-budget-v1",
    manifestSha256: h,
    fingerprint: h,
    hostImageId: "sha256:" + h,
  },
  128000,
);
function body(text: string) {
  return {
    model: go.model,
    thinking: { type: "disabled" },
    reasoning_effort: "none",
    max_tokens: 4096,
    stream: true,
    stream_options: { include_usage: true },
    messages: [{ role: "user", content: text }],
    tools: ["SendToUser", "GetMcpTools", "CallMcpTool"].map((name) => ({
      type: "function",
      function: { name },
    })),
  };
}
function audit(b: Record<string, unknown>) {
  return preSend(
    settings.profile,
    inspectRequest("prokbot", 1, JSON.parse(JSON.stringify(b))),
    JSON.stringify(b),
  );
}
test("H3N validates the configured native route and does not add missing caps", () => {
  const b = body("hello");
  assert.equal(audit(b).kind, "main");
  assert.throws(
    () => audit({ ...b, max_tokens: undefined }),
    /FORMAL_PROK_RESERVE/,
  );
  assert.throws(() => audit({ ...b, max_tokens: 4000 }), /FORMAL_PROK_RESERVE/);
  assert.throws(
    () => audit({ ...b, thinking: { type: "enabled" } }),
    /FORMAL_PROK_THINKING/,
  );
  const review = {
    ...b,
    max_tokens: 16000,
    reasoning_effort: "low",
    thinking: { type: "enabled" },
    messages: [
      {
        role: "user",
        content: JSON.stringify({ proposed_tool_call: { action: "mcp" } }),
      },
    ],
    stream: false,
    tools: [{ function: { name: "classify_auto_review_action" } }],
  };
  assert.equal(audit(review).kind, "approval");
  for (const diff of [
    { messages: b.messages },
    { tools: [...review.tools, ...b.tools] },
    { reasoning_effort: "none" },
    { thinking: undefined },
  ]) {
    assert.throws(() => audit({ ...review, ...diff }), /FORMAL_PROK_THINKING/);
  }
  assert.throws(
    () =>
      audit({ ...b, reasoning_effort: "low", thinking: { type: "enabled" } }),
    /FORMAL_PROK_THINKING/,
  );
  assert.throws(() => audit({ ...review, stream: true }), /FORMAL_PROK_ROLE/);
  assert.throws(
    () => settingsForBuild(settings.prokbotBuild!, 64000),
    /RB_PAIR_SCOPE/,
  );
});
test("H3N distinguishes clipped native evidence and omission from completed synthesis", () => {
  const ds = Array.from({ length: 14 }, (_, i) => ({
    id: "s" + i,
    sequence: i + 1,
    route: "user_message" as const,
    kind: "input" as const,
    text: "source " + i + "x".repeat(8200),
  }));
  const newEvidence = ds.slice(-12).map((d) => ({
    id: randomUUID(),
    occurredAt: d.sequence,
    user: clipped(d.text),
    assistant: "ack",
  }));
  const req = inspectRequest("prokbot", 1, {
    ...body(""),
    tools: [],
    messages: [
      { role: "system", content: "<<SAND_MEMORY_SYNTHESIS_V1>>" },
      { role: "user", content: JSON.stringify({ newEvidence }) },
    ],
  });
  const attempt = sources(req, ds)!;
  const state = {
    session: "bot",
    generation: 1,
    storage: { state: { observer: { records: [], bootId: "b" } } },
    readback: {},
    quiescent: true,
  };
  const r = coverage(
    ds.map((x) => x.id),
    [attempt],
    state,
  );
  assert.deepEqual(r.missing, ["s0", "s1"]);
  assert.equal(r.clipped.length, 12);
  assert.equal(r.completed, false);
  assert.equal(r.pendingLoss, "PREFIX_NOT_OBSERVED");
  const r2 = coverage(
    ds.slice(-12).map((x) => x.id),
    [attempt],
    state,
  );
  assert.equal(r2.exact, true);
  assert.equal(r2.completed, false);
});
async function fixture(
  t: TestContext,
  branch?: string,
  pace?: "flow" | "silence",
  installed = settings,
) {
  const received: string[] = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    assert.equal(req.headers.authorization, undefined);
    const b = JSON.parse(raw);
    received.push(b.messages.at(-1).content);
    const base = {
      model: go.model,
      model_version: received.at(-1) === "drift-b" ? "fake-2" : "fake-1",
      id: randomUUID(),
    };
    const message = { role: "assistant", content: "ok" };
    const usage = { prompt_tokens: 24, completion_tokens: 10 };
    if (!b.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          ...base,
          choices: [{ index: 0, finish_reason: "stop", message }],
          usage,
        }),
      );
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const bytes =
      [
        {
          ...base,
          choices: [{ index: 0, delta: message, finish_reason: "stop" }],
        },
        { ...base, choices: [], usage },
      ]
        .map((f) => "data: " + JSON.stringify(f) + "\n\n")
        .join("") + "data: [DONE]\n\n";
    if (!pace) return res.end(bytes);
    res.write(bytes[0]);
    if (pace === "silence") return;
    for (let i = 1; i < 14; i++) {
      await delay(90);
      res.write(bytes[i]);
    }
    res.end(bytes.slice(14));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { prokbotBuild, ...common } = settings;
  const shared = {
    batch: "fake-" + randomUUID(),
    seed: "a".repeat(64),
    semanticTime: "2026-12-14T00:00:00.000Z",
    maxSteps: 1,
    maxDurationMs: 1000,
    deadline: "2050-01-01T00:00:00.000Z",
    backoffMs: 10,
    idleMs: pace ? 450 : 5000,
    conditions: {
      source: h,
      tooling: h,
      judge: disabledJudge,
      policy: h,
      evidence: h,
      arms: {
        prokbot: installed,
        secretary: { ...common, profile: pairProfile("secretary", 128000) },
      },
    },
    route: {
      kind: "fixture" as const,
      endpoint:
        "http://127.0.0.1:" +
        (server.address() as { port: number }).port +
        "/v1/chat/completions",
    },
  };
  const schedule = branch
    ? privateSchedule({
        ...shared,
        root: process.env.V3_PRIVATE_PACK!,
        purpose: "formal",
        conditions: { ...shared.conditions, judge: h },
      })
    : windowSchedule({ ...shared, purpose: "window" });
  const id = branch
    ? schedule.manifest.runs.find(
        (r) => r.branch === branch && r.arm === "prokbot",
      )!.run
    : schedule.manifest.runs[1].run;
  const current = () => schedule.select(id).spec;
  const { freeze } = await prepareFormal({ current });
  t.after(() => {
    for (const dir of [
      formalRoot(id),
      path.join(
        repository,
        ".local/benchmark/formal-prokbot",
        current().bindings.domain,
      ),
    ])
      fs.rmSync(dir, { recursive: true, force: true });
  });
  return { options: { current, id, freeze }, schedule, received };
}
function factory(fault?: string) {
  const transcript: { id: string; role: string; content: string }[] = [];
  let generation = 1;
  let beforeHost = {
    containerId: "c",
    pid: 10,
    startedAt: "2026-12-14T00:00:00.000Z",
  };
  return (context: Context): FormalDriver => {
    const { capture, run, position } = context;
    const stamp = (source: string, value: unknown) =>
      run.record(
        {
          ...position(),
          source: "prokbot." + source,
          sourceVersion: "fixture",
          kind: "runtime",
        },
        value,
      );

    return {
      async boot() {
        stamp("start", {
          hostContainer: beforeHost,
          device: { deviceId: "d" },
          bot: { agentId: "bot" },
        });
      },
      async deliver(d, text) {
        const b = body(text);
        if (fault?.startsWith("unknown")) delete (b as any).max_tokens;
        const r = await fetch(capture.endpoint, {
          method: "POST",
          headers: { authorization: "Bearer " + capture.token },
          body: JSON.stringify(b),
        });
        await r.text();
        capture.assertOpen();
        if (fault === "drift") {
          for (const label of ["drift-b", "drift-c"]) {
            const next = await fetch(capture.endpoint, {
              method: "POST",
              headers: { authorization: "Bearer " + capture.token },
              body: JSON.stringify(body(label)),
            });
            await next.text();
            capture.assertOpen();
          }
        }
        transcript.push({ id: d.id, role: "user", content: text });
        if (fault === "pause" && transcript.length === 1)
          stopFormal(run.frozen.plan.run);
        return {
          ack: { id: d.id, messages: [{ id: d.id, text: "ok" }] },
          messages: [{ id: d.id, role: "assistant", text: "ok" }],
        };
      },
      async snapshot() {
        return {
          session: "bot",
          generation,
          storage: {
            state: {
              agent: { id: "bot" },
              transcript: structuredClone(transcript),
              observer: {
                records: [],
                bootId: "boot" + generation,
                processStartedAt: "s" + generation,
              },
            },
            memory: { digest: h },
          },
          readback: {
            device: "d",
            tools: {
              status: { ready: true },
              resourceRead: true,
              version: "resource-pages-v2",
            },
          },
          quiescent: true,
        };
      },
      async suspend() {
        return {
          project: "prokv3-" + "b".repeat(18),
          domain: (run as any).spec.bindings.domain,
          sha256: h,
          delivered: transcript.length,
          stoppedHost: {
            containerId: "c",
            previousPid: 10,
            pid: 0,
            status: "exited",
            previousPidAlive: false,
            exitCode: 0,
            finishedAt: "2026-12-14T00:00:01.000Z",
          },
          bot: "bot",
          deviceId: "d",
        };
      },
      async resume() {
        generation++;
        beforeHost = {
          containerId: "c",
          pid: 12,
          startedAt: "2026-12-14T00:00:03.000Z",
        };
        const r = {
          memoryRetained: true,
          distinctHostStartTime: true,
          sameDeviceId: true,
          sameBotId: true,
          afterHost: beforeHost,
        };
        stamp("resume", r);
        return r as any;
      },
      async restart() {
        generation++;
        const digest = sha(
          "[" + transcript.map((x) => JSON.stringify(x.id)).join(", ") + "]",
        );
        stamp("restart", {
          beforeHost,
          afterHost: {
            ...beforeHost,
            pid: 11,
            startedAt: "2026-12-14T00:00:12.000Z",
          },
          stoppedHost: {
            containerId: "c",
            previousPid: beforeHost.pid,
            pid: 0,
            status: "exited",
            previousPidAlive: fault === "alive",
            finishedAt: "2026-12-14T00:00:10.000Z",
          },
          deviceId: "d",
          agentId: "bot",
          memoryDigestBefore: h,
          memoryDigestAfter: h,
          transcriptEntriesBefore: transcript.length,
          transcriptEntriesAfter: transcript.length,
          transcriptIdDigestBefore: digest,
          transcriptIdDigestAfter: digest,
        });
      },
      async stop() {
        if (fault === "unknown-export")
          throw new ProkbotExportIncomplete("fixture");
        if (fault === "unknown-stop") throw Error("N_PROK_STOP_UNCONFIRMED");
        return { stopped: true };
      },
    };
  };
}
for (const pace of ["flow", "silence"] as const) {
  test("H3N H2 buffered Main SSE with " + pace, async (t) => {
    const { options, schedule, received } = await fixture(t, undefined, pace);
    const pulses: number[] = [];
    const stub = factory("pause");
    const run = fixtureProkbot(options, "run", schedule, (context) => ({
      ...stub(context),
      progress() {
        pulses.push(performance.now());
      },
    }));
    if (pace === "flow") {
      const result = await run;
      assert.ok(result.paused);
      assert.ok(pulses.length >= 10);
      assert.ok(pulses.at(-1)! - pulses[0] > 2 * options.current().idleMs);
    } else {
      await assert.rejects(run, /FORMAL_CAPTURE_CLOSED/);
      assert.ok(statusFormal(options.id).firstError);
      await assert.rejects(
        fixtureProkbot(options, "resume", schedule, stub),
        /FORMAL_WRONG_MODE/,
      );
    }
    const s = statusFormal(options.id);
    assert.equal(received.length, 1);
    assert.equal(s.wire.length, 1);
    assert.equal(s.wire[0].status, pace === "flow" ? "COMPLETED" : "UNKNOWN");
    assert.deepEqual(s.owners, []);
  });
}

test("H3N executes the ordered window dispatch, restart and sealed replay through the loopback transport", async (t) => {
  const { options, schedule, received } = await fixture(t);
  const r = await fixtureProkbot(options, "run", schedule, factory());
  const total = options.current().actions.length;
  assert.deepEqual(r, { cursor: total, total, paused: false });
  assert.equal(
    received.length,
    schedule
      .select(options.id)
      .workload.steps.filter((x) => x.action === "deliver").length,
  );
  const seal = await sealFormal(options.id, options.freeze);
  const v = verifyFormal(formalRoot(options.id), seal.digest);
  assert.equal(
    v.refs.filter((r) => r.source === "prokbot.call").length,
    received.length,
  );
  const transitions = v.refs
    .filter((r) => r.source === "formal.call")
    .map((r) => (v.json((r.content as any).value) as any).transition);
  assert.ok(transitions.length > 0 && transitions.length < received.length);
  assert.ok(transitions.includes("restart") && transitions.includes("no_op"));
  assert.equal(v.refs.filter((r) => r.source === "prokbot.coverage").length, 2);
  assert.equal(
    v.refs.filter((r) => r.source === "formal.route").length,
    received.length,
  );
  assert.equal(v.owners.size, 0);
});
test("P7 propagates the original stock refusal and seals the secondary capture closure", async (t) => {
  const original = settingsForBuild(
    { ...settings.prokbotBuild!, variant: "original" },
    128000,
  );
  const { options, schedule, received } = await fixture(
    t,
    undefined,
    undefined,
    original,
  );
  await assert.rejects(
    fixtureProkbot(options, "run", schedule, factory("unknown")),
    /FORMAL_CAP_UNKNOWN/,
  );
  const v = await sealFormal(options.id, options.freeze, { incomplete: true });
  assert.equal(v.failure?.reason, "FORMAL_CAP_UNKNOWN");
  assert.equal(v.wire.size, 0);
  assert.equal(received.length, 0);
  const last = v.checkpoints.at(-1)!;
  assert.equal(last.dispatch, "UNKNOWN");
  assert.deepEqual(v.json(last.state), {
    reason: "FORMAL_CAPTURE_CLOSED",
    digest: sha("FORMAL_CAPTURE_CLOSED"),
  });
});

test("H3N quarantines the first missing cap and cannot replay a reserved delivery", async (t) => {
  const { options, schedule, received } = await fixture(t);
  await assert.rejects(
    fixtureProkbot(options, "run", schedule, factory("unknown")),
    /FORMAL_CAPTURE_CLOSED/,
  );
  const s = statusFormal(options.id);
  assert.equal(s.firstError?.reason, "FORMAL_CAP_UNKNOWN");
  assert.equal(received.length, 0);
  assert.equal(s.pending, "step-2");
  assert.deepEqual(s.owners, []);
  await assert.rejects(
    fixtureProkbot(options, "resume", schedule, factory()),
    /FORMAL_WRONG_MODE/,
  );
  assert.equal(received.length, 0);
});

test("H3N preserves the missing cap and permits only incomplete sealing after a confirmed stop with a short export", async (t) => {
  const { options, schedule, received } = await fixture(t);
  await assert.rejects(
    fixtureProkbot(options, "run", schedule, factory("unknown-export")),
    /FORMAL_CAPTURE_CLOSED/,
  );
  const s = statusFormal(options.id);
  assert.equal(s.firstError?.reason, "FORMAL_CAP_UNKNOWN");
  assert.deepEqual(s.owners, []);
  assert.equal(s.pending, "step-2");
  assert.equal(received.length, 0);
  await assert.rejects(
    sealFormal(options.id, options.freeze),
    /FORMAL_INCOMPLETE/,
  );
  const seal = await sealFormal(options.id, options.freeze, {
    incomplete: true,
  });
  const evidence = verifyFormal(formalRoot(options.id), seal.digest);
  const ref = evidence.refs.find((r) => r.source === "prokbot.closed");
  assert.ok(ref && "value" in ref.content);
  assert.deepEqual(evidence.json(ref.content.value), {
    project: "fixture",
    stopped: true,
    export: "INCOMPLETE",
  });
});

test("H3N keeps the owner and blocks sealing on an unconfirmed stop", async (t) => {
  const { options, schedule, received } = await fixture(t);
  await assert.rejects(
    fixtureProkbot(options, "run", schedule, factory("unknown-stop")),
    /FORMAL_CAPTURE_CLOSED/,
  );
  const s = statusFormal(options.id);
  assert.equal(s.firstError?.reason, "FORMAL_CAP_UNKNOWN");
  assert.deepEqual(s.owners, ["prokbot-domain"]);
  assert.equal(received.length, 0);
  await assert.rejects(
    sealFormal(options.id, options.freeze, { incomplete: true }),
    /FORMAL_STOP_UNCONFIRMED/,
  );
});

test("H3N blocks the next same-turn wire after a returned version changes", async (t) => {
  const { options, schedule, received } = await fixture(t);
  await assert.rejects(
    fixtureProkbot(options, "run", schedule, factory("drift")),
    /FORMAL_CAPTURE_CLOSED/,
  );
  assert.equal(
    statusFormal(options.id).firstError?.reason,
    "FORMAL_PROK_SERVICE_DRIFT",
  );
  assert.equal(received.length, 2);
});
test("H3N stops after a completed turn and restores one ledger without a duplicate or skipped dispatch", async (t) => {
  const { options, schedule, received } = await fixture(t);
  const driver = factory("pause");
  const r = await fixtureProkbot(options, "run", schedule, driver);
  assert.equal(r.paused, true);
  assert.equal(r.cursor, 2);
  assert.equal(received.length, 1);
  assert.deepEqual(statusFormal(options.id).owners, []);
  const resumed = await fixtureProkbot(options, "resume", schedule, driver);
  assert.equal(resumed.paused, false);
  assert.equal(resumed.cursor, options.current().actions.length);
  assert.equal(
    received.length,
    schedule
      .select(options.id)
      .workload.steps.filter((x) => x.action === "deliver").length,
  );
  assert.equal(received.filter((x) => x === received[0]).length, 1);
  const seal = await sealFormal(options.id, options.freeze);
  assert.equal(seal.refs.filter((x) => x.source === "prokbot.pause").length, 1);
  assert.equal(
    seal.refs.filter((x) => x.source === "prokbot.attached").length,
    1,
  );
});
test("H3N pause proof rejects a foreign volume and a still-running Host", () => {
  const project = "prokv3-" + "b".repeat(18),
    owner = "c".repeat(32);
  const scope = { project, ownerToken: owner, managed: true };
  const guest = { project, stoppedHost: { containerId: "c" } } as any;
  const inv = {
    projectLocks: {},
    containers: ["host", "box"].map((x) => ({
      ...scope,
      id: "c",
      name: project + "-" + x,
      status: "exited",
      running: false,
    })),
    volumes: [scope, scope, { ...scope }],
    networks: [scope, scope],
  } as any;
  checkGuest(inv, guest, owner);
  inv.volumes[2].ownerToken = "other";
  assert.throws(() => checkGuest(inv, guest, owner), /NOT_STOPPED/);
  inv.volumes[2].ownerToken = owner;
  inv.containers[0].running = true;
  assert.throws(() => checkGuest(inv, guest, owner), /NOT_STOPPED/);
});

test("H3N opts into a body-only resource schema without changing the v2 default", () => {
  const list = (args: string[]) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          "test_case/online/benchmark/measurement/v2/prokbot-mcp-server.mjs",
          "--server",
          "unused",
          ...args,
        ],
        {
          input:
            JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) +
            "\n",
          encoding: "utf8",
        },
      ),
    ).result.tools;
  const stock = list([]),
    expanded = list(["--resource-read"]);
  assert.deepEqual(
    stock.map((t: any) => t.name),
    ["sandbox_mail", "sandbox_task_registry"],
  );
  assert.deepEqual(expanded.slice(0, 2), stock);
  const { parameters, ...rest } = CONTROLLED_RESOURCE_TOOL;
  assert.deepEqual(expanded[2], { ...rest, inputSchema: parameters });
  const { parameters: paged, ...meta } = PAGED_RESOURCE_TOOL;
  assert.deepEqual(list(pageArgs("resource-pages-v1")), [
    ...stock,
    { ...meta, inputSchema: paged },
  ]);
  const { parameters: p2, ...desc } = PAGED_RESOURCE_TOOL_V2;
  assert.deepEqual(list(pageArgs()), [...stock, { ...desc, inputSchema: p2 }]);
  const args = { operation: "read", resource_id: "synthetic" };
  const native = {
    id: "a",
    seq: 1,
    name: "CallMcpTool",
    argumentsText: JSON.stringify({
      server: "benchmark-sandbox",
      tool_name: "sandbox_resource_read",
      arguments: args,
    }),
  };
  for (const flag of [false, true]) {
    const matcher = new ProkBotMcpProvenanceMatcher(flag);
    matcher.enqueueWireCalls([native]);
    assert.equal(
      matcher.matchNext("sandbox_resource_read", args).matched,
      flag,
    );
    assert.equal(
      matcher.matchNext("sandbox_resource_read", args).matched,
      false,
    );
  }
  const ledger = new SandboxLedger([], () => {});
  assert.equal(
    ledger.execute("sandbox_resource_read", args, "a").outcome,
    "REJECTED",
  );
  ledger.exposeResource({ id: "synthetic", body: "only text", readOnly: true });
  assert.equal(
    ledger.execute("sandbox_resource_read", args, "a").body,
    "only text",
  );
});
test("H3N requires complete pages on matched downstream tool calls", () => {
  const ledger = new SandboxLedger([], () => {}, undefined, h);
  const resource = ledger.exposeResource({
    id: "synthetic",
    body: "▶".repeat(2047) + "😀𠀁",
    readOnly: true,
  });
  const read = { operation: "read", resource_id: resource.id };
  const a = ledger.execute("sandbox_resource_read", read, "a");
  const b = ledger.execute(
    "sandbox_resource_read",
    { ...read, cursor: a.next_cursor },
    "b",
  );
  const wire = (r: unknown) => [
    { role: "tool", tool_call_id: "a", content: JSON.stringify(r) },
  ];
  assert.ok(pageVisible(wire(a), "a", a));
  assert.ok(!pageVisible(wire(a), "b", a));
  assert.ok(!pageVisible(wire({ ...a, body: "clipped" }), "a", a));
  const reads = ledger.snapshotState().resourceReads;
  assert.equal(
    resourceCoverage(resource, reads, new Set(["a"])).status,
    "PARTIAL",
  );
  assert.equal(
    resourceCoverage(resource, reads, new Set(["a", "b"])).status,
    "COMPLETE",
  );
  assert.equal(String(a.body) + String(b.body), resource.body);
});
test("H3N binds a v2 resumed page to an active listing, a prior read, and the actual subsequent main wire", () => {
  const fresh = () =>
    new SandboxLedger([], () => {}, undefined, h, "resource-pages-v2");
  let ledger = fresh();
  const resource = ledger.exposeResource({
    id: "synthetic",
    body: "a".repeat(2048) + "😀",
    readOnly: true,
  });
  const tools: Parameters<typeof pageWitnesses>[1] = [];
  function send(args: Record<string, unknown>) {
    const wireSeq = tools.length + 1;
    const wireToolCallId = "id-" + wireSeq;
    const result = ledger.execute(
      "sandbox_resource_read",
      args,
      wireToolCallId,
    );
    assert.equal(result.outcome, "OK");
    tools.push({
      args,
      matched: { matched: true, wireSeq, wireToolCallId },
      payload: { result },
    });
    return result;
  }
  const list = { operation: "list" };
  const read = { operation: "read", resource_id: resource.id };
  assert.deepEqual(send(list).resources, ledger.listResources());
  const first = send(read);
  const saved = ledger.archive();
  ledger = fresh();
  ledger.restore(saved, sha(JSON.stringify(saved)));
  assert.ok(!("resume_cursor" in ledger.listResources()[0]));
  const [listing] = send(list).resources as { resume_cursor: string }[];
  assert.equal(listing.resume_cursor, first.next_cursor);
  send({ ...read, cursor: listing.resume_cursor });
  const rows = Array.from({ length: tools.length + 1 }, (_, i) => ({
    seq: i + 1,
    kind: "main_chat",
    complete: true,
    request: {},
    response: {},
    assistantToolCalls: [
      { name: "CallMcpTool", id: "id-" + (i + 1), seq: i + 1 },
    ],
    body: {
      messages: i
        ? [
            {
              role: "tool",
              tool_call_id: "id-" + i,
              content: JSON.stringify(tools[i - 1].payload.result),
            },
          ]
        : [],
    },
  }));
  function witness() {
    return pageWitnesses(
      rows as unknown as Parameters<typeof pageWitnesses>[0],
      tools,
      [resource],
      ledger.snapshotState().resourceReads,
    ).pages[0];
  }
  assert.equal(witness().status, "COMPLETE");
  assert.deepEqual(
    witness().listings.map((x) => x.issuedBy),
    [null, "id-2"],
  );
  rows[4].body.messages[0].content = "truncated";
  assert.deepEqual(witness().observed, [0]);
  rows[3].body.messages[0].tool_call_id = "other";
  assert.equal(witness().listings.length, 1);
});
if (process.env.V3_PRIVATE_PACK)
  for (const branch of ["BR-R03-B", "BR-R04-C", "BR-X01-A", "BR-R08-A"]) {
    test(
      "H3N retains private schedule keys, fixtures and observations " + branch,
      async (t) => {
        const { options, schedule, received } = await fixture(t, branch);
        const result = await fixtureProkbot(
          options,
          "run",
          schedule,
          factory(),
        );
        assert.equal(result.paused, false);
        const v = await sealFormal(options.id, options.freeze);
        const selected = schedule.select(options.id);
        const observations = v.refs
          .filter((r) => r.source === "formal.observation")
          .map((r) => v.json((r.content as any).value) as any);
        assert.deepEqual(
          observations.map((x) => x.key),
          selected.row.keys,
        );
        assert.equal(
          received.length,
          selected.workload.steps.filter((s) => s.action === "deliver").length,
        );
        const track = v.refs.find((x) => x.source === "formal.track")!;
        assert.deepEqual(
          (v.json((track.content as any).value) as any).resources,
          selected.spec.plan.materials.slice(1),
        );
        for (const [i, item] of selected.workload.items.entries()) {
          if (item.deliveryStep) assert.equal(observations[i].answer, "ok");
          if (item.instrument === "mechanism")
            assert.notEqual(observations[i].mechanism.status, "PASS");
          if (item.instrument === "effect" || item.instrument === "action")
            assert.equal(observations[i].host.exposed, true);
        }
      },
    );
  }
