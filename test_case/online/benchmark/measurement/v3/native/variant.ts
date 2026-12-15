import { requireThat } from "../../../io.ts";
import type { ProkBotExecutorConfig } from "../../../prokbot/guest.ts";
import type { ScriptRequest } from "../runtime/script.ts";
import type { Plan, Profile } from "../contract.ts";

import { resolveProkBotRuntime as installed } from "../../../prokbot/variant.ts";

export type Build = NonNullable<Plan["prokbotBuild"]>;
export type Resolver = (
  variant: Build["variant"],
) => Omit<Build, "variant"> & { executor: ProkBotExecutorConfig };

export function resolveBuild(
  variant: Build["variant"],
  resolve: Resolver = installed,
) {
  const { executor, hostImageId, manifestSha256, fingerprint } =
    resolve(variant);
  requireThat(
    executor.mode === "lima" &&
      /^sha256:[a-f0-9]{64}$/.test(hostImageId) &&
      [manifestSha256, fingerprint].every((h) => /^[a-f0-9]{64}$/.test(h)),
    "N_PROK_BUILD_INVALID",
  );
  return {
    executor,
    build: { variant, hostImageId, manifestSha256, fingerprint },
  };
}

export function workEffort(profile?: Profile) {
  return profile?.workPolicy === "off-v1" ? "none" : "low";
}

/** The classifier is the sole native low-effort path. A tool-name match
 * alone cannot authorize the exception on a chat or summary request. */
export function nativeThinking(p: Profile, req: ScriptRequest) {
  const { body, kind, tools, role, stream, messages } = req;
  const low =
    body.reasoning_effort === "low" &&
    (body.thinking as { type?: string })?.type === "enabled";
  if (p.workPolicy !== "off-v1") return low;
  if (kind !== "auto_review")
    return (
      body.reasoning_effort === "none" &&
      (body.thinking as { type?: string })?.type === "disabled"
    );
  let action;
  try {
    action = JSON.parse(req.lastUser)?.proposed_tool_call?.action;
  } catch {
    return false;
  }
  return (
    low &&
    !stream &&
    role === "helper" &&
    tools.length === 1 &&
    /^classify_(sand_)?auto_review_action$/.test(tools[0].name) &&
    messages.at(-1)?.role === "user" &&
    typeof action === "string" &&
    !!action.trim()
  );
}

export function checkReadback(
  build: Build,
  receipt: any,
  reboot = false,
  profile?: Profile,
) {
  const settings = reboot ? receipt.operatorContext : receipt.operatorSettings;
  const revised = build.variant === "native-budget-v1";
  const b = receipt.nativeBudget;
  const main = profile?.roles.find((b) => b.role === "main");
  const model = main?.model ?? "deepseek-flash";
  requireThat(
    settings?.contextWindowTokens === (main?.effectiveWindow ?? 100000) &&
      settings.summaryThresholdTokens ===
        (profile?.summaryThreshold ?? 68000) &&
      (model !== "deepseek-v4.1-flash" ||
        (settings.model === model &&
          settings.route?.effort === workEffort(profile) &&
          settings.route?.fallbacks === 0 &&
          settings.route?.adaptiveClassifier === false)) &&
      settings.sandMultitask === "0" &&
      (reboot ||
        (receipt.runtime?.images?.hostImageId === build.hostImageId &&
          settings.route?.effort === workEffort(profile) &&
          settings.route?.fallbacks === 0 &&
          settings.route?.adaptiveClassifier === false &&
          receipt.routeMetadata?.model === model &&
          receipt.routeMetadata?.brokerMode === "external")) &&
      (revised
        ? settings.maxOutputTokens === 4096 &&
          b?.maxOutputTokens === 4096 &&
          b.variant === build.variant &&
          b.hostImageId === build.hostImageId &&
          b.manifestSha256 === build.manifestSha256 &&
          /^[a-f0-9]{64}$/.test(b.runtimeFilesSha256)
        : !b && settings.maxOutputTokens === undefined),
    "N_PROK_BUILD_DRIFT",
  );
}
