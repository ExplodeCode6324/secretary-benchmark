import { isDeepStrictEqual as equal } from "node:util";
import { fileURLToPath } from "node:url";
import { read, requireThat as check, sha } from "../../../io.ts";
import { firstWindow, pairProfile } from "../../v3/pair.ts";
import { validateNative } from "../../v3/native/profile.ts";
import { resolveBuild, type Build } from "../../v3/native/variant.ts";
import { formalDigest, type FormalSpec } from "../contract.ts";
import type { Conditions } from "../schedule/batch.ts";

const inputs = [
  "index.ts",
  "settings.ts",
  "evidence.ts",
  "session.ts",
  "recovery.ts",
  "../resource.ts",
  "observations.ts",
  "origins.ts",
  "pages.ts",
  "../../v3/native/archives.ts",
  "../../v3/native/synthesis.ts",
  "../../v3/native/prokbot.ts",
  "../../v3/native/mcp.ts",
  "../../v3/native/variant.ts",
  "../../v3/pair.ts",
  "../../v3/runtime/reserve.ts",
  "../../v2/sandbox-ledger.ts",
  "../../v2/prokbot-adapter.ts",
  "../../v2/prokbot-mcp-server.mjs",
  "../../v2/routes.ts",
  "../../native-memory-progress.mjs",
  "../../../prokbot/runtime.ts",
  "../../../prokbot/run_daemon.py",
  "../../../prokbot/variant.ts",
];
function files() {
  return inputs.map((name) => [
    name,
    sha(read(fileURLToPath(new URL(name, import.meta.url)))),
  ]);
}
const loaded = files();
export function settingsForBuild(
  prokbotBuild: Build,
  window: number,
): Conditions["arms"]["prokbot"] {
  const profile = validateNative(
    pairProfile(
      "prokbot",
      window,
      prokbotBuild.variant === "original" ? undefined : prokbotBuild.variant,
    ),
  );
  check(equal(loaded, files()), "FORMAL_PROK_SOURCE_DRIFT");
  const tools = [
    "sandbox_mail",
    "sandbox_task_registry",
    "sandbox_resource_read",
  ];
  return {
    prokbotBuild,
    profile,
    tools,
    permissions: [
      "isolated",
      "lima-no-mounts",
      "native-approval",
      "multitask-disabled",
      "host-only-ledger",
      "resource-pages-v2",
    ],
    runtime: prokbotBuild.fingerprint,
    adapter: formalDigest({ loaded, tools }),
    initial: formalDigest({
      fresh: true,
      device: "headless-desktop",
      observer: "measurement",
      multitask: false,
    }),
    prompts: formalDigest({
      host: prokbotBuild.hostImageId,
      route: "prokbot.sendPrompt",
      profile,
      tools,
      loaded,
    }),
  };
}
/** Use on preparation and in current(), including every outbound verification. */
export function prokbotSettings(
  variant: Build["variant"] = "original",
  window: number = firstWindow,
) {
  return settingsForBuild(resolveBuild(variant).build, window);
}
export function verifySettings(s: FormalSpec) {
  const { plan: p, bindings: b } = s;
  check(
    p.arm === "prokbot" &&
      p.transport === "live" &&
      p.prokbotBuild &&
      !p.reset.maxCount &&
      p.taskMode === "default" &&
      (s.track === "private" || s.track === "diagnostic") &&
      ["window", "preflight", "formal"].includes(s.purpose),
    "FORMAL_PROK_SCOPE",
  );
  const expected = settingsForBuild(
    p.prokbotBuild,
    p.profile.roles[0].effectiveWindow,
  );
  check(
    equal(expected, {
      profile: p.profile,
      tools: p.tools,
      permissions: p.permissions,
      prokbotBuild: p.prokbotBuild,
      runtime: p.hashes.runtime,
      adapter: p.hashes.adapter,
      initial: b.initial,
      prompts: b.prompts,
    }),
    "FORMAL_PROK_SETTINGS",
  );
}
