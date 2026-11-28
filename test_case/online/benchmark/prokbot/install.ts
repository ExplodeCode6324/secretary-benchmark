import { requireThat } from "../io.ts";
import {
  assertBoxIdentityMatches,
  assertDockerPrerequisites,
  PROKBOT_BASE_IMAGES,
  PROKBOT_BOX_CONFIG_DIGEST,
  PROKBOT_BOX_LOCAL_TAG,
  PROKBOT_BOX_MANIFEST_DIGEST,
  PROKBOT_BOX_REPOSITORY,
  PROKBOT_HOST_ARCHIVE_SHA256,
  PROKBOT_HOST_ARCHIVE_URL,
  PROKBOT_HOST_ARCHIVE_VERSION,
  PROKBOT_HOST_IMAGE_TAG,
  PROKBOT_HOST_SOURCE_SHA256,
  PROKBOT_MIN_FREE_DISK_BYTES_FOR_BOX_PULL,
  PROKBOT_MIN_FREE_DISK_BYTES_FOR_BUILD,
  PROKBOT_RUNTIME_SCHEMA,
  PROKBOT_UPSTREAM_COMMIT,
  PROKBOT_UPSTREAM_LICENSE,
  PROKBOT_UPSTREAM_REPO,
} from "./pin.ts";
import { execOnRuntimeHost, type ProkBotExecutorConfig } from "./guest.ts";

export interface ProkBotBuildManifest {
  schema: typeof PROKBOT_RUNTIME_SCHEMA;
  builtAt: string;
  cacheDir: string;
  hostArch: string;
  upstream: {
    repo: string;
    commit: string;
    licenseSpdx: string;
    licenseSha256: string;
    manifestSha256: string;
    archiveVersion: string;
    archiveSha256: string;
    hostLibraryProvenanceSha256: string;
  };
  images: {
    hostTag: string;
    hostImageId: string;
    hostArch: string;
    hostSizeBytes: number;
    boxTag: string;
    boxImageId: string;
    boxArch: string;
    boxSizeBytes: number;
    boxManifestDigest: string;
    boxConfigDigest: string;
    baseImages: {
      nodeBookwormSlimId: string | null;
      busyboxId: string | null;
    };
  };
}

export interface ProkBotRuntimeVerification {
  schema: typeof PROKBOT_RUNTIME_SCHEMA;
  verifiedAt: string;
  cacheDir: string;
  manifestPath: string;
  hostArch: string;
  hostKernel: string;
  emulation: {
    rosettaRegistered: boolean;
    qemuAmd64Registered: boolean;
    activeEngine: "rosetta" | "qemu-x86_64" | "native-x86_64" | "none";
    boxProbeArch: string;
    boxProbeGrepOk: boolean;
    boxProbeNodeVersion: string | null;
    emulated: boolean;
  };
  docker: {
    engineVersion: string;
    apiVersion: string;
    composeVersion: string;
  };
  disk: {
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
  };
  upstream: ProkBotBuildManifest["upstream"] & { manifestVerified: true };
  images: ProkBotBuildManifest["images"];
}

export interface PrepareProkBotRuntimeOptions {
  cacheDir?: string;
  force?: boolean;
  offline?: boolean;
}

export interface PrepareProkBotRuntimeResult {
  status: "INSTALLED" | "REUSED";
  verification: ProkBotRuntimeVerification;
}

