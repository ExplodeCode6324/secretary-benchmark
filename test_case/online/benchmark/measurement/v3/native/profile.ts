import os from "node:os";
import path from "node:path";
import { noLinks, read, readJSON, requireThat, sha } from "../../../io.ts";
import { runtimeDirForPrefix, verifyPiRuntime } from "../../../pi/install.ts";
import { verifyProkBotRuntime } from "../../../prokbot/install.ts";
import type { ProkBotExecutorConfig } from "../../../prokbot/guest.ts";
import { prokGoReviewPin } from "../../../operator/prok-go-review.ts";
import { isolatedLima } from "../../../operator/prok-tunnel.ts";
import { resolveNativeCapacity } from "../../v2/capacity.ts";
import { isDeepStrictEqual } from "node:util";
import { pairProfile } from "../pair.ts";
import { validateProfile, usableInput, type WindowCheck } from "../config.ts";
import type { Profile, Role, RoleBudget } from "../contract.ts";
import type { WireCapture } from "../runtime/index.ts";

export type Native = "pi" | "prokbot";
const prefix = path.join(
  os.userInfo().homedir,
  ".local/share/secretary-benchmark/issue122-native",
);
export function piRuntime() {
  const dir = runtimeDirForPrefix(path.join(prefix, "pi"));
  noLinks(dir);
  return verifyPiRuntime(dir);
}
export function executor(): ProkBotExecutorConfig {
  // Use only the dedicated deployment's private descriptor. No implicit env or local Docker fallback.
  const file = path.join(prefix, "prokbot/runtime.json");
  const { transport, limaInstance, limaHome, limactlPath, cacheDir } =
    readJSON(file);
  requireThat(
    transport === "lima" &&
      /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(limaInstance) &&
      typeof limaHome === "string" &&
      typeof limactlPath === "string",
    "N_VM_REQUIRED",
  );
  noLinks(limaHome);
  noLinks(limactlPath);
  return { mode: "lima", limaInstance, limaHome, limactlPath, cacheDir };
}
/** Stable part of a verified native installation, excluding clocks and free space. */
export function nativeRuntime(arm: Native) {
  requireThat(!process.env.BENCHMARK_DISABLE_TARGET, "N_TARGET_DISABLED");
  if (arm === "pi") return sha(JSON.stringify(piRuntime().manifest));
  const e = executor();
  const { arch, version, imageDigests } = isolatedLima(e);
  const { schema, upstream, images, docker } = verifyProkBotRuntime(e, {
    cacheDir: e.cacheDir,
  });
  return sha(
    JSON.stringify({
      e,
      control: sha(read(e.limactlPath!)),
      arch,
      version,
      imageDigests,
      schema,
      upstream,
      images,
      docker,
    }),
  );
}

const roles: Record<Native, Role[]> = {
  pi: ["main", "helper", "summary"],
  prokbot: ["main", "summary", "extraction", "helper"],
};
const inputs: Partial<Record<Role, string>> = {
  main: "session",
  helper: "native review",
  summary: "native compaction",
  extraction: "native memory synthesis",
};
export function nativeProfile(
  arm: Native,
  window = 32768,
  mode: Profile["mode"] = "experimental",
): Profile {
  const stock = arm === "pi" && mode === "native";
  const output = stock ? 384000 : 4096;
  const summaryThreshold = stock ? window - 16384 : window - 8768;
  return validateNative({
    arm,
    mode,
    policyVersion: "native-v3.1",
    summaryThreshold,
    roles: roles[arm].map((role) => ({
      role,
      provider: "deepseek",
      model: "deepseek-flash",
      servedModel: "deepseek-flash",
      inputSource: inputs[role]!,
      catalogWindow: 1000000,
      catalogOutput: 384000,
      effectiveWindow: window,
      inputTokens: window,
      outputTokens:
        arm === "prokbot" && role === "helper"
          ? prokGoReviewPin.maxTokens
          : output,
      toolReserve: 0,
      safetyTokens: arm === "pi" ? 4096 : 0,
      worldReserve: 0,
    })),
  });
}

