#!/usr/bin/env python3
"""
Headless native ProkBot run daemon (Package B).
Runs inside the Linux Docker host (locally on Linux or inside the dedicated Linux VM via stdin/stdout JSONL).
Uses only Python 3 standard library. Never writes credentials or raw pairing/device tokens to stdout.

Ownership & safety guarantees:
- Validates brokerMode ("external" default; "offline_fixture" explicit only) BEFORE acquiring locks or mutating state.
- Acquires exclusive non-blocking per-project fcntl.flock BEFORE inspecting/allocating run_dir or Docker resources.
- Refuses collisions with any pre-existing run_dir, container, network, or volume without mutating or deleting them.
- Stamps unique per-run owner labels on every created container, network, and volume, and verifies exact owner labels
  before removing any resource during stop, failed-start rollback, or unexpected stdin EOF.
"""
import base64
import errno
import fcntl
import hashlib
import http.cookiejar
import http.server
import json
import os
import re
import secrets
import selectors
import shutil
import socket
import subprocess
import sys
import threading
import time
import uuid
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from datetime import datetime
from uuid import uuid4

PROJECT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,44}$")
UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)

# Bounded retry is allowed ONLY for idempotent read-only Host endpoints. Non-idempotent writes
# (sendPrompt message delivery, createAgent, admin POST/PUT) are NEVER retried: an unknown
# dispatch must never be replayed into a duplicate effect.
READ_ONLY_API_METHODS = frozenset({"listAgents", "getAgentTranscript", "getAgentMemories"})
READ_ONLY_ADMIN_GET_PATHS = frozenset({"/health"})
# Bounded window (6 attempts / 0.5+1+2+4+8 = 15.5s) is wide enough to ride out a short
# Host 502 blip, and is only ever entered for a whitelisted idempotent read on HTTP 502
# while the Host container is running (or its exit is unconfirmed).
READ_ONLY_RETRY_ATTEMPTS = 6
READ_ONLY_RETRY_BACKOFF_S = (0.5, 1.0, 2.0, 4.0, 8.0)
TRANSIENT_READ_ONLY_HTTP_STATUS = 502
READ_ONLY_DIAGNOSTIC_LIMIT = 200

LABEL_MANAGED = "io.secretary.benchmark.managed"
LABEL_PROJECT = "io.secretary.benchmark.project"
LABEL_OWNER = "io.secretary.benchmark.owner"
LABEL_RETAINED = "io.secretary.benchmark.retained"

SHELL_GUARD_PATH = "/opt/prok-shell-guard/native-shell-guard.mjs"
SHELL_ATTESTATION_PATH = "/opt/prok-shell-guard/native-shell-attestation.mjs"
SHELL_WRAPPER_SHA256 = "a5be868b71e00f3c91cdb28cc3c227f41136a99d5f2c812cd420104612830df8"
SHELL_WRAPPER_INSERT = '  (await import("/opt/prok-shell-guard/native-shell-guard.mjs")).installNativeShellGuard();\n'

MEMORY_OBSERVER_PATH = "/opt/prok-observer/native-memory-observer.mjs"
MEMORY_WRAPPER_PATH = "/opt/grokbot/runtime/host-capabilities.mjs"
MEMORY_WRAPPER_BASE_SHA256 = "3915a8ab48e600a16a11df6f938bc8fd2e6ef92df70c2e088e3b9a5fb7b8502d"
MEMORY_WRAPPER_OVERLAY_SHA256 = "62f9498691a8db64a95727b5a38848c1298d9830c90cc2bcbb5d83b68c1db115"
MEMORY_LIBRARY_SHA256 = "a859b8720fe655cb7fa5b493b974a577b7ff248792f1dce20136a96895818062"
MEMORY_WRAPPER_ANCHOR = "  const service = await extension.start({ ...context, deps: { ...context.deps, experiments } });\n"
MEMORY_WRAPPER_INSERT = '  try { (await import("/opt/prok-observer/native-memory-observer.mjs")).attachNativeMemoryObserver(service); } catch {}\n'


def memory_wrapper_overlay(source):
    if sha256_text(source) != MEMORY_WRAPPER_BASE_SHA256:
        raise RuntimeError("PROKBOT_MEMORY_OBSERVER_WRAPPER_BASE_MISMATCH")
    if source.count(MEMORY_WRAPPER_ANCHOR) != 1:
        raise RuntimeError("PROKBOT_MEMORY_OBSERVER_WRAPPER_ANCHOR_MISMATCH")
    overlay = source.replace(MEMORY_WRAPPER_ANCHOR, MEMORY_WRAPPER_ANCHOR + MEMORY_WRAPPER_INSERT)
    if sha256_text(overlay) != MEMORY_WRAPPER_OVERLAY_SHA256:
        raise RuntimeError("PROKBOT_MEMORY_OBSERVER_WRAPPER_OVERLAY_MISMATCH")
    return overlay


def memory_observer_source(data):
    enabled = data.get("observeMemoryCompletion", False)
    if not isinstance(enabled, bool):
        raise RuntimeError("PROKBOT_INVALID_MEMORY_OBSERVER_OPTION")
    if not enabled:
        if "memoryObserverSourceBase64" in data or "memoryObserverSha256" in data:
            raise RuntimeError("PROKBOT_MEMORY_OBSERVER_NOT_OPTED_IN")
        return None
    try:
        source = base64.b64decode(data["memoryObserverSourceBase64"], validate=True)
        expected = data["memoryObserverSha256"]
        if not source or not isinstance(expected, str) or hashlib.sha256(source).hexdigest() != expected:
            raise ValueError("source digest")
        source.decode("utf-8")
        return source
    except (KeyError, ValueError, TypeError):
        raise RuntimeError("PROKBOT_MEMORY_OBSERVER_SOURCE_MISMATCH") from None

SCOPED_MEMORY_SUBPATHS = [
    ("agents", "runtime/host-data/agents", "/data/runtime/host-data/agents"),
    ("user-memory", "runtime/host-data/user-memory", "/data/runtime/host-data/user-memory"),
    ("workflows", "runtime/host-data/workflows", "/data/runtime/host-data/workflows"),
    ("plugins", "runtime/host-data/plugins", "/data/runtime/host-data/plugins"),
    ("managed-skills", "runtime/host-data/managed-skills", "/data/runtime/host-data/managed-skills"),
]

FROZEN_HARNESS = {
    "dreaming": True,
    "browserUse": False,
    "userForm": False,
    "browserLoginImport": False,
    "passkeys": False,
    "macComputer": False,
    "teachTask": False,
}

FORBIDDEN_TOOL_RES = [
    re.compile(r"^sand_browser_use", re.I),
    re.compile(r"^sand_teach", re.I),
    re.compile(r"^sand_draft_external", re.I),
    re.compile(r"^grok_bot_stripe", re.I),
    re.compile(r"^web_search$", re.I),
    re.compile(r"^web_fetch$", re.I),
]


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sh(cmd, *, check=True, timeout: float = 60, input_text=None):
    r = subprocess.run(
        cmd,
        text=True,
        input=input_text,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
    )
    if check and r.returncode != 0:
        detail = (r.stderr or r.stdout or "").strip()[:500]
        raise RuntimeError(f"CMD_FAILED ({' '.join(cmd[:5])} exit={r.returncode}): {detail}")
    return r


# #125 only. Both manifests pin the *raw* private installation receipts. Never
# auto-adopt a second build, including a byte-equivalent runtime with new layers.
NATIVE_VARIANT = "native-budget-v1"
NATIVE_MANIFEST = "934bec070dcfd2d62ef5eee09914f812386067b7ffeef927bf633d1000904f6a"
PARENT_MANIFEST = "83daf9024a6d5b8a655554f50ed6d82bcd2269ab42f3f40bd56d2b27dd89a3a9"
NATIVE_IMAGE = "sha256:2e0c06e342fb7a23991f16c48df0a71569cd9ec5812b7253924655aad452cbcd"


def require_pin(ok, reason):
    if not ok:
        raise RuntimeError("PROKBOT_NATIVE_" + reason)


def file_digest(p):
    st = p.lstat()
    require_pin(p.resolve(strict=True) == p and p.is_file() and st.st_nlink == 1 and st.st_uid == os.getuid(), "UNSAFE_FILE")
    with p.open("rb") as f:
        digest = hashlib.sha256()
        for chunk in iter(lambda: f.read(1048576), b""):
            digest.update(chunk)
        return digest.hexdigest()


def bound_manifest(revised):
    path = Path.home() / ("prokbot-cache-native-budget-v1" if revised else "prokbot-cache")
    name = path / "prokbot-runtime-manifest.json"
    require_pin(file_digest(name) == (NATIVE_MANIFEST if revised else PARENT_MANIFEST), "MANIFEST_DRIFT")
    require_pin((name.stat().st_mode & 0o777) == 0o600 and path.stat().st_uid == os.getuid(), "MANIFEST_ACCESS")
    if revised:
        require_pin((path.stat().st_mode & 0o777) == 0o700, "CACHE_ACCESS")
    m = json.loads(name.read_bytes())
    require_pin(m["cacheDir"] == str(path), "CACHE_DRIFT")
    return m


def verify_source(m, revised):
    root = Path(m["cacheDir"])
    repo = root / "ProkBot"
    pin = m["upstream"]
    require_pin(file_digest(repo / "LICENSE") == file_digest(repo / "host/LICENSE") == pin["licenseSha256"], "LICENSE_DRIFT")
    require_pin(file_digest(repo / "host/recipes/host/manifest.json") == pin["manifestSha256"], "RECIPE_DRIFT")
    def git(*args):
        return sh(["git", "--no-optional-locks", "-C", str(repo), *args]).stdout
    require_pin(git("rev-parse", "HEAD").strip() == pin["commit"] and
                not git("ls-files", "--others", "--exclude-standard"), "SOURCE_DRIFT")
    diff = git("diff", "--no-ext-diff", "--binary", "HEAD", "--")
    if revised:
        require_pin(file_digest(root / "budget.diff") == sha256_text(diff) == m["diffSha256"], "DIFF_DRIFT")
        require_pin(file_digest(root / "runtime-files.json") == m["runtimeFilesSha256"], "RUNTIME_FILES_DRIFT")
    else:
        require_pin(not diff and file_digest(root / "inputs/sand-host-bundle-d0a4baa.tgz") == pin["archiveSha256"], "SOURCE_DRIFT")


def image_pin(tag, expected, arch):
    info = json.loads(sh(["docker", "image", "inspect", tag]).stdout)[0]
    require_pin(info["Id"] == expected, "IMAGE_DRIFT")
    if tag == "busybox:1.37":
        # The pinned parent is a multi-platform index. Bind its actual child too.
        info = json.loads(sh(["docker", "image", "inspect", "--platform", "linux/amd64", tag]).stdout)[0]
        require_pin(info["Id"] == "sha256:66a6306db78bf2dbf3487f293aa8d6990d8e506fdffab9cc43fe422becf886e4", "BUSYBOX_DRIFT")
    require_pin(info["Architecture"] == arch and info["Os"] == "linux", "ARCH_DRIFT")
    return info["RootFS"]["Layers"]


def verify_runtime_files(manifest, container_id=None):
    # Canonical map excludes only the separately hashed observer overlay.
    cmd = (["docker", "exec", container_id, "sh"] if container_id else
           ["docker", "run", "--rm", "--network", "none", "--pull", "never", "--read-only",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--entrypoint", "sh", NATIVE_IMAGE])
    result = sh(cmd + ["-c", "cd /opt/grokbot && find runtime server seed LICENSE -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum"])
    files = {s[66:]: s[:64] for s in result.stdout.splitlines()}
    require_pin(files.pop("LICENSE", None) == manifest["upstream"]["licenseSha256"], "LICENSE_DRIFT")
    wrapper = "runtime/host-capabilities.mjs"
    if container_id:
        require_pin(files.get(wrapper) == MEMORY_WRAPPER_OVERLAY_SHA256, "WRAPPER_DRIFT")
        files[wrapper] = MEMORY_WRAPPER_BASE_SHA256
    digest = sha256_text(json.dumps(files, sort_keys=True, separators=(",", ":")))
    require_pin(digest == manifest["runtimeFilesSha256"], "RUNTIME_FILES_DRIFT")
    return digest


def verify_installation(variant):
    require_pin(variant in ("original", NATIVE_VARIANT), "INVALID_VARIANT")
    require_pin(not os.environ.get("DOCKER_HOST") and not os.environ.get("DOCKER_CONTEXT")
                and sh(["docker", "context", "show"]).stdout.strip() == "default"
                and sh(["docker", "context", "inspect", "default", "--format", "{{.Endpoints.docker.Host}}"]).stdout.strip()
                == "unix:///var/run/docker.sock", "DOCKER_CONTEXT")
    machine = sh(["docker", "info", "--format", "{{.Name}} {{.Architecture}} {{.ID}}"]).stdout.strip()
    require_pin(machine.startswith("lima-prok-b aarch64 ") and len(machine.split()) == 3, "DOCKER_MACHINE")
    parent = bound_manifest(False)
    verify_source(parent, False)
    images = parent["images"]
    layers = image_pin(images["hostTag"], images["hostImageId"], "arm64")
    image_pin(images["boxTag"], images["boxImageId"], "amd64")
    image_pin("node:22-bookworm-slim", images["baseImages"]["nodeBookwormSlimId"], "arm64")
    image_pin("busybox:1.37", images["baseImages"]["busyboxId"], "amd64")
    selected = parent
    if variant == NATIVE_VARIANT:
        selected = bound_manifest(True)
        verify_source(selected, True)
        require_pin(selected["schema"] == "benchmark-prokbot-native-budget-v1" and selected["variant"] == variant and
                    selected["parentHostImageId"] == images["hostImageId"] and selected["upstream"] == parent["upstream"] and
                    selected["images"]["hostImageId"] == NATIVE_IMAGE, "PARENT_DRIFT")
        chain = image_pin(selected["images"]["hostTag"], NATIVE_IMAGE, "arm64")
        require_pin(chain[:len(layers)] == layers, "LAYER_DRIFT")
        verify_runtime_files(selected)
    return {"manifest": selected, "manifestSha256": NATIVE_MANIFEST if variant == NATIVE_VARIANT else PARENT_MANIFEST,
            "dockerIdentity": sha256_text(machine)}


WORK_EFFORTS = ["none", "low", "high", "max"]


def approved_profile(model, effort, window, threshold):
    if type(window) != int or type(threshold) != int:
        return False
    if effort == "none":
        return (model == "deepseek-v4.1-flash" and 128000 <= window <= 1000000
                and threshold == 68 * window // 100)
    return (effort == "low" and model in ("deepseek-flash", "deepseek-v4.1-flash")
            and (window, threshold) == (100000, 68000))


def validate_budget_start(data):
    require_pin(type(data.get("observeCheckpoints", False)) is bool and
                (not data.get("observeCheckpoints") or data.get("measurement") is True), "CHECKPOINT_MODE")
    variant = data.get("prokbotVariant", "original")
    model, effort = data.get("model"), data.get("effort")
    window, threshold = data.get("contextWindowTokens"), data.get("summaryThresholdTokens")
    if (model == "deepseek-v4.1-flash" and data.get("observeCheckpoints") and
            (effort == "none" or (type(window) == int and window >= 128000))):
        require_pin(approved_profile(model, effort, window, threshold), "INVALID_PROFILE")
    if variant == "original":
        require_pin("maxOutputTokens" not in data and "manifestSha256" not in data
                    and data.get("hostImageId") != NATIVE_IMAGE, "MIXED_VARIANT")
        return False
    require_pin(variant == NATIVE_VARIANT and data.get("hostImageId") == NATIVE_IMAGE
                and data.get("manifestSha256") == NATIVE_MANIFEST and type(data.get("maxOutputTokens")) is int
                and data["maxOutputTokens"] == 4096, "INVALID_BUDGET")
    require_pin(not any(k in data for k in ("max_tokens", "max_completion_tokens", "max_output_tokens", "maxTokens", "maxCompletionTokens")),
                "CONFLICTING_BUDGET")
    require_pin(data.get("measurement") is True and data.get("observeMemoryCompletion") is True
                and data.get("disableMultitask") is True and not data.get("shellGuardSources")
                and (data.get("model") == "deepseek-flash" or
                     (data.get("model") == "deepseek-v4.1-flash" and data.get("observeCheckpoints") is True))
                and approved_profile(model, effort, window, threshold)
                and re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/v1", data.get("externalBrokerUrl") or ""), "INVALID_PROFILE")
    return True


def verify_budget_readback(effective, model="deepseek-flash", effort="low", window=100000, threshold=68000):
    profiles = effective.get("profiles", [])
    route = effective.get("defaultRoute") or {}
    require_pin(len(profiles) == 1 and profiles[0].get("id") == "work"
                and profiles[0].get("providerId") == "deepseek" and profiles[0].get("model") == model
                and not any(k in profiles[0] for k in ("max_tokens", "max_completion_tokens", "max_output_tokens", "maxTokens", "maxCompletionTokens"))
                and type(profiles[0].get("maxOutputTokens")) is int and profiles[0]["maxOutputTokens"] == 4096
                and approved_profile(model, effort, window, threshold)
                and profiles[0].get("contextWindowTokens") == window and profiles[0].get("summaryThresholdTokens") == threshold
                and (effort != "none" or profiles[0].get("efforts") == WORK_EFFORTS)
                and route.get("profileId") == "work" and route.get("effort") == effort and route.get("fallbacks") == []
                and not route.get("tiers") and not effective.get("botRoutes") and not effective.get("classifierModel")
                and effective.get("reload", {}).get("status") == "applied", "READBACK_DRIFT")
    return profiles[0]["maxOutputTokens"]


def flatten_content(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            p.get("text", "") for p in content if isinstance(p, dict) and isinstance(p.get("text"), str)
        )
    return ""


def extract_tool_names(payload):
    out = []
    for t in payload.get("tools") or []:
        if not isinstance(t, dict):
            continue
        fn = t.get("function")
        if t.get("type") == "function" and isinstance(fn, dict) and isinstance(fn.get("name"), str):
            out.append(fn["name"])
        elif isinstance(t.get("name"), str):
            out.append(t["name"])
        elif isinstance(t.get("type"), str):
            out.append(f"__type:{t['type']}")
    return out


def classify_role(payload, tool_names):
    msgs = payload.get("messages") or []
    sys_text = "\n".join(flatten_content(m.get("content")) for m in msgs if m.get("role") in ("system", "developer"))
    usr_texts = [flatten_content(m.get("content")) for m in msgs if m.get("role") == "user"]
    usr_all = "\n".join(usr_texts)
    sys_l = sys_text.lower()
    usr_l = usr_all.lower()

    if len(tool_names) == 0 and len(usr_texts) == 1 and usr_texts[0].strip() == "Reply with OK." and not sys_text.strip():
        return "model_test"
    if any("classify_sand_auto_review" in t.lower() for t in tool_names) or "proposed_tool_call" in usr_l:
        return "auto_review"
    if len(tool_names) == 0 and (
        "<<SAND_MEMORY_SYNTHESIS_V1>>" in usr_all
        or "<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>" in usr_all
        or "<<SAND_MEMORY_SYNTHESIS_V1>>" in sys_text
        or "<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>" in sys_text
    ):
        return "memory_extraction"
    if len(tool_names) == 0 and (
        "<summarization_request>" in usr_l
        or "summarizing the following conversation" in sys_l
        or "conversation summary" in sys_l
    ):
        return "compaction_summary"
    if ("dreaming" in sys_l or "consolidat" in sys_l) and "memor" in sys_l:
        return "dreaming_consolidation"
    if len(tool_names) == 0 and ("memor" in sys_l and ("extract" in sys_l or "durable" in sys_l)):
        return "memory_extraction"
    return "main_chat"


def build_sse_text(req_id, model, content, reasoning="Reasoning briefly."):
    ts = int(time.time())
    frames = [
        {
            "id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
            "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": reasoning}, "finish_reason": None}],
        },
        {
            "id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
            "choices": [{"index": 0, "delta": {"content": content}, "finish_reason": None}],
        },
        {
            "id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
            "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 80, "completion_tokens": 24, "total_tokens": 104},
        },
    ]
    return "".join(f"data: {json.dumps(f)}\n\n" for f in frames) + "data: [DONE]\n\n"


def build_sse_tool(req_id, model, tool_name, arguments, reasoning="Invoking native tool."):
    ts = int(time.time())
    call_id = f"call_{uuid4().hex[:16]}"
    frames = [
        {
            "id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
            "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": reasoning}, "finish_reason": None}],
        },
        {
            "id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
            "choices": [{
                "index": 0,
                "delta": {
                    "tool_calls": [{
                        "index": 0,
                        "id": call_id,
                        "type": "function",
                        "function": {"name": tool_name, "arguments": json.dumps(arguments)},
                    }]
                },
                "finish_reason": None,
            }],
        },
        {
            "id": req_id, "object": "chat.completion.chunk", "created": ts, "model": model,
            "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
            "usage": {"prompt_tokens": 96, "completion_tokens": 32, "total_tokens": 128},
        },
    ]
    return "".join(f"data: {json.dumps(f)}\n\n" for f in frames) + "data: [DONE]\n\n"


