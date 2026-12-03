import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import {
  cleanEnvironment,
  inside,
  lease,
  mkdir,
  noLinks,
  read,
  readJSON,
  repository,
  requireThat,
  sha,
  syncDir,
  writeJSON,
} from "../io.ts";
import {
  assertMinimumNodeVersion,
  PI_AI_DEEPSEEK_CATALOG_REL,
  PI_AI_DEEPSEEK_CATALOG_SHA256,
  PI_AI_INTEGRITY,
  PI_AI_PACKAGE,
  PI_AI_VERSION,
  PI_CLI_BUNDLE_REL,
  PI_CLI_BUNDLE_SHA256,
  PI_CODING_AGENT_COMMIT,
  PI_CODING_AGENT_INTEGRITY,
  PI_CODING_AGENT_ORIGIN,
  PI_CODING_AGENT_PACKAGE,
  PI_CODING_AGENT_VERSION,
  PI_HERMES_MEMORY_COMMIT,
  PI_HERMES_MEMORY_ENTRY_REL,
  PI_HERMES_MEMORY_INTEGRITY,
  PI_HERMES_MEMORY_ORIGIN,
  PI_HERMES_MEMORY_PACKAGE,
  PI_HERMES_MEMORY_SRC_FILE_COUNT,
  PI_HERMES_MEMORY_SRC_REL,
  PI_HERMES_MEMORY_SRC_TREE_SHA256,
  PI_HERMES_MEMORY_VERSION,
  PI_PINNED_NPM_INTEGRITIES,
  PI_RUNTIME_LOCKFILE_SHA256,
  PI_RUNTIME_PACKAGE_SHA256,
  PI_RUNTIME_SCHEMA,
  versionedRuntimeDirName,
} from "./pin.ts";

export interface PiRuntimeManifest {
  schema: typeof PI_RUNTIME_SCHEMA;
  installedAt: string;
  pi: {
    package: string;
    version: string;
    origin: string;
    commit: string;
    integrity: string;
    cliBundleRel: string;
    cliBundleSha256: string;
  };
  piAi: {
    package: string;
    version: string;
    integrity: string;
    deepseekCatalogRel: string;
    deepseekCatalogSha256: string;
  };
  extension: {
    package: string;
    version: string;
    origin: string;
    commit: string;
    integrity: string;
    entryRel: string;
    srcRel: string;
    srcFileCount: number;
    srcTreeSha256: string;
  };
  sqlite: {
    package: "better-sqlite3";
    version: string;
    sqliteVersion: string;
    bindingRel: string;
    bindingSha256: string;
    fts5TrigramVerified: true;
  };
  node: {
    version: string;
    modules: string;
    platform: NodeJS.Platform;
    arch: string;
  };
  lockfileSha256: string;
}

export interface PiRuntimeVerification {
  runtimeDir: string;
  manifest: PiRuntimeManifest;
  piCliPath: string;
  hermesEntryPath: string;
  deepseekCatalogPath: string;
  betterSqlite3BindingPath: string;
  observedPiVersion: string;
  observedSqliteVersion: string;
  observedNodeVersion: string;
  observedNodeModules: string;
  observedPlatform: NodeJS.Platform;
  observedArch: string;
}

export interface PreparePiRuntimeOptions {
  /** Base prefix directory (outside ephemeral checkouts) that holds versioned runtimes. */
  installPrefix: string;
  /** Optional npm cache directory to speed up offline/repeated clean installs. */
  npmCacheDir?: string;
  /** Optional npm registry override. */
  npmRegistry?: string;
  /** Force npm offline mode during clean install (when cache is pre-populated). */
  offline?: boolean;
  /** Maximum time in ms to wait for a concurrent installer holding pi-install.lock (default: 600_000). */
  lockWaitMs?: number;
  /** Replace an existing versioned install directory after building in a new staging directory. */
  force?: boolean;
  /** Allow replacing an existing directory that failed verification. */
  repair?: boolean;
  /** Optional path to append first-error records if install or verification fails. */
  errorLogPath?: string;
}

