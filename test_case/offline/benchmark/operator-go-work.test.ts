import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { repository, sha } from "../../online/benchmark/io.ts";
import {
  goAPI, goBaseRates, goCanonicalModel, goCatalogue, goModel, goModelRule, goVersion,
} from "../../online/benchmark/stage-c-go-provider.ts";
import { verifySmoke } from "../../online/benchmark/operator/cli.ts";
import { directEndpoint, directModel, goWorkRoute, validateComparison } from "../../online/benchmark/operator/comparison.ts";
import { deepSeekGateway } from "../../online/benchmark/operator/deepseek.ts";
import { bound, config, dir, load, rootFor, save, seal } from "../../online/benchmark/operator/files.ts";
import { comparisonConfigCommand, comparisonProfile } from "../../online/benchmark/operator/native-profile.ts";
import { checkComparisonGoCatalogue, comparisonWorkCredential } from "../../online/benchmark/operator/transport.ts";
import { buildDeepSeekTextSse } from "../../online/benchmark/pi/broker.ts";
import { prokGoInbound, prokGoRoutingBinding, prokGoRoutingCondition, prokGoRoutingPolicy } from "../../online/benchmark/operator/prok-go-routing.ts";

const checkedAt = "2026-11-28T00:00:00.000Z";
const catalogue = {
  id: goModel, canonical_id: goCanonicalModel, name: goVersion,
  api: { "chat-completions": { base_url: goAPI } },
  limit: { context: 1_000_000, output: 384_000 },
  go: { training: false, zdr: true, monthly_usage: { go: 100, "go-plus": 200, "go-teams": 105 } },
  capabilities: { tools: { supported: true }, reasoning: { effort: ["low", "high", "max"] } },
  cost: { text: { input: { price: 0.15, cache: { read: 0.003 } }, output: { price: 0.6 } },
    multipliers: [{ when: { utc_days: { in: ["mon", "tue", "wed", "thu", "fri"] }, any: [
      { all: [{ utc_hours: { gte: "01:00" } }, { utc_hours: { lt: "04:00" } }] },
      { all: [{ utc_hours: { gte: "06:00" } }, { utc_hours: { lt: "10:00" } }] },
    ] }, factor: 2 }] },
};
const settings = {
  workProfile: goWorkRoute.profile,
  release: { model: goVersion, checkedAt, source: goCatalogue, returnedModel: goModel as string,
    catalogueSha256: goModelRule(catalogue, checkedAt).provenance_sha256 },
  tariff: { checkedAt, source: goCatalogue, ...goBaseRates },
};
const args = { phase: "smoke", cohort: "d-go-unit", runtimeDigest: "a".repeat(64) } as const;
const sandbox = () => {
  const parent = path.join(repository, ".local/qa");
  dir(parent);
  return fs.mkdtempSync(path.join(parent, "d-go-work-"));
};
const abortSignal = () => new AbortController().signal;
const fakeKey = "synthetic-workload-credential-only";
const directKey = "synthetic-direct-credential-only";
const liveConfig = (root: string, returnedModel: string, system: Parameters<typeof comparisonProfile>[0]["system"] = "secretary") => {
  const file = path.join(root, "settings.json");
  save(file, { ...settings, release: { ...settings.release, returnedModel } });
  return comparisonProfile({ ...args, system, liveSettings: file });
};

// No environment credentials are trusted by these tests; only files created here are referenced.
function credentials(root: string) {
  const file = path.join(root, "fixtures.env");
  fs.writeFileSync(file, `SYNTHETIC_GO=${fakeKey}\nSYNTHETIC_DIRECT=${directKey}\n`, { mode: 0o600, flag: "wx" });
  return file;
}

function egress(mock: typeof import("node:test").mock, respond: (req: Request) => Response | Promise<Response>) {
  const loopbackFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    if (req.url.startsWith("http://127.0.0.1:")) return loopbackFetch(req);
    return respond(req); // Never call real fetch for non-loopback, including unexpected origins.
  });
}

