import { isDeepStrictEqual } from "node:util";
import { requireThat, sha } from "../io.ts";
import { provenZeroUsage } from "./prok-zero-reasoning.ts";
import { classifyProkFeedback, isProkFeedbackResult, normalizeProkFeedbackMode, type ProkFeedbackMode } from "./prok-v8-feedback.ts";

export const prokV5System = "prokbot-go-native-batch-56000";
export const prokV5Condition = "prokbot-go-native-batch-56000-v5";

export type ProkV5Call = { id: string; name: string; argumentsJson: string };
type Owner = { run: string; agent: string; role: string; sequence: number };
type Group = { owner: Owner; request: string; calls: ProkV5Call[]; reasoning: string | null; content: string; results?: string[] };

function object(value: any): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function keys(value: any, allowed: string[]) {
  return object(value) && Object.keys(value).every(key => allowed.includes(key));
}

/** The platform parser checks JSON grammar. Walk the same tokens before returning its value,
 * so escaped equivalent names at any object depth cannot silently overwrite a member. */
export function parseProkV5Json(raw: string | Buffer, integerArguments = false): any {
  const text = typeof raw === "string" ? raw : new TextDecoder("utf-8", { fatal: true }).decode(raw);
  const parsed = JSON.parse(text);
  const tokens = /"(?:\\.|[^"\\])*"|[{}\[\],:]|[^{}\[\],:"\x20\t\r\n]+/gy;
  let pos = 0;
  function next(): string {
    while (/[ \t\r\n]/.test(text.charAt(pos)) && pos < text.length) pos++;
    tokens.lastIndex = pos;
    const token = tokens.exec(text);
    requireThat(token !== null, "PROKBOT_V5_INVALID_JSON");
    pos = tokens.lastIndex;
    return token[0];
  }
  function walk(token: string, depth: number) {
    requireThat(depth <= 512, "PROKBOT_V5_JSON_NESTING_LIMIT");
    if (token === "{") {
      const names = new Set<string>();
      for (let key = next(); key !== "}"; key = next()) {
        const name = JSON.parse(key);
        requireThat(!names.has(name), "PROKBOT_V5_DUPLICATE_JSON_KEY");
        names.add(name);
        next(); // colon; JSON.parse has already validated the grammar.
        walk(next(), depth + 1);
        if (next() === "}") break;
      }
    } else if (token === "[") {
      for (let item = next(); item !== "]"; item = next()) {
        walk(item, depth + 1);
        if (next() === "]") break;
      }
    } else if (/^-?\d/.test(token)) {
      const n = Number(token);
      requireThat(Number.isFinite(n), "PROKBOT_V5_NONFINITE_NUMBER");
      if (integerArguments) {
        // All scoped v5 numeric arguments are integers. Check the decimal value
        // before the platform can round fractions, huge values or tiny exponents.
        const [,sign,whole,fraction="",exponent="0"] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token)!;
        const digits = (whole+fraction).replace(/^0+/, "");
        const significant = digits.replace(/0+$/, "");
        const scale = Number(exponent) - fraction.length + digits.length - significant.length;
        requireThat(Number.isSafeInteger(n) && (!digits || (scale >= 0 && scale <= 16 &&
          sign+significant+"0".repeat(scale) === String(n))), "PROKBOT_V5_INEXACT_INTEGER_ARGUMENT");
      }
    }
  }
  walk(next(), 0);
  return integerArguments ? JSON.parse(JSON.stringify(parsed)) : parsed;
}

function args(raw: string) {
  requireThat(typeof raw === "string", "PROKBOT_V5_INVALID_ARGUMENTS");
  const value = parseProkV5Json(raw, true);
  requireThat(object(value), "PROKBOT_V5_INVALID_ARGUMENTS");
  return value;
}

function validateCalls(calls: ProkV5Call[]) {
  requireThat(Array.isArray(calls) && calls.length >= 1 && calls.length <= 6, "PROKBOT_V5_GROUP_SIZE");
  const ids = new Set<string>();
  for (const call of calls) {
    requireThat(typeof call?.id === "string" && !!call.id && typeof call.name === "string" && !!call.name &&
      !ids.has(call.id), "PROKBOT_V5_INVALID_CALL_BINDING");
    ids.add(call.id);
    args(call.argumentsJson);
  }
}

