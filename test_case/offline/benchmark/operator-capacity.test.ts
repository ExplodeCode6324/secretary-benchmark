import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";
import { getModel } from "@earendil-works/pi-ai/compat";
import { assertRequestBudget, requestBudget } from "../../../sut/secretary/src/pi_secretary/src/budget.ts";
import type { AgentMessage } from "../../../sut/secretary/src/pi_secretary/src/model.ts";
import type { AuthorizationRequest, Operation } from "../../../sut/secretary/src/pi_secretary/src/contracts.ts";
import type { App } from "../../../sut/secretary/src/pi_secretary/src/app.ts";
import { Store } from "../../../sut/secretary/src/pi_secretary/src/store.ts";
import { repository, sha } from "../../online/benchmark/io.ts";
import {
  goAPI,
  goBaseRates,
  goCanonicalModel,
  goCatalogue,
  goModel,
  goModelRule,
  goVersion,
} from "../../online/benchmark/stage-c-go-provider.ts";
import { verifyBundle } from "../../online/benchmark/operator/bundle.ts";
import { verifySmoke } from "../../online/benchmark/operator/cli.ts";
import {
  directModel,
  goWorkRoute,
  validateComparison,
  workLimits,
} from "../../online/benchmark/operator/comparison.ts";
import { deepSeekGateway } from "../../online/benchmark/operator/deepseek.ts";
import {
  bound,
  config,
  load,
  manifest,
  openSeal,
  rootFor,
  seal,
} from "../../online/benchmark/operator/files.ts";
import {
  comparisonConfigCommand,
  comparisonProfile,
} from "../../online/benchmark/operator/native-profile.ts";
import {
  secretaryParkedWorldCondition,
  secretaryParkedWorldSystem,
  secretaryWideContextCondition,
  secretaryWideContextPolicy,
} from "../../online/benchmark/operator/secretary-capacity.ts";
import { captureParkedWorld } from "../../online/benchmark/operator/secretary-drain.ts";
import { buildDeepSeekTextSse } from "../../online/benchmark/pi/broker.ts";

const folder = path.join(repository, ".local/qa/capacity", "run-" + randomUUID());
fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
const checkedAt = "2026-12-01T00:00:00.000Z";
const bothOff = { BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" };

const catalogue = {
  id: goModel,
  canonical_id: goCanonicalModel,
  name: goVersion,
  api: { "chat-completions": { base_url: goAPI } },
  limit: { context: 1_000_000, output: 384_000 },
  go: { training: false, zdr: true, monthly_usage: { go: 100, "go-plus": 200, "go-teams": 105 } },
  capabilities: { tools: { supported: true }, reasoning: { effort: ["low", "high", "max"] } },
  cost: {
    text: { input: { price: 0.15, cache: { read: 0.003 } }, output: { price: 0.6 } },
    multipliers: [
      {
        when: {
          utc_days: { in: ["mon", "tue", "wed", "thu", "fri"] },
          any: [
            { all: [{ utc_hours: { gte: "01:00" } }, { utc_hours: { lt: "04:00" } }] },
            { all: [{ utc_hours: { gte: "06:00" } }, { utc_hours: { lt: "10:00" } }] },
          ],
        },
        factor: 2,
      },
    ],
  },
};

const goSettings = {
  workProfile: goWorkRoute.profile,
  release: {
    model: goVersion,
    checkedAt,
    source: goCatalogue,
    returnedModel: goModel as string,
    catalogueSha256: goModelRule(catalogue, checkedAt).provenance_sha256,
  },
  tariff: { checkedAt, source: goCatalogue, ...goBaseRates },
};

const directSettings = {
  release: {
    model: "deepseek-flash-synthetic",
    returnedModel: directModel,
    checkedAt,
    source: "https://api-docs.deepseek.com/quick_start/pricing",
  },
  tariff: null,
};

function frame(delta: object, finish: string | null = null, model = directModel) {
  return Buffer.from(
    "data: " +
      JSON.stringify({
        id: "mock-capacity",
        object: "chat.completion.chunk",
        created: 1780000000,
        model,
        system_fingerprint: "mock_fp",
        choices: [{ index: 0, delta, finish_reason: finish }],
      }) +
      "\r\n\r\n",
  );
}

function usageFrame(promptTokens: number, completionTokens = 20, model = directModel) {
  return Buffer.from(
    "data: " +
      JSON.stringify({
        model,
        choices: [],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
          prompt_cache_hit_tokens: 0,
          prompt_cache_miss_tokens: promptTokens,
        },
      }) +
      "\n\n",
  );
}

const doneFrame = Buffer.from("data: [DONE]\n\n");

