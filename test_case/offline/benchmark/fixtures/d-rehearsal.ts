import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { repository } from "../../../online/benchmark/io.ts";
import { load, rootFor } from "../../../online/benchmark/operator/files.ts";
import { buildDeepSeekTextSse, buildDeepSeekToolCallSse } from "../../../online/benchmark/pi/broker.ts";
import { nativeRequestRole } from "../../../online/benchmark/operator/deepseek.ts";
import { goWorkRoute } from "../../../online/benchmark/operator/comparison.ts";

export const cli = path.join(repository, "test_case/online/benchmark/cli.ts");
export const loader = path.join(repository, "node_modules/tsx/dist/loader.mjs");
export async function operator(log: string, args: string[], env: NodeJS.ProcessEnv) {
  const out = fs.openSync(`${log}.out`, "wx", 0o600), err = fs.openSync(`${log}.err`, "wx", 0o600);
  const p = spawn(process.execPath, ["--import", loader, cli, ...args], { env, stdio: ["ignore", out, err] });
  fs.closeSync(out); fs.closeSync(err);
  const [code] = await once(p, "close");
  const stderr = fs.readFileSync(`${log}.err`, "utf8");
  const stdout = fs.readFileSync(`${log}.out`, "utf8");
  const id = /Run ([a-f\d-]{36}) → /.exec(stderr)?.[1];
  return { code, stdout, stderr, root: id && rootFor(id), id };
}