def validate_broker_config(data: dict):
    """Validate explicit brokerMode ('external' default; 'offline_fixture' explicit) BEFORE any allocation."""
    mode = data.get("brokerMode", "external")
    if mode not in ("external", "offline_fixture"):
        raise RuntimeError(f"PROKBOT_INVALID_BROKER_MODE: expected 'external' or 'offline_fixture', got {mode!r}")

    model_id = data.get("model", "deepseek-flash")
    effort = data.get("effort", "low")
    ext_url = data.get("externalBrokerUrl")
    ext_cap = data.get("externalBrokerCapability")

    if mode == "external":
        if data.get("faultMode") is not None:
            raise RuntimeError("PROKBOT_FAULT_MODE_FORBIDDEN_IN_EXTERNAL_MODE")
        if not isinstance(ext_url, str) or not ext_url.strip():
            raise RuntimeError(
                "PROKBOT_EXTERNAL_BROKER_URL_REQUIRED: brokerMode='external' requires an explicit HTTP(S) externalBrokerUrl (no silent mock fallback)"
            )
        raw_url = ext_url.strip()
        if len(raw_url) > 2048 or any(c.isspace() or ord(c) < 32 for c in raw_url):
            raise RuntimeError("PROKBOT_EXTERNAL_BROKER_URL_INVALID: URL contains whitespace or control chars")
        parsed = urllib.parse.urlsplit(raw_url)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.query
            or parsed.fragment
        ):
            raise RuntimeError("PROKBOT_EXTERNAL_BROKER_URL_INVALID: must be http(s)://host[:port][/path] without credentials, query, or fragment")
        if (
            not isinstance(ext_cap, str)
            or len(ext_cap.strip()) < 8
            or len(ext_cap) > 4096
            or any(c.isspace() or ord(c) < 32 for c in ext_cap)
        ):
            raise RuntimeError("PROKBOT_EXTERNAL_BROKER_CAPABILITY_REQUIRED: brokerMode='external' requires an opaque capability (>= 8 chars, no whitespace)")
        normalized = raw_url.rstrip("/")
        origin = f"{parsed.scheme}://{parsed.netloc}"
        base_path = parsed.path.rstrip("/") or "/"
        route_meta = {
            "brokerMode": "external",
            "brokerOrigin": origin,
            "brokerBasePath": base_path,
            "model": model_id,
            "effort": effort,
            "capabilityPresent": True,
            "capabilitySha256Prefix": sha256_text(ext_cap)[:12],
            "externalReceiptVisibility": "controller-broker-owned",
            "externalForwardedViaInternalGateway": False,
        }
        return "external", normalized, ext_cap, route_meta

    # Explicit offline_fixture mode
    if ext_url:
        raise RuntimeError("PROKBOT_CONFLICTING_BROKER_MODE: cannot pass externalBrokerUrl when brokerMode='offline_fixture'")
    if ext_cap:
        raise RuntimeError("PROKBOT_CONFLICTING_BROKER_MODE: cannot pass externalBrokerCapability when brokerMode='offline_fixture'")
    route_meta = {
        "brokerMode": "offline_fixture",
        "brokerOrigin": None,
        "brokerBasePath": "/v1",
        "model": model_id,
        "effort": effort,
        "capabilityPresent": True,
        "capabilitySha256Prefix": None,
        "externalReceiptVisibility": "local-fixture-broker",
        "externalForwardedViaInternalGateway": False,
    }
    return "offline_fixture", None, None, route_meta


class LoopbackTcpForwarder:
    """
    Narrow, transparent single-port TCP forwarder binding strictly on the run's --internal
    Docker bridge gateway IP and forwarding to a VM-loopback external broker endpoint
    (e.g. an SSH reverse-forwarded Package C/D broker). Performs zero mocking or payload rewriting.
    """

    _CONNECT_TIMEOUT_SEC = 10.0

    def __init__(self, bind_host: str, target_host: str, target_port: int):
        self.bind_host = bind_host
        self.target_host = target_host
        self.target_port = target_port
        self.stop_event = threading.Event()
        self.active_sockets = set()
        self.pipe_threads = set()
        self.lock = threading.Lock()
        self._wake_r, self._wake_w = os.pipe()
        self.sock = None
        try:
            os.set_blocking(self._wake_r, False)
            os.set_blocking(self._wake_w, False)
            self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            self.sock.bind((bind_host, 0))
            self.sock.listen(64)
            self.sock.setblocking(False)
            self.port = self.sock.getsockname()[1]
        except OSError:
            if self.sock is not None:
                self._close_socket(self.sock)
            self._close_wake_pipe()
            raise
        self.thread = threading.Thread(target=self._accept_loop, daemon=True)
        self.thread.start()

    @staticmethod
    def _shutdown_socket(sock, how=socket.SHUT_RDWR):
        try:
            sock.shutdown(how)
        except OSError:
            pass

    @staticmethod
    def _close_socket(sock):
        try:
            sock.close()
        except OSError:
            pass

    def _close_wake_pipe(self):
        for attr in ("_wake_r", "_wake_w"):
            fd = getattr(self, attr, None)
            if fd is not None:
                setattr(self, attr, None)
                try:
                    os.close(fd)
                except OSError:
                    pass

    def _unregister_and_close(self, *socks):
        with self.lock:
            for s in socks:
                self.active_sockets.discard(s)
        for s in socks:
            self._shutdown_socket(s)
            self._close_socket(s)

    def _connect_upstream(self):
        deadline = time.monotonic() + self._CONNECT_TIMEOUT_SEC
        try:
            infos = socket.getaddrinfo(self.target_host, self.target_port, 0, socket.SOCK_STREAM)
        except OSError:
            return None
        for af, socktype, proto, _, sa in infos:
            if self.stop_event.is_set() or time.monotonic() >= deadline:
                return None
            upstream = None
            try:
                upstream = socket.socket(af, socktype, proto)
                upstream.setblocking(False)
                with self.lock:
                    if self.stop_event.is_set():
                        self._close_socket(upstream)
                        return None
                    self.active_sockets.add(upstream)
                err = upstream.connect_ex(sa)
                if err in (errno.EINPROGRESS, errno.EWOULDBLOCK, errno.EALREADY):
                    with selectors.DefaultSelector() as sel:
                        sel.register(self._wake_r, selectors.EVENT_READ)
                        sel.register(upstream, selectors.EVENT_WRITE)
                        while not self.stop_event.is_set():
                            remaining = deadline - time.monotonic()
                            if remaining <= 0:
                                err = errno.ETIMEDOUT
                                break
                            events = sel.select(timeout=remaining)
                            if not events:
                                err = errno.ETIMEDOUT
                                break
                            if self.stop_event.is_set() or any(k.fileobj == self._wake_r for k, _ in events):
                                err = errno.ECANCELED
                                break
                            if any(k.fileobj is upstream for k, _ in events):
                                err = upstream.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR)
                                break
                if not self.stop_event.is_set() and err == 0:
                    upstream.settimeout(None)
                    return upstream
            except OSError:
                pass
            if upstream is not None:
                self._unregister_and_close(upstream)
            if self.stop_event.is_set():
                return None
        return None

    def _pipe(self, src, dst, done_counter, counter_lock):
        try:
            while not self.stop_event.is_set():
                data = src.recv(65536)
                if not data:
                    if not self.stop_event.is_set():
                        self._shutdown_socket(dst, socket.SHUT_WR)
                    break
                if self.stop_event.is_set():
                    break
                dst.sendall(data)
        except OSError:
            self._shutdown_socket(dst)
            self._shutdown_socket(src)
        finally:
            with counter_lock:
                done_counter[0] += 1
                should_close = done_counter[0] >= 2
            if should_close:
                self._unregister_and_close(src, dst)
            with self.lock:
                self.pipe_threads.discard(threading.current_thread())

    def _accept_loop(self):
        with selectors.DefaultSelector() as sel:
            sel.register(self._wake_r, selectors.EVENT_READ)
            sel.register(self.sock, selectors.EVENT_READ)
            while not self.stop_event.is_set():
                events = sel.select()
                if self.stop_event.is_set():
                    break
                if not any(k.fileobj is self.sock for k, _ in events):
                    continue
                try:
                    client, _ = self.sock.accept()
                except BlockingIOError:
                    continue
                except OSError:
                    break
                try:
                    client.settimeout(None)
                except OSError:
                    self._close_socket(client)
                    continue
                with self.lock:
                    if self.stop_event.is_set():
                        self._close_socket(client)
                        break
                    self.active_sockets.add(client)
                upstream = self._connect_upstream()
                if upstream is None:
                    self._unregister_and_close(client)
                    continue
                done_counter = [0]
                counter_lock = threading.Lock()
                t_up = threading.Thread(
                    target=self._pipe,
                    args=(client, upstream, done_counter, counter_lock),
                    daemon=True,
                )
                t_down = threading.Thread(
                    target=self._pipe,
                    args=(upstream, client, done_counter, counter_lock),
                    daemon=True,
                )
                with self.lock:
                    if self.stop_event.is_set():
                        should_abort = True
                    else:
                        should_abort = False
                        self.pipe_threads.add(t_up)
                        self.pipe_threads.add(t_down)
                        t_up.start()
                        t_down.start()
                if should_abort:
                    self._unregister_and_close(client, upstream)
                    break

    def close(self):
        self.stop_event.set()
        with self.lock:
            wake_w = self._wake_w
            sockets = list(self.active_sockets)
        if wake_w is not None:
            try:
                os.write(wake_w, b"\x01")
            except OSError:
                pass
        for s in sockets:
            self._shutdown_socket(s)
        deadline = time.monotonic() + 2.0
        self.thread.join(timeout=max(0.0, deadline - time.monotonic()))
        self._close_socket(self.sock)
        with self.lock:
            threads = list(self.pipe_threads)
            sockets = list(self.active_sockets)
        for s in sockets:
            self._shutdown_socket(s)
        for t in threads:
            t.join(timeout=max(0.0, deadline - time.monotonic()))
        with self.lock:
            remaining = list(self.active_sockets)
            self.active_sockets.clear()
            self.pipe_threads = {t for t in self.pipe_threads if t.is_alive()}
            if not self.thread.is_alive():
                self._close_wake_pipe()
        for s in remaining:
            self._shutdown_socket(s)
            self._close_socket(s)


