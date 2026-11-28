// Explicit native RPC diagnostic: not a formal trajectory or automatic-trigger test.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { repository, sha } from "../../../online/benchmark/io.ts";
import { PiRpcSession, preparePiRunHome } from "../../../online/benchmark/pi/adapter.ts";
import { deepSeekGateway, nativeRequestRole } from "../../../online/benchmark/operator/deepseek.ts";
import { dir, load, seal } from "../../../online/benchmark/operator/files.ts";
import { comparisonProfile } from "../../../online/benchmark/operator/native-profile.ts";
import { prepareNativeProject, verifiedNative } from "../../../online/benchmark/operator/native-runtime.ts";

const parent = path.join(repository, ".local", "qa");
dir(parent);
const root = fs.mkdtempSync(path.join(parent, "d-pi-compaction-"));
console.log(root);
const installed = verifiedNative("pi");
assert.equal(installed.native, "pi");
const project = prepareNativeProject();
const calls: string[] = [];
const local = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const b of req) chunks.push(b);
  const role = nativeRequestRole("pi", JSON.parse(Buffer.concat(chunks).toString()));
  if (req.url !== "/chat/completions" || req.headers.authorization || !["main", "native_compaction"].includes(role)) {
    res.writeHead(400).end(); return;
  }
  calls.push(role);
  // Deliberately omit usage. Text is a deterministic fixture, not provider inference.
  const chunk = (delta: object, finish_reason: string | null) => "data: " + JSON.stringify({ id: `fixture-${calls.length}`,
    object: "chat.completion.chunk", model: "deepseek-flash", choices: [{ index: 0, delta, finish_reason }] }) + "\n\n";
  res.writeHead(200, { "Content-Type": "text/event-stream" }).end(chunk({ role: "assistant", content:
    role === "main" ? "Fixture turn recorded." : "Fixture summary of public synthetic entries." }, null) + chunk({}, "stop") + "data: [DONE]\n\n");
});
local.listen(0, "127.0.0.1");
await once(local, "listening");
let gate: Awaited<ReturnType<typeof deepSeekGateway>> | undefined;
let session: PiRpcSession | undefined;
try {
  const config = comparisonProfile({ system: "pi", phase: "formal", cohort: "offline-pi-explicit-compact",
    runtimeDigest: installed.digest, endpoint: `http://127.0.0.1:${(local.address() as import("node:net").AddressInfo).port}/chat/completions` });
  const signal = AbortSignal.timeout(95_000);
  gate = await deepSeekGateway(root, { config, maxWireBytes: 524288 }, signal);
  const route = gate.roles.native;
  const home = preparePiRunHome({ runHome: path.join(root, "pi-home"), projectDir: project.path, runtime: installed.runtime,
    brokerUrl: route.baseUrl, brokerCapability: route.token });
  session = new PiRpcSession({ runtimeDir: installed.runtime.runtimeDir, layout: home, brokerPort: Number(new URL(route.baseUrl).port), brokerCapability: route.token });
  const startup = await session.start();
  assert.deepEqual((await session.rpc("get_messages")).messages, []);
  // Disable automatic invocation for this diagnostic only; leave context, reserve,
  // keep-recent and wire model ceilings untouched. Invoke documented compact RPC.
  await session.rpc("set_auto_compaction", { enabled: false });
  const turns = [];
  for (const sequence of [1, 2, 3]) {
    const text = `Offline ledger turn ${sequence}\n` + Array.from({ length: 600 }, (_, i) =>
      `Synthetic inventory row ${sequence}-${i}: drawer ${i % 27}, shelf ${i % 13}, no action requested.`).join("\n");
    gate.begin(sequence, []);
    await session.rpc("prompt", { message: text });
    for (;;) {
      const state = await session.rpc("get_state");
      const messages = (await session.rpc("get_messages")).messages.filter((msg: any) => msg.role === "user" || msg.role === "assistant");
      if (!state.isStreaming && messages?.length === 2 * sequence && gate.inspect(sequence).calls.length === 1 && !gate.inspect(sequence).pending) break;
      await delay(40, undefined, { signal });
    }
    await gate.end(sequence);
    turns.push({ sequence, bytes: Buffer.byteLength(text), sha256: sha(text) });
  }
  seal(path.join(root, "input.json"), { mode: "EXPLICIT_RPC_ONLY", automaticThresholdExercised: false,
    runtime: installed.pin, runtimeDigest: installed.digest, startup, turns, usage: "not supplied by synthetic fixture" });
  gate.begin(4, []);
  try {
    const result = await session.rpc("compact");
    await gate.end(4);
    const receipts = fs.readdirSync(path.join(root, "transport")).filter((f) => f.endsWith(".request.json"))
      .map((f) => load(path.join(root, "transport", f))).filter((r) => r.role === "native_compaction");
    assert.ok(receipts.length > 0, "No native compaction wire recorded");
    seal(path.join(root, "result.json"), { result: "CONFORMS_TO_FROZEN_WIRE", rpc: result, calls,
      requestDigests: receipts.map((r) => r.digest) });
    console.log(JSON.stringify({ rpc: "compact", outcome: "CONFORMS_TO_FROZEN_WIRE", calls }));
  } catch (error) {
    const refused = path.join(root, "rejected-work");
    const rows = fs.existsSync(refused) ? fs.readdirSync(refused).map((f) => load(path.join(refused, f))) : [];
    if (!rows.some((r) => r.role === "native_compaction" && r.observed)) throw error;
    seal(path.join(root, "result.json"), { result: "NATIVE_WIRE_REFUSED", error: String(error), calls, rejected: rows });
    console.log(JSON.stringify({ rpc: "compact", outcome: "NATIVE_WIRE_REFUSED", calls }));
  }
} finally {
  try {
    if (session?.isRunning()) {
      const stop = await session.shutdownGraceful();
      seal(path.join(root, "stop.json"), stop);
      assert.equal(stop.clean, true);
    }
  } finally {
    await gate?.close();
    project.release();
    const closing = once(local, "close");
    local.close(); local.closeAllConnections();
    await closing;
  }
}
