import { createHash } from "node:crypto";
import { requireThat } from "../io.ts";

export const PROKBOT_RUNTIME_SCHEMA = "benchmark-prokbot-runtime-v1";

/** Docker ownership labels stamped on every resource created by a Package B run. */
export const PROKBOT_LABEL_MANAGED = "io.secretary.benchmark.managed";
export const PROKBOT_LABEL_PROJECT = "io.secretary.benchmark.project";
export const PROKBOT_LABEL_OWNER = "io.secretary.benchmark.owner";
export const PROKBOT_LABEL_RETAINED = "io.secretary.benchmark.retained";

export function assertOwnerTokenSafe(ownerToken: string): string {
  requireThat(
    typeof ownerToken === "string" && /^[0-9a-f]{16,64}$/.test(ownerToken),
    `PROKBOT_INVALID_OWNER_TOKEN: expected 16-64 lowercase hex characters`,
  );
  return ownerToken;
}

/** Explicit broker routing mode: "external" (measured/C-bridged default) vs "offline_fixture" (explicit synthetic mock). */
export type ProkBotBrokerMode = "external" | "offline_fixture";

export interface ProkBotRouteMetadata {
  brokerMode: ProkBotBrokerMode;
  brokerOrigin: string | null;
  brokerBasePath: string | null;
  model: string;
  effort: string;
  capabilityPresent: boolean;
  capabilitySha256Prefix: string | null;
  externalReceiptVisibility: "controller-broker-owned" | "local-fixture-broker";
}

export function validateBrokerRouteConfig(params: {
  brokerMode?: unknown;
  externalBrokerUrl?: unknown;
  externalBrokerCapability?: unknown;
  faultMode?: unknown;
  model?: string;
  effort?: string;
}): {
  brokerMode: ProkBotBrokerMode;
  externalBrokerUrl?: string;
  externalBrokerCapability?: string;
  routeMetadata: ProkBotRouteMetadata;
} {
  const modeRaw = params.brokerMode === undefined ? "external" : params.brokerMode;
  requireThat(
    modeRaw === "external" || modeRaw === "offline_fixture",
    `PROKBOT_INVALID_BROKER_MODE: expected "external" or "offline_fixture", got ${String(modeRaw)}`,
  );
  const brokerMode: ProkBotBrokerMode = modeRaw;
  const model = params.model ?? PROKBOT_DEFAULT_MODEL_ID;
  const effort = params.effort ?? PROKBOT_DEFAULT_EFFORT;

  if (brokerMode === "external") {
    requireThat(
      params.faultMode === undefined || params.faultMode === null,
      "PROKBOT_FAULT_MODE_FORBIDDEN_IN_EXTERNAL_MODE",
    );
    requireThat(
      typeof params.externalBrokerUrl === "string" && params.externalBrokerUrl.trim().length > 0,
      "PROKBOT_EXTERNAL_BROKER_URL_REQUIRED: brokerMode=\"external\" requires an explicit HTTP(S) externalBrokerUrl/gateway (no silent fallback to offline mock)",
    );
    const rawUrl = params.externalBrokerUrl.trim();
    requireThat(
      rawUrl.length <= 2048 && !/[\r\n\0\s]/.test(rawUrl),
      "PROKBOT_EXTERNAL_BROKER_URL_INVALID: URL contains control characters or whitespace",
    );
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw Error(`PROKBOT_EXTERNAL_BROKER_URL_INVALID: unparseable URL (${rawUrl.slice(0, 120)})`);
    }
    requireThat(
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        Boolean(parsed.hostname) &&
        !parsed.username &&
        !parsed.password &&
        !parsed.search &&
        !parsed.hash,
      "PROKBOT_EXTERNAL_BROKER_URL_INVALID: must be http(s)://host[:port][/path] without credentials, query, or fragment",
    );
    requireThat(
      typeof params.externalBrokerCapability === "string" &&
        params.externalBrokerCapability.trim().length >= 8 &&
        params.externalBrokerCapability.length <= 4096 &&
        !/[\s\r\n\0]/.test(params.externalBrokerCapability),
      "PROKBOT_EXTERNAL_BROKER_CAPABILITY_REQUIRED: brokerMode=\"external\" requires an opaque non-empty capability token (>= 8 chars, no whitespace)",
    );
    const normalizedUrl = parsed.href.replace(/\/+$/, "");
    const capability = params.externalBrokerCapability;
    const capHashPrefix = createHash("sha256").update(capability).digest("hex").slice(0, 12);
    return {
      brokerMode,
      externalBrokerUrl: normalizedUrl,
      externalBrokerCapability: capability,
      routeMetadata: {
        brokerMode,
        brokerOrigin: parsed.origin,
        brokerBasePath: parsed.pathname.replace(/\/+$/, "") || "/",
        model,
        effort,
        capabilityPresent: true,
        capabilitySha256Prefix: capHashPrefix,
        externalReceiptVisibility: "controller-broker-owned",
      },
    };
  }

  // Explicit offline_fixture mode
  requireThat(
    params.externalBrokerUrl === undefined || params.externalBrokerUrl === null || params.externalBrokerUrl === "",
    "PROKBOT_CONFLICTING_BROKER_MODE: cannot pass externalBrokerUrl when brokerMode=\"offline_fixture\"",
  );
  requireThat(
    params.externalBrokerCapability === undefined ||
      params.externalBrokerCapability === null ||
      params.externalBrokerCapability === "",
    "PROKBOT_CONFLICTING_BROKER_MODE: cannot pass externalBrokerCapability when brokerMode=\"offline_fixture\"",
  );
  return {
    brokerMode,
    routeMetadata: {
      brokerMode,
      brokerOrigin: null,
      brokerBasePath: "/v1",
      model,
      effort,
      capabilityPresent: true,
      capabilitySha256Prefix: null,
      externalReceiptVisibility: "local-fixture-broker",
    },
  };
}

