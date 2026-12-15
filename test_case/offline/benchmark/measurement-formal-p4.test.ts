import { secretaryRoot } from "../../online/benchmark/measurement/v3/source.ts";
import { recoveredBlocks } from "../../online/benchmark/measurement/formal/host/recovery.ts";
import {
  parseConfig,
  profile,
  compileInputs,
} from "../../online/benchmark/measurement/v3/runner.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sha } from "../../online/benchmark/io.ts";
import {
  pairProfile,
  workPolicy,
  opportunityPolicy,
  pairPolicy,
  windowVersion,
  approvalPolicy,
} from "../../online/benchmark/measurement/v3/pair.ts";
import { validateProfile } from "../../online/benchmark/measurement/v3/config.ts";
import {
  inspectRequest,
  encodeReply,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import {
  go,
  formalDigest,
  assertFormalSpec,
  type FormalSpec,
} from "../../online/benchmark/measurement/formal/contract.ts";
import {
  parseResponse,
  workload,
} from "../../online/benchmark/measurement/formal/wire.ts";
import { quotaFailure } from "../../online/benchmark/measurement/formal/transport.ts";
import {
  windowSchedule,
  disabledJudge,
  windowWorkloadV3,
  windowWorkloadV4,
} from "../../online/benchmark/measurement/formal/schedule/index.ts";
import { validate } from "../../online/benchmark/measurement/formal/host/store.ts";
import {
  resident,
  candidateOrder,
} from "../../online/benchmark/measurement/formal/host/sizing.ts";
import {
  core,
  selected,
  capacities,
  candidates,
  checkSelection,
} from "../../online/benchmark/measurement/formal/host/core.ts";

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
function frozenW(window: number, marker = false) {
  return windowSchedule({
    ...config,
    batch: "synthetic",
    purpose: "window",
    route: { kind: "go" },
    idleMs: 120000,
    backoffMs: 1000,
    conditions: {
      ...(marker ? { windowPolicy: selected.windowPolicy } : {}),
      source: h,
      tooling: h,
      judge: disabledJudge,
      evidence: h,
      policy: h,
      arms: {
        secretary: { ...common, profile: pairProfile("secretary", window) },
        prokbot: {
          ...common,
          profile: pairProfile("prokbot", window, "native-budget-v1"),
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
}
const schedule = frozenW(128000);
const spec = (arm: "secretary" | "prokbot") =>
  structuredClone(schedule.select("synthetic.window.W-" + arm).spec);
test("P4 binds W4 and two twelve-source opportunities, keeps exact W3 action sequence and checks the same selection in S", () => {
  const prior = windowWorkloadV3(config),
    now = windowWorkloadV4(config);
  assert.deepEqual(now.steps, prior.steps);
  assert.notEqual(now.sha256, prior.sha256);
  assert.deepEqual(
    now.cuts.map((c) => c.sources.length),
    [12, 12],
  );
  assert.equal(schedule.manifest.approvalPolicy, approvalPolicy);
  const w = frozenW(selected.window, true);
  assert.equal(w.materials, schedule.materials);
  const p = w.select("synthetic.window.W-prokbot").spec;
  const receipt = {
    version: pairPolicy,
    purpose: "W",
    track: "private",
    run: "synthetic",
    core,
    benchmark: "e".repeat(40),
    configuration: selected.configuration,
    window: selected.window,
    windowPolicy: selected.windowPolicy,
    variant: "native-budget-v1",
    servedVersion: "UNKNOWN",
    materials: w.materials,
    opportunities: formalDigest(p.plan.opportunities),
    decision: h,
    evidence: { secretary: sha("S"), prokbot: sha("P") },
    excluded: [
      { window: selected.window, reason: "FORMAL_CAP_UNKNOWN", evidence: h },
    ],
    coreCapacity: { label: selected.label, closed: selected.closed },
    workload: windowVersion,
    workPolicy,
    opportunityPolicy,
    deadline: timing.deadline,
    identity: h,
    candidates,
    expansion: null,
  };
  assert.equal(checkSelection(receipt), sha(JSON.stringify(receipt)));
  const stock = { ...receipt, variant: "original", excluded: [] };
  assert.equal(checkSelection(stock), sha(JSON.stringify(stock)));
  for (const delta of [
    { core: "665f8d355b039b28d64da56e4b352468c9f7fdc2" },
    { coreCapacity: { ...receipt.coreCapacity, label: "s125-p4-cold" } },
    {
      coreCapacity: {
        ...receipt.coreCapacity,
        closed:
          "656a9be89a6e67ec2d9a560462dc4317f753287e1465cc74bc7702cf6e6e373c",
      },
    },
    { workPolicy: "low" },
    { windowPolicy: undefined },
    { windowPolicy: "issue8-fixed-200000-v1" },
    { window: 128000, candidates: [128000] },
    {
      expansion: {
        arm: "prokbot",
        reason: "HEALTHY_CAPACITY_OVERFLOW",
        x: 200000,
        evidence: h,
        limit: 1000000,
      },
    },
    {
      excluded: [{ window: 128000, reason: "FORMAL_CAP_UNKNOWN", evidence: h }],
    },
    { excluded: [...receipt.excluded, ...receipt.excluded] },
    { variant: "original" },
    { core: "0cf1b6f703485298998689cb74fd36e6f7c4058a" },
    { deadline: "2098-01-01T00:00:00.000Z" },
    { identity: null },
    { excluded: [] },
    { candidates: [128000, 128001] },
  ]) {
    assert.throws(() => checkSelection({ ...receipt, ...delta }));
  }
});
test("D9 requires the sealed branch even at the pinned S commit", () => {
  assert.equal(core, "2c2cd4426512918b0ab364f63b34e61cc62a61a5");
  assert.equal(selected.label, "s125-p9-exit-r2-cold");
  assert.equal(
    selected.closed,
    "cffc120bae35d47d0ae5a289ae4f6200615a3c18fd96573333cc8a44a3790120",
  );
  assert.equal(
    selected.configuration,
    "052827124c6b1f40edf58e7cad803be4606f22b34d6b47c9700120ec04c88721",
  );
  assert.equal(
    selected.report,
    "03ac1e4b080fec53fcb0494118e035ac34269a12845a5d34c7a81ef7e98346f3",
  );
  // The recursive SUT is a detached reader, not the branch holding the seal.
  assert.throws(() => capacities(secretaryRoot), /FORMAL_CORE_CHECKOUT/);
});
test("P4 rejects unpinned windows, old dispatch, wrong cap, policy or deadline drift before dispatch", () => {
  const c = JSON.parse(readFileSync("examples/formal/window.json", "utf8"));
  validate(c);
  for (const change of [
    { window: 128001 },
    { window: 128000, candidates: [128000] },
    { window: 500000, candidates: [500000] },
    { windowPolicy: undefined },
    { windowPolicy: "issue8-fixed-200000-v1" },
    {
      expansion: {
        arm: "prokbot",
        reason: "HEALTHY_CAPACITY_OVERFLOW",
        x: 200000,
        evidence: h,
        limit: 1000000,
      },
    },
    { window: 100000 },
    { approvalPolicy: "low" },
    { candidates: [128000, 128001] },
    { workPolicy: null },
    { opportunityPolicy: "old" },
    { version: "issue8-private-pair-v1" },
    { workload: "issue8-private-window-v3" },
  ])
    assert.throws(() => validate({ ...c, ...change }));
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
  assert.equal(spec("prokbot").plan.profile.summaryThreshold, 87040);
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
    window: 128000,
  });
  assert.deepEqual(
    [estimate.x, estimate.lowerBound, estimate.headroom],
    [116925, 123079, 4675],
  );
  const rows = [79698, 70277].map((serialized) =>
    resident({
      arm: "prokbot",
      window: 128000,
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
  assert.equal(resident({ ...estimate, prompt: 109312 }).headroom, 0);
  assert.throws(() =>
    resident({ ...estimate, native: null, assembly: null, serialized: null }),
  );
  const expansion = {
    reason: "HEALTHY_CAPACITY_OVERFLOW" as const,
    arm: "secretary" as const,
    x: 121601,
    limit: 1000000,
    evidence: h,
  };
  assert.deepEqual(candidateOrder(expansion), [128000, 128002]);
  for (const delta of [
    { reason: "maintenance_stalled" },
    { x: estimate.x },
    { limit: 128001 },
    { evidence: "unknown" },
  ])
    assert.throws(() =>
      candidateOrder({ ...expansion, ...delta } as typeof expansion),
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
test("New ProkBot tests start at stock 128000/87040 and preserve alternate explicit profiles", () => {
  const path = "examples/measurement-v3/prokbot-default.json";
  const example = JSON.parse(readFileSync(path, "utf8"));
  assert.throws(() => parseConfig(example));
  const input = { ...example, pairSeed: h };
  const [sample] = parseConfig(input).samples;
  assert.equal(sample.window, 128000);
  assert(!Object.hasOwn(input.samples[0], "window"));
  const stock = profile(sample);
  assert.deepEqual(stock, pairProfile("prokbot"));
  assert.equal(stock.prokbotVariant, undefined);
  assert.equal(stock.workPolicy, "off-v1");
  assert.equal(stock.summaryThreshold, 87040);
  assert.deepEqual(
    stock.roles.map((r) => r.outputTokens),
    [4096, 4096, 4096, 16000],
  );
  const revised = { ...sample, prokbotVariant: "native-budget-v1" as const };
  assert.equal(profile(revised).prokbotVariant, revised.prokbotVariant);
  assert.throws(() => parseConfig({ ...input, samples: [sample, revised] }));
  assert.throws(() =>
    parseConfig({ ...input, windowVersion: "issue8-private-window-v3" }),
  );
  const single = (window: number) =>
    parseConfig({ ...input, samples: [{ ...sample, window }] });
  const explicit = single(150000);
  assert.equal(profile(explicit.samples[0]).summaryThreshold, 102000);
  assert.throws(
    () => compileInputs(explicit, "not-frozen"),
    /RB_FROZEN_WINDOW/,
  );
  assert.throws(() => single(100000));
  const prior = pairProfile("prokbot", 100000);
  assert.equal(prior.workPolicy, undefined);
  assert.equal(prior.summaryThreshold, 68000);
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
