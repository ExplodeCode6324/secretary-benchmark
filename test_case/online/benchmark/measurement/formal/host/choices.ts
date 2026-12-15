import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import { formalDigest } from "../contract.ts";
import type { Conditions } from "../schedule/index.ts";
import { selected } from "./core.ts";
import { prokbotSettings } from "../prokbot/settings.ts";
import type { Variant } from "./work.ts";

export const switchRule = {
  revision: "issue8-p7-switch-v1",
  window: selected.window,
  original: "KEEP_IF_COMPLETE",
  rejection: "FORMAL_CAP_UNKNOWN",
  sends: 0,
  switchTo: "native-budget-v1",
  domain: "NEW",
  work: 4096,
  approval: 16000,
} as const;
export function freezeChoices(
  read: (v: Variant) => Conditions["arms"]["prokbot"] = (v) =>
    prokbotSettings(v, selected.window),
) {
  const original = read("original"),
    revised = read("native-budget-v1");
  check(
    original.prokbotBuild?.variant === "original" &&
      revised.prokbotBuild?.variant === "native-budget-v1" &&
      original.runtime !== revised.runtime &&
      [original, revised].every(
        (a) =>
          a.runtime === a.prokbotBuild?.fingerprint &&
          a.profile.roles[0].effectiveWindow === selected.window,
      ),
    "FORMAL_VARIANT_DRIFT",
  );
  const choices = { original, "native-budget-v1": revised, rule: switchRule };
  return { ...choices, digest: formalDigest(choices) };
}
export type Choices = ReturnType<typeof freezeChoices>;
export function verifyChoice(
  choices: Choices,
  variant: Variant,
  p: Conditions["arms"]["prokbot"],
) {
  check(
    equal(
      choices,
      freezeChoices((v) => choices[v]),
    ) && equal(p, choices[variant]),
    "FORMAL_VARIANT_DRIFT",
  );
}

export function checkDigest(
  choices: Choices,
  config: Pick<import("./store.ts").Config, "choiceDigest" | "route">,
) {
  check(
    (config.route.kind === "fixture" && config.choiceDigest === undefined) ||
      config.choiceDigest === choices.digest,
    "FORMAL_VARIANT_DIGEST",
  );
}