export interface ProkBotEnvironmentSnapshot {
  cacheDir: string;
  manifestPath: string;
  savedManifest: ProkBotBuildManifest | null;
  hostArch: string;
  hostKernel: string;
  docker: { engineVersion: string; apiVersion: string; composeVersion: string };
  disk: { totalBytes: number; usedBytes: number; availableBytes: number };
  repoHead: string | null;
  licenseOk: boolean;
  licenseSha256: string | null;
  manifestOk: boolean;
  manifestSha256: string | null;
  manifestError: string | null;
  archiveSha256: string | null;
  hostImage: {
    id: string;
    arch: string;
    os: string;
    size: number;
    internalHostVersion: string | null;
    hostLibraryProvenanceSha256: string | null;
  } | null;
  boxImage: { id: string; arch: string; os: string; size: number } | null;
  nodeImage: { id: string; arch: string; os: string; size: number } | null;
  busyboxImage: { id: string; arch: string; os: string; size: number } | null;
  rosettaRegistered: boolean;
  qemuAmd64Registered: boolean;
  boxProbeArch: string | null;
  boxProbeGrepOk: boolean;
  boxProbeNodeVersion: string | null;
}

const INSPECT_SCRIPT = `
import json, os, shutil, subprocess, sys, hashlib
from pathlib import Path

cache = Path(sys.argv[1]).expanduser().resolve()
expected_archive_sha = sys.argv[2]
expected_box_manifest = sys.argv[3]
expected_box_config = sys.argv[4]
expected_host_sources = json.loads(sys.argv[5])
host_tag = sys.argv[6]
box_tag = sys.argv[7]
host_rev = sys.argv[8]
skip_emulation_probe = sys.argv[9] == "1"

def out(cmd, check=True, timeout=60):
    r = subprocess.run(cmd, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if check and r.returncode != 0:
        raise RuntimeError(f"CMD_FAILED {' '.join(cmd)}: {(r.stderr or r.stdout).strip()[:400]}")
    return r

def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

uname_m = out(["uname", "-m"]).stdout.strip()
uname_r = out(["uname", "-r"]).stdout.strip()
engine_ver = out(["docker", "version", "--format", "{{.Server.Version}}"]).stdout.strip()
api_ver = out(["docker", "version", "--format", "{{.Server.APIVersion}}"]).stdout.strip()
compose_ver = out(["docker", "compose", "version", "--short"]).stdout.strip()
du = shutil.disk_usage("/")

repo_dir = cache / "ProkBot"
archive_path = cache / "inputs" / f"sand-host-bundle-{host_rev}.tgz"
manifest_file = cache / "prokbot-runtime-manifest.json"
saved_manifest = None
if manifest_file.is_file():
    saved_manifest = json.loads(manifest_file.read_text("utf-8"))

repo_head = None
license_ok = False
license_sha = None
manifest_ok = False
manifest_sha = None
manifest_error = None
if (repo_dir / ".git").exists():
    repo_head = out(["git", "-C", str(repo_dir), "rev-parse", "HEAD"]).stdout.strip()
    lpath = repo_dir / "LICENSE"
    if lpath.is_file():
        lic = lpath.read_text("utf-8", "replace")
        license_ok = "LicenseRef-ProkBot-Noncommercial-1.0" in lic
        license_sha = sha256_file(lpath)
    mpath = repo_dir / "host/recipes/host/manifest.json"
    if mpath.is_file():
        manifest_sha = sha256_file(mpath)
        m = json.loads(mpath.read_text("utf-8"))
        if (
            m.get("archive", {}).get("sha256") == expected_archive_sha
            and m.get("box", {}).get("manifestDigest") == expected_box_manifest
            and m.get("box", {}).get("configDigest") == expected_box_config
            and m.get("sourceSha256") == expected_host_sources
        ):
            manifest_ok = True
        else:
            manifest_error = "UPSTREAM_MANIFEST_PIN_MISMATCH"

archive_sha = sha256_file(archive_path) if archive_path.is_file() else None

def inspect_img(ref):
    r = out(["docker", "image", "inspect", ref], check=False)
    if r.returncode != 0:
        return None
    arr = json.loads(r.stdout)
    if not arr:
        return None
    d = arr[0]
    return {
        "id": d.get("Id"),
        "arch": d.get("Architecture"),
        "os": d.get("Os"),
        "size": d.get("Size", 0),
    }

host_img = inspect_img(host_tag)
if host_img:
    # Verify internal pinned Host revision & seed provenance inside the built Host image (read-only, --network none).
    probe = out([
        "docker", "run", "--rm", "--network", "none", "--read-only",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--entrypoint", "/exec-daemon/node", host_img["id"], "-e",
        f"const fs=require('fs'),c=require('crypto');"
        f"const v=fs.readFileSync('/opt/grokbot/artifacts/host-{host_rev}/sand-host/version','utf8').trim();"
        f"const p=c.createHash('sha256').update(fs.readFileSync('/opt/grokbot/seed/host-library-provenance.json')).digest('hex');"
        f"console.log(JSON.stringify({{version:v,prov:p}}));"
    ], check=False, timeout=20)
    if probe.returncode == 0:
        try:
            parsed = json.loads(probe.stdout.strip())
            host_img["internalHostVersion"] = parsed.get("version")
            host_img["hostLibraryProvenanceSha256"] = parsed.get("prov")
        except Exception:
            host_img["internalHostVersion"] = None
            host_img["hostLibraryProvenanceSha256"] = None
    else:
        host_img["internalHostVersion"] = None
        host_img["hostLibraryProvenanceSha256"] = None

box_img = inspect_img(box_tag) or inspect_img(expected_box_manifest)
node_img = inspect_img("node:22-bookworm-slim")
busybox_img = inspect_img("busybox:1.37")

rosetta = Path("/proc/sys/fs/binfmt_misc/rosetta").exists()
qemu_x86 = Path("/proc/sys/fs/binfmt_misc/qemu-x86_64").exists()

box_probe_arch = None
box_probe_grep_ok = False
box_probe_node_ver = None
if box_img and not skip_emulation_probe:
    pr = out([
        "docker", "run", "--rm", "--platform", "linux/amd64",
        "--network", "none", "--read-only", "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--entrypoint", "/bin/sh",
        box_img["id"], "-c",
        "set -eu; echo ARCH=$(uname -m); echo GREP=$(printf prokbot_ok | grep -o prokbot_ok); echo NODE=$(/exec-daemon/node -v)",
    ], check=False, timeout=25)
    if pr.returncode == 0:
        for line in pr.stdout.splitlines():
            if line.startswith("ARCH="):
                box_probe_arch = line.split("=", 1)[1].strip()
            elif line.startswith("GREP="):
                box_probe_grep_ok = line.split("=", 1)[1].strip() == "prokbot_ok"
            elif line.startswith("NODE="):
                box_probe_node_ver = line.split("=", 1)[1].strip()

print(json.dumps({
    "cacheDir": str(cache),
    "manifestPath": str(manifest_file),
    "savedManifest": saved_manifest,
    "hostArch": uname_m,
    "hostKernel": uname_r,
    "docker": {
        "engineVersion": engine_ver,
        "apiVersion": api_ver,
        "composeVersion": compose_ver,
    },
    "disk": {
        "totalBytes": du.total,
        "usedBytes": du.used,
        "availableBytes": du.free,
    },
    "repoHead": repo_head,
    "licenseOk": license_ok,
    "licenseSha256": license_sha,
    "manifestOk": manifest_ok,
    "manifestSha256": manifest_sha,
    "manifestError": manifest_error,
    "archiveSha256": archive_sha,
    "hostImage": host_img,
    "boxImage": box_img,
    "nodeImage": node_img,
    "busyboxImage": busybox_img,
    "rosettaRegistered": rosetta,
    "qemuAmd64Registered": qemu_x86,
    "boxProbeArch": box_probe_arch,
    "boxProbeGrepOk": box_probe_grep_ok,
    "boxProbeNodeVersion": box_probe_node_ver,
}))
`;