export interface PreparePiRuntimeResult {
  status: "INSTALLED" | "REUSED";
  runtimeDir: string;
  manifestPath: string;
  verification: PiRuntimeVerification;
}

function rejectUnsafeRuntimePath(targetPath: string): void {
  noLinks(targetPath);
  const homes = new Set<string>();
  try {
    homes.add(os.homedir());
  } catch {
    /* ignore */
  }
  try {
    homes.add(os.userInfo().homedir);
  } catch {
    /* ignore */
  }
  const lower = targetPath.toLowerCase();
  for (const home of homes) {
    const userPi = path.join(home, ".pi").toLowerCase();
    const agile = path.join(home, "Desktop/secretary-agile").toLowerCase();
    requireThat(
      !inside(userPi, lower) && !inside(lower, userPi),
      "PI_USER_HOME_FORBIDDEN",
    );
    requireThat(
      !inside(agile, lower) && !inside(lower, agile),
      "PROTECTED_AGILE_CHECKOUT",
    );
  }
}

/**
 * Canonicalize a user-supplied prefix path by resolving its deepest existing
 * ancestor (e.g. macOS `/tmp` -> `/private/tmp`, `/var` -> `/private/var`)
 * before running safety checks (`noLinks`, `~/.pi`, agile checkout).
 */
function canonicalizePrefixPath(targetPath: string): string {
  const abs = path.resolve(targetPath);
  const missing: string[] = [];
  let cursor = abs;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    missing.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realBase = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor;
  return missing.length > 0 ? path.join(realBase, ...missing) : realBase;
}

export function defaultInstallPrefix(): string {
  const fromEnv = process.env.BENCHMARK_PI_RUNTIME_ROOT?.trim();
  const raw = fromEnv && fromEnv.length > 0
    ? fromEnv
    : path.join(repository, ".local/pi-runtime-reusable");
  const resolved = canonicalizePrefixPath(raw);
  rejectUnsafeRuntimePath(resolved);
  return resolved;
}

export function resolveInstallPrefix(explicitPrefix?: string): string {
  const raw = explicitPrefix ?? process.env.BENCHMARK_PI_RUNTIME_ROOT;
  requireThat(
    typeof raw === "string" && raw.trim().length > 0,
    "PI_INSTALL_PREFIX_REQUIRED: pass installPrefix or set BENCHMARK_PI_RUNTIME_ROOT",
  );
  const resolved = canonicalizePrefixPath(raw.trim());
  rejectUnsafeRuntimePath(resolved);
  return resolved;
}

export function resolveInstallPrefixOrDefault(explicitPrefix?: string): string {
  if (typeof explicitPrefix === "string" && explicitPrefix.trim().length > 0) {
    return resolveInstallPrefix(explicitPrefix);
  }
  return defaultInstallPrefix();
}

export function runtimeDirForPrefix(installPrefix: string): string {
  const base = resolveInstallPrefix(installPrefix);
  return path.join(base, versionedRuntimeDirName());
}

function hashDirectoryTree(dir: string): { count: number; digest: string } {
  noLinks(dir);
  const entries: Array<[string, string]> = [];
  function walk(current: string) {
    for (const name of fs.readdirSync(current).sort()) {
      const full = path.join(current, name);
      const st = fs.lstatSync(full);
      requireThat(!st.isSymbolicLink(), "PI_RUNTIME_SYMLINK_FORBIDDEN");
      if (st.isDirectory()) {
        walk(full);
      } else {
        requireThat(st.isFile(), "PI_RUNTIME_UNSAFE_ENTRY");
        entries.push([path.relative(dir, full).split(path.sep).join("/"), sha(read(full))]);
      }
    }
  }
  walk(dir);
  return { count: entries.length, digest: sha(JSON.stringify(entries)) };
}

interface SqliteProbeOutput {
  betterSqlite3Version: string;
  sqliteVersion: string;
  bindingPath: string;
  bindingSha256: string;
  fts5TrigramVerified: boolean;
  nodeVersion: string;
  nodeModules: string;
  platform: NodeJS.Platform;
  arch: string;
}