function terminalSse(returnedModel: string, extras: object = {}) {
  const usage = { prompt_tokens: 10, prompt_tokens_details: { cached_tokens: 3 }, completion_tokens: 4, total_tokens: 14, ...extras };
  const text = buildDeepSeekTextSse({ model: returnedModel, reasoningContent: "synthetic reasoning", content: "fixture answer", usage });
  // Simulate an OpenAI-compatible terminal usage-only event after the finish choice.
  return text.split("\n\n").flatMap((frame) => {
    if (!frame.startsWith("data: {") || !frame.includes('"usage"')) return [frame];
    const { usage, ...finish } = JSON.parse(frame.slice(6));
    return ["data: " + JSON.stringify(finish), "data: " + JSON.stringify({ model: finish.model, choices: [], usage })];
  }).join("\n\n");
}
const wire = (model: string, overrides: object = {}) => Buffer.from(" \n" + JSON.stringify({
  model, stream: true, stream_options: { include_usage: true }, thinking: { type: "enabled" }, reasoning_effort: "low",
  max_tokens: 4096, messages: [{ role: "user", content: "synthetic scoped event" }], ...overrides,
}, null, 2));
const send = (cap: { baseUrl: string; token: string }, bytes: Buffer, headers = {}) =>
  fetch(cap.baseUrl + "/chat/completions", { method: "POST", headers: { authorization: "Bearer " + cap.token, ...headers }, body: new Uint8Array(bytes) });
const receipt = (root: string, suffix: string) => {
  const transport = path.join(root, "transport");
  const filenames = fs.readdirSync(transport).filter((file) => file.endsWith(suffix));
  assert.equal(filenames.length, 1);
  return path.join(transport, filenames[0]);
};

test("Go is an explicit frozen native work profile, with no arbitrary endpoint or borrowed direct provenance", () => {
  const root = sandbox(), source = path.join(root, "settings.json"), out = path.join(root, "out.json");
  save(source, settings);
  const generated = comparisonConfigCommand(["--system", "secretary", "--phase", "smoke", "--cohort", "new-go-smoke", "--live-settings", source, "--output", out]);
  assert.equal(generated.workProfile, goWorkRoute.profile);
  const good = config(out);
  assert.equal(good.workload, "deepseek");
  assert.equal(good.judge, "fixture");
  assert.equal(good.maxJudgeCalls, 0);
  assert.equal(good.maxWorkloadCalls, 12);
  assert.equal(good.comparison.rehearsalEndpoint, undefined);
  const endpoint = "http://127.0.0.1:15010/chat/completions";
  const original = comparisonProfile({ ...args, system: "secretary", endpoint });
  assert.equal(original.comparison.workProfile, undefined);
  assert.equal(original.comparison.release.returnedModel, directModel);
  assert.deepEqual(good.comparison.roles, original.comparison.roles);
  for (const [override, error] of [
    [{ workProfile: "opencode-go" }, /Unknown comparison work profile/],
    [{ release: { ...settings.release, returnedModel: directModel } }, /exact returned identity/],
    [{ release: { ...settings.release, source: "https://api-docs.deepseek.com/quick_start/pricing" } }, /catalogue release/],
    [{ release: { ...settings.release, catalogueSha256: "not-a-digest" } }, /catalogue release/],
    [{ tariff: { ...settings.tariff, output: 1.2 } }, /Go base tariff/],
    [{ tariff: { ...settings.tariff, checkedAt: "2026-11-26T00:00:00.000Z" } }, /Go base tariff/],
    [{ rehearsalEndpoint: endpoint }, /Invalid comparison profile/],
  ] as const) {
    assert.throws(() => validateComparison({ ...good, comparison: { ...good.comparison, ...override } }), error);
  }
  const stray = path.join(root, "stray.json");
  save(stray, { ...settings, url: "https://example.invalid/v1" });
  assert.throws(() => comparisonProfile({ ...args, system: "secretary", liveSettings: stray }), /no endpoint or credential overrides/);
  assert.throws(() => comparisonProfile({ ...args, system: "prokbot-native-wire", liveSettings: source,
    runtimeDigest: () => { throw Error("VM preflight must not run"); } }), /approved only for direct/);
  assert.throws(() => comparisonProfile({ ...args, system: "pi", endpoint: goWorkRoute.endpoint, rehearsalWorkProfile: goWorkRoute.profile }), /unbilled rehearsal/);
});

