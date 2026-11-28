import fs from "node:fs";
import path from "node:path";
import { spawnSync, spawn, type ChildProcess } from "node:child_process";
import { noLinks, readJSON, requireThat } from "../io.ts";

export type ProkBotTransportMode = "local" | "guest-wrapper" | "lima";

export interface ProkBotExecutorConfig {
  mode: ProkBotTransportMode;
  /** Path to an explicit guest wrapper script supporting `shell -- ...`, `put`, `get`. */
  guestWrapperPath?: string;
  /** Lima instance name when mode === "lima". */
  limaInstance?: string;
  /** Optional LIMA_HOME directory when mode === "lima". */
  limaHome?: string;
  /** Optional absolute path to limactl binary when mode === "lima". */
  limactlPath?: string;
  /** Optional runtime cache directory inside the Linux host/VM (default: ~/prokbot-cache). */
  cacheDir?: string;
}

export interface ProkBotUserRuntimeConfigFile {
  transport?: ProkBotTransportMode;
  guestWrapperPath?: string;
  limaInstance?: string;
  limaHome?: string;
  limactlPath?: string;
  cacheDir?: string;
}

export interface CommandResult {
  status: number;
  stdout: string;
  stderr: string;
}

const UNSAFE_REMOTE_REL = /(?:^\/|:|\.\.)/;
const SAFE_INSTANCE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function loadProkBotUserConfig(configPath?: string): ProkBotUserRuntimeConfigFile {
  const rawPath = configPath?.trim() || process.env.BENCHMARK_PROKBOT_CONFIG?.trim();
  if (!rawPath) return {};
  const resolved = path.resolve(rawPath);
  noLinks(resolved);
  const parsed = readJSON<ProkBotUserRuntimeConfigFile>(resolved);
  requireThat(parsed && typeof parsed === "object" && !Array.isArray(parsed), "PROKBOT_INVALID_CONFIG_FILE");
  return parsed;
}

export function resolveGuestWrapperPath(explicit?: string): string | undefined {
  const candidate = explicit?.trim() || process.env.BENCHMARK_PROKBOT_GUEST_WRAPPER?.trim();
  if (!candidate) return undefined;
  const resolved = path.resolve(candidate);
  noLinks(resolved);
  fs.accessSync(resolved, fs.constants.X_OK);
  return resolved;
}

/**
 * Resolve execution transport without any dependency on untracked dispatch files:
 * - Linux hosts default to "local" Docker unless an explicit VM config is supplied.
 * - macOS hosts NEVER run builds on Mac Docker; they require an explicit Linux VM target
 *   via `--guest-wrapper` / `BENCHMARK_PROKBOT_GUEST_WRAPPER`, `--lima-instance` /
 *   `BENCHMARK_PROKBOT_LIMA_INSTANCE`, or a user-owned runtime config file (`BENCHMARK_PROKBOT_CONFIG`).
 */