function resolveEmulationEngine(snap: ProkBotEnvironmentSnapshot): ProkBotRuntimeVerification["emulation"]["activeEngine"] {
  if (snap.hostArch === "x86_64" || snap.hostArch === "amd64") return "native-x86_64";
  if (snap.rosettaRegistered) return "rosetta";
  if (snap.qemuAmd64Registered) return "qemu-x86_64";
  return "none";
}

function assertSnapshotInputsAndImagesValid(
  snap: ProkBotEnvironmentSnapshot,
  options: { skipEmulationProbe?: boolean } = {},
): void {
  assertDockerPrerequisites(snap.docker);
  requireThat(
    snap.repoHead === PROKBOT_UPSTREAM_COMMIT,
    `PROKBOT_UPSTREAM_COMMIT_MISMATCH: expected ${PROKBOT_UPSTREAM_COMMIT}, got ${String(snap.repoHead)}`,
  );
  requireThat(snap.licenseOk && Boolean(snap.licenseSha256), `PROKBOT_LICENSE_MISMATCH: missing ${PROKBOT_UPSTREAM_LICENSE}`);
  requireThat(
    snap.manifestOk && Boolean(snap.manifestSha256),
    `PROKBOT_UPSTREAM_MANIFEST_INVALID: ${snap.manifestError ?? "missing recipes/host/manifest.json"}`,
  );
  requireThat(
    snap.archiveSha256 === PROKBOT_HOST_ARCHIVE_SHA256,
    `PROKBOT_HOST_ARCHIVE_DIGEST_MISMATCH: expected ${PROKBOT_HOST_ARCHIVE_SHA256}, got ${String(snap.archiveSha256)}`,
  );
  requireThat(snap.boxImage !== null, `PROKBOT_BOX_IMAGE_MISSING: ${PROKBOT_BOX_LOCAL_TAG}`);
  assertBoxIdentityMatches(snap.boxImage.id);
  requireThat(
    snap.boxImage.arch === "amd64",
    `PROKBOT_BOX_ARCH_MISMATCH: expected amd64, got ${snap.boxImage.arch}`,
  );
  if (!options.skipEmulationProbe) {
    requireThat(
      snap.boxProbeArch === "x86_64",
      `PROKBOT_BOX_AMD64_PROBE_FAILED: expected x86_64, got ${String(snap.boxProbeArch)}`,
    );
    requireThat(
      snap.boxProbeGrepOk,
      "PROKBOT_BOX_AMD64_GREP_PROBE_FAILED: amd64 emulator failed grep /proc/self/maps check (upgrade to Rosetta or QEMU >= 9)",
    );
    requireThat(
      Boolean(snap.boxProbeNodeVersion && snap.boxProbeNodeVersion.startsWith("v22.")),
      `PROKBOT_BOX_NODE_PROBE_FAILED: got ${String(snap.boxProbeNodeVersion)}`,
    );
  }
  requireThat(snap.hostImage !== null, `PROKBOT_HOST_IMAGE_MISSING: ${PROKBOT_HOST_IMAGE_TAG}`);
  const expectedHostDockerArch =
    snap.hostArch === "aarch64" || snap.hostArch === "arm64" ? "arm64" : "amd64";
  requireThat(
    snap.hostImage.arch === expectedHostDockerArch,
    `PROKBOT_HOST_ARCH_MISMATCH: expected ${expectedHostDockerArch}, got ${snap.hostImage.arch}`,
  );
  requireThat(
    snap.hostImage.internalHostVersion === PROKBOT_HOST_ARCHIVE_VERSION,
    `PROKBOT_HOST_IMAGE_INTERNAL_VERSION_MISMATCH: expected ${PROKBOT_HOST_ARCHIVE_VERSION}, got ${String(snap.hostImage.internalHostVersion)}`,
  );
  requireThat(
    typeof snap.hostImage.hostLibraryProvenanceSha256 === "string" &&
      snap.hostImage.hostLibraryProvenanceSha256.length === 64,
    "PROKBOT_HOST_IMAGE_PROVENANCE_MISSING",
  );
}

