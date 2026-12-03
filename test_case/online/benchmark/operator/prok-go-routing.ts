import { prokV5Condition, prokZeroCondition, prokZeroHighCondition } from "./prok-zero-reasoning.ts";
import { createHash } from "node:crypto";
import { requireThat } from "../io.ts";

export const prokGoRoutingCondition = "prokbot-go-auto-review-routed-v2";
export const prokMultitaskOffSystem = "prokbot-go-multitask-off";
export const prokMultitaskOffCondition = "prokbot-go-multitask-off-v3";
export function isProkRouted(condition: unknown): condition is typeof prokGoRoutingCondition | typeof prokMultitaskOffCondition | typeof prokZeroCondition | typeof prokZeroHighCondition | typeof prokV5Condition {
  return condition === prokGoRoutingCondition || condition === prokMultitaskOffCondition || condition === prokZeroCondition || condition === prokZeroHighCondition || condition === prokV5Condition;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const prokGoRoutingPolicy = Object.freeze({
  source: "https://opencode.ai/docs/console/go/#where-can-i-use-it",
  provenance: "secretary-benchmark broker for the pinned native ProkBot Host",
  userAgent: "secretary-benchmark-prokbot/1.0",
  sessionHeader: "x-opencode-session",
  binding: "sha256-domain-separated-uuidv8(run,cohort,verified-paired-bot)",
  inbound: "reject-supplied-session-or-nonstock-user-agent",
  stockUserAgents: ["node", "undici"] as const,
});

export function prokGoRoutingBinding(run: string, cohort: string, conversation: string,
  condition: typeof prokGoRoutingCondition | typeof prokMultitaskOffCondition | typeof prokZeroCondition | typeof prokZeroHighCondition | typeof prokV5Condition = prokGoRoutingCondition) {
  requireThat(uuid.test(run) && uuid.test(conversation) && /^[a-z0-9][a-z0-9-]{0,63}$/.test(cohort),
    "Invalid isolated run or paired conversation for Go routing");
  // The provider sees only a run-scoped, opaque ID, never the Bot identifier,
  // device token, routing capability, provider credential or internal path.
  const bytes = createHash("sha256").update(JSON.stringify([condition, run, cohort, conversation])).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const id = bytes.subarray(0, 16).toString("hex");
  return { run, cohort, conversation, source: "verified-paired-native-start", headers: {
    "User-Agent": prokGoRoutingPolicy.userAgent,
    "x-opencode-session": `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`,
  } } as const;
}

export function prokGoInbound(headers: Record<string, string[] | undefined>) {
  requireThat(!Object.hasOwn(headers, "x-opencode-session"), "PROKBOT_GO_CALLER_SESSION_HEADER_REFUSED");
  const ua = headers["user-agent"];
  requireThat(!ua || (ua.length === 1 && prokGoRoutingPolicy.stockUserAgents.some((stock) => stock === ua[0])),
    "PROKBOT_GO_CALLER_USER_AGENT_REFUSED");
  return { "x-opencode-session": null, "user-agent": ua?.[0] ?? null };
}