/** Pinned public upstream ProkBot repository and commit (noncommercial research use only; never redistribute upstream payloads). */
export const PROKBOT_UPSTREAM_REPO = "https://github.com/aha-duoduoduo/ProkBot";
export const PROKBOT_UPSTREAM_COMMIT = "8c358bbc8922143f108d21d7a55dc94c40134ad1";
export const PROKBOT_UPSTREAM_COMMIT_SHORT = "8c358bbc";
export const PROKBOT_UPSTREAM_LICENSE = "LicenseRef-ProkBot-Noncommercial-1.0";

/** Pinned original Host bundle from upstream recipes/host/manifest.json. */
export const PROKBOT_HOST_ARCHIVE_VERSION = "d0a4baa";
export const PROKBOT_HOST_ARCHIVE_URL =
  "https://public-asphr-vm-daemon-bucket.s3.us-east-1.amazonaws.com/sand-host-bundle/sand-host-bundle-d0a4baa.tgz";
export const PROKBOT_HOST_ARCHIVE_SHA256 =
  "b03894dc9a29eadc6ee1b7265424fe5695d77c5af0cdc022f27338cd69f73d0f";
export const PROKBOT_HOST_SOURCE_SHA256: Readonly<Record<string, string>> = Object.freeze({
  "host-main.cjs": "d7ffb02b831337f6e4618a2604fb6ecd00a7f75f4c4bf96f5075f54d473b7f67",
  "agent-isolation/agent-store-worker.cjs":
    "868572888c71b317c7878b5efc81b029aa99192e3bef7402591759388a6bcf3c",
});

/** Pinned amd64 Linux execution image from upstream recipes/host/manifest.json. */
export const PROKBOT_BOX_REPOSITORY = "public.ecr.aws/k0i0n2g5/cursorenvironments/universal";
export const PROKBOT_BOX_PLATFORM = "linux/amd64";
export const PROKBOT_BOX_REVISION = "9d2ac1b";
export const PROKBOT_BOX_MANIFEST_DIGEST =
  "sha256:73c04dc8722de013fb2ad99366171e3a4c7379f1253d127348a5047d13f0ed41";
export const PROKBOT_BOX_CONFIG_DIGEST =
  "sha256:1bdd316ac812b6647fe1163e97f200b99edb155b97d927727e85dc0c5ea3cd6f";
export const PROKBOT_BOX_ALLOWED_IDENTITIES: ReadonlySet<string> = new Set([
  PROKBOT_BOX_MANIFEST_DIGEST,
  PROKBOT_BOX_CONFIG_DIGEST,
]);
export const PROKBOT_BOX_LOCAL_TAG = "grokbot-box-input:9d2ac1b";
export const PROKBOT_HOST_IMAGE_TAG = `grokbot-host:${PROKBOT_UPSTREAM_COMMIT_SHORT}-${PROKBOT_HOST_ARCHIVE_VERSION}`;