export function resolveProkBotExecutor(explicit?: {
  mode?: ProkBotTransportMode;
  guestWrapperPath?: string;
  limaInstance?: string;
  limaHome?: string;
  limactlPath?: string;
  cacheDir?: string;
  configPath?: string;
}): ProkBotExecutorConfig {
  const fileCfg = loadProkBotUserConfig(explicit?.configPath);
  const envMode = process.env.BENCHMARK_PROKBOT_TRANSPORT?.trim() as ProkBotTransportMode | undefined;
  const requestedMode = explicit?.mode ?? envMode ?? fileCfg.transport;
  const cacheDir =
    explicit?.cacheDir?.trim() ||
    process.env.BENCHMARK_PROKBOT_CACHE_DIR?.trim() ||
    fileCfg.cacheDir?.trim() ||
    undefined;

  const wrapper = resolveGuestWrapperPath(explicit?.guestWrapperPath ?? fileCfg.guestWrapperPath);
  const limaInstance =
    explicit?.limaInstance?.trim() ||
    process.env.BENCHMARK_PROKBOT_LIMA_INSTANCE?.trim() ||
    fileCfg.limaInstance?.trim() ||
    undefined;
  const limaHome =
    explicit?.limaHome?.trim() ||
    process.env.BENCHMARK_PROKBOT_LIMA_HOME?.trim() ||
    fileCfg.limaHome?.trim() ||
    undefined;
  const limactlPath =
    explicit?.limactlPath?.trim() ||
    process.env.BENCHMARK_PROKBOT_LIMACTL?.trim() ||
    fileCfg.limactlPath?.trim() ||
    undefined;

  if (requestedMode === "local") {
    requireThat(
      process.platform === "linux",
      "PROKBOT_MAC_DOCKER_FORBIDDEN: local Docker mode is permitted only on Linux; configure a dedicated Linux VM on macOS",
    );
    return { mode: "local", cacheDir };
  }

  if (requestedMode === "guest-wrapper" || (!requestedMode && wrapper)) {
    requireThat(
      Boolean(wrapper),
      "PROKBOT_GUEST_WRAPPER_REQUIRED: pass --guest-wrapper or set BENCHMARK_PROKBOT_GUEST_WRAPPER",
    );
    return { mode: "guest-wrapper", guestWrapperPath: wrapper, cacheDir };
  }

  if (requestedMode === "lima" || (!requestedMode && limaInstance)) {
    requireThat(
      typeof limaInstance === "string" && SAFE_INSTANCE_NAME.test(limaInstance),
      `PROKBOT_LIMA_INSTANCE_REQUIRED: set --lima-instance or BENCHMARK_PROKBOT_LIMA_INSTANCE (got ${String(limaInstance)})`,
    );
    if (limactlPath) {
      const resolvedBin = path.resolve(limactlPath);
      noLinks(resolvedBin);
      fs.accessSync(resolvedBin, fs.constants.X_OK);
    }
    return {
      mode: "lima",
      limaInstance,
      limaHome: limaHome ? path.resolve(limaHome) : undefined,
      limactlPath: limactlPath ? path.resolve(limactlPath) : "limactl",
      cacheDir,
    };
  }

  if (process.platform === "linux") {
    return { mode: "local", cacheDir };
  }

  throw Error(
    "PROKBOT_VM_TRANSPORT_UNCONFIGURED: macOS runs never use Mac Docker; configure BENCHMARK_PROKBOT_GUEST_WRAPPER, BENCHMARK_PROKBOT_LIMA_INSTANCE, or BENCHMARK_PROKBOT_CONFIG",
  );
}

function limaEnv(executor: ProkBotExecutorConfig): NodeJS.ProcessEnv {
  return executor.limaHome
    ? { ...process.env, LIMA_HOME: executor.limaHome }
    : process.env;
}