/**
 * Directly load better-sqlite3 in a clean child Node process with empty PATH so no
 * runtime npm rebuild can happen. Fails closed on any ABI, dlopen, or FTS5 error.
 */
function probeBetterSqlite3Direct(runtimeDir: string): SqliteProbeOutput {
  const hermesDbPath = path.join(
    runtimeDir,
    "node_modules/pi-hermes-memory/src/store/db.ts",
  );
  requireThat(fs.existsSync(hermesDbPath), "PI_HERMES_DB_SOURCE_MISSING");

  const probeScript = [
    'const fs = require("node:fs");',
    'const path = require("node:path");',
    'const crypto = require("node:crypto");',
    'const { createRequire } = require("node:module");',
    "const fromFile = process.argv[1];",
    "const req = createRequire(fromFile);",
    'const pkgPath = req.resolve("better-sqlite3/package.json");',
    'const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));',
    'const Database = req("better-sqlite3");',
    'const db = new Database(":memory:");',
    "db.exec(\"CREATE VIRTUAL TABLE t USING fts5(content, tokenize='trigram');\");",
    "db.prepare(\"INSERT INTO t VALUES (?)\").run(\"native-abi-trigram-canary\");",
    "const row = db.prepare(\"SELECT content FROM t WHERE t MATCH ?\").get(\"trigram\");",
    "const ver = db.prepare(\"SELECT sqlite_version() AS v\").get();",
    "db.close();",
    'const bindingPath = Object.keys(req.cache).find((k) => k.endsWith(".node"));',
    'if (!bindingPath) throw new Error("BETTER_SQLITE3_BINDING_NOT_FOUND");',
    'const bindingSha256 = crypto.createHash("sha256").update(fs.readFileSync(bindingPath)).digest("hex");',
    "process.stdout.write(JSON.stringify({",
    "  betterSqlite3Version: pkg.version,",
    "  sqliteVersion: ver.v,",
    "  bindingPath: fs.realpathSync(bindingPath),",
    "  bindingSha256,",
    '  fts5TrigramVerified: row && row.content === "native-abi-trigram-canary",',
    "  nodeVersion: process.version,",
    "  nodeModules: process.versions.modules,",
    "  platform: process.platform,",
    "  arch: process.arch,",
    "}));",
  ].join("\n");

  const res = spawnSync(process.execPath, ["-e", probeScript, hermesDbPath], {
    cwd: runtimeDir,
    encoding: "utf8",
    timeout: 15_000,
    env: {
      PATH: "",
      HOME: runtimeDir,
      TMPDIR: runtimeDir,
      NODE_NO_WARNINGS: "1",
      LANG: "C",
      TZ: "UTC",
      OPENSSL_CONF: "/dev/null",
    },
  });

  if (res.error || res.status !== 0) {
    const detail = (res.stderr || res.stdout || res.error?.message || `exit ${res.status}`).trim();
    if (/NODE_MODULE_VERSION|ERR_DLOPEN_FAILED|different Node\.js version/i.test(detail)) {
      throw Error(`PI_SQLITE_ABI_MISMATCH: ${detail.slice(0, 400)}`);
    }
    throw Error(`PI_SQLITE_LOAD_FAILED: ${detail.slice(0, 400)}`);
  }

  const parsed = JSON.parse(res.stdout) as SqliteProbeOutput;
  requireThat(parsed.fts5TrigramVerified === true, "PI_SQLITE_FTS5_TRIGRAM_FAILED");
  requireThat(
    inside(fs.realpathSync(runtimeDir), parsed.bindingPath),
    "PI_SQLITE_BINDING_OUTSIDE_RUNTIME",
  );
  return parsed;
}

