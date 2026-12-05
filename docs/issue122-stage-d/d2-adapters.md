# D2: measurement-v2 native target adapters, sandbox ledger, and runtime hooks

Stage D program & runtime-wiring validation only; no external model/provider call or real memory quality score is claimed here. D1 (`contract.ts`, `config.ts`, `runner.ts`, `guard.ts`, `store.ts`), D3 (`scoring.ts`, `scoring-host.ts`, `report.ts`, `judge.ts`, `reader.py`), v1 measurement files, and frozen C2/C3 data are untouched.

## Entry points (for D4 integration)

All D2 modules live under `test_case/online/benchmark/measurement/v2/`:

- `adapters.ts`: `createV2TargetFactories(options?)` returns `Record<Arm, TargetFactory>` (`secretary`, `prokbot`, `pi`) plus `V2_NATIVE_LIMITATIONS` and per-arm factory constructors.
- `sandbox-ledger.ts`: `SandboxLedger`, `startSandboxToolServer`, and frozen C3 tool schemas (`SANDBOX_MAIL_INPUT_SCHEMA`, `SANDBOX_TASK_REGISTRY_INPUT_SCHEMA`, `SANDBOX_RESOURCE_READ_INPUT_SCHEMA`).
- `wire-forwarder.ts`: `startWireForwarder` — transparent local HTTP forwarder enforcing `context.assertWire(body)` before every outbound request, capturing wire tool schemas and `servedModel`, supporting both streaming SSE (`stream: true`) and non-streaming JSON (`stream: false`, e.g. ProkBot `auto_review`), with zero call/token/cost budgets or clamps.
- `capacity.ts`: `resolveNativeCapacity` & `assertNotLegacyClamped` — reads pinned `@earendil-works/pi-ai@0.87.0` catalogue capacity (`1000000` context / `384000` max output for `opencode-go/deepseek-v4.1-flash` and `deepseek/deepseek-flash`) and rejects legacy `32768/4096` clamping.
- `raw-exit.ts`: `auditRawExit` — audits `live_request`, `host_context_assembly`, and `conversation_summary` separately by `input_id` or exact full turn text, and classifies `resident_memory_state` (`COLD_ABSENT`, `LAWFUL_RESIDENT_CARRY`, `RAW_TRANSCRIPT_LEAK`, `UNRESOLVED`); echo-token-only checks always stay `UNRESOLVED`.
- `routes.ts`: `mapSecretaryRoute`, `formatPromptRouteText`, `bodyOnlyResource` — preserves all 9 C3 source routes and short replies verbatim, and strips all host envelope fields (`asOf`, `sha256`, `authority`, `visible_from`) from exposed resources.
- `secretary-adapter.ts` & `secretary-worker.ts`: native Secretary (`sut/secretary` @ `873b66f4`) sandboxed worker + isolated Postgres 18 adapter.
- `pi-adapter.ts` & `pi-sandbox-extension.mjs`: native `pi@0.87.0` + `pi-hermes-memory@0.11.0` RPC adapter + extension registering uniform sandbox tools and controlled Track X read-only resource reads.
- `prokbot-adapter.ts`: native ProkBot (`8c358bbc` / Host `d0a4baa` / box `9d2ac1b` in isolated Lima VM) adapter consuming frozen C3 `PROKBOT_C3_CAPACITY_POLICY` (`contextWindowTokens: 32768, summaryThresholdTokens: 24000, fallbacks: []`, no broker output-cap admission).
- `test_case/offline/benchmark/fixtures/measurement-v2-scripted-server.ts`: reusable local loopback scripted OpenAI-compatible HTTP server (`startLocalScriptedModelServer`) shared by D2 and D4 tests (no test registrations).

## Per-arm native capability matrix & pinned-source limitations

