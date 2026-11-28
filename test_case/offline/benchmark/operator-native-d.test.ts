import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { repository } from "../../online/benchmark/io.ts";
import { config, load, openSeal, put } from "../../online/benchmark/operator/files.ts";
import { deepSeekGateway, nativeRequestRole } from "../../online/benchmark/operator/deepseek.ts";
import { comparisonProfile } from "../../online/benchmark/operator/native-profile.ts";
import { resolveInstallPrefixOrDefault, ensurePiRuntime } from "../../online/benchmark/pi/install.ts";
import { operator, syntheticWork } from "./fixtures/d-rehearsal.ts";

const privateDir = () => {
  const dir = path.join(repository, ".local", "qa");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return fs.mkdtempSync(path.join(dir, "package-d-"));
};

test("D freezes three distinct boundary policies with a shared formal timeline and separate smoke budgets", () => {
  const dir = privateDir();
  const systems = ["pi", "secretary", "prokbot"] as const;
  const seen = new Set<string>();
  let timeline: unknown;
  for (const system of systems) {
    for (const phase of ["formal", "smoke"] as const) {
      const file = path.join(dir, `${system}-${phase}.json`);
      const profile = comparisonProfile({ system, phase, endpoint: "http://127.0.0.1:23456/chat/completions",
        cohort: `d-unit-${system}-${phase}`, runtimeDigest: "a".repeat(64) });
      put(file, Buffer.from(JSON.stringify(profile)));
      const c = config(file);
      assert.equal(c.judge, "fixture");
      assert.equal(c.timeoutSeconds, 900);
      assert.equal(c.repeat, 1);
      if (phase === "formal") {
        seen.add(c.comparison.boundary);
        if (timeline) assert.deepEqual(c.timeline, timeline); else timeline = c.timeline;
        assert.equal(c.maxJudgeCalls, 40);
        assert.equal(c.maxWorkloadCalls, 48);
        if (system === "prokbot") assert.deepEqual(c.comparison.roles.compaction_summary.allocations, [0, 0, 0, 1, 0, 0]);
      } else {
        assert.equal(c.maxJudgeCalls, 0);
        assert.equal(c.maxWorkloadCalls, 12);
        assert.match(c.timeline[0].text, /D-SMOKE-[A-Z0-9]{16}/);
        assert.equal(c.timeline.length, 2);
      }
    }
  }
  assert.deepEqual([...seen], ["fresh-session", "secretary-reopen", "same-conversation-reconnect"]);
  const wire = (names: string[]) => ({ tools: names.map((name) => ({ function: { name } })), messages: [{ role: "system", content: "auto-review is described here" }] });
  assert.equal(nativeRequestRole("prokbot", wire(["SendToUser", "Shell", "Read"])), "main_chat");
  assert.equal(nativeRequestRole("prokbot", wire(["classify_sand_auto_review_action"])), "auto_review");
});

test("D refuses the observed ProkBot wire conflicts before any synthetic upstream request", async () => {
  const mock = await syntheticWork("prokbot");
  try {
    const profile = comparisonProfile({ system: "prokbot", phase: "smoke", cohort: "d-prok-wire-negative",
      endpoint: mock.endpoint, runtimeDigest: "a".repeat(64) });
    for (const [wire, expected] of [
      [{}, "Unapproved DeepSeek wire settings"],
      [{ max_tokens: 4096, tools: ["Shell", "Read", "ExternalShell", "SendToUser"].map((name) => ({ type: "function", function: { name } })) }, "Unapproved tool in DeepSeek request"],
    ] as const) {
      const root = privateDir();
      const m = { config: profile, maxWireBytes: 524288 };
      const signal = new AbortController().signal;
      const gate = await deepSeekGateway(root, m, signal);
      try {
        gate.begin(1, []);
        const cap = gate.roles.native;
        const send = async () => {
          const r = await fetch(cap.baseUrl + "/chat/completions", { method: "POST", headers: { authorization: "Bearer " + cap.token },
            body: JSON.stringify({ model: "deepseek-flash", stream: true, thinking: { type: "enabled" },
              reasoning_effort: "low", messages: [{ role: "user", content: "synthetic bounded probe" }], ...wire }) });
          await r.text();
          assert.equal(r.headers.get("x-should-retry"), "false");
          return r.status;
        };
        assert.equal(await send(), 409);
        assert.equal(await send(), 409);
        assert.equal(load(path.join(root, "dispatch-closed.json")).reason, expected);
        assert.equal(mock.requests.length, 0);
      } finally { await gate.close(); }
      await assert.rejects(deepSeekGateway(root, m, signal), /dispatch/i);
    }
  } finally { await mock.close(); }
});