/**
 * Pure verification of a runtime snapshot against its recorded build manifest.
 * Never mutates or overwrites the manifest; rejects mutable-tag repointing or base/input drift.
 */
export function verifySnapshotAgainstManifest(
  snap: ProkBotEnvironmentSnapshot,
  options: { skipEmulationProbe?: boolean } = {},
): ProkBotRuntimeVerification {
  assertSnapshotInputsAndImagesValid(snap, options);

  const saved = snap.savedManifest;
  requireThat(
    saved !== null && typeof saved === "object",
    `PROKBOT_RUNTIME_MANIFEST_MISSING: run prepare to record immutable build provenance at ${snap.manifestPath}`,
  );
  requireThat(
    saved.schema === PROKBOT_RUNTIME_SCHEMA,
    `PROKBOT_RUNTIME_MANIFEST_SCHEMA_MISMATCH: got ${String(saved.schema)}`,
  );
  requireThat(
    saved.upstream?.commit === PROKBOT_UPSTREAM_COMMIT &&
      saved.upstream?.archiveSha256 === PROKBOT_HOST_ARCHIVE_SHA256 &&
      saved.upstream?.licenseSha256 === snap.licenseSha256 &&
      saved.upstream?.manifestSha256 === snap.manifestSha256 &&
      saved.upstream?.hostLibraryProvenanceSha256 === snap.hostImage!.hostLibraryProvenanceSha256,
    "PROKBOT_UPSTREAM_PROVENANCE_DRIFT: cached build inputs or internal provenance no longer match recorded manifest",
  );
  requireThat(
    saved.images?.hostTag === PROKBOT_HOST_IMAGE_TAG &&
      saved.images?.hostImageId === snap.hostImage!.id,
    `PROKBOT_HOST_IMAGE_DRIFT: tag ${PROKBOT_HOST_IMAGE_TAG} points to ${snap.hostImage!.id}, expected recorded ${String(saved.images?.hostImageId)}`,
  );
  requireThat(
    saved.images?.boxImageId === snap.boxImage!.id,
    `PROKBOT_BOX_IMAGE_DRIFT: expected recorded ${String(saved.images?.boxImageId)}, got ${snap.boxImage!.id}`,
  );
  if (saved.images?.baseImages?.nodeBookwormSlimId && snap.nodeImage) {
    requireThat(
      saved.images.baseImages.nodeBookwormSlimId === snap.nodeImage.id,
      `PROKBOT_BASE_IMAGE_DRIFT (node:22-bookworm-slim): expected ${saved.images.baseImages.nodeBookwormSlimId}, got ${snap.nodeImage.id}`,
    );
  }
  if (saved.images?.baseImages?.busyboxId && snap.busyboxImage) {
    requireThat(
      saved.images.baseImages.busyboxId === snap.busyboxImage.id,
      `PROKBOT_BASE_IMAGE_DRIFT (busybox:1.37): expected ${saved.images.baseImages.busyboxId}, got ${snap.busyboxImage.id}`,
    );
  }

  return {
    schema: PROKBOT_RUNTIME_SCHEMA,
    verifiedAt: new Date().toISOString(),
    cacheDir: snap.cacheDir,
    manifestPath: snap.manifestPath,
    hostArch: snap.hostArch,
    hostKernel: snap.hostKernel,
    emulation: {
      rosettaRegistered: snap.rosettaRegistered,
      qemuAmd64Registered: snap.qemuAmd64Registered,
      activeEngine: resolveEmulationEngine(snap),
      boxProbeArch: snap.boxProbeArch ?? "skipped",
      boxProbeGrepOk: snap.boxProbeGrepOk,
      boxProbeNodeVersion: snap.boxProbeNodeVersion,
      emulated: snap.hostArch !== "x86_64" && snap.hostArch !== "amd64",
    },
    docker: snap.docker,
    disk: snap.disk,
    upstream: {
      ...saved.upstream,
      manifestVerified: true,
    },
    images: saved.images,
  };
}

