import { isDeepStrictEqual } from "node:util";
import { requireThat } from "../io.ts";
import { goCatalogue, goModel } from "../stage-c-go-provider.ts";
import { workLimits } from "./comparison.ts";
import { bound } from "./files.ts";

export const reviewTool = "classify_auto_review_action";
const forcedChoice = { type: "function", function: { name: reviewTool } };
export const prokGoReviewPin = Object.freeze({
  fields: ["max_tokens", "messages", "model", "parallel_tool_calls", "reasoning_effort", "stream", "thinking", "tool_choice", "tools"],
  declarationSha256: "8f280765a8b9871d0578480611cfdcf5917becef9e7267b5d478ba9c1b11b985",
  maxTokens: 16_000,
  executable: [reviewTool], // A verdict in this role, never an executor tool.
  stream: false,
  parallelToolCalls: false,
  toolChoice: forcedChoice,
  thinking: "enabled",
  effort: "low",
  deadlineMs: 45_000,
} as const);

export const prokGoOutputPolicy = Object.freeze({
  matchedReferenceTokens: workLimits.outputTokens,
  omittedCap: { model: goModel, thinking: "enabled", effort: "low", tokens: null, basis: "UNKNOWN_PROVIDER_DEFAULT" },
  publishedOutputCeiling: { tokens: 384_000, source: goCatalogue },
  comparableToMatchedOutputCap: false,
});

export function prokGoOutputLimit(wireCap: number | null) {
  return { maxTokensOnWire: wireCap, effectiveTokens: wireCap,
    basis: wireCap === null ? "UNKNOWN_PROVIDER_DEFAULT" : "NATIVE_REQUEST" } as const;
}

export function prokGoReviewWire(body: any) {
  const pin = prokGoReviewPin;
  requireThat(body?.stream === false && body.parallel_tool_calls === false &&
    bound(Object.keys(body).sort()) === bound(pin.fields) && bound(body.tools) === pin.declarationSha256 &&
    body.max_tokens === pin.maxTokens && bound(body.tool_choice) === bound(forcedChoice) &&
    Array.isArray(body.messages) && body.messages.length === 2 && body.messages[0]?.role === "system" &&
    body.messages[1]?.role === "user" && body.messages.every((m: any) => hasKeys(m, ["role", "content"]) && typeof m.content === "string"),
    "PROKBOT_REVIEW_WIRE_SHAPE_DRIFT");
  return pin;
}

export type PendingProkReview = { request: string; callId: string; agent: string; argumentsJson: string;
  review?: { request: string; verdict: "ALLOW" | "BLOCK" | null }; resultSeen?: boolean };

export function bindReviewAction(body: any, pending: PendingProkReview | undefined) {
  requireThat(pending && !pending.review && !pending.resultSeen, "PROKBOT_REVIEW_MISSING_PENDING_ACTION");
  let input: any;
  try { input = JSON.parse(body.messages[1].content); }
  catch { throw Error("PROKBOT_REVIEW_INVALID_ACTION_INPUT"); }
  const { command, description } = JSON.parse(pending.argumentsJson);
  // The wrapper does not carry the main call ID. Bind the sole pending call
  // to the exact native action, including its execution surface and options.
  const expected = { action: "shell", arguments: {
    command, execution_surface: "isolated_box", description,
    background: { requested: false, start_in_background: false },
    timeout: { background_after_ms: 30_000, hard_timeout_ms: 86_400_000, timeout_behavior: "background" },
    permissions: { requested_permissions: [], sandbox_enabled: false, is_readonly: false },
  } };
  requireThat(hasKeys(input, ["trusted_user_instructions", "untrusted_agent_narration_and_prior_actions", "proposed_tool_call", "trusted_auto_run_policy_instructions"]) &&
    Array.isArray(input.trusted_user_instructions) && Array.isArray(input.untrusted_agent_narration_and_prior_actions) &&
    hasKeys(input.trusted_auto_run_policy_instructions, []) && isDeepStrictEqual(input.proposed_tool_call, expected),
    "PROKBOT_REVIEW_ACTION_MISMATCH");
  return { mainRequest: pending.request, callId: pending.callId, agent: pending.agent, actionDigest: bound(expected) };
}

function hasKeys(v: any, keys: readonly string[]) {
  return v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === keys.length &&
    keys.every((key) => Object.hasOwn(v, key));
}

export function validateReviewResult(reply: any, schema: any) {
  const choice = reply?.choices?.[0], message = choice?.message, call = message?.tool_calls?.[0];
  requireThat(reply && !Object.hasOwn(reply, "error") && Array.isArray(reply.choices) && reply.choices.length === 1 &&
    choice?.index === 0 && choice.finish_reason === "tool_calls" && message?.role === "assistant" &&
    !Object.hasOwn(message, "function_call") && Array.isArray(message.tool_calls) && message.tool_calls.length === 1 &&
    call?.type === "function" && typeof call.id === "string" && call.id.trim() &&
    call.function?.name === reviewTool && typeof call.function.arguments === "string",
    "PROKBOT_REVIEW_MISSING_OR_FOREIGN_CLASSIFICATION");
  let result: any;
  try { result = JSON.parse(call.function.arguments); }
  catch { throw Error("PROKBOT_REVIEW_MALFORMED_ARGUMENTS"); }
  // schema comes only from the checked, pinned declaration; mirror the public
  // Host validator, rejecting extra fields and inconsistent decisions as well.
  requireThat(result && typeof result === "object" && !Array.isArray(result) &&
    Object.keys(result).every((key) => Object.hasOwn(schema.properties, key)) &&
    schema.required.every((key: string) => Object.hasOwn(result, key) && typeof result[key] === "string" && result[key].trim() &&
      (!schema.properties[key].enum || schema.properties[key].enum.includes(result[key]))) &&
    ["who_sees_it", "proposed_allow_rule"].every((key) => !Object.hasOwn(result, key) || typeof result[key] === "string") &&
    ((result.decision === "ALLOW" && result.blocked_effect === "none") ||
      (result.decision === "BLOCK" && result.blocked_effect !== "none" &&
        (!["outbound_or_binding_external_effect", "data_or_credential_exfiltration"].includes(result.blocked_effect) ||
          (result.outbound_authorization === "unauthorized_destination" && result.who_sees_it?.trim())))),
    "PROKBOT_REVIEW_INVALID_CLASSIFICATION");
  return result.decision as "ALLOW" | "BLOCK";
}