export function validateNative(input: Profile) {
  const p = validateProfile(input);
  requireThat(
    p.arm !== "secretary" && p.policyVersion === "native-v3.1",
    "N_POLICY",
  );
  const arm = p.arm;
  const b = p.roles.find((r) => r.role === "main")!;
  requireThat(
    ["deepseek", "opencode-go"].includes(b.provider) &&
      /^[a-z0-9._-]+$/.test(b.model),
    "N_MODEL",
  );
  if (arm === "prokbot" && b.provider === "opencode-go")
    requireThat(
      isDeepStrictEqual(
        p,
        pairProfile(arm, b.effectiveWindow, p.prokbotVariant),
      ),
      "N_GO_PROFILE_DRIFT",
    );
  const { capacity } = resolveNativeCapacity({
    provider: b.provider,
    model: b.model,
    endpoint: "http://127.0.0.1/v1",
  });
  requireThat(
    !capacity.source.includes("template") &&
      capacity.contextWindow === b.catalogWindow &&
      capacity.maxTokens === b.catalogOutput,
    "N_CATALOG_DRIFT",
  );
  requireThat(
    p.roles.length === roles[arm].length &&
      p.roles.every(
        (r) =>
          roles[arm].includes(r.role) &&
          r.provider === b.provider &&
          r.model === b.model &&
          r.servedModel === b.servedModel &&
          r.catalogWindow === b.catalogWindow &&
          r.catalogOutput === b.catalogOutput &&
          r.inputSource === inputs[r.role] &&
          r.effectiveWindow === b.effectiveWindow &&
          r.inputTokens === b.effectiveWindow &&
          r.outputTokens ===
            (arm === "prokbot" && r.role === "helper"
              ? prokGoReviewPin.maxTokens
              : b.outputTokens) &&
          r.toolReserve === 0 &&
          r.safetyTokens === (arm === "pi" ? 4096 : 0),
      ),
    "N_UNSUPPORTED_ROLE_OVERRIDE",
  );
  if (p.mode === "native") {
    requireThat(
      arm === "pi"
        ? b.effectiveWindow === b.catalogWindow &&
            b.outputTokens === b.catalogOutput &&
            p.summaryThreshold === b.catalogWindow - 16384
        : b.effectiveWindow === 32768 && p.summaryThreshold === 24000,
      "N_NATIVE_DRIFT",
    );
  } else
    requireThat(
      p.summaryThreshold! <= usableInput(b),
      "N_THRESHOLD_EXCEEDS_INPUT",
    );
  return p;
}

export type Budget = RoleBudget & {
  summaryThreshold: number;
  settingsSource: string;
  usable: number;
  requests: {
    seq: number;
    status: string;
    maxTokens: number | null;
    prompt: number | null;
  }[];
};
export function readBudget(profile: Profile, wire: WireCapture[]): Budget[] {
  // Host exposes one route, with no per-role output setting. A missing wire cap is never a successful check.
  return profile.roles.map((b) => ({
    ...b,
    summaryThreshold: profile.summaryThreshold!,
    usable: usableInput(b),
    settingsSource:
      profile.arm === "pi" ? "pi.get_state+settings" : "Host.operatorSettings",
    requests: wire
      .filter((w) => w.role === b.role)
      .map((w) => {
        const prompt = Number(w.usage?.prompt_tokens) || null;
        const maxTokens = w.maxTokens ?? null;
        const exceeds =
          (maxTokens !== null && maxTokens > b.outputTokens) ||
          (prompt !== null &&
            prompt > usableInput(b, maxTokens ?? b.outputTokens));
        return {
          seq: w.seq,
          status: exceeds ? "EXCEEDED" : (w.budget?.status ?? "UNOBSERVED"),
          maxTokens,
          prompt,
        };
      }),
  }));
}
export function windowCheck(
  profile: Profile,
  wire: WireCapture[],
): WindowCheck {
  const p = validateNative(profile);
  const b = readBudget(p, wire);
  const rows = b.flatMap((r) => r.requests);
  const base = { arm: p.arm, window: b[0].effectiveWindow };
  if (
    rows.some((r) => r.status === "EXCEEDED") ||
    wire.some((w) => w.error === "V3_SCRIPT_BUDGET_EXCEEDED")
  )
    return { ...base, status: "REJECTED", reason: "N_REQUEST_EXCEEDED" };
  if (
    !wire.some((w) => w.role === "main" && w.kind !== "model_test") ||
    !wire.some((w) => w.role === (p.arm === "pi" ? "helper" : "summary")) ||
    rows.length !== wire.length ||
    rows.some((r) => r.status !== "WITHIN_SCRIPTED") ||
    wire.some((w) => !w.complete || w.error)
  )
    return {
      ...base,
      status: "UNKNOWN",
      reason: "N_REQUEST_OR_CAP_UNOBSERVED",
    };
  return { ...base, status: "FEASIBLE", reason: "N_OBSERVED_SCRIPTED_ROLES" };
}