async function listen(handler: http.RequestListener) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as import("node:net").AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/chat/completions`,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

function writeJson(name: string, value: unknown) {
  const file = path.join(folder, name + ".json");
  fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
  return file;
}

async function cli(label: string, args: string[], flags: Record<string, string> = {}, onRun?: (id: string) => void) {
  const ps = spawn(
    process.execPath,
    ["--import", "tsx", "test_case/online/benchmark/cli.ts", ...args],
    {
      cwd: repository,
      env: {
        PATH: process.env.PATH,
        TMPDIR: folder,
        LANG: "C",
        ...flags,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let out = "",
    err = "";
  ps.stdout.on("data", (b) => (out += b));
  ps.stderr.on("data", (b) => {
    err += b;
    const id = /^Run ([a-f0-9-]{36}) → /m.exec(err)?.[1];
    if (id && onRun) {
      onRun(id);
      onRun = undefined;
    }
  });
  const [code] = await once(ps, "close");
  fs.writeFileSync(
    path.join(folder, label + ".log"),
    `${args.join(" ")}\n${out}${err}\nexit=${code}\n`,
    { mode: 0o600 },
  );
  const id = /^Run ([a-f0-9-]{36}) → /m.exec(err)?.[1];
  return { code, id, out, err };
}

async function replay(label: string, id: string) {
  const original = path.join(rootFor(id), "reports");
  const bundle = path.join(folder, label + "-bundle");
  const output = path.join(folder, label + "-replay");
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
  for (const name of ["report.json", "report.md"]) {
    assert.deepEqual(
      fs.readFileSync(path.join(original, name)),
      fs.readFileSync(path.join(output, name)),
    );
  }
  return bundle;
}

test("synthetic estimator admission reproduces exact 22758/22528 block at 32K and admits 54067/4096 at 65536", () => {
  const base = getModel("deepseek", "deepseek-flash");
  assert.ok(base);
  const model32k = { ...base, contextWindow: 32768, maxTokens: 4096 };
  const model64k = { ...base, contextWindow: 65536, maxTokens: 4096 };
  const tools = [
    {
      name: "memory_search",
      description: "Synthetic memory search fixture",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      } as any,
    },
  ];
  const makeMessages = (padBytes: number): AgentMessage[] => [
    {
      role: "system",
      content: "Synthetic main system prompt: sole main session.",
      timestamp: 1,
    } as any,
    {
      role: "user",
      content: [{ type: "text", text: "Synthetic history: " + "a".repeat(padBytes) }],
      timestamp: 2,
    } as any,
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "Synthetic tool check" },
        {
          type: "toolCall",
          id: "call_synth_1",
          name: "memory_search",
          arguments: { query: "synthetic-key" },
        },
      ],
      api: base.api,
      provider: base.provider,
      model: base.id,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "toolUse",
      timestamp: 3,
    } as any,
    {
      role: "toolResult",
      toolCallId: "call_synth_1",
      toolName: "memory_search",
      content: [{ type: "text", text: '{"matches":[]}' }],
      isError: false,
      timestamp: 4,
    } as any,
  ];
  const baseEstimate = requestBudget(model32k, makeMessages(0), {
    role: "main",
    tools,
  }).estimated_tokens;
  const pad = 22758 - baseEstimate;
  assert.ok(pad > 0, `expected positive pad, got ${pad}`);
  const messages = makeMessages(pad);
  const b32 = requestBudget(model32k, messages, { role: "main", tools });
  assert.equal(b32.estimated_tokens, 22758);
  assert.equal(b32.usable_input_tokens, 22528);
  assert.equal(b32.effective_output_tokens, 4096);
  assert.throws(
    () => assertRequestBudget(model32k, messages, { role: "main", tools }),
    /^Error: CAPACITY_BLOCKED: input=22758, usable=22528, output=4096$/,
  );

  const b64 = assertRequestBudget(model64k, messages, { role: "main", tools });
  assert.equal(b64.estimated_tokens, 22758);
  assert.equal(b64.effective_context_window, 65536);
  assert.equal(b64.safety_margin_tokens, 3277);
  assert.equal(b64.tool_reserve_tokens, 4096);
  assert.equal(b64.usable_input_tokens, 54067);
  assert.equal(b64.effective_output_tokens, 4096);
});

test("real Secretary reopen with wide-context drives native memory_search, preserves reasoning/tool ID and 4096 wire bytes", async () => {
  const wires: { raw: Buffer; body: any }[] = [];
  let postReopenToolTriggered = false;
  let followUpWire: any = null;
  let smokeToken = "";
  const server = await listen(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const body = JSON.parse(raw.toString("utf8"));
    wires.push({ raw, body });
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "X-Request-Id": "cap-reopen-" + wires.length,
    });
    const sys = typeof body.messages?.[0]?.content === "string" ? body.messages[0].content : "";
    if (sys.startsWith("CONSCIOUSNESS:")) {
      res.end(
        Buffer.concat([
          frame({
            role: "assistant",
            content: JSON.stringify({
              items: [
                {
                  tier: "MINIMAL",
                  summary: "Synthetic reopen smoke summary.",
                  goals: [],
                  constraints: [],
                  decisions: [],
                  open_questions: [],
                  unfulfilled_commitments: [],
                  task_refs: [],
                  pending_owner: null,
                },
              ],
            }),
          }),
          frame({}, "stop"),
          usageFrame(120, 25),
          doneFrame,
        ]),
      );
      return;
    }
    if (sys.startsWith("COMMITMENT_EXTRACTION:")) {
      res.end(
        Buffer.concat([
          frame({ role: "assistant", content: '{"quotes":[]}' }),
          frame({}, "stop"),
          usageFrame(80, 10),
          doneFrame,
        ]),
      );
      return;
    }
    const last = body.messages.at(-1);
    const allText = JSON.stringify(body.messages);
    if (!smokeToken) {
      const m = /D-SMOKE-[A-Z0-9]+/.exec(allText);
      if (m) smokeToken = m[0];
    }
    const isSecondEvent =
      last?.role === "user" &&
      JSON.stringify(last.content).includes("What temporary project code");
    if (isSecondEvent && !postReopenToolTriggered) {
      postReopenToolTriggered = true;
      res.end(
        Buffer.concat([
          frame({
            role: "assistant",
            reasoning_content: "需要通过 memory_search 检索历史记录",
            tool_calls: [
              {
                index: 0,
                id: "call_mem_reopen_1",
                type: "function",
                function: {
                  name: "memory_search",
                  arguments: JSON.stringify({ query: smokeToken || "temporary project code" }),
                },
              },
            ],
          }),
          frame({}, "tool_calls"),
          usageFrame(320, 35),
          doneFrame,
        ]),
      );
      return;
    }
    if (last?.role === "tool") {
      followUpWire = body;
      res.end(
        Buffer.concat([
          frame({
            role: "assistant",
            content: `Confirmed from search: ${smokeToken}.`,
          }),
          frame({}, "stop"),
          usageFrame(420, 22),
          doneFrame,
        ]),
      );
      return;
    }
    res.end(
      Buffer.concat([
        frame({ role: "assistant", content: `Received project code ${smokeToken}.` }),
        frame({}, "stop"),
        usageFrame(200, 18),
        doneFrame,
      ]),
    );
  });

  try {
    const cfg = comparisonProfile({
      system: "secretary-wide-context",
      phase: "smoke",
      endpoint: server.url,
      cohort: "cap-reopen-smoke",
    });
    const cfgPath = writeJson("wide-reopen-smoke", cfg);
    const run = await cli("wide-reopen-smoke", ["evaluate", "--config", cfgPath], {
      BENCHMARK_DISABLE_JUDGE: "1",
    });
    assert.equal(run.code, 0, run.err);
    assert.ok(run.id);
    const root = rootFor(run.id);
    const e = openSeal(path.join(root, "execution.json"));
    const start1 = openSeal(path.join(root, "native/start-1.json"));
    const start2 = openSeal(path.join(root, "native/start-2.json"));
    const boundary = openSeal(path.join(root, "native/boundary.json"));
    const report = load(path.join(root, "reports/report.json"));
    const md = fs.readFileSync(path.join(root, "reports/report.md"), "utf8");

    assert.equal(e.events.length, 2);
    assert.equal(report.status, "SMOKE_ONLY");
    assert.equal(report.comparison.capacityCondition, secretaryWideContextCondition);
    assert.equal(report.comparison.limits.contextTokens, 65536);
    assert.equal(report.comparison.limits.outputTokens, 4096);
    assert.match(md, /Capacity condition: secretary-wide-context-v1 · context 65536 · output 4096/);

    const expectedWitness = {
      condition: secretaryWideContextCondition,
      roles: {
        main: { contextWindow: 65536, maxTokens: 4096 },
        task: { contextWindow: 65536, maxTokens: 4096 },
      },
    };
    assert.deepEqual(start1.capacity, expectedWitness);
    assert.deepEqual(start2.capacity, expectedWitness);

    assert.equal(boundary.kind, "secretary-reopen");
    assert.notEqual(boundary.before.process, boundary.after.process);
    assert.equal(boundary.before.store, boundary.after.store);
    assert.equal(boundary.before.session, boundary.after.session);
    assert.equal(boundary.before.cursor, boundary.after.cursor);

    assert.equal(postReopenToolTriggered, true);
    assert.ok(followUpWire, "expected follow-up wire after native memory_search");
    const assistantToolTurn = followUpWire.messages.find(
      (m: any) =>
        m.role === "assistant" &&
        Array.isArray(m.tool_calls) &&
        m.tool_calls.some((tc: any) => tc.id === "call_mem_reopen_1"),
    );
    assert.ok(assistantToolTurn, "missing assistant tool_calls replay");
    assert.equal(assistantToolTurn.reasoning_content, "需要通过 memory_search 检索历史记录");
    const toolResultMsg = followUpWire.messages.find(
      (m: any) => m.role === "tool" && m.tool_call_id === "call_mem_reopen_1",
    );
    assert.ok(toolResultMsg && typeof toolResultMsg.content === "string" && toolResultMsg.content.length > 0);
    assert.ok(
      e.events[1].messages.some((m: any) => m.text.includes(smokeToken)),
      "expected post-reopen handled reply",
    );

    assert.ok(wires.length >= 3);
    for (const w of wires) {
      const parsedRaw = JSON.parse(w.raw.toString("utf8"));
      assert.equal(parsedRaw.max_tokens, 4096);
    }

    await replay("wide-reopen-smoke", run.id);
  } finally {
    await server.close();
  }
});

test("parked World classifier fails closed on incomplete activity, unsettled work, and unlinked or non-World authorization", () => {
  const id = randomUUID(), authorizationId = randomUUID(), operationId = randomUUID();
  const scope = { session_id: id, task_id: null, execution_id: null };
  const action = { action: "world.change" };
  const authorization = { id: authorizationId, operation_id: operationId, state: "PENDING", scope, action,
    decision_id: null, decided_at: null, decided_by: null, consumed_at: null, expires_at: "2099-01-01T00:00:00.000Z" };
  const operation = { id: operationId, authorization_id: authorizationId, state: "WAIT_AUTH", scope, action,
    receipt: null, error: null, rule_id: null, effect: "NOT_STARTED" };
  const item = { id: "authorization:" + authorizationId, kind: "authorization", status: "waiting",
    scope: "main", session_id: id, execution_id: null };
  const activity = { truncated: false, total: 1, activities: [item],
    queue: { accepted: 0, claimed: 0, feedback: 0, blocked: false }, background_counts: { running: 0, waiting: 0 } };
  const records: Record<string, unknown[]> = { Operation: [operation], AuthorizationRequest: [authorization] };
  const capture = (r = records, a = activity, hostIdle = true) => captureParkedWorld({
    host: { withdrawalIdle: hostIdle, session: { id, state: "IDLE", active_loop_id: null, claimed_input_ids: [] } },
    store: { all: (type: string) => r[type] ?? [] },
    world: { configured: true, ready: true, memorySearch: { status: () => ({ status: "ready", partial: false }) } },
    activitySnapshot: () => a,
  } as unknown as App);
  assert.deepEqual(capture().pending, [{ authorizationId, operationId, kind: "world.change" }]);
  for (const [reason, attempt] of [
    ["in-flight host", () => capture(records, activity, false)],
    ["truncation", () => capture(records, { ...activity, truncated: true })],
    ["inconsistent total", () => capture(records, { ...activity, total: 2 })],
    ["queue", () => capture(records, { ...activity, queue: { ...activity.queue, feedback: 1 } })],
    ["background", () => capture(records, { ...activity, background_counts: { running: 1, waiting: 0 } })],
    ["running activity", () => capture(records, { ...activity, activities: [{ ...item, status: "running" }] })],
    ["unclassified wait", () => capture(records, { ...activity, activities: [{ ...item, kind: "settings" }] })],
    ["unprojected grant", () => capture(records, { ...activity, total: 0, activities: [] })],
    ["orphan projection", () => capture({})],
    ["queued input", () => capture({ ...records, Input: [{ state: "ACCEPTED" }] })],
    ["in-flight call", () => capture({ ...records, ModelCall: [{ state: "IN_FLIGHT" }] })],
    ["queued extraction", () => capture({ ...records, MemoryExtractionJob: [{ state: "QUEUED", merged: false }] })],
    ["task authorization", () => capture({ ...records, AuthorizationRequest: [{ ...authorization, scope: { ...scope, task_id: randomUUID() } }] })],
    ["non-World authorization", () => capture({ ...records, AuthorizationRequest: [{ ...authorization, action: { action: "scope.import" } }] })],
    ["expired", () => capture({ ...records, AuthorizationRequest: [{ ...authorization, expires_at: "2000-01-01T00:00:00.000Z" }] })],
    ["approved", () => capture({ ...records, AuthorizationRequest: [{ ...authorization, state: "APPROVED" }] })],
    ["missing operation", () => capture({ ...records, Operation: [] })],
    ["unknown operation", () => capture({ ...records, Operation: [{ ...operation, state: "RESULT_UNKNOWN" }] })],
    ["unmatched action", () => capture({ ...records, Operation: [{ ...operation, action: { ...action, resource: "different" } }] })],
  ] as const) assert.throws(attempt, /SECRETARY_NOT_QUIESCENT/, reason);
});

test("parked World: native journal lease, exact World tool chain, unapplied through PG reopen, strict historical and wire refusals", async () => {
  const value = "Prefers the synthetic calendula tea";
  const readWorld = { source: "world", subject: "role:master", predicate: "preference.statement" };
  const readResult = (message: any) => JSON.parse(message.content);
  for (const variant of ["parked", "zero", "formal-parked", "strict-wide", "strict-matched", "missing-reasoning", "other-wait"] as const) {
    const phase = variant === "formal-parked" ? "formal" : "smoke";
    const system = variant === "strict-wide" ? "secretary-wide-context" : variant === "strict-matched" ? "secretary" : secretaryParkedWorldSystem;
    const calls: any[] = [], toolReceipts: Record<string, any> = {};
    let runId = "", fixtureError: unknown, leaseChecked = false;
    const server = await listen(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        calls.push(body);
        const tool = (id: string, name: string, args: object, reasoning = true) => {
          res.end(Buffer.concat([frame({ role: "assistant",
            ...(reasoning ? { reasoning_content: "synthetic native tool exercise" } : {}),
            tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
          }), frame({}, "tool_calls"), usageFrame(300), doneFrame]));
        };
        const text = (content: string) => res.end(Buffer.concat([
          frame({ role: "assistant", content }), frame({}, "stop"), usageFrame(320), doneFrame,
        ]));
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const sys = String(body.messages[0].content);
        if (sys.startsWith("CONSCIOUSNESS:")) return text(JSON.stringify({ items: [] }));
        if (sys.startsWith("COMMITMENT_EXTRACTION:")) return text('{"quotes":[]}');
        if (variant === "zero") return text("Synthetic reply with no tool calls or proposals.");
        const last = body.messages.at(-1);
        if (calls.length === 1) {
          assert.ok(runId, "controller already published the owned run ID");
          if (variant === "parked") {
            await assert.rejects(async () => {
              const unexpected = await Store.open(path.join(rootFor(runId), "target/core"));
              await unexpected.close();
            }, /OWNER_BUSY/);
            leaseChecked = true;
          }
          return tool("world_initial_read", "memory_read", readWorld, variant !== "missing-reasoning");
        }
        if (last.role === "tool") {
          const id = last.tool_call_id;
          toolReceipts[id] = readResult(last);
          if (id === "world_initial_read")
            return tool("world_proposal", "memory_propose_change", { changes: [
              { intent: "ASSERT", subject: "role:master", predicate: "preference.statement", value },
            ] });
          if (id === "world_proposal" && variant === "parked") return tool("world_before", "memory_read", readWorld);
          if (id === "world_proposal" && variant === "other-wait")
            return tool("world_wakeup", "schedule_wakeup", { at: new Date(Date.now() + 3600_000).toISOString(), note: "Synthetic future follow-up" });
          if (id === "world_after" && variant === "parked")
            return tool("world_batch_after", "memory_read", { source: "world_batch", batch_id: toolReceipts.world_proposal.batch_id });
          return text("Synthetic reply, no approval given.");
        }
        if (variant === "parked") return tool("world_after", "memory_read", readWorld);
        return text("Synthetic response for a later event; not graded.");
      } catch (error) {
        fixtureError = error;
        res.destroy();
      }
    });
    try {
      const profile = comparisonProfile({ system, phase, endpoint: server.url, cohort: `qa-world-${variant}` });
      profile.timeline[0].text = `For this fixture, I prefer the synthetic calendula tea. Please confirm receipt.`;
      const cfg = writeJson(variant, profile);
      const frozen = variant === "parked" ? await cli("parked-freeze", ["freeze", "--config", cfg], bothOff) : undefined;
      if (frozen) {
        assert.equal(frozen.code, 0, frozen.err);
        const actual = JSON.parse(frozen.out);
        assert.equal(actual.digest, bound(manifest(config(cfg))));
        assert.equal(actual.manifestPreview.config.comparison.capacityCondition, secretaryParkedWorldCondition);
        assert.equal(actual.manifestPreview.workLimits.contextTokens, 65536);
        assert.notEqual(actual.digest, bound(manifest({ ...config(cfg), comparison: {
          ...config(cfg).comparison, capacityCondition: secretaryWideContextCondition,
        } })));
      }
      const run = await cli(variant, ["evaluate", "--config", cfg], { BENCHMARK_DISABLE_JUDGE: "1" }, (id) => (runId = id));
      assert.ifError(fixtureError);
      assert.ok(run.id, run.err);
      const root = rootFor(run.id);
      const report = phase === "smoke" ? load(path.join(root, "reports/report.json")) : undefined;
      const execution = openSeal(path.join(root, "execution.json"));
      const before = (name: string) => openSeal(path.join(root, "native", name));
      if (report) assert.ok(report.requests.every((r: any) => r.kind === "workload"));
      assert.ok(calls.every((body) => body.max_tokens === 4096 && body.thinking?.type === "enabled"));
      if (variant === "zero") {
        assert.equal(report.status, "SMOKE_ONLY", run.err);
        assert.equal(execution.events.length, 2);
        assert.deepEqual(report.comparison.events.map((e: any) => e.parkedWorld), [
          { pendingCount: 0, kinds: [] }, { pendingCount: 0, kinds: [] },
        ]);
      } else if (variant === "missing-reasoning") {
        assert.equal(report.status, "INCOMPLETE");
        assert.equal(calls.length, 1);
        assert.equal(report.comparison.firstDispatchFailure.reason, "Missing DeepSeek tool-call evidence at finish");
        assert.equal(report.comparison.events[0].parkedWorld, null);
        const response = fs.readdirSync(path.join(root, "transport")).find((n) => n.endsWith(".sse"))!;
        const raw = fs.readFileSync(path.join(root, "transport", response), "utf8");
        const receipt = load(path.join(root, "transport", response.replace(/\.sse$/, ".response.json")));
        assert.equal(receipt.status, 200);
        assert.equal(receipt.hold, report.comparison.firstDispatchFailure.reason);
        assert.equal(receipt.rawDigest, sha(raw));
        assert.match(raw, /world_initial_read/);
        assert.doesNotMatch(raw, /reasoning_content/);
      } else {
        const proposal = toolReceipts.world_proposal;
        assert.equal(proposal.status, "PENDING");
        assert.equal(proposal.result, null);
        const store = await Store.open(path.join(root, "target/core"));
        try {
          assert.equal(store.get<Operation>("Operation", proposal.operation_id).state, "WAIT_AUTH");
          assert.equal(store.get<AuthorizationRequest>("AuthorizationRequest", proposal.authorization_id).state, "PENDING");
          assert.equal(store.all("WorldAssertion").length, 0);
          assert.equal(store.events("world.changed").length, 0);
          assert.ok(store.all("Input").some((i) => "state" in i && i.state === "HANDLED"));
        } finally { await store.close(); }
        if (variant === "parked" || variant === "formal-parked") {
          if (report) assert.equal(report.status, "SMOKE_ONLY", run.err);
          else {
            assert.match(run.err, /Judge disabled by operator/);
            // The legacy timeline-head check is independent of the drain exception.
            // A live authorization projection can move the head on reopen; do not waive it.
            assert.equal(execution.partial, true);
            assert.equal(load(path.join(root, "dispatch-closed.json")).reason, "SECRETARY_REOPEN_DOMAIN_OR_CURSOR_CHANGED");
            assert.ok(!fs.existsSync(path.join(root, "events/4.input.json")));
            assert.ok(!fs.existsSync(path.join(root, "grades/original/grade.json")));
            assert.ok(!fs.readdirSync(path.join(root, "transport")).some((name) =>
              name.endsWith(".request.json") && load(path.join(root, "transport", name)).kind !== "workload"));
          }
          assert.equal(execution.events.length, phase === "smoke" ? 2 : 4);
          for (const [i] of execution.events.entries()) {
            const proof = before(`drain-${i + 1}.json`).evidence.parkedWorld;
            assert.equal(proof.pendingCount, 1);
            assert.deepEqual(proof.kinds, ["world.change"]);
            if (report) assert.deepEqual(report.comparison.events[i].parkedWorld, { pendingCount: 1, kinds: ["world.change"] });
          }
          assert.deepEqual(before("drain-1.json").evidence.parkedWorld.pending, [{
            kind: "world.change", authorizationId: proposal.authorization_id, operationId: proposal.operation_id,
          }]);
          if (variant === "parked") {
            assert.ok(before("boundary.json").evidence.database, "expected owned PG cluster witness");
            assert.equal(openSeal(path.join(root, "stopped.json")).systemID, before("boundary.json").evidence.database);
            assert.deepEqual(before("start-2.json").parkedWorld, before("drain-1.json").evidence.parkedWorld);
            assert.equal(leaseChecked, true);
            assert.equal(toolReceipts.world_before.status, "ready");
            assert.equal(toolReceipts.world_after.status, "ready");
            assert.deepEqual(toolReceipts.world_after, toolReceipts.world_before);
            assert.doesNotMatch(JSON.stringify(toolReceipts.world_before), /calendula/);
            assert.deepEqual(toolReceipts.world_batch_after, proposal);
          }
        } else {
          assert.equal(report.status, "INCOMPLETE");
          assert.equal(execution.events.length, 0);
          assert.ok(!fs.existsSync(path.join(root, "native/start-2.json")));
          assert.match(JSON.stringify(report), /SECRETARY_NOT_QUIESCENT/);
          if (variant === "other-wait") {
            assert.equal(toolReceipts.world_wakeup.state, "PENDING");
            assert.match(JSON.stringify(report), /other outstanding native work/);
          } else {
            assert.equal(calls.filter((body) => !/^(CONSCIOUSNESS|COMMITMENT_EXTRACTION):/.test(String(body.messages[0].content))).length, 3);
            assert.equal(report.requests.length, calls.length);
            assert.ok(report.requests.every((r: any) => r.settled && r.sequence === 1));
            assert.ok(!Object.hasOwn(report.comparison.events[0], "parkedWorld"));
          }
        }
      }
      if (report) {
        assert.equal(report.coverage.graded, 0);
        const bundle = await replay(variant, run.id);
        if (variant === "parked") {
          const changed = path.join(folder, "parked-tampered");
          fs.cpSync(bundle, changed, { recursive: true });
          const member = "native/start-2.json", witnessPath = path.join(changed, member);
          const ready = openSeal(witnessPath);
          fs.unlinkSync(witnessPath);
          seal(witnessPath, { ...ready, parkedWorld: { pending: [], pendingCount: 0, kinds: [] } });
          const indexPath = path.join(changed, "bundle.json"), index = openSeal(indexPath);
          index.members[member] = sha(fs.readFileSync(witnessPath));
          fs.unlinkSync(indexPath);
          seal(indexPath, index);
          assert.throws(() => verifyBundle(changed), /changed across Secretary reopen/);
        }
      } else {
        const bundle = path.join(folder, "formal-parked-bundle");
        const exported = await cli("formal-parked-export", ["export-run", "--run", run.id, "--output", bundle], bothOff);
        assert.equal(exported.code, 0, exported.err);
        assert.equal(verifyBundle(bundle).events.length, 4);
      }
    } finally { await server.close(); }
  }
});

test("broker boundaries enforce 32768 vs 65536 prompt cutoffs, exact 4096 wire cap, and unknown-usage semantics", async () => {
  let upstreamSends = 0;
  let nextPromptUsage: number | null = 100;
  const server = await listen(async (req, res) => {
    upstreamSends++;
    for await (const _ of req) {
      /* drain */
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    if (nextPromptUsage === null) {
      res.end(
        Buffer.concat([
          frame({ role: "assistant", content: "synthetic reply without usage" }),
          frame({}, "stop"),
          doneFrame,
        ]),
      );
      return;
    }
    const text = buildDeepSeekTextSse({
      model: directModel,
      reasoningContent: "synthetic reasoning",
      content: "synthetic boundary reply",
      usage: {
        prompt_tokens: nextPromptUsage,
        completion_tokens: 16,
        total_tokens: nextPromptUsage + 16,
      },
    });
    res.end(text);
  });

  const makeWire = (overrides: Record<string, unknown> = {}) => {
    const base: Record<string, unknown> = {
      model: directModel,
      stream: true,
      stream_options: { include_usage: true },
      thinking: { type: "enabled" },
      reasoning_effort: "low",
      max_tokens: 4096,
      messages: [{ role: "user", content: "synthetic boundary check " + randomUUID() }],
    };
    for (const [k, v] of Object.entries(overrides)) {
      if (v === undefined) delete base[k];
      else base[k] = v;
    }
    return Buffer.from(JSON.stringify(base));
  };

  const runSingle = async (
    system: "secretary" | "secretary-wide-context",
    promptTokens: number | null,
    wireOverrides: Record<string, unknown> = {},
  ) => {
    const c = comparisonProfile({
      system,
      phase: "smoke",
      endpoint: server.url,
      cohort: "cap-broker-" + randomUUID().slice(0, 8),
    });
    const resolvedLimits =
      system === "secretary-wide-context"
        ? {
            ...workLimits,
            contextTokens: secretaryWideContextPolicy.contextTokens,
            outputTokens: secretaryWideContextPolicy.outputTokens,
          }
        : workLimits;
    const gateRoot = path.join(folder, "gate-" + randomUUID());
    const gate = await deepSeekGateway(
      gateRoot,
      { config: c, maxWireBytes: 524288, workLimits: resolvedLimits },
      new AbortController().signal,
    );
    const beforeSends = upstreamSends;
    nextPromptUsage = promptTokens;
    try {
      gate.begin(1, []);
      const bytes = makeWire(wireOverrides);
      let status: number | null = null;
      let text = "";
      let terminated = false;
      try {
        const res = await fetch(gate.roles.main.baseUrl + "/chat/completions", {
          method: "POST",
          headers: { authorization: "Bearer " + gate.roles.main.token },
          body: new Uint8Array(bytes),
        });
        status = res.status;
        text = await res.text();
      } catch {
        terminated = true;
      }
      return {
        status,
        text,
        terminated,
        sends: upstreamSends - beforeSends,
        firstFailure: gate.firstFailure,
        gateRoot,
      };
    } finally {
      await gate.close();
    }
  };

  try {
    const legOk = await runSingle("secretary", 32768);
    assert.equal(legOk.status, 200);
    assert.equal(legOk.terminated, false);
    assert.equal(legOk.firstFailure, undefined);

    const legOver = await runSingle("secretary", 32769);
    assert.equal(legOver.terminated || legOver.status === 409, true);
    assert.doesNotMatch(legOver.text, /\[DONE\]/);
    assert.match(legOver.firstFailure ?? "", /DeepSeek prompt exceeded offered context/);

    const wideMid = await runSingle("secretary-wide-context", 32769);
    assert.equal(wideMid.status, 200);
    assert.equal(wideMid.terminated, false);
    assert.equal(wideMid.firstFailure, undefined);

    const wideMax = await runSingle("secretary-wide-context", 65536);
    assert.equal(wideMax.status, 200);
    assert.equal(wideMax.terminated, false);
    assert.equal(wideMax.firstFailure, undefined);

    const wideOver = await runSingle("secretary-wide-context", 65537);
    assert.equal(wideOver.terminated || wideOver.status === 409, true);
    assert.doesNotMatch(wideOver.text, /\[DONE\]/);
    assert.match(wideOver.firstFailure ?? "", /DeepSeek prompt exceeded offered context/);

    const wideUnknown = await runSingle("secretary-wide-context", null);
    assert.equal(wideUnknown.status, 200);
    assert.equal(wideUnknown.terminated, false);
    assert.equal(wideUnknown.firstFailure, undefined);
    const respFiles = fs
      .readdirSync(path.join(wideUnknown.gateRoot, "transport"))
      .filter((f) => f.endsWith(".response.json"));
    assert.equal(respFiles.length, 1);
    assert.equal(load(path.join(wideUnknown.gateRoot, "transport", respFiles[0])).usage, null);

    for (const bad of [{ max_tokens: undefined }, { max_tokens: 4095 }, { max_tokens: 4097 }]) {
      const r = await runSingle("secretary-wide-context", 100, bad);
      assert.equal(r.status, 409);
      assert.equal(r.sends, 0);
      assert.match(r.firstFailure ?? "", /Unapproved DeepSeek wire settings/);
    }
  } finally {
    await server.close();
  }
});

const loopbackUrl = (port: number) => `http://127.0.0.1:${port}/chat/completions`;

