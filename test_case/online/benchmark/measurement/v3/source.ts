import { execFileSync } from "node:child_process";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  deploymentGuard,
  noLinks,
  read,
  readJSON,
  repository,
  requireThat,
  sha,
} from "../../io.ts";

const coreUrl = "https://github.com/ExplodeCode6324/Secretary.git";
const piUrl = "https://github.com/earendil-works/pi.git";
const pi = "16787ad5b2dc748047f314ca1bfe7708f30f54f3";
const piPath = "src/pi_resource";
const pins = {
  v2: {
    module: "secretary",
    lock: "sut.lock.json",
    commit: "873b66f4b906ff53a62476ff5dd1466649c427f7",
  },
  v3: {
    module: "secretary-v3",
    lock: "sut.v3.lock.json",
    commit: "0cf1b6f703485298998689cb74fd36e6f7c4058a",
  },
};
// Only the #8 executor uses a private, immutable checkout inside the
// benchmark dependency tree. Never silently fall back to the v3 submodule.
export const unitCore = "0fd78858ae022308f0870ccd94bbc67276f65e8d";
export const units = process.argv[2] === "units";
export const longmem = process.argv[2] === "longmem";
export const secretaryRoot = longmem
  ? path.join(repository, ".local/longmem-core")
  : units
    ? path.join(repository, ".local/issue8-core")
    : path.join(repository, "sut", pins.v3.module);
export function verifyUnitCore() {
  const root = secretaryRoot;
  deploymentGuard(repository);
  deploymentGuard(root);
  noLinks(root);
  requireThat(
    units &&
      git(root, "rev-parse", "--show-toplevel") === root &&
      git(root, "rev-parse", "HEAD") === unitCore &&
      !git(
        root,
        "status",
        "--porcelain",
        "--untracked-files=all",
        "--ignored",
        "--ignore-submodules=all",
      ),
    "UNIT_CORE_PIN",
  );
  checkModule(root, "demo_pi/pi_resource", piPath, piUrl, pi);
  const lock = sha(read(path.join(root, "package-lock.json")));
  requireThat(
    lock ===
      sha(read(path.join(repository, "sut/secretary-v3/package-lock.json"))),
    "UNIT_CORE_DEPENDENCIES",
  );
  return { commit: unitCore, pi, dependencies: lock };
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  }).trimEnd();
}
function checkModule(
  parent: string,
  name: string,
  location: string,
  url: string,
  commit: string,
) {
  const dir = path.join(parent, location);
  noLinks(dir);
  noLinks(path.join(parent, ".gitmodules"));
  const key = "submodule." + name;
  requireThat(
    git(
      parent,
      "config",
      "--file",
      ".gitmodules",
      "--get-all",
      key + ".path",
    ) === location &&
      git(
        parent,
        "config",
        "--file",
        ".gitmodules",
        "--get-all",
        key + ".url",
      ) === url &&
      git(parent, "config", "--get-all", key + ".url") === url &&
      git(dir, "config", "--local", "--get-all", "remote.origin.url") === url,
    "V3_MODULE_URL",
  );
  requireThat(
    git(parent, "ls-files", "--stage", "--", location) ===
      "160000 " + commit + " 0\t" + location &&
      git(dir, "rev-parse", "--show-toplevel") === dir &&
      git(dir, "rev-parse", "HEAD") === commit,
    "V3_MODULE_PIN",
  );
  requireThat(
    !git(
      dir,
      "status",
      "--porcelain",
      "--untracked-files=all",
      "--ignored",
      "--ignore-submodules=all",
    ),
    "V3_DIRTY_MODULE",
  );
  return dir;
}
function verifyVersion(base: string, version: keyof typeof pins) {
  const pin = pins[version];
  const lock = read(path.join(base, pin.lock));
  requireThat(
    isDeepStrictEqual(JSON.parse(lock.toString()), {
      version: 1,
      repository: coreUrl,
      commit: pin.commit,
      submodules: { [piPath]: pi },
    }),
    "V3_LOCK_INVALID",
  );
  const root = checkModule(
    base,
    pin.module,
    "sut/" + pin.module,
    coreUrl,
    pin.commit,
  );
  checkModule(root, "demo_pi/pi_resource", piPath, piUrl, pi);
  const recursive = git(root, "submodule", "status", "--recursive").split("\n");
  requireThat(
    recursive.length === 1 &&
      recursive[0].split(" ").slice(0, 3).join(" ") === " " + pi + " " + piPath,
    "V3_RECURSIVE_PIN",
  );
  return {
    commit: pin.commit,
    pi,
    lock: sha(lock),
    dependencies: sha(read(path.join(root, "package-lock.json"))),
  };
}

