import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import {
  deploymentGuard,
  noLinks,
  read,
  readJSON,
  repository,
  requireThat,
  sha,
} from "../io.ts";
import { isolatedLima } from "../operator/prok-tunnel.ts";
import { execOnRuntimeHost, type ProkBotExecutorConfig } from "./guest.ts";
import {
  verifyProkBotRuntime,
  type ProkBotRuntimeVerification,
} from "./install.ts";

export type ProkBotVariant = "original" | "native-budget-v1";
const SCHEMA = "benchmark-prokbot-native-budget-v1";
const parentCache = "~/prokbot-cache";
const revisedCache = "~/prokbot-cache-native-budget-v1";
const install = path.join(
  os.userInfo().homedir,
  ".local/share/secretary-benchmark/issue122-native/prokbot",
);
const daemon = fileURLToPath(new URL("run_daemon.py", import.meta.url));

export interface NativeBudgetReceipt {
  variant: "native-budget-v1";
  manifestSha256: string;
  hostImageId: string;
  runtimeFilesSha256: string;
  maxOutputTokens: 4096;
}

export type RevisedVerification = Omit<ProkBotRuntimeVerification, "schema"> & {
  schema: typeof SCHEMA;
  parentHostImageId: string;
  diffSha256: string;
  runtimeFilesSha256: string;
};

// The route is configured in the Host. No proxy-side parameter substitution.
function approvedProfile(
  o: Parameters<typeof validateBudgetOptions>[0],
): boolean {
  const w = o.contextWindowTokens;
  const go = o.model === "deepseek-v4.1-flash" && o.observeCheckpoints === true;
  if (o.effort === "none")
    return (
      go &&
      typeof w === "number" &&
      Number.isSafeInteger(w) &&
      w >= 128000 &&
      w <= 1000000 &&
      o.summaryThresholdTokens === Math.floor((68 * w) / 100)
    );
  return (
    o.effort === "low" &&
    w === 100000 &&
    o.summaryThresholdTokens === 68000 &&
    (o.model === "deepseek-flash" || go)
  );
}

export function validateBudgetOptions(o: {
  prokbotVariant?: ProkBotVariant;
  maxOutputTokens?: number;
  manifestSha256?: string;
  observeCheckpoints?: boolean;
  measurement?: boolean;
  preVerifiedRuntime?: unknown;
  contextWindowTokens?: number;
  summaryThresholdTokens?: number;
  observeMemoryCompletion?: boolean;
  disableMultitask?: boolean;
  operatorOwner?: string;
  externalBrokerUrl?: string;
  model?: string;
  effort?: string;
}) {
  requireThat(
    o.observeCheckpoints === undefined ||
      (typeof o.observeCheckpoints === "boolean" &&
        (!o.observeCheckpoints || o.measurement === true)),
    "PROKBOT_NATIVE_CHECKPOINT_MODE",
  );
  if (
    o.model === "deepseek-v4.1-flash" &&
    o.observeCheckpoints &&
    (o.effort === "none" || (o.contextWindowTokens ?? 0) >= 128000)
  )
    requireThat(approvedProfile(o), "PROKBOT_NATIVE_INVALID_PROFILE");
  if (o.prokbotVariant === undefined || o.prokbotVariant === "original") {
    requireThat(
      o.maxOutputTokens === undefined && o.manifestSha256 === undefined,
      "PROKBOT_NATIVE_MIXED_VARIANT",
    );
    return;
  }
  requireThat(
    ![
      "max_tokens",
      "max_completion_tokens",
      "max_output_tokens",
      "maxTokens",
      "maxCompletionTokens",
    ].some((k) => Object.hasOwn(o, k)),
    "PROKBOT_NATIVE_CONFLICTING_BUDGET",
  );
  requireThat(
    o.prokbotVariant === "native-budget-v1" &&
      o.maxOutputTokens === 4096 &&
      typeof o.manifestSha256 === "string" &&
      /^[a-f0-9]{64}$/.test(o.manifestSha256) &&
      o.preVerifiedRuntime === undefined,
    "PROKBOT_NATIVE_INVALID_BUDGET",
  );
  requireThat(
    o.measurement === true &&
      o.observeMemoryCompletion === true &&
      o.disableMultitask === true &&
      o.operatorOwner &&
      approvedProfile(o) &&
      /^http:\/\/127\.0\.0\.1:\d{1,5}\/v1$/.test(o.externalBrokerUrl ?? ""),
    "PROKBOT_NATIVE_INVALID_PROFILE",
  );
}

function descriptor(revised: boolean) {
  const file = path.join(
    install,
    revised ? "native-budget-v1" : "",
    "runtime.json",
  );
  noLinks(file);
  const st = fs.statSync(file),
    dir = fs.statSync(path.dirname(file));
  requireThat(
    st.uid === process.getuid?.() &&
      dir.uid === st.uid &&
      (st.mode & 0o777) === 0o600 &&
      (dir.mode & 0o777) === 0o700,
    "PROKBOT_NATIVE_INSTALL_ACCESS",
  );
  const raw = readJSON(file);
  const {
    transport,
    limaInstance,
    limaHome,
    limactlPath,
    cacheDir,
    manifestSha256,
  } = raw;
  requireThat(
    Object.keys(raw).length === (revised ? 6 : 5) &&
      transport === "lima" &&
      limaInstance === "prok-b" &&
      typeof limaHome === "string" &&
      typeof limactlPath === "string" &&
      cacheDir === (revised ? revisedCache : parentCache) &&
      (revised
        ? typeof manifestSha256 === "string" &&
          /^[a-f0-9]{64}$/.test(manifestSha256)
        : manifestSha256 === undefined),
    "PROKBOT_NATIVE_INVALID_INSTALL",
  );
  noLinks(limaHome);
  noLinks(limactlPath);
  const home = fs.statSync(limaHome),
    control = fs.statSync(limactlPath);
  requireThat(
    home.uid === st.uid &&
      home.isDirectory() &&
      !(home.mode & 0o022) &&
      control.isFile() &&
      [st.uid, 0].includes(control.uid) &&
      !(control.mode & 0o022),
    "PROKBOT_NATIVE_UNSAFE_CONTROL",
  );
  const executor: ProkBotExecutorConfig = {
    mode: "lima",
    limaHome,
    limaInstance,
    limactlPath,
    cacheDir,
  };
  return { executor, manifestSha256 };
}