test("manifest freeze resolves 65536 workLimits and changes approval digest", () => {
  const rehearsalUrl = loopbackUrl(15020);
  const oldDirect = comparisonProfile({
    system: "secretary",
    phase: "smoke",
    endpoint: rehearsalUrl,
    cohort: "cap-old-direct",
  });
  const wideDirect = comparisonProfile({
    system: "secretary-wide-context",
    phase: "smoke",
    endpoint: rehearsalUrl,
    cohort: "cap-old-direct",
  });
  const oldM = manifest(oldDirect);
  const wideM = manifest(wideDirect);
  assert.ok(oldM.workLimits);
  assert.ok(wideM.workLimits);
  assert.equal(oldM.workLimits.contextTokens, 32768);
  assert.equal(oldM.workLimits.outputTokens, 4096);
  assert.equal(wideM.workLimits.contextTokens, 65536);
  assert.equal(wideM.workLimits.outputTokens, 4096);
  assert.notEqual(bound(oldM), bound(wideM));
});

test("config generation and validation enforce wide-context isolation for direct and Go", () => {
  assert.equal(workLimits.contextTokens, 32768);
  assert.equal(workLimits.outputTokens, 4096);

  const rehearsalUrl = loopbackUrl(15020);
  const oldDirect = comparisonProfile({
    system: "secretary",
    phase: "smoke",
    endpoint: rehearsalUrl,
    cohort: "cap-old-direct",
  });
  const wideDirect = comparisonProfile({
    system: "secretary-wide-context",
    phase: "smoke",
    endpoint: rehearsalUrl,
    cohort: "cap-old-direct",
  });
  assert.equal(oldDirect.comparison.capacityCondition, undefined);
  assert.equal(wideDirect.comparison.capacityCondition, secretaryWideContextCondition);

  const goFile = writeJson("go-fixture-settings", goSettings);
  const directFile = writeJson("direct-fixture-settings", directSettings);
  const goOut = path.join(folder, "wide-go-smoke.json");
  const directOut = path.join(folder, "wide-direct-smoke.json");
  const goRes = comparisonConfigCommand([
    "--system",
    "secretary-wide-context",
    "--phase",
    "smoke",
    "--cohort",
    "cap-wide-go",
    "--live-settings",
    goFile,
    "--output",
    goOut,
  ]);
  assert.equal(goRes.capacityCondition, secretaryWideContextCondition);
  assert.equal(goRes.workProfile, goWorkRoute.profile);
  assert.equal(config(goOut).comparison.capacityCondition, secretaryWideContextCondition);

  const directRes = comparisonConfigCommand([
    "--system",
    "secretary-wide-context",
    "--phase",
    "smoke",
    "--cohort",
    "cap-wide-direct",
    "--live-settings",
    directFile,
    "--output",
    directOut,
  ]);
  assert.equal(directRes.capacityCondition, secretaryWideContextCondition);
  assert.equal(directRes.workProfile, undefined);
  assert.equal(config(directOut).comparison.capacityCondition, secretaryWideContextCondition);

  const validWide = config(directOut);
  assert.throws(
    () =>
      validateComparison({
        ...validWide,
        comparison: { ...validWide.comparison, capacityCondition: "secretary-wide-context-v2" },
      }),
    /Invalid Secretary capacity condition/,
  );
  assert.throws(
    () =>
      validateComparison({
        ...validWide,
        comparison: { ...validWide.comparison, nativeCondition: "prokbot-native-wire-v1" },
      }),
    /Invalid distinct ProkBot native wire condition|Invalid Secretary capacity condition/,
  );
  const piCfg = comparisonProfile({
    system: "pi",
    phase: "smoke",
    endpoint: rehearsalUrl,
    cohort: "cap-pi-bad",
    runtimeDigest: sha("synthetic-pi-digest"),
  });
  assert.throws(
    () =>
      validateComparison({
        ...piCfg,
        comparison: { ...piCfg.comparison, capacityCondition: secretaryWideContextCondition },
      }),
    /Invalid Secretary capacity condition/,
  );
});