test("Go catalogue is checked at the fixed public URL without auth, and price/release drift fail closed", async () => {
  const read = async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    assert.equal(req.url, "https://opencode.ai/inference/go/v1/models");
    assert.equal(req.redirect, "error");
    assert.equal(req.headers.has("authorization"), false);
    return Response.json({ data: [catalogue] });
  };
  const verified = await checkComparisonGoCatalogue(settings.release, read);
  assert.deepEqual(verified.workRoute, goWorkRoute);
  assert.deepEqual(verified.release, settings.release);
  await assert.rejects(checkComparisonGoCatalogue({ ...settings.release, catalogueSha256: "9".repeat(64) }, read), /differs from the freeze/);
  for (const edited of [
    { ...catalogue, canonical_id: "deepseek/different-release" },
    { ...catalogue, cost: { ...catalogue.cost, multipliers: [] } },
  ]) await assert.rejects(checkComparisonGoCatalogue(settings.release, async () => Response.json({ data: [edited] })), /MODEL_OR_PRICE_CHANGED/);
});

test("live-shaped broker sends exact SSE wire to fixed Go URL using only the referenced work key; direct unchanged", async (t) => {
  const root = sandbox();
  const credentialFile = credentials(root);
  const env = {
    SECRETARY_BENCHMARK_GO_FILE: credentialFile, SECRETARY_BENCHMARK_GO_VARIABLE: "SYNTHETIC_GO",
    SECRETARY_BENCHMARK_GO_API_KEY: "ignored-inline-go-fixture", SECRETARY_BENCHMARK_JUDGE_KEY: "ignored-judge-fixture",
    SECRETARY_BENCHMARK_DEEPSEEK_FILE: credentialFile, SECRETARY_BENCHMARK_DEEPSEEK_VARIABLE: "SYNTHETIC_DIRECT",
  };
  // Mock the entire env object so no real reference is ever read by the selector.
  const oldEnv = process.env;
  process.env = env;
  t.after(() => { process.env = oldEnv; });
  const session = randomUUID();
  const pending: Array<{ url: string; raw: Buffer; key: string; sse: string }> = [];
  egress(t.mock, async (req) => {
    const expected = pending.shift();
    assert.ok(expected, "no fallback or retry");
    assert.equal(req.url, expected.url);
    assert.equal(req.redirect, "error");
    assert.equal(req.method, "POST");
    assert.equal(req.headers.get("authorization"), "Bearer " + expected.key);
    assert.equal(req.headers.has("x-arbitrary"), false);
    assert.equal(req.headers.get("x-opencode-session"), req.url === directEndpoint ? null : session);
    assert.deepEqual(Buffer.from(await req.arrayBuffer()), expected.raw);
    return new Response(expected.sse, { headers: { "content-type": "text/event-stream" } });
  });
  for (const returned of [goModel, goCanonicalModel, directModel] as const) {
    const run = fs.mkdtempSync(path.join(root, "broker-"));
    const go = returned !== directModel;
    const c = go ? liveConfig(run, returned) : comparisonProfile({ ...args, system: "secretary",
      liveSettings: (() => {
        const p = path.join(run, "direct.json");
        save(p, { release: { model: "direct-release", returnedModel: directModel, checkedAt, source: "https://api-docs.deepseek.com/quick_start/pricing" }, tariff: null });
        return p;
      })() });
    const raw = wire(go ? goModel : directModel), sse = terminalSse(returned, returned === goModel
      ? { cost: 0, opencode: { billing_source: "go", list_cost: 0.00002 } } : {});
    const key = comparisonWorkCredential(c.comparison);
    pending.push({ raw, sse, key: go ? fakeKey : directKey, url: go ? "https://opencode.ai/inference/go/openai/v1/chat/completions" : directEndpoint });
    const gateRoot = path.join(run, "evidence");
    let claimed = false;
    const gate = await deepSeekGateway(gateRoot, { config: c, maxWireBytes: 524288 }, abortSignal(), key,
      async (healthy) => { healthy(); claimed = true; });
    try {
      assert.throws(() => gate.begin(1, []), /durable execution claim/);
      await gate.admit();
      assert.equal(claimed, true);
      gate.begin(1, []);
      const r = await send(gate.roles.main, raw, { "x-opencode-session": session, "user-agent": "secretary-pi-demo/0.2", "x-arbitrary": "not forwarded" });
      assert.equal(r.status, 200);
      assert.equal(await r.text(), sse);
      assert.equal(pending.length, 0);
      await gate.end(1);
      assert.deepEqual(load(path.join(gateRoot, "epochs/1.json")).sends, { main: 1 });
      const req = load(receipt(gateRoot, ".request.json")), res = load(receipt(gateRoot, ".response.json"));
      assert.deepEqual(fs.readFileSync(receipt(gateRoot, ".wire")), raw);
      assert.equal(req.digest, sha(raw));
      assert.deepEqual(res.models, [returned]);
      assert.equal(res.hold, null);
      assert.equal(JSON.stringify([req, res]).includes(fakeKey), false);
      if (go) {
        assert.deepEqual(req.workRoute, goWorkRoute);
        assert.deepEqual(res.workRoute, goWorkRoute);
        assert.equal(res.goAccounting.tariffEquivalent.basis, "OpenCode Go subscription tariff equivalent");
        assert.equal(res.billing.cash_debit_usd, returned === goModel ? 0 : null);
      } else {
        assert.equal(req.workRoute, undefined);
        assert.equal(res.workRoute, undefined);
        assert.equal(res.goAccounting, undefined);
      }
    } finally { await gate.close(); }
  }
});