export function inspectProkBotEnvironment(
  executor: ProkBotExecutorConfig,
  options: { cacheDir?: string; skipEmulationProbe?: boolean } = {},
): ProkBotEnvironmentSnapshot {
  const cacheDir = options.cacheDir ?? executor.cacheDir ?? "~/prokbot-cache";
  const res = execOnRuntimeHost(
    executor,
    "python3",
    [
      "-c",
      INSPECT_SCRIPT,
      cacheDir,
      PROKBOT_HOST_ARCHIVE_SHA256,
      PROKBOT_BOX_MANIFEST_DIGEST,
      PROKBOT_BOX_CONFIG_DIGEST,
      JSON.stringify(PROKBOT_HOST_SOURCE_SHA256),
      PROKBOT_HOST_IMAGE_TAG,
      PROKBOT_BOX_LOCAL_TAG,
      PROKBOT_HOST_ARCHIVE_VERSION,
      options.skipEmulationProbe ? "1" : "0",
    ],
    { timeoutMs: 90_000 },
  );
  return JSON.parse(res.stdout.trim()) as ProkBotEnvironmentSnapshot;
}

/**
 * Strictly read-only runtime verification. Never mutates or rewrites prokbot-runtime-manifest.json.
 * Rejects missing manifest, mutable Host tag drift, changed base images, or tampered inputs.
 */
