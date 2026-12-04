# Pinned headless native ProkBot runtime (Package B)

This document explains how to prepare, verify, configure, operate, and test the pinned headless native ProkBot Host + `linux/amd64` executor runtime used by Secretary Benchmark Issue #122.

## Pinned components and license boundaries

Only independently written adapter code, protocol glue, tests, and retrieval instructions live in this repository. Upstream ProkBot patches and original Grok Bot runtime artifacts are **never redistributed in Git**; they are fetched and built locally inside a dedicated task-only Linux VM for noncommercial research use.

| Component | Origin | Pin / Revision | Verified Integrity / Digest | License / Notes |
| --- | --- | --- | --- | --- |
| ProkBot repository | `https://github.com/aha-duoduoduo/ProkBot` | `8c358bbc8922143f108d21d7a55dc94c40134ad1` (`8c358bbc`) | `LICENSE` SHA-256 `21c753908d34c5fe9c997f316e2079f7a5da5101fa575dd67618b635a45925b9`; `host/recipes/host/manifest.json` SHA-256 `c0ca4e3d0c321d0953f5b13709149ea80622b4747c865684545b3d4d1a21d35d` | `LicenseRef-ProkBot-Noncommercial-1.0` (noncommercial self-hosting & research only) |
| Original Host bundle | `https://public-asphr-vm-daemon-bucket.s3.us-east-1.amazonaws.com/sand-host-bundle/sand-host-bundle-d0a4baa.tgz` | `d0a4baa` | Archive SHA-256 `b03894dc9a29eadc6ee1b7265424fe5695d77c5af0cdc022f27338cd69f73d0f`; `host-main.cjs` `d7ffb02b...`; `agent-store-worker.cjs` `86857288...` | Original third-party terms; local research only, never redistributed |
| Execution desktop image (`box`) | `public.ecr.aws/k0i0n2g5/cursorenvironments/universal` (`linux/amd64`) | `9d2ac1b` (`grokbot-box-input:9d2ac1b`) | Manifest `sha256:73c04dc8722de013fb2ad99366171e3a4c7379f1253d127348a5047d13f0ed41`; Config `sha256:1bdd316ac812b6647fe1163e97f200b99edb155b97d927727e85dc0c5ea3cd6f` | Original third-party terms; local research only, never redistributed |
| Built Host image (`linux/arm64`) | Built locally via unmodified `host/release/build-docker.py` | `grokbot-host:8c358bbc-d0a4baa` | Recorded in `~/prokbot-cache/prokbot-runtime-manifest.json` (observed `sha256:a668932d2522f827248dbcab1038f0e0e7dc1133310ce2e10ec42f9c43ada84f`; internal `host-library-provenance.json` SHA-256 `049500449e8041c9c04e2230eed16565c35ecb0736ad1452cdebe2b44ced35d4`) | Local-only build product bound by immutable digest |
| Build base images | Official Docker Library (`public.ecr.aws/docker/library/` mirror when Docker Hub is unreachable) | `node:22-bookworm-slim` (`arm64`), `busybox:1.37` (`amd64`) | `node:22-bookworm-slim` `sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb`; `busybox:1.37` `sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec` | Recorded in manifest; drift rejected on verify |

If a pinned upstream input becomes unavailable or its digest mismatches, `prepare` preserves the error and expected digest and fails closed without substituting images or unlicensed alternatives.

## Prerequisites, VM environment, and disk space

