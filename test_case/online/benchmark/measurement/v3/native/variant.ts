import { requireThat } from "../../../io.ts";
import type { ProkBotExecutorConfig } from "../../../prokbot/guest.ts";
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
          settings.route?.effort === "low" &&
          settings.route?.fallbacks === 0 &&
          settings.route?.adaptiveClassifier === false)) &&
      settings.sandMultitask === "0" &&
      (reboot ||
        (receipt.runtime?.images?.hostImageId === build.hostImageId &&
          settings.route?.effort === "low" &&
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
