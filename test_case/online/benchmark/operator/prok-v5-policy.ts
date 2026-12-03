import { createHash } from "node:crypto";
import { requireThat } from "../io.ts";
import { checkProkV9Group } from "./prok-v9-shell.ts";
import { prokV8Condition, prokV9Condition } from "./prok-zero-reasoning.ts";
import { parseProkV5Json } from "./prok-zero-reasoning.ts";
import { prokDeliveryText } from "./prok-v7-feedback.ts";

import { classifyProkFeedback, feedbackModeForCondition, type ProkFeedbackAdmission } from "./prok-v8-feedback.ts";

export type ProkV5Call = { id: string; name: string; argumentsJson: string };
type Context = { phase: string; sequence: number; agent: string; incomingAddress?: string };
export type ProkV5Probe = Context & {
  stage: "request" | "before-release" | "after-result" | "settled";
  run: string; role: string; request: string; calls: ProkV5Call[]; messages: any[]; eventText: string; observedRequest?: string; resultStart?: number; modelText?: string;
};
export const prokV5Names = ["Shell", "Read", "SendToUser", "update_state", "ReactToMessage"];
export function prokV5Allocations(role: string, phase: string, allocations: number[]) {
  if (phase === "smoke" && role === "main_chat") return [3, 3];
  if (phase === "smoke" && role === "auto_review") return [1, 0];
  return allocations;
}

export function prokV5IncomingAddress(messages: any[], eventText: string) {
  if (!eventText) return;
  // Follow-up tool turns can append untagged native reminders. Only the latest
  // actual user-query envelope can designate the current incoming item.
  const envelopes = messages.filter(m => m?.role === "user" && typeof m.content === "string" &&
    /^(?:<timestamp>[^<>\n]+<\/timestamp>\n)?<user_query>\n/.test(m.content));
  const current: string | undefined = envelopes.at(-1)?.content;
  if (!current) return;
  const prefix = /^(?:<timestamp>[^<>\n]+<\/timestamp>\n)?<user_query>\n\[(t\d+u)\]\n/;
  const match = prefix.exec(current);
  if (!match || envelopes.slice(0, -1).some(m => prefix.exec(m.content)?.[1] === match[1])) return;
  const content = current.slice(match[0].length);
  if (content === eventText + "\n</user_query>" ||
      (content.startsWith(eventText + "\n\n<system_reminder>\n") && content.endsWith("</system_reminder>\n</user_query>"))) return match[1];
}

