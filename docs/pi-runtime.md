# Pinned stock pi + pi-hermes-memory runtime (Package A)

This document explains how to prepare, verify, relocate, and test the pinned native `pi` + `pi-hermes-memory` runtime used by Secretary Benchmark Issue #122.

## Pinned components

| Component | Origin | Pin | Version | Integrity / Digest |
| --- | --- | --- | --- | --- |
| Stock pi CLI (`@earendil-works/pi-coding-agent`) | `https://github.com/earendil-works/pi` | `16787ad5b2dc748047f314ca1bfe7708f30f54f3` | `0.87.0` | `sha512-S9JJVGHya/h0e0M+zwPTB6RkPe7PmLLqfBUTssFYW5mxAti6oZEILn4jvaUImENRC3U9RwXAB6H4gw8xj2J0GQ==` |
| `@earendil-works/pi-ai` (and peer `@earendil-works/*` packages) | `https://github.com/earendil-works/pi` | `16787ad5b2dc748047f314ca1bfe7708f30f54f3` | `0.87.0` | `deepseek.json` SHA-256 `549a7ddbdcfd4c59272f1ea9c7d6d9a70bbbfccad3df3a75fb16d6918ac54d0d` |
| `pi-hermes-memory` extension (unmodified) | `https://github.com/chandra447/pi-hermes-memory` | `ccdae89064e52a72a1cf55043e7a21964108fa31` | `0.11.0` | `sha512-pIcq59OHDCOuwBIsEz+dkFE9hbpso0xOsZjk4smkSmGVYJrR1xqdzPg8h2XHZjb+KfCwlvvuabowefQY+hMnHw==` (57-file `src/` tree SHA-256 `c6af56cec2918a7e75195558300f4621f1c0177045a91cd4d25882afd0ed81c3`) |
| Native SQLite (`better-sqlite3`) | npm transitive dependency of `pi-hermes-memory` | prebuilt `.node` binaries per Node `process.versions.modules` (all platforms bundled) | `13.2.0` | Verified directly with empty `PATH` (no runtime rebuild) + SQLite FTS5 `trigram` probe |
| Transitive install graph | Checked-in `runtime-package.json` + `runtime-lock.json` | exact `npm ci` lockfile SHA-256 | `lockfileVersion: 3` | `runtime-lock.json` SHA-256 `f8862c87b7c7e98ab3aece6fe2325886752dfe8a43ac237ac2ccf25b012c3bd3` |

