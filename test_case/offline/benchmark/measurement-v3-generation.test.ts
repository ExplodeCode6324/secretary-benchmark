import assert from "node:assert/strict";
import test from "node:test";
import { sha } from "../../online/benchmark/io.ts";
import {
  freezePlan,
  secretaryBudgetEnv,
  validateProfile,
} from "../../online/benchmark/measurement/v3/config.ts";
import type {
  Profile,
  RoleBudget,
} from "../../online/benchmark/measurement/v3/contract.ts";
import { cacheReport } from "../../online/benchmark/measurement/v3/lifecycle/requests.ts";
import {
  budgetCheck,
  inspectRequest,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import {
  checkSettings,
  linkRequests,
  secretaryProfile,
  segmentHashes,
} from "../../online/benchmark/measurement/v3/secretary/budget.ts";
import { workerEnvironment } from "../../online/benchmark/measurement/v3/secretary/environment.ts";

const at = "2026-12-13T01:00:00.000Z";
const hash = "1".repeat(64);
function freeze(profile: Profile) {
  return freezePlan({
    schema: "measurement-v3",
    run: "check",
    arm: "secretary",
    sample: "fixture",
    repeat: 1,
    profile,
    transport: "scripted",
    taskMode: "default",
    permissions: [],
    tools: [],
    materials: [],
    semanticTime: at,
    opportunities: [
      { phase: "maintenance", maxSteps: 1, maxDurationMs: 100, deadline: at },
    ],
    reset: { trigger: "never", maxCount: 0, carry: [] },
    hashes: {
      source: hash,
      inputs: hash,
      runtime: hash,
      adapter: hash,
      scorer: hash,
    },
  });
}
function profile() {
  const p = secretaryProfile(100000);
  p.policyVersion = "request-local-tokenizer-v3";
  for (const b of p.roles) {
    b.inputTokens = 100000;
    b.safetyTokens = 5000;
    b.toolReserve = 4096;
    const amount = b.role === "main" || b.role === "summary" ? 8192 : 4096;
    const retry = b.role === "summary" || b.role === "alignment";
    b.outputTokens = retry ? 2 * amount : amount;
    b.generation = {
      requestOutputTokens: amount,
      reasoning: b.role === "alignment" ? "off" : "low",
      ...(retry ? { retryRequestOutputTokens: 2 * amount } : {}),
    };
  }
  return p;
}

test("legacy freeze and 23 keys stay unchanged, explicit five-role policy binds 35 keys", () => {
  const old = secretaryProfile(100000);
  assert.equal(
    freeze(old).freeze,
    "385a50cff433b552963f4793775489cf5d964168df4d81a674d8899e17bd7921",
  );
  const before = secretaryBudgetEnv(old);
  assert.equal(Object.keys(workerEnvironment(old, before)).length, 23);
  const p = profile();
  const env = secretaryBudgetEnv(p);
  assert.equal(Object.keys(workerEnvironment(p, env)).length, 35);
  assert.equal(env.SECRETARY_MAIN_REQUEST_OUTPUT_TOKENS, "8192");
  assert.equal(env.SECRETARY_TASK_REQUEST_OUTPUT_TOKENS, "4096");
  assert.equal(env.SECRETARY_SUMMARY_RETRY_REQUEST_OUTPUT_TOKENS, "16384");
  assert.equal(env.SECRETARY_ALIGNMENT_RETRY_REQUEST_OUTPUT_TOKENS, "8192");
  assert.equal(env.SECRETARY_ALIGNMENT_REASONING, "off");
  const initial = freeze(p);
  p.roles[0].generation!.reasoning = "off";
  assert.notEqual(freeze(p).freeze, initial.freeze);
  assert.throws(() => workerEnvironment(p, env), /S_ENV/);
  assert.throws(() => workerEnvironment(old, env), /S_ENV/);
  for (const patch of [
    { SECRETARY_MAIN_RETRY_REQUEST_OUTPUT_TOKENS: "4096" },
    { SECRETARY_MAIN_REASONING: "off" },
    { EXTRA: "x" },
  ])
    assert.throws(
      () =>
        workerEnvironment(initial.plan.profile, {
          ...env,
          ...patch,
        }),
      /S_ENV/,
    );
});

test("malformed generation, mixed policy, unsupported effort and impossible tiers fail closed", () => {
  for (const patch of [
    { requestOutputTokens: 0 },
    { requestOutputTokens: 1.25 },
    { requestOutputTokens: 8193 },
    { reasoning: "high" },
    { retryRequestOutputTokens: 8192 },
    { thinking_budget: 20 },
  ]) {
    const p = profile();
    Object.assign(p.roles[0].generation!, patch);
    assert.throws(() => validateProfile(p), /V3_/);
  }
  const p = profile();
  assert.throws(
    () =>
      validateProfile({ ...p, policyVersion: "request-local-tokenizer-v2" }),
    /GENERATION_POLICY/,
  );
  for (const retry of [undefined, 4096, 16385]) {
    p.roles[2].generation!.retryRequestOutputTokens = retry;
    assert.throws(() => validateProfile(p), /V3_/);
  }
  delete p.roles[0].generation;
  assert.throws(() => validateProfile(p), /GENERATION_POLICY/);
});

// Independent S-contract fixture. No target checkout, app, request or schema substitution.
function budget(b: RoleBudget, retry = false, reserve = 0) {
  assert.notEqual(b.role, "helper");
  const g = b.generation!;
  const output = retry ? g.retryRequestOutputTokens! : g.requestOutputTokens;
  const usable = 95000 - output - reserve;
  return {
    role: b.role,
    policy_id: hash,
    catalog_context_window: 1000000,
    catalog_max_output_tokens: 384000,
    effective_context_window: 100000,
    estimated_tokens: 100,
    usable_input_tokens: usable,
    occupancy: 100 / usable,
    world_reserve_tokens: 0,
    tool_reserve_tokens: reserve,
    safety_margin_tokens: 5000,
    deployment_limit_verified: true,
    requested_output_tokens: output,
    effective_output_tokens: output,
    count_method: "local_tokenizer_envelope_v2" as const,
    generation_policy: {
      version: 1,
      tier: retry ? "retry" : "initial",
      initial_request_output_tokens: g.requestOutputTokens,
      retry_request_output_tokens: g.retryRequestOutputTokens ?? null,
      deployment_context_window: 100000,
      input_limit_tokens: 100000,
      role_output_limit_tokens: b.outputTokens,
      business_output_limit_tokens: null,
      requested_reasoning: g.reasoning,
      adapter_reasoning: g.reasoning,
      reasoning_fallback: null,
      reasoning_token_limit: "unsupported",
      reduction_reasons: [],
      ...(b.role === "main" ? { memory_layout_version: 2 } : {}),
    },
  };
}

test("configured_budget equals each role's empty budget and agrees independently with its frozen settings", () => {
  const p = profile();
  const rows = p.roles.map((b) => {
    const g = b.generation!;
    return {
      role: b.role,
      provider: b.provider,
      model: b.model,
      config: {
        policy: p.policyVersion,
        contextLimit: 100000,
        inputLimit: 100000,
        outputLimit: b.outputTokens,
        target: 0.3,
        normal: 0.6,
        forced: 0.8,
        outputTokens: g.requestOutputTokens,
        retryOutputTokens: g.retryRequestOutputTokens ?? null,
        reasoning: g.reasoning,
        reasoningExplicit: true,
        toolReserve: 4096,
        safetyTokens: 5000,
      },
      empty: budget(b),
      ...(g.retryRequestOutputTokens
        ? { summary: [g.requestOutputTokens, g.retryRequestOutputTokens] }
        : {}),
    };
  });
  const overview = {
    diagnostics_schema_version: "4",
    capability_version: 4,
    watermark: {
      journal_sequence: "1",
      event_sequence: "1",
      journal_digest: hash,
      owner_epoch: "1",
    },
    session_id: "session",
    roles: p.roles.map((b) => ({
      role: b.role,
      status: "available",
      configured_budget: budget(b),
    })),
    session: { state: "idle", active_loop_id: null },
    maintenance: {
      status: "available",
      summaries: [],
      extractions: [],
      complete_cycle_status: "supported",
    },
    call_count: 0,
  };
  const check = () =>
    checkSettings(
      p,
      rows as Parameters<typeof checkSettings>[1],
      overview as Parameters<typeof checkSettings>[2],
    );
  check();
  for (const [i, row] of rows.entries()) {
    const configured = overview.roles[i].configured_budget;
    configured.policy_id = sha("drift");
    assert.throws(check, /S_CONFIG_MISMATCH/);
    configured.policy_id = hash;
    const original = row.config.reasoning;
    row.config.reasoning = original === "low" ? "off" : "low";
    assert.throws(check, /S_CONFIG_MISMATCH/);
    row.config.reasoning = original;
    for (const d of [row.empty, configured])
      d.generation_policy.reasoning_token_limit = "4096";
    assert.throws(check, /S_GENERATION/);
    for (const d of [row.empty, configured])
      d.generation_policy.reasoning_token_limit = "unsupported";
    if (row.summary) {
      row.summary.reverse();
      assert.throws(check, /S_RETRY_LIMIT/);
      row.summary.reverse();
    }
    check();
  }
});

function pair(
  b: RoleBudget,
  retry = false,
  patch: Record<string, unknown> = {},
) {
  const system = {
    main: "main",
    task: "TASK_EXECUTOR",
    summary: "CONSCIOUSNESS:",
    extraction: "COMMITMENT_EXTRACTION:",
    alignment: "ALIGNMENT_V1.",
    helper: "",
  }[b.role];
  const tools = b.role === "task" ? [{ name: "submit_result" }] : [];
  const d = budget(b, retry, tools.length ? b.toolReserve : 0);
  const low = b.generation!.reasoning === "low";
  const type = low ? "enabled" : "disabled";
  const body = {
    model: b.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: "question" },
    ],
    ...(tools.length ? { tools } : {}),
    max_tokens: d.effective_output_tokens,
    thinking: { type },
    ...(low ? { reasoning_effort: "low" } : {}),
    ...patch,
  };
  const raw = Buffer.from(JSON.stringify(body));
  const digest = sha(raw);
  const model = {
    provider: b.provider,
    api: "openai-completions",
    model: b.model,
    compat_hash: hash,
  };
  const call = {
    id: "one",
    role: b.role,
    model,
    budget: d,
    wire_generation: {
      output_field: "max_tokens",
      output_tokens: body.max_tokens,
      thinking_type: type,
      reasoning_effort: low ? "low" : null,
    },
    usage: {
      status: "observed",
      prompt_tokens: 10,
      uncached_input_tokens: 10,
      cached_input_tokens: 0,
      output_tokens: 5,
    },
    request_evidence: {
      status: "available",
      reference: {
        content_version: digest,
        bytes: String(raw.length),
        media_type: "application/json",
      },
      semantic: {
        role: b.role,
        model_config: model,
        blocks: segmentHashes(body).map(({ sha256, bytes, kind }, index) => ({
          index,
          sha256,
          bytes,
          kind: kind === "message" ? "conversation_history" : kind,
        })),
        wire_chunks: [
          {
            bytes: raw.length,
            sha256: sha(JSON.stringify(raw.toString("base64"))),
          },
        ],
      },
    },
  };
  const wire = {
    id: "one",
    seq: 1,
    complete: true,
    http: 200,
    body,
    role: b.role,
    requestedModel: b.model,
    servedModel: b.servedModel,
    request: { content: { value: { sha256: digest, bytes: raw.length } } },
    jsonBytes: raw.length,
    jsonSha256: digest,
    tools,
    maxTokens: body.max_tokens,
    usage: { prompt_tokens: 10, completion_tokens: 5 },
    budget: { status: "WITHIN_SCRIPTED" },
  };
  return { call, wire };
}