/** Official Docker Library mirror fallback for unpinned build base images when Docker Hub is unreachable. */
export const PROKBOT_BASE_IMAGES = Object.freeze({
  busybox: {
    tag: "busybox:1.37",
    platform: "linux/amd64",
    officialMirror: "public.ecr.aws/docker/library/busybox:1.37",
  },
  nodeBookwormSlim: {
    tag: "node:22-bookworm-slim",
    officialMirror: "public.ecr.aws/docker/library/node:22-bookworm-slim",
  },
});

/** Minimum Docker Engine, API, and Compose versions required for safe volume subpath mounts (compose.memory.yaml). */
export const PROKBOT_MIN_DOCKER_ENGINE = [26, 0, 0] as const;
export const PROKBOT_MIN_DOCKER_API = [1, 45, 0] as const;
export const PROKBOT_MIN_COMPOSE = [2, 26, 0] as const;

/** Disk space safety floors inside the dedicated Linux VM (32 GiB thin disk). */
export const PROKBOT_MIN_FREE_DISK_BYTES_WITH_BOX_CACHED = 4 * 1024 * 1024 * 1024;
export const PROKBOT_MIN_FREE_DISK_BYTES_FOR_BUILD = 6 * 1024 * 1024 * 1024;
export const PROKBOT_MIN_FREE_DISK_BYTES_FOR_BOX_PULL = 14 * 1024 * 1024 * 1024;

/** Scoped read-only Host-data subpaths exposed to the amd64 executor (matching upstream release/compose.memory.yaml). */
export const PROKBOT_SCOPED_MEMORY_SUBPATHS = Object.freeze([
  {
    tree: "agents",
    subpath: "runtime/host-data/agents",
    target: "/data/runtime/host-data/agents",
  },
  {
    tree: "user-memory",
    subpath: "runtime/host-data/user-memory",
    target: "/data/runtime/host-data/user-memory",
  },
  {
    tree: "workflows",
    subpath: "runtime/host-data/workflows",
    target: "/data/runtime/host-data/workflows",
  },
  {
    tree: "plugins",
    subpath: "runtime/host-data/plugins",
    target: "/data/runtime/host-data/plugins",
  },
  {
    tree: "managed-skills",
    subpath: "runtime/host-data/managed-skills",
    target: "/data/runtime/host-data/managed-skills",
  },
] as const);

/**
 * Frozen benchmark harness settings applied via PUT /admin/api/harness.
 * Non-default: dreaming=true; external browser, forms, login import, passkeys, Mac control, and teach disabled.
 */
export const PROKBOT_FROZEN_HARNESS_SETTINGS = Object.freeze({
  dreaming: true,
  browserUse: false,
  userForm: false,
  browserLoginImport: false,
  passkeys: false,
  macComputer: false,
  teachTask: false,
});

export const PROKBOT_DEFAULT_MODEL_ID = "deepseek-flash";
export const PROKBOT_DEFAULT_EFFORT = "low";
export const PROKBOT_SUPPORTED_EFFORTS = ["none", "low", "high", "max"] as const;
export const PROKBOT_DEFAULT_CONTEXT_WINDOW = 32768;
export const PROKBOT_DEFAULT_SUMMARY_THRESHOLD = 24000;
export const PROKBOT_DEFAULT_MAX_OUTPUT_TOKENS = 4096;
export const PROKBOT_DEFAULT_TZ = "UTC";
export const PROKBOT_CLIENT_DEVICE_NAME = "secretary-benchmark-headless-desktop";
export const PROKBOT_CLIENT_PLATFORM = "desktop";

/**
 * Budget & wait bounds per approved Issue #122 plan.
 * Unused role slots never authorize exceeding the per-event or per-run ceiling.
 */
export const PROKBOT_SMOKE_CALL_CEILING = 12;
export const PROKBOT_FORMAL_CALLS_PER_EVENT = 8;
export const PROKBOT_FORMAL_TOTAL_CALLS = 48;
export const PROKBOT_SINGLE_SEND_TIMEOUT_MS = 900_000;
export const PROKBOT_MAINTENANCE_BOUNDARY_TIMEOUT_MS = 900_000;
export const PROKBOT_RUN_DEADLINE_MS = 5_400_000;

/**
 * Declared pre-smoke 8-slot formal event-4 allocation across native roles.
 * Total allocated = 8 (equals event-4 ceiling; no pooling across events).
 */