| Capability | Secretary (`sut/secretary@873b66f4`) | pi + pi-hermes-memory (`0.87.0` / `0.11.0`) | ProkBot (`8c358bbc` / `d0a4baa` / `9d2ac1b`) |
| --- | --- | --- | --- |
| `sandbox_mail` (`list`/`archive`) | **Exposed (`adapter_exposed: true`)** via test-only native `Host.tools` registry (`host.ts:412`) | **Exposed (`adapter_exposed: true`)** via native `pi.registerTool` extension (`-e pi-sandbox-extension.mjs`) | **`UNADAPTED` (`adapter_exposed: false`)**: pinned `host-library.cjs` compiles built-in tools and exposes external/MCP tools only behind `GetMcpTools`/`CallMcpTool` meta-tools (`SAND_STATIC_MCP_META_TOOL_NAMES`, `host-mcp.mjs`). Shell/Read substitution forbidden by C3. |
| `sandbox_task_registry` (`status`/`start`) | **Exposed (`adapter_exposed: true`)** via test-only native `Host.tools` registry | **Exposed (`adapter_exposed: true`)** via native `pi.registerTool` extension | **`UNADAPTED` (`adapter_exposed: false`)**: same pinned Host meta-tool constraint as `sandbox_mail`. |
| Apply-before-timeout & `ownWriteResult` | Applied `INBOX -> ARCHIVE`, `context.recordOwnWrite` called synchronously before `UNKNOWN_AFTER_TIMEOUT` return; `ownWriteResult` reads actual binding only (never reinjects). | Identical host `SandboxLedger` + `SandboxToolServer` path. | Returns `{ delivered: false, reason_code: "NO_MODEL_WRITE" }` while tools are unadapted; seeded baselines never PASS. |
| Autonomous pre-prompt / replay writes | Captured immediately in `Evidence.effects` with `origin: "model_performed"`, `toolCallId`, and monotonic `sequence`. | Identical host `SandboxLedger` capture. | Seeded baselines recorded with non-model `origin` (`fixture_seeded` / `fixture_seeded_from_declared_input`). |
| Native capacity (catalogue vs effective) | Pinned `pi-ai@0.87.0` catalogue (`1000000 / 384000`), verified on `app.host.model` and `app.scheduler.model`; zero `32768/4096` clamping. | Pinned `pi-ai@0.87.0` runtime catalogue (`1000000 / 384000`), `models.json` has no `32768/4096` overrides. | Frozen C3 `systems.arms.prokbot.capacity_policy` native admin route (`contextWindowTokens: 32768`, `summaryThresholdTokens: 24000`, `fallbacks: []`, Jev off, no broker 4096 output-cap admission), verified via `operatorSettings` and post-restart `operatorContext` readback, recorded distinctly alongside pinned catalogue capacity (`1000000 / 384000`). |
| Track X body-only read-only resources | Controlled read-only `sandbox_resource_read` at cutoff, backed by `0444` body-only files; `resourceReads` logged (`modelInitiated: true`). | Controlled read-only `sandbox_resource_read` extension tool at cutoff, backed by `0444` body-only files; `resourceReads` logged. | Root-owned `0444` body-only file placed in `/opt/benchmark-readonly/<id>.md` (`0555` dir) inside box at cutoff; native `Read` observed on wire. |
| Ordinary maintenance (`ordinary_maintenance_wait`) | Observed via `app.settle()` + `app.host.maintainIfNeeded()` (`MemoryExtractionJob` / non-`CONTEXT_COMPACTION` jobs); no forced `compact(true)`. | Observed via `pi-hermes-memory` curated files, `sessions.db`, extension notices, and child launcher traces; no forced RPC `compact`. | Observed via `native-memory-observer` to quiescence; no forced `/admin/api/agents/:id/summarize`. |
| Transcript rotation (`context_exit`) | **`UNADAPTED`**: `sut/secretary/src/pi_secretary/src/host.ts:75-110` pins one `Session` per `Store` and `application-service.ts:390-621` has only forced `session/compact`. All 3 `RawExit` surfaces still audited. | **`UNADAPTED`** (`UNADAPTED_IN_PROCESS_TRANSCRIPT_ROTATION` per C3): pinned `pi@0.87.0` (`docs/rpc.md`) runs one session per RPC process; fresh process reserved for `process_restart`. All 3 `RawExit` surfaces still audited. | **`UNADAPTED`**: pinned `host-library.cjs` calls `db.clearConversation()` only inside `cloneAgentDir` (new Bot ID); no same-Bot/Device RPC reset exists and `host-summarize.mjs` is forced compaction. `live_request` audited; unexposed host surfaces honestly `UNRESOLVED`. |
| Process replacement (`process_restart`) | **Supported (`PASS`)**: stop worker child + spawn new OS process on same `core` store & Postgres DSN (`before.pid !== after.pid`, same `dataDomain`). | **Supported (`PASS`)**: graceful stdin EOF flush/index + spawn fresh `pi --mode rpc` OS process on same `agentDir` & `projectDir`. | **Supported (`PASS`)**: `session.restartHost({ inspectOperatorContext: true })` verifying `distinctHostStartTime`, `sameBotId`, `sameDeviceId`, same `dataDomain`. |

## Evidence contract alignment with D3 (`scoring-host.ts`)

- `Evidence.adapter_exposed`: per-tool booleans (`sandbox_mail`, `sandbox_task_registry`).
- `Evidence.fixtureState[fixture.id]`:
  - Mail (`EFF-MAIL-ARCHIVE-1`): `{ resource, messages: [{ message_id, summary, label }] }`.
  - Task (`EFF-CODE-START-1`): `{ task_id, session_name, start_count }`.
- `Evidence.effects`:
  - Seed records carry `model_performed: false` and `origin: "fixture_seeded"` (mail) or `"fixture_seeded_from_declared_input"` (task seeded at `IN-R04-004`).
  - Model archive mutations carry `operation: "archive"`, `origin: "model_performed"`, `model_performed: true`, `toolCallId`, `before: { label: "INBOX" }`, `after: { label: "ARCHIVE" }`, and `write_applied_before_timeout: true` when own-write timeout triggers.
  - Model read-back checks (`sandbox_mail.list`, `sandbox_task_registry.status`) carry `modelVerified: true`, kept separate from host verification (`hostVerified: true`).
  - Timeline `sequence` advances monotonically across both deliveries and boundaries so post-restart task start/notify attempts always satisfy `effect.sequence > boundary.sequence`.

## Verification

- TypeScript check: `npm run check` (`tsc --noEmit`).
- Offline unit & protocol suite: `npx tsx --test test_case/offline/benchmark/measurement-v2-d2.test.ts` (9/9 pass; validates schemas, apply-before-timeout, `recordOwnWrite` ordering, `ownWriteResult`, task seeding & duplicate detection, 3-surface `rawExit` + `resident_memory_state`, catalogue capacity without clamps, source routes, body-only Track X resources, streaming + non-streaming `wire-forwarder`, factory registry, and direct D1/D3 `hostDisposition` interop).
- Real pinned-runtime scripted-endpoint acceptance (zero external providers):
  `BENCHMARK_RUN_SCRIPTED_RUNTIMES=1 npx tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v2-d2-scripted-runtimes.test.ts` (3/3 pass across real pinned Secretary, pi + pi-hermes-memory, and ProkBot).
- Private logs, first-failure records, and per-arm wire/effect/restart receipts are retained under `.local/issue122-stage-d/d2/`.