/** Reconstruct complete, unmodified main chat output before any part is released. */
export type ProkSseDeltaMode = "strict-v1" | "nullable-placeholders-v1";
export type ProkSseResponseIdMode = "single-id-v1" | "empty-outer-stable-inner-v1";
export function archivedProkV5Turn(raw: Buffer, expectedModel: string, deltaMode: ProkSseDeltaMode = "strict-v1",
  responseIdMode: ProkSseResponseIdMode = "single-id-v1") {
  requireThat(deltaMode === "strict-v1" || deltaMode === "nullable-placeholders-v1", "PROKBOT_SSE_DELTA_MODE");
  requireThat(responseIdMode === "single-id-v1" || responseIdMode === "empty-outer-stable-inner-v1", "PROKBOT_SSE_RESPONSE_ID_MODE");
  const nullable = deltaMode === "nullable-placeholders-v1";
  const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  const blocks = text.split(/\r?\n\r?\n/);
  requireThat(blocks.pop() === "", "PROKBOT_V5_STREAM_TRUNCATED");
  const frames: string[] = [];
  for (const block of blocks) {
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      else requireThat(!line || line.startsWith(":"), "PROKBOT_V5_UNEXPECTED_SSE_FIELD");
    }
    if (data.length) frames.push(data.join("\n"));
  }
  requireThat(frames.pop() === "[DONE]" && !frames.includes("[DONE]"), "PROKBOT_V5_STREAM_TRUNCATED");
  let responseId: string | undefined, finish: string | undefined, usage: any;
  let outerId: string | undefined, innerId: string | undefined, envelopeCreated: number | undefined;
  let emptyOuterHeader = false, frameIndex = 0;
  let reasoning = "", content = "", reasoningField = false;
  const indexed = new Map<number, { id?: string; name?: string; type?: string; argumentsJson: string }>();
  for (const frame of frames) {
    const e = parseProkV5Json(frame);
    requireThat(keys(e, ["id","object","created","model","choices","usage","system_fingerprint","opencode"]) &&
      !usage && typeof e.id === "string" && !!e.id &&
      e.object === "chat.completion.chunk" && e.model === expectedModel && Array.isArray(e.choices),
      "PROKBOT_V5_STREAM_IDENTITY_OR_SHAPE");
    if (!responseId) {
      responseId = e.id;
      const first = e.choices[0], delta = first?.delta;
      emptyOuterHeader = responseIdMode === "empty-outer-stable-inner-v1" && e.choices.length === 1 &&
        first.index === 0 && first.finish_reason === null && object(delta) && Object.keys(delta).length === 4 &&
        delta.role === "assistant" && delta.content === "" && delta.reasoning_content === null && delta.tool_calls === null &&
        e.usage == null && Number.isSafeInteger(e.created) && e.created >= 0;
      if (emptyOuterHeader) { outerId = e.id; envelopeCreated = e.created; }
    } else if (e.id !== responseId) {
      // The observed provider wraps one stable inner stream with an empty
      // outer header and outer usage. All content stays under the inner ID.
      if (emptyOuterHeader && frameIndex === 1 && !innerId && e.choices.length === 1 && e.created === envelopeCreated) {
        innerId = e.id; responseId = e.id;
      } else requireThat(innerId && e.id === outerId && e.choices.length === 0 && finish && object(e.usage),
        "PROKBOT_V5_STREAM_IDENTITY_OR_SHAPE");
    }
    if (innerId) requireThat(e.created === envelopeCreated &&
      (e.usage == null || (e.id === outerId && e.choices.length === 0)), "PROKBOT_V5_STREAM_IDENTITY_OR_SHAPE");
    frameIndex++;
    if (e.choices.length === 0) {
      requireThat(finish && object(e.usage), "PROKBOT_V5_USAGE_OUT_OF_ORDER");
    } else {
      const [choice] = e.choices, delta = choice?.delta;
      requireThat(e.choices.length === 1 && !finish && choice.index === 0 &&
        keys(choice, ["index","delta","finish_reason","logprobs"]) &&
        keys(delta, ["role","content","tool_calls","reasoning_content"]) &&
        (!Object.hasOwn(delta, "role") || delta.role === "assistant" || (nullable && delta.role === null)),
        "PROKBOT_V5_INVALID_CHOICE");
      if (delta.content != null) {
        requireThat(typeof delta.content === "string", "PROKBOT_V5_CONTENT_TYPE");
        content += delta.content;
      }
      if (Object.hasOwn(delta, "reasoning_content") && !(nullable && delta.reasoning_content === null)) {
        requireThat(typeof delta.reasoning_content === "string", "PROKBOT_V5_REASONING_TYPE");
        reasoningField = true;
        reasoning += delta.reasoning_content;
      }
      if (Object.hasOwn(delta, "tool_calls") && !(nullable && delta.tool_calls === null)) {
        requireThat(Array.isArray(delta.tool_calls) && delta.tool_calls.length, "PROKBOT_V5_INVALID_TOOL_DELTA");
        for (const part of delta.tool_calls) {
          requireThat(keys(part, ["index","type","id","function"]) && Number.isSafeInteger(part.index) &&
            part.index >= 0 && part.index < 6 && (!Object.hasOwn(part, "function") || keys(part.function, ["name","arguments"])),
            "PROKBOT_V5_INVALID_TOOL_DELTA");
          const call = indexed.get(part.index) ?? { argumentsJson: "" };
          if (Object.hasOwn(part, "id")) {
            requireThat(!call.id && typeof part.id === "string" && !!part.id, "PROKBOT_V5_REBOUND_ID");
            call.id = part.id;
          }
          if (Object.hasOwn(part, "type")) {
            requireThat(!call.type && part.type === "function", "PROKBOT_V5_REBOUND_TYPE");
            call.type = part.type;
          }
          if (part.function && Object.hasOwn(part.function, "name")) {
            requireThat(!call.name && typeof part.function.name === "string" && !!part.function.name, "PROKBOT_V5_REBOUND_NAME");
            call.name = part.function.name;
          }
          if (part.function && Object.hasOwn(part.function, "arguments")) {
            requireThat(typeof part.function.arguments === "string", "PROKBOT_V5_INVALID_ARGUMENTS");
            call.argumentsJson += part.function.arguments;
          }
          indexed.set(part.index, call);
        }
      }
      if (choice.finish_reason != null) {
        requireThat(typeof choice.finish_reason === "string" && !!choice.finish_reason, "PROKBOT_V5_INVALID_FINISH");
        finish = choice.finish_reason;
      }
    }
    if (e.usage != null) {
      requireThat(finish && object(e.usage), "PROKBOT_V5_USAGE_OUT_OF_ORDER");
      usage = e.usage;
    }
  }
  requireThat(responseId && finish && usage && Number.isSafeInteger(usage.prompt_tokens) && usage.prompt_tokens > 0 &&
    Number.isSafeInteger(usage.completion_tokens) && usage.completion_tokens >= 0 &&
    usage.total_tokens === usage.prompt_tokens + usage.completion_tokens, "PROKBOT_V5_TERMINAL_USAGE");
  if (!indexed.size) {
    requireThat(finish !== "tool_calls", "PROKBOT_V5_EMPTY_TOOL_GROUP");
    return undefined;
  }
  requireThat(finish === "tool_calls", "PROKBOT_V5_INVALID_FINISH");
  const calls = Array.from({ length: indexed.size }, (_, index) => {
    const call = indexed.get(index);
    requireThat(call?.type === "function" && call.id && call.name, "PROKBOT_V5_INCOMPLETE_TOOL_GROUP");
    return { id: call.id, name: call.name, argumentsJson: call.argumentsJson };
  });
  validateCalls(calls);
  requireThat(reasoning || (!reasoningField && provenZeroUsage(usage)), "PROKBOT_V5_ZERO_REASONING_UNPROVEN");
  return { calls, reasoning: reasoning || null, content, usage };
}

