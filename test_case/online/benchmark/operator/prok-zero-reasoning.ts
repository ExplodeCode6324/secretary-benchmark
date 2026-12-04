import { isDeepStrictEqual } from "node:util";
import { requireThat, sha } from "../io.ts";

import { prokV5Condition } from "./prok-v5-turns.ts";
export { archivedProkV5Turn, parseProkV5Json, ProkV5TurnLedger, prokV5Condition, prokV5System } from "./prok-v5-turns.ts";

export const prokV6System = "prokbot-go-native-batch-56000-receipt";
export const prokV6Condition = "prokbot-go-native-batch-56000-receipt-v6";
export const prokV7System = "prokbot-go-native-batch-56000-feedback";
export const prokV7Condition = "prokbot-go-native-batch-56000-feedback-v7";
export const prokV8System = "prokbot-go-native-batch-56000-text-feedback";
export const prokV8Condition = "prokbot-go-native-batch-56000-text-feedback-v8";
export const prokV9System = "prokbot-go-native-batch-56000-memory-shell";
export const prokV9Condition = "prokbot-go-native-batch-56000-memory-shell-v9";
export type ProkFeedbackCondition = typeof prokV7Condition | typeof prokV8Condition | typeof prokV9Condition;
export function isProkFeedbackCondition(condition: unknown): condition is ProkFeedbackCondition {
  return condition === prokV7Condition || condition === prokV8Condition || condition === prokV9Condition;
}
export type ProkReceiptCondition = typeof prokV6Condition | ProkFeedbackCondition;
export function isProkReceiptCondition(condition: unknown): condition is ProkReceiptCondition {
  return condition === prokV6Condition || isProkFeedbackCondition(condition);
}
export type ProkV5FamilyCondition = typeof prokV5Condition | ProkReceiptCondition;
export function isProkV5Family(condition: unknown): condition is ProkV5FamilyCondition {
  return condition === prokV5Condition || isProkReceiptCondition(condition);
}

export const prokZeroSystem = "prokbot-go-verified-zero";
export const prokZeroCondition = "prokbot-go-verified-zero-v4";
export const prokZeroHighSystem = "prokbot-go-verified-zero-summary-56000";
export const prokZeroHighCondition = "prokbot-go-verified-zero-summary-56000-v4";
export function prokZeroSettings(condition: unknown) {
  if (condition === prokZeroCondition) return { contextWindowTokens: 65_536, summaryThresholdTokens: 24_000 };
  if (condition === prokZeroHighCondition || isProkV5Family(condition)) return { contextWindowTokens: 65_536, summaryThresholdTokens: 56_000 };
  return undefined;
}

type Tool = { id: string; name: string; argumentsJson: string };
type Owner = { run: string; agent: string; role: string; sequence: number };
type Origin = { owner: Owner; request: string; call: Tool; reasoning: string | null; content: string; result?: string };

// Only the three scoped native tools are executable. Their arguments are flat
// JSON objects. Refuse duplicate keys and lossy spellings before native parsing.
function strictArgs(raw: string) {
  const parsed = JSON.parse(raw);
  const compact = raw.replace(/"(?:\\.|[^"\\])*"|[ \t\r\n]+/g, (match) => match.startsWith('"') ? match : "");
  requireThat(parsed && typeof parsed === "object" && !Array.isArray(parsed) && compact === JSON.stringify(parsed),
    "PROKBOT_TOOL_ARGUMENTS_AMBIGUOUS");
  return parsed;
}

export function provenZeroUsage(usage: any) {
  return Number.isSafeInteger(usage?.prompt_tokens) && usage.prompt_tokens > 0 &&
    Number.isSafeInteger(usage.completion_tokens) && usage.completion_tokens > 0 &&
    usage.total_tokens === usage.prompt_tokens + usage.completion_tokens &&
    usage.completion_tokens_details?.reasoning_tokens === 0 &&
    usage.opencode?.tokens?.reasoning === 0 && usage.opencode.billing_source === "go" &&
    Number.isFinite(usage.opencode.list_cost) && usage.opencode.list_cost >= 0 &&
    Number.isFinite(usage.cost) && usage.cost >= 0;
}

export class ProkTurnLedger {
  private calls = new Map<string, Origin>();

  checkNew(call: Tool) {
    requireThat(!this.calls.has(call.id), "PROKBOT_TOOL_ID_COLLISION");
    strictArgs(call.argumentsJson);
  }

  record(owner: Owner, request: string, call: Tool, reasoning: string | null, content = "") {
    this.checkNew(call);
    this.calls.set(call.id, { owner, request, call, reasoning, content });
  }

