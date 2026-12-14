# Native measurement

[中文](measurement.md) · [Repository README](../README.md) · [Plans and evidence](fix/README.md)

## Measurement v3

Use v3 to preflight finite-window and lifecycle observations on native Secretary, pi + pi-hermes-memory and ProkBot. The targets run in isolated domains with scripted responses. A successful arm demonstrates the selected adapter, wire observation and replay under the frozen settings. The formal scored private and LongMemEval batches belong to [benchmark #8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8).

### Prepare the checkout

Use Node.js 22.19+, npm, Git, Python 3 and PostgreSQL 18 server tools on PATH. Use a clean non-deployment checkout, including both Secretary gitlinks and their recursive submodules. Keep inputs, run facilities and exports in owned `.local/benchmark/` directories and private files owner-only. The source fingerprint includes HEAD. Complete any resume with the exact preflight commit, matching runtime and original data domain.

```sh
git submodule update --init --recursive
npm ci
npm run check
```

Secretary starts its own isolated PG18 instance. For the other arms, preinstall the [pinned pi runtime](pi-runtime.md#prerequisites-installation-and-clean-verification) and the [licensed ProkBot runtime in a dedicated Lima guest](prokbot-runtime.md#configuration-checkout-independent-reuse-and-cli). Select the pinned local installations used by `measurement/v3/native/profile.ts`: the task-owned default layout under `~/.local/share/secretary-benchmark/issue122-native/` uses `pi/` for the runtime prefix and `prokbot/runtime.json` for the private guest descriptor. The descriptor selects Lima-only transport and contains the guest name, Lima home, binary path and optional cache path. Retain authorization and runtime inputs locally. Keep the [fixed private pack](fix/evidence/issue7-measurement/G.md) manifests and the [LongMemEval](fix/evidence/issue7-measurement/L.md) corpus and answers in the private directories referenced by the config.

### Secretary role budgets

Active measurement v3 requires `request-local-tokenizer-v3`. Set `generation.requestOutputTokens` and `generation.reasoning` (`low` or `off`) for each of the five roles. Only summary and alignment require and accept `generation.retryRequestOutputTokens`. Keep the role ceiling in `outputTokens`. Each tier must fit the role and model limits. Retry must be at least the initial request and fit half the window after safety. The worker checks all 32 settings. Reasoning counts toward total generation. Unknown counts remain null.

For scripted preflight, `secretaryProfile(100000)` sets a 100000 input limit, 4096 tool reserve and 5000 safety. Main uses 8192, Task 4096, summary 8192 → 16384, extraction 4096 and alignment 4096 → 8192. Other scripted windows explicitly set 4096 for each ordinary role and 2048 → 4096 each for summary and alignment. Their input limit is the window minus 4096, with 512 tool reserve and 1024 safety. Each role's ceiling equals its largest tier. Alignment uses off, the other roles low. Freeze #8 separately.

**Local candidate.** Measurement v3 [pins Core K1](fix/evidence/issue189-reader.md) at `601838551a4d51150efca1970fb73515666bdbeb`. Default F and the isolated worker use that pin. The current checkout obtained the object from a verified local Core checkout. Before release verify a fresh recursive checkout from the approved remote, complete independent review and pass CI. Replay archived bundles with the original commits and settings.

The default Secretary script has no prompt cache and reports zero hits explicitly. Custom usage is preserved as supplied. Missing counters remain unknown.

### Run and replay

Start with the [three-arm preflight](../examples/measurement-v3/preflight.json). Its `privateRoot` and `longMemRoot` references must point to local verified packs and the fixed LongMemEval inputs. For [Secretary #125](https://github.com/ExplodeCode6324/Secretary/issues/125), use the [Secretary-only lifecycle calibration](../examples/measurement-v3/calibration.json). Copy any example you need to edit into the checkout’s ignored directory, then launch from a clean checkout to freeze the window, opportunities, runtime and trajectory. Report feasibility by arm and window and check separately whether the lifecycle reached the required pressure.

```sh
npm run benchmark -- measure-v3 preflight --config examples/measurement-v3/preflight.json
npm run benchmark -- measure-v3 preflight --config examples/measurement-v3/calibration.json

BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run benchmark -- measure-v3 history --config "$HISTORY"
```

Set `HISTORY` to the owner-only `history-v3` manifest in this checkout. It references the original verified E2 archive and manifest, the first/main/backfill roots and the D2 receipts. History reads the verified archive and never dispatches targets or judges. Keep its detailed output private. [Historical replay evidence](fix/evidence/issue7-measurement/H.md)

Use the run UUID printed at startup with `status` or to request a cooperative stop from a second shell. `STOPPED` confirms a sample boundary. Each sample has its own seal and dispatch record. Resume requires the original freeze and verifiably undispatched work. An uncertain turn stays unresolved. Check the controller and its owned processes and tool bridges have stopped before transferring an export.

```sh
npm run benchmark -- measure-v3 status --run "$RUN"
npm run benchmark -- measure-v3 stop --run "$RUN"
npm run benchmark -- measure-v3 resume --run "$RUN"
npm run benchmark -- measure-v3 export --run "$RUN" --out "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run benchmark -- measure-v3 report --bundle "$BUNDLE" --sha256 "$BUNDLE_SHA256"
```

Set `RUN` to the run UUID, `BUNDLE` to a new private destination under `.local/benchmark/` and `BUNDLE_SHA256` to the independently retained `sha256` value from preflight or export. The reporter verifies bundle members, the recomputed report bytes and, when supplied, the manifest digest. It runs with target and judge disabled even if native runtimes are unavailable.

`status --run` returning `COMPLETE` means execution ended and the run is sealed. Preflight, export and offline report still emit the structured receipt and digests when they return `INCOMPLETE` with exit code 1. Read `blockers` and `limitations`, then run export and report as separate commands. An `&&` chain would skip the next command after an incomplete result. Preserve sealed originals, first failures and grading receipts. Publish only sanitized counts, digests and repository-relative references.

### Interpret the report

Keep each arm's planned, executed, observed and adjudicable counts with its outcomes. A capacity rejection, missing runtime, missing observation, unmet natural-pressure predicate, grader-contract disagreement and provider failure each carry their own status. A capacity stop during dev ingestion marks the window REJECTED. Unverified input or a recovery block stops ingestion, retains the observed prefix and marks the window UNKNOWN. An observed pi maintenance success has no completion-rate denominator if starts are unavailable. An OPEN commitment can retain the answer after old raw text exits, and zero natural omissions make the repair rate inapplicable. Source-body exit, actual source access, whether access is required and correct use each need evidence.

Three-arm configuration, readback, ingestion and scoring preflight were delivered. The original three-arm execution remains INCOMPLETE with two capacity gaps. ProkBot exceeded 32,768 and its larger-window runs lacked output-cap observations for non-approval roles, leaving a shared feasible window unconfirmed. Secretary hit capacity at the 22nd import of the frozen dev history at 100,000. A separate native dev run delivered all 46 inputs. For #125, recheck projection, natural exit and the later request for the same ENVIRONMENT materials in an experimental window.

Scripted usage and control responses verify the measurement pipeline. The historical LongMemEval component reader has its own protocol. The v3 cleaned-S integration retains 6 dev and 50 smoke questions in the planned dataset, including blocked identities, and uses eligible dev input for preflight. See [dataset and scorer evidence](fix/evidence/issue7-measurement/L.md) and [integrated evidence](fix/evidence/issue7-measurement/integration.md) for the observed sample denominator and missing surfaces.

## Measurement v2

For the historical data-driven three-target workflow, see the [measurement v2 operator entry](issue122-stage-d/operator.md).

## Measurement v1

The following instructions describe the six-event v1 regression contract.

`measurement-v1` separates native target execution from independent grading. It has no call-count, aggregate-token, financial or total elapsed-time budget. Costs are optional rough arithmetic over already captured usage; missing cost data never blocks execution. Native model capacities remain native settings. Transport inactivity and native-progress stall detection handle faults.

Run from a non-deployment checkout using Node 22 and PostgreSQL 18. The Prok target uses an explicitly configured dedicated, mount-free Lima VM with pinned native Host/executor images. Configure existing private credential file references and `BENCHMARK_HERMES_ROOT`/`BENCHMARK_HERMES_PYTHON`; never put credentials in the configuration. `BENCHMARK_PROKBOT_CONFIG` selects the existing private VM configuration. Secretary uses an independent sandbox and database.

Create a JSON configuration with `schema: "measurement-v1"`, `model: "deepseek-v4.1-flash"`, `endpoint: "https://opencode.ai/inference/go/openai/v1/chat/completions"`, and the six-event `timeline` from `examples/secretary-questions-v2-live.json`. Do not copy that example's legacy quota fields. Freeze a clean checkout first:

```sh
npm run benchmark -- measure prepare --config /absolute/private/config.json
npm run benchmark -- measure run --run RUN_UUID
npm run benchmark -- measure grade --run RUN_UUID --controls /absolute/private/withheld-controls.json
npm run benchmark -- measure report --run RUN_UUID
npm run benchmark -- measure export --run RUN_UUID --out /absolute/private/export
```

The runner seals Prok before starting Secretary and does not print answers while the pair runs. Each arm uses its own fresh native data. After event four, it waits for native quiescence, performs the declared boundary and records its identity. Maintenance success is not a prerequisite for grading captured answers. Both arms remain in the denominator even if one fails.

`run` is single-use: a started run cannot replay an uncertain target delivery. A failed run retains its prefix and original error. `measure stop --run RUN_UUID` requests owned shutdown. An exported bundle can be reported or regraded with `--bundle PATH`, but cannot run or stop targets. Grading has a separate immutable grade ID; the first grade stays the default and explicit `--grade ID` selects a diagnostic round. Failed packet transport/structure has at most three attempts; valid low scores and wrong qualification labels are not retried for a better result. Qualification can be reused within the same paired batch on the same day and unchanged reader/model/prompt/rules/controls; returned identity drift invalidates the batch.

For regrading set `BENCHMARK_DISABLE_TARGET=1`. For offline reporting additionally set `BENCHMARK_DISABLE_JUDGE=1`. Report execution and grading coverage alongside atomic fact metrics. Incomplete coverage is not a complete accuracy score. Old operator runs retain their old contracts and must not be pooled with this native-default condition. C16 and architecture ranking remain separate.
