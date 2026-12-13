import { requireThat } from "../../../io.ts";
import type { ProkBotExecutorConfig } from "../../../prokbot/guest.ts";
import type { Plan } from "../contract.ts";

export type Build = NonNullable<Plan["prokbotBuild"]>;
export type Resolver = (
  variant: Build["variant"],
) => Omit<Build, "variant"> & { executor: ProkBotExecutorConfig };

// X3 replaces this fail-closed binding with X1's verified resolver. No legacy fallback.
const installed: Resolver = () => {
  throw Error("N_PROK_VARIANT_UNAVAILABLE");
};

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

export function checkReadback(build: Build, receipt: any, reboot = false) {
  const settings = reboot ? receipt.operatorContext : receipt.operatorSettings;
  const revised = build.variant === "native-budget-v1";
  const b = receipt.nativeBudget;
  requireThat(
    settings?.contextWindowTokens === 100000 &&
      settings.summaryThresholdTokens === 68000 &&
      settings.sandMultitask === "0" &&
      (reboot ||
        (receipt.runtime?.images?.hostImageId === build.hostImageId &&
          settings.route?.effort === "low" &&
          settings.route?.fallbacks === 0 &&
          settings.route?.adaptiveClassifier === false &&
          receipt.routeMetadata?.model === "deepseek-flash" &&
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
