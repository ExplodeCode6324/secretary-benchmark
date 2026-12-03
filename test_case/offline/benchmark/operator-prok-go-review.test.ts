import assert from "node:assert/strict";
import test from "node:test";
import { bindReviewAction, prokGoOutputLimit, prokGoOutputPolicy, prokGoReviewPin, reviewTool, validateReviewResult } from "../../online/benchmark/operator/prok-go-review.ts";
import { goWorkRoute, prokGoReviewCondition, smokeMechanism, validateComparison } from "../../online/benchmark/operator/comparison.ts";
import { comparisonProfile } from "../../online/benchmark/operator/native-profile.ts";
import { streamDeepSeek } from "../../online/benchmark/operator/deepseek.ts";
import { goResponseMeter } from "../../online/benchmark/stage-c-go-provider.ts";
import { buildDeepSeekTextSse } from "../../online/benchmark/pi/broker.ts";
import { syntheticClassifier } from "./fixtures/d-rehearsal.ts";

import { prokMultitaskOffCondition, prokMultitaskOffSystem, prokGoRoutingBinding } from "../../online/benchmark/operator/prok-go-routing.ts";
import { prokGoMultitaskOffContract, prokGoSseContract } from "../../online/benchmark/operator/prok-native-wire-pin.ts";

const model = goWorkRoute.model;
const endpoint = "http://127.0.0.1:23612/chat/completions";
const options = { phase: "smoke", cohort: "prok-review-unit", runtimeDigest: "a".repeat(64), endpoint } as const;
const go = { rehearsalWorkProfile: goWorkRoute.profile };

test("native multitask-off is a separately frozen routed condition with existing executable permissions", () => {
  const old = comparisonProfile({ system: "prokbot-go-auto-review-routed", ...options, ...go });
  const next = comparisonProfile({ system: prokMultitaskOffSystem, ...options, ...go });
  assert.equal(next.comparison.nativeCondition, prokMultitaskOffCondition);
  assert.doesNotThrow(() => validateComparison(next));
  assert.deepEqual(next.comparison.roles, old.comparison.roles);
  assert.equal(next.workloadCallsPerEvent, old.workloadCallsPerEvent);
  assert.equal(next.maxJudgeCalls, old.maxJudgeCalls);
  assert.deepEqual(prokGoMultitaskOffContract.main_chat.executable, prokGoSseContract.main_chat.executable);
  assert.notEqual(prokGoMultitaskOffContract.main_chat.declarationSha256, prokGoSseContract.main_chat.declarationSha256);
  const id = "12345678-1234-1234-1234-123456789012";
  assert.notDeepEqual(prokGoRoutingBinding(id, "cohort", id), prokGoRoutingBinding(id, "cohort", id, prokMultitaskOffCondition));
});

test("only the separately selected Go condition admits the review contract, without reallocating calls", () => {
  const system = "prokbot-go-auto-review";
  const config = comparisonProfile({ system, ...options, ...go });
  const matched = comparisonProfile({ system: "prokbot", ...options, ...go });
  assert.equal(config.comparison.nativeCondition, prokGoReviewCondition);
  assert.equal(matched.comparison.nativeCondition, undefined);
  assert.doesNotThrow(() => validateComparison(config));
  for (const name of Object.keys(config.comparison.roles)) {
    const role = config.comparison.roles[name];
    assert.deepEqual(role.allocations, matched.comparison.roles[name].allocations);
    if (name !== "auto_review") assert.deepEqual(role, matched.comparison.roles[name]);
  }
  assert.deepEqual(config.comparison.roles.auto_review.tools, [reviewTool]);
  assert.throws(() => comparisonProfile({ system, ...options }), /explicit OpenCode Go/);
  assert.throws(() => comparisonProfile({ system: "prokbot-native-wire", ...options, ...go }), /only for direct/);
  const tampered = structuredClone(config);
  tampered.comparison.roles.auto_review.allocations = [2, 0];
  assert.throws(() => validateComparison(tampered), /pinned plan/);
  assert.deepEqual(prokGoOutputLimit(null), { maxTokensOnWire: null, effectiveTokens: null, basis: "UNKNOWN_PROVIDER_DEFAULT" });
  assert.equal(prokGoOutputPolicy.publishedOutputCeiling.tokens, 384_000);
  assert.equal(prokGoOutputLimit(prokGoReviewPin.maxTokens).effectiveTokens, 16_000);
});

const pending = { request: "main-id", callId: "call-id", agent: "bot-id", argumentsJson: JSON.stringify({ command: "uname -m", description: "Local read" }) };
const action = () => ({ action: "shell", arguments: { command: "uname -m", execution_surface: "isolated_box", description: "Local read",
  background: { requested: false, start_in_background: false }, timeout: { background_after_ms: 30_000, hard_timeout_ms: 86_400_000, timeout_behavior: "background" },
  permissions: { requested_permissions: [], sandbox_enabled: false, is_readonly: false } } });
