import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { once } from "node:events";
import test from "node:test";
import { repository } from "../../online/benchmark/io.ts";
import { deepSeekGateway } from "../../online/benchmark/operator/deepseek.ts";
import { dir, load } from "../../online/benchmark/operator/files.ts";
import { buildDeepSeekTextSse } from "../../online/benchmark/pi/broker.ts";
import { comparisonProfile } from "../../online/benchmark/operator/native-profile.ts";
import { nativeProkWire, scopedNativeProkTool } from "../../online/benchmark/operator/prok-native-wire.ts";
import { prokNativeContract } from "../../online/benchmark/operator/prok-native-wire-pin.ts";

const agent = "13a489da-3bb4-4b54-9fd3-05759012c5ff";
const common = {
  phase: "formal" as const,
  cohort: "native-trim-negative",
  endpoint: "http://127.0.0.1:23456/chat/completions",
  runtimeDigest: "a".repeat(64),
};

test("ProkBot native-wire is separately labelled; matched allocation and executable-tool rules are not widened", () => {
  const { comparison: a, timeline: ta } = comparisonProfile({ system: "prokbot", ...common });
  const { comparison: b, timeline: tb } = comparisonProfile({ system: "prokbot-native-wire", ...common });
  assert.equal(a.nativeCondition, undefined);
  assert.equal(b.nativeCondition, "prokbot-native-wire-v1");
  assert.deepEqual(a.roles, b.roles);
  assert.deepEqual(ta, tb);
  assert.deepEqual(prokNativeContract.main_chat.executable, ["SendToUser", "Shell", "Read"]);
  assert.equal(prokNativeContract.main_chat.maxTokens, null);
});

test("ProkBot exact auxiliary wire distinguishes absent limit and declarations; other fields and roles fail closed", () => {
  const synthesis = { messages: [], model: "deepseek-flash", reasoning_effort: "low", stream: true,
    stream_options: { include_usage: true }, thinking: { type: "enabled" } };
  assert.equal(nativeProkWire("memory_extraction", synthesis), prokNativeContract.memory_extraction);
  for (const change of [{ max_tokens: null }, { max_tokens: 4096 }, { tools: [] }, { max_completion_tokens: 4096 }, { stream: false }])
    assert.throws(() => nativeProkWire("memory_extraction", { ...synthesis, ...change }), /SHAPE_DRIFT/);
  assert.throws(() => nativeProkWire("auto_review", synthesis), /ROLE_NOT_ADMITTED/);
  assert.throws(() => nativeProkWire("constructor", synthesis));
  assert.throws(() => nativeProkWire("main_chat", { ...synthesis, tools: [] }), /SHAPE_DRIFT/);
  assert.equal(nativeProkWire("compaction_summary", { ...synthesis, max_tokens: 32000 }), prokNativeContract.compaction_summary);
  assert.throws(() => nativeProkWire("compaction_summary", { ...synthesis, max_tokens: 4096 }), /SHAPE_DRIFT/);
});

test("ProkBot response calls cannot use unapproved declarations, recipients, file scope, or phases", () => {
  const safe = (name: string, args: object, phase = "smoke", sequence = 1, id = agent) => scopedNativeProkTool(name, JSON.stringify(args), phase, sequence, id);
  safe("SendToUser", { type: "text", content: "Isolated local reply." }, "formal", 1);
  for (const extra of [{ channel: "service:destination" }, { to: "dm" }, { reply_to: "t1u" }, { url: "file:///tmp/example" }, { images: [] }, { type: "widget" }])
    assert.throws(() => safe("SendToUser", { type: "text", content: "hello", ...extra }), /plain in-app/);
  assert.throws(() => safe("SendToUser", { type: "text", content: "![x](https://example.invalid/x)" }), /plain in-app/);
  assert.throws(() => safe("SendToUser", { type: "text", content: "[x](mailto:local@example.invalid)" }), /plain in-app/);
  for (const name of ["ExternalShell", "BrowserUse", "InstallPlugin", "CallMcpTool", "SendToAgent"])
    assert.throws(() => safe(name, {}), /executable tool/);
  safe("Shell", { command: "uname -m", description: "Read guest architecture" });
  assert.throws(() => safe("Shell", { command: "uname -m", description: "Read guest architecture" }, "formal"), /scoped executor/);
  assert.throws(() => safe("Shell", { command: "uname -m", description: "Read guest architecture", working_directory: "/" }), /scoped executor/);
  const file = `/data/runtime/host-data/agents/${agent}/memory/profile.md`;
  safe("Read", { path: file, offset: 1, limit: 10 }, "smoke", 2);
  assert.throws(() => safe("Read", { path: file }, "smoke", 2), /scoped memory/);
  assert.throws(() => safe("Read", { path: file }, "smoke", 2, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"), /scoped memory/);
  assert.throws(() => safe("Read", { path: file + "/../other.md" }, "smoke", 2), /scoped memory/);
  assert.throws(() => safe("Read", { path: file.replace("profile.md", "MEMORY.md") }, "smoke", 2), /scoped memory/);
  assert.throws(() => safe("Read", { path: file }, "smoke", 1), /scoped memory/);
});

test("native non-stream refusal sends nothing; C withholds an over-limit original SSE response", async () => {
  const captured: Buffer[] = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    captured.push(Buffer.concat(chunks));
    res.writeHead(200, { "Content-Type": "text/event-stream" }).end(buildDeepSeekTextSse({
      content: "Held model content must never arrive at the Bot.",
      usage: { prompt_tokens: 1, completion_tokens: 4097, total_tokens: 4098 },
    }));
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const qa = path.join(repository, ".local/qa");
  dir(qa);
  try {
    for (const stream of [false, true]) {
      const root = fs.mkdtempSync(path.join(qa, "prok-wire-limit-"));
      const config = comparisonProfile({ ...common, phase: "smoke", system: "prokbot-native-wire",
        endpoint: `http://127.0.0.1:${(upstream.address() as import("node:net").AddressInfo).port}/chat/completions` });
      const gate = await deepSeekGateway(root, { config, maxWireBytes: 524288 }, new AbortController().signal);
      try {
        gate.begin(1, []);
        const cap = gate.roles.native;
        const wire = Buffer.from(JSON.stringify({ model: "deepseek-flash", stream, reasoning_effort: "low",
          thinking: { type: "enabled" }, stream_options: { include_usage: true }, messages: [
            { role: "user", content: "<<SAND_MEMORY_SYNTHESIS_V1>> scoped local input" }] }));
        const send = () => fetch(cap.baseUrl + "/chat/completions", { method: "POST", headers: { authorization: "Bearer " + cap.token }, body: new Uint8Array(wire) });
        const response = await send();
        assert.equal(response.status, 409);
        assert.doesNotMatch(await response.text(), /Held model content|data: /);
        assert.equal(load(path.join(root, "dispatch-closed.json")).reason, stream
          ? "PROKBOT_OUTPUT_USAGE_UNPROVEN_OR_EXCEEDED" : "PROKBOT_UNAPPROVED_NON_STREAM_WIRE: memory_extraction");
        await (await send()).text();
        assert.equal(captured.length, stream ? 1 : 0);
        if (stream) assert.deepEqual(captured[0], wire);
      } finally { await gate.close(); }
    }
  } finally {
    const closing = once(upstream, "close");
    upstream.close(); upstream.closeAllConnections();
    await closing;
  }
});