export function verifyProkBotRuntime(
  executor: ProkBotExecutorConfig,
  options: { cacheDir?: string; skipEmulationProbe?: boolean } = {},
): ProkBotRuntimeVerification {
  const snap = inspectProkBotEnvironment(executor, options);
  return verifySnapshotAgainstManifest(snap, options);
}

function writeBuildManifest(
  executor: ProkBotExecutorConfig,
  snap: ProkBotEnvironmentSnapshot,
): ProkBotBuildManifest {
  assertSnapshotInputsAndImagesValid(snap);
  const manifest: ProkBotBuildManifest = {
    schema: PROKBOT_RUNTIME_SCHEMA,
    builtAt: new Date().toISOString(),
    cacheDir: snap.cacheDir,
    hostArch: snap.hostArch,
    upstream: {
      repo: PROKBOT_UPSTREAM_REPO,
      commit: PROKBOT_UPSTREAM_COMMIT,
      licenseSpdx: PROKBOT_UPSTREAM_LICENSE,
      licenseSha256: snap.licenseSha256!,
      manifestSha256: snap.manifestSha256!,
      archiveVersion: PROKBOT_HOST_ARCHIVE_VERSION,
      archiveSha256: PROKBOT_HOST_ARCHIVE_SHA256,
      hostLibraryProvenanceSha256: snap.hostImage!.hostLibraryProvenanceSha256!,
    },
    images: {
      hostTag: PROKBOT_HOST_IMAGE_TAG,
      hostImageId: snap.hostImage!.id,
      hostArch: snap.hostImage!.arch,
      hostSizeBytes: snap.hostImage!.size,
      boxTag: PROKBOT_BOX_LOCAL_TAG,
      boxImageId: snap.boxImage!.id,
      boxArch: snap.boxImage!.arch,
      boxSizeBytes: snap.boxImage!.size,
      boxManifestDigest: PROKBOT_BOX_MANIFEST_DIGEST,
      boxConfigDigest: PROKBOT_BOX_CONFIG_DIGEST,
      baseImages: {
        nodeBookwormSlimId: snap.nodeImage?.id ?? null,
        busyboxId: snap.busyboxImage?.id ?? null,
      },
    },
  };

  execOnRuntimeHost(
    executor,
    "python3",
    [
      "-c",
      'import os, sys, pathlib; p = pathlib.Path(sys.argv[1]); p.parent.mkdir(parents=True, exist_ok=True); tmp = p.with_suffix(".json.tmp"); tmp.write_text(sys.stdin.read(), encoding="utf-8"); os.chmod(tmp, 0o600); tmp.replace(p)',
      snap.manifestPath,
    ],
    { input: JSON.stringify(manifest, null, 2) + "\n", timeoutMs: 15_000 },
  );
  return manifest;
}