function probePiVersion(runtimeDir: string, piCliPath: string): string {
  const res = spawnSync(process.execPath, [piCliPath, "--version"], {
    cwd: runtimeDir,
    encoding: "utf8",
    timeout: 15_000,
    env: {
      PATH: path.dirname(process.execPath),
      HOME: runtimeDir,
      TMPDIR: runtimeDir,
      PI_CODING_AGENT_DIR: path.join(runtimeDir, ".probe-empty-agent"),
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
      PI_TELEMETRY: "0",
      NODE_NO_WARNINGS: "1",
      LANG: "C",
      TZ: "UTC",
      OPENSSL_CONF: "/dev/null",
    },
  });
  if (res.error || res.status !== 0) {
    const detail = (res.stderr || res.stdout || res.error?.message || `exit ${res.status}`).trim();
    throw Error(`PI_VERSION_PROBE_FAILED: ${detail.slice(0, 300)}`);
  }
  return res.stdout.trim();
}

function verifyPackageLockPins(runtimeDir: string): string {
  const pkgPath = path.join(runtimeDir, "package.json");
  requireThat(fs.existsSync(pkgPath), "PI_PACKAGE_JSON_MISSING");
  const pkgSha = sha(read(pkgPath));
  requireThat(
    pkgSha === PI_RUNTIME_PACKAGE_SHA256,
    `PI_PACKAGE_JSON_DIGEST_MISMATCH: expected ${PI_RUNTIME_PACKAGE_SHA256}, got ${pkgSha}`,
  );

  const lockPath = path.join(runtimeDir, "package-lock.json");
  requireThat(fs.existsSync(lockPath), "PI_LOCKFILE_MISSING");
  const lockBytes = read(lockPath);
  const lockSha = sha(lockBytes);
  requireThat(
    lockSha === PI_RUNTIME_LOCKFILE_SHA256,
    `PI_LOCKFILE_DIGEST_MISMATCH: expected ${PI_RUNTIME_LOCKFILE_SHA256}, got ${lockSha}`,
  );

  const lock = JSON.parse(lockBytes.toString("utf8")) as {
    packages?: Record<string, { version?: string; integrity?: string }>;
  };
  const packages = lock.packages ?? {};

  for (const [pkgName, expected] of Object.entries(PI_PINNED_NPM_INTEGRITIES)) {
    const entry = packages[`node_modules/${pkgName}`];
    requireThat(
      entry && entry.version === expected.version,
      `PI_LOCK_VERSION_MISMATCH: ${pkgName} expected ${expected.version}, got ${entry?.version ?? "missing"}`,
    );
    requireThat(
      entry.integrity === expected.integrity,
      `PI_LOCK_INTEGRITY_MISMATCH: ${pkgName}`,
    );
  }

  // Ensure no @earendil-works/* package drifted outside 0.87.0 (e.g. pi-hermes-memory peer range resolving 1.x).
  for (const [pkgPathKey, entry] of Object.entries(packages)) {
    const match = /(?:^|\/)node_modules\/(@earendil-works\/[^/]+)$/.exec(pkgPathKey);
    if (!match) continue;
    requireThat(
      entry.version === PI_CODING_AGENT_VERSION,
      `PI_EARENDIL_VERSION_DRIFT: ${pkgPathKey} resolved ${entry.version}, expected ${PI_CODING_AGENT_VERSION}`,
    );
  }

  return lockSha;
}