export const PROKBOT_EVENT4_SLOT_ALLOCATION = Object.freeze({
  eventCeiling: PROKBOT_FORMAL_CALLS_PER_EVENT,
  ordinaryTurnsAndTools: 3,
  postTurnMemoryExtraction: 2,
  autoReview: 1,
  boundaryManualCompaction: 1,
  dreamingConsolidationIfTriggered: 1,
  unusedSlotsGrantExtraBudget: false,
});

/**
 * Native memory synthesis & extraction timers observed in pinned Host d0a4baa (host-library.cjs).
 * Frozen for transparency: with dreaming=true, post-turn evidence is recorded immediately and
 * debounced for 15s before MemorySynthesisService dispatches <<SAND_MEMORY_SYNTHESIS_V1>>.
 */
export const PROKBOT_NATIVE_MEMORY_TIMERS = Object.freeze({
  memorySynthesisDebounceMs: 15_000,
  memorySynthesisDeadlineMs: 90_000,
  memorySynthesisPollIntervalMs: 3_600_000,
  memorySynthesisRefreshIntervalMs: 86_400_000,
  memorySynthesisRetryAttempts: 3,
  memorySynthesisRetryInitialMs: 2_000,
  memorySynthesisRetryMaxMs: 30_000,
  memoryChangeDebounceMs: 50,
  maxPendingAgents: 64,
  maxPendingEvidencePerAgent: 12,
  synthesisPromptMarker: "<<SAND_MEMORY_SYNTHESIS_V1>>",
  synthesisVerificationMarker: "<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>",
});

/** Frozen non-default settings manifest recorded in every run receipt. */
export const PROKBOT_NON_DEFAULT_DISPOSITIONS = Object.freeze({
  dreaming: { default: false, frozen: true, source: "PUT /admin/api/harness" },
  browserUse: { default: true, frozen: false, source: "PUT /admin/api/harness" },
  userForm: { default: true, frozen: false, source: "PUT /admin/api/harness" },
  browserLoginImport: { default: true, frozen: false, source: "PUT /admin/api/harness" },
  passkeys: { default: true, frozen: false, source: "PUT /admin/api/harness" },
  macComputer: { default: true, frozen: false, source: "PUT /admin/api/harness" },
  teachTask: { default: true, frozen: false, source: "PUT /admin/api/harness" },
  hostMemoryMounts: { default: "0", frozen: "1", source: "GROKBOT_HOST_MEMORY_MOUNTS + scoped RO subpaths" },
  classifierRouting: { default: "optional-jev", frozen: "off (manual single profile, no tiers)" },
  fallbackModels: { default: "optional-up-to-8", frozen: "off (fallbacks: [])" },
  contextWindowTokens: { default: 0, frozen: PROKBOT_DEFAULT_CONTEXT_WINDOW },
  summaryThresholdTokens: { default: 0, frozen: PROKBOT_DEFAULT_SUMMARY_THRESHOLD },
  reasoningEffort: { default: "default", frozen: PROKBOT_DEFAULT_EFFORT },
  timezone: { default: "Asia/Singapore", frozen: PROKBOT_DEFAULT_TZ },
  executorNetwork: { default: "default-bridge", frozen: "private --internal exec network (zero egress, zero broker access)" },
  hostNetwork: { default: "default-bridge + published ports", frozen: "private --internal exec + --internal broker networks (zero internet egress)" },
});

const PROJECT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,44}$/;

export function assertProjectNameSafe(project: string): string {
  requireThat(
    typeof project === "string" && PROJECT_NAME_RE.test(project),
    `PROKBOT_INVALID_PROJECT_NAME: ${String(project)}`,
  );
  return project;
}