export function execOnRuntimeHost(
  executor: ProkBotExecutorConfig,
  command: string,
  args: string[],
  options: { timeoutMs?: number; input?: string; allowNonZero?: boolean } = {},
): CommandResult {
  const timeout = options.timeoutMs ?? 120_000;
  let res;
  if (executor.mode === "guest-wrapper") {
    requireThat(Boolean(executor.guestWrapperPath), "PROKBOT_GUEST_WRAPPER_MISSING");
    res = spawnSync(executor.guestWrapperPath!, ["shell", "--", command, ...args], {
      encoding: "utf8",
      timeout,
      input: options.input,
      maxBuffer: 32 * 1024 * 1024,
    });
  } else if (executor.mode === "lima") {
    requireThat(Boolean(executor.limaInstance), "PROKBOT_LIMA_INSTANCE_MISSING");
    res = spawnSync(
      executor.limactlPath ?? "limactl",
      ["shell", executor.limaInstance!, "--", command, ...args],
      {
        encoding: "utf8",
        timeout,
        input: options.input,
        env: limaEnv(executor),
        maxBuffer: 32 * 1024 * 1024,
      },
    );
  } else {
    requireThat(process.platform === "linux", "PROKBOT_MAC_DOCKER_FORBIDDEN");
    res = spawnSync(command, args, {
      encoding: "utf8",
      timeout,
      input: options.input,
      maxBuffer: 32 * 1024 * 1024,
    });
  }
  if (res.error) {
    throw Error(`PROKBOT_EXEC_ERROR (${command}): ${res.error.message}`);
  }
  const status = res.status ?? (res.signal ? 128 : 1);
  if (!options.allowNonZero && status !== 0) {
    const detail = (res.stderr || res.stdout || "").trim().slice(0, 600);
    throw Error(`PROKBOT_EXEC_FAILED (${command} exit=${status}): ${detail}`);
  }
  return {
    status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

export function spawnOnRuntimeHost(
  executor: ProkBotExecutorConfig,
  command: string,
  args: string[],
): ChildProcess {
  if (executor.mode === "guest-wrapper") {
    requireThat(Boolean(executor.guestWrapperPath), "PROKBOT_GUEST_WRAPPER_MISSING");
    return spawn(executor.guestWrapperPath!, ["shell", "--", command, ...args], {
      stdio: ["pipe", "pipe", "pipe"],
    });
  }
  if (executor.mode === "lima") {
    requireThat(Boolean(executor.limaInstance), "PROKBOT_LIMA_INSTANCE_MISSING");
    return spawn(
      executor.limactlPath ?? "limactl",
      ["shell", executor.limaInstance!, "--", command, ...args],
      {
        env: limaEnv(executor),
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
  }
  requireThat(process.platform === "linux", "PROKBOT_MAC_DOCKER_FORBIDDEN");
  return spawn(command, args, {
    stdio: ["pipe", "pipe", "pipe"],
  });
}

export function putFileToRuntimeHost(
  executor: ProkBotExecutorConfig,
  localFile: string,
  remoteRelativePath: string,
  timeoutMs = 60_000,
): void {
  const resolved = path.resolve(localFile);
  noLinks(resolved);
  requireThat(
    typeof remoteRelativePath === "string" &&
      remoteRelativePath.length > 0 &&
      !UNSAFE_REMOTE_REL.test(remoteRelativePath),
    `PROKBOT_UNSAFE_REMOTE_PATH: ${remoteRelativePath}`,
  );
  if (executor.mode === "guest-wrapper") {
    requireThat(Boolean(executor.guestWrapperPath), "PROKBOT_GUEST_WRAPPER_MISSING");
    const res = spawnSync(executor.guestWrapperPath!, ["put", resolved, remoteRelativePath], {
      encoding: "utf8",
      timeout: timeoutMs,
    });
    if (res.error || res.status !== 0) {
      throw Error(
        `PROKBOT_GUEST_PUT_FAILED (${remoteRelativePath}): ${res.error?.message ?? res.stderr?.trim() ?? res.status}`,
      );
    }
    return;
  }
  if (executor.mode === "lima") {
    requireThat(Boolean(executor.limaInstance), "PROKBOT_LIMA_INSTANCE_MISSING");
    const res = spawnSync(
      executor.limactlPath ?? "limactl",
      ["copy", resolved, `${executor.limaInstance!}:${remoteRelativePath}`],
      {
        encoding: "utf8",
        timeout: timeoutMs,
        env: limaEnv(executor),
      },
    );
    if (res.error || res.status !== 0) {
      throw Error(
        `PROKBOT_LIMA_PUT_FAILED (${remoteRelativePath}): ${res.error?.message ?? res.stderr?.trim() ?? res.status}`,
      );
    }
    return;
  }
  requireThat(process.platform === "linux", "PROKBOT_MAC_DOCKER_FORBIDDEN");
  const dest = path.resolve(process.env.HOME ?? "/tmp", remoteRelativePath);
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  fs.copyFileSync(resolved, dest);
}

export function getFileFromRuntimeHost(
  executor: ProkBotExecutorConfig,
  remoteRelativePath: string,
  localFile: string,
  timeoutMs = 60_000,
): void {
  const resolved = path.resolve(localFile);
  requireThat(
    typeof remoteRelativePath === "string" &&
      remoteRelativePath.length > 0 &&
      !UNSAFE_REMOTE_REL.test(remoteRelativePath),
    `PROKBOT_UNSAFE_REMOTE_PATH: ${remoteRelativePath}`,
  );
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  if (executor.mode === "guest-wrapper") {
    requireThat(Boolean(executor.guestWrapperPath), "PROKBOT_GUEST_WRAPPER_MISSING");
    const res = spawnSync(executor.guestWrapperPath!, ["get", remoteRelativePath, resolved], {
      encoding: "utf8",
      timeout: timeoutMs,
    });
    if (res.error || res.status !== 0) {
      throw Error(
        `PROKBOT_GUEST_GET_FAILED (${remoteRelativePath}): ${res.error?.message ?? res.stderr?.trim() ?? res.status}`,
      );
    }
    return;
  }
  if (executor.mode === "lima") {
    requireThat(Boolean(executor.limaInstance), "PROKBOT_LIMA_INSTANCE_MISSING");
    const res = spawnSync(
      executor.limactlPath ?? "limactl",
      ["copy", `${executor.limaInstance!}:${remoteRelativePath}`, resolved],
      {
        encoding: "utf8",
        timeout: timeoutMs,
        env: limaEnv(executor),
      },
    );
    if (res.error || res.status !== 0) {
      throw Error(
        `PROKBOT_LIMA_GET_FAILED (${remoteRelativePath}): ${res.error?.message ?? res.stderr?.trim() ?? res.status}`,
      );
    }
    return;
  }
  requireThat(process.platform === "linux", "PROKBOT_MAC_DOCKER_FORBIDDEN");
  const src = path.resolve(process.env.HOME ?? "/tmp", remoteRelativePath);
  fs.copyFileSync(src, resolved);
}
