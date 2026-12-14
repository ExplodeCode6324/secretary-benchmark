import { isDeepStrictEqual } from "node:util";
import type { Profile } from "../contract.ts";

export const rolePolicy = "request-local-tokenizer-v3";

// The worker can load this one projection without mounting host-only code.
export function budgetEnvironment(input: Profile): Record<string, string> {
  const { secretary: c, roles } = input;
  if (!c || input.arm !== "secretary") throw Error("V3_EXPECTED_SECRETARY");
  if (input.policyVersion !== rolePolicy) throw Error("S_POLICY_VERSION");
  const main = roles.find((b) => b.role === "main")!;
  const env: Record<string, string> = {
    SECRETARY_COMPACTION_TARGET: String(c.target),
    SECRETARY_COMPACTION_THRESHOLD: String(c.normal),
    SECRETARY_COMPACTION_FORCED_THRESHOLD: String(c.forced),
    SECRETARY_CONTEXT_SAFETY_TOKENS: String(main.safetyTokens),
    SECRETARY_TOOL_GROWTH_RESERVE: String(main.toolReserve),
  };
  if (main.provider === "opencode-go")
    Object.assign(env, {
      SECRETARY_CONTEXT_SAFETY_RATIO: "0.05",
      SECRETARY_MEMORY_UPDATE_TURNS: "8",
      SECRETARY_MEMORY_UPDATE_SECONDS: "60",
      SECRETARY_MEMORY_MIN_INTERVAL_SECONDS: "120",
      SECRETARY_ALIGNMENT_PERIOD_SECONDS: "120",
      SECRETARY_WORLD_PROFILE: "on",
      SECRETARY_WORLD_RECALL: "shadow",
    });
  for (const b of roles) {
    if (!/^(main|task|summary|extraction|alignment)$/.test(b.role))
      throw Error("S_ENV");
    const prefix = "SECRETARY_" + b.role.toUpperCase() + "_";
    env[prefix + "CONTEXT_WINDOW"] = String(b.effectiveWindow);
    env[prefix + "INPUT_TOKENS"] = String(b.inputTokens);
    env[prefix + "OUTPUT_TOKENS"] = String(b.outputTokens);
    const g = b.generation;
    const retry = b.role === "summary" || b.role === "alignment";
    if (
      !g ||
      !["low", "off"].includes(g.reasoning) ||
      !Number.isSafeInteger(g.requestOutputTokens) ||
      g.requestOutputTokens < 1 ||
      (retry
        ? g.retryRequestOutputTokens === undefined ||
          !Number.isSafeInteger(g.retryRequestOutputTokens) ||
          g.retryRequestOutputTokens < g.requestOutputTokens
        : g.retryRequestOutputTokens !== undefined)
    )
      throw Error("S_ENV");
    env[prefix + "REQUEST_OUTPUT_TOKENS"] = String(g.requestOutputTokens);
    env[prefix + "REASONING"] = g.reasoning;
    if (retry)
      env[prefix + "RETRY_REQUEST_OUTPUT_TOKENS"] = String(
        g.retryRequestOutputTokens,
      );
  }
  return env;
}

export function workerEnvironment(profile: Profile, received: unknown) {
  const env = budgetEnvironment(profile);
  if (
    Object.keys(env).length !== (env.SECRETARY_WORLD_PROFILE ? 39 : 32) ||
    !isDeepStrictEqual(received, env)
  )
    throw Error("S_ENV");
  return env;
}