test("script cap, policy, final body and wire diagnostics bind each of seven role/tier combinations", () => {
  const p = profile();
  const link = ({ call, wire }: ReturnType<typeof pair>) =>
    linkRequests(
      p,
      [call] as unknown as Parameters<typeof linkRequests>[1],
      [wire] as unknown as Parameters<typeof linkRequests>[2],
    );
  for (const b of p.roles) {
    for (const retry of b.generation!.retryRequestOutputTokens
      ? [false, true]
      : [false]) {
      const x = pair(b, retry);
      assert.deepEqual(link(x).missing, []);
      const r = inspectRequest("secretary", 1, x.wire.body);
      assert.equal(r.role, b.role);
      assert.equal(budgetCheck(p, r, 10).status, "WITHIN_SCRIPTED");
      assert.equal(
        budgetCheck(
          p,
          { ...r, body: { ...r.body, max_tokens: b.outputTokens + 1 } },
          10,
        ).status,
        "EXCEEDED",
      );
      const reduced = pair(b, retry, { max_tokens: 2048 });
      const d = reduced.call.budget;
      d.effective_output_tokens = 2048;
      d.usable_input_tokens = 95000 - 2048 - d.tool_reserve_tokens;
      d.occupancy = 100 / d.usable_input_tokens;
      assert.throws(() => link(reduced), /S_GENERATION/);
      Object.assign(d.generation_policy, {
        business_output_limit_tokens: 2048,
        reduction_reasons: ["business_limit"],
      });
      assert.deepEqual(link(reduced).missing, []);
      x.call.wire_generation.output_tokens++;
      assert.throws(() => link(x), /S_WIRE_GENERATION/);
      x.call.wire_generation.output_tokens--;
      x.call.budget.generation_policy.tier = retry ? "initial" : "retry";
      assert.throws(() => link(x), /S_GENERATION/);
      for (const patch of [
        { reasoning_effort: "high" },
        { thinking: { type: "enabled", budget_tokens: 4 } },
        { max_completion_tokens: 1 },
      ])
        assert.throws(() => link(pair(b, retry, patch)), /S_WIRE_GENERATION/);
    }
  }
});

test("reasoning is a subset, explicit zero is preserved, unknown or conflict stays unknown", () => {
  const p = profile();
  const f = freeze(p);
  for (const [dto, raw, expected] of [
    [0, 0, 0],
    [null, 4, null],
    [4, undefined, 4],
    [2, 4, null],
    [6, undefined, null],
    [undefined, 4, 4],
  ] as const) {
    const { wire, call } = pair(p.roles[0]);
    if (raw !== undefined)
      Object.assign(wire.usage, {
        completion_tokens_details: { reasoning_tokens: raw },
      });
    if (dto !== undefined) Object.assign(call.usage, { reasoning_tokens: dto });
    const result = cacheReport(
      f,
      { steps: [] } as unknown as Parameters<typeof cacheReport>[1],
      [{ wire, call, phase: "initial", frame: 1 }] as unknown as Parameters<
        typeof cacheReport
      >[2],
    );
    assert.equal(result.calls[0].output, 5);
    assert.equal(result.calls[0].reasoning, expected);
  }
});