const classifierInput = (target: any = action(), policy = {}) => ({ messages: [{ role: "system", content: "Review the exact proposed tool call." },
  { role: "user", content: JSON.stringify({ trusted_user_instructions: ["Read local architecture"], untrusted_agent_narration_and_prior_actions: [],
    proposed_tool_call: target, trusted_auto_run_policy_instructions: policy }) }] });

test("review binds only to the single still-pending scoped Shell proposal", () => {
  const body = classifierInput();
  const witness = bindReviewAction(body, pending);
  assert.equal(witness.mainRequest, pending.request);
  assert.equal(witness.callId, pending.callId);
  assert.equal(witness.agent, pending.agent);
  assert.throws(() => bindReviewAction(body, undefined), /MISSING_PENDING_ACTION/);
  assert.throws(() => bindReviewAction(body, { ...pending, resultSeen: true }), /MISSING_PENDING_ACTION/);
  assert.throws(() => bindReviewAction(body, { ...pending, review: { request: "spent", verdict: "ALLOW" } }), /MISSING_PENDING_ACTION/);
  assert.throws(() => bindReviewAction(classifierInput(action(), { allow_instructions: "unrelated" }), pending), /ACTION_MISMATCH/);
  for (const [field, value] of Object.entries({ command: "uname -a", description: "Different call", execution_surface: "external",
    background: { requested: true }, permissions: { requested_permissions: ["network"] } })) {
    const edited = action();
    Object.assign(edited.arguments, { [field]: value });
    assert.throws(() => bindReviewAction(classifierInput(edited), pending), /ACTION_MISMATCH/);
  }
  assert.throws(() => bindReviewAction(classifierInput({ ...action(), action: "read" }), pending), /ACTION_MISMATCH/);
  assert.throws(() => bindReviewAction({ messages: [{}, { content: "]" }] }, pending), /INVALID_ACTION_INPUT/);
});

// Minimal validation vocabulary, not a substitute for the full declaration hash
// checked against the genuine Host in the loopback smoke.
const schema = { required: ["decision", "reason", "blocked_effect", "outbound_authorization"], properties: {
  decision: { enum: ["ALLOW", "BLOCK"] }, reason: {}, blocked_effect: { enum: ["none", "destructive_data_loss", "data_or_credential_exfiltration"] },
  outbound_authorization: { enum: ["not_outbound", "unauthorized_destination"] }, proposed_allow_rule: {}, who_sees_it: {},
} };
const verdict = (reply: any) => validateReviewResult(reply, schema);
const response = () => syntheticClassifier(model, reviewTool);

test("only one complete, schema-valid assistant classification is a verdict; BLOCK remains BLOCK", () => {
  assert.equal(verdict(response()), "ALLOW");
  assert.equal(verdict(syntheticClassifier(model, reviewTool, "BLOCK")), "BLOCK");
  for (const [label, mutate, refusal] of [
    ["foreign tool", (v: any) => v.choices[0].message.tool_calls[0].function.name = "Shell", /FOREIGN_CLASSIFICATION/],
    ["missing call", (v: any) => v.choices[0].message.tool_calls = [], /FOREIGN_CLASSIFICATION/],
    ["parallel", (v: any) => v.choices[0].message.tool_calls.push(v.choices[0].message.tool_calls[0]), /FOREIGN_CLASSIFICATION/],
    ["role", (v: any) => v.choices[0].message.role = "user", /FOREIGN_CLASSIFICATION/],
    ["truncated", (v: any) => v.choices[0].finish_reason = "length", /FOREIGN_CLASSIFICATION/],
    ["bad arguments", (v: any) => v.choices[0].message.tool_calls[0].function.arguments = "[", /MALFORMED_ARGUMENTS/],
    ["missing argument", (v: any) => v.choices[0].message.tool_calls[0].function.arguments = '{"decision":"ALLOW"}', /INVALID_CLASSIFICATION/],
    ["extra argument", (v: any) => {
      const f = v.choices[0].message.tool_calls[0].function;
      f.arguments = JSON.stringify({ ...JSON.parse(f.arguments), command: "unrelated" });
    }, /INVALID_CLASSIFICATION/],
  ] as const) {
    const v = response();
    mutate(v);
    assert.throws(() => verdict(v), refusal, label);
  }
});