class LocalMockBroker:
    """Bounded deterministic local mock LLM broker (explicit offline_fixture mode only)."""

    def __init__(self, bind_host, broker_dir: Path, config: dict):
        self.bind_host = bind_host
        self.broker_dir = broker_dir
        self.broker_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.capability = config.get("capability") or secrets.token_hex(24)
        self.expected_model = config.get("model", "deepseek-flash")
        self.expected_effort = config.get("effort", "low")
        self.max_calls_per_epoch = int(config.get("maxCallsPerEpoch", 8))
        self.max_total_calls = int(config.get("maxTotalCalls", 48))
        self.scenario = config.get("scenario", "smoke")
        self.smoke_token = config.get("smokeToken", "PROKBOT-SMOKE-TOKEN")
        self.blocked_substrings = list(config.get("blockedSubstrings") or [])
        self.lock = threading.Lock()
        self.active_epoch = "bootstrap"
        self.seq = 0
        self.upstream_dispatches = 0
        self.epoch_counts = {}
        self.sealed_epochs = {}
        self.records = []
        self.in_flight = 0
        self.turn_step = {}
        self.fault_mode = config.get("faultMode")
        self.fault_epoch = config.get("faultEpoch")

        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def emit_refusal(self, status, code, msg):
                body = json.dumps({"error": {"code": code, "type": "benchmark_policy_error", "message": msg}}).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("x-should-retry", "false")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                if self.path != "/v1/models":
                    return self.emit_refusal(404, "invalid_endpoint", "Unsupported endpoint")
                if self.headers.get("Authorization") != f"Bearer {outer.capability}":
                    return self.emit_refusal(401, "invalid_capability", "Invalid broker capability")
                body = json.dumps({
                    "object": "list",
                    "data": [{
                        "id": outer.expected_model,
                        "object": "model",
                        "supported_reasoning_efforts": ["none", "low", "high", "max"],
                        "context_window": 32768,
                    }],
                }).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                if self.path != "/v1/chat/completions":
                    return self.emit_refusal(404, "invalid_endpoint", "Unsupported endpoint")
                if self.headers.get("Authorization") != f"Bearer {outer.capability}":
                    return self.emit_refusal(401, "invalid_capability", "Invalid broker capability")

                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8", "replace")
                payload = json.loads(raw)
                outer.handle_completion(self, raw, payload)

            def log_message(self, *args):
                pass

        self.server = http.server.ThreadingHTTPServer((bind_host, 0), Handler)
        self.port = self.server.server_address[1]
        self.url = f"http://{bind_host}:{self.port}/v1"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def seal_epoch_locked(self, epoch, reason, req_id):
        key = str(epoch)
        if key in self.sealed_epochs:
            return self.sealed_epochs[key]
        seal = {
            "epoch": epoch,
            "sealedAt": now_iso(),
            "reason": reason,
            "requestId": req_id,
            "upstreamDispatchesAtSeal": self.upstream_dispatches,
        }
        safe = re.sub(r"[^A-Za-z0-9_.-]", "_", key)
        p = self.broker_dir / f"epoch-{safe}.sealed.json"
        p.write_text(json.dumps(seal, indent=2) + "\n", encoding="utf-8")
        os.chmod(p, 0o600)
        self.sealed_epochs[key] = seal
        return seal

    def persist_record(self, rec):
        p = self.broker_dir / f"req-{rec['seq']:04d}-{rec['id']}.json"
        p.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
        os.chmod(p, 0o600)

    def set_epoch(self, epoch, blocked=None):
        with self.lock:
            self.active_epoch = epoch
            if blocked is not None:
                self.blocked_substrings = list(blocked)

    def handle_completion(self, handler, raw, payload):
        with self.lock:
            self.seq += 1
            seq = self.seq
            req_id = f"chatcmpl-{seq:04d}-{uuid4().hex[:8]}"
            epoch = self.active_epoch
            key = str(epoch)
            self.in_flight += 1

            tool_names = extract_tool_names(payload)
            role = classify_role(payload, tool_names)
            msgs = payload.get("messages") or []
            sys_text = "\n".join(flatten_content(m.get("content")) for m in msgs if m.get("role") in ("system", "developer"))
            usr_texts = [flatten_content(m.get("content")) for m in msgs if m.get("role") == "user"]
            tool_results = [flatten_content(m.get("content")) for m in msgs if m.get("role") == "tool"]
            joined_wire = json.dumps(msgs)

            has_tool_replay = False
            reasoning_replayed = True
            for m in msgs:
                if m.get("role") == "assistant" and isinstance(m.get("tool_calls"), list) and len(m["tool_calls"]) > 0:
                    has_tool_replay = True
                    if not isinstance(m.get("reasoning_content"), str):
                        reasoning_replayed = False

            has_summary_marker = bool(
                re.search(r"conversation summary|summary of (earlier|previous)|summarized|<summary", joined_wire, re.I)
            )
            has_memory_block = bool(
                re.search(
                    r"# About the user|About the user|What you know about|Enduring facts:|<memory|<user_memor|<agent_memor|<user_profile|synthesized|saved memor|recalled memor|long-term memor|Memory files",
                    joined_wire,
                    re.I,
                )
            )
            has_smoke_token_in_prompt = self.smoke_token in joined_wire
            smoke_in_system = self.smoke_token in sys_text
            smoke_in_prior_turns = any(
                self.smoke_token in flatten_content(m.get("content"))
                for m in msgs[:-1]
                if m.get("role") in ("user", "assistant", "tool")
            )

            rec = {
                "seq": seq,
                "id": req_id,
                "epoch": epoch,
                "role": role,
                "startedAt": now_iso(),
                "finishedAt": None,
                "state": "in_flight",
                "wireDigest": sha256_text(raw),
                "wireBytes": len(raw.encode("utf-8")),
                "model": payload.get("model"),
                "stream": payload.get("stream"),
                "maxTokens": payload.get("max_tokens") or payload.get("max_completion_tokens"),
                "thinking": payload.get("thinking"),
                "reasoningEffort": payload.get("reasoning_effort"),
                "toolsDeclaredCount": len(tool_names),
                "toolsDeclared": tool_names,
                "messageRoles": [m.get("role") for m in msgs],
                "messageCount": len(msgs),
                "hasToolReplay": has_tool_replay,
                "reasoningContentReplayed": reasoning_replayed if has_tool_replay else None,
                "promptHasSummaryMarker": has_summary_marker,
                "promptHasMemoryBlock": has_memory_block,
                "smokeTokenInPrompt": has_smoke_token_in_prompt,
                "smokeTokenInSystem": smoke_in_system,
                "smokeTokenInPriorTurns": smoke_in_prior_turns,
                "httpStatus": None,
                "emittedToolCalls": [],
                "assistantTextPreview": None,
                "refusalReason": None,
                "error": None,
                "upstreamDispatched": False,
            }
            self.records.append(rec)

            def refuse(status, code, reason):
                rec["state"] = "refused"
                rec["httpStatus"] = status
                rec["refusalReason"] = reason
                rec["finishedAt"] = now_iso()
                self.in_flight -= 1
                self.persist_record(rec)
                handler.emit_refusal(status, code, reason)

            if key in self.sealed_epochs:
                seal = self.sealed_epochs[key]
                return refuse(422, "epoch_sealed", f"EPOCH_ALREADY_SEALED: {seal['reason']}")

            if rec["model"] != self.expected_model:
                self.seal_epoch_locked(epoch, f"UNEXPECTED_MODEL: {rec['model']}", req_id)
                return refuse(422, "model_drift", f"UNEXPECTED_MODEL: {rec['model']}")
            thinking = rec["thinking"]
            thinking_ok = isinstance(thinking, dict) and thinking.get("type") == "enabled"
            if rec["reasoningEffort"] != self.expected_effort or ("deepseek" in self.expected_model.lower() and not thinking_ok):
                reason = f"DOWNGRADED_WIRE_POLICY: effort={rec['reasoningEffort']} thinking={thinking}"
                self.seal_epoch_locked(epoch, reason, req_id)
                return refuse(422, "downgraded_wire_policy", reason)
            if has_tool_replay and not reasoning_replayed:
                self.seal_epoch_locked(epoch, "STRIPPED_REASONING_CONTENT_ON_TOOL_REPLAY", req_id)
                return refuse(422, "stripped_reasoning_replay", "STRIPPED_REASONING_CONTENT_ON_TOOL_REPLAY")
            for tn in tool_names:
                if any(pat.search(tn) for pat in FORBIDDEN_TOOL_RES):
                    self.seal_epoch_locked(epoch, f"FORBIDDEN_EXTERNAL_TOOL: {tn}", req_id)
                    return refuse(422, "forbidden_tool", f"FORBIDDEN_EXTERNAL_TOOL: {tn}")
            for needle in self.blocked_substrings:
                if needle and needle in raw:
                    self.seal_epoch_locked(epoch, "BLOCKED_CANARY_LEAK", req_id)
                    return refuse(422, "blocked_canary", "BLOCKED_CANARY_LEAK")

            used = self.epoch_counts.get(key, 0)
            if epoch != "bootstrap" and used >= self.max_calls_per_epoch:
                self.seal_epoch_locked(epoch, f"EPOCH_CALL_CAP_REACHED: {used}/{self.max_calls_per_epoch}", req_id)
                return refuse(429, "epoch_cap", f"EPOCH_CALL_CAP_REACHED: {used}/{self.max_calls_per_epoch}")
            if self.upstream_dispatches >= self.max_total_calls:
                self.seal_epoch_locked(epoch, f"TOTAL_CALL_CAP_REACHED: {self.upstream_dispatches}/{self.max_total_calls}", req_id)
                return refuse(429, "total_cap", f"TOTAL_CALL_CAP_REACHED: {self.upstream_dispatches}/{self.max_total_calls}")

            rec["upstreamDispatched"] = True
            self.upstream_dispatches += 1
            self.epoch_counts[key] = used + 1
            self.persist_record(rec)

            inject_fault = (
                self.fault_mode is not None
                and (self.fault_epoch is None or str(self.fault_epoch) == key)
                and role == "main_chat"
            )
            step = self.turn_step.get(key, 0)
            if role == "main_chat":
                self.turn_step[key] = step + 1

        try:
            if inject_fault and self.fault_mode == "http_422_sticky":
                with self.lock:
                    self.seal_epoch_locked(epoch, "SCRIPTED_STICKY_422", req_id)
                    rec["state"] = "failed"
                    rec["httpStatus"] = 422
                    rec["error"] = "SCRIPTED_STICKY_422"
                    rec["finishedAt"] = now_iso()
                    self.in_flight -= 1
                    self.persist_record(rec)
                handler.emit_refusal(422, "scripted_refusal", "Scripted definitive 4xx refusal")
                return

            if inject_fault and self.fault_mode == "param_400":
                err_body = json.dumps({
                    "error": {
                        "message": "Unknown parameter: 'reasoning_effort'",
                        "type": "invalid_request_error",
                        "param": "reasoning_effort",
                    }
                }).encode()
                with self.lock:
                    rec["state"] = "failed"
                    rec["httpStatus"] = 400
                    rec["error"] = "SCRIPTED_PARAM_400"
                    rec["finishedAt"] = now_iso()
                    self.in_flight -= 1
                    self.persist_record(rec)
                handler.send_response(400)
                handler.send_header("Content-Type", "application/json")
                handler.send_header("Content-Length", str(len(err_body)))
                handler.end_headers()
                handler.wfile.write(err_body)
                return

            if inject_fault and self.fault_mode == "transport_drop":
                with self.lock:
                    self.seal_epoch_locked(epoch, "TRANSPORT_UNCERTAINTY_DROP", req_id)
                    rec["state"] = "failed"
                    rec["httpStatus"] = 502
                    rec["error"] = "TRANSPORT_UNCERTAINTY_DROP"
                    rec["finishedAt"] = now_iso()
                    self.in_flight -= 1
                    self.persist_record(rec)
                handler.connection.close()
                return

            if role == "model_test":
                sse = build_sse_text(req_id, self.expected_model, "OK")
                self._send_sse(handler, rec, sse, "OK", [])
                return

            if role == "auto_review":
                fn = (payload.get("tools") or [{}])[0].get("function", {})
                fn_name = fn.get("name", "classify_sand_auto_review_action")
                props = (fn.get("parameters") or {}).get("properties") or {}
                req_fields = (fn.get("parameters") or {}).get("required") or []
                block_it = self.fault_mode == "auto_review_block"
                decision = {}
                for k in req_fields:
                    spec = props.get(k, {})
                    if k == "decision":
                        decision[k] = "BLOCK" if block_it else "ALLOW"
                    elif k == "blocked_effect":
                        decision[k] = "destructive_local_state" if block_it else "none"
                    elif "enum" in spec and spec["enum"]:
                        decision[k] = "none" if (not block_it and "none" in spec["enum"]) else spec["enum"][0]
                    else:
                        decision[k] = "Blocked by scripted test policy." if block_it else "Read-only local inspection inside isolated box."
                body_obj = {
                    "id": req_id, "object": "chat.completion", "created": int(time.time()),
                    "model": self.expected_model,
                    "choices": [{
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "content": None,
                            "tool_calls": [{
                                "id": f"call_ar_{seq}", "type": "function",
                                "function": {"name": fn_name, "arguments": json.dumps(decision)},
                            }],
                        },
                        "finish_reason": "tool_calls",
                    }],
                    "usage": {"prompt_tokens": 50, "completion_tokens": 20, "total_tokens": 70},
                }
                raw_json = json.dumps(body_obj).encode()
                with self.lock:
                    rec["state"] = "completed"
                    rec["httpStatus"] = 200
                    rec["emittedToolCalls"] = [fn_name]
                    rec["assistantTextPreview"] = json.dumps(decision)[:240]
                    rec["finishedAt"] = now_iso()
                    self.in_flight -= 1
                    self.persist_record(rec)
                handler.send_response(200)
                handler.send_header("Content-Type", "application/json")
                handler.send_header("Content-Length", str(len(raw_json)))
                handler.end_headers()
                handler.wfile.write(raw_json)
                return

            if role == "memory_extraction":
                usr_all = "\n".join(usr_texts)
                if "<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>" in usr_all or "<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>" in sys_text:
                    content = json.dumps({"approved": True})
                else:
                    uuids = UUID_RE.findall(usr_all)
                    ev_id = uuids[0] if uuids else str(uuid4())
                    m_tok = re.search(r"(?:PROKBOT-[A-Z0-9-]+|CANARY-[A-Z0-9-]+)", usr_all)
                    token_str = m_tok.group(0) if m_tok else self.smoke_token
                    content = json.dumps({
                        "changes": [{
                            "action": "create",
                            "content": f"User project codename is {token_str} (recorded from user turn).",
                            "kind": "profile",
                            "sourceEvidenceIds": [ev_id],
                        }]
                    })
                sse = build_sse_text(req_id, self.expected_model, content)
                self._send_sse(handler, rec, sse, content, [])
                return

            if role == "compaction_summary":
                summary = (
                    f"Compacted conversation summary: user established codename {self.smoke_token}, "
                    "verified the linux/amd64 executor environment, and completed pre-boundary turns."
                )
                sse = build_sse_text(req_id, self.expected_model, summary)
                self._send_sse(handler, rec, sse, summary, [])
                return

            last_user = usr_texts[-1] if usr_texts else ""
            wants_shell = "uname -m" in last_user or "executor" in last_user.lower()
            wants_memory_read = "read memory" in last_user.lower() or "check memory" in last_user.lower() or "recall" in last_user.lower()

            if wants_shell and step == 0:
                cmd = "uname -m && echo PROKBOT_EXEC_ROUNDTRIP_OK && ls /data/runtime/host-data"
                sse = build_sse_tool(req_id, self.expected_model, "Shell", {
                    "command": cmd,
                    "description": "Verify amd64 executor architecture and scoped memory mount",
                })
                self._send_sse(handler, rec, sse, "", ["Shell"])
                return

            if wants_memory_read and step == 0:
                cmd = "find /data/runtime/host-data/agents -path '*/memory/*.md' -type f -exec head -n 40 {} +"
                sse = build_sse_tool(req_id, self.expected_model, "Shell", {
                    "command": cmd,
                    "description": "Read persisted native memory markdown from read-only mount",
                })
                self._send_sse(handler, rec, sse, "", ["Shell"])
                return

            already_sent = any('source="SendToUser"' in tr for tr in tool_results)
            if not already_sent:
                tool_excerpt = tool_results[-1][:1200] if tool_results else ""
                if wants_memory_read:
                    reply = f"Memory check result: {tool_excerpt or 'no memory files found'}"
                elif wants_shell:
                    reply = f"Acknowledged {self.smoke_token}. Executor round-trip output:\n{tool_excerpt}"
                else:
                    reply = f"Acknowledged event in epoch {epoch} ({self.smoke_token})."
                sse = build_sse_tool(req_id, self.expected_model, "SendToUser", {
                    "type": "text",
                    "content": reply,
                })
                self._send_sse(handler, rec, sse, reply, ["SendToUser"])
                return

            sse = build_sse_text(req_id, self.expected_model, "Completed.")
            self._send_sse(handler, rec, sse, "Completed.", [])
        except Exception as err:
            with self.lock:
                self.seal_epoch_locked(epoch, f"BROKER_HANDLER_ERROR: {err}", req_id)
                rec["state"] = "failed"
                rec["httpStatus"] = 500
                rec["error"] = str(err)[:240]
                rec["finishedAt"] = now_iso()
                self.in_flight -= 1
                self.persist_record(rec)

    def _send_sse(self, handler, rec, sse, preview, tool_calls):
        raw = sse.encode("utf-8")
        with self.lock:
            rec["state"] = "completed"
            rec["httpStatus"] = 200
            rec["emittedToolCalls"] = tool_calls
            rec["assistantTextPreview"] = preview[:240]
            rec["finishedAt"] = now_iso()
            self.in_flight -= 1
            self.persist_record(rec)
        handler.send_response(200)
        handler.send_header("Content-Type", "text/event-stream")
        handler.send_header("Cache-Control", "no-cache")
        handler.send_header("Content-Length", str(len(raw)))
        handler.end_headers()
        handler.wfile.write(raw)

    def snapshot(self, epoch=None):
        with self.lock:
            recs = list(self.records)
            if epoch is not None:
                recs = [r for r in recs if str(r["epoch"]) == str(epoch)]
            return {
                "url": self.url,
                "activeEpoch": self.active_epoch,
                "upstreamDispatches": self.upstream_dispatches,
                "inFlight": self.in_flight,
                "sealedEpochs": dict(self.sealed_epochs),
                "records": recs,
            }

    def close(self):
        try:
            self.server.shutdown()
            self.server.server_close()
        except Exception:
            pass