export function parseVersionTuple(raw: string): [number, number, number] {
  const m = String(raw).trim().match(/^v?(\d+)\.(\d+)(?:\.(\d+))?/);
  requireThat(m !== null, `PROKBOT_UNPARSEABLE_VERSION: ${raw}`);
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

export function compareVersionTuple(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

export function assertDockerPrerequisites(info: {
  engineVersion: string;
  apiVersion: string;
  composeVersion: string;
}): void {
  const engine = parseVersionTuple(info.engineVersion);
  const api = parseVersionTuple(info.apiVersion);
  const compose = parseVersionTuple(info.composeVersion);
  requireThat(
    compareVersionTuple(engine, PROKBOT_MIN_DOCKER_ENGINE) >= 0,
    `PROKBOT_DOCKER_ENGINE_TOO_OLD: need >=${PROKBOT_MIN_DOCKER_ENGINE.join(".")}, got ${info.engineVersion}`,
  );
  requireThat(
    compareVersionTuple(api, PROKBOT_MIN_DOCKER_API) >= 0,
    `PROKBOT_DOCKER_API_TOO_OLD: need >=${PROKBOT_MIN_DOCKER_API.join(".")}, got ${info.apiVersion}`,
  );
  requireThat(
    compareVersionTuple(compose, PROKBOT_MIN_COMPOSE) >= 0,
    `PROKBOT_COMPOSE_TOO_OLD: need >=${PROKBOT_MIN_COMPOSE.join(".")}, got ${info.composeVersion}`,
  );
}

export function assertBoxIdentityMatches(imageId: string): void {
  requireThat(
    PROKBOT_BOX_ALLOWED_IDENTITIES.has(imageId.trim()),
    `PROKBOT_BOX_IDENTITY_MISMATCH: expected ${[...PROKBOT_BOX_ALLOWED_IDENTITIES].join(" or ")}, got ${imageId}`,
  );
}

export interface EffectiveMountEntry {
  type: string;
  source: string;
  destination: string;
  readOnly: boolean;
  subpath?: string | null;
}

/**
 * Enforce narrow scoped read-only memory mounts on the amd64 executor container:
 * - Reject any Docker socket mount.
 * - Reject any host bind mount.
 * - Reject any whole host-data volume mount (missing subpath or writable).
 * - Require all five approved read-only host-data subpaths plus box-home and box-workspace.
 */
export function validateExecutorMounts(
  project: string,
  mounts: EffectiveMountEntry[],
): { verifiedSubpaths: string[] } {
  const hostDataVol = `${project}_host-data`;
  const boxHomeVol = `${project}_box-home`;
  const boxWorkVol = `${project}_box-workspace`;
  const expectedSubpaths = new Map<string, string>(
    PROKBOT_SCOPED_MEMORY_SUBPATHS.map((entry) => [entry.target, entry.subpath]),
  );
  const seenSubpaths = new Set<string>();
  let hasBoxHome = false;
  let hasBoxWorkspace = false;

  for (const mount of mounts) {
    requireThat(
      !mount.source.includes("docker.sock") && !mount.destination.includes("docker.sock"),
      `PROKBOT_FORBIDDEN_DOCKER_SOCKET_MOUNT: ${mount.source} -> ${mount.destination}`,
    );
    requireThat(
      mount.type === "volume",
      `PROKBOT_FORBIDDEN_NON_VOLUME_EXECUTOR_MOUNT: type=${mount.type} dest=${mount.destination}`,
    );
    if (mount.source === hostDataVol) {
      const expectedSub = expectedSubpaths.get(mount.destination);
      requireThat(
        Boolean(expectedSub),
        `PROKBOT_FORBIDDEN_HOST_DATA_TARGET: ${mount.destination}`,
      );
      requireThat(
        mount.readOnly === true,
        `PROKBOT_HOST_DATA_MOUNT_MUST_BE_READONLY: ${mount.destination}`,
      );
      requireThat(
        mount.subpath === expectedSub,
        `PROKBOT_WHOLE_OR_WRONG_HOST_DATA_SUBPATH: dest=${mount.destination} got=${String(mount.subpath)} expected=${expectedSub}`,
      );
      seenSubpaths.add(mount.destination);
    } else if (mount.source === boxHomeVol && mount.destination === "/home/box") {
      requireThat(!mount.readOnly && !mount.subpath, "PROKBOT_INVALID_BOX_HOME_MOUNT");
      hasBoxHome = true;
    } else if (mount.source === boxWorkVol && mount.destination === "/workspace") {
      requireThat(!mount.readOnly && !mount.subpath, "PROKBOT_INVALID_BOX_WORKSPACE_MOUNT");
      hasBoxWorkspace = true;
    } else {
      throw Error(
        `PROKBOT_UNEXPECTED_EXECUTOR_MOUNT: source=${mount.source} dest=${mount.destination}`,
      );
    }
  }

  requireThat(hasBoxHome, "PROKBOT_MISSING_BOX_HOME_MOUNT");
  requireThat(hasBoxWorkspace, "PROKBOT_MISSING_BOX_WORKSPACE_MOUNT");
  for (const target of expectedSubpaths.keys()) {
    requireThat(seenSubpaths.has(target), `PROKBOT_MISSING_MEMORY_SUBPATH_MOUNT: ${target}`);
  }
  return { verifiedSubpaths: [...seenSubpaths].sort() };
}