test("Go rejects wrong wire models/effort, unapproved ProkBot auto_review and identity drift without replacement sends", async (t) => {
  let sends = 0;
  let respond: (req: Request) => Response = () => { throw Error("unexpected egress"); };
  egress(t.mock, (req) => { sends++; return respond(req); });
  for (const [system, raw, reason] of [
    ["pi", wire(directModel), /Unapproved DeepSeek wire settings/],
    ["pi", wire(goModel, { reasoning_effort: "high" }), /Unapproved DeepSeek wire settings/],
    ["prokbot", wire(goModel, { stream: false, max_tokens: 16000, tools: [{ type: "function", function: { name: "classify_sand_auto_review_action" } }],
      tool_choice: { type: "function", function: { name: "classify_sand_auto_review_action" } } }), /PROKBOT_UNAPPROVED_NON_STREAM_WIRE: auto_review/],
    ["pi", wire(goModel), /Unexpected served DeepSeek identity/],
    ["pi", wire(goModel), /Go comparison upstream redirect refused/],
    ["pi", wire(goModel), /PROVIDER_QUOTA_LIMIT HTTP 429/],
  ] as const) {
    const run = sandbox(), c = liveConfig(run, goCanonicalModel, system);
    const negativeUpstream = /identity|redirect|HTTP/.test(reason.source);
    respond = (req) => {
      assert.equal(req.url, goWorkRoute.endpoint);
      assert.equal(req.redirect, "error");
      if (/redirect/.test(reason.source)) return Response.redirect("https://example.invalid/no-forward", 307);
      if (/429/.test(reason.source)) return new Response('{"error":{"message":"weekly usage limit reached"}}', { status: 429 });
      return new Response(terminalSse(goModel), { headers: { "content-type": "text/event-stream" } });
    };
    const before = sends, root = path.join(run, "evidence");
    const gate = await deepSeekGateway(root, { config: c, maxWireBytes: 524288 }, abortSignal(), fakeKey, async (healthy) => healthy());
    try {
      await gate.admit();
      gate.begin(1, []);
      const cap = gate.roles.native;
      for (const bytes of [raw, wire(goModel)]) {
        const r = await send(cap, bytes);
        assert.equal(r.status, 409);
        assert.equal(r.headers.get("x-should-retry"), "false");
        assert.doesNotMatch(await r.text(), /fixture answer|\[DONE\]/);
      }
      assert.match(load(path.join(root, "dispatch-closed.json")).reason, reason);
      assert.equal(sends - before, negativeUpstream ? 1 : 0);
    } finally { await gate.close(); }
  }
});