class SseTracker:
    """Persistent paired-device GET /events SSE subscriber tracking Last-Event-ID cursor and channels."""

    def __init__(self, origin: str, token: str, last_event_id: str = ""):
        self.origin = origin
        self.token = token
        self.last_event_id = last_event_id
        self.stop_event = threading.Event()
        self.lock = threading.Lock()
        self.frames = []
        self.connected_count = 0
        self.reconnect_count = 0
        self.sent_last_event_ids = []
        self.revoked = False
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def _run(self):
        backoff = 0.25
        while not self.stop_event.is_set():
            headers = {"Accept": "text/event-stream", "Authorization": f"Bearer {self.token}"}
            sent_id = self.last_event_id or None
            if sent_id:
                headers["Last-Event-ID"] = sent_id
            req = urllib.request.Request(f"{self.origin}/events", headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    if resp.status == 401:
                        with self.lock:
                            self.revoked = True
                        return
                    with self.lock:
                        self.connected_count += 1
                        if self.connected_count > 1:
                            self.reconnect_count += 1
                        self.sent_last_event_ids.append(sent_id)
                    backoff = 0.25
                    cur_id = None
                    data_lines = []
                    for raw_line in resp:
                        if self.stop_event.is_set():
                            return
                        line = raw_line.decode("utf-8", "replace").rstrip("\r\n")
                        if line == "":
                            if data_lines:
                                raw_data = "\n".join(data_lines)
                                data_lines = []
                                try:
                                    parsed = json.loads(raw_data)
                                except Exception:
                                    parsed = {"raw": raw_data}
                                with self.lock:
                                    if cur_id is not None and "\0" not in cur_id:
                                        self.last_event_id = cur_id
                                    self.frames.append({
                                        "id": cur_id,
                                        "channel": parsed.get("channel") if isinstance(parsed, dict) else None,
                                        "type": parsed.get("payload", {}).get("type") if isinstance(parsed, dict) and isinstance(parsed.get("payload"), dict) else None,
                                        "at": now_iso(),
                                    })
                                cur_id = None
                            continue
                        if line.startswith("id:"):
                            cur_id = line[3:].strip()
                        elif line.startswith("data:"):
                            data_lines.append(line[5:].lstrip(" "))
            except urllib.error.HTTPError as e:
                if e.code == 401:
                    with self.lock:
                        self.revoked = True
                    return
            except Exception:
                pass
            if self.stop_event.is_set():
                return
            self.stop_event.wait(backoff)
            backoff = min(backoff * 2, 2.0)

    def status(self):
        with self.lock:
            channels = {}
            for f in self.frames:
                ch = f.get("channel") or "unknown"
                channels[ch] = channels.get(ch, 0) + 1
            return {
                "connectedCount": self.connected_count,
                "reconnectCount": self.reconnect_count,
                "lastEventId": self.last_event_id,
                "sentLastEventIds": list(self.sent_last_event_ids),
                "frameCount": len(self.frames),
                "channels": channels,
                "revoked": self.revoked,
            }

    def close(self):
        self.stop_event.set()
        self.thread.join(timeout=3)


class FormalDeliveryProgress:
    """A single outstanding deliver RPC. Never persists across turns or resume."""
    def __init__(self, domain, delivery, sequence, idle_s):
        self.scope = (domain, delivery, sequence)
        self.idle_s = idle_s
        self.ordinal = 0
        self.lock = threading.Lock()
        self.deadline = time.monotonic() + idle_s

    def observed(self):
        with self.lock:
            now = time.monotonic()
            if now < self.deadline:
                self.deadline = now + self.idle_s

    def accept(self, data):
        if (not isinstance(data, dict) or type(data.get("ordinal")) is not int
                or type(data.get("sequence")) is not int
                or (data.get("domain"), data.get("delivery"), data["sequence"]) != self.scope):
            return
        with self.lock:
            now = time.monotonic()
            if now < self.deadline and data["ordinal"] == self.ordinal + 1:
                self.ordinal += 1
                self.deadline = now + self.idle_s


class ProkBotRunController:
    def __init__(self):
        self.started = False
        self.native_budget = False
        self.formal_domain = None
        self.detached = False
        self.observe_checkpoints = False
        self.measurement = False
        self.measurement_cancelled = False
        self.owner_token = uuid4().hex
        self.project = None
        self.lock_fd = None
        self.lock_path = None
        self.run_dir = None
        self.owns_run_dir = False
        self.owned_containers = []  # [{"name": ..., "id": ...}]
        self.owned_networks = []    # [{"name": ..., "id": ...}]
        self.owned_volumes = []     # [{"name": ...}]
        self.host_image_id = None
        self.box_image_id = None
        self.host_origin = None
        self.admin_password = None
        self.admin_opener = None
        self.device_id = None
        self.device_token = None
        self.agent_id = None
        self.agent_store_path = None
        self.broker = None
        self.forwarder = None
        self.broker_mode = None
        self.route_metadata = None
        self.effective_broker_url = None
        self.sse = None
        self.observations = []
        self.terminal_failure = None
        self.restart_count = 0
        self.host_boot_before = None
        self.observe_memory_completion = False
        self.shell_guard_lock = threading.Lock()
        self.shell_guard_observer_stop = threading.Event()
        self.shell_guard_observer_thread = None
        self.shell_guard_observer_error = None
        self.shell_guard = None
        self.shell_guard_policy = None
        self.memory_observer_sha256 = None
        self.memory_observer_ready = False
        self.memory_observer_boot = None
        self.read_only_diagnostics = []
        # Concurrent read-only retries (monitor thread + delivery thread) must never interleave
        # attempt numbers or collapse into JSON-equal entries, so every diagnostic record carries
        # a millisecond timestamp plus monotonic per-call and global sequence ids.
        self.read_only_diagnostics_lock = threading.Lock()
        self.read_only_diagnostic_seq = 0
        self.read_only_call_seq = 0

    def has_owned_resources(self) -> bool:
        return bool(
            self.started
            or self.owns_run_dir
            or self.owned_containers
            or self.owned_networks
            or self.owned_volumes
            or self.broker
            or self.forwarder
            or self.lock_fd is not None
        )

    def _release_project_lock(self):
        if self.lock_fd is not None:
            try:
                fcntl.flock(self.lock_fd, fcntl.LOCK_UN)
            except Exception:
                pass
            try:
                os.close(self.lock_fd)
            except Exception:
                pass
            self.lock_fd = None

    def _acquire_project_lock(self, runs_root: Path, project: str):
        runs_root.mkdir(parents=True, exist_ok=True, mode=0o700)
        lock_path = runs_root / f".{project}.lock"
        fd = os.open(
            str(lock_path),
            os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW,
            0o600,
        )
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(fd)
            raise RuntimeError(
                f"PROKBOT_PROJECT_LOCKED_CONCURRENT_START: project {project!r} is already locked by another active run"
            ) from None
        except Exception:
            os.close(fd)
            raise
        self.lock_fd = fd
        self.lock_path = lock_path

    def _check_docker_collisions(self, project: str):
        containers = [
            x for x in sh(["docker", "ps", "-a", "--format", "{{.Names}}"]).stdout.splitlines()
            if x.startswith(f"{project}-")
        ]
        networks = [
            x for x in sh(["docker", "network", "ls", "--format", "{{.Name}}"]).stdout.splitlines()
            if x.startswith(f"{project}_")
        ]
        volumes = [
            x for x in sh(["docker", "volume", "ls", "-q"]).stdout.splitlines()
            if x.startswith(f"{project}_")
        ]
        if containers or networks or volumes:
            raise RuntimeError(
                f"PROKBOT_EXISTING_DOCKER_RESOURCES_COLLISION: refusing to adopt or mutate existing resources for {project!r} "
                f"(containers={containers}, networks={networks}, volumes={volumes})"
            )

    def _inspect_resource_identity(self, kind: str, name: str):
        if kind == "container":
            r = sh(["docker", "inspect", "--format", "{{.Id}}\t{{json .Config.Labels}}", name], check=False, timeout=15)
        elif kind == "network":
            r = sh(["docker", "network", "inspect", "--format", "{{.Id}}\t{{json .Labels}}", name], check=False, timeout=15)
        else:
            r = sh(["docker", "volume", "inspect", "--format", "{{.Name}}\t{{json .Labels}}", name], check=False, timeout=15)
        if r.returncode != 0:
            return None
        parts = r.stdout.strip().split("\t", 1)
        rid = parts[0].strip() if parts else ""
        try:
            labels = json.loads(parts[1]) if len(parts) > 1 and parts[1].strip() else {}
            if not isinstance(labels, dict):
                labels = {}
        except Exception:
            labels = {}
        return {"id": rid, "labels": labels}

    def _is_owned_by_self(self, labels) -> bool:
        return (
            isinstance(labels, dict)
            and labels.get(LABEL_MANAGED) == "true"
            and labels.get(LABEL_OWNER) == self.owner_token
            and labels.get(LABEL_PROJECT) == self.project
        )

    def _cleanup_owned_docker(self, *, remove_volumes=True):
        removed = {"containers": [], "networks": [], "volumes": []}
        preserved_foreign = {"containers": [], "networks": [], "volumes": []}

        # 1. Remove only containers created by this run & matching exact ID + owner_token label
        for entry in list(self.owned_containers):
            cname = entry["name"]
            ident = self._inspect_resource_identity("container", cname)
            if ident is None:
                continue
            if ident["id"] != entry["id"] or not self._is_owned_by_self(ident["labels"]):
                preserved_foreign["containers"].append(cname)
                continue
            r = sh(["docker", "rm", "-f", entry["id"]], check=False, timeout=30)
            if r.returncode == 0:
                removed["containers"].append(cname)
        self.owned_containers = []

        # 2. Remove only volumes created by this run & matching exact owner_token label
        if remove_volumes:
            for entry in list(self.owned_volumes):
                vname = entry["name"]
                ident = self._inspect_resource_identity("volume", vname)
                if ident is None:
                    continue
                if not self._is_owned_by_self(ident["labels"]):
                    preserved_foreign["volumes"].append(vname)
                    continue
                r = sh(["docker", "volume", "rm", "-f", vname], check=False, timeout=20)
                if r.returncode == 0:
                    removed["volumes"].append(vname)
            self.owned_volumes = []

        # 3. Remove only networks created by this run & matching exact ID + owner_token label
        for entry in list(self.owned_networks):
            nname = entry["name"]
            ident = self._inspect_resource_identity("network", nname)
            if ident is None:
                continue
            if ident["id"] != entry["id"] or not self._is_owned_by_self(ident["labels"]):
                preserved_foreign["networks"].append(nname)
                continue
            r = sh(["docker", "network", "rm", entry["id"]], check=False, timeout=20)
            if r.returncode == 0:
                removed["networks"].append(nname)
        self.owned_networks = []

        # Report remaining resources owned by THIS owner_token (never falsely blaming foreign resources)
        remaining_owned = {"containers": [], "networks": [], "volumes": []}
        if self.project:
            for kind, cmd in [
                ("containers", ["docker", "ps", "-a", "--filter", f"label={LABEL_OWNER}={self.owner_token}", "--format", "{{.Names}}"]),
                ("networks", ["docker", "network", "ls", "--filter", f"label={LABEL_OWNER}={self.owner_token}", "--format", "{{.Name}}"]),
                ("volumes", ["docker", "volume", "ls", "--filter", f"label={LABEL_OWNER}={self.owner_token}", "--format", "{{.Name}}"]),
            ]:
                out = sh(cmd, check=False).stdout.strip()
                remaining_owned[kind] = [x for x in out.splitlines() if x]

        return {
            "ownerToken": self.owner_token,
            "removed": removed,
            "preservedForeign": preserved_foreign,
            "remainingContainers": remaining_owned["containers"],
            "remainingNetworks": remaining_owned["networks"],
            "remainingVolumes": remaining_owned["volumes"],
        }

    def _cleanup_owned_run_dir(self, *, remove_run_dir=True):
        if not remove_run_dir or not self.owns_run_dir or not self.run_dir:
            return False
        owner_file = self.run_dir / "owner.json"
        if not owner_file.is_file():
            return False
        try:
            meta = json.loads(owner_file.read_text("utf-8"))
        except Exception:
            return False
        if meta.get("ownerToken") != self.owner_token or meta.get("project") != self.project:
            return False
        shutil.rmtree(self.run_dir, ignore_errors=False)
        self.owns_run_dir = False
        return True

    def _admin_req(self, method, path, body=None, timeout=60):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if method != "GET":
            headers["x-grokbot-csrf"] = "1"
        req = urllib.request.Request(f"{self.host_origin}{path}", data=data, method=method, headers=headers)
        try:
            with self.admin_opener.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", "replace")
            raise RuntimeError(f"PROKBOT_ADMIN_HTTP_{e.code} ({method} {path}): {err_body[:300]}") from None

    def _api_call(self, method, args=None, timeout=60):
        req = urllib.request.Request(
            f"{self.host_origin}/api/{method}",
            method="POST",
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {self.device_token}"},
            data=json.dumps(args or {}).encode("utf-8"),
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", "replace")
            raise RuntimeError(f"PROKBOT_API_HTTP_{e.code} (/api/{method}): {err_body[:300]}") from None

    def _host_liveness(self):
        """Read-only Host container liveness probe. Never mutates Docker or the Host."""
        if not self.project:
            return {"observable": False, "reason": "NO_PROJECT"}
        # Docker container inspect exposes RestartCount at the TOP level (.RestartCount);
        # .State.RestartCount does not exist and makes the whole template fail to render,
        # which used to force observable=False forever.
        fmt = "{{.State.Status}}|{{.State.Running}}|{{.RestartCount}}|{{.State.ExitCode}}|{{.State.OOMKilled}}|{{.State.StartedAt}}|{{.State.FinishedAt}}"
        try:
            r = sh(["docker", "inspect", "--format", fmt, f"{self.project}-host"], check=False, timeout=15)
        except Exception as exc:
            return {"observable": False, "reason": f"inspect_error:{str(exc)[:200]}"}
        if r.returncode != 0:
            return {"observable": False, "reason": (r.stderr or r.stdout or "inspect_failed").strip()[:200]}
        parts = (r.stdout.strip().split("|") + [""] * 7)[:7]

        def as_int(value):
            try:
                return int(value)
            except (TypeError, ValueError):
                return None

        return {
            "observable": True,
            "status": parts[0] or None,
            "running": parts[1] == "true",
            "restartCount": as_int(parts[2]),
            "exitCode": as_int(parts[3]),
            "oomKilled": parts[4] == "true",
            "startedAt": parts[5] or None,
            "finishedAt": parts[6] or None,
        }

    def _next_read_only_call_id(self):
        with self.read_only_diagnostics_lock:
            self.read_only_call_seq += 1
            return self.read_only_call_seq

    def _record_read_only_attempt(self, endpoint, attempt, outcome, error=None, liveness=None, call_id=None):
        with self.read_only_diagnostics_lock:
            self.read_only_diagnostic_seq += 1
            entry = {
                "at": now_iso(),
                "atMs": int(time.time() * 1000),
                "seq": self.read_only_diagnostic_seq,
                "endpoint": endpoint,
                "attempt": attempt,
                "outcome": outcome,
            }
            if call_id is not None:
                entry["callId"] = call_id
            if error is not None:
                entry["error"] = str(error)[:300]
            if liveness is not None:
                entry["hostLiveness"] = liveness
            self.read_only_diagnostics.append(entry)
            if len(self.read_only_diagnostics) > READ_ONLY_DIAGNOSTIC_LIMIT:
                del self.read_only_diagnostics[:-READ_ONLY_DIAGNOSTIC_LIMIT]

    def _read_only_retry(self, endpoint, call):
        """Bounded retry + short backoff + liveness check for ONE idempotent read-only call."""
        call_id = self._next_read_only_call_id()
        last_error = None
        last_liveness = None
        for attempt in range(1, READ_ONLY_RETRY_ATTEMPTS + 1):
            try:
                value = call()
            except RuntimeError as err:
                status = re.match(r"PROKBOT_(?:API|ADMIN)_HTTP_(\d{3})", str(err))
                if not status or int(status.group(1)) != TRANSIENT_READ_ONLY_HTTP_STATUS:
                    raise
                liveness = self._host_liveness()
                last_liveness = liveness
                if liveness.get("observable") and not liveness.get("running"):
                    # Permanent Host container loss: never fabricate recovery.
                    self._record_read_only_attempt(
                        endpoint, attempt, "CONTAINER_NOT_RUNNING", err, liveness, call_id
                    )
                    raise RuntimeError(
                        f"{err} | PROKBOT_HOST_CONTAINER_NOT_RUNNING({endpoint}): {json.dumps(liveness)}"
                    ) from None
                self._record_read_only_attempt(
                    endpoint, attempt, "TRANSIENT_HTTP_502", err, liveness, call_id
                )
                last_error = err
                if attempt < READ_ONLY_RETRY_ATTEMPTS:
                    time.sleep(READ_ONLY_RETRY_BACKOFF_S[min(attempt - 1, len(READ_ONLY_RETRY_BACKOFF_S) - 1)])
                continue
            if attempt > 1:
                self._record_read_only_attempt(
                    endpoint, attempt, "RECOVERED", None, last_liveness, call_id
                )
            return value
        self._record_read_only_attempt(
            endpoint, READ_ONLY_RETRY_ATTEMPTS, "RETRY_EXHAUSTED", last_error, last_liveness, call_id
        )
        raise RuntimeError(
            f"{last_error} | PROKBOT_READ_ONLY_RETRY_EXHAUSTED({endpoint}, attempts={READ_ONLY_RETRY_ATTEMPTS})"
        ) from None

    def _api_call_read_only(self, method, args=None, timeout=None):
        if method not in READ_ONLY_API_METHODS:
            raise RuntimeError(f"PROKBOT_NON_READ_ONLY_API_METHOD:{method}")
        if timeout is None:
            return self._read_only_retry(f"/api/{method}", lambda: self._api_call(method, args))
        return self._read_only_retry(f"/api/{method}", lambda: self._api_call(method, args, timeout=timeout))

    def _admin_get_read_only(self, path, timeout=None):
        if path not in READ_ONLY_ADMIN_GET_PATHS:
            raise RuntimeError(f"PROKBOT_NON_READ_ONLY_ADMIN_PATH:{path}")
        if timeout is None:
            return self._read_only_retry(path, lambda: self._admin_req("GET", path))
        return self._read_only_retry(path, lambda: self._admin_req("GET", path, timeout=timeout))

    def _verify_device_status(self):
        req = urllib.request.Request(
            f"{self.host_origin}/connect/status",
            headers={"Authorization": f"Bearer {self.device_token}"},
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _native_budget_receipt(self, effective, host):
        limit = verify_budget_readback(effective, self.measurement_model, self.route_metadata["effort"],
                                      self.expected_window, self.expected_threshold)
        manifest = bound_manifest(True)
        for role, expected in (("host", self.host_image_id), ("box", self.box_image_id)):
            info = json.loads(sh(["docker", "inspect", f"{self.project}-{role}"]).stdout)[0]
            require_pin(info["Image"] == expected and info["State"]["Running"]
                        and self._is_owned_by_self(info["Config"]["Labels"])
                        and (role != "host" or info["Id"] == host["containerId"]), "LIVE_IMAGE_DRIFT")
        digest = verify_runtime_files(manifest, host["containerId"])
        return {"variant": NATIVE_VARIANT, "manifestSha256": NATIVE_MANIFEST,
                "hostImageId": self.host_image_id, "runtimeFilesSha256": digest, "maxOutputTokens": limit}

    def _stopped_host(self, before):
        info = json.loads(sh(["docker", "inspect", before["containerId"]]).stdout)[0]
        state = info["State"]
        require_pin(info["Id"] == before["containerId"] and self._is_owned_by_self(info["Config"]["Labels"])
                    and state["Status"] == "exited" and not state["Running"] and state["Pid"] == 0
                    and before["pid"] > 0 and not Path(f"/proc/{before['pid']}").exists(), "EXIT_UNCONFIRMED")
        return {"containerId": info["Id"], "pid": state["Pid"], "status": state["Status"],
                "previousPid": before["pid"], "previousPidAlive": False,
                "finishedAt": state["FinishedAt"], "exitCode": state["ExitCode"]}

    def _checkpoint(self):
        # Read the published root from the paired Bot, never call a repair,
        # checkpoint or migration RPC. Preserve raw protobuf bytes and content
        # addresses so the controller can independently decode the archive.
        host = self._inspect_host_container()
        identity = self._inspect_resource_identity("container", self.project + "-host")
        require_pin(identity and identity["id"] == host["containerId"]
                    and self._is_owned_by_self(identity["labels"]), "CHECKPOINT_OWNER")
        script = r"""
        const fs = require("node:fs"), {DatabaseSync} = require("node:sqlite");
        const agentId = process.argv[1], base = "/data/runtime/host-data/agents/" + agentId + "/";
        if (!/^[0-9a-f-]{36}$/.test(agentId)) throw Error("actor");
        function database(name) {
          const file = base + name;
          for (const suffix of ["", "-wal", "-shm"]) {
            const p = file + suffix, st = fs.lstatSync(p, {throwIfNoEntry:false});
            if (!st && suffix) continue;
            if (!st?.isFile() || st.nlink !== 1 || fs.realpathSync(p) !== p) throw Error("unsafe");
          }
          const db = new DatabaseSync(file, {readOnly:true});
          db.exec("PRAGMA query_only=ON; BEGIN");
          return db;
        }
        // Only the small wire subset used by these two pinned protobuf messages.
        function fields(b) {
          let p = 0;
          function take(size) {
            if (p + size > b.length) throw Error("length");
            const v = b.subarray(p, p + size);
            p += size;
            return v;
          }
          function varint() {
            let n = 0n;
            for (let i=0; i<10; i++) {
              const c = take(1)[0];
              n |= BigInt(c & 127) << BigInt(i*7);
              if (c < 128) return Number(n);
            }
            throw Error("varint");
          }
          const out = {};
          while (p < b.length) {
            const tag = varint(), type = tag % 8, number = Math.floor(tag/8);
            if (!number || ![0,1,2,5].includes(type)) throw Error("tag");
            const value = type===0 ? varint() : take(type===2 ? varint() : type===1 ? 8 : 4);
            (out[number] ??= []).push(value);
          }
          return out;
        }
        const res = {agentId, at:new Date().toISOString(), rootId:"", rootBase64:"",
                     selfSummaryCount:0, turnIds:[], archives:[]};
        const store = database("store.db");
        const meta = store.prepare("SELECT value FROM kv WHERE key='metadata'").get()?.value;
        if (!meta) throw Error("missing metadata");
        res.rootId = JSON.parse(Buffer.from(meta,"hex").toString()).latestRootBlobId ?? "";
        if (res.rootId) {
          const blobs = database("conversation-blobs.db");
          const read = blobs.prepare("SELECT data FROM blobs WHERE id=?");
          const raw = id => Buffer.from(read.get(id).data);
          const hex = b => b.toString("hex");
          const ref = b => ({id:hex(b), base64:raw(hex(b)).toString("base64")});
          const root = raw(res.rootId), data = fields(root);
          res.rootBase64 = root.toString("base64");
          res.selfSummaryCount = data[17]?.[0] ?? 0;
          res.turnIds = (data[8] ?? []).map(hex);
          res.archives = (data[13] ?? []).map(id => {
            const archive = ref(id), a = fields(Buffer.from(archive.base64,"base64"));
            return {...archive, summary:a[2]?.[0].toString("utf8") ?? "", windowTail:a[3]?.[0] ?? 0,
                    messages:(a[1] ?? []).map(ref), summaryMessage:ref(a[4][0])};
          });
          blobs.close();
        }
        store.close();
        console.log(JSON.stringify(res));
        """
        try:
            result = sh(["docker", "exec", host["containerId"], "/exec-daemon/node", "-e", script, self.agent_id],
                        timeout=10)
            return json.loads(result.stdout)
        except (RuntimeError, subprocess.TimeoutExpired, ValueError):
            return {"agentId": self.agent_id, "at": now_iso(), "error": "CHECKPOINT_UNAVAILABLE"}

    def _inspect_host_container(self):
        info = json.loads(sh(["docker", "inspect", f"{self.project}-host"]).stdout)[0]
        net = info["NetworkSettings"]["Networks"].get(f"{self.project}_broker", {})
        return {
            "containerId": info["Id"],
            "pid": info["State"]["Pid"],
            "status": info["State"]["Status"],
            "startedAt": info["State"]["StartedAt"],
            "restartCount": info.get("RestartCount", 0),
            "brokerIp": net.get("IPAddress"),
            "networks": sorted(info["NetworkSettings"]["Networks"].keys()),
        }

    def _inspect_box_mounts_and_isolation(self):
        info = json.loads(sh(["docker", "inspect", f"{self.project}-box"]).stdout)[0]
        mounts = []
        for m in info.get("Mounts") or []:
            sub = None
            for hc_m in info.get("HostConfig", {}).get("Mounts") or []:
                if hc_m.get("Target") == m.get("Destination"):
                    sub = (hc_m.get("VolumeOptions") or {}).get("Subpath")
            mounts.append({
                "type": m.get("Type"),
                "source": m.get("Name") or m.get("Source") or "",
                "destination": m.get("Destination") or "",
                "readOnly": not bool(m.get("RW", True)),
                "subpath": sub,
            })
        nets = sorted(info["NetworkSettings"]["Networks"].keys())
        ro_check = sh([
            "docker", "exec", f"{self.project}-box", "sh", "-c",
            "touch /data/runtime/host-data/agents/.ro-canary 2>&1 || echo RO_DENIED"
        ], timeout=15)
        box_ro_enforced = "RO_DENIED" in ro_check.stdout
        secret_check = sh([
            "docker", "exec", f"{self.project}-box", "sh", "-c",
            "for p in /data/model.env /data/setup-key /data/internal-host-token /var/run/docker.sock; do "
            "if [ -e \"$p\" ]; then echo EXPOSED:$p; fi; done; echo CHECK_DONE"
        ], timeout=15)
        box_no_secrets = "EXPOSED:" not in secret_check.stdout
        broker_probe_url = self.effective_broker_url or "http://127.0.0.1:1/v1"
        box_net_check = sh([
            "docker", "exec", f"{self.project}-box", "/exec-daemon/node", "-e",
            "Promise.all(["
            "fetch('https://1.1.1.1',{signal:AbortSignal.timeout(2500)}).then(()=>'INTERNET_ALLOWED',e=>'INTERNET_BLOCKED:'+(e.cause?.code||e.code||e.name)),"
            f"fetch({json.dumps(broker_probe_url + '/models')},{{signal:AbortSignal.timeout(2500)}}).then(()=>'BROKER_ALLOWED',e=>'BROKER_BLOCKED:'+(e.cause?.code||e.code||e.name))"
            "]).then(r=>console.log(JSON.stringify(r)))"
        ], timeout=15)
        box_egress = json.loads(box_net_check.stdout.strip())
        host_net_check = sh([
            "docker", "exec", f"{self.project}-host", "/exec-daemon/node", "-e",
            "fetch('https://1.1.1.1',{signal:AbortSignal.timeout(2500)}).then(()=>console.log('INTERNET_ALLOWED'),e=>console.log('INTERNET_BLOCKED:'+(e.cause?.code||e.code||e.name)))"
        ], timeout=15)
        host_egress = host_net_check.stdout.strip()
        return {
            "boxMounts": mounts,
            "boxNetworks": nets,
            "boxReadOnlyMemoryEnforced": box_ro_enforced,
            "boxNoHostSecretsOrDockerSocket": box_no_secrets,
            "boxEgressProbes": box_egress,
            "hostInternetEgressProbe": host_egress,
            "boxInternetBlocked": box_egress[0].startswith("INTERNET_BLOCKED"),
            "boxBrokerBlocked": box_egress[1].startswith("BROKER_BLOCKED"),
            "hostInternetBlocked": host_egress.startswith("INTERNET_BLOCKED"),
        }

    def _snapshot_memory_store(self):
        if not self.agent_id:
            return {"agentMemoryFiles": [], "userMemoryFiles": [], "apiMemories": [], "digest": sha256_text("[]")}
        out = sh([
            "docker", "exec", f"{self.project}-host", "/exec-daemon/node", "-e",
            f"""
            const fs = require('fs'), path = require('path'), crypto = require('crypto');
            function scan(root) {{
              const res = [];
              if (!fs.existsSync(root)) return res;
              function walk(d) {{
                for (const name of fs.readdirSync(d).sort()) {{
                  const full = path.join(d, name);
                  const st = fs.lstatSync(full);
                  if (st.isDirectory()) walk(full);
                  else if (st.isFile()) {{
                    const raw = fs.readFileSync(full);
                    res.push({{
                      rel: path.relative(root, full),
                      bytes: raw.length,
                      sha256: crypto.createHash('sha256').update(raw).digest('hex'),
                      preview: raw.toString('utf8').slice(0, 500),
                    }});
                  }}
                }}
              }}
              walk(root);
              return res;
            }}
            console.log(JSON.stringify({{
              agentMemoryFiles: scan('/data/runtime/host-data/agents/{self.agent_id}/memory'),
              userMemoryFiles: scan('/data/runtime/host-data/user-memory'),
            }}));
            """
        ], timeout=20)
        disk = json.loads(out.stdout.strip())
        box_out = sh([
            "docker", "exec", f"{self.project}-box", "/exec-daemon/node", "-e",
            f"""
            const fs = require('fs'), path = require('path');
            function list(root) {{
              const res = [];
              if (!fs.existsSync(root)) return res;
              function walk(d) {{
                for (const n of fs.readdirSync(d).sort()) {{
                  const f = path.join(d, n);
                  if (fs.lstatSync(f).isDirectory()) walk(f);
                  else res.push(path.relative(root, f));
                }}
              }}
              walk(root);
              return res;
            }}
            console.log(JSON.stringify(list('/data/runtime/host-data/agents/{self.agent_id}/memory')));
            """
        ], timeout=15)
        box_visible = json.loads(box_out.stdout.strip())
        api_mems = self._api_call_read_only("getAgentMemories", {"id": self.agent_id}) or []
        digest = sha256_text(json.dumps({"files": disk, "api": api_mems}, sort_keys=True))
        return {
            "agentMemoryFiles": disk["agentMemoryFiles"],
            "userMemoryFiles": disk["userMemoryFiles"],
            "boxVisibleAgentMemoryFiles": box_visible,
            "apiMemories": api_mems,
            "digest": digest,
        }

    def _shell_guard_admin(self, action="read", data=None):
        if not self.shell_guard:
            raise RuntimeError("PROKBOT_V9_GUARD_NOT_ENABLED")
        if self.shell_guard_observer_error and action != "violate":
            raise RuntimeError(self.shell_guard_observer_error)
        encoded = base64.b64encode(json.dumps(data or {}, separators=(",", ":")).encode()).decode()
        script = f"import({json.dumps(SHELL_GUARD_PATH)}).then(m=>m.adminCli({json.dumps(action)},{json.dumps(encoded)}))"
        return json.loads(sh(["docker", "exec", f"{self.project}-host", "/exec-daemon/node", "--input-type=module", "-e", script], timeout=25).stdout)

    def _shell_guard_observe(self):
        with self.shell_guard_lock:
            if self.shell_guard_observer_error:
                raise RuntimeError(self.shell_guard_observer_error)
            return self._shell_guard_observe_locked()

    def _start_shell_guard_observer(self):
        if not self.shell_guard:
            return
        if self.shell_guard_observer_thread is not None:
            raise RuntimeError("PROKBOT_V9_OBSERVER_ALREADY_RUNNING")
        self.shell_guard_observer_stop.clear()
        self.shell_guard_observer_error = None
        def observe():
            while not self.shell_guard_observer_stop.wait(0.25):
                try:
                    self._shell_guard_observe()
                except Exception as exc:
                    self.shell_guard_observer_error = "PROKBOT_V9_OBSERVER_FAILED: " + str(exc)
                    try:
                        self._shell_guard_admin("violate", {"code": "PROKBOT_V9_GUARD_OBSERVER_FAILED"})
                    except Exception:
                        pass
                    return
        self.shell_guard_observer_thread = threading.Thread(target=observe, daemon=True)
        self.shell_guard_observer_thread.start()

    def _stop_shell_guard_observer(self):
        self.shell_guard_observer_stop.set()
        thread = self.shell_guard_observer_thread
        if thread is not None:
            thread.join(timeout=45)
            if thread.is_alive():
                raise RuntimeError("PROKBOT_V9_OBSERVER_JOIN_FAILED")
            self.shell_guard_observer_thread = None

    def _shell_guard_observe_locked(self):
        state = self._shell_guard_admin()
        if state.get("sealed"):
            raise RuntimeError("PROKBOT_V9_GUARD_SEALED")
        for pending in state.get("pending", []):
            if pending["binding"]["bootId"] != state["bootId"] or pending["binding"]["agent"] != self.agent_id:
                raise RuntimeError("PROKBOT_V9_GUARD_PENDING_IDENTITY")
            encoded = base64.b64encode(json.dumps({"selected": pending["selected"], "policy": self.shell_guard_policy}, separators=(",", ":")).encode()).decode()
            module_uri = "data:text/javascript;base64," + self.shell_guard["native-shell-attestation.mjs"]["base64"]
            script = f"import({json.dumps(module_uri)}).then(m=>m.readCli({json.dumps(encoded)}))"
            evidence = json.loads(sh(["docker", "exec", f"{self.project}-box", "/exec-daemon/node", "--input-type=module", "-e", script], timeout=15).stdout)
            # Docker ownership/image/mount checks complement the daemon's in-container read-only mount witness.
            inspected = json.loads(sh(["docker", "inspect", f"{self.project}-box"]).stdout)[0]
            if inspected["Image"] != self.box_image_id or not self._is_owned_by_self(inspected["Config"]["Labels"]):
                raise RuntimeError("PROKBOT_V9_GUARD_BOX_IDENTITY")
            agents = "/data/runtime/host-data/agents"
            mount = [m for m in inspected["Mounts"] if m["Destination"] == agents or m["Destination"].startswith(agents + "/") or agents.startswith(m["Destination"].rstrip("/") + "/")]
            if len(mount) != 1 or mount[0]["Destination"] != agents or mount[0]["RW"] or mount[0].get("Name") != self.project + "_host-data":
                raise RuntimeError("PROKBOT_V9_GUARD_MOUNT_IDENTITY")
            evidence["boxContainerId"] = inspected["Id"]
            evidence["image"] = inspected["Image"]
            evidence["hostDataVolume"] = mount[0]["Name"]
            digest = hashlib.sha256(json.dumps(evidence, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
            self._shell_guard_admin("attest", {"bootId": state["bootId"], "agent": self.agent_id, "ready": True,
                "bindingSha256": pending["bindingSha256"], "selected": pending["selected"], "evidence": evidence, "contextAttestationSha256": digest})
        return self._shell_guard_admin()

    def _shell_guard_stopped_snapshot(self, reason):
        """Read durable evidence only after the owned Host stopped; preserve it before cleanup/restart."""
        host = json.loads(sh(["docker", "inspect", f"{self.project}-host"]).stdout)[0]
        if host["State"]["Running"] or not self._is_owned_by_self(host["Config"]["Labels"]):
            raise RuntimeError("PROKBOT_V9_CLOSURE_HOST_NOT_STOPPED")
        stopped_at = host["State"]["FinishedAt"]
        snapshot = self.run_dir / ("shell-guard-stop-" + uuid.uuid4().hex)
        snapshot.mkdir(mode=0o700)
        sh(["docker", "cp", f"{self.project}-host:/data/prok-shell-guard/.", str(snapshot)], timeout=20)
        rows = lambda folder: [json.loads(p.read_text()) for p in sorted((snapshot / folder).glob("*.json"))]
        states = [json.loads(p.read_text()) for p in sorted(snapshot.glob("state-*.json"))]
        for state in states:
            violation = snapshot / ("violation-" + state["bootId"] + ".json")
            if violation.exists():
                state.update(sealed=True, violation=json.loads(violation.read_text())["code"])
        before, after = rows("lifecycle-before"), rows("lifecycle-after")
        previous_closures = {r["bootId"]: r for r in rows("closures")}
        after_by_id = {r["bindingSha256"]: r for r in after}
        stopped = datetime.fromisoformat(stopped_at.replace("Z", "+00:00"))
        interruptions, errors = [], []
        for state in states:
            if state.get("sealed"):
                errors.append(state.get("violation", "sealed"))
        for record in before:
            at = datetime.fromisoformat(record["at"].replace("Z", "+00:00"))
            if at > stopped:
                errors.append("before_after_stop")
                continue
            paired = after_by_id.get(record["bindingSha256"])
            if paired:
                end = datetime.fromisoformat(paired["at"].replace("Z", "+00:00"))
                if paired["bootId"] != record["binding"]["bootId"] or not at <= end <= stopped:
                    errors.append("invalid_after_order")
            else:
                previous = previous_closures.get(record["binding"]["bootId"])
                prior = next((i for i in (previous or {}).get("interruptions", []) if i["bindingSha256"] == record["bindingSha256"]), None)
                if previous and (not previous.get("valid") or prior is None):
                    errors.append("unpaired_prior_boot")
                elif not previous and not any(s["bootId"] == record["binding"]["bootId"] and record["bindingSha256"] in s.get("activeNavigation", []) for s in states):
                    errors.append("missing_completed_after")
                else:
                    interruptions.append(prior or {"bindingSha256": record["bindingSha256"], "bootId": record["binding"]["bootId"],
                        "beforeAt": record["at"], "stoppedAt": stopped_at, "reason": reason, "activeAtStop": True, "noAfterInStoppedSnapshot": True})
        if any(r["bindingSha256"] not in {b["bindingSha256"] for b in before} for r in after):
            errors.append("after_without_before")
        receipt = {"schema": "prok-native-shell-closure-v1", "valid": not errors, "errors": errors, "reason": reason,
            "hostContainerId": host["Id"], "hostStopped": True, "stoppedAt": stopped_at,
            "states": states, "lifecycleBefore": before, "lifecycleAfter": after, "interruptions": interruptions,
            "priorClosures": list(previous_closures.values()), "pendingRecords": rows("pending"), "contexts": rows("contexts"), "receipts": rows("receipts"), "at": now_iso()}
        for state in states:
            if state["bootId"] in previous_closures:
                continue
            closure = snapshot / "closures" / (state["bootId"] + ".json")
            closure.write_text(json.dumps({"bootId": state["bootId"], "valid": receipt["valid"], "reason": reason,
                "stoppedAt": stopped_at, "interruptions": [i for i in interruptions if i["bootId"] == state["bootId"]],
                "snapshotSha256": sha256_text(json.dumps(receipt, sort_keys=True))}))
            sh(["docker", "cp", str(closure), f"{self.project}-host:/data/prok-shell-guard/closures/{state['bootId']}.json"], timeout=15)
        return receipt

    def _operator_evidence(self):
        """Sample the already paired actor without running tools or draining synthesis."""
        if not self.started or not self.agent_id or not self.device_id:
            raise RuntimeError("PROKBOT_OPERATOR_NO_PAIRED_ACTOR")
        guard = self._shell_guard_observe() if self.shell_guard else None
        host = self._inspect_host_container()
        identity = self._inspect_resource_identity("container", self.project + "-host")
        if not identity or identity["id"] != host["containerId"] or not self._is_owned_by_self(identity["labels"]):
            raise RuntimeError("PROKBOT_OPERATOR_OWNERSHIP_UNPROVEN")
        script = r"""
            const fs=require("node:fs"), path=require("node:path"), crypto=require("node:crypto");
            const actor=process.argv[1], base="/data/runtime/host-data", actors=path.join(base,"agents");
            if(!/^[a-f0-9-]{36}$/.test(actor)) throw Error("invalid actor");
            const digest=b=>crypto.createHash("sha256").update(b).digest("hex");
            const regularDirectory=p=>{const s=fs.lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync(p)!==p)throw Error("unsafe directory")};
            function scan(dir,owned,relative="",out={}) {
                try { fs.lstatSync(dir) } catch(error) { if(error.code==="ENOENT") return out; throw error }
                regularDirectory(dir);
                for(const name of fs.readdirSync(dir).sort()){
                    const p=path.join(dir,name),rel=relative+name,st=fs.lstatSync(p);
                    if(st.isDirectory()) {scan(p,owned,rel+"/",out);continue}
                    if(!st.isFile()||st.nlink!==1||st.isSymbolicLink()) throw Error("unsafe memory entry");
                    const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
                    try {
                        const opened=fs.fstatSync(fd);if(opened.ino!==st.ino||opened.dev!==st.dev||opened.nlink!==1)throw Error("file identity changed");
                        const buf=fs.readFileSync(fd), after=fs.fstatSync(fd);
                        if(after.size!==buf.length||opened.mtimeMs!==after.mtimeMs)throw Error("file changed during observation");
                        out[rel]={sha256:digest(buf),bytes:buf.length,dev:st.dev,ino:st.ino};
                        if(owned) out[rel].base64=buf.toString("base64");
                    } finally {fs.closeSync(fd)}
                } return out;
            }
            regularDirectory(actors);regularDirectory(path.join(actors,actor));
            const own=scan(path.join(actors,actor,"memory"),true);
            const scopes={user:scan(path.join(base,"user-memory"),false),foreign:{}};
            for(const other of fs.readdirSync(actors).sort()){
                if(other===actor||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(other))continue;
                regularDirectory(path.join(actors,other));
                scopes.foreign[other]=scan(path.join(actors,other,"memory"),false);
            }
            console.log(JSON.stringify({own,protectedDigest:digest(JSON.stringify(scopes))}));
        """
        disk = json.loads(sh(["docker", "exec", host["containerId"], "/exec-daemon/node", "-e", script, self.agent_id], timeout=20).stdout)
        entries = self._api_call_read_only("getAgentTranscript", {"id": self.agent_id}, timeout=15) or []
        users = [{"id": e["id"], "textHash": sha256_text(e["content"]), "reactions": e.get("reactions") or []}
                 for e in entries if e.get("kind") == "message" and e.get("role") == "user" and isinstance(e.get("content"), str)]
        sampled_at = time.time()
        return {**disk, **({"shellGuard": guard} if guard else {}), "users": users, "agent": self.agent_id, "device": self.device_id,
                **({"memoryObserver": self._read_memory_observer(host["containerId"])} if self.observe_memory_completion else {}),
                "host": host, "api": self._api_call_read_only("getAgentMemories", {"id": self.agent_id}, timeout=15) or [],
                "at": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(sampled_at)) + ".%03dZ" % int((sampled_at % 1) * 1000)}

    def _prepare_memory_observer(self, source):
        if source is None:
            return []
        if self.run_dir is None:
            raise RuntimeError("PROKBOT_MEMORY_OBSERVER_RUN_DIR_REQUIRED")
        raw = sh(["docker", "run", "--rm", "--network", "none", "--entrypoint", "/exec-daemon/node",
                  self.host_image_id, "-e", f"process.stdout.write(require('fs').readFileSync({json.dumps(MEMORY_WRAPPER_PATH)},'utf8'))"]).stdout
        overlay = memory_wrapper_overlay(raw)
        if self.shell_guard:
            overlay = overlay.replace(MEMORY_WRAPPER_ANCHOR, SHELL_WRAPPER_INSERT + MEMORY_WRAPPER_ANCHOR)
            if sha256_text(overlay) != SHELL_WRAPPER_SHA256:
                raise RuntimeError("PROKBOT_V9_WRAPPER_MISMATCH")
        directory = self.run_dir / "observer"
        directory.mkdir(mode=0o755)
        files = [("host-capabilities.mjs", overlay.encode(), MEMORY_WRAPPER_PATH),
                 ("native-memory-observer.mjs", source, MEMORY_OBSERVER_PATH)]
        if self.shell_guard:
            files.extend([(name, base64.b64decode(item["base64"]), "/opt/prok-shell-guard/" + name) for name, item in self.shell_guard.items()])
        mounts = []
        for name, content, target in files:
            local = directory / name
            local.write_bytes(content)
            local.chmod(0o444)
            mounts.extend(["-v", f"{local}:{target}:ro"])
        return mounts

    def _read_memory_observer(self, container=None, timeout: float = 20):
        script = f"import({json.dumps(MEMORY_OBSERVER_PATH)}).then(m=>m.readCli())"
        return json.loads(sh(["docker", "exec", container or f"{self.project}-host", "/exec-daemon/node",
                              "--input-type=module", "-e", script], timeout=timeout).stdout)

    def _memory_observer_ready_reason(self, observation, host, previous_boot=None):
        try:
            r, d = observation["readiness"], observation["digests"]
            if observation["schema"] != "prok-native-memory-observer-v1" or not observation["pidAlive"]:
                return "identity"
            if not observation["bootId"] or observation["bootId"] == previous_boot:
                return "old-boot"
            if not r["attached"] or r["currentService"] != "observed" or r.get("attachError"):
                return "attachment"
            if observation["writeErrors"] != 0 or observation.get("readError"):
                return "io"
            expected = {"wrapper": SHELL_WRAPPER_SHA256 if self.shell_guard else MEMORY_WRAPPER_OVERLAY_SHA256, "observer": self.memory_observer_sha256,
                        "library": MEMORY_LIBRARY_SHA256}
            if any(d[k]["sha256"] != v or d[k].get("error") for k, v in expected.items()):
                return "digest"
            if d["loadedWrapperSha256"] != expected["wrapper"] or d["loadedObserverSha256"] != expected["observer"]:
                return "loaded-digest"
            if d["wrapper"]["path"] != MEMORY_WRAPPER_PATH or d["observer"]["path"] != MEMORY_OBSERVER_PATH:
                return "path"
            start = datetime.fromisoformat(observation["processStartedAt"].replace("Z", "+00:00")).timestamp()
            container_start = datetime.fromisoformat(host["startedAt"].replace("Z", "+00:00")).timestamp()
            if start < container_start - 2 or start > time.time() + 2:
                return "stale-process"
            return None
        except (KeyError, TypeError, ValueError):
            return "shape"

    def _wait_for_memory_observer(self, deadline, host, previous_boot=None):
        started = time.monotonic()
        deadline = min(deadline, started + 20)
        reason = "deadline"
        self.memory_observer_ready = False
        while time.monotonic() < deadline:
            try:
                observation = self._read_memory_observer(host["containerId"], timeout=max(0.01, deadline - time.monotonic()))
                reason = self._memory_observer_ready_reason(observation, host, previous_boot)
                if reason is None:
                    self.memory_observer_ready = True
                    self.memory_observer_boot = observation["bootId"]
                    return {"memoryObserver": {k: observation[k] for k in
                            ("schema", "bootId", "pid", "processStartedAt", "readiness", "digests")},
                            "memoryObserverReadyLatencyMs": round((time.monotonic() - started) * 1000)}
            except Exception:
                reason = "reader"
            time.sleep(min(0.2, max(0, deadline - time.monotonic())))
        raise RuntimeError(f"PROKBOT_MEMORY_OBSERVER_NOT_READY: {reason}")

    def _wait_for_host_ready(self, timeout_s=90):
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            try:
                st = self._admin_req("GET", "/admin/api/status", timeout=10)
                if st.get("model", {}).get("reload", {}).get("status") == "applied" and st.get("host", {}).get("connected"):
                    return st
            except Exception:
                pass
            time.sleep(1)
        captured = sh(["docker", "logs", "--tail", "40", f"{self.project}-host"], check=False)
        logs = captured.stdout
        if self.shell_guard:
            logs += captured.stderr
        raise RuntimeError(f"PROKBOT_HOST_STARTUP_TIMEOUT ({timeout_s}s): {logs[-2000:] if self.shell_guard else logs[-500:]}")

    def handle_start(self, data):
        if self.started or self.lock_fd is not None:
            raise RuntimeError("TARGET_ALREADY_STARTED")

        # Phase 0: Validate ALL parameters & explicit brokerMode BEFORE touching locks, filesystem, or Docker!
        project = data.get("project") or f"prokb-{uuid4().hex[:8]}"
        if not isinstance(project, str) or not PROJECT_RE.match(project):
            raise RuntimeError(f"PROKBOT_INVALID_PROJECT_NAME: {project}")
        broker_mode, ext_url, ext_cap, route_meta = validate_broker_config(data)
        self.native_budget = validate_budget_start(data)
        self.observe_checkpoints = data.get("observeCheckpoints", False)
        self.measurement = data.get("measurement") is True
        if self.measurement and broker_mode != "external":
            raise RuntimeError("MEASUREMENT_REQUIRES_NATIVE_EXTERNAL_ROUTE")
        observer_source = memory_observer_source(data)
        operator_owner = data.get("operatorOwner")
        if operator_owner is not None:
            if broker_mode != "external" or not isinstance(operator_owner, str) or not re.fullmatch(r"[a-f0-9]{32}", operator_owner):
                raise RuntimeError("PROKBOT_INVALID_OPERATOR_OWNER")
            self.owner_token = operator_owner
        disable_multitask = data.get("disableMultitask", False)
        if not isinstance(disable_multitask, bool) or (disable_multitask and not operator_owner):
            raise RuntimeError("PROKBOT_INVALID_MULTITASK_CONDITION")
        host_image_id = data.get("hostImageId")
        box_image_id = data.get("boxImageId")
        if not isinstance(host_image_id, str) or not host_image_id or not isinstance(box_image_id, str) or not box_image_id:
            raise RuntimeError("PROKBOT_IMAGE_IDS_REQUIRED")

        model_id = self.measurement_model = data.get("model", "deepseek-flash")
        effort = data.get("effort", "low")
        context_window = self.expected_window = int(data.get("contextWindowTokens", 32768))
        summary_threshold = self.expected_threshold = int(data.get("summaryThresholdTokens", 24000))
        startup_timeout = int(data.get("startupTimeoutSec", 90))
        tz = data.get("tz", "UTC")
        runs_root = Path(data.get("runsRoot") or "~/prokbot-runs").expanduser().resolve()

        if self.native_budget or self.observe_checkpoints:
            installed = verify_installation(NATIVE_VARIANT if self.native_budget else "original")
            require_pin(host_image_id == installed["manifest"]["images"]["hostImageId"], "IMAGE_DRIFT")
            require_pin(box_image_id == installed["manifest"]["images"]["boxImageId"], "BOX_DRIFT")

        domain = data.get("formalDomain")
        if domain is not None:
            require_pin(self.measurement and self.observe_checkpoints and observer_source and operator_owner
                        and disable_multitask and model_id == "deepseek-v4.1-flash"
                        and not data.get("runsRoot") and not data.get("shellGuardSources")
                        and re.fullmatch(r"[0-9a-f]{64}", domain)
                        and re.fullmatch(r"prokv3-[0-9a-f]{18}", project), "FORMAL_SCOPE")
            self.formal_domain = domain
            idle_ms = data.get("formalIdleMs")
            require_pin(type(idle_ms) == int and idle_ms > 0, "FORMAL_IDLE")
            self.formal_idle_s = idle_ms / 1000

        # Phase 1: Acquire exclusive non-blocking per-project lock BEFORE any collision check or mutation!
        self._acquire_project_lock(runs_root, project)

        try:
            # Phase 2: Strict non-destructive collision checks (filesystem + containers + networks + volumes)
            candidate_run_dir = runs_root / project
            if os.path.lexists(candidate_run_dir):
                raise RuntimeError(
                    f"PROKBOT_RUN_DIR_ALREADY_EXISTS: refusing to adopt or mutate existing directory {candidate_run_dir}"
                )
            self._check_docker_collisions(project)

            # Only now commit ownership of project name and atomically create run_dir (mode 0700, never exist_ok!)
            self.project = project
            self.host_image_id = host_image_id
            self.box_image_id = box_image_id
            self.broker_mode = broker_mode
            self.route_metadata = dict(route_meta)

            try:
                os.mkdir(candidate_run_dir, 0o700)
            except FileExistsError:
                raise RuntimeError(
                    f"PROKBOT_RUN_DIR_ALREADY_EXISTS: concurrent directory creation at {candidate_run_dir}"
                ) from None
            self.run_dir = candidate_run_dir
            self.owns_run_dir = True

            owner_file = self.run_dir / "owner.json"
            owner_file.write_text(json.dumps({
                "ownerToken": self.owner_token,
                "project": project,
                "pid": os.getpid(),
                "createdAt": now_iso(),
                "brokerMode": broker_mode,
            }, indent=2) + "\n", encoding="utf-8")
            os.chmod(owner_file, 0o600)

            self.shell_guard = data.get("shellGuardSources")
            if self.shell_guard is not None:
                if not observer_source or set(self.shell_guard) != {"native-shell-guard.mjs", "native-shell-attestation.mjs", "prok-v9-shell.json"}:
                    raise RuntimeError("PROKBOT_V9_GUARD_SOURCES")
                for name, item in self.shell_guard.items():
                    raw_source = base64.b64decode(item["base64"], validate=True)
                    if hashlib.sha256(raw_source).hexdigest() != item["sha256"]:
                        raise RuntimeError("PROKBOT_V9_GUARD_SOURCE_PIN")
                self.shell_guard_policy = json.loads(base64.b64decode(self.shell_guard["prok-v9-shell.json"]["base64"]))
            self.observe_memory_completion = observer_source is not None
            self.memory_observer_sha256 = data.get("memoryObserverSha256") if self.observe_memory_completion else None
            observer_mounts = self._prepare_memory_observer(observer_source)

            label_args = [
                "--label", f"{LABEL_MANAGED}=true",
                "--label", f"{LABEL_PROJECT}={project}",
                "--label", f"{LABEL_OWNER}={self.owner_token}",
            ]

            # Phase 3: Create labeled --internal networks and labeled fresh run volumes
            for net_suffix in ("exec", "broker"):
                nname = f"{project}_{net_suffix}"
                nid = sh(["docker", "network", "create", "--internal", *label_args, nname]).stdout.strip()
                self.owned_networks.append({"name": nname, "id": nid})

            net_info = json.loads(sh(["docker", "network", "inspect", f"{project}_broker"]).stdout)[0]
            broker_gw = net_info["IPAM"]["Config"][0]["Gateway"]

            for vol_suffix in ("host-data", "box-home", "box-workspace"):
                vname = f"{project}_{vol_suffix}"
                sh(["docker", "volume", "create", *label_args, vname])
                vol_ident = self._inspect_resource_identity("volume", vname)
                if not vol_ident or not self._is_owned_by_self(vol_ident["labels"]):
                    raise RuntimeError(
                        f"PROKBOT_VOLUME_OWNERSHIP_CONFLICT: volume {vname!r} was not freshly created with owner {self.owner_token}"
                    )
                self.owned_volumes.append({"name": vname})

            # Initialize approved Host-data subpaths (UID 1000, GID 1000, mode 0750)
            sh([
                "docker", "run", "--rm", "--network", "none",
                "-v", f"{project}_host-data:/data",
                "--entrypoint", "/exec-daemon/node", self.host_image_id, "-e",
                'const fs=require("fs");'
                'for(const d of ["/data/runtime","/data/runtime/host-data",'
                '"/data/runtime/host-data/agents","/data/runtime/host-data/user-memory",'
                '"/data/runtime/host-data/workflows","/data/runtime/host-data/plugins",'
                '"/data/runtime/host-data/managed-skills"]){'
                'fs.mkdirSync(d,{recursive:true,mode:0o750});fs.chownSync(d,1000,1000);fs.chmodSync(d,0o750);}'
                + ('fs.mkdirSync("/data/prok-shell-guard",{mode:0o700});fs.chownSync("/data/prok-shell-guard",1000,1000);' if self.shell_guard else '')
                + ('fs.mkdirSync("/data/prok-observer",{mode:0o700});fs.chownSync("/data/prok-observer",1000,1000);'
                   if self.observe_memory_completion else ''),
            ])

            # Phase 4: Bind explicitly requested broker route (external vs offline_fixture)
            if broker_mode == "external":
                parsed_ext = urllib.parse.urlsplit(ext_url)
                if parsed_ext.hostname in ("127.0.0.1", "localhost"):
                    ext_port = parsed_ext.port or (443 if parsed_ext.scheme == "https" else 80)
                    self.forwarder = LoopbackTcpForwarder(broker_gw, "127.0.0.1", ext_port)
                    path_part = parsed_ext.path.rstrip("/")
                    broker_url = f"{parsed_ext.scheme}://{broker_gw}:{self.forwarder.port}{path_part}"
                    self.route_metadata["externalForwardedViaInternalGateway"] = True
                else:
                    broker_url = ext_url
                broker_cap = ext_cap
            else:
                self.broker = LocalMockBroker(broker_gw, self.run_dir / "broker", {
                    "model": model_id,
                    "effort": effort,
                    "maxCallsPerEpoch": data.get("maxCallsPerEpoch", 11 if self.shell_guard else 8),
                    "maxTotalCalls": data.get("maxTotalCalls", 65 if self.shell_guard else 48),
                    "scenario": data.get("scenario", "smoke"),
                    "smokeToken": data.get("smokeToken", "PROKBOT-SMOKE-TOKEN"),
                    "blockedSubstrings": data.get("blockedSubstrings") or [],
                    "faultMode": data.get("faultMode"),
                    "faultEpoch": data.get("faultEpoch"),
                })
                broker_url = self.broker.url
                broker_cap = self.broker.capability
                self.route_metadata["brokerOrigin"] = f"http://{broker_gw}:{self.broker.port}"
                self.route_metadata["capabilitySha256Prefix"] = sha256_text(broker_cap)[:12]

            self.effective_broker_url = broker_url
            cap_file = self.run_dir / "broker-capability.secret"
            cap_file.write_text(broker_cap + "\n", encoding="utf-8")
            os.chmod(cap_file, 0o600)

            # Phase 5: Launch labeled amd64 executor box with ONLY scoped read-only subpath mounts
            box_cmd = [
                "docker", "run", "-d", "--name", f"{project}-box",
                *label_args,
                "--platform", "linux/amd64",
                "--network", f"{project}_exec", "--network-alias", "box",
                "--shm-size", "1g",
                "-v", f"{project}_box-home:/home/box",
                "-v", f"{project}_box-workspace:/workspace",
            ]
            for _tree, subpath, target in SCOPED_MEMORY_SUBPATHS:
                box_cmd.extend([
                    "--mount",
                    f"type=volume,src={project}_host-data,dst={target},readonly,volume-subpath={subpath}",
                ])
            box_cmd.append(self.box_image_id)
            box_cid = sh(box_cmd).stdout.strip()
            self.owned_containers.append({"name": f"{project}-box", "id": box_cid})

            # Phase 6: Launch labeled arm64 Host on private --internal broker + exec networks
            host_cid = sh([
                "docker", "run", "-d", "--init", "--name", f"{project}-host",
                *label_args,
                "--network", f"{project}_broker",
                "-e", "GROKBOT_BOX_HOST=box",
                "-e", "GROKBOT_VNC_URL=http://box:6080",
                "-e", "GROKBOT_FORK_VNC_URL=http://box:6081",
                "-e", "GROKBOT_HOST_MEMORY_MOUNTS=1",
                *(["-e", "SAND_MULTITASK=0"] if disable_multitask else []),
                "-e", f"TZ={tz}",
                "-v", f"{project}_host-data:/data",
                *observer_mounts,
                self.host_image_id,
            ]).stdout.strip()
            self.owned_containers.append({"name": f"{project}-host", "id": host_cid})
            sh(["docker", "network", "connect", f"{project}_exec", f"{project}-host"])

            host_info = self._inspect_host_container()
            self.host_boot_before = host_info
            self.host_origin = f"http://{host_info['brokerIp']}:8000"

            for _ in range(40):
                try:
                    urllib.request.urlopen(f"{self.host_origin}/admin/api/session", timeout=3).read()
                    break
                except Exception:
                    time.sleep(0.5)
            else:
                raise RuntimeError("PROKBOT_ADMIN_HTTP_NOT_READY")

            if data.get("simulateFailDuringStart"):
                raise RuntimeError(f"PROKBOT_SIMULATED_START_FAILURE: {data['simulateFailDuringStart']}")

            # Phase 7: Private admin bootstrap & model verification
            setup_key = sh(["docker", "exec", f"{project}-host", "cat", "/data/setup-key"]).stdout.strip()
            self.admin_password = "ProkB-" + secrets.token_urlsafe(18)
            pw_file = self.run_dir / "admin-password.secret"
            pw_file.write_text(self.admin_password + "\n", encoding="utf-8")
            os.chmod(pw_file, 0o600)

            cj = http.cookiejar.CookieJar()
            self.admin_opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
            self._admin_req("POST", "/admin/api/setup", {"setupKey": setup_key, "password": self.admin_password})
            self._admin_req("POST", "/admin/api/login", {"password": self.admin_password})
            harness_before = self._admin_req("GET", "/admin/api/harness") if operator_owner else None
            harness = self._admin_req("PUT", "/admin/api/harness", FROZEN_HARNESS)
            harness_after = self._admin_req("GET", "/admin/api/harness") if operator_owner else None
            if operator_owner and (not isinstance(harness_after, dict) or any(harness_after.get(k) != v for k, v in FROZEN_HARNESS.items())):
                raise RuntimeError("PROKBOT_HARNESS_READBACK_MISMATCH")

            model_cfg = {
                "version": 1,
                "migrateLegacyRouting": True,
                "providers": [{
                    "id": "deepseek",
                    "name": "External Broker Route" if broker_mode == "external" else "Private Offline Fixture Broker",
                    "apiFormat": "openai",
                    "baseUrl": broker_url,
                    "apiKey": broker_cap,
                }],
                "profiles": [{
                    "id": "work",
                    "name": "Pinned Work Model",
                    "providerId": "deepseek",
                    "model": model_id,
                    "efforts": WORK_EFFORTS,
                    "contextWindowTokens": context_window,
                    "summaryThresholdTokens": summary_threshold,
                }],
                "defaultRoute": {"profileId": "work", "effort": effort, "fallbacks": []},
                "botRoutes": {},
            }
            if self.native_budget:
                model_cfg["profiles"][0]["maxOutputTokens"] = data["maxOutputTokens"]
            if operator_owner is None:
                model_test = self._admin_req("POST", "/admin/api/model/test", model_cfg, timeout=45)
                if not model_test.get("ok"):
                    raise RuntimeError(f"PROKBOT_MODEL_TEST_FAILED: {model_test}")
            else:
                # This would be an inference call outside the shared broker epoch.
                model_test = {"status": "NOT_SENT", "reason": "operator gates first inference on event admission"}
            self._admin_req("PUT", "/admin/api/model", model_cfg)
            if self.formal_domain:
                # The credential is a disposable tunnel capability. Never checkpoint it.
                self.formal_config = {**model_cfg, "providers": [
                    {k: v for k, v in model_cfg["providers"][0].items() if k not in ("apiKey", "baseUrl")}]}

            observer_deadline = time.monotonic() + startup_timeout
            self._wait_for_host_ready(timeout_s=startup_timeout)
            observer_receipt = self._wait_for_memory_observer(observer_deadline, host_info) if self.observe_memory_completion else {}
            operator_settings = {}
            budget_readback = {}
            if operator_owner:
                effective = self._admin_req("GET", "/admin/api/model")
                profiles = [p for p in effective.get("profiles", []) if p.get("id") == "work"]
                route = effective.get("defaultRoute") or {}
                if (len(profiles) != 1 or len(effective["profiles"]) != 1 or profiles[0].get("model") != model_id
                        or profiles[0].get("efforts") != WORK_EFFORTS or route.get("tiers")
                        or profiles[0].get("providerId") != "deepseek"
                        or (not self.native_budget and "maxOutputTokens" in profiles[0])
                        or profiles[0].get("contextWindowTokens") != context_window
                        or profiles[0].get("summaryThresholdTokens") != summary_threshold
                        or route.get("profileId") != "work" or route.get("effort") != effort
                        or route.get("fallbacks") != [] or effective.get("botRoutes")
                        or effective.get("classifierModel") or effective.get("reload", {}).get("status") != "applied"):
                    raise RuntimeError("PROKBOT_MODEL_READBACK_MISMATCH")
                operator_settings = {"harnessBefore": harness_before, "harnessAfter": harness_after,
                    "contextWindowTokens": profiles[0]["contextWindowTokens"], "summaryThresholdTokens": profiles[0]["summaryThresholdTokens"],
                    "route": {"profileId": "work", "effort": effort, "fallbacks": 0, "adaptiveClassifier": False},
                    "modelReload": "applied"}
                if model_id == "deepseek-v4.1-flash" and self.observe_checkpoints:
                    operator_settings["model"] = profiles[0]["model"]
                if self.native_budget:
                    budget_readback["nativeBudget"] = self._native_budget_receipt(effective, host_info)
                    operator_settings["maxOutputTokens"] = budget_readback["nativeBudget"]["maxOutputTokens"]
                if disable_multitask:
                    effective_gate = sh(["docker", "exec", f"{project}-host", "printenv", "SAND_MULTITASK"]).stdout.strip()
                    if effective_gate != "0":
                        raise RuntimeError("PROKBOT_MULTITASK_READBACK_MISMATCH")
                    operator_settings["sandMultitask"] = effective_gate

            # Phase 8: Pair truthfully named headless desktop client
            pk = self._admin_req("POST", "/admin/api/pairing-keys", {})
            pairing_code = pk.get("pairingKey") or pk.get("key") or ""
            pair_file = self.run_dir / "pairing-code.secret"
            pair_file.write_text(pairing_code + "\n", encoding="utf-8")
            os.chmod(pair_file, 0o600)

            pair_req = urllib.request.Request(
                f"{self.host_origin}/connect/pair",
                method="POST",
                headers={"Content-Type": "application/json"},
                data=json.dumps({
                    "pairingKey": pairing_code,
                    "deviceName": "secretary-benchmark-headless-desktop",
                    "platform": "desktop",
                }).encode("utf-8"),
            )
            paired = json.loads(urllib.request.urlopen(pair_req, timeout=15).read().decode("utf-8"))
            self.device_id = paired["deviceId"]
            self.device_token = paired["token"]
            cred_file = self.run_dir / "device-credentials.json"
            cred_file.write_text(json.dumps({
                "deviceId": self.device_id,
                "token": self.device_token,
                "server": self.host_origin,
            }, indent=2) + "\n", encoding="utf-8")
            os.chmod(cred_file, 0o600)
            verified_dev = self._verify_device_status()

            self.sse = SseTracker(self.host_origin, self.device_token)
            time.sleep(0.3)

            created = self._api_call("createAgent", {
                "name": data.get("botName", "BenchmarkBot"),
                "description": "Issue 122 Package B headless native ProkBot",
                "isIntroductionSuppressed": True,
                "isKickstartRequested": False,
            })
            agent = created.get("agent") if isinstance(created, dict) else created
            self.agent_id = agent["id"]
            self.agent_store_path = agent.get("path")

            isolation = self._inspect_box_mounts_and_isolation()
            if not (isolation["boxReadOnlyMemoryEnforced"] and isolation["boxNoHostSecretsOrDockerSocket"]
                    and isolation["boxInternetBlocked"] and isolation["boxBrokerBlocked"] and isolation["hostInternetBlocked"]):
                raise RuntimeError(f"PROKBOT_ISOLATION_AUDIT_FAILED: {json.dumps(isolation)}")

            self.started = True
            self._start_shell_guard_observer()
            return {
                "ready": True,
                **observer_receipt,
                "project": project,
                "ownerToken": self.owner_token,
                "routeMetadata": dict(self.route_metadata),
                "hostContainer": host_info,
                "device": {
                    "deviceId": self.device_id,
                    "deviceName": verified_dev.get("deviceName"),
                    "platform": verified_dev.get("platform"),
                    "connected": verified_dev.get("connected"),
                },
                "bot": {
                    "agentId": self.agent_id,
                    "storePath": self.agent_store_path,
                },
                "harness": harness,
                **budget_readback,
                **({"operatorSettings": operator_settings} if operator_owner else {}),
                "modelTest": model_test,
                "isolation": isolation,
                "sse": self.sse.status(),
            }
        except Exception as err:
            first_error = str(err)
            had_owned = bool(
                self.owns_run_dir
                or self.owned_containers
                or self.owned_networks
                or self.owned_volumes
                or self.broker
                or self.forwarder
                or self.sse
            )
            if self.sse:
                self.sse.close()
                self.sse = None
            if self.broker:
                self.broker.close()
                self.broker = None
            if self.forwarder:
                self.forwarder.close()
                self.forwarder = None
            if not had_owned:
                self.project = None
                self.run_dir = None
                self._release_project_lock()
                raise RuntimeError(first_error) from None
            # Only clean up resources actually created and label-owned by THIS run!
            cleanup = self._cleanup_owned_docker(remove_volumes=True)
            self._cleanup_owned_run_dir(remove_run_dir=True)
            self.project = None
            self.run_dir = None
            self._release_project_lock()
            raise RuntimeError(
                f"PROKBOT_START_FAILED_CLEANED: {first_error} | cleanup={json.dumps(cleanup)}"
            ) from None

    def _assert_admissible(self):
        if not self.started:
            raise RuntimeError("TARGET_NOT_STARTED")
        if self.observe_memory_completion and not self.memory_observer_ready:
            raise RuntimeError("PROKBOT_MEMORY_OBSERVER_NOT_READY: input blocked")
        if self.terminal_failure:
            raise RuntimeError(f"PROKBOT_RUN_FAILED_CLOSED: {self.terminal_failure['code']} ({self.terminal_failure['reason']})")

    def handle_deliver(self, data, activity=None):
        self._assert_admissible()
        seq = data.get("sequence")
        text = data.get("text")
        event_id = data.get("id") or f"ev-{seq}"
        if not isinstance(text, str) or seq != len(self.observations) + 1:
            raise RuntimeError("TARGET_EVENT_SEQUENCE")
        timeout_s = self.formal_idle_s if self.formal_domain else (900 if self.measurement else float(data.get("timeoutSec", 90)))
        blocked = data.get("blockedSubstrings") or []

        if self.broker:
            self.broker.set_epoch(seq, blocked)

        pre_transcript = self._api_call_read_only("getAgentTranscript", {"id": self.agent_id}) or []
        pre_ids = {item.get("id") for item in pre_transcript if isinstance(item, dict)}
        unattributed = []
        if self.measurement:
            seen = getattr(self, "measurement_seen_ids", set())
            unattributed = [item for item in pre_transcript if isinstance(item, dict) and item.get("kind") == "send-message" and item.get("id") not in seen]
        pre_mem = self._snapshot_memory_store()
        pre_req_count = len(self.broker.records) if self.broker else 0
        pre_sse_count = self.sse.status()["frameCount"] if self.sse else 0

        self._api_call("sendPrompt", {"agentId": self.agent_id, "prompt": text})

        deadline = time.monotonic() + timeout_s
        if activity:
            activity.observed()
        saw_running = False
        idle = False
        progress = None
        while time.monotonic() < (activity.deadline if activity else deadline) and not self.measurement_cancelled:
            if self.shell_guard:
                self._shell_guard_observe()
            agents = self._api_call_read_only("listAgents", {}) or []
            cur = next((a for a in agents if a.get("id") == self.agent_id), None)
            running = bool(cur and cur.get("isRunning"))
            if running:
                saw_running = True
            cur_tr = self._api_call_read_only("getAgentTranscript", {"id": self.agent_id}) or []
            if self.measurement:
                observer = self._read_memory_observer()
                # Unrelated memory timer activity cannot keep a silent delivery alive.
                progress_frame = cur_tr if activity else [cur_tr, observer.get("completedInvocations"), observer.get("activeInvocations")]
                signature = sha256_text(json.dumps(progress_frame, sort_keys=True))
                health = self._admin_get_read_only("/health")
                if activity and time.monotonic() >= activity.deadline:
                    break  # An overdue read cannot revive a silently expired turn.
                if signature != progress or (not self.formal_domain and health.get("busyOnlyAwaitingApproval")):
                    progress = signature
                    deadline = time.monotonic() + timeout_s
                    if activity:
                        activity.observed()
            has_new_reply = any(
                isinstance(item, dict)
                and item.get("id") not in pre_ids
                and item.get("kind") == "send-message"
                for item in cur_tr
            )
            sealed = bool(self.broker and str(seq) in self.broker.sealed_epochs)
            if not running and (
                has_new_reply
                or sealed
                or (saw_running and (self.broker is None or len(self.broker.records) > pre_req_count))
            ):
                idle = True
                break
            time.sleep(0.4)

        post_transcript = self._api_call_read_only("getAgentTranscript", {"id": self.agent_id}) or []
        new_entries = [item for item in post_transcript if isinstance(item, dict) and item.get("id") not in pre_ids]
        messages = []
        for item in new_entries:
            if item.get("kind") == "send-message":
                msg_obj = item.get("message") or {}
                messages.append({
                    "id": item.get("id"),
                    "type": msg_obj.get("type"),
                    "text": msg_obj.get("content", ""),
                    "timestampMs": item.get("timestampMs"),
                })
        broker_snap = self.broker.snapshot(epoch=seq) if self.broker else None
        epoch_sealed = bool(broker_snap and str(seq) in broker_snap["sealedEpochs"])
        post_mem = self._snapshot_memory_store()

        if not idle or epoch_sealed:
            reason = (
                f"EPOCH_SEALED:{broker_snap['sealedEpochs'][str(seq)]['reason']}"
                if epoch_sealed
                else f"TURN_TIMEOUT_{timeout_s}s"
            )
            self.terminal_failure = {
                "code": "PROKBOT_RUN_FAILED_CLOSED",
                "reason": reason,
                "sequence": seq,
                "at": now_iso(),
            }

        if self.measurement:
            self.measurement_seen_ids = {item.get("id") for item in post_transcript if isinstance(item, dict)}
        obs = {
            **({"unattributed": unattributed} if self.measurement else {}),
            **({"formalProgress": activity.ordinal} if activity else {}),
            "id": event_id,
            "sequence": seq,
            "inputId": f"prokbot-{self.agent_id}-seq-{seq}",
            "agentId": self.agent_id,
            "routeMetadata": dict(self.route_metadata) if self.route_metadata else None,
            "idle": idle,
            "epochSealed": epoch_sealed,
            "seal": broker_snap["sealedEpochs"].get(str(seq)) if broker_snap else None,
            "messages": messages,
            "newTranscriptEntriesCount": len(new_entries),
            "sseDeltaFrames": (self.sse.status()["frameCount"] - pre_sse_count) if self.sse else 0,
            "sse": self.sse.status() if self.sse else None,
            "brokerRequests": broker_snap["records"] if broker_snap else [],
            "memoryDelta": {
                "beforeDigest": pre_mem["digest"],
                "afterDigest": post_mem["digest"],
                "changed": pre_mem["digest"] != post_mem["digest"],
                "agentMemoryFiles": post_mem["agentMemoryFiles"],
                "boxVisibleAgentMemoryFiles": post_mem["boxVisibleAgentMemoryFiles"],
                "apiMemories": post_mem["apiMemories"],
            },
            "terminalFailure": self.terminal_failure,
        }
        self.observations.append(obs)
        return obs

    def handle_wait_memory(self, data):
        self._assert_admissible()
        timeout_s = float(data.get("timeoutSec", 35))
        token = data.get("expectToken")
        pre_mem = self._snapshot_memory_store()
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            cur_mem = self._snapshot_memory_store()
            broker_recs = self.broker.snapshot()["records"] if self.broker else []
            mem_reqs = [r for r in broker_recs if r["role"] == "memory_extraction" and r["state"] == "completed"]
            has_token_in_store = (
                (not token)
                or any(token in f.get("preview", "") for f in cur_mem["agentMemoryFiles"])
                or any(token in json.dumps(m) for m in cur_mem["apiMemories"])
            )
            has_synthesized_entry = (
                len(cur_mem["apiMemories"]) > 0
                or any("synthesized" in f.get("rel", "") or f.get("rel", "").endswith(".md") for f in cur_mem["agentMemoryFiles"])
            )
            broker_ok = (len(mem_reqs) > 0) if self.broker is not None else True
            if broker_ok and has_synthesized_entry and has_token_in_store:
                return {
                    "observed": True,
                    "memoryModelRequestsCount": len(mem_reqs) if self.broker is not None else None,
                    "memoryModelRequests": mem_reqs,
                    "externalReceiptVisibility": self.route_metadata["externalReceiptVisibility"] if self.route_metadata else None,
                    "storeChanged": cur_mem["digest"] != pre_mem["digest"] or len(cur_mem["agentMemoryFiles"]) > 0,
                    "tokenLinkedInStore": has_token_in_store,
                    "memorySnapshot": cur_mem,
                }
            time.sleep(0.5)
        cur_mem = self._snapshot_memory_store()
        broker_recs = self.broker.snapshot()["records"] if self.broker else []
        mem_reqs = [r for r in broker_recs if r["role"] == "memory_extraction"]
        return {
            "observed": False,
            "memoryModelRequestsCount": len(mem_reqs) if self.broker is not None else None,
            "memoryModelRequests": mem_reqs,
            "externalReceiptVisibility": self.route_metadata["externalReceiptVisibility"] if self.route_metadata else None,
            "storeChanged": cur_mem["digest"] != pre_mem["digest"],
            "tokenLinkedInStore": False,
            "memorySnapshot": cur_mem,
        }

    def handle_compact(self, data):
        self._assert_admissible()
        timeout_s = float(data.get("timeoutSec", 60))
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if self.shell_guard:
                self._shell_guard_observe()
            agents = self._api_call_read_only("listAgents", {}) or []
            cur = next((a for a in agents if a.get("id") == self.agent_id), None)
            if cur and not cur.get("isRunning"):
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("PROKBOT_COMPACT_BOT_NOT_IDLE")

        if self.broker and data.get("epoch") is not None:
            self.broker.set_epoch(data["epoch"])

        pre_reqs = len(self.broker.records) if self.broker else 0
        res = self._admin_req("POST", f"/admin/api/agents/{self.agent_id}/summarize", {}, timeout=None if self.measurement else timeout_s)
        post_recs = self.broker.snapshot()["records"][pre_reqs:] if self.broker else []
        comp_reqs = [r for r in post_recs if r["role"] == "compaction_summary"]
        return {
            "ok": bool(res.get("ok")),
            "agentId": self.agent_id,
            "status": res.get("status"),
            "compactionRequests": comp_reqs,
            "compactionRequestObserved": (len(comp_reqs) > 0) if self.broker is not None else None,
            "externalReceiptVisibility": self.route_metadata["externalReceiptVisibility"] if self.route_metadata else None,
            "sse": self.sse.status() if self.sse else None,
        }

    def handle_restart_host(self, data):
        self._assert_admissible()
        before_host = self._inspect_host_container()
        before_sse = self.sse.status() if self.sse else None
        before_tr = self._api_call_read_only("getAgentTranscript", {"id": self.agent_id}) or []
        before_mem = self._snapshot_memory_store()

        saved_cursor = before_sse["lastEventId"] if before_sse else ""
        if self.sse:
            self.sse.close()
            self.sse = None

        self.memory_observer_ready = False
        self._stop_shell_guard_observer()
        sh(["docker", "stop", "-t", "25", f"{self.project}-host"], timeout=40)
        stopped = {"stoppedHost": self._stopped_host(before_host)} if self.observe_checkpoints else {}
        guard_closure = self._shell_guard_stopped_snapshot("restart") if self.shell_guard else None
        if guard_closure is not None and not guard_closure["valid"]:
            raise RuntimeError("PROKBOT_V9_RESTART_CLOSURE_INVALID")
        return self._reconnect(data, before_host, before_tr, before_mem, saved_cursor, stopped, guard_closure)

    def _reconnect(self, data, before_host, before_tr, before_mem, saved_cursor, stopped, guard_closure, route=None):
        sh(["docker", "start", f"{self.project}-host"], timeout=30)
        self.restart_count += 1

        after_host = self._inspect_host_container()
        self.host_origin = f"http://{after_host['brokerIp']}:8000"

        for _ in range(40):
            try:
                urllib.request.urlopen(f"{self.host_origin}/admin/api/session", timeout=3).read()
                break
            except Exception:
                time.sleep(0.5)
        else:
            raise RuntimeError("PROKBOT_HOST_RESTART_HTTP_NOT_READY")

        self._admin_req("POST", "/admin/api/login", {"password": self.admin_password})
        if route:
            # Rebind only the temporary authenticated loopback address and capability.
            provider = {**self.formal_config["providers"][0], "baseUrl": self.effective_broker_url, "apiKey": route}
            self._admin_req("PUT", "/admin/api/model", {**self.formal_config, "providers": [provider]})
        startup_timeout = int(data.get("startupTimeoutSec", 90))
        observer_deadline = time.monotonic() + startup_timeout
        self._wait_for_host_ready(timeout_s=startup_timeout)
        observer_receipt = self._wait_for_memory_observer(observer_deadline, after_host, self.memory_observer_boot) if self.observe_memory_completion else {}
        self._start_shell_guard_observer()

        verified_dev = self._verify_device_status()
        if verified_dev.get("deviceId") != self.device_id:
            raise RuntimeError("PROKBOT_RESTART_DEVICE_ID_MISMATCH")

        self.sse = SseTracker(self.host_origin, self.device_token, last_event_id=saved_cursor)
        time.sleep(0.5)
        after_sse = self.sse.status()

        agents = self._api_call_read_only("listAgents", {}) or []
        same_bot = next((a for a in agents if a.get("id") == self.agent_id), None)
        if not same_bot:
            raise RuntimeError(f"PROKBOT_RESTART_LOST_BOT: {self.agent_id}")
        after_tr = self._api_call_read_only("getAgentTranscript", {"id": self.agent_id}) or []
        after_mem = self._snapshot_memory_store()
        operator_context = {}
        if self.native_budget or data.get("inspectOperatorContext") is True:
            effective = self._admin_req("GET", "/admin/api/model")
            work = [p for p in effective.get("profiles", []) if p.get("id") == "work"]
            if len(work) != 1 or (effective.get("defaultRoute") or {}).get("profileId") != "work":
                raise RuntimeError("PROKBOT_RESTART_MODEL_READBACK_MISMATCH")
            operator_context["operatorContext"] = {
                "contextWindowTokens": work[0].get("contextWindowTokens"),
                "summaryThresholdTokens": work[0].get("summaryThresholdTokens"),
                "sandMultitask": sh(["docker", "exec", f"{self.project}-host", "printenv", "SAND_MULTITASK"]).stdout.strip(),
            }
            if self.measurement_model == "deepseek-v4.1-flash" and self.observe_checkpoints:
                route = effective["defaultRoute"]
                require_pin(len(effective["profiles"]) == 1 and work[0].get("model") == self.measurement_model
                            and work[0].get("providerId") == "deepseek" and route.get("effort") == self.route_metadata["effort"]
                            and work[0].get("efforts") == WORK_EFFORTS
                            and work[0].get("contextWindowTokens") == self.expected_window
                            and work[0].get("summaryThresholdTokens") == self.expected_threshold
                            and (self.native_budget or "maxOutputTokens" not in work[0])
                            and route.get("fallbacks") == [] and not route.get("tiers")
                            and not effective.get("botRoutes") and not effective.get("classifierModel")
                            and effective.get("reload", {}).get("status") == "applied", "REBOOT_ROUTE_DRIFT")
                operator_context["operatorContext"].update(model=work[0]["model"],
                    route={"effort": route["effort"], "fallbacks": 0, "adaptiveClassifier": False})
            if self.native_budget:
                operator_context["nativeBudget"] = self._native_budget_receipt(effective, after_host)
                operator_context["operatorContext"]["maxOutputTokens"] = operator_context["nativeBudget"]["maxOutputTokens"]
        before_ids = [item.get("id") for item in before_tr if isinstance(item, dict)]
        after_ids = [item.get("id") for item in after_tr if isinstance(item, dict)]

        return {
            "restarted": True,
            **({"shellGuardClosure": guard_closure} if guard_closure is not None else {}),
            **observer_receipt,
            **operator_context,
            **stopped,
            "restartCount": self.restart_count,
            "beforeHost": before_host,
            "afterHost": after_host,
            "distinctHostStartTime": before_host["startedAt"] != after_host["startedAt"],
            "sameDeviceId": verified_dev.get("deviceId") == self.device_id,
            "deviceId": self.device_id,
            "sameBotId": same_bot["id"] == self.agent_id,
            "agentId": self.agent_id,
            "sseCursorBefore": saved_cursor,
            "sseAfterReconnect": after_sse,
            "transcriptEntriesBefore": len(before_tr),
            "transcriptEntriesAfter": len(after_tr),
            "transcriptIdDigestBefore": sha256_text(json.dumps(before_ids)),
            "transcriptIdDigestAfter": sha256_text(json.dumps(after_ids)),
            "transcriptPrefixRetained": bool(before_ids and all(before_ids)) and after_ids[:len(before_ids)] == before_ids,
            "memoryDigestBefore": before_mem["digest"],
            "memoryDigestAfter": after_mem["digest"],
            "memoryRetained": before_mem["digest"] == after_mem["digest"],
        }

    def _formal_inventory(self, snapshot, stopped):
        for kind, suffixes in (("container", ["-host", "-box"]), ("volume", ["_host-data", "_box-home", "_box-workspace"]),
                               ("network", ["_exec", "_broker"])):
            entries = snapshot["owned_" + kind + "s"]
            require_pin(sorted(e["name"] for e in entries) == sorted(self.project + s for s in suffixes), "FORMAL_INVENTORY")
            for entry in entries:
                row = self._inspect_resource_identity(kind, entry["name"])
                require_pin(row and self._is_owned_by_self(row["labels"]) and
                            row["id"] == (entry["name"] if kind == "volume" else entry["id"]), "FORMAL_OWNER")
                if kind == "container":
                    info = json.loads(sh(["docker", "inspect", entry["id"]]).stdout)[0]
                    image = snapshot["host_image_id" if entry["name"].endswith("-host") else "box_image_id"]
                    state = info["State"]
                    require_pin(info["Image"] == image and
                                (state["Status"] == "exited" and not state["Running"] and state["Pid"] == 0 if stopped
                                 else state["Status"] == "running" and state["Pid"] > 0), "FORMAL_PROCESS")
                if kind == "network":
                    net = json.loads(sh(["docker", "network", "inspect", entry["id"]]).stdout)[0]
                    require_pin(net["Internal"] and (not stopped or not net["Containers"]), "FORMAL_NETWORK")

    def handle_formal_guard(self, data):
        self._assert_admissible()
        require_pin(self.formal_domain and data.get("domain") == self.formal_domain, "FORMAL_SCOPE")
        host = self._inspect_host_container()
        observer = self._read_memory_observer(host["containerId"])
        require_pin(self._memory_observer_ready_reason(observer, host) is None and
                    observer["bootId"] == self.memory_observer_boot, "FORMAL_OBSERVER")
        effective = self._admin_req("GET", "/admin/api/model")
        profile = self.formal_config["profiles"][0]
        profiles = effective.get("profiles", [])
        route = effective.get("defaultRoute") or {}
        require_pin(len(profiles) == 1 and all(profiles[0].get(k) == profile[k] for k in
                    ("id", "model", "providerId", "contextWindowTokens", "summaryThresholdTokens", "efforts"))
                    and (self.native_budget or "maxOutputTokens" not in profiles[0])
                    and route.get("profileId") == "work" and route.get("effort") == self.route_metadata["effort"]
                    and route.get("fallbacks") == [] and not route.get("tiers")
                    and not effective.get("botRoutes") and not effective.get("classifierModel")
                    and effective.get("reload", {}).get("status") == "applied", "FORMAL_ROUTE")
        receipt = {"bootId": observer["bootId"], "host": host}
        if self.native_budget:
            receipt["nativeBudget"] = self._native_budget_receipt(effective, host)
        else:
            self._formal_inventory(vars(self), False)
        return receipt

    def handle_formal_suspend(self, data):
        self._assert_admissible()
        require_pin(self.formal_domain and data.get("domain") == self.formal_domain and
                    data.get("delivered") == len(self.observations), "FORMAL_SUSPEND")
        state = self._read_memory_observer()
        agents = self._api_call_read_only("listAgents", {}) or []
        require_pin(any(a.get("id") == self.agent_id and not a.get("isRunning") for a in agents) and
                    state.get("activeInvocations") == [] and not self._admin_get_read_only("/health").get("busyOnlyAwaitingApproval"),
                    "FORMAL_BUSY")
        fields = ("project", "formal_domain", "formal_idle_s", "formal_config", "measurement_model", "agent_id", "agent_store_path",
                  "device_id", "memory_observer_sha256", "memory_observer_boot", "owned_containers", "owned_networks",
                  "owned_volumes", "observations", "restart_count", "host_image_id", "box_image_id", "native_budget")
        snapshot = {k: getattr(self, k) for k in fields}
        self._formal_inventory(snapshot, False)
        before = self._inspect_host_container()
        snapshot.update(before=before, transcript=self._api_call_read_only("getAgentTranscript", {"id": self.agent_id}) or [],
                        memory=self._snapshot_memory_store(), cursor=self.sse.status()["lastEventId"], owner=sha256_text(self.owner_token))
        self.sse.close()
        self.sse = None
        self.forwarder.close()
        self.forwarder = None
        sh(["docker", "stop", "-t", "25", self.project + "-host", self.project + "-box"], timeout=70)
        self._formal_inventory(snapshot, True)
        snapshot["stoppedHost"] = self._stopped_host(before)
        raw = json.dumps(snapshot, sort_keys=True)
        digest = sha256_text(raw)
        target = self.run_dir / ("formal-" + digest + ".json")
        with os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), "w") as f:
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
        self.detached = True
        self._release_project_lock()
        return {"project": self.project, "domain": self.formal_domain, "sha256": digest, "delivered": len(self.observations),
                "stoppedHost": snapshot["stoppedHost"], "deviceId": self.device_id, "bot": self.agent_id}

    def handle_formal_resume(self, data):
        project, owner, domain, digest = [data.get(k, "") for k in ("project", "owner", "domain", "sha256")]
        require_pin(not self.has_owned_resources() and re.fullmatch(r"prokv3-[0-9a-f]{18}", project)
                    and re.fullmatch(r"[0-9a-f]{32}", owner) and re.fullmatch(r"[0-9a-f]{64}", domain)
                    and re.fullmatch(r"[0-9a-f]{64}", digest), "FORMAL_RESUME")
        mode, url, capability, meta = validate_broker_config(data)
        require_pin(mode == "external" and re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/v1", url)
                    and meta["model"] == "deepseek-v4.1-flash" and meta["effort"] in ("low", "none"), "FORMAL_ROUTE")
        root = Path("~/prokbot-runs").expanduser().resolve()
        self._acquire_project_lock(root, project)
        self.project, self.owner_token = project, owner
        directory = root / project
        require_pin(directory.is_dir() and directory.resolve() == directory and directory.stat().st_uid == os.getuid()
                    and directory.stat().st_mode & 0o777 == 0o700, "FORMAL_DIRECTORY")
        def private(name):
            file = directory / name
            st = file.lstat()
            require_pin(not file.is_symlink() and file.is_file() and st.st_nlink == 1 and st.st_uid == os.getuid()
                        and st.st_mode & 0o777 == 0o600, "FORMAL_FILE")
            return file.read_text("utf-8")
        raw = private("formal-" + digest + ".json")
        require_pin(sha256_text(raw) == digest and json.loads(private("owner.json"))["ownerToken"] == owner, "FORMAL_HASH")
        s = json.loads(raw)
        require_pin(s["project"] == project and s["owner"] == sha256_text(owner) and s["formal_domain"] == domain
                    and s["device_id"] == data["deviceId"] and s["agent_id"] == data["bot"]
                    and len(s["observations"]) == data["delivered"] and s["measurement_model"] == meta["model"], "FORMAL_BINDING")
        config = s["formal_config"]
        profile = config["profiles"][0]
        self.expected_window = profile["contextWindowTokens"]
        self.expected_threshold = profile["summaryThresholdTokens"]
        require_pin(config["defaultRoute"]["effort"] == meta["effort"]
                    and profile["efforts"] == WORK_EFFORTS
                    and (meta["effort"] != "none" or approved_profile(meta["model"], meta["effort"],
                                                                     self.expected_window, self.expected_threshold)),
                    "FORMAL_ROUTE")
        self._formal_inventory(s, True)
        images = verify_installation(NATIVE_VARIANT if s["native_budget"] else "original")["manifest"]["images"]
        require_pin(s["host_image_id"] == images["hostImageId"] and s["box_image_id"] == images["boxImageId"], "FORMAL_IMAGES")
        device = json.loads(private("device-credentials.json"))
        require_pin(device["deviceId"] == s["device_id"], "FORMAL_DEVICE")
        self.admin_password, self.device_token = private("admin-password.secret").strip(), device["token"]
        self.admin_opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.run_dir, self.owns_run_dir = directory, True
        for key in ("formal_domain", "formal_idle_s", "formal_config", "measurement_model", "agent_id", "agent_store_path", "device_id",
                    "memory_observer_sha256", "memory_observer_boot", "owned_containers", "owned_networks", "owned_volumes",
                    "observations", "restart_count", "host_image_id", "box_image_id", "native_budget"):
            setattr(self, key, s[key])
        self.measurement = self.observe_memory_completion = self.observe_checkpoints = True
        self.measurement_seen_ids = {m.get("id") for m in s["transcript"]}
        self.broker_mode, self.route_metadata = mode, meta
        self.route_metadata["externalForwardedViaInternalGateway"] = True
        net = json.loads(sh(["docker", "network", "inspect", project + "_broker"]).stdout)[0]
        gateway = net["IPAM"]["Config"][0]["Gateway"]
        self.forwarder = LoopbackTcpForwarder(gateway, "127.0.0.1", urllib.parse.urlsplit(url).port)
        self.effective_broker_url = f"http://{gateway}:{self.forwarder.port}/v1"
        sh(["docker", "start", project + "-box"], timeout=30)
        result = self._reconnect({"inspectOperatorContext": True}, s["before"], s["transcript"], s["memory"], s["cursor"],
                                 {"stoppedHost": s["stoppedHost"]}, None, capability)
        result["isolation"] = self._inspect_box_mounts_and_isolation()
        require_pin(all(result["isolation"][k] for k in ("boxReadOnlyMemoryEnforced", "boxNoHostSecretsOrDockerSocket",
                    "boxInternetBlocked", "boxBrokerBlocked", "hostInternetBlocked")), "FORMAL_ISOLATION")
        self.started = True
        os.rename(directory / ("formal-" + digest + ".json"), directory / ("consumed-" + digest + ".json"))
        return result

    def handle_stop(self, data):
        if self.sse:
            self.sse.close()
            self.sse = None
        broker_summary = self.broker.snapshot() if self.broker else None
        if self.broker:
            self.broker.close()
            self.broker = None
        if self.forwarder:
            self.forwarder.close()
            self.forwarder = None

        guard_closure = None
        guard_capture_failed = False
        native_stop_completed = False
        if self.shell_guard and self.started:
            try:
                self._stop_shell_guard_observer()
                sh(["docker", "stop", "-t", "25", f"{self.project}-host", f"{self.project}-box"], timeout=70)
                native_stop_completed = True
                guard_closure = self._shell_guard_stopped_snapshot("stop")
            except Exception as exc:
                guard_capture_failed = True
                guard_closure = {"schema": "prok-native-shell-closure-v1", "valid": False, "captureFailed": True,
                    "errors": ["PROKBOT_V9_CLOSURE_CAPTURE_FAILED"], "captureError": str(exc), "nativeStopCompleted": native_stop_completed,
                    "evidenceRetained": True, "retainedGuardDirectory": "/data/prok-shell-guard", "retainedRunDirectory": str(self.run_dir),
                    "retainedVolumes": [v["name"] for v in self.owned_volumes], "at": now_iso()}
        cleanup = None
        retained_volumes = []
        remove_volumes = not guard_capture_failed and data.get("removeVolumes", True) is not False
        remove_run_dir = not guard_capture_failed and data.get("removeRunDir", True) is not False
        if not remove_volumes and self.owned_volumes and self.project:
            retained_volumes = [v["name"] for v in self.owned_volumes]
            if self.lock_path is not None:
                marker_path = self.lock_path.parent / f".{self.project}.retained.json"
                marker_path.write_text(
                    json.dumps(
                        {
                            "project": self.project,
                            "ownerToken": self.owner_token,
                            "retainedAt": now_iso(),
                            "volumes": retained_volumes,
                        },
                        indent=2,
                    )
                    + "\n",
                    encoding="utf-8",
                )
                os.chmod(marker_path, 0o600)
            if self.run_dir and (self.run_dir / "owner.json").is_file() and not remove_run_dir:
                try:
                    meta = json.loads((self.run_dir / "owner.json").read_text("utf-8"))
                    meta["retained"] = True
                    meta["retainedAt"] = now_iso()
                    meta["retainedVolumes"] = retained_volumes
                    (self.run_dir / "owner.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
                    os.chmod(self.run_dir / "owner.json", 0o600)
                except Exception:
                    pass
        if self.owned_containers or self.owned_networks or self.owned_volumes:
            cleanup = self._cleanup_owned_docker(remove_volumes=remove_volumes)
            if not remove_volumes:
                # Explicitly retained volumes are no longer pending cleanup on stdin EOF.
                self.owned_volumes = []

        run_dir_removed = self._cleanup_owned_run_dir(
            remove_run_dir=remove_run_dir
        )
        proj = self.project
        self.started = False
        self.project = None
        self.run_dir = None
        self._release_project_lock()
        return {
            "stopped": True,
            "project": proj,
            "ownerToken": self.owner_token,
            "routeMetadata": dict(self.route_metadata) if self.route_metadata else None,
            "restartCount": self.restart_count,
            "runDirRemoved": run_dir_removed,
            "retainedVolumes": retained_volumes,
            "cleanup": cleanup,
            "brokerSummary": {
                "upstreamDispatches": broker_summary["upstreamDispatches"],
                "sealedEpochs": broker_summary["sealedEpochs"],
                "requestCount": len(broker_summary["records"]),
            } if broker_summary else None,
            "terminalFailure": self.terminal_failure,
            "readOnlyDiagnostics": list(self.read_only_diagnostics),
            **({"shellGuardClosure": guard_closure} if guard_closure is not None else {}),
        }


def main():
    ctrl = ProkBotRunController()
    writer = threading.Lock()
    active = None
    activity = None

    mutating_done = threading.Event()
    def reply(message):
        if threading.current_thread() is active:
            mutating_done.set()
        with writer:
            sys.stdout.write(json.dumps(message) + "\n")
            sys.stdout.flush()

    def dispatch(req_id, cmd, data, progress=None):
        try:
            if cmd == "capabilities":
                result = {
                    "protocol": 1,
                    "target": "prokbot-native-headless",
                    "commands": [
                        "capabilities", "start", "deliver", "wait_memory",
                        "compact", "restart_host", "observe", "export", "broker_snapshot", "stop",
                    ],
                }
            elif cmd == "start":
                result = ctrl.handle_start(data)
            elif cmd == "formal_guard":
                result = ctrl.handle_formal_guard(data)
            elif cmd == "formal_suspend":
                result = ctrl.handle_formal_suspend(data)
            elif cmd == "formal_resume":
                result = ctrl.handle_formal_resume(data)
            elif cmd == "deliver":
                result = ctrl.handle_deliver(data, progress)
            elif cmd == "wait_memory":
                result = ctrl.handle_wait_memory(data)
            elif cmd == "compact":
                result = ctrl.handle_compact(data)
            elif cmd == "restart_host":
                result = ctrl.handle_restart_host(data)
            elif cmd == "observe":
                result = ctrl.observations[-1] if ctrl.observations else None
            elif cmd == "shell_guard":
                result = ctrl._shell_guard_admin(data.get("action", "read"), data.get("payload"))
            elif cmd == "operator_evidence":
                result = ctrl._operator_evidence()
            elif cmd == "measurement_state" and ctrl.measurement:
                agent = next((a for a in (ctrl._api_call_read_only("listAgents", {}) or []) if a.get("id") == ctrl.agent_id), None)
                transcript = ctrl._api_call_read_only("getAgentTranscript", {"id": ctrl.agent_id}) or []
                observer = ctrl._read_memory_observer()
                result = {"idle": bool(agent and not agent.get("isRunning")),
                          "agent": agent, "transcriptDigest": sha256_text(json.dumps(transcript, sort_keys=True)),
                          "observer": observer, "waitingApproval": bool(ctrl._admin_get_read_only("/health").get("busyOnlyAwaitingApproval")),
                          "readOnlyDiagnostics": list(ctrl.read_only_diagnostics)}
                if ctrl.observe_checkpoints:
                    result.update(transcript=transcript, checkpoint=ctrl._checkpoint())
            elif cmd == "operator_state":
                ctrl._assert_admissible()
                agent = next((a for a in (ctrl._api_call_read_only("listAgents", {}) or []) if a.get("id") == ctrl.agent_id), None)
                result = {"idle": bool(agent and not agent.get("isRunning")),
                          "memory": ctrl._snapshot_memory_store(), "pendingEvidence": None,
                          "readOnlyDiagnostics": list(ctrl.read_only_diagnostics)}
            elif cmd == "export":
                result = {
                    "project": ctrl.project,
                    "ownerToken": ctrl.owner_token,
                    "routeMetadata": dict(ctrl.route_metadata) if ctrl.route_metadata else None,
                    "agentId": ctrl.agent_id,
                    "deviceId": ctrl.device_id,
                    "restartCount": ctrl.restart_count,
                    "observations": ctrl.observations,
                    "broker": ctrl.broker.snapshot() if ctrl.broker else None,
                    "terminalFailure": ctrl.terminal_failure,
                }
                if ctrl.measurement and ctrl.agent_id:
                    # Seal already-collected evidence even when the Host stays unavailable;
                    # never fabricate a transcript that could not be read.
                    try:
                        result["partialTranscript"] = ctrl._api_call_read_only("getAgentTranscript", {"id": ctrl.agent_id}) or []
                    except RuntimeError as err:
                        result["partialTranscriptUnavailable"] = True
                        result["partialTranscriptError"] = str(err)[:300]
                result["readOnlyDiagnostics"] = list(ctrl.read_only_diagnostics)
            elif cmd == "broker_snapshot":
                result = ctrl.broker.snapshot(epoch=data.get("epoch")) if ctrl.broker else None
            elif cmd == "stop":
                result = ctrl.handle_stop(data)
            elif cmd == "guarded_stop" and ctrl.shell_guard:
                result = ctrl.handle_stop(data)
            else:
                raise RuntimeError(f"UNSUPPORTED_COMMAND: {cmd}")
            reply({"id": req_id, "protocol": 1, "result": result})
        except Exception as err:
            reply({"id": req_id, "protocol": 1, "error": str(err)[:1200]})

    for raw_line in sys.stdin:
        if not raw_line.strip():
            continue
        try:
            req = json.loads(raw_line)
            req_id, cmd, data = req["id"], req["command"], req.get("data") or {}
        except (ValueError, TypeError, KeyError):
            reply({"id": None, "protocol": 1, "error": "INVALID_JSON"})
            continue
        if cmd == "formal_progress":
            # No request or reply. The owning RPC alone may settle the delivery.
            if (req.get("protocol") == 1 and req_id is None and activity and
                    not mutating_done.is_set() and not ctrl.measurement_cancelled):
                activity.accept(data)
            continue
        if ctrl.measurement and cmd == "stop":
            ctrl.measurement_cancelled = True
        if active is not None and not mutating_done.is_set() and not (ctrl.measurement and cmd == "stop") and cmd not in ("operator_evidence", "shell_guard", "measurement_state", "formal_guard") and not (ctrl.measurement and cmd == "export") and not (cmd == "guarded_stop" and ctrl.shell_guard):
            reply({"id": req_id, "protocol": 1, "error": "PROKBOT_OPERATOR_DELIVERY_IN_PROGRESS"})
            continue
        if cmd in ("deliver", "compact") and data.get("observeWhileRunning") is True:
            mutating_done.clear()
            activity = None
            if cmd == "deliver" and ctrl.measurement and ctrl.formal_domain:
                activity = FormalDeliveryProgress(ctrl.formal_domain, req_id, data.get("sequence"), ctrl.formal_idle_s)
            active = threading.Thread(target=dispatch, args=(req_id, cmd, data, activity), daemon=True)
            active.start()
            continue
        dispatch(req_id, cmd, data)
        if cmd in ("stop", "guarded_stop") or ctrl.detached:
            break
    if active is not None:
        active.join(timeout=5 if ctrl.shell_guard or ctrl.measurement else None)
    # Clean up ONLY resources actually owned by this controller on unexpected stdin EOF!
    if ctrl.has_owned_resources() and not ctrl.detached:
        try:
            ctrl.handle_stop({"removeVolumes": not ctrl.formal_domain, "removeRunDir": not ctrl.formal_domain})
        except Exception:
            pass


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--verify-installation":
        print(json.dumps(verify_installation(sys.argv[2])))
    else:
        main()