- **macOS arm64 hosts**: Never build or run ProkBot on Mac Docker. Use a dedicated isolated Ubuntu arm64 Linux VM (e.g. Lima with Virtualization.framework `vz`, no host mounts, no provider credentials, no automated host port forwarding) with:
  - **Docker Engine >= 26.0.0** (API >= 1.45) and **Docker Compose >= 2.26.0** (required so `volume.subpath` mounts are enforced and cannot silently widen into whole `host-data` mounts).
  - **Working `linux/amd64` binfmt emulation**: Apple Rosetta Linux binfmt (`/mnt/lima-rosetta/rosetta`, verified in `prok-b`) or QEMU >= 9. Ubuntu 24.04's stock `qemu-user-static 8.2.2` crashes with `QEMU internal SIGSEGV {code=MAPERR, addr=0x20}` inside `open_self_maps()` when `grep` or `/exec-daemon/exec-daemon` reads `/proc/self/maps`; `verify` explicitly probes `uname -m`, `grep`, and `/exec-daemon/node -v` inside the pinned `box` image under `--network none` with bounded timeout to catch broken emulation before any run starts.
  - **Disk headroom**: On a 32 GiB thin disk (`~30 GiB` formatted root), the pinned `box` image (`1.93 GiB` compressed / `7.71 GiB` unpacked), `Host` image (`692 MB`), build layers, and upstream checkout use `~12 GiB`, leaving `~19 GiB` free. `prepare` asserts free disk space (`>= 14 GiB` before pulling `box`, `>= 6 GiB` before building when `box` is cached) and fails closed with exact byte counts rather than exhausting storage or silently omitting the executor.
- **Native Linux hosts**: Supported directly with `transport: "local"` when Docker >= 26.0.0, Compose >= 2.26.0, and Python 3.12+ are available.

## Configuration, checkout-independent reuse, and CLI

Package B has zero dependency on untracked dispatch files. Configure the VM transport using a user-owned JSON file outside ephemeral Git checkouts (recommended), environment variables, or CLI flags:

```json
{
  "transport": "lima",
  "limaInstance": "prok-b",
  "limaHome": "/path/to/lima-home",
  "limactlPath": "/path/to/limactl",
  "cacheDir": "~/prokbot-cache"
}
```

Or use `--guest-wrapper /path/to/wrapper` (`BENCHMARK_PROKBOT_GUEST_WRAPPER`) for a wrapper accepting `shell -- ...`, `put LOCAL REMOTE_REL`, and `get REMOTE_REL LOCAL`.

### CLI commands

```sh
export BENCHMARK_PROKBOT_CONFIG="/path/to/prokbot-runtime-config.json"

# Prepare or reuse the pinned runtime cache inside the VM (offline-safe once built)
npx tsx test_case/online/benchmark/prokbot/cli.ts prepare
npx tsx test_case/online/benchmark/prokbot/cli.ts prepare --offline

# Strictly read-only verification against the recorded immutable build manifest
npx tsx test_case/online/benchmark/prokbot/cli.ts verify
npx tsx test_case/online/benchmark/prokbot/cli.ts status

# Run genuine headless native smoke (deterministic local mock LLM, zero credentials)
npx tsx test_case/online/benchmark/prokbot/cli.ts smoke --output .local/qa/prokbot-smoke-receipt.json

# Run full combined live VM acceptance (cache reuse, native smoke, failed-start rollback, fresh-run isolation,
# negative wire/retry lifecycle, Target Protocol v1 worker, ownership/collision safety, safe cleanup,
# and synthetic local external HTTP route attestation)
npx tsx test_case/online/benchmark/prokbot/cli.ts acceptance --output .local/qa/prokbot-acceptance-receipt.json

# Optional targeted development sub-suites (defaults to --suite all)
npx tsx test_case/online/benchmark/prokbot/cli.ts acceptance --suite core
npx tsx test_case/online/benchmark/prokbot/cli.ts acceptance --suite ownership

# Strictly read-only Docker & run-lock inventory (never mutates or deletes any resource)
npx tsx test_case/online/benchmark/prokbot/cli.ts inventory --prefix prokb-

# Exact-ownership orphan recovery for a single stopped run (requires BOTH exact --project and --owner;
# honors the per-project flock, skips active runs and explicitly retained volumes, validates actual removal)
npx tsx test_case/online/benchmark/prokbot/cli.ts cleanup --project <EXACT_PROJECT> --owner <EXACT_OWNER_TOKEN>
```

### Run ownership, collision safety, and non-destructive cleanup

Every `run_daemon.py` start enforces strict per-run ownership before mutating any filesystem or Docker state:

