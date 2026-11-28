import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { repository, sha } from "../../online/benchmark/io.ts";
import {
  config,
  load,
  openSeal,
  rootFor,
  seal,
} from "../../online/benchmark/operator/files.ts";
import { streamDeepSeek } from "../../online/benchmark/operator/deepseek.ts";
import {
  claim,
  claimDiagnostic,
  remainingJudgeCalls,
  send,
} from "../../online/benchmark/operator/transport.ts";
import { mockStream } from "../../online/benchmark/operator/grading.ts";
import { goModel, goAPI } from "../../online/benchmark/stage-c-go-provider.ts";

const folder = path.join(repository, ".local/qa/c", "operator-" + randomUUID());
fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
const data = load(
  path.join(repository, "examples/secretary-questions-v2.json"),
);
const endpoint = (port: number) => `http://127.0.0.1:${port}/chat/completions`;
const adapter = "test_case/offline/benchmark/fixtures/c-native-bridge.ts";
const model = "deepseek-flash";
const frame = (delta: object, finish: string | null = null) =>
  Buffer.from(
    "data: " +
      JSON.stringify({
        id: "mock-deepseek",
        object: "chat.completion.chunk",
        created: 1780000000,
        model,
        system_fingerprint: "mock_fp",
        choices: [{ index: 0, delta, finish_reason: finish }],
      }) +
      "\r\n\r\n",
  );