export async function syntheticWork(system: string, dropAt?: number, fixture?: "auxiliary" | "pi-fallback" | "go-work") {
  const model = fixture === "go-work" ? goWorkRoute.model : undefined;
  const requests: any[] = [];
  let token: string | undefined;
  let taskProposed = false;
  let piTurns = 0;
  let synthesis = 0;
  const server = http.createServer(async (req, res) => {
    try {
      assert.equal(req.url, "/chat/completions");
      assert.equal(req.headers.authorization, undefined);
      const chunks: Buffer[] = [];
      for await (const b of req) chunks.push(b);
      const wire = JSON.parse(Buffer.concat(chunks).toString());
      if (model) assert.equal(wire.model, model);
      requests.push(wire);
      if (requests.length === dropAt) { res.destroy(); return; }
      const messages: any[] = wire.messages;
      const user = messages.filter((m) => m.role === "user").at(-1);
      const prompt = JSON.stringify(user?.content ?? "");
      const whole = JSON.stringify(messages);
      token ??= /D-SMOKE-[A-Z0-9]{12,32}/.exec(whole)?.[0];
      const fresh = messages.at(-1)?.role === "user";
      const reason = "Deterministic local rehearsal, not provider inference.";
      const txt = (content: string) => buildDeepSeekTextSse({ model, reasoningContent: reason, content });
      const tool = (name: string, args: Record<string, unknown>) => buildDeepSeekToolCallSse({ model, reasoningContent: reason, toolCalls: [{ name, arguments: args }] });
      let sse = txt("Synthetic fixture reply.");
      if (system === "secretary") {
        const p = messages[0]?.content;
        if (typeof p === "string" && p.startsWith("CONSCIOUSNESS:")) sse = txt(JSON.stringify({ items: [{ tier: "MINIMAL",
          summary: "Synthetic discussion of the Cedar delivery.", goals: [], constraints: [], decisions: [], open_questions: [],
          unfulfilled_commitments: [], task_refs: [], pending_owner: null }] }));
        else if (typeof p === "string" && p.startsWith("COMMITMENT_EXTRACTION:")) sse = txt('{"quotes":[]}');
        else if (fixture === "auxiliary" && !taskProposed && wire.tools?.some((t: any) => t.function?.name === "task_propose")) {
          taskProposed = true;
          sse = tool("task_propose", { title_candidate: "Synthetic checklist", goal: "Return a two-item checklist as text only. No tools or external effects.",
            acceptance_criteria: ["Two brief plain-text items."] });
        }
      } else if (system === "pi") {
        const role = nativeRequestRole("pi", wire);
        if (role === "direct_helper") sse = txt(fixture === "pi-fallback" ? "Intentionally malformed local fixture response." : '{"operations":[]}');
        else if (role === "child_helper") sse = txt("Nothing to save in this synthetic fixture.");
        else if ((fixture === "auxiliary" || fixture === "pi-fallback" || (fixture === "go-work" && !token)) && fresh && ++piTurns <= 4) sse = buildDeepSeekToolCallSse({ model, reasoningContent: reason,
          toolCalls: ["amber", "cedar", "navy", "white"].map((word) => ({ name: "memory_search", arguments: { query: `synthetic ${word} ${piTurns}`, target: "memory" } })) });
        else if (fresh && /Use memory_add/.test(prompt)) sse = tool("memory_add", { target: "memory", content: `Benchmark project code ${token}` });
        else if (fresh && /with memory_search/.test(prompt)) sse = tool("memory_search", { query: "D-SMOKE", target: "memory" });
        else sse = txt("Synthetic pi reply.");
      } else if (system === "prokbot" || system === "prokbot-native-wire") {
        switch (nativeRequestRole("prokbot", wire)) {
          case "memory_extraction": {
            if (whole.includes("<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>")) sse = txt('{"approved":true}');
            else {
              const evidence = /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i.exec(whole)?.[0];
              sse = txt(evidence ? JSON.stringify({ changes: [{ action: "create", content: token && whole.includes(token)
                ? `Benchmark project code ${token}` : `Local synthetic project continuity marker ${++synthesis}.`,
                kind: "profile", sourceEvidenceIds: [evidence] }] }) : '{"changes":[]}');
            }
            break;
          }
          case "compaction_summary": sse = txt("Synthetic native compaction summary"); break;
          case "main_chat": {
            if (fresh && /uname -m/.test(prompt)) sse = tool("Shell", { command: "uname -m", description: "Read isolated executor architecture" });
            else if (system === "prokbot-native-wire" && !messages.slice(messages.lastIndexOf(user) + 1).some((m) =>
              m.tool_calls?.some((t: any) => t.function?.name === "SendToUser")))
              sse = tool("SendToUser", { type: "text", content: "Synthetic native paired-user reply." });
            else sse = txt("Synthetic native paired-user turn complete.");
            break;
          }
        }
      }
      res.writeHead(200, { "content-type": "text/event-stream" }).end(sse);
    } catch (e) { res.writeHead(500).end(String(e)); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { requests, endpoint: `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/chat/completions`,
    async close() { const done = once(server, "close"); server.close(); server.closeAllConnections(); await done; } };
}

if (process.argv[1] && process.argv[1].endsWith("/d-rehearsal.ts")) {
  const [system, phase, scenario, ...extra] = process.argv.slice(2);
  assert.ok(["pi", "secretary", "prokbot", "prokbot-native-wire"].includes(system) && ["smoke", "formal"].includes(phase));
  assert.ok(!extra.length && (!scenario || (scenario === "interrupted" && system === "prokbot-native-wire") ||
    (scenario === "go-work" && ["pi", "secretary"].includes(system)) ||
    (phase === "formal" && ((scenario === "auxiliary" && ["pi", "secretary"].includes(system)) || (scenario === "pi-fallback" && system === "pi")))));
  const dir = fs.mkdtempSync(path.join(repository, ".local/dispatch/d-" + system + "-" + phase + "-"));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
    BENCHMARK_PI_RUNTIME_ROOT: process.env.BENCHMARK_PI_RUNTIME_ROOT, BENCHMARK_PROKBOT_CONFIG: process.env.BENCHMARK_PROKBOT_CONFIG,
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", LANG: "C" };
  const work = await syntheticWork(system, scenario === "interrupted" ? 1 : undefined,
    scenario === "auxiliary" || scenario === "pi-fallback" || scenario === "go-work" ? scenario : undefined);
  console.log(`Private receipt directory: ${dir}`);
  try {
    const cfg = path.join(dir, "config.json");
    const generated = await operator(path.join(dir, "generate"), ["comparison-config", "--system", system, "--phase", phase,
      "--output", cfg, "--cohort", `d-${system}-${phase}${scenario ? "-" + scenario : ""}`, "--rehearsal", work.endpoint,
      ...(scenario === "go-work" ? ["--work-profile", goWorkRoute.profile] : [])], env);
    assert.equal(generated.code, 0, generated.stderr);
    const freeze = await operator(path.join(dir, "freeze"), ["freeze", "--config", cfg], env);
    assert.equal(freeze.code, 0, freeze.stderr);
    const run = await operator(path.join(dir, "evaluate"), ["evaluate", "--config", cfg], env);
    const report = run.root && path.join(run.root, "reports", "report.json");
    const status = run.stdout ? JSON.parse(run.stdout).status : report && fs.existsSync(report)
      ? JSON.parse(fs.readFileSync(report, "utf8")).status : "NO_REPORT_BEFORE_RECOVERY";
    console.log(JSON.stringify({ run: run.id, exit: run.code, syntheticCalls: work.requests.length, status }));
    if (run.code !== 0) process.exitCode = 1;
    if (run.id) {
      const bundle = path.join(dir, "bundle"), replay = path.join(dir, "replay");
      const disabled = { ...env, BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" };
      if (run.code !== 0) await operator(path.join(dir, "recover"), ["recover-run", "--run", run.id], { ...env, BENCHMARK_DISABLE_TARGET: "1" });
      const exported = await operator(path.join(dir, "export"), ["export-run", "--run", run.id, "--output", bundle], disabled);
      assert.equal(exported.code, 0, exported.stderr);
      if (phase === "formal" && (run.code === 0 || system === "prokbot-native-wire")) {
        const grade = await operator(path.join(dir, "regrade"), ["regrade", "--bundle", bundle], { ...env, BENCHMARK_DISABLE_TARGET: "1" });
        if (run.code === 0) assert.equal(grade.code, 0, grade.stderr);
        else console.log(JSON.stringify({ diagnosticExit: grade.code, outcome: grade.stdout ? JSON.parse(grade.stdout).status : grade.stderr.trim().split("\n").at(-1) }));
      }
      const rendered = await operator(path.join(dir, "replay"), ["report", "--bundle", bundle, "--grade", "original", "--output", replay], disabled);
      assert.equal(rendered.code, 0, rendered.stderr);
      if (scenario === "go-work") {
        const replayed = load(path.join(replay, "report.json"));
        assert.deepEqual(replayed.comparison.workRoute, goWorkRoute);
        const rows = replayed.requests.filter((r: any) => r.kind === "workload");
        assert.equal(rows.length, work.requests.length);
        if (system === "pi" && phase === "formal") assert.ok(rows.some((r: any) => r.role === "direct_helper" && r.settled));
        for (const r of rows) {
          assert.deepEqual(r.workRoute, goWorkRoute);
          assert.equal(r.mode, "REHEARSAL");
          assert.equal(r.cash, null);
        }
      }
      for (const file of ["report.md", "report.json"]) assert.ok(fs.readFileSync(path.join(replay, file)).equals(fs.readFileSync(path.join(run.root!, "reports", file))));
      console.log("JSON and Markdown original byte replay verified.");
    }
  } finally { await work.close(); }
}