1. **Pre-allocation validation**: Project name and explicit `brokerMode` are validated before touching locks, directories, or Docker.
2. **Exclusive per-project lock**: `run_daemon.py` acquires a non-blocking exclusive `fcntl.flock` on `<runsRoot>/.<project>.lock` (`LOCK_EX | LOCK_NB`) before checking or allocating anything. A colliding concurrent start fails immediately with `PROKBOT_PROJECT_LOCKED_CONCURRENT_START` without touching the active run.
3. **Non-destructive collision checks**: Before creating any resource, `run_daemon.py` checks `os.path.lexists(<runsRoot>/<project>)` and checks Docker for any existing containers (`<project>-*`), networks (`<project>_*`), or volumes (`<project>_*`). Collisions fail closed (`PROKBOT_RUN_DIR_ALREADY_EXISTS` or `PROKBOT_EXISTING_DOCKER_RESOURCES_COLLISION`) without mutating modes, adopting retained volumes, or deleting foreign artifacts. `run_dir` is created atomically via `os.mkdir(..., 0o700)` (never `exist_ok=True`) and stamped with `owner.json` (`0600`).
4. **Owner-labeled Docker resources**: Every container, network, and volume created by a run is stamped with `io.secretary.benchmark.managed=true`, `io.secretary.benchmark.project=<project>`, and `io.secretary.benchmark.owner=<ownerToken>`. Volume creation immediately re-inspects the volume labels to reject any external race (`PROKBOT_VOLUME_OWNERSHIP_CONFLICT`). When a run stops with `removeVolumes: false`, `run_daemon.py` writes `<runsRoot>/.<project>.retained.json` (`0600`) and clears pending teardown volume ownership so retained volumes survive both `stdin` EOF and subsequent orphan cleanup.
5. **Verified teardown & safe public cleanup**:
   - `stop`, failed-start rollback, and unexpected `stdin` EOF delete ONLY resources tracked in `owned_*` whose inspected ID and exact `ownerToken` label still match (and `run_dir` only when `owner.json` matches). Foreign/unmatched resources are preserved untouched and reported in `preservedForeign`.
   - Broad name-prefix cleanup is intentionally disallowed. Use `cli.ts inventory` (`inspectProkBotResources`) for strictly read-only inspection, and `cli.ts cleanup --project <PROJECT> --owner <OWNER_TOKEN>` (`cleanupProkBotProject`) for single-run orphan recovery. Both `inventory` and `cleanup` fail closed (`PROKBOT_DOCKER_INVENTORY_UNAVAILABLE` / `PROKBOT_DOCKER_INVENTORY_INVALID`) with zero resource mutations and preserve `run_dir` whenever any Docker list/inspect call fails or returns invalid JSON (treating only safely attested already-absent targets such as `No such container/network/volume` as absent). `cleanupProkBotProject` acquires the same per-project `flock`, refuses active/locked runs (`PROKBOT_PROJECT_LOCKED_ACTIVE`), skips running containers and explicitly retained volumes (`skippedActive` / `skippedRetained`) with zero removal attempts, skips foreign resources (`skippedForeign`), uses non-forcing `docker rm` / `docker volume rm` / `docker network rm`, and reports only verified exit-0 removals in `removed` (classifying disappeared or failed targets in `notFound` / `failed`).

### Immutable manifest binding

`prepare` writes `~/prokbot-cache/prokbot-runtime-manifest.json` (`0600`) once upon verified build/adoption, recording the exact built `hostImageId`, `boxImageId`, base image digests (`node:22-bookworm-slim`, `busybox:1.37`), `archiveSha256`, `licenseSha256`, `manifestSha256`, and internal `host-library-provenance.json` SHA-256. Subsequent `verify` calls are strictly read-only and reject any mutable Host tag repointing (`PROKBOT_HOST_IMAGE_DRIFT`), base image drift (`PROKBOT_BASE_IMAGE_DRIFT`), or upstream input change (`PROKBOT_UPSTREAM_PROVENANCE_DRIFT`). Because the cache and Docker images reside inside the dedicated VM (`~/prokbot-cache`), moving or recreating the benchmark Git checkout preserves full offline reuse.

## Isolation, networking, and mounts

Each run creates a fresh, uniquely named project (`prokb-<id>`) with separate volumes (`<project>_host-data`, `<project>_box-home`, `<project>_box-workspace`) and two private Docker `--internal` networks:

