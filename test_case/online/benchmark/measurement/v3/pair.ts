/** #8 private pair settings. The model route describes the local script's
 * expected wire identity. A provider receipt requires a separate W run. */
import { requireThat } from "../../io.ts";
import {
  candidates,
  type Arm,
  type Profile,
  type RoleBudget,
} from "./contract.ts";
import { rolePolicy } from "./secretary/environment.ts";

export const priorPairPolicy = "issue8-private-pair-v1";
export const pairPolicy = "issue8-private-pair-v2";
export const windowVersion = "issue8-private-window-v4";
export const opportunityPolicy = "issue8-native-recovery-v1";
export const workPolicy = "off-v1";
export const approvalPolicy = "native-auto-review-low-v1";
export const firstWindow = 128000;
export function isP4Window(w: number) {
  return Number.isSafeInteger(w) && w >= firstWindow && w <= 1_000_000;
}
export const prokbotThreshold = (window: number = firstWindow) =>
  Math.floor((68 * window) / 100);
export const isPair = (policy: unknown) =>
  policy === pairPolicy || policy === priorPairPolicy;

export function pairProfile(
  arm: Arm,
  window: number = firstWindow,
  variant?: Profile["prokbotVariant"],
): Profile {
  // Historical profiles are reconstructed only by the sealed readers.
  const p4 = isP4Window(window);
  requireThat(
    (arm === "secretary" || arm === "prokbot") &&
      (p4 || candidates.some((n) => n === window)) &&
      (!variant ||
        (arm === "prokbot" &&
          (p4 || window === 100000) &&
          variant === "native-budget-v1")),
    "RB_PAIR_SCOPE",
  );
  const core = arm === "secretary";
  const role = (
    role: RoleBudget["role"],
    inputSource: string,
    initial: number,
    retry?: number,
  ): RoleBudget => ({
    role,
    inputSource,
    provider: "opencode-go",
    model: "deepseek-v4.1-flash",
    servedModel: "deepseek-v4.1-flash",
    catalogWindow: 1000000,
    catalogOutput: 384000,
    effectiveWindow: window,
    inputTokens: window,
    outputTokens: retry ?? initial,
    ...(core
      ? {
          generation: {
            reasoning:
              p4 || role === "alignment" ? ("off" as const) : ("low" as const),
            requestOutputTokens: initial,
            ...(retry ? { retryRequestOutputTokens: retry } : {}),
          },
        }
      : {}),
    toolReserve: core ? 4096 : 0,
    worldReserve: core && role === "main" ? 6144 : 0,
    safetyTokens: core ? Math.max(2048, Math.ceil(window / 20)) : 0,
  });
  const source = "Core projected source";
  return {
    arm,
    mode: "experimental",
    ...(p4 ? { workPolicy } : {}),
    ...(variant ? { prokbotVariant: variant } : {}),
    ...(core
      ? {
          policyVersion: rolePolicy,
          secretary: { target: 0.3, normal: 0.6, forced: 0.8 },
          roles: [
            role("main", "session", 8192),
            role("task", "assignment", 4096),
            role("summary", source, 8192, window === 32768 ? 15360 : 16384),
            role("extraction", source, 4096),
            role("alignment", source, 4096, 8192),
          ],
        }
      : {
          policyVersion: "native-v3.1",
          summaryThreshold: p4
            ? prokbotThreshold(window)
            : window === 100000
              ? 68000
              : window === 64000
                ? 51000
                : 24000,
          roles: [
            role("main", "session", 4096),
            role("summary", "native compaction", 4096),
            role("extraction", "native memory synthesis", 4096),
            role("helper", "native review", 16000),
          ],
        }),
  };
}