test("D genuine Pi smoke proves native curated write/read; interrupted formal run after reopen never resends", { timeout: 160_000 }, async () => {
  const dir = privateDir();
  const prefix = resolveInstallPrefixOrDefault();
  await ensurePiRuntime();
  const env = { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
    BENCHMARK_PI_RUNTIME_ROOT: prefix, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  const noTarget = { ...env, BENCHMARK_DISABLE_TARGET: "1" };
  const noEndpoints = { ...noTarget, BENCHMARK_DISABLE_JUDGE: "1" };
  for (const phase of ["smoke", "formal"] as const) {
    const work = await syntheticWork("pi", phase === "formal" ? 5 : undefined);
    const runCli = (step: string, args: string[], use = env) => operator(path.join(dir, `${phase}-${step}`), args, use);
    try {
      const cfg = path.join(dir, `${phase}.json`);
      const generated = await runCli("config", ["comparison-config", "--system", "pi", "--phase", phase, "--output", cfg,
        "--cohort", `package-d-${phase}`, "--rehearsal", work.endpoint]);
      assert.equal(generated.code, 0, generated.stderr);
      const frozen = await runCli("freeze", ["freeze", "--config", cfg]);
      assert.equal(frozen.code, 0, frozen.stderr);
      assert.equal(work.requests.length, 0);
      const run = await runCli("evaluate", ["evaluate", "--config", cfg]);
      assert.ok(run.root && run.id, run.stderr);
      const b = openSeal(path.join(run.root, "native/boundary.json"));
      assert.notEqual(b.before.process, b.after.process);
      assert.notEqual(b.before.session, b.after.session);
      assert.equal(b.before.store, b.after.store);
      assert.equal(b.evidence.indexedSession.session, b.before.session);
      if (phase === "smoke") {
        assert.equal(run.code, 0, run.stderr);
        const proof = openSeal(path.join(run.root, "native/mechanism.json"));
        assert.equal(proof.write.files[0].file, "pi-hermes-memory/MEMORY.md");
        assert.ok(proof.read.tools.length > 0);
        assert.equal(work.requests.length, 4);
      } else {
        assert.notEqual(run.code, 0);
        assert.equal(b.sequence, 4);
        assert.equal(work.requests.length, 5);
        const e = openSeal(path.join(run.root, "execution.json"));
        assert.equal(e.events.length, 4);
        assert.equal(e.partial, true);
        const failure = fs.readFileSync(path.join(run.root, "dispatch-closed.json"));
        assert.equal(load(path.join(run.root, "dispatch-closed.json")).sequence, 5);
        assert.equal((await runCli("recover", ["recover-run", "--run", run.id], noTarget)).code, 0);
        assert.deepEqual(fs.readFileSync(path.join(run.root, "dispatch-closed.json")), failure);
      }
      const bundle = path.join(dir, `${phase}-bundle`), replay = path.join(dir, `${phase}-replay`);
      assert.equal((await runCli("export", ["export-run", "--run", run.id, "--output", bundle], noEndpoints)).code, 0);
      assert.equal((await runCli("report", ["report", "--bundle", bundle, "--grade", "original", "--output", replay], noEndpoints)).code, 0);
      for (const f of ["report.json", "report.md"]) assert.deepEqual(fs.readFileSync(path.join(replay, f)), fs.readFileSync(path.join(run.root, "reports", f)));
      assert.equal(work.requests.length, phase === "formal" ? 5 : 4);
    } finally { await work.close(); }
  }
});
