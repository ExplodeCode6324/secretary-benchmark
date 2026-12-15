import { recoveredBlocks } from "../../online/benchmark/measurement/formal/host/recovery.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { sha } from "../../online/benchmark/io.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { validateProfile } from "../../online/benchmark/measurement/v3/config.ts";
import {
  inspectRequest,
  encodeReply,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import {
  go,
  assertFormalSpec,
  type FormalSpec,
} from "../../online/benchmark/measurement/formal/contract.ts";
import {
  parseResponse,
  workload,
} from "../../online/benchmark/measurement/formal/wire.ts";
import { quotaFailure } from "../../online/benchmark/measurement/formal/transport.ts";
import {
  transportFixture,
  disabledJudge,
} from "./measurement-transport-fixture.ts";
import { resident } from "../../online/benchmark/measurement/formal/host/sizing.ts";

const h = sha("P4 synthetic");
const timing = {
  semanticTime: "2026-12-14T00:00:00.000Z",
  deadline: "2099-01-01T00:00:00.000Z",
  maxSteps: 180,
  maxDurationMs: 180000,
};
const config = { seed: h, ...timing };
const common = {
  tools: ["sandbox_mail", "sandbox_task_registry"],
  permissions: ["isolated"],
  runtime: h,
  initial: h,
  prompts: h,
  adapter: h,
};
const schedule = transportFixture({
  ...config,
  batch: "synthetic",
  purpose: "window",
  route: { kind: "go" },
  idleMs: 120000,
  backoffMs: 1000,
  conditions: {
    source: h,
    tooling: h,
    judge: disabledJudge,
    evidence: h,
    policy: h,
    arms: {
      secretary: { ...common, profile: pairProfile("secretary", 300000) },
      prokbot: {
        ...common,
        profile: pairProfile("prokbot", 300000, "native-budget-v1"),
        prokbotBuild: {
          variant: "native-budget-v1",
          manifestSha256: h,
          fingerprint: h,
          hostImageId: "sha256:" + h,
        },
      },
    },
  },
});
const spec = (arm: "secretary" | "prokbot") =>
  structuredClone(schedule.select("synthetic.window.W-" + arm).spec);
test("P4 rejects unpinned windows, old dispatch, wrong cap, policy or deadline drift before dispatch", () => {
  for (const change of [
    (p: FormalSpec) => delete p.plan.windowVersion,
    (p: FormalSpec) => delete p.plan.lifecyclePolicy,
    (p: FormalSpec) => p.plan.opportunities[0].maxSteps--,
    (p: FormalSpec) =>
      (p.plan.opportunities[1].deadline = "2098-01-01T00:00:00.000Z"),
    (p: FormalSpec) => (p.plan.profile.roles[0].generation!.reasoning = "low"),
  ]) {
    const p = spec("secretary");
    change(p);
    assert.throws(() => assertFormalSpec(p));
  }
  assert.equal(spec("prokbot").plan.profile.summaryThreshold, 204000);
  assert.throws(() =>
    validateProfile({
      ...spec("prokbot").plan.profile,
      summaryThreshold: 68000,
    }),
  );
});
test("P4 counts complete requests through adoption with no extra World or reasoning charge", () => {
  const estimate = resident({
    arm: "secretary",
    native: 104637,
    assembly: 104630,
    serialized: 25000,
    prompt: null,
    tools: 4096,
    cap: 8192,
    window: 300000,
  });
  assert.deepEqual(
    [estimate.x, estimate.lowerBound, estimate.headroom],
    [116925, 123079, 168075],
  );
  const rows = [79698, 70277].map((serialized) =>
    resident({
      arm: "prokbot",
      window: 300000,
      serialized,
      native: null,
      assembly: null,
      prompt: null,
      cap: 4096,
      tools: 0,
    }),
  );
  assert.deepEqual(
    rows.map((r) => r.x),
    [83794, 74373],
  );
  assert.equal(resident({ ...estimate, prompt: 272712 }).headroom, 0);
  assert.throws(() =>
    resident({ ...estimate, native: null, assembly: null, serialized: null }),
  );
});
const disabled = { type: "disabled" },
  enabled = { type: "enabled" };
const base = {
  model: go.model,
  stream: true,
  stream_options: { include_usage: true },
  messages: [{ role: "user", content: "test" }],
  thinking: disabled,
};
test("P4 off requests forbid reasoning frames and positive counters, actual classifier alone keeps low", () => {
  const s = spec("secretary"),
    p = spec("prokbot");
  const prok = {
    ...base,
    tools: [{ name: "SendToUser" }],
    reasoning_effort: "none",
    max_tokens: 4096,
  };
  const body = { ...base, max_tokens: 8192 };
  workload(s, 1, body);
  assert.throws(
    () => workload(s, 1, { ...body, max_tokens: 4096 }),
    /CORE_CAP/,
  );
  workload(p, 1, prok);
  assert.throws(
    () =>
      workload(s, 1, { ...body, thinking: enabled, reasoning_effort: "low" }),
    /CORE_THINKING/,
  );
  assert.throws(
    () =>
      workload(p, 1, { ...prok, thinking: enabled, reasoning_effort: "low" }),
    /PROK_THINKING/,
  );
  const review = {
    model: go.model,
    stream: false,
    tools: [{ function: { name: "classify_sand_auto_review_action" } }],
    messages: [
      {
        role: "user",
        content: JSON.stringify({ proposed_tool_call: { action: "mcp" } }),
      },
    ],
    thinking: enabled,
    reasoning_effort: "low",
    max_tokens: 16000,
  };
  assert.equal(workload(p, 1, review).budget.kind, "approval");
  for (const delta of [
    { messages: base.messages },
    { stream: true },
    { max_tokens: 4096 },
    { tools: [...review.tools, ...prok.tools] },
    { thinking: disabled },
    { reasoning_effort: "none" },
  ])
    assert.throws(() => workload(p, 1, { ...review, ...delta }));
  const reply = encodeReply(go.model, inspectRequest("secretary", 1, body), {
    text: "ok",
  }).bytes.toString();
  assert(!reply.includes("reasoning_content"));
  parseResponse(reply, true, true);
  for (const v of [
    { completion_tokens_details: { reasoning_tokens: 1 } },
    { opencode: { tokens: { reasoning: 1 } } },
  ]) {
    const bad = encodeReply(go.model, inspectRequest("secretary", 1, body), {
      text: "ok",
      usage: v,
    }).bytes.toString();
    assert.throws(() => parseResponse(bad, true, true), /UNEXPECTED_REASONING/);
  }
  const r = encodeReply(go.model, inspectRequest("prokbot", 1, review), {
    text: "ok",
  }).bytes.toString();
  parseResponse(r, false, false);
  assert.throws(() => parseResponse(r, false, true), /UNEXPECTED_REASONING/);
});
test("real provider quota blocks do not become retryable rate limits or answer-text matches", () => {
  const error = JSON.stringify({ error: { code: "insufficient_quota" } });
  assert(quotaFailure(402, ""));
  assert(quotaFailure(429, error));
  assert(quotaFailure(200, "data: " + error + "\n\n"));
  assert(!quotaFailure(429, '{"error":{"code":"rate_limit"}}'));
  assert(
    !quotaFailure(
      200,
      '{"choices":[{"message":{"content":"error: insufficient quota"}}]}',
    ),
  );
});
test("H6 rejects a recovery claim missing its first frame, order, receipt or unique action", () => {
  type Verified = Parameters<typeof recoveredBlocks>[0];
  const make = (stages: string[]) =>
    ({
      frozen: { spec: spec("secretary") },
      refs: stages.map((name) => ({
        source: "secretary." + name,
        sequence: 9,
      })),
    }) as unknown as Verified;
  const stages = [
    "block",
    "block-frame",
    "native-first",
    "backoff",
    "native-result",
    "recovery",
  ];
  assert.deepEqual(recoveredBlocks(make([]), []), []);
  for (const names of [
    ["recovery"],
    ["recovery-failure"],
    stages.slice(0, -1),
    [...stages, ...stages],
  ])
    assert.throws(
      () => recoveredBlocks(make(names), []),
      /FORMAL_RECOVERY_ORPHAN/,
    );
  assert.throws(
    () => recoveredBlocks(make(stages.reverse()), []),
    /FORMAL_RECOVERY_ORDER/,
  );
});