1. **`<project>_exec` (`--internal`)**: Connects `host` and `box` (`linux/amd64`) only. `box` has **zero internet egress** (`ENETUNREACH`) and **zero route to the broker** (`ENETUNREACH`).
2. **`<project>_broker` (`--internal`)**: Connects `host` to the per-run private broker listening strictly on the internal bridge gateway IP. `host` has **zero internet egress** (`ENETUNREACH`) and publishes **zero host ports**.
3. **Scoped read-only memory mounts on `box`**: Only the five approved read-only `volume-subpath` entries from upstream `compose.memory.yaml` are mounted into `box`:
   - `runtime/host-data/agents` -> `/data/runtime/host-data/agents` (`ro`)
   - `runtime/host-data/user-memory` -> `/data/runtime/host-data/user-memory` (`ro`)
   - `runtime/host-data/workflows` -> `/data/runtime/host-data/workflows` (`ro`)
   - `runtime/host-data/plugins` -> `/data/runtime/host-data/plugins` (`ro`)
   - `runtime/host-data/managed-skills` -> `/data/runtime/host-data/managed-skills` (`ro`)
   `validateExecutorMounts` rejects whole `host-data` mounts, writable memory mounts, Docker socket mounts, or host bind mounts. Startup probes also confirm `box` cannot write to `/data/runtime/host-data/agents` and cannot see `/data/model.env`, `/data/setup-key`, `/data/internal-host-token`, or `/var/run/docker.sock`.
4. **Private secrets**: Admin passwords, one-time pairing codes, paired device bearer tokens, and per-run broker capabilities stay strictly in `0700`/`0600` files under `~/prokbot-runs/<project>/` inside the VM and are never emitted into public receipts or Git.
5. **Expected optional check disclosure**: Inside `box`, the optional `box-doctor` egress probe (`https://www.google.com/generate_204`) reports failure by design because internet egress is intentionally blocked on `--internal` networks.

## Native protocol, frozen settings, and timers

- **Admin bootstrap & compaction**: Private `POST /admin/api/setup`, `POST /admin/api/login`, `PUT /admin/api/harness`, `POST /admin/api/model/test`, `PUT /admin/api/model`, `POST /admin/api/pairing-keys`, and scoped idle `POST /admin/api/agents/<agentId>/summarize` (with `x-grokbot-csrf: 1`).
- **Paired desktop client**: Pairs via `POST /connect/pair` (`deviceName: "secretary-benchmark-headless-desktop"`, `platform: "desktop"`), verifies via `GET /connect/status`, sends commands via `POST /api/<method>` (including pinned desktop shims), and subscribes to `GET /events` SSE with `Last-Event-ID` resume. Note: pinned Host `d0a4baa` emits SSE channels (`transcript`, `agents`, `agent-upserted`, `forever-box`, `memory`, `automations`, `box-disk-pressure`) on `/events` without server-assigned `id:` values; the adapter records the actual observed cursor faithfully without fabricating IDs.
- **Frozen non-default settings**:
  - `PUT /admin/api/harness`: `dreaming: true` (non-default); `browserUse`, `userForm`, `browserLoginImport`, `passkeys`, `macComputer`, `teachTask` all `false`.
  - Model routing (`PUT /admin/api/model`): single manual profile (`deepseek-flash`, `effort: "low"`, `contextWindowTokens: 32768`, `summaryThresholdTokens: 24000`), `fallbacks: []`, Jev classifier off (`tiers` omitted).
  - `GROKBOT_HOST_MEMORY_MOUNTS=1`, `TZ=UTC`.
- **Native memory synthesis timers (pinned Host `d0a4baa`)**:
  - With `dreaming: true`, post-turn `recordMemoryEvidence` records raw turn evidence on disk and schedules `MemorySynthesisService` with `MEMORY_SYNTHESIS_DEBOUNCE_MS = 15000` (15s), `MEMORY_SYNTHESIS_DEADLINE_MS = 90000` (90s), `MEMORY_SYNTHESIS_RETRY_ATTEMPTS = 3`, `MEMORY_SYNTHESIS_POLL_INTERVAL_MS = 3600000` (60m), and `MEMORY_SYNTHESIS_REFRESH_INTERVAL_MS = 86400000` (24h).
  - At 15s, ProkBot dispatches `<<SAND_MEMORY_SYNTHESIS_V1>>` and (when changes are proposed) `<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>`, then persists synthesized facts into `/data/runtime/host-data/agents/<agentId>/memory/profile.md` and `.dreaming/synthesized/*.memory`, visible both via `POST /api/getAgentMemories` and read-only inside `box`.