function matchesCallVector(message: any, group: Group) {
  return message.tool_calls.length === group.calls.length &&
    (message.content ?? "") === group.content &&
    (group.reasoning === null ? !Object.hasOwn(message, "reasoning_content") : message.reasoning_content === group.reasoning) &&
    group.calls.every((original, index) => {
      const actual = message.tool_calls[index];
      return keys(actual, ["id","type","function"]) && actual.id === original.id && actual.type === "function" &&
        keys(actual.function, ["name","arguments"]) && actual.function.name === original.name &&
        isDeepStrictEqual(args(actual.function.arguments), args(original.argumentsJson));
    });
}

type Receipt = {
  request: string; index: number; callId: string; originSequence: number; role: string;
  tool: string; reasoning: "VERIFIED_ABSENT" | "PRESENT"; resultSha256: string;
};

function resultDigests(group: Group, results: any[], feedback: ProkFeedbackMode): string[] {
  return group.calls.map((call, index) => {
    const result = results[index];
    const wrapper = '<cursor_untrusted_data_1337 source="' + call.name + '">\n';
    requireThat(keys(result, ["role","tool_call_id","content"]) && result.role === "tool" &&
      result.tool_call_id === call.id && typeof result.content === "string" &&
      result.content.startsWith(wrapper) && /\n<\/cursor_untrusted_data_1337>\n?$/.test(result.content),
      "PROKBOT_V5_UNOWNED_OR_REORDERED_RESULT");
    if (call.name === "SendToUser")
      requireThat(group.calls.length === 1 && classifyProkFeedback(call, feedback)
        ? isProkFeedbackResult(call, result.content, feedback)
        : /^<cursor_untrusted_data_1337 source="SendToUser">\nMessage sent to user\. \(id: t\d+s\d+\)\n<\/cursor_untrusted_data_1337>\n?$/.test(result.content),
        "PROKBOT_UNRECOGNIZED_PAIRED_DELIVERY_RECEIPT");
    return sha(result.content);
  });
}