function inspectAndBuildManifest(runtimeDir: string): {
  manifest: PiRuntimeManifest;
  verification: PiRuntimeVerification;
} {
  assertMinimumNodeVersion();
  rejectUnsafeRuntimePath(runtimeDir);

  const lockfileSha256 = verifyPackageLockPins(runtimeDir);

  const piPkg = readJSON(
    path.join(runtimeDir, "node_modules/@earendil-works/pi-coding-agent/package.json"),
  );
  requireThat(
    piPkg.name === PI_CODING_AGENT_PACKAGE && piPkg.version === PI_CODING_AGENT_VERSION,
    "PI_PACKAGE_VERSION_MISMATCH",
  );

  const piAiPkg = readJSON(
    path.join(runtimeDir, "node_modules/@earendil-works/pi-ai/package.json"),
  );
  requireThat(
    piAiPkg.name === PI_AI_PACKAGE && piAiPkg.version === PI_AI_VERSION,
    "PI_AI_PACKAGE_VERSION_MISMATCH",
  );

  const hermesPkg = readJSON(
    path.join(runtimeDir, "node_modules/pi-hermes-memory/package.json"),
  );
  requireThat(
    hermesPkg.name === PI_HERMES_MEMORY_PACKAGE &&
      hermesPkg.version === PI_HERMES_MEMORY_VERSION,
    "PI_HERMES_PACKAGE_VERSION_MISMATCH",
  );

  const piCliPath = path.join(runtimeDir, PI_CLI_BUNDLE_REL);
  requireThat(fs.existsSync(piCliPath), "PI_CLI_BUNDLE_MISSING");
  const piCliSha = sha(read(piCliPath));
  requireThat(piCliSha === PI_CLI_BUNDLE_SHA256, "PI_CLI_BUNDLE_DIGEST_MISMATCH");

  const deepseekCatalogPath = path.join(runtimeDir, PI_AI_DEEPSEEK_CATALOG_REL);
  requireThat(fs.existsSync(deepseekCatalogPath), "PI_DEEPSEEK_CATALOG_MISSING");
  const deepseekCatalogSha = sha(read(deepseekCatalogPath));
  requireThat(
    deepseekCatalogSha === PI_AI_DEEPSEEK_CATALOG_SHA256,
    "PI_DEEPSEEK_CATALOG_DIGEST_MISMATCH",
  );

  // Verify nested pi-ai catalog inside pi-coding-agent (if present) also matches exact pin.
  const nestedDeepseek = path.join(
    runtimeDir,
    "node_modules/@earendil-works/pi-coding-agent",
    PI_AI_DEEPSEEK_CATALOG_REL,
  );
  if (fs.existsSync(nestedDeepseek)) {
    requireThat(
      sha(read(nestedDeepseek)) === PI_AI_DEEPSEEK_CATALOG_SHA256,
      "PI_NESTED_DEEPSEEK_CATALOG_DIGEST_MISMATCH",
    );
  }

  const hermesEntryPath = path.join(runtimeDir, PI_HERMES_MEMORY_ENTRY_REL);
  requireThat(fs.existsSync(hermesEntryPath), "PI_HERMES_ENTRY_MISSING");
  const hermesTree = hashDirectoryTree(path.join(runtimeDir, PI_HERMES_MEMORY_SRC_REL));
  requireThat(
    hermesTree.count === PI_HERMES_MEMORY_SRC_FILE_COUNT &&
      hermesTree.digest === PI_HERMES_MEMORY_SRC_TREE_SHA256,
    "PI_HERMES_SOURCE_TREE_MISMATCH",
  );

  const sqliteProbe = probeBetterSqlite3Direct(runtimeDir);
  const observedPiVersion = probePiVersion(runtimeDir, piCliPath);
  requireThat(
    observedPiVersion === PI_CODING_AGENT_VERSION,
    `PI_CLI_VERSION_MISMATCH: expected ${PI_CODING_AGENT_VERSION}, got ${observedPiVersion}`,
  );

  const realRuntimeDir = fs.realpathSync(runtimeDir);
  const bindingRel = path
    .relative(realRuntimeDir, sqliteProbe.bindingPath)
    .split(path.sep)
    .join("/");

  const manifest: PiRuntimeManifest = {
    schema: PI_RUNTIME_SCHEMA,
    installedAt: new Date().toISOString(),
    pi: {
      package: PI_CODING_AGENT_PACKAGE,
      version: PI_CODING_AGENT_VERSION,
      origin: PI_CODING_AGENT_ORIGIN,
      commit: PI_CODING_AGENT_COMMIT,
      integrity: PI_CODING_AGENT_INTEGRITY,
      cliBundleRel: PI_CLI_BUNDLE_REL,
      cliBundleSha256: piCliSha,
    },
    piAi: {
      package: PI_AI_PACKAGE,
      version: PI_AI_VERSION,
      integrity: PI_AI_INTEGRITY,
      deepseekCatalogRel: PI_AI_DEEPSEEK_CATALOG_REL,
      deepseekCatalogSha256: deepseekCatalogSha,
    },
    extension: {
      package: PI_HERMES_MEMORY_PACKAGE,
      version: PI_HERMES_MEMORY_VERSION,
      origin: PI_HERMES_MEMORY_ORIGIN,
      commit: PI_HERMES_MEMORY_COMMIT,
      integrity: PI_HERMES_MEMORY_INTEGRITY,
      entryRel: PI_HERMES_MEMORY_ENTRY_REL,
      srcRel: PI_HERMES_MEMORY_SRC_REL,
      srcFileCount: hermesTree.count,
      srcTreeSha256: hermesTree.digest,
    },
    sqlite: {
      package: "better-sqlite3",
      version: sqliteProbe.betterSqlite3Version,
      sqliteVersion: sqliteProbe.sqliteVersion,
      bindingRel,
      bindingSha256: sqliteProbe.bindingSha256,
      fts5TrigramVerified: true,
    },
    node: {
      version: sqliteProbe.nodeVersion,
      modules: sqliteProbe.nodeModules,
      platform: sqliteProbe.platform,
      arch: sqliteProbe.arch,
    },
    lockfileSha256,
  };

  return {
    manifest,
    verification: {
      runtimeDir,
      manifest,
      piCliPath,
      hermesEntryPath,
      deepseekCatalogPath,
      betterSqlite3BindingPath: sqliteProbe.bindingPath,
      observedPiVersion,
      observedSqliteVersion: sqliteProbe.sqliteVersion,
      observedNodeVersion: sqliteProbe.nodeVersion,
      observedNodeModules: sqliteProbe.nodeModules,
      observedPlatform: sqliteProbe.platform,
      observedArch: sqliteProbe.arch,
    },
  };
}

