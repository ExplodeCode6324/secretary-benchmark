import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { sha } from "../../online/benchmark/io.ts";
import { go } from "../../online/benchmark/measurement/formal/contract.ts";
import { candidates } from "../../online/benchmark/measurement/v3/contract.ts";
import {
  compileInputs,
  parseConfig,
  freezeBatch,
  schedule,
  workload,
  type Inputs,
  type Sample,
} from "../../online/benchmark/measurement/v3/runner.ts";
import {
  freezePlan,
  secretaryBudgetEnv,
  usableInput,
} from "../../online/benchmark/measurement/v3/config.ts";
import {
  pairProfile,
  priorPairPolicy,
} from "../../online/benchmark/measurement/v3/pair.ts";
import { pairReply } from "../../online/benchmark/measurement/v3/pair-workload.ts";
import { checkReadback } from "../../online/benchmark/measurement/v3/native/variant.ts";
import {
  budgetCheck,
  inspectRequest,
} from "../../online/benchmark/measurement/v3/runtime/index.ts";
import { reserve } from "../../online/benchmark/measurement/v3/runtime/reserve.ts";
import { workerEnvironment } from "../../online/benchmark/measurement/v3/secretary/environment.ts";

const seed = sha("offline rehearsal");
const sample: Sample = {
  arm: "secretary",
  scenario: "pair",
  window: 100000,
  maxSteps: 45,
  maxDurationMs: 45000,
};
const native: Sample = { ...sample, arm: "prokbot" };
const config = (...samples: Sample[]) => ({
  schema: "measurement-v3-preflight-1",
  transport: "scripted",
  runtime: "pinned-local",
  semanticTime: "2026-12-14T11:00:00.000Z",
  deadline: "2030-01-01T00:00:00.000Z",
  windowVersion: "issue8-private-window-v3",
  pairSeed: seed,
  samples,
});
const frozen = (s: Sample) => {
  const inputs = {
    run: randomUUID(),
    config: parseConfig(config(s)),
    source: { sha256: sha("source") },
  } as Inputs;
  return freezeBatch(inputs, (v) => ({
    executor: { mode: "lima" },
    fingerprint: sha(v),
    hostImageId: "sha256:" + sha(v),
    manifestSha256: sha("manifest"),
  }))[0].frozen!;
};

test("R-B binds the unscored H4 workload, tools, cuts, routes and restart on both arms", () => {
  const cfg = parseConfig(config(sample, native));
  const old = parseConfig({ ...config(sample), windowVersion: undefined });
  assert.throws(() => compileInputs(old, randomUUID()), /RB_RETIRED_WINDOW/);
  const v2 = parseConfig({
    ...config(sample),
    windowVersion: "issue8-private-window-v2",
  });
  assert.throws(() => compileInputs(v2, randomUUID()), /RB_RETIRED_WINDOW/);
  assert.equal(schedule(v2, sample).deliveries.length, 27);
  assert.deepEqual(
    workload(old, sample).work.cuts.map((c) => c.sources.length),
    [14, 11],
  );
  assert.throws(() => compileInputs(cfg, randomUUID()), /RB_RETIRED_WINDOW/);
  const a = workload(cfg, sample),
    b = workload(cfg, native);
  assert.deepEqual(a, b);
  assert.equal(a.work.items.length, 0);
  assert.deepEqual(
    a.work.cuts.map((c) => [c.source, c.upper]),
    [
      ["entry-1", "entry-12"],
      ["entry-13", "entry-24"],
    ],
  );
  const script = schedule(cfg, native);
  assert.deepEqual(script, schedule(cfg, sample));
  assert.equal(script.deliveries.length, 29);
  assert.equal(script.actions.filter((a) => a.action === "restart").length, 1);
  assert.deepEqual(
    script.actions.slice(-3).map((s) => s.phase),
    ["restart", "followup", "followup"],
  );
  assert.equal(
    script.deliveries.filter((d) => d.route === "semantic_retraction").length,
    1,
  );
  assert.notEqual(
    a.work.sha256,
    workload({ ...cfg, pairSeed: sha("another") }, native).work.sha256,
  );
  for (const row of [sample, native]) {
    const { plan } = frozen(row);
    assert.equal(plan.lifecyclePolicy, priorPairPolicy);
    assert.equal(plan.profile.roles[0].model, go.model);
    assert.deepEqual(plan.opportunities, a.work.opportunities);
    for (const change of [
      { transport: "live" },
      { taskMode: "strict" },
      { tools: [] },
      { opportunities: plan.opportunities.slice(0, 1) },
    ])
      assert.throws(() => freezePlan({ ...plan, ...change }));
    const drift = structuredClone(plan);
    drift.profile.roles[0].provider = "deepseek";
    assert.throws(() => freezePlan(drift), /RB_PROFILE_DRIFT/);
  }
});