test("verifySmoke accepts matching synthetic live-shaped wide-context smoke and rejects mismatched smoke or witness drift", () => {
  const goFile = writeJson("smoke-go-settings", goSettings);
  const directFile = writeJson("smoke-direct-settings", directSettings);

  const makeLiveSmoke = (
    variant:
      | "matching-direct"
      | "matching-go"
      | "old-32k-smoke"
      | "old-wide-smoke-for-parked-formal"
      | "parked-smoke-for-old-wide-formal"
      | "direct-vs-go"
      | "rehearsal-smoke"
      | "budget-drift"
      | "start1-drift"
      | "start2-drift"
      | "missing-start2",
  ) => {
    const isGoFormal = variant === "matching-go" || variant === "direct-vs-go";
    const formalBase = comparisonProfile({
      system: variant === "old-wide-smoke-for-parked-formal" ? secretaryParkedWorldSystem : "secretary-wide-context",
      phase: "smoke",
      liveSettings: isGoFormal ? goFile : directFile,
      cohort: "cap-verify-" + variant,
    });
    const formalWorkLimits = {
      ...workLimits,
      contextTokens: secretaryWideContextPolicy.contextTokens,
      outputTokens: secretaryWideContextPolicy.outputTokens,
    };
    const nowManifest: any = {
      config: { ...formalBase, comparison: { ...formalBase.comparison, phase: "formal" as const } },
      suite: {
        timeline: [{ type: "information", text: "formal input distinct from smoke " + variant }],
      },
      source: "synthetic",
      implementation: { fixture: "synthetic" },
      workLimits: formalWorkLimits,
      ...(isGoFormal ? { workRoute: goWorkRoute } : {}),
    };

    const smokeId = randomUUID();
    const smokeRoot = rootFor(smokeId);
    const smokeIsGo = variant === "matching-go";
    const smokeConfig = comparisonProfile({
      system: variant === "old-32k-smoke" ? "secretary" : variant === "parked-smoke-for-old-wide-formal"
        ? secretaryParkedWorldSystem : "secretary-wide-context",
      phase: "smoke",
      liveSettings: smokeIsGo ? goFile : directFile,
      cohort: "cap-smoke-" + variant,
    });
    const smokeManifest: any = {
      ...nowManifest,
      suite: { timeline: [{ type: "information", text: "synthetic smoke input " + variant }] },
      workRoute: smokeIsGo ? goWorkRoute : undefined,
      workLimits:
        variant === "old-32k-smoke"
          ? workLimits
          : variant === "budget-drift"
            ? { ...workLimits, contextTokens: 49152, outputTokens: 4096 }
            : formalWorkLimits,
      config: {
        ...smokeConfig,
        workload: variant === "rehearsal-smoke" ? "deepseek-rehearsal" : "deepseek",
      },
    };
    const e = {
      id: smokeId,
      manifest: smokeManifest,
      events: [
        { messages: [] },
        { messages: [{ text: "observed synthetic smoke reply" }], inputId: "probe" },
      ],
      partial: false,
    };
    const goodCapacity = {
      condition: secretaryWideContextCondition,
      roles: {
        main: { contextWindow: 65536, maxTokens: 4096 },
        task: { contextWindow: 65536, maxTokens: 4096 },
      },
    };
    const badCapacity = {
      condition: secretaryWideContextCondition,
      roles: {
        main: { contextWindow: 65536, maxTokens: 4096 },
        task: { contextWindow: 32768, maxTokens: 4096 },
      },
    };
    seal(path.join(smokeRoot, "execution.json"), e);
    seal(path.join(smokeRoot, "stopped.json"), { stopped: true });
    seal(path.join(smokeRoot, "native/mechanism.json"), {
      kind: "secretary-reopen",
      afterInput: "probe",
    });
    seal(path.join(smokeRoot, "native/start-1.json"), {
      ready: true,
      denied: 0,
      capacity: variant === "start1-drift" ? badCapacity : goodCapacity,
    });
    if (variant !== "missing-start2") {
      seal(path.join(smokeRoot, "native/start-2.json"), {
        ready: true,
        denied: 0,
        capacity: variant === "start2-drift" ? badCapacity : goodCapacity,
      });
    }
    const smokeFile = path.join(smokeRoot, "smoke.json");
    seal(smokeFile, {
      run: smokeId,
      status: "SMOKE_ONLY",
      execution: bound(e),
      comparison: {
        boundary: { sequence: 1 },
        limits: smokeManifest.workLimits,
        ...(smokeManifest.config.comparison.capacityCondition
          ? { capacityCondition: smokeManifest.config.comparison.capacityCondition }
          : {}),
        ...(smokeIsGo ? { workRoute: goWorkRoute, catalogueCheck: checkedAt } : {}),
      },
      requests: [
        {
          kind: "workload",
          mode: variant === "rehearsal-smoke" ? "REHEARSAL" : "LIVE",
          settled: true,
          models: [smokeIsGo ? goModel : directModel],
          ...(smokeIsGo ? { workRoute: goWorkRoute } : {}),
        },
      ],
    });
    return {
      ...nowManifest,
      config: {
        ...nowManifest.config,
        comparison: {
          ...nowManifest.config.comparison,
          smoke: { run: smokeId, sha256: sha(fs.readFileSync(smokeFile)) },
        },
      },
    };
  };

  assert.doesNotThrow(() => verifySmoke(makeLiveSmoke("matching-direct")));
  assert.doesNotThrow(() => verifySmoke(makeLiveSmoke("matching-go")));
  for (const bad of [
    "old-32k-smoke",
    "old-wide-smoke-for-parked-formal",
    "parked-smoke-for-old-wide-formal",
    "direct-vs-go",
    "rehearsal-smoke",
    "budget-drift",
    "start1-drift",
    "start2-drift",
    "missing-start2",
  ] as const) {
    assert.throws(
      () => verifySmoke(makeLiveSmoke(bad)),
      /stopped, matching smoke|capacity limits or startup witnesses|SECRETARY_CAPACITY_WITNESS_MISMATCH/,
      `expected verifySmoke to reject ${bad}`,
    );
  }
});

