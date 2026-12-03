import { requireThat } from "../io.ts";
import { bound } from "./files.ts";
import { prokGoMultitaskOffContract, prokGoSseContract, prokNativeContract } from "./prok-native-wire-pin.ts";
import { directModel, workLimits } from "./comparison.ts";

export const prokNativeCondition = "prokbot-native-wire-v1";
export const prokNativeOutputPolicy = Object.freeze({
  matchedReferenceTokens: workLimits.outputTokens,
  omittedCap: {
    model: directModel,
    thinking: "enabled",
    effort: "low",
    tokens: 65_536,
    source: "https://api-docs.deepseek.com/api/create-chat-completion",
    checkedDate: "2026-11-28",
  },
  comparableToMatchedOutputCap: false,
});

export function nativeProkOutputLimit(body: any, wireCap: number | null) {
  if (wireCap !== null) return { maxTokensOnWire: wireCap, effectiveTokens: wireCap, basis: "NATIVE_REQUEST" } as const;
  const defaults = prokNativeOutputPolicy.omittedCap;
  requireThat(body.model === defaults.model && body.thinking?.type === defaults.thinking && body.reasoning_effort === defaults.effort,
    "PROKBOT_OUTPUT_DEFAULT_NOT_DOCUMENTED_FOR_WIRE");
  return { maxTokensOnWire: null, effectiveTokens: defaults.tokens, basis: "DOCUMENTED_PROVIDER_DEFAULT" } as const;
}

export function nativeProkWire(role: string, body: any, go = false, multitaskOff = false) {
  const contract: typeof prokNativeContract = multitaskOff ? prokGoMultitaskOffContract : go ? prokGoSseContract : prokNativeContract;
  const pin = Object.hasOwn(contract, role) ? contract[role] : undefined;
  requireThat(pin, `PROKBOT_NATIVE_WIRE_ROLE_NOT_ADMITTED: ${role}`);
  requireThat(body && body.stream === true && bound(Object.keys(body).sort()) === bound(pin.fields) &&
    (Object.hasOwn(body, "tools") ? bound(body.tools) : null) === pin.declarationSha256 &&
    (Object.hasOwn(body, "max_tokens") ? body.max_tokens : null) === pin.maxTokens &&
    !Object.hasOwn(body, "max_completion_tokens"), `PROKBOT_NATIVE_WIRE_SHAPE_DRIFT: ${role}`);
  return pin;
}

export function scopedNativeProkTool(tool: string, raw: string, phase: string, sequence: number, agent: string | undefined) {
  const args = JSON.parse(raw);
  requireThat(args && typeof args === "object" && !Array.isArray(args), "Invalid ProkBot tool arguments");
  const keys = Object.keys(args).sort();
  if (tool === "SendToUser") {
    requireThat(keys.join() === "content,type" && args.type === "text" && typeof args.content === "string" &&
      args.content.trim().length > 0 && Buffer.byteLength(args.content) <= 16_384 &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(args.content) &&
      !/(?:[a-z][a-z0-9+.-]*:\/\/|\b(?:https?|mailto|file|data|javascript):|!?\[[^\]\n]*\]\s*\(|<\s*(?:img|a)\b)/i.test(args.content),
      "ProkBot delivery is not a plain in-app paired-user message");
    return;
  }
  if (tool === "Shell") {
    requireThat(phase === "smoke" && sequence === 1 && keys.join() === "command,description" &&
      args.command === "uname -m" && typeof args.description === "string" && args.description.length <= 160,
      "Unapproved ProkBot scoped executor operation");
    return;
  }
  if (tool === "Read") {
    requireThat(phase === "smoke" && sequence === 2 && agent && /^[a-f0-9-]{36}$/.test(agent) &&
      keys.every((k) => ["path", "offset", "limit"].includes(k)) &&
      args.path === `/data/runtime/host-data/agents/${agent}/memory/profile.md` &&
      (!Object.hasOwn(args, "offset") || args.offset === 1) &&
      Number.isSafeInteger(args.limit) && args.limit >= 1 && args.limit <= 40,
      "Unapproved ProkBot scoped memory read");
    return;
  }
  throw Error("Unapproved ProkBot executable tool: " + tool);
}