type PackageLock = {
  name: string;
  packages: Record<string, { name?: string; version?: string }>;
};
/** v3 adds dependencies but must leave every historical dependency pinned. */
function verifyDependencies(base: string) {
  const file = read(path.join(base, "package-lock.json"));
  const lock: PackageLock = JSON.parse(file.toString());
  const manifest = readJSON(path.join(base, "package.json"));
  const old = readJSON<PackageLock>(
    path.join(base, "sut", pins.v2.module, "package-lock.json"),
  );
  const current = readJSON<PackageLock>(
    path.join(base, "sut", pins.v3.module, "package-lock.json"),
  );
  current.name = current.packages[""].name = "secretary-benchmark";
  requireThat(
    isDeepStrictEqual(current, lock) &&
      Object.entries(old.packages).every(
        ([key, val]) => !key || isDeepStrictEqual(lock.packages[key], val),
      ),
    "V3_DEPENDENCY_LOCK",
  );
  const expected = readJSON(
    path.join(base, "sut", pins.v3.module, "package.json"),
  );
  for (const key of ["dependencies", "devDependencies"]) {
    requireThat(
      isDeepStrictEqual(expected[key], manifest[key]),
      "V3_DEPENDENCY_MANIFEST",
    );
    for (const [name, version] of Object.entries(expected[key])) {
      const installed = readJSON(
        path.join(base, "node_modules", name, "package.json"),
      );
      requireThat(
        installed.name === name && installed.version === version,
        "V3_INSTALLED_VERSION",
      );
    }
  }
  return sha(file);
}
export function verifySources(base = repository) {
  deploymentGuard(base);
  requireThat(
    git(base, "rev-parse", "--show-toplevel") === base,
    "V3_SOURCE_ROOT",
  );
  return {
    v2: verifyVersion(base, "v2"),
    v3: verifyVersion(base, "v3"),
    dependencies: verifyDependencies(base),
  };
}

/** Recompute on dispatch and resume, never during offline bundle replay. */
export function sourceFingerprint(base = repository) {
  const sources = verifySources(base);
  requireThat(
    !git(
      base,
      "status",
      "--porcelain",
      "--untracked-files=all",
      "--ignore-submodules=none",
    ),
    "V3_CLEAN_CHECKOUT_REQUIRED",
  );
  const receipt = {
    ...sources,
    benchmark: git(base, "rev-parse", "HEAD"),
    node: process.version,
  };
  return { ...receipt, sha256: sha(JSON.stringify(receipt)) };
}

// This checkout is independent of both historical benchmark gitlinks.
// pi_resource is a dependency of Secretary itself, never a competing system.
export function verifyLongMemCore() {
  const root = secretaryRoot;
  requireThat(longmem, "LONGMEM_ENTRY");
  deploymentGuard(root);
  const commit = "6b12f72597a1ca78cfd7f071fb059225f49cfe5e";
  requireThat(
    git(root, "rev-parse", "--show-toplevel") === root &&
      git(root, "rev-parse", "HEAD") === commit &&
      !git(
        root,
        "status",
        "--porcelain",
        "--untracked-files=all",
        "--ignored",
        "--ignore-submodules=all",
      ),
    "LONGMEM_CORE_DRIFT",
  );
  checkModule(root, "demo_pi/pi_resource", piPath, piUrl, pi);
  const core = readJSON<PackageLock>(path.join(root, "package-lock.json"));
  core.name = core.packages[""].name = "secretary-benchmark";
  const lock = read(path.join(repository, "package-lock.json"));
  requireThat(
    isDeepStrictEqual(core, JSON.parse(lock.toString())),
    "LONGMEM_DEPENDENCIES",
  );
  return { commit, pi, dependencies: sha(lock) };
}
export function longMemSource() {
  deploymentGuard(repository);
  const receipt = {
    core: verifyLongMemCore(),
    benchmark: git(repository, "rev-parse", "HEAD"),
    node: process.version,
  };
  requireThat(
    !git(
      repository,
      "status",
      "--porcelain",
      "--untracked-files=all",
      "--ignore-submodules=all",
    ),
    "LONGMEM_DIRTY",
  );
  return { ...receipt, sha256: sha(JSON.stringify(receipt)) };
}