  verify(owner: Owner, messages: any[]) {
    const seen = new Set<string>();
    const receipts = [];
    for (const [i, message] of messages.entries()) {
      if (message.role === "tool") requireThat(messages[i - 1]?.tool_calls?.[0]?.id === message.tool_call_id && seen.has(message.tool_call_id),
        "PROKBOT_UNOWNED_TOOL_RESULT");
      if (message.role !== "assistant" || !Object.hasOwn(message, "tool_calls")) continue;
      requireThat(Array.isArray(message.tool_calls) && message.tool_calls.length === 1, "PROKBOT_REPLAY_SINGLE_TOOL_REQUIRED");
      const tool = message.tool_calls[0];
      const origin = this.calls.get(tool?.id);
      requireThat(origin && !seen.has(tool.id) && owner.run === origin.owner.run &&
        owner.agent === origin.owner.agent && owner.role === origin.owner.role &&
        (owner.sequence === origin.owner.sequence || (origin.result && owner.sequence > origin.owner.sequence)),
        "PROKBOT_REPLAY_ORIGIN_MISMATCH");
      seen.add(tool.id);
      requireThat(Object.keys(message).every(k => ["role", "content", "tool_calls", "reasoning_content"].includes(k)) &&
        (message.content ?? "") === origin.content && tool.type === "function" && tool.function?.name === origin.call.name &&
        isDeepStrictEqual(strictArgs(tool.function.arguments), strictArgs(origin.call.argumentsJson)) &&
        (origin.reasoning === null ? !Object.hasOwn(message, "reasoning_content") : message.reasoning_content === origin.reasoning),
        "PROKBOT_REPLAY_CALL_OR_REASONING_CHANGED");
      const result = messages[i + 1];
      requireThat(result?.role === "tool" && Object.keys(result).every(k => ["role", "tool_call_id", "content"].includes(k)) &&
        result.tool_call_id === tool.id &&
        typeof result.content === "string" && result.content.startsWith('<cursor_untrusted_data_1337 source="' + origin.call.name + '">\n') &&
        /\n<\/cursor_untrusted_data_1337>\n?$/.test(result.content), "PROKBOT_REPLAY_RESULT_ORIGIN_MISMATCH");
      if (origin.call.name === "SendToUser") requireThat(/^<cursor_untrusted_data_1337 source="SendToUser">\nMessage sent to user\. \(id: t\d+s\d+\)\n<\/cursor_untrusted_data_1337>\n?$/.test(result.content),
        "PROKBOT_UNRECOGNIZED_PAIRED_DELIVERY_RECEIPT");
      const digest = sha(result.content);
      requireThat(!origin.result || origin.result === digest, "PROKBOT_REPLAY_RESULT_CHANGED");
      origin.result = digest;
      receipts.push({ request: origin.request, callId: tool.id, originSequence: origin.owner.sequence,
        role: origin.owner.role, tool: origin.call.name, reasoning: origin.reasoning === null ? "VERIFIED_ABSENT" : "PRESENT",
        resultSha256: digest });
    }
    return receipts;
  }

  verifyClosed(sequence: number) {
    requireThat([...this.calls.values()].every(v => v.owner.sequence !== sequence || v.reasoning !== null || v.result),
      "PROKBOT_ZERO_REASONING_REPLAY_UNOBSERVED");
  }
}

// Read only the complete main-chat response retained in a sealed export.
export function archivedToolTurn(raw: Buffer, expectedModel: string) {
  const blocks = new TextDecoder("utf-8", { fatal: true }).decode(raw).split(/\r?\n\r?\n/);
  requireThat(blocks.pop() === "", "PROKBOT_ARCHIVED_TOOL_STREAM_TRUNCATED");
  const frames = blocks.map(block => block.split(/\r?\n/).filter(line => line.startsWith("data:"))
    .map(line => line.slice(5).replace(/^ /, "")).join("\n")).filter(Boolean);
  requireThat(frames.pop() === "[DONE]", "PROKBOT_ARCHIVED_TOOL_STREAM_TRUNCATED");
  const tool = { id: "", name: "", argumentsJson: "" };
  let reasoning = "", content = "", stated = false, finish = "", identity = "", usage: any;
  let narrowShape = true;
  for (const frame of frames) {
    const e = JSON.parse(frame);
    requireThat(!e.error && Array.isArray(e.choices), "PROKBOT_ARCHIVED_INVALID_EVENT");
    identity ||= e.id;
    narrowShape &&= Object.keys(e).every(k => ["id","object","created","model","choices","usage","system_fingerprint","opencode"].includes(k)) &&
      !usage && e.id === identity && typeof identity === "string" && !!identity &&
      e.model === expectedModel && e.object === "chat.completion.chunk" && (e.usage == null || e.choices?.length === 0);
    if (e.usage != null) usage = e.usage;
    for (const c of e.choices) {
      requireThat(c.index === 0 && !finish && e.choices.length === 1, "PROKBOT_ARCHIVED_TOOL_CHOICE");
      const delta = c.delta ?? {};
      narrowShape &&= Object.keys(delta).every(k => ["role","content","tool_calls"].includes(k)) &&
        Object.keys(c).every(k => ["index","delta","finish_reason","logprobs"].includes(k));
      stated ||= Object.hasOwn(delta, "reasoning_content");
      if (typeof delta.reasoning_content === "string") reasoning += delta.reasoning_content;
      if (typeof delta.content === "string") content += delta.content;
      for (const item of delta.tool_calls ?? []) {
        requireThat(item.index === 0, "PROKBOT_ARCHIVED_PARALLEL_TOOL");
        tool.id += item.id ?? "";
        tool.name += item.function?.name ?? "";
        tool.argumentsJson += item.function?.arguments ?? "";
      }
      if (c.finish_reason != null) finish = c.finish_reason;
    }
  }
  if (!tool.id && !tool.name && !tool.argumentsJson) return undefined;
  requireThat(tool.id && tool.name && finish === "tool_calls", "PROKBOT_ARCHIVED_TOOL_INCOMPLETE");
  if (!reasoning) requireThat(!stated && narrowShape && provenZeroUsage(usage), "PROKBOT_ARCHIVED_ZERO_REASONING_UNPROVEN");
  return { tool, reasoning: reasoning || null, content, usage };
}