/**
 * Full verification of an installed (or relocated) versioned pi runtime.
 * Never trusts a ready marker alone: re-checks lockfile integrities, file digests,
 * unmodified extension source tree, Node ABI, direct better-sqlite3 load + FTS5 trigram,
 * and `pi --version`.
 */
export function verifyPiRuntime(runtimeDir: string): PiRuntimeVerification {
  const resolved = canonicalizePrefixPath(runtimeDir);
  rejectUnsafeRuntimePath(resolved);
  requireThat(fs.existsSync(resolved), "PI_RUNTIME_DIR_MISSING");

  const manifestPath = path.join(resolved, "runtime-manifest.json");
  requireThat(fs.existsSync(manifestPath), "PI_RUNTIME_MANIFEST_MISSING");
  const recorded = readJSON<PiRuntimeManifest>(manifestPath);
  requireThat(recorded.schema === PI_RUNTIME_SCHEMA, "PI_RUNTIME_MANIFEST_SCHEMA_MISMATCH");

  // Check Node ABI / platform / arch match the installed native binary BEFORE loading.
  assertMinimumNodeVersion();
  requireThat(
    recorded.node?.modules === process.versions.modules &&
      recorded.node?.platform === process.platform &&
      recorded.node?.arch === process.arch,
    `PI_RUNTIME_ABI_MISMATCH: installed for node ABI ${recorded.node?.modules} (${recorded.node?.platform}/${recorded.node?.arch}), running node ABI ${process.versions.modules} (${process.platform}/${process.arch})`,
  );

  // Check recorded binding path stays relative & inside runtimeDir, and digest matches before dlopen.
  requireThat(
    typeof recorded.sqlite?.bindingRel === "string" &&
      !path.isAbsolute(recorded.sqlite.bindingRel) &&
      !recorded.sqlite.bindingRel.split("/").includes(".."),
    "PI_RUNTIME_INVALID_BINDING_PATH",
  );
  const expectedBindingPath = path.join(resolved, recorded.sqlite.bindingRel);
  requireThat(fs.existsSync(expectedBindingPath), "PI_SQLITE_BINDING_MISSING");
  requireThat(
    sha(read(expectedBindingPath)) === recorded.sqlite.bindingSha256,
    "PI_SQLITE_BINDING_DIGEST_MISMATCH",
  );

  const { manifest: live, verification } = inspectAndBuildManifest(resolved);
  requireThat(
    live.lockfileSha256 === recorded.lockfileSha256 &&
      live.pi.cliBundleSha256 === recorded.pi.cliBundleSha256 &&
      live.piAi.deepseekCatalogSha256 === recorded.piAi.deepseekCatalogSha256 &&
      live.extension.srcTreeSha256 === recorded.extension.srcTreeSha256 &&
      live.sqlite.bindingSha256 === recorded.sqlite.bindingSha256 &&
      live.sqlite.bindingRel === recorded.sqlite.bindingRel &&
      live.sqlite.version === recorded.sqlite.version,
    "PI_RUNTIME_MANIFEST_DRIFT",
  );

  return {
    ...verification,
    manifest: recorded,
  };
}