const paired = "13a489da-3bb4-4b54-9fd3-05759012c5ff";
const routed = "prokbot-go-auto-review-routed";
const synthesis = (suffix = "one") => Buffer.from(" \n" + JSON.stringify({ model: goModel, stream: true,
  stream_options: { include_usage: true }, reasoning_effort: "low", thinking: { type: "enabled" },
  messages: [{ role: "user", content: `<<SAND_MEMORY_SYNTHESIS_V1>> ${suffix}` }],
}) + "\r\n");

test("routed ProkBot is an opt-in frozen condition with UUID isolated by run, cohort and paired Bot", () => {
  const config = liveConfig(sandbox(), goModel, routed);
  const older = liveConfig(sandbox(), goModel, "prokbot-go-auto-review");
  assert.equal(config.comparison.nativeCondition, prokGoRoutingCondition);
  assert.notEqual(older.comparison.nativeCondition, config.comparison.nativeCondition);
  assert.deepEqual(config.comparison.roles, older.comparison.roles);
  const run = randomUUID(), id = (r: string, cohort: string, bot = paired) => prokGoRoutingBinding(r, cohort, bot).headers["x-opencode-session"];
  const base = id(run, "one");
  assert.equal(base, id(run, "one"));
  assert.match(base, /^[a-f0-9-]{14}8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(new Set([base, id(run, "two"), id(randomUUID(), "one"), id(run, "one", randomUUID())]).size, 4);
  assert.throws(() => id("pasted-id", "one"), /Invalid isolated run/);
  assert.throws(() => prokGoInbound({ "user-agent": ["node", "undici"] }), /USER_AGENT_REFUSED/);
});

test("live-shaped Go transport preserves old missing-session HTTP receipt and only v2 attaches the truthful binding", async (t) => {
  const seen: Request[] = [], replyBody = ' {"error":{"type":"MissingSessionID","message":"synthetic missing session"}}\r\n';
  egress(t.mock, (req) => {
    assert.equal(req.url, goWorkRoute.endpoint);
    assert.equal(req.redirect, "manual");
    assert.equal(req.headers.get("authorization"), `Bearer ${fakeKey}`);
    seen.push(req);
    return req.headers.has("x-opencode-session")
      ? new Response(terminalSse(goModel), { headers: { "content-type": "text/event-stream" } })
      : new Response(replyBody, { status: 400, headers: { "content-type": "application/json; charset=utf-8" } });
  });
  for (const system of ["prokbot-go-auto-review", routed] as const) {
    const base = sandbox(), c = liveConfig(base, goModel, system), id = randomUUID(), root = path.join(base, id);
    const gate = await deepSeekGateway(root, { config: c, maxWireBytes: 524288 }, abortSignal(), fakeKey, async (healthy) => healthy());
    try {
      gate.bindProkAgent(paired);
      await gate.admit();
      gate.begin(1, []);
      const bytes = synthesis();
      const result = await send(gate.roles.native, bytes, { "User-Agent": "node" });
      const request = seen.at(-1)!;
      assert.deepEqual(Buffer.from(await request.arrayBuffer()), bytes);
      assert.deepEqual(fs.readFileSync(receipt(root, ".wire")), bytes);
      if (system === routed) {
        const binding = prokGoRoutingBinding(id, c.cohort, paired);
        assert.equal(request.headers.get("user-agent"), prokGoRoutingPolicy.userAgent);
        assert.equal(request.headers.get("x-opencode-session"), binding.headers["x-opencode-session"]);
        assert.deepEqual(gate.confirmProkConversation(paired), binding);
        assert.deepEqual(load(receipt(root, ".request.json")).goRouting.outbound, binding.headers);
        assert.equal(result.status, 200);
        await result.text();
        assert.throws(() => gate.confirmProkConversation(randomUUID()), /CONVERSATION_DRIFT/);
      } else {
        assert.equal(request.headers.get("user-agent"), "node");
        assert.equal(request.headers.get("x-opencode-session"), null);
        assert.equal(result.status, 400);
        assert.equal(result.headers.get("content-type"), "application/json; charset=utf-8");
        assert.equal(await result.text(), replyBody);
        assert.equal(fs.readFileSync(receipt(root, ".sse"), "utf8"), replyBody);
        assert.equal(load(receipt(root, ".response.json")).usage, null);
        assert.equal(load(receipt(root, ".request.json")).goRouting, undefined);
      }
      assert.equal((await send(gate.roles.native, synthesis("retry"), { "User-Agent": "node" })).status, 409);
    } finally { await gate.close(); }
  }
  assert.equal(seen.length, 2);
});

test("routed broker rejects pasted session and spoofed client before an upstream attempt", async (t) => {
  let sent = 0;
  egress(t.mock, () => { sent++; throw Error("No network egress is permitted here"); });
  for (const [header, value, refusal] of [
    ["x-opencode-session", "minted", /CALLER_SESSION_HEADER_REFUSED/],
    ["User-Agent", "opencode/1.0", /CALLER_USER_AGENT_REFUSED/],
    ["User-Agent", prokGoRoutingPolicy.userAgent, /CALLER_USER_AGENT_REFUSED/],
  ] as const) {
    const base = sandbox(), c = liveConfig(base, goModel, routed), id = randomUUID(), root = path.join(base, id);
    const gate = await deepSeekGateway(root, { config: c, maxWireBytes: 524288 }, abortSignal(), fakeKey, async (healthy) => healthy());
    try {
      gate.bindProkAgent(paired);
      await gate.admit();
      gate.begin(1, []);
      const response = await send(gate.roles.native, synthesis(), { [header]: value === "minted" ?
        prokGoRoutingBinding(id, c.cohort, paired).headers["x-opencode-session"] : value });
      assert.equal(response.status, 409);
      assert.equal(response.headers.get("x-should-retry"), "false");
      assert.match(gate.firstFailure ?? "", refusal);
      assert.deepEqual(fs.readdirSync(path.join(root, "transport")), []);
    } finally { await gate.close(); }
  }
  assert.equal(sent, 0);
});

test("a live Go formal freeze cannot use a direct smoke, rehearsal smoke, or a different frozen returned ID", () => {
  const own = sandbox();
  const config = liveConfig(own, goModel);
  const comparison = config.comparison;
  const now = { config: { ...config, comparison: { ...comparison, phase: "formal" as const } },
    suite: { timeline: [{ type: "information", text: "formal fixture distinct from the smoke" }] },
    source: "synthetic", implementation: { fixture: "synthetic" }, workRoute: goWorkRoute };
  const boundary = { sequence: 1 };
  for (const variant of ["matching", "direct", "rehearsal", "different-returned", "no-go-work-receipt"]) {
    const id = randomUUID(), root = rootFor(id);
    const previous = { ...now, suite: { timeline: [{ type: "information", text: "synthetic smoke only" }] },
      workRoute: variant === "direct" ? undefined : now.workRoute,
      config: { ...config, workload: variant === "rehearsal" ? "deepseek-rehearsal" : "deepseek", comparison: {
        ...comparison, ...(variant === "direct" ? { workProfile: undefined } : {}),
        release: { ...comparison.release, returnedModel: variant === "different-returned" ? goCanonicalModel : goModel },
      } } };
    const e = { id, manifest: previous, events: [{ messages: [] }, { messages: [{ text: "observed synthetic reply" }], inputId: "probe" }], partial: false };
    const file = path.join(root, "smoke.json");
    seal(path.join(root, "execution.json"), e);
    seal(path.join(root, "stopped.json"), { stopped: true });
    seal(path.join(root, "native/mechanism.json"), { kind: "secretary-reopen", afterInput: "probe" });
    seal(file, { run: id, status: "SMOKE_ONLY", execution: bound(e), comparison: { boundary, workRoute: previous.workRoute, catalogueCheck: checkedAt },
      requests: variant === "no-go-work-receipt" ? [] : [{ kind: "workload", mode: "LIVE", settled: true, models: [goModel], workRoute: goWorkRoute }] });
    const attempt = { ...now, config: { ...now.config, comparison: { ...now.config.comparison, smoke: { run: id, sha256: sha(fs.readFileSync(file)) } } } };
    if (variant === "matching") assert.doesNotThrow(() => verifySmoke(attempt));
    else assert.throws(() => verifySmoke(attempt), /stopped, matching smoke|settled work receipt/);
  }
});