- **Declared pre-smoke Event-4 8-slot allocation**: ordinary turns & tools (`3`), post-turn memory extraction/verification (`2`), local auto-review (`1`), scoped boundary manual compaction (`1`), dreaming consolidation if triggered (`1`); event ceiling = `8`, smoke shared ceiling = `12`, unused slots never expand any ceiling.
- **Wire policy & retry containment**: The broker enforces exact model, DeepSeek `thinking: { type: "enabled" }` + `reasoning_effort: "low"`, preserved `reasoning_content` on assistant tool-call replays, and zero forbidden external tools. Any downgrade (such as ProkBot's `postWithFallback` dropping `reasoning_effort` after a 400), definitive refusal, or transport uncertainty durably seals the epoch with a sticky `422` (`x-should-retry: false`) and latches the run fail-closed with zero extra upstream sends.

## Explicit `brokerMode`, route metadata, and Package C Target v2 / Package D bridge contract

### Explicit `brokerMode` (zero silent mock fallback)

Both `ProkBotRuntimeSession.start` (`runtime.ts`), `target.ts`, and `run_daemon.py` make measured/external routing vs synthetic offline testing **explicit** and validate it **before** acquiring locks or allocating resources:

- **`brokerMode: "external"` (default)**:
  - Used automatically whenever `brokerMode` is omitted on normal public entries (`ProkBotRuntimeSession.start`, `target.ts` `start`, `run_daemon.py` `start`).
  - Requires a valid HTTP(S) `externalBrokerUrl` (or `gateway` in `target.ts`) with no embedded credentials/query/fragment AND an opaque `externalBrokerCapability` (or `capability`, >= 8 chars, no whitespace).
  - Refuses `faultMode` and **never silently falls back** to the local deterministic mock broker when route or capability parameters are missing or malformed (`PROKBOT_EXTERNAL_BROKER_URL_REQUIRED`, `PROKBOT_EXTERNAL_BROKER_URL_INVALID`, `PROKBOT_EXTERNAL_BROKER_CAPABILITY_REQUIRED`).
  - When `externalBrokerUrl` targets `127.0.0.1` or `localhost` inside the Linux VM (such as an SSH/vsock reverse-forwarded Package C broker), `run_daemon.py` binds a narrow single-port transparent TCP pass-through (`LoopbackTcpForwarder`) strictly on `<project>_broker`'s internal bridge gateway IP so ProkBot Host stays confined to its `--internal` Docker networks with zero internet egress.
  - **External receipt visibility**: In `"external"` mode, Package B does **not** instantiate a local mock broker (`export().broker === null`) and does not inspect or store upstream wire/cost receipts (`routeMetadata.externalReceiptVisibility = "controller-broker-owned"`). The external controller/broker (Package C/D) owns wire-policy enforcement, epoch seals, and cost accounting.
- **`brokerMode: "offline_fixture"` (explicit opt-in only)**:
  - Starts the bounded deterministic local mock DeepSeek broker for offline smoke, isolation, and negative-lifecycle testing (`routeMetadata.externalReceiptVisibility = "local-fixture-broker"`).
  - Rejects conflicting `externalBrokerUrl`/`externalBrokerCapability` arguments (`PROKBOT_CONFLICTING_BROKER_MODE`).
- **Sanitized `routeMetadata`**: Every `start`, `export`, and `stop` receipt records sanitized `routeMetadata` (`brokerMode`, `brokerOrigin`, `brokerBasePath`, `model`, `effort`, `capabilityPresent`, `capabilitySha256Prefix`, `externalReceiptVisibility`, `externalForwardedViaInternalGateway`) — distinct from credentials, never containing raw capabilities or bearer tokens.

### Package C Target v2 / Package D bridge contract

> **Important protocol boundary**: `test_case/online/benchmark/prokbot/target.ts` implements **Target Protocol v1** (`protocol: 1`) with Package B boundary extensions (`wait_memory`, `compact`, `restart_host`). It does **not** directly implement Package C's public **Target v2** protocol.

Package D must bridge Package C's shared Target v2 runner/controller to Package B using either the programmatic TypeScript API (`test_case/online/benchmark/prokbot/runtime.ts`, `install.ts`, `guest.ts`, `pin.ts`) or the `target.ts` v1 worker subprocess:

1. **Session & boundary command mapping (Package D adapter)**:
   - Map Package C Target v2 `start` (including positive `control` file, non-empty `denied` canary paths, model/effort/context config, and external broker URL + per-run capability) to `ProkBotRuntimeSession.start({ brokerMode: "external", externalBrokerUrl, externalBrokerCapability, ... })` or `target.ts` `start` (`control`, `denied`, `brokerMode: "external"`, `gateway`, `capability`). Note: `target.ts` unconditionally requires both `control` and non-empty `denied` canaries (`TARGET_ISOLATION_PREFLIGHT_ARGS_REQUIRED`).
   - Map Package C Target v2 sequential event delivery to `deliver({ id, sequence, text, timeoutSec, blockedSubstrings })`.
   - Map Package C Target v2 boundary lifecycle hooks (memory-extraction settling, idle compaction, clean Host restart/reconnect, export, and teardown) to Package B's `waitMemory` / `wait_memory`, `compact`, `restartHost` / `restart_host`, `exportRun` / `export`, and `stop`.
2. **Transport bridging into the isolated VM (`prok-b`)**:
   - On macOS arm64, Package C's shared live broker listens on macOS loopback (`127.0.0.1:<port>`), while ProkBot Host runs inside the isolated Linux VM with zero host mounts and zero internet egress.
   - Package D must establish a bounded per-run reverse port forward from the macOS broker into VM loopback `127.0.0.1:<vmPort>` (e.g. via `ssh -R 127.0.0.1:<vmPort>:127.0.0.1:<macPort>` over the Lima SSH control socket) and pass `externalBrokerUrl: "http://127.0.0.1:<vmPort>/v1"` plus the per-run opaque `externalBrokerCapability` to Package B.
   - Package B's `run_daemon.py` then transparently bridges `<project>_broker` gateway -> VM `127.0.0.1:<vmPort>` via `LoopbackTcpForwarder` while preserving full `--internal` network isolation for both `host` and `box`.
3. **Receipt ownership**:
   - Package B returns `ownerToken`, `routeMetadata`, isolation audit (`boxMounts`, `verifiedSubpaths`, `hostInternetBlocked`, `boxInternetBlocked`, `boxBrokerBlocked`), `device`, `bot`, `hostContainer`, `sse`, and `cleanup` receipts.
   - Package C's shared external broker owns live wire-policy receipts, token/cost accounting, and sticky epoch seals on the external route.

## Verification commands

```sh
# Offline unit & contract regressions (zero VM required, included in npm run verify)
npx tsx --test test_case/offline/benchmark/prokbot-runtime.test.ts

# Full repository type check & offline test suite
npm run verify
```


## Optional native memory completion observer

The v6 comparison selects `observeMemoryCompletion: true` on the runtime start RPC. The default path remains unobserved. The runtime derives a source-checked, read-only wrapper overlay and mounts the observer into the Host. The pinned Host library bytes, synthesis scheduling, retries and prompts remain unchanged. Receipts are kept in Host-only storage outside the executor's approved memory subpaths and read through the existing `operator_evidence` RPC.

Start and restart return observer attachment, incarnation, digest and bounded readiness-latency evidence. Full observations contain actual native report records bound to invocation, Bot and native finish source IDs. Readiness is distinct from completion. The reader performs no initialization or repair, and an interrupted invocation without a native terminal report cannot manufacture a successful receipt. See [the v6 comparison](native-comparison.md#prokbot-observed-native-maintenance-v6) for classification and normal CLI controls.