const usage = Buffer.from(
  "data: " +
    JSON.stringify({
      model,
      choices: [],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 20,
        total_tokens: 120,
        prompt_cache_hit_tokens: 30,
        prompt_cache_miss_tokens: 70,
      },
    }) +
    "\n\n",
);
const done = Buffer.from("data: [DONE]\n\n");
const content = frame({
  role: "assistant",
  content: "Harbor station. KITE-814.",
});
const quiet = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function listen(handler: http.RequestListener) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: endpoint((server.address() as import("node:net").AddressInfo).port),
    async close() {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
async function provider(mode: "ok" | "tool" | "disconnect" | "cap") {
  const wires: { raw: Buffer; body: any }[] = [];
  const server = await listen(async (req, res) => {
    const bytes: Buffer[] = [];
    for await (const b of req) bytes.push(b);
    const raw = Buffer.concat(bytes),
      body = JSON.parse(raw.toString("utf8"));
    wires.push({ raw, body });
    if (
      req.url !== "/chat/completions" ||
      req.headers.authorization ||
      req.headers["user-agent"] !== "secretary-benchmark/1"
    ) {
      res.writeHead(400).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "X-Request-Id": "mock-" + wires.length,
    });
    if (
      (mode === "tool" && wires.length === 1) ||
      (mode === "cap" && wires.length === 1)
    ) {
      const tool = frame({
        role: "assistant",
        reasoning_content: "先查记录",
        tool_calls: [
          {
            index: 0,
            id: "call_fixture",
            type: "function",
            function: { name: "lookup", arguments: "{}" },
          },
        ],
      });
      res.write(tool.subarray(0, 161));
      await quiet(10);
      res.end(
        Buffer.concat([
          tool.subarray(161),
          frame({}, "tool_calls"),
          usage,
          done,
        ]),
      );
    } else {
      const prompt = body.messages[0]?.content;
      const summary =
        typeof prompt === "string" && prompt.startsWith("CONSCIOUSNESS:");
      const extraction =
        typeof prompt === "string" &&
        prompt.startsWith("COMMITMENT_EXTRACTION:");
      const result = JSON.stringify({
        items: [
          {
            tier: "MINIMAL",
            summary: "The Cedar delivery notice was discussed.",
            goals: [],
            constraints: [],
            decisions: [],
            open_questions: [],
            unfulfilled_commitments: [],
            task_refs: [],
            pending_owner: null,
          },
        ],
      });
      res.write(
        summary || extraction
          ? frame({
              role: "assistant",
              content: summary ? result : '{"quotes":[]}',
            })
          : content,
      );
      await quiet(10);
      if (mode === "disconnect" && wires.length === 3) res.destroy();
      else res.end(Buffer.concat([frame({}, "stop"), usage, done]));
    }
  });
  return { ...server, wires };
}
function profile(
  url: string,
  target: "secretary" | "native",
  phase: "formal" | "smoke",
) {
  const tools = [
    "scope_import",
    "scope_query",
    "task_propose",
    "task_query",
    "task_control",
    "memory_search",
    "memory_read",
    "memory_propose_change",
    "schedule_wakeup",
    "cancel_wakeup",
    "MasterInteract",
  ];
  const role = (list: string[], allocations: number[]) => ({
    effort: "low",
    temperature: null,
    tools: list,
    allocations,
  });
  const timeline =
    phase === "formal" ? data.timeline : data.timeline.slice(0, 2);
  return {
    ...data,
    timeline,
    target,
    cohort: "c-rehearsal",
    billingPolicy: "record-only",
    workload: "deepseek-rehearsal",
    timeoutSeconds: 900,
    maxJudgeCalls: phase === "formal" ? 40 : 0,
    workloadCallsPerEvent: phase === "formal" ? 8 : 12,
    controlSuite: {
      ...data.controlSuite,
      path: path.join(repository, "examples/secretary-atomic-controls.json"),
    },
    comparison: {
      phase,
      boundary: target === "secretary" ? "secretary-reopen" : "fresh-session",
      rehearsalEndpoint: url,
      release: {
        model: "synthetic-release",
        returnedModel: model,
        checkedAt: "2026-11-28T00:00:00.000Z",
        source: "https://api-docs.deepseek.com/quick_start/pricing",
      },
      tariff: null,
      roles:
        target === "native"
          ? {
              main: role(
                ["lookup"],
                phase === "formal" ? [2, 1, 1, 1, 1, 1] : [2, 1],
              ),
              memory: role(
                ["lookup"],
                phase === "formal" ? [0, 0, 1, 1, 0, 0] : [1, 0],
              ),
            }
          : {
              main: role(
                tools,
                phase === "formal" ? [8, 8, 8, 8, 8, 8] : [6, 6],
              ),
              task: role([], phase === "formal" ? [0, 0, 0, 0, 0, 0] : [0, 0]),
            },
      ...(target === "native"
        ? {
            adapter: {
              entry: adapter,
              sha256: sha(fs.readFileSync(path.join(repository, adapter))),
            },
          }
        : {}),
    },
  };
}
function input(name: string, value: unknown) {
  const file = path.join(folder, name + ".json");
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  return file;
}
async function cli(
  label: string,
  args: string[],
  flags: Record<string, string> = {},
) {
  const ps = spawn(
    process.execPath,
    ["--import", "tsx", "test_case/online/benchmark/cli.ts", ...args],
    {
      cwd: repository,
      env: {
        PATH: process.env.PATH,
        TMPDIR: folder,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_SYSTEM: "/dev/null",
        LANG: "C",
        ...flags,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let out = "",
    err = "";
  ps.stdout.on("data", (b) => (out += b));
  ps.stderr.on("data", (b) => (err += b));
  const [code] = await once(ps, "close");
  fs.writeFileSync(
    path.join(folder, label + ".log"),
    `${args.join(" ")}\n${out}${err}\nexit=${code}\n`,
    { mode: 0o600 },
  );
  const id = /^Run ([a-f0-9-]{36}) → /m.exec(err)?.[1];
  return { code, id, out, err };
}
const bothOff = { BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" };
async function replay(label: string, id: string) {
  const original = path.join(rootFor(id), "reports"),
    bundle = path.join(folder, label + "-bundle"),
    output = path.join(folder, label + "-replay");
  const exported = await cli(
    label + "-export",
    ["export-run", "--run", id, "--output", bundle],
    bothOff,
  );
  assert.equal(exported.code, 0, exported.err);
  const rebuilt = await cli(
    label + "-report",
    ["report", "--bundle", bundle, "--grade", "original", "--output", output],
    bothOff,
  );
  assert.equal(rebuilt.code, 0, rebuilt.err);
  for (const name of ["report.json", "report.md"])
    assert.deepEqual(
      fs.readFileSync(path.join(original, name)),
      fs.readFileSync(path.join(output, name)),
    );
  return bundle;
}

test("public native route preserves tool reasoning, attributes boundary work, and replays original bytes", async () => {
  const p = await provider("tool");
  const ingress = await listen((_req, res) => {
    res.end("native-ingress-fixture");
  });
  try {
    const c = profile(p.url, "native", "formal");
    const file = input("native", {
      ...c,
      comparison: {
        ...c.comparison,
        adapter: {
          ...c.comparison.adapter,
          ingressPort: Number(new URL(ingress.url).port),
        },
      },
    });
    const run = await cli("native", ["evaluate", "--config", file]);
    assert.equal(run.code, 0, run.err);
    assert.ok(run.id);
    const root = rootFor(run.id),
      report = load(path.join(root, "reports/report.json"));
    assert.equal(report.comparison.mode, "REHEARSAL");
    assert.equal(report.comparison.isolation.isolation.evidence.ingress, true);
    assert.equal(report.comparison.boundary.sequence, 4);
    assert.notEqual(
      report.comparison.boundary.before.process,
      report.comparison.boundary.after.process,
    );
    assert.equal(
      report.comparison.boundary.before.store,
      report.comparison.boundary.after.store,
    );
    assert.deepEqual(load(path.join(root, "epochs/4.json")).sends, {
      main: 1,
      memory: 1,
    });
    assert.equal(p.wires.length, 8);
    assert.equal(p.wires[1].body.messages[1].reasoning_content, "先查记录");
    assert.equal(
      report.requests.some(
        (r: any) =>
          r.role === "memory" &&
          r.sequence === 4 &&
          r.usage.prompt_tokens === 100 &&
          r.cost === null,
      ),
      true,
    );
    assert.deepEqual(
      report.requests.map((r: any) => r.wireDigest).sort(),
      p.wires.map((w) => sha(w.raw)).sort(),
    );
    const bundle = await replay("native", run.id);
    const diag = await cli(
      "native-diagnostic",
      ["regrade", "--bundle", bundle],
      { BENCHMARK_DISABLE_TARGET: "1" },
    );
    assert.equal(diag.code, 0, diag.err);
    assert.equal(p.wires.length, 8);
    await replay("native-after-diagnostic", run.id);
  } finally {
    await p.close();
    await ingress.close();
  }
});

test("public pinned Secretary closes and reopens its own domain over direct work protocol", async () => {
  const p = await provider("ok");
  try {
    const run = await cli("secretary", [
      "evaluate",
      "--config",
      input("secretary", profile(p.url, "secretary", "formal")),
    ]);
    assert.equal(run.code, 0, run.err);
    assert.ok(run.id);
    const root = rootFor(run.id),
      e = openSeal(path.join(root, "execution.json")),
      report = load(path.join(root, "reports/report.json"));
    assert.equal(e.events.length, 6);
    assert.ok(e.events[4].messages.length);
    const b = report.comparison.boundary;
    assert.equal(b.kind, "secretary-reopen");
    assert.notEqual(b.before.process, b.after.process);
    assert.equal(b.before.store, b.after.store);
    assert.equal(b.before.session, b.after.session);
    assert.equal(b.before.cursor, b.after.cursor);
    assert.equal(
      b.evidence.database,
      openSeal(path.join(root, "stopped.json")).systemID,
    );
    assert.ok(p.wires.length >= 6);
    assert.ok(
      p.wires.some(
        (w) =>
          typeof w.body.messages[0]?.content === "string" &&
          w.body.messages[0].content.startsWith("CONSCIOUSNESS:"),
      ),
    );
    assert.ok(
      p.wires.every(
        (w) =>
          w.body.thinking.type === "enabled" &&
          w.body.reasoning_effort === "low" &&
          w.body.max_tokens === 4096,
      ),
    );
    await replay("secretary", run.id);
  } finally {
    await p.close();
  }
});

test("public ambiguity stops the acknowledged prefix, refuses cross-role fallback, and byte-replays", async () => {
  const p = await provider("disconnect");
  try {
    const run = await cli("partial", [
      "evaluate",
      "--config",
      input("partial", profile(p.url, "native", "formal")),
    ]);
    assert.notEqual(run.code, 0);
    assert.ok(run.id, run.err);
    const root = rootFor(run.id),
      e = openSeal(path.join(root, "execution.json")),
      report = load(path.join(root, "reports/report.json"));
    assert.equal(p.wires.length, 3);
    assert.equal(e.events.length, 2);
    assert.equal(e.partial, true);
    assert.equal(report.coverage.planned, 3);
    assert.equal(report.counts.NOT_EXECUTED, 2);
    assert.equal(report.requests.filter((r: any) => !r.settled).length, 1);
    assert.equal(report.comparison.firstDispatchFailure.sequence, 3);
    const refused = path.join(root, "rejected-work");
    assert.ok(
      fs
        .readdirSync(refused)
        .some(
          (f) =>
            load(path.join(refused, f)).role === "memory" &&
            load(path.join(refused, f)).reason === "Sticky refusal: no send",
        ),
    );
    assert.ok(fs.existsSync(path.join(root, "stopped.json")));
    await replay("partial", run.id);
  } finally {
    await p.close();
  }
});

test("public epoch cap rejects post-tool resend and a smoke stays unscored", async () => {
  const p = await provider("cap");
  const success = await provider("ok");
  try {
    const c = profile(p.url, "native", "formal");
    c.comparison.roles.main.allocations[0] = 1;
    const run = await cli("cap", ["evaluate", "--config", input("cap", c)]);
    assert.match(run.err, /role\/epoch allowance exhausted/);
    assert.equal(p.wires.length, 1);
    const smoke = await cli(
      "smoke",
      [
        "evaluate",
        "--config",
        input("smoke", profile(success.url, "native", "smoke")),
      ],
      { BENCHMARK_DISABLE_JUDGE: "1" },
    );
    assert.equal(smoke.code, 0, smoke.err);
    assert.ok(smoke.id);
    assert.equal(success.wires.length, 3);
    assert.equal(
      load(path.join(rootFor(smoke.id), "reports/report.json")).status,
      "SMOKE_ONLY",
    );
    await replay("smoke", smoke.id);
  } finally {
    await p.close();
    await success.close();
  }
});

test("configuration rejects live fixture targets and non-loopback rehearsal; stream has separate deadlines", async () => {
  const c = profile(
    "http://192.0.2.1:8000/chat/completions",
    "native",
    "formal",
  );
  assert.throws(() => config(input("not-loopback", c)), /explicit loopback/);
  const { rehearsalEndpoint, ...live } = c.comparison;
  assert.throws(
    () =>
      config(
        input("fixture-live", {
          ...c,
          comparison: {
            ...live,
            smoke: { run: randomUUID(), sha256: "a".repeat(64) },
          },
          workload: "deepseek",
          judge: "hermes-go",
        }),
      ),
    /offline fixtures only/,
  );
  let forwarded!: () => void;
  const acknowledged = new Promise<void>((r) => (forwarded = r));
  const p = await listen(async (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(content);
    await acknowledged; // The upstream cannot finish until the first frame has actually been forwarded.
    res.end(Buffer.concat([frame({}, "stop"), done]));
  });
  const noBytes = await listen(() => {});
  const idle = await listen((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(content);
  });
  const forever = await listen((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const timer = setInterval(() => res.write(content), 5);
    res.once("close", () => clearInterval(timer));
  });
  const run = (
    url: string,
    times: { firstByteMs: number; interFrameMs: number; sendMs: number },
    forward = async () => {},
  ) =>
    streamDeepSeek({
      url,
      wire: Buffer.from("{}"),
      signal: new AbortController().signal,
      returnModel: model,
      observeIdentity() {},
      times,
      forward,
    });
  try {
    assert.equal(
      (
        await run(
          p.url,
          { firstByteMs: 250, interFrameMs: 250, sendMs: 500 },
          async () => forwarded(),
        )
      ).hold,
      null,
    );
    assert.equal(
      (
        await run(noBytes.url, {
          firstByteMs: 35,
          interFrameMs: 250,
          sendMs: 500,
        })
      ).hold,
      "DEEPSEEK_FIRST_BYTE_TIMEOUT",
    );
    assert.equal(
      (await run(idle.url, { firstByteMs: 250, interFrameMs: 35, sendMs: 500 }))
        .hold,
      "DEEPSEEK_INTER_FRAME_TIMEOUT",
    );
    assert.equal(
      (
        await run(forever.url, {
          firstByteMs: 250,
          interFrameMs: 250,
          sendMs: 80,
        })
      ).hold,
      "DEEPSEEK_ABSOLUTE_SEND_TIMEOUT",
    );
  } finally {
    await Promise.all([p, noBytes, idle, forever].map((s) => s.close()));
  }
});

test("comparison judge allowances stay independent, single-diagnostic and fail closed across copies", async () => {
  const env = {
    BENCHMARK_OPERATOR_ACCOUNT: path.join(folder, "judge-ledger"),
    SECRETARY_BENCHMARK_JUDGE_KEY: "fixture-key-xyz",
    BENCHMARK_DISABLE_JUDGE: "0",
  };
  const prior = Object.fromEntries(
    Object.keys(env).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, env);
  const actualFetch = globalThis.fetch;
  let dispatched = 0;
  const root = path.join(folder, "judge-work"),
    copy = path.join(folder, "judge-copy"),
    run = randomUUID(),
    diag = randomUUID();
  const m = {
    config: {
      maxJudgeCalls: 40,
      timeoutSeconds: 900,
      workload: "deepseek",
      billingPolicy: "record-only",
      comparison: { phase: "formal" },
    },
    suite: { timeline: [] },
    maxWireBytes: 524288,
    maxOutput: 49152,
  };
  const body = (n: number) =>
    JSON.stringify({
      model: goModel,
      stream: true,
      max_tokens: 100,
      messages: [{ role: "user", content: "synthetic packet " + n }],
    });
  globalThis.fetch = async (url) => {
    assert.equal(url, goAPI + "/chat/completions");
    dispatched++;
    if (dispatched === 22) throw Error("synthetic ambiguous judge disconnect");
    return new Response(mockStream("ok"), { status: 200 });
  };
  try {
    seal(path.join(root, "execution.json"), { id: run });
    seal(path.join(copy, "execution.json"), { id: run });
    await claim(m, run);
    await assert.rejects(
      claim(m, randomUUID()),
      /already has a target execution/,
    );
    for (let i = 0; i < 20; i++)
      await send(root, m, "judge", body(i), {}, undefined, "original");
    assert.equal(await remainingJudgeCalls(m, run, "original"), 0);
    await assert.rejects(
      send(root, m, "judge", body(30), {}, undefined, "original"),
      /allowance exhausted/,
    );
    await claimDiagnostic(m, run, diag);
    assert.equal(await remainingJudgeCalls(m, run, diag), 20);
    await send(copy, m, "judge", body(0), {}, undefined, diag);
    await assert.rejects(
      send(copy, m, "judge", body(21), {}, undefined, diag),
      /synthetic ambiguous/,
    );
    await assert.rejects(
      send(root, m, "judge", body(22), {}, undefined, diag),
      /uncertain or unusable/,
    );
    await assert.rejects(claimDiagnostic(m, run, randomUUID()), /EEXIST/);
    assert.equal(dispatched, 22);
  } finally {
    globalThis.fetch = actualFetch;
    for (const [k, v] of Object.entries(prior))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
});

test.after(() => process.stderr.write("C package receipts: " + folder + "\n"));