function fields(args: any, required: string[], optional: string[] = []) {
  return args && typeof args === "object" && !Array.isArray(args) && required.every(k => Object.hasOwn(args, k)) &&
    Object.keys(args).every(k => required.includes(k) || optional.includes(k));
}
const unicode = (s: unknown): s is string => typeof s === "string" && !/[\uD800-\uDFFF]/u.test(s);
const scalarText = (s: unknown): s is string => unicode(s) && s.trim().length > 0 && Buffer.byteLength(s) <= 16_384;
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
function emoji(value: unknown) {
  return unicode(value) && value.length <= 16 && [...segmenter.segment(value)].length === 1 &&
    (/\p{Extended_Pictographic}/u.test(value) || /^\p{Regional_Indicator}{2}$/u.test(value) || /^[#*0-9]\uFE0F?\u20E3$/u.test(value));
}
export function prokV5FactKey(fact: string, isNote: boolean) {
  const stored = (isNote ? "[note] " + fact.trim() : fact).replace(/\s+/g, " ").trim().slice(0, 500);
  // The native store derives its ID from the normalized stored value.
  // Clamping to 500 UTF-16 units may leave a newly trailing space.
  return createHash("sha1").update(stored.trimEnd().toLowerCase()).digest("hex").slice(0, 16);
}
export function checkProkV5Group(calls: ProkV5Call[], ctx: Context): void {
  const smoke = ctx.phase === "smoke";
  requireThat((smoke || ctx.phase === "formal") && Number.isSafeInteger(ctx.sequence) &&
    ctx.sequence >= 1 && ctx.sequence <= (smoke ? 2 : 6) && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(ctx.agent),
    "PROKBOT_V5_OWNED_EVENT_REQUIRED");
  requireThat(calls.length >= 1 && calls.length <= 6 && new Set(calls.map(c => c.id)).size === calls.length &&
    calls.every(c => typeof c.id === "string" && c.id.length > 0), "PROKBOT_V5_INVALID_GROUP");
  const seen = new Set<string>(), facts = new Set<string>(), paths = new Set<string>();
  for (const call of calls) {
    const a = parseProkV5Json(call.argumentsJson);
    if (call.name === "update_state") {
      requireThat(fields(a, ["target","action","fact"], ["tier","scope"]) && a.target === "memory" &&
        ["write","forget"].includes(a.action) && scalarText(a.fact) &&
        (!Object.hasOwn(a,"scope") || a.scope === "agent") &&
        (!Object.hasOwn(a,"tier") || ["profile","log","note"].includes(a.tier)), "PROKBOT_V5_UNSCOPED_MEMORY_MUTATION");
      const key = prokV5FactKey(a.fact, a.action === "write" && a.tier === "note");
      requireThat(!facts.has(key) && facts.size < 4 && paths.size === 0, "PROKBOT_V5_CONFLICTING_MEMORY_GROUP");
      facts.add(key);
    } else if (call.name === "Read") {
      const prefix = "/data/runtime/host-data/agents/" + ctx.agent + "/memory/";
      requireThat(fields(a, ["path"], ["offset","limit"]) && typeof a.path === "string" && a.path.startsWith(prefix) &&
        /^(?:profile\.md|log\/\d{4}-(?:0[1-9]|1[0-2])\.md)$/.test(a.path.slice(prefix.length)) &&
        (!Object.hasOwn(a,"offset") || Number.isSafeInteger(a.offset)) &&
        (!Object.hasOwn(a,"limit") || (Number.isSafeInteger(a.limit) && a.limit >= 1)), "PROKBOT_V5_UNSCOPED_MEMORY_READ");
      requireThat(!paths.has(a.path) && paths.size < 2 && facts.size === 0, "PROKBOT_V5_CONFLICTING_MEMORY_GROUP");
      paths.add(a.path);
    } else {
      requireThat(!seen.has(call.name), "PROKBOT_V5_REPEATED_ACTION");
      seen.add(call.name);
      if (call.name === "Shell") requireThat(smoke && ctx.sequence === 1 && fields(a, ["command","description"]) &&
        a.command === "uname -m" && unicode(a.description) && a.description.length <= 160, "PROKBOT_V5_UNSCOPED_SHELL");
      else if (call.name === "SendToUser") requireThat(fields(a, ["type","content"]) && a.type === "text" && prokDeliveryText(a.content),
        "PROKBOT_V5_UNSCOPED_DELIVERY");
      else if (call.name === "ReactToMessage") requireThat(!smoke && [1,3,4].includes(ctx.sequence) &&
        fields(a, ["message_address","emoji"]) && typeof ctx.incomingAddress === "string" && /^t\d+u$/.test(ctx.incomingAddress) &&
        a.message_address === ctx.incomingAddress && emoji(a.emoji), "PROKBOT_V5_UNSCOPED_REACTION");
      else throw Error("PROKBOT_V5_UNAPPROVED_TOOL");
    }
  }
}

/** Full group admission; the explicit prospective selector is never inferred from arguments. */
export function checkProkGroup(calls: ProkV5Call[], ctx: Context, condition: unknown):
  "SCOPED_EXECUTABLE" | ProkFeedbackAdmission {
  try {
    if (condition === prokV9Condition) checkProkV9Group(calls, ctx);
    else checkProkV5Group(calls, ctx);
    return "SCOPED_EXECUTABLE";
  } catch (error) {
    // Only the original delivery refusal is eligible. Ownership, JSON, group
    // conflicts and unsafe siblings retain their original failure unchanged.
    if (!(error instanceof Error) || error.message !== "PROKBOT_V5_UNSCOPED_DELIVERY" || calls.length !== 1) throw error;
    const admission = classifyProkFeedback(calls[0], feedbackModeForCondition(condition === prokV9Condition ? prokV8Condition : condition));
    if (!admission) throw error;
    return admission;
  }
}