export class ProkV5TurnLedger {
  private groups = new Map<string, Group>();
  private readonly feedback: ProkFeedbackMode;
  constructor(feedback: boolean | ProkFeedbackMode = false) {
    this.feedback = normalizeProkFeedbackMode(feedback);
  }

  checkNewTurn(calls: ProkV5Call[]) {
    validateCalls(calls);
  }

  recordTurn(owner: Owner, request: string, calls: ProkV5Call[], reasoning: string | null, content = "") {
    this.checkNewTurn(calls);
    requireThat(owner.run && owner.agent && owner.role === "main_chat" && Number.isSafeInteger(owner.sequence) &&
      owner.sequence > 0 && request && !this.groups.has(request) && (reasoning === null || typeof reasoning === "string" && !!reasoning) &&
      typeof content === "string", "PROKBOT_V5_INVALID_GROUP_OWNER");
    this.groups.set(request, { owner: {...owner}, request, calls: calls.map(call => ({...call})), reasoning, content });
  }

  prepare(owner: Owner, messages: any[]) {
    const receipts: Receipt[] = [];
    const pending = new Map<Group, string[]>();
    requireThat(Array.isArray(messages), "PROKBOT_V5_INVALID_NATIVE_HISTORY");
    const groups = [...this.groups.values()];
    const observations: {candidates: number[]; digests: string[]}[] = [];
    for (let i = 0; i < messages.length; i++) {
      const message = messages[i];
      requireThat(object(message) && message.role !== "tool", "PROKBOT_V5_UNOWNED_OR_REORDERED_RESULT");
      if (!Object.hasOwn(message, "tool_calls")) continue;
      requireThat(keys(message, ["role","content","tool_calls","reasoning_content"]) && message.role === "assistant" &&
        Array.isArray(message.tool_calls) && message.tool_calls.length > 0 && message.tool_calls.length <= 6,
        "PROKBOT_V5_INVALID_NATIVE_GROUP");
      const candidates = groups.flatMap((group, index) => group.owner.run === owner.run &&
        group.owner.agent === owner.agent && group.owner.role === owner.role &&
        (group.owner.sequence === owner.sequence || (group.results && group.owner.sequence < owner.sequence)) &&
        matchesCallVector(message, group) ? [index] : []);
      requireThat(candidates.length, "PROKBOT_V5_GROUP_ORIGIN_MISSING");
      const digests = resultDigests(groups[candidates[0]], messages.slice(i+1,i+1+message.tool_calls.length), this.feedback);
      const matching = candidates.filter(index => !groups[index].results || isDeepStrictEqual(groups[index].results,digests));
      requireThat(matching.length, "PROKBOT_V5_RESULT_CHANGED");
      observations.push({candidates:matching,digests});
      i += message.tool_calls.length;
    }
    // Earlier and later bounds agree exactly when the entire observed subsequence
    // has one source assignment. This handles response-local IDs reused verbatim.
    let earliest = -1;
    const ordered = observations.map(({candidates}) => {
      const index = candidates.find(candidate => candidate > earliest);
      requireThat(index !== undefined, "PROKBOT_V5_ORIGIN_ORDER");
      earliest = index;
      return index;
    });
    let latest = groups.length;
    for (let i=observations.length-1; i>=0; i--) {
      const index = observations[i].candidates.findLast(candidate => candidate < latest);
      requireThat(index === ordered[i], "PROKBOT_V5_GROUP_ORIGIN_AMBIGUOUS");
      latest = index;
    }
    for (const [i,index] of ordered.entries()) {
      const group = groups[index], digests = observations[i].digests;
      pending.set(group, digests);
      for (const [index, call] of group.calls.entries()) {
        receipts.push({ request: group.request, index, callId: call.id, originSequence: group.owner.sequence,
          role: group.owner.role, tool: call.name, reasoning: group.reasoning === null ? "VERIFIED_ABSENT" : "PRESENT",
          resultSha256: digests[index] });
      }
    }
    return {
      receipts,
      commit() {
        // Recheck in case another accepted history completed during a native effect probe.
        for (const [group, digests] of pending)
          requireThat(!group.results || isDeepStrictEqual(group.results, digests), "PROKBOT_V5_RESULT_CHANGED");
        for (const [group, digests] of pending) group.results = digests;
      },
    };
  }

  verify(owner: Owner, messages: any[]) {
    const staged = this.prepare(owner, messages);
    staged.commit();
    return staged.receipts;
  }

  verifyClosed(sequence: number) {
    for (const group of this.groups.values()) {
      requireThat(group.owner.sequence !== sequence || group.results?.length === group.calls.length,
        "PROKBOT_V5_GROUP_RESULTS_UNOBSERVED");
    }
  }
}