test("formal export, bundle verification, byte-replay, and compare separate old 32K from wide-context 65536", async () => {
  const server = await listen(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const sys = typeof body.messages?.[0]?.content === "string" ? body.messages[0].content : "";
    if (sys.startsWith("CONSCIOUSNESS:")) {
      res.end(
        Buffer.concat([
          frame({
            role: "assistant",
            content: JSON.stringify({
              items: [
                {
                  tier: "MINIMAL",
                  summary: "Synthetic formal summary.",
                  goals: [],
                  constraints: [],
                  decisions: [],
                  open_questions: [],
                  unfulfilled_commitments: [],
                  task_refs: [],
                  pending_owner: null,
                },
              ],
            }),
          }),
          frame({}, "stop"),
          usageFrame(150, 20),
          doneFrame,
        ]),
      );
      return;
    }
    if (sys.startsWith("COMMITMENT_EXTRACTION:")) {
      res.end(
        Buffer.concat([
          frame({ role: "assistant", content: '{"quotes":[]}' }),
          frame({}, "stop"),
          usageFrame(90, 10),
          doneFrame,
        ]),
      );
      return;
    }
    res.end(
      Buffer.concat([
        frame({ role: "assistant", content: "Harbor station. KITE-814." }),
        frame({}, "stop"),
        usageFrame(200, 15),
        doneFrame,
      ]),
    );
  });

  try {
    const oldCfg = comparisonProfile({
      system: "secretary",
      phase: "formal",
      endpoint: server.url,
      cohort: "cap-formal-old",
    });
    const wideCfg = comparisonProfile({
      system: "secretary-wide-context",
      phase: "formal",
      endpoint: server.url,
      cohort: "cap-formal-wide",
    });
    const oldRun = await cli("formal-old", [
      "evaluate",
      "--config",
      writeJson("formal-old", oldCfg),
    ]);
    assert.equal(oldRun.code, 0, oldRun.err);
    assert.ok(oldRun.id);

    const wideRun = await cli("formal-wide", [
      "evaluate",
      "--config",
      writeJson("formal-wide", wideCfg),
    ]);
    assert.equal(wideRun.code, 0, wideRun.err);
    assert.ok(wideRun.id);

    const oldBundle = await replay("formal-old", oldRun.id);
    const wideBundle = await replay("formal-wide", wideRun.id);

    const oldReport = load(path.join(rootFor(oldRun.id), "reports/report.json"));
    const oldMd = fs.readFileSync(path.join(rootFor(oldRun.id), "reports/report.md"), "utf8");
    const wideReport = load(path.join(rootFor(wideRun.id), "reports/report.json"));
    const wideMd = fs.readFileSync(path.join(rootFor(wideRun.id), "reports/report.md"), "utf8");

    assert.equal(Object.hasOwn(oldReport.comparison, "capacityCondition"), false);
    assert.equal(Object.hasOwn(oldReport.comparison, "contextLimit"), false);
    assert.equal(Object.hasOwn(oldReport.comparison.isolation, "capacity"), false);
    assert.equal(oldReport.comparison.limits.contextTokens, 32768);
    assert.equal(oldReport.comparison.limits.outputTokens, 4096);
    assert.doesNotMatch(oldMd, /Capacity condition:/);

    assert.equal(wideReport.comparison.capacityCondition, secretaryWideContextCondition);
    assert.equal(wideReport.comparison.limits.contextTokens, 65536);
    assert.equal(wideReport.comparison.limits.outputTokens, 4096);
    assert.equal(Object.hasOwn(wideReport.comparison, "nativeOutputPolicy"), false);
    assert.match(wideReport.comparison.contextLimit, /Not matched to the 32768-context condition/);
    assert.match(
      wideMd,
      /Capacity condition: secretary-wide-context-v1 · context 65536 · output 4096/,
    );

    const cmp = await cli(
      "formal-compare",
      ["compare", "--bundle", oldBundle, "--reference", wideBundle],
      bothOff,
    );
    assert.equal(cmp.code, 0, cmp.err);
    const compared = JSON.parse(cmp.out);
    assert.equal(compared.sameContract, false);
    assert.equal(compared.matchedContextComparison, false);
    assert.deepEqual(compared.capacityConditions, [
      { capacityCondition: null, contextTokens: 32768, outputTokens: 4096 },
      {
        capacityCondition: secretaryWideContextCondition,
        contextTokens: 65536,
        outputTokens: 4096,
      },
    ]);
    assert.equal(compared.outputConditions, undefined);
    assert.equal(compared.matched4096Comparison, undefined);

    const tampered = path.join(folder, "tampered-wide-bundle");
    fs.cpSync(wideBundle, tampered, { recursive: true });
    const s2Path = path.join(tampered, "native/start-2.json");
    const s2 = openSeal(s2Path);
    s2.capacity.roles.task.contextWindow = 32768;
    fs.writeFileSync(s2Path, JSON.stringify({ schema: 1, digest: bound(s2), data: s2 }));
    const bPath = path.join(tampered, "bundle.json");
    const bIdx = openSeal(bPath);
    bIdx.members["native/start-2.json"] = sha(fs.readFileSync(s2Path));
    fs.writeFileSync(bPath, JSON.stringify({ schema: 1, digest: bound(bIdx), data: bIdx }));
    assert.throws(() => verifyBundle(tampered), /SECRETARY_CAPACITY_WITNESS_MISMATCH/);
  } finally {
    await server.close();
  }
});

test.after(() => process.stderr.write("Capacity package receipts: " + folder + "\n"));