All `@earendil-works/*` peer dependencies are explicitly locked to `0.87.0` (preventing `pi-hermes-memory`'s `>=0.80.6` peer range from drifting to `1.x`).

## Prerequisites, installation, and clean verification

Requirements: Node.js `>=22.19.0`, `npm`, `python3`, and on macOS `/usr/bin/sandbox-exec` (or Linux x86-64/arm64 with Landlock ABI 4+).

Native SQLite note: `better-sqlite3@13.2.0` bundles prebuilt `.node` binaries for standard Node 22 ABI 127 platforms; however, if installing on a host or Node ABI that requires compiling `better-sqlite3` from source during `prepare`, a C/C++ build toolchain (`make` and `g++`, e.g. `build-essential` on Debian/Ubuntu or Xcode Command Line Tools on macOS) is required at prepare time. Runtime rebuilds are never performed when launching runs.

### Normal verification (clean checkout)

In a pristine checkout without any pre-populated `.local/` directory or operator setup, ordinary verification prepares the pinned runtime once (lock-protected under `pi-install.lock`) and executes all offline native regressions with zero skips:

```sh
npm ci --ignore-scripts
npm run verify
```

By default, `ensurePiRuntime()` uses `BENCHMARK_PI_RUNTIME_ROOT` when set, and otherwise falls back to `<repo>/.local/pi-runtime-reusable`. When the versioned runtime directory already exists and passes full verification, subsequent runs reuse it completely offline without invoking `npm` or contacting any registry.

### Reusable external prefix (recommended across checkouts / offline execution)

Never install into `~/.pi`. Point `BENCHMARK_PI_RUNTIME_ROOT` (or `--prefix`) to a task-owned reusable directory outside ephemeral git checkouts:

```sh
export BENCHMARK_PI_RUNTIME_ROOT="/path/to/reusable-pi-runtime-root"
npx tsx test_case/online/benchmark/pi/cli.ts prepare --prefix "$BENCHMARK_PI_RUNTIME_ROOT"
npx tsx test_case/online/benchmark/pi/cli.ts verify --prefix "$BENCHMARK_PI_RUNTIME_ROOT"
npx tsx test_case/online/benchmark/pi/cli.ts status --prefix "$BENCHMARK_PI_RUNTIME_ROOT"
```

### Relocatable reuse and safety checks

- `prepare` acquires an OS `flock` lease (`pi-install.lock`) on the install prefix (safely waiting and reusing when concurrent callers invoke `prepare` on the same prefix), stages the checked-in `runtime-package.json` and `runtime-lock.json` into a temporary `.staging-*` directory, runs `npm ci --no-audit --no-fund` with isolated `HOME`, `TMPDIR`, and npm cache, verifies every pinned lockfile digest/integrity, file SHA-256, unmodified extension source tree, Node ABI, direct `better-sqlite3` FTS5 trigram load, and `pi --version`, writes a relative-path `runtime-manifest.json`, and atomically renames into `pi-0.87.0-hermes-0.11.0-node<ABI>-<platform>-<arch>`.
- `verify` never trusts a cached ready marker alone. It re-verifies `package.json`, `package-lock.json`, pinned file hashes, unmodified 57-file `pi-hermes-memory/src` tree, Node ABI match, direct `better-sqlite3` load with empty `PATH` (failing preparation if a runtime rebuild would be needed), and `pi --version`.
- Because `runtime-manifest.json` stores relative paths only, copying or moving the versioned directory to a new prefix outside a recreated checkout passes `verify` and runs cleanly completely offline.

## Isolation, platform support, and accurate limits

Each run receives a fresh disposable `runHome` and a `projectDir` verified to lie outside all Git trees:

- **Main process**: stock `pi --mode rpc --offline --no-context-files --no-skills --no-prompt-templates --no-themes --no-builtin-tools --no-extensions -e <pinned-extension> --provider deepseek --model deepseek/deepseek-flash --thinking low`.
- **Environment**: narrow clean env (`HOME`, `TMPDIR`, `PATH=<runHome>/bin`, `PI_CODING_AGENT_DIR`, `PI_OFFLINE=1`, `PI_SKIP_VERSION_CHECK=1`, `PI_TELEMETRY=0`, `DEEPSEEK_API_KEY=<opaque per-run capability>`). No inherited host env or operator configs.
- **OS sandbox**:
  - **macOS (`darwin`)**: `/usr/bin/sandbox-exec` (Seatbelt) denying all host files outside the pinned runtime, `runHome`, and `projectDir`, and allowing outbound TCP only to `localhost:<brokerPort>`. Exercised end-to-end on macOS hosts.
  - **Linux (`linux`, x86-64/arm64, Landlock ABI 4+)**: `test_case/online/benchmark/operator/landlock.py` launched via `resolveApprovedPython()` (an absolute host `python3` executable path so launch succeeds even though the confined child `PATH` contains only `<runHome>/bin`). Because `landlock.py` grants read-write access strictly to a single root (`sys.argv[2]`), Linux runs require `projectDir` to reside inside `runHome` (`PI_LINUX_PROJECT_DIR_OUTSIDE_RUN_HOME`) rather than widening write access to a parent directory; outbound TCP is restricted strictly to `[brokerPort]`.
  - **Platform verification scope**: Both macOS Seatbelt (`/usr/bin/sandbox-exec`) and Linux Landlock ABI 4 (`landlock.py`) are exercised end-to-end across all Package A offline native regressions (including Target Protocol v1 worker startup, preflight checks with run-owned `HOME`/`TMPDIR`, and canary isolation). When running tests on a Darwin host without a Linux kernel, the Linux Landlock launch contract test still validates absolute Python resolution, private pi-only `PATH`, narrow `runHome` RW containment, and single-port TCP rules.
- **Settings**: `retry.enabled = false`, `retry.maxRetries = 0`, `retry.provider.maxRetries = 0`, `defaultThinkingLevel = "off"` (so omitting `--thinking low` downgrades the wire and is refused by the broker).
- **Models**: `models.json` overrides `deepseek` `baseUrl` to the run-scoped local broker and sets `deepseek-flash` to `contextWindow: 32768`, `maxTokens: 4096` so `pi-ai` selects its native DeepSeek wire format (`thinking: { type: "enabled" }`, `reasoning_effort: "low"`, `requiresReasoningContentOnAssistantMessages: true`).
- **Extension config**: `hermes-memory-config.json` sets `skillsEnabled: false`, `llmModelOverride: "deepseek/deepseek-flash"`, `llmThinkingOverride: "low"`, `reviewTransport: "direct"`.
- **Registered tools**: only `memory_add`, `memory_replace`, `memory_remove`, `memory_search`, `session_search` (no built-in file/shell tools, no `skill_manage`, no `mcp__*`).

## Child launcher allow-list and upstream retry shapes

The private `PATH` exposes only `<runHome>/bin/pi`, which executes `test_case/online/benchmark/pi/launcher.mjs`. It adds zero flags to child `argv` and allow-lists only the exact native `pi-hermes-memory@0.11.0` (`ccdae890`) child shapes:

1. **Primary** (`buildChildPiPromptArgs` in `pi-child-process.ts:301-318`):
   `-p --no-session --model deepseek/<id> --thinking low --no-extensions -e <ext> --tools memory_add,memory_replace,memory_remove --exclude-tools mcp__* <prompt>`
2. **Retry without overrides** (`basePromptArgs` in `pi-child-process.ts:320-330`, drops `--thinking low`):
   - With active model passed by caller:
     `-p --no-session --model deepseek/<id> --no-extensions -e <ext> --tools memory_add,memory_replace,memory_remove --exclude-tools mcp__* <prompt>`
   - Without `options.model` (the actual shape emitted natively by unmodified `auto-consolidate.ts:438-442` and `504-508`, which are the only call sites in `pi-hermes-memory@0.11.0` passing `retryWithoutOverrides: true`; `background-review.ts:148-155`, `session-flush.ts:245`, and `correction-detector.ts:234` do not set `retryWithoutOverrides`):
     `-p --no-session --no-extensions -e <ext> --tools memory_add,memory_replace,memory_remove --exclude-tools mcp__* <prompt>`

Any other child flag (including `--no-context-files`), model, thinking level, extension, tool list, or out-of-policy working directory is rejected with exit code `64` and recorded in `launcher-trace.jsonl`. Context files visible in the isolated directory are recorded without injecting `--no-context-files`. When the native retry child runs, stock `pi` reads `defaultThinkingLevel: "off"` from `settings.json`, producing a downgraded wire (`thinking: { type: "disabled" }`) that the broker refuses (`DOWNGRADED_THINKING_WIRE`) and seals with zero upstream dispatches.

## Drain witness contract and reopen gating

Both `adapter.ts` and the isolated `target.ts` worker share the pure drain classifier in `test_case/online/benchmark/pi/drain.ts` (zero controller/oracle/fixture imports):

- **Start**: a helper broker dispatch (`direct_helper` or `child_helper`) or a `child_start` record from the PATH launcher. If a background review threshold crossed and neither appears, admission fails closed (`failed_unobservable_start` / `DRAIN_UNOBSERVABLE_HELPER_START`).
- **Finish & strict signal separation**:
  - **Save notice (`isSaveNotice`)**: only native save notices (`💾` or `🔧`).
  - **Failure warning (`isFailureWarningNotice`)**: e.g. `"Memory auto-review failed in both transports"` — **never** classified as a write witness.
  - **Store change**: curated digest compared against the post-main-tool baseline (so a synchronous main-turn `memory_add` cannot falsely certify a background review write).
  - **Child lifecycle**: every launched child (`child_start`) must have a matching `child_exit`; rejected or non-zero-exit children without clean write completion fail closed (`failed_child_incomplete`).
  - **Outcomes**:
    - `settled_write_observed` (`admissionOk: true`): proposed writes witnessed by a real save notice (`💾`/`🔧`) or real store change, with clean broker & child completion.
    - `settled_no_writes` (`admissionOk: true`): terminal silent no-write (`proposedWrites === false`, zero failures/warnings, all children exited cleanly).
    - `failed_warning_no_write` (`admissionOk: false`): warning notice or helper failure/refusal with unchanged store — never certifies a write or clean boundary.
    - `failed_unobservable_start` / `failed_child_incomplete` / `interrupted_deadline` (`admissionOk: false`): incomplete, pending, or timed-out native work.
- **Fail-closed latching & reopen gating**:
  - Once a run encounters a failed/interrupted drain, warning with unchanged store, delivery error, or unclean shutdown (`EMERGENCY_SUPERVISOR_KILL` / `EMERGENCY_KILL`), both `PiRuntimeAdapter` (`adapter.ts`) and Target Protocol v1 (`target.ts`) permanently latch `terminalFailure` on that run.
  - Subsequent `deliver`, `reopen` / `reopenFreshSession`, or `start` attempts on the same failed run fail closed with zero additional upstream dispatches; repeated `wait_drain` with different inputs cannot clear the failure, and repeated `stop` preserves the truthful unclean shutdown receipt rather than fabricating `clean: true`. Read-only `observe` / `export` and safe `stop` remain permitted; recovery requires starting a fresh isolated run.
  - `reopenFreshSession()` / `reopen` verify `shutdown.clean === true` BEFORE launching any replacement session process.
- **Broker ledger durability & exclusivity**:
  - `startPiBroker` holds an exclusive OS `flock` (`broker.lock`) on `brokerDir` for its lifetime (refusing concurrent opens with `PI_BROKER_LEDGER_LOCKED`).
  - Before accepting requests on restart against an existing `brokerDir`, the broker restores all persisted `epoch-*.sealed.json` seals, request ledgers, sequence numbers, and per-epoch/total dispatch counts; any leftover `in_flight` request record is treated conservatively as an ambiguous dispatch and durably sealed (`RECOVERED_AMBIGUOUS_IN_FLIGHT_DISPATCH`).

After clean draining, graceful shutdown closes `pi --mode rpc` stdin (EOF), awaits clean exit (`code === 0`), and verifies `session_shutdown` indexed the session in `sessions.db`.

## Offline native regressions

Run the Package A offline native regression suite (uses a scripted DeepSeek-protocol mock model; zero live inference or credentials):

```sh
npx tsx --test test_case/offline/benchmark/pi-runtime.test.ts
```

Or against an explicit reusable runtime prefix outside the checkout:

```sh
BENCHMARK_PI_RUNTIME_ROOT="/path/to/reusable-pi-runtime-root" npx tsx --test test_case/offline/benchmark/pi-runtime.test.ts
```

Run the full repository verification:

```sh
npm run verify
```