function recordError(errorLogPath: string | undefined, stage: string, error: unknown): void {
  if (!errorLogPath) return;
  try {
    mkdir(path.dirname(path.resolve(errorLogPath)));
    const entry = {
      at: new Date().toISOString(),
      stage,
      error: error instanceof Error ? error.message : String(error),
    };
    fs.appendFileSync(errorLogPath, JSON.stringify(entry) + "\n", { mode: 0o600 });
  } catch {
    /* best effort */
  }
}

async function withInstallLease<T>(
  base: string,
  lockWaitMs: number,
  fn: () => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + lockWaitMs;
  for (;;) {
    try {
      return await lease(base, fn, "pi-install.lock");
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg === "CONTROLLER_BUSY" && Date.now() < deadline) {
        await delay(150);
        continue;
      }
      throw error;
    }
  }
}

/**
 * Prepare or reuse a lock-protected, relocatable, versioned pi + pi-hermes-memory runtime.
 * Installs cleanly into a staging directory from the checked-in pinned lockfile (`npm ci`),
 * verifies every pinned digest and native SQLite ABI, writes a relative-path manifest,
 * and atomically publishes the versioned directory.
 *
 * Safe for concurrent callers on the same prefix: secondary callers wait on `pi-install.lock`
 * and reuse the verified runtime once published. When already prepared, returns `REUSED`
 * completely offline without invoking npm or network.
 */