function inspect(variant: ProkBotVariant) {
  deploymentGuard(repository);
  requireThat(
    variant === "original" || variant === "native-budget-v1",
    "PROKBOT_NATIVE_INVALID_VARIANT",
  );
  const revised = variant === "native-budget-v1";
  const parent = descriptor(false);
  const { executor, manifestSha256: expected } = revised
    ? descriptor(true)
    : parent;
  requireThat(
    isDeepStrictEqual({ ...executor, cacheDir: parentCache }, parent.executor),
    "PROKBOT_NATIVE_VM_MISMATCH",
  );
  const { arch, version, imageDigests } = isolatedLima(executor);
  // Execute the same verifier as the guest daemon, directly from this checkout.
  // Only digests and the private manifest return; no patch, secrets or image bytes.
  const raw = execOnRuntimeHost(
    executor,
    "python3",
    ["-", "--verify-installation", variant],
    {
      input: read(daemon).toString("utf8"),
      timeoutMs: 60_000,
    },
  );
  const { manifest, manifestSha256, dockerIdentity } = JSON.parse(raw.stdout);
  requireThat(
    !revised || expected === manifestSha256,
    "PROKBOT_NATIVE_MANIFEST_DRIFT",
  );
  const verified = verifyProkBotRuntime(parent.executor, {
    cacheDir: parentCache,
  });
  const { verifiedAt, disk, ...stable } = verified;
  const images = manifest.images;
  requireThat(
    isDeepStrictEqual(
      { ...manifest.upstream, manifestVerified: true },
      verified.upstream,
    ) &&
      (revised
        ? manifest.schema === SCHEMA &&
          manifest.variant === variant &&
          manifest.parentHostImageId === verified.images.hostImageId &&
          images.hostImageId !== manifest.parentHostImageId &&
          isDeepStrictEqual(
            {
              ...images,
              hostTag: verified.images.hostTag,
              hostSizeBytes: verified.images.hostSizeBytes,
              hostImageId: verified.images.hostImageId,
            },
            verified.images,
          )
        : manifest.schema === verified.schema &&
          isDeepStrictEqual(images, verified.images)),
    "PROKBOT_NATIVE_PARENT_DRIFT",
  );
  const fingerprint = sha(
    JSON.stringify({
      variant,
      executor,
      arch,
      version,
      imageDigests,
      dockerIdentity,
      stable,
      control: sha(read(executor.limactlPath!)),
      manifestSha256,
      images,
    }),
  );
  return {
    verified,
    manifest,
    info: {
      executor,
      hostImageId: images.hostImageId as string,
      manifestSha256: manifestSha256 as string,
      fingerprint,
    },
  };
}

/** Verify both installations under the formal host lease, using only the
 * installation probes. Never return an executor or a launch manifest. */
export function inspectInstalledBuild(variant: ProkBotVariant) {
  requireThat(
    process.env.BENCHMARK_DISABLE_TARGET === "1" &&
      process.env.BENCHMARK_DISABLE_JUDGE === "1",
    "FORMAL_DOUBLE_DISABLE",
  );
  const { executor, hostImageId, manifestSha256, fingerprint } =
    inspect(variant).info;
  requireThat(
    executor.mode === "lima" &&
      /^sha256:[a-f0-9]{64}$/.test(hostImageId) &&
      [manifestSha256, fingerprint].every((h) => /^[a-f0-9]{64}$/.test(h)),
    "N_PROK_BUILD_INVALID",
  );
  return { variant, hostImageId, manifestSha256, fingerprint };
}

export function resolveProkBotRuntime(variant: ProkBotVariant) {
  requireThat(!process.env.BENCHMARK_DISABLE_TARGET, "N_TARGET_DISABLED");
  return inspect(variant).info;
}

export function verifyBudgetLaunch(
  executor: ProkBotExecutorConfig,
  expected: string,
): RevisedVerification {
  requireThat(!process.env.BENCHMARK_DISABLE_TARGET, "N_TARGET_DISABLED");
  const { verified, manifest, info } = inspect("native-budget-v1");
  requireThat(
    isDeepStrictEqual(executor, info.executor) &&
      expected === info.manifestSha256,
    "PROKBOT_NATIVE_FROZEN_DRIFT",
  );
  return {
    ...verified,
    schema: SCHEMA,
    images: manifest.images,
    cacheDir: manifest.cacheDir,
    manifestPath: path.posix.join(
      manifest.cacheDir,
      "prokbot-runtime-manifest.json",
    ),
    parentHostImageId: manifest.parentHostImageId,
    diffSha256: manifest.diffSha256,
    runtimeFilesSha256: manifest.runtimeFilesSha256,
  };
}