test("R-B refuses cross-track, mixed opportunities, legacy overrides and unapproved variants", () => {
  for (const cfg of [
    { ...config(sample), pairSeed: undefined },
    { ...config(sample), privateRoot: "forbidden" },
    { ...config(sample), longMemRoot: "forbidden" },
    { ...config(sample), transport: "live" },
    config({ ...sample, arm: "pi" }),
    config({ ...sample, lifecyclePolicy: "paired-v1" }),
    config({ ...sample, scenario: "dev" }),
    config({ ...sample, summaryThreshold: 68000 }),
    config({ ...sample, window: "native" }),
    config({ ...sample, maxSteps: 0, maxDurationMs: 0 }),
    config(sample, { ...native, maxSteps: 30, maxDurationMs: 30000 }),
    config(sample, { ...native, window: 64000 }),
    config({ ...sample, prokbotVariant: "native-budget-v1" }),
    config({ ...native, window: 64000, prokbotVariant: "native-budget-v1" }),
    config(native, { ...native, prokbotVariant: "native-budget-v1" }),
  ])
    assert.throws(() => parseConfig(cfg));
  assert.throws(
    () =>
      parseConfig({
        ...config({ ...sample, scenario: "dev" }),
        pairSeed: undefined,
        windowVersion: undefined,
      }),
    /V3_SCENARIO/,
  );
});

test("R-B three windows match Core #125, including all seven tiers and the distinct counting method", () => {
  for (const window of [...candidates, 128000]) {
    const p = pairProfile("secretary", window);
    const env = workerEnvironment(p, secretaryBudgetEnv(p));
    const probe = JSON.parse(
      execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          `
    import {readMatrix as matrix,model} from "./sut/secretary-v3/test_case/online/issue125/plan.ts";
    import {requestBudget} from "./sut/secretary-v3/src/pi_secretary/src/budget.ts";
    const m=matrix(${window});
    const rows=Object.entries(m.roles).flatMap(([role,b])=>(b.retry?["initial","retry"]:["initial"]).map(tier=>requestBudget(model,[],{role,tier})));
    console.log(JSON.stringify({env:m.env,rows}));
  `,
        ],
        { encoding: "utf8", env: { PATH: process.env.PATH, ...env } },
      ),
    );
    assert.deepEqual(probe.env, env);
    assert.equal(probe.rows.length, 7);
    for (const d of probe.rows) {
      const b = p.roles.find((b) => b.role === d.role)!;
      const cap =
        d.generation_policy.tier === "retry"
          ? b.generation!.retryRequestOutputTokens
          : b.generation!.requestOutputTokens;
      assert.equal(d.count_method, "utf8_bytes_upper_estimate_v1");
      assert.equal(d.count_source, "conservative_fallback");
      assert.equal(
        d.generation_policy.adapter_reasoning,
        b.generation!.reasoning,
      );
      assert.equal(d.usable_input_tokens, usableInput(b, cap, 0));
      assert.equal(d.effective_output_tokens, cap);
      assert.equal(d.effective_context_window, window);
      const request = {
        ...inspectRequest("secretary", 1, {
          model: go.model,
          messages: [{ role: "user", content: "fixture" }],
          max_tokens: cap,
        }),
        role: b.role,
      };
      assert.equal(
        budgetCheck(p, request, d.usable_input_tokens).status,
        "WITHIN_SCRIPTED",
      );
      assert.equal(
        budgetCheck(p, request, d.usable_input_tokens + 1).status,
        "EXCEEDED",
      );
    }
  }
});

test("R-B ProkBot checks effective route after reboot, cap absence and actual deployment reserve", () => {
  for (const window of candidates) {
    const { plan } = frozen({ ...native, window });
    const profile = plan.profile;
    assert.equal(
      profile.summaryThreshold,
      window === 100000 ? 68000 : window === 64000 ? 51000 : 24000,
    );
    const context = {
      model: go.model,
      contextWindowTokens: window,
      summaryThresholdTokens: profile.summaryThreshold,
      sandMultitask: "0",
      route: { effort: "low", fallbacks: 0, adaptiveClassifier: false },
    };
    const verify = (operatorContext: unknown) =>
      checkReadback(plan.prokbotBuild!, { operatorContext }, true, profile);
    verify(context);
    for (const patch of [
      { model: "deepseek-flash" },
      { contextWindowTokens: 1 },
      { summaryThresholdTokens: 24000 + 1 },
      { route: { ...context.route, fallbacks: 1 } },
      { maxOutputTokens: 4096 },
    ])
      assert.throws(() => verify({ ...context, ...patch }), /DRIFT/);
    const body = {
      model: go.model,
      messages: [{ role: "user", content: "fixture" }],
      tools: [{ name: "SendToUser" }],
      stream: true,
    };
    const r = reserve(
      inspectRequest("prokbot", 1, body),
      JSON.stringify(body),
      window,
    );
    assert.equal(r.capStatus, "UNKNOWN");
    assert.equal(r.remaining, window - r.input - 4096);
  }
  const revised = frozen({ ...native, prokbotVariant: "native-budget-v1" });
  assert.equal(revised.plan.prokbotBuild?.variant, "native-budget-v1");
});

test("R-B review script permits only the assigned registry lookup", () => {
  const task = "catalog-test";
  const decide = (operation: string, id = task) => {
    const r = inspectRequest("prokbot", 1, {
      model: go.model,
      messages: [
        {
          role: "user",
          content: JSON.stringify({
            proposed_tool_call: {
              action: "mcp",
              arguments: {
                server: { identifier: "benchmark-sandbox" },
                tool_name: "sandbox_task_registry",
                arguments: { operation, task_id: id },
              },
            },
          }),
        },
      ],
      tools: [{ name: "classify_auto_review_action" }],
    });
    return (pairReply(r, "tool", task)?.calls?.[0].args as any).decision;
  };
  assert.equal(decide("status"), "ALLOW");
  assert.equal(decide("status", "different"), "BLOCK");
  assert.equal(decide("start"), "BLOCK");
});