export async function preparePiRuntime(
  options: PreparePiRuntimeOptions,
): Promise<PreparePiRuntimeResult> {
  assertMinimumNodeVersion();
  const base = resolveInstallPrefix(options.installPrefix);
  mkdir(base);

  const lockWaitMs = options.lockWaitMs ?? 10 * 60_000;
  return withInstallLease(base, lockWaitMs, async () => {
    const targetDir = path.join(base, versionedRuntimeDirName());
    const manifestPath = path.join(targetDir, "runtime-manifest.json");

    if (fs.existsSync(targetDir) && !options.force) {
      try {
        const verification = verifyPiRuntime(targetDir);
        return {
          status: "REUSED",
          runtimeDir: targetDir,
          manifestPath,
          verification,
        };
      } catch (err) {
        recordError(options.errorLogPath, "verify-existing", err);
        if (!options.repair) {
          throw Error(
            `PI_RUNTIME_EXISTING_INVALID (${targetDir}): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    const stagingDir = path.join(base, `.staging-${versionedRuntimeDirName()}-${randomUUID()}`);
    const stagingHome = path.join(stagingDir, ".install-home");
    const stagingTmp = path.join(stagingDir, ".install-tmp");
    const stagingCache = options.npmCacheDir
      ? path.resolve(options.npmCacheDir)
      : path.join(stagingDir, ".npm-cache");

    mkdir(stagingDir);
    mkdir(stagingHome);
    mkdir(stagingTmp);
    mkdir(stagingCache);

    try {
      const piDir = path.join(repository, "test_case/online/benchmark/pi");
      const pinnedPkgPath = path.join(piDir, "runtime-package.json");
      const pinnedLockPath = path.join(piDir, "runtime-lock.json");
      const pinnedPkgBytes = read(pinnedPkgPath);
      const pinnedLockBytes = read(pinnedLockPath);
      requireThat(
        sha(pinnedPkgBytes) === PI_RUNTIME_PACKAGE_SHA256,
        "PI_SOURCE_PACKAGE_JSON_DIGEST_MISMATCH",
      );
      requireThat(
        sha(pinnedLockBytes) === PI_RUNTIME_LOCKFILE_SHA256,
        "PI_SOURCE_LOCKFILE_DIGEST_MISMATCH",
      );
      fs.writeFileSync(path.join(stagingDir, "package.json"), pinnedPkgBytes, { mode: 0o600 });
      fs.writeFileSync(path.join(stagingDir, "package-lock.json"), pinnedLockBytes, { mode: 0o600 });

      const npmArgs = ["ci", "--no-audit", "--no-fund"];
      if (options.offline) {
        npmArgs.push("--offline");
      }
      if (options.npmRegistry) {
        npmArgs.push("--registry", options.npmRegistry);
      }

      const env: NodeJS.ProcessEnv = {
        ...cleanEnvironment(stagingTmp),
        HOME: stagingHome,
        TMPDIR: stagingTmp,
        npm_config_cache: stagingCache,
        npm_config_userconfig: path.join(stagingHome, ".npmrc"),
        PI_CODING_AGENT_DIR: path.join(stagingHome, ".pi-disabled"),
        PI_OFFLINE: "1",
        PI_TELEMETRY: "0",
        NODE_NO_WARNINGS: "1",
      };

      try {
        execFileSync("npm", npmArgs, {
          cwd: stagingDir,
          env,
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 10 * 60_000,
        });
      } catch (err: any) {
        const stderr = err?.stderr ? String(err.stderr).slice(-1200) : "";
        const stdout = err?.stdout ? String(err.stdout).slice(-600) : "";
        const msg = `PI_NPM_CI_FAILED: ${err?.message ?? String(err)}${stderr ? `\n${stderr}` : ""}${stdout ? `\n${stdout}` : ""}`;
        recordError(options.errorLogPath, "npm-ci", msg);
        throw Error(msg);
      }

      // Remove transient install scratch before hashing/sealing so the runtime dir is clean and relocatable.
      fs.rmSync(stagingHome, { recursive: true, force: true });
      fs.rmSync(stagingTmp, { recursive: true, force: true });
      if (!options.npmCacheDir) {
        fs.rmSync(stagingCache, { recursive: true, force: true });
      }

      const { manifest } = inspectAndBuildManifest(stagingDir);
      writeJSON(path.join(stagingDir, "runtime-manifest.json"), manifest);

      let replacedDir: string | undefined;
      if (fs.existsSync(targetDir)) {
        replacedDir = path.join(base, `.replaced-${randomUUID()}`);
        fs.renameSync(targetDir, replacedDir);
      }
      try {
        fs.renameSync(stagingDir, targetDir);
        syncDir(base);
      } catch (renameErr) {
        if (replacedDir && !fs.existsSync(targetDir)) {
          try {
            fs.renameSync(replacedDir, targetDir);
          } catch {
            /* ignore rollback error */
          }
        }
        throw renameErr;
      }
      if (replacedDir) {
        fs.rmSync(replacedDir, { recursive: true, force: true });
      }

      const verification = verifyPiRuntime(targetDir);
      return {
        status: "INSTALLED",
        runtimeDir: targetDir,
        manifestPath,
        verification,
      };
    } catch (err) {
      recordError(options.errorLogPath, "prepare-pi-runtime", err);
      fs.rmSync(stagingDir, { recursive: true, force: true });
      throw err;
    }
  });
}

/**
 * Ensure a verified pinned pi runtime exists for ordinary verification/tests.
 * Uses `BENCHMARK_PI_RUNTIME_ROOT` if set, otherwise `<repo>/.local/pi-runtime-reusable`.
 * If already prepared and verified, reuses completely offline without touching npm/network;
 * otherwise performs a lock-protected clean `npm ci` install once.
 */
export async function ensurePiRuntime(
  options?: Omit<PreparePiRuntimeOptions, "installPrefix"> & { installPrefix?: string },
): Promise<PreparePiRuntimeResult> {
  const installPrefix = resolveInstallPrefixOrDefault(options?.installPrefix);
  return preparePiRuntime({
    ...options,
    installPrefix,
  });
}
