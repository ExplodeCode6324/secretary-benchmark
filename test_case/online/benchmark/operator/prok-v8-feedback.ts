import { requireThat } from "../io.ts";
import { parseProkV5Json, type ProkV5Call } from "./prok-v5-turns.ts";
import { prokV7Condition, prokV8Condition } from "./prok-zero-reasoning.ts";
import { isProkMissingTypeCall, isProkMissingTypeResult } from "./prok-v7-feedback.ts";

export type ProkFeedbackMode = "none" | "v7" | "v8";
export type ProkFeedbackAdmission = "NATIVE_INVALID_SEND_MISSING_TYPE" |
  "NATIVE_INVALID_SEND_TEXT_CONTENT" | "NATIVE_INVALID_SEND_TEXT_URL" | "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT";

/** Compatibility is restricted to existing public API boundaries. */
export function normalizeProkFeedbackMode(mode: boolean | ProkFeedbackMode): ProkFeedbackMode {
  if (mode === false) return "none";
  if (mode === true) return "v7";
  requireThat(mode === "none" || mode === "v7" || mode === "v8", "PROKBOT_FEEDBACK_MODE_INVALID");
  return mode;
}
export function feedbackModeForCondition(condition: unknown): ProkFeedbackMode {
  if (condition === prokV7Condition) return "v7";
  if (condition === prokV8Condition) return "v8";
  return "none";
}

// Exact pinned native constants, reliable library a859b8720fe655cb7fa5b493b974a577b7ff248792f1dce20136a96895818062.
// Source constants span SHA256 a6d929374d2871990e686134aabffeecda91294492aa3834d1a6c7b379792b90;
// strip function b0b5f1eff6f5ffbbdb35be868ab754009273333e0d01652348015a7ea9f44a7e.
export const prokV8StripTokens: readonly string[] = Object.freeze([
  "<\uFF5Ctool\u2581calls\u2581begin\uFF5C>", "<\uFF5Ctool\u2581calls\u2581end\uFF5C>",
  "<\uFF5Ctool\u2581call\u2581begin\uFF5C>", "<\uFF5Ctool\u2581call\u2581end\uFF5C>",
  "<\uFF5Ctool\u2581outputs\u2581begin\uFF5C>", "<\uFF5Ctool\u2581outputs\u2581end\uFF5C>",
  "<\uFF5Ctool\u2581output\u2581begin\uFF5C>", "<\uFF5Ctool\u2581output\u2581end\uFF5C>", "<\uFF5Ctool\u2581sep\uFF5C>",
  "<|redacted_tool_calls_begin|>", "<|redacted_tool_calls_end|>",
  "<|redacted_tool_call_begin|>", "<|redacted_tool_call_end|>",
  "<|redacted_tool_outputs_begin|>", "<|redacted_tool_outputs_end|>",
  "<|redacted_tool_output_begin|>", "<|redacted_tool_output_end|>", "<|redacted_tool_sep|>",
]);

/** On production-decoded, ordered-concatenated argumentsJson, NOT SSE envelope bytes.
 * Inactive stripping is identity; active stripping only deletes these literals.
 * Any deletion reduces length, so absence is equivalent to invariance in BOTH branches. */
export function prokV8ArgumentsInvariant(argumentsJson: string): boolean {
  return !prokV8StripTokens.some(token => argumentsJson.includes(token));
}
function boundedText(value: unknown): value is string {
  return typeof value === "string" && Buffer.byteLength(value) <= 16_384 &&
    !/[\uD800-\uDFFF]/u.test(value) && !/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(value);
}
export function classifyProkFeedback(call: ProkV5Call, mode: ProkFeedbackMode): ProkFeedbackAdmission | undefined {
  requireThat(mode === "none" || mode === "v7" || mode === "v8", "PROKBOT_FEEDBACK_MODE_INVALID");
  if (mode === "none") return;
  if (isProkMissingTypeCall(call)) return "NATIVE_INVALID_SEND_MISSING_TYPE";
  if (mode === "v7" || call.name !== "SendToUser" || !prokV8ArgumentsInvariant(call.argumentsJson)) return;
  const value = parseProkV5Json(call.argumentsJson, true);
  if (value === null || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, "type") || value.type !== "text" ||
      Object.keys(value).some(key => !["type", "content", "url"].includes(key)) ||
      (Object.hasOwn(value, "content") && !boundedText(value.content)) ||
      (Object.hasOwn(value, "url") && !boundedText(value.url))) return;
  const content = !Object.hasOwn(value, "content") || value.content.trim() === "";
  const url = Object.hasOwn(value, "url") && value.url.trim() !== "";
  if (url && content) return "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT";
  if (url) return "NATIVE_INVALID_SEND_TEXT_URL";
  if (content) return "NATIVE_INVALID_SEND_TEXT_CONTENT";
}
const prefix = "Failed to send the message to the user: Invalid arguments:\n";
const contentIssue = "content: content is required when type is text";
const urlIssue = "url: url is only valid with type:attachment and cannot ride a type:text message — it would be silently dropped. Nothing was sent. Re-send as separate SendToUser calls, one per type: this field on its own properly-typed message (type:attachment), and any text as its own type:text message.";
export const prokV8TextErrors = Object.freeze({
  NATIVE_INVALID_SEND_TEXT_CONTENT: prefix + contentIssue,
  NATIVE_INVALID_SEND_TEXT_URL: prefix + urlIssue,
  NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT: prefix + urlIssue + "\n" + contentIssue,
});
export function isProkFeedbackResult(call: ProkV5Call, content: unknown, mode: ProkFeedbackMode): boolean {
  const admission = classifyProkFeedback(call, mode);
  if (!admission) return false;
  if (admission === "NATIVE_INVALID_SEND_MISSING_TYPE") return isProkMissingTypeResult(content);
  const expected = '<cursor_untrusted_data_1337 source="SendToUser">\n' + prokV8TextErrors[admission] + '\n</cursor_untrusted_data_1337>';
  return content === expected || content === expected + "\n";
}
