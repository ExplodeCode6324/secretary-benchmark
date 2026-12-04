import { parseProkV5Json, type ProkV5Call } from "./prok-v5-turns.ts";

const linked = /(?:[a-z][a-z0-9+.-]*:\/\/|\b(?:mailto|file|data|javascript|https?):[^\s]|(?:^|[\s(])(?:www\.|\/\/)[^\s/]|!?\[[^\]\n]*\]\s*(?:\(|\[)|^\s*\[[^\]\n]+\]:\s*\S|<\s*(?:a|img|audio|video|iframe|source|object|embed|svg)\b)/im;

/** The original v5 plain-text delivery restriction, shared without adding a type. */
export function prokDeliveryText(value: unknown): value is string {
  return typeof value === "string" && !/[\uD800-\uDFFF]/u.test(value) && value.trim().length > 0 &&
    Buffer.byteLength(value) <= 16_384 && !/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(value) && !linked.test(value);
}

/** Pinned native Zod requires type before the handler and has no type default.
 * Unknown-key stripping and other schema errors are deliberately NOT inferred.
 * Caller must separately establish condition, allocated tool and event ownership. */
export function isProkMissingTypeCall(call: ProkV5Call): boolean {
  if (call.name !== "SendToUser") return false;
  const value = parseProkV5Json(call.argumentsJson, true);
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === 1 && Object.hasOwn(value, "content") && prokDeliveryText(value.content);
}

export const prokMissingTypeError = "Failed to send the message to the user: Invalid arguments:\ntype: Required";
const wrappedError = '<cursor_untrusted_data_1337 source="SendToUser">\n' + prokMissingTypeError +
  '\n</cursor_untrusted_data_1337>';

/** Compare the complete native rendering. A prefix or arbitrary tool error is insufficient. */
export function isProkMissingTypeResult(content: unknown): content is string {
  return content === wrappedError || content === wrappedError + "\n";
}