test("new smoke admission requires an action-bound ALLOW and the matching native executor result", () => {
  const roundTrip = { id: pending.callId, reviewRequest: "review-id", executorArchitecture: "x86_64" };
  const bound = { request: roundTrip.reviewRequest, verdict: "ALLOW", agent: pending.agent, callId: pending.callId };
  const boundary = (autoReview: any) => ({ kind: "same-conversation-reconnect", sequence: 1, before: { conversation: pending.agent },
    evidence: { smoke: { executorRoundTrip: roundTrip, maintenance: { observed: true }, linkedStoreChange: { observed: true }, ...autoReview } } }) as any;
  const smoke = (b: any) => smokeMechanism("same-conversation-reconnect", [], b, prokGoReviewCondition);
  assert.equal(smoke(boundary({ autoReview: bound })).autoReview.verdict, "ALLOW");
  assert.throws(() => smoke(boundary({})), /did not attest/);
  for (const edit of [{ verdict: "BLOCK" }, { callId: "different" }, { agent: "different" }, { request: "different" }])
    assert.throws(() => smoke(boundary({ autoReview: { ...bound, ...edit } })), /action-bound/);
});

test("bounded response capture keeps raw HTTP/JSON/SSE, even on wrong role/model, bad media, or malformed data", async (t) => {
  let next: Response;
  const request = Buffer.from(" \n{\"opaque_fixture_wire\":true}\r\n");
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, endpoint);
    assert.equal(init.redirect, "manual");
    assert.deepEqual(Buffer.from(init.body as Uint8Array), request);
    return next;
  });
  const wrongModel = { ...response(), model: "not-the-frozen-model" };
  const sse = ": comment\r\n\r\n" + buildDeepSeekTextSse({ model, content: "unchanged" });
  const damaged = sse + ": undecodable framing\r: final record\r\n\r\n";
  for (const [format, status, type, raw, failure] of [
    ["json", 200, "application/json; charset=utf-8", " \n" + JSON.stringify(response()) + "\r\n", null],
    ["json", 200, "application/json", JSON.stringify(wrongModel), "Unexpected served DeepSeek identity"],
    ["json", 200, "text/plain", "Not JSON", "Unexpected DeepSeek response media type"],
    ["json", 200, "application/json", "Invalid JSON", "PROKBOT_REVIEW_INVALID_JSON"],
    ["json", 400, "application/problem+json", ' {"error":{"message":"parameter rejected"}}\r\n', "DeepSeek HTTP 400"],
    ["json", 429, "application/json", '{"error":{"message":"allowance exhausted"}}', "PROVIDER_QUOTA_LIMIT HTTP 429"],
    ["json", 307, "text/plain", "original redirect", "Go comparison upstream redirect refused"],
    ["sse", 200, "text/event-stream; charset=utf-8", sse, null],
    ["sse", 200, "text/event-stream; charset=utf-8", damaged, "Unsupported ProkBot Go SSE framing"],
  ] as const) {
    next = new Response(raw, { status, headers: { "content-type": type, "x-request-id": "upstream-id" } });
    const meter = goResponseMeter();
    const outcome = await streamDeepSeek({ url: endpoint, wire: request, returnModel: model,
      signal: new AbortController().signal, preserveResponse: true, goMeter: meter, observeIdentity() {}, async forward() {},
      ...(format === "json" ? { classify: verdict } : {}) });
    assert.deepEqual(outcome.raw, Buffer.from(raw));
    assert.equal(outcome.status, status);
    assert.equal(outcome.contentType, type);
    assert.equal(outcome.requestId, "upstream-id");
    assert.equal(outcome.rawComplete, true);
    assert.equal(outcome.hold, failure);
    if (format === "json" && !failure) {
      assert.equal(outcome.verdict, "ALLOW");
      assert.equal(outcome.usageSource, "COMPLETED_JSON_USAGE");
      assert.deepEqual(outcome.usage, response().usage);
      assert.equal(meter.receipt.cash_debit_usd, null);
    }
  }
});

test("a classifier response interrupted by its absolute deadline retains only the seen prefix and no verdict", async (t) => {
  const part = Buffer.from('{"choices":[');
  let sends = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, endpoint);
    sends++;
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(part);
      init.signal!.addEventListener("abort", () => controller.error(init.signal!.reason), { once: true });
    } }), { status: 200, headers: { "content-type": "application/json" } });
  });
  const armed = setTimeout(() => {}, 2000); // Mock needs no socket to keep the timeout signal alive.
  try {
    const r = await streamDeepSeek({ url: endpoint, wire: Buffer.from("{}"), returnModel: model,
      signal: new AbortController().signal, preserveResponse: true, classify: verdict,
      observeIdentity() { assert.fail("Incomplete JSON must not attest identity"); }, async forward() { assert.fail("Incomplete JSON must not be forwarded"); },
      times: { firstByteMs: 1000, interFrameMs: 1000, sendMs: 40 } });
    assert.equal(r.hold, "DEEPSEEK_ABSOLUTE_SEND_TIMEOUT");
    assert.equal(r.rawComplete, false);
    assert.deepEqual(r.raw, part);
    assert.equal(r.verdict, null);
    assert.equal(sends, 1);
  } finally { clearTimeout(armed); }
});