const PREPARE_SCRIPT = `
import hashlib, json, os, shutil, subprocess, sys, urllib.request
from pathlib import Path

cfg = json.loads(sys.stdin.read())
cache = Path(cfg["cacheDir"]).expanduser().resolve()
cache.mkdir(parents=True, exist_ok=True)
(cache / "inputs").mkdir(parents=True, exist_ok=True)

def run(cmd, cwd=None, check=True):
    r = subprocess.run(cmd, cwd=cwd, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if check and r.returncode != 0:
        raise RuntimeError(f"PREPARE_CMD_FAILED {' '.join(cmd)}: {(r.stderr or r.stdout).strip()[:600]}")
    return r

def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def has_img(ref):
    return run(["docker", "image", "inspect", ref], check=False).returncode == 0

box_present = has_img(cfg["boxTag"]) or has_img(cfg["boxManifest"])
free_bytes = shutil.disk_usage("/").free
required_bytes = cfg["minFreeBuild"] if box_present else cfg["minFreeBoxPull"]
if free_bytes < required_bytes:
    raise RuntimeError(
        f"PROKBOT_INSUFFICIENT_DISK_SPACE: need>={required_bytes} bytes "
        f"({required_bytes/1024/1024/1024:.2f} GiB), available={free_bytes} bytes "
        f"({free_bytes/1024/1024/1024:.2f} GiB), box_present={box_present}"
    )

repo_dir = cache / "ProkBot"
if not (repo_dir / ".git").exists() or run(["git", "-C", str(repo_dir), "rev-parse", "HEAD"], check=False).stdout.strip() != cfg["commit"]:
    if cfg["offline"]:
        raise RuntimeError("PROKBOT_OFFLINE_MISSING_UPSTREAM_REPO")
    shutil.rmtree(repo_dir, ignore_errors=True)
    repo_dir.mkdir(parents=True, exist_ok=True)
    run(["git", "init"], cwd=str(repo_dir))
    run(["git", "remote", "add", "origin", cfg["repo"]], cwd=str(repo_dir))
    run(["git", "fetch", "--depth", "1", "origin", cfg["commit"]], cwd=str(repo_dir))
    run(["git", "checkout", "--detach", "FETCH_HEAD"], cwd=str(repo_dir))

archive = cache / "inputs" / f"sand-host-bundle-{cfg['archiveVersion']}.tgz"
if not archive.is_file() or sha256_file(archive) != cfg["archiveSha256"]:
    if cfg["offline"]:
        raise RuntimeError(f"PROKBOT_OFFLINE_MISSING_HOST_ARCHIVE: expected sha256={cfg['archiveSha256']}")
    tmp = archive.with_suffix(".tgz.tmp")
    try:
        with urllib.request.urlopen(cfg["archiveUrl"], timeout=120) as resp, open(tmp, "wb") as out:
            shutil.copyfileobj(resp, out)
    except Exception as e:
        raise RuntimeError(f"PROKBOT_UPSTREAM_ARCHIVE_UNAVAILABLE ({cfg['archiveUrl']} expected={cfg['archiveSha256']}): {e}")
    actual = sha256_file(tmp)
    if actual != cfg["archiveSha256"]:
        tmp.unlink(missing_ok=True)
        raise RuntimeError(f"PROKBOT_HOST_ARCHIVE_DIGEST_MISMATCH: expected={cfg['archiveSha256']} actual={actual}")
    tmp.replace(archive)

host_arch = "arm64" if os.uname().machine in ("aarch64", "arm64") else "amd64"

def ensure_base(tag, mirror, platform):
    if has_img(tag):
        return
    if cfg["offline"]:
        raise RuntimeError(f"PROKBOT_OFFLINE_MISSING_BASE_IMAGE: {tag}")
    r = run(["docker", "pull", "--platform", platform, tag], check=False)
    if r.returncode != 0:
        run(["docker", "pull", "--platform", platform, mirror])
        run(["docker", "tag", mirror, tag])

ensure_base(cfg["busyboxTag"], cfg["busyboxMirror"], "linux/amd64")
ensure_base(cfg["nodeTag"], cfg["nodeMirror"], f"linux/{host_arch}")

build = run(
    ["python3", "release/build-docker.py", "--host-archive", str(archive), "--image", cfg["hostTag"]],
    cwd=str(repo_dir / "host"),
)
run(["docker", "tag", cfg["hostTag"], "grokbot-host:local"])
print(build.stdout.strip())
`;

