import { isDeepStrictEqual } from "node:util";
import type { Profile } from "../contract.ts";

export const rolePolicy = "request-local-tokenizer-v3";

// The worker can load this one projection without mounting host-only code.
export function budgetEnvironment(input: Profile): Record<string, string> {
  const { secretary: c, roles } = input;
  if (!c || input.arm !== "secretary") throw Error("V3_EXPECTED_SECRETARY");
  const main = roles.find((b) => b.role === "main")!;
  const env: Record<string, string> = {
    SECRETARY_MAX_OUTPUT_TOKENS: String(c.maxOutputTokens),
    SECRETARY_COMPACTION_OUTPUT_TOKENS: String(c.summaryOutputTokens),
    SECRETARY_COMPACTION_RETRY_OUTPUT_TOKENS: String(c.summaryRetryTokens),
    SECRETARY_COMPACTION_TARGET: String(c.target),
    SECRETARY_COMPACTION_THRESHOLD: String(c.normal),
    SECRETARY_COMPACTION_FORCED_THRESHOLD: String(c.forced),
    SECRETARY_CONTEXT_SAFETY_TOKENS: String(main.safetyTokens),
    SECRETARY_TOOL_GROWTH_RESERVE: String(main.toolReserve),
  };
  for (const b of roles) {
    if (!/^(main|task|summary|extraction|alignment)$/.test(b.role))
      throw Error("S_ENV");
    const prefix = "SECRETARY_" + b.role.toUpperCase() + "_";
    env[prefix + "CONTEXT_WINDOW"] = String(b.effectiveWindow);
    env[prefix + "INPUT_TOKENS"] = String(b.inputTokens);
    env[prefix + "OUTPUT_TOKENS"] = String(b.outputTokens);
    const g = b.generation;
    if (input.policyVersion === rolePolicy) {
      if (!g || !["low", "off"].includes(g.reasoning)) throw Error("S_ENV");
      env[prefix + "REQUEST_OUTPUT_TOKENS"] = String(g.requestOutputTokens);
      env[prefix + "REASONING"] = g.reasoning;
      if (b.role === "summary" || b.role === "alignment")
        env[prefix + "RETRY_REQUEST_OUTPUT_TOKENS"] = String(
          g.retryRequestOutputTokens,
        );
    }
  }
  return env;
}

export function workerEnvironment(profile: Profile, received: unknown) {
  const env = budgetEnvironment(profile);
  const size = profile.policyVersion === rolePolicy ? 35 : 23;
  if (Object.keys(env).length !== size || !isDeepStrictEqual(received, env))
    throw Error("S_ENV");
  return env;
}