export function prepareProkBotRuntime(
  executor: ProkBotExecutorConfig,
  options: PrepareProkBotRuntimeOptions = {},
): PrepareProkBotRuntimeResult {
  const cacheDir = options.cacheDir ?? executor.cacheDir ?? "~/prokbot-cache";
  const preSnap = inspectProkBotEnvironment(executor, { cacheDir });

  if (!options.force) {
    // 1. If a recorded manifest exists, verify strictly against it. NEVER silently overwrite a drifted manifest!
    if (preSnap.savedManifest !== null) {
      const verified = verifySnapshotAgainstManifest(preSnap);
      return { status: "REUSED", verification: verified };
    }
    // 2. If all verified pinned inputs & built images already exist in cache without a manifest yet,
    //    verify internal d0a4baa provenance and record the immutable build manifest once (offline-safe).
    try {
      assertSnapshotInputsAndImagesValid(preSnap);
      writeBuildManifest(executor, preSnap);
      const verification = verifyProkBotRuntime(executor, { cacheDir });
      return { status: "REUSED", verification };
    } catch {
      /* Need full build/install below */
    }
  }

  const payload = {
    cacheDir,
    offline: options.offline === true,
    repo: PROKBOT_UPSTREAM_REPO,
    commit: PROKBOT_UPSTREAM_COMMIT,
    archiveVersion: PROKBOT_HOST_ARCHIVE_VERSION,
    archiveUrl: PROKBOT_HOST_ARCHIVE_URL,
    archiveSha256: PROKBOT_HOST_ARCHIVE_SHA256,
    boxTag: PROKBOT_BOX_LOCAL_TAG,
    boxManifest: `${PROKBOT_BOX_REPOSITORY}@${PROKBOT_BOX_MANIFEST_DIGEST}`,
    hostTag: PROKBOT_HOST_IMAGE_TAG,
    busyboxTag: PROKBOT_BASE_IMAGES.busybox.tag,
    busyboxMirror: PROKBOT_BASE_IMAGES.busybox.officialMirror,
    nodeTag: PROKBOT_BASE_IMAGES.nodeBookwormSlim.tag,
    nodeMirror: PROKBOT_BASE_IMAGES.nodeBookwormSlim.officialMirror,
    minFreeBuild: PROKBOT_MIN_FREE_DISK_BYTES_FOR_BUILD,
    minFreeBoxPull: PROKBOT_MIN_FREE_DISK_BYTES_FOR_BOX_PULL,
  };

  execOnRuntimeHost(executor, "python3", ["-c", PREPARE_SCRIPT], {
    input: JSON.stringify(payload),
    timeoutMs: 900_000,
  });

  const postSnap = inspectProkBotEnvironment(executor, { cacheDir });
  writeBuildManifest(executor, postSnap);
  const verification = verifyProkBotRuntime(executor, { cacheDir });
  return { status: "INSTALLED", verification };
}
