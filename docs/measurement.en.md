# Native measurement

[#8 private pair and W4 operator guide](formal.en.md)

[中文](measurement.md) · [Repository README](../README.md) · [Plans and evidence](fix/README.md)

## Measurement v3

Use v3 to preflight finite-window and lifecycle observations on native Secretary, pi + pi-hermes-memory and ProkBot. The targets run in isolated domains with scripted responses. A successful arm demonstrates the selected adapter, wire observation and replay under the frozen settings. The formal scored private and LongMemEval batches belong to [benchmark #8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8).

See the [#125 original calibration](fix/evidence/issue125-calibration/verification.md) and [per-batch configs](fix/evidence/issue125-calibration/receipts.json). Extract one batch’s `config` privately. Only Secretary dev accepts `restartRead: true`. After the original question, maintenance and observation, it restarts in-domain and separately probes unscored Log search and a slice read with the first session identifier supplied. Preserve INTERRUPTED prefixes for reconciliation without automatic redispatch.

### Prepare the checkout

Use Node.js 22.19+, npm, Git, Python 3 and PostgreSQL 18 server tools on PATH. Use a clean non-deployment checkout, including both Secretary gitlinks and their recursive submodules. Keep inputs, run facilities and exports in owned `.local/benchmark/` directories and private files owner-only. The source fingerprint includes HEAD. Complete any resume with the exact preflight commit, matching runtime and original data domain.

```sh
git submodule update --init --recursive
npm ci
npm run check
```

Secretary starts its own isolated PG18 instance. For the other arms, preinstall the [pinned pi runtime](pi-runtime.md#prerequisites-installation-and-clean-verification) and the [licensed ProkBot runtime in a dedicated Lima guest](prokbot-runtime.md#configuration-checkout-independent-reuse-and-cli). Select the pinned local installations used by `measurement/v3/native/profile.ts`: the task-owned default layout under `~/.local/share/secretary-benchmark/issue122-native/` uses `pi/` for the runtime prefix and `prokbot/runtime.json` for the private guest descriptor. The descriptor selects Lima-only transport and contains the guest name, Lima home, binary path and optional cache path. Retain authorization and runtime inputs locally. Keep the [fixed private pack](fix/evidence/issue7-measurement/G.md) manifests and the [LongMemEval](fix/evidence/issue7-measurement/L.md) corpus and answers in the private directories referenced by the config.

### Secretary role budgets

Active measurement v3 requires `request-local-tokenizer-v3`. Set `generation.requestOutputTokens` and `generation.reasoning` (`low` or `off`) for each of the five roles. Only summary and alignment require and accept `generation.retryRequestOutputTokens`. Keep the role ceiling in `outputTokens`. Each tier must fit the role and model limits. Retry must be at least the initial request and fit half the window after safety. The worker checks 32 regular settings. The #8 pair locks 39 including the safety ratio, memory updates, alignment and World settings. Reasoning counts toward total generation. Unknown counts remain null.

For scripted preflight, `secretaryProfile(100000)` sets a 100000 input limit, 4096 tool reserve and 5000 safety. Main uses 8192, Task 4096, summary 8192 → 16384, extraction 4096 and alignment 4096 → 8192. Other windows on that entry point explicitly set 4096 for each ordinary role and 2048 → 4096 each for summary and alignment. Their input limit is the window minus 4096, with 512 tool reserve and 1024 safety. Each role's ceiling equals its largest tier. Alignment uses off, the other roles low. Freeze #8 separately.

**Measured revision.** Measurement v3 and its isolated worker [pin Core S for #8](fix/evidence/issue8-formal/P7-integration.md) at `6bdadd114f67d3af1aee37414e048da6bf2cb7a1`. Local recursive verification used local objects and canonical remotes. A fresh recursive checkout from the canonical remotes remains required before publishing the dependency. Replay historical [K2](fix/evidence/issue189-reader.md) and other bundles with their original commits, settings and domains.

### ProkBot defaults and lessons for new tests

Create a private configuration from the [new ProkBot template](../examples/measurement-v3/prokbot-default.json). Use `measure-v3 preflight`, `scenario=pair` and `issue8-private-window-v4`. The new template omits the ProkBot window. Parsing materializes stock at 128000 with summary threshold 87040 before freezing. For a paired rehearsal add Secretary at the same explicit window. Share the private seed, semantic time, deadline, 180 steps and 180000 ms. Check each Secretary role’s headroom after actual tool and output reserves, with `count_source` and `count_method` per request. No dev[0], LongMemEval or grading is needed. W1 through W3 remain read-only. Other scenarios, explicit configurations and prior freezes retain their settings.

Native approval selects from the global capabilities. Advertising only none omits approval fields and cannot establish disabled thinking. Per the [P4 observations](fix/evidence/issue8-formal/P4-ProkBot.md), work requests require both `reasoning_effort=none` and `thinking.type=disabled`. Only native approval tied to a classifier and proposal may use `low/enabled`. Report its count, usage and cap separately. Check license, pinned image and manifest, readback, restart and native requests on each build. Start on stock. A missing cap requires pre-dispatch refusal and sealing, then a separate freeze of `prokbotVariant=native-budget-v1` with the same seed and caps of 4096 for work and 16000 for approval. Do not mix builds, rewrite requests or redispatch automatically. Scripted evidence covers calibration only. Qualify any shared window using the [formal guide](formal.en.md).

This example runs a controlled local rehearsal during an exclusive Lima slot. The private seed stays in an owned file.

```sh
umask 077
mkdir -p .local/benchmark
P_CONFIG="$(mktemp .local/benchmark/prokbot-p4.XXXXXXXX)"
node --input-type=module - "$P_CONFIG" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
const config = JSON.parse(readFileSync('examples/measurement-v3/prokbot-default.json', 'utf8'))
config.pairSeed = randomBytes(32).toString('hex')
writeFileSync(process.argv[2], JSON.stringify(config))
JS
npm run benchmark -- measure-v3 preflight --config "$P_CONFIG"
```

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

Three-arm configuration, readback, ingestion and scoring preflight were delivered. The original three-arm execution remains INCOMPLETE with two capacity gaps. ProkBot exceeded 32,768 and its larger-window runs lacked output-cap observations for non-approval roles, leaving a shared feasible window unconfirmed. Secretary hit capacity at the 22nd import of the frozen dev history at 100,000. A separate native dev run delivered all 46 inputs. #125 baseline E rechecked the same ENVIRONMENT material, exit and post-restart slice read on S at 100,000. See below for separate original and revised results.

Scripted usage and control responses verify the measurement pipeline. The historical LongMemEval component reader has its own protocol. The v3 cleaned-S integration retains 6 dev and 50 smoke questions in the planned dataset, including blocked identities, and uses eligible dev input for preflight. See [dataset and scorer evidence](fix/evidence/issue7-measurement/L.md) and [integrated evidence](fix/evidence/issue7-measurement/integration.md) for the observed sample denominator and missing surfaces.

### #125 extension at 100k

[Plan](fix/fix_20261213_issue125_prokbot.en.md) · [Runs and initial failures](fix/evidence/issue125-calibration/X3.md) · [Extractable settings and sanitized receipts](fix/evidence/issue125-calibration/X3.json) · [H2 / K](fix/evidence/issue125-calibration/local-pr.md)

Historical H2 `af8a328` pinned Secretary S2 `a0c0bb3`. That calibration applies only to the original freeze. Freeze new runs separately on the current pin. Extract one run at a time from [K](fix/evidence/issue125-calibration/K.json) for recovery, dev, paired Secretary or modes. Use the original measured commit for archived replay. Only revised ProkBot qualified for the shared 100k scripted comparison. Keep stock, paired, ultra and continuous evidence separate.

Extract one batch's `config` at a time to a new private file in the checkout. Omit `prokbotVariant` for the original. Select `native-budget-v1` explicitly for the revision. Never mix builds in a batch. The revision requires its own `prokbot/native-budget-v1/runtime.json`, cache, image and manifest under the installation described above. Verify local permission and [X1 provenance](fix/evidence/issue125-calibration/X1.md). Stop on unavailability or drift. Never copy the stock descriptor or substitute a tag. Roll back with the stock manifest and matching checkout. Use each historical bundle's recorded commit for replay.

1. Start with the revised `short2` configuration. Only the `routes` sample uses the verified private pack for local tool sandbox checks. Keep external services and formal scoring disabled. Request `stop` while sample one is running. Check `STOPPED`, seal one and teardown, then `resume` in a new process. Short samples cannot qualify the window.
2. Run revised `synthesis-check-v1` in a fresh domain, with one natural wait and one in-domain restart. Require a nonempty commit retained on restart. Use `receipts[0].nextWaitSeconds` for `maxSteps` and multiply by 1,000 for `maxDurationMs` on both long ProkBot builds. Stop long ProkBot execution without that evidence.
3. `paired-v1` fixes 22 identical deliveries and two opportunities. Isolate all four runs and execute serially. Follow with `ultra-v1` in a fresh domain per build. Use a new UUID per run. Before answering, the script checks input plus 4,096 for ordinary calls or 16,000 for approval. Over 100,000 returns 422 and locks further replies. Missing caps remain unknown. Inspect `samples[].observation` in `report.json` for individual budgets, maintenance commits, durable compactions, adjacent request exits and restart. Keep generic pressure separate. Never pool original, revised or ultra results.
4. Run the independent continuous trial in new domains, revised first and then original. Extract the two configs in [V.json](fix/evidence/issue125-calibration/V.json). Use `continuous-v1` with 10 × 2,000 inventory rows. Keep the two fixed maintenance opportunities after batches 5 and 10. Inspect each archive, adoption and the following Main requests together with `budget.batches[].timing` in the native observation. See [V results](fix/evidence/issue125-calibration/V.md) for timing definitions and limits. Preserve earlier overflow evidence.

For an `INTERRUPTED` extended ProkBot run, verify shutdown and ownership, then preserve the entire original run and first failure. Disable both dispatches before inspection. Save the first `proof` independently in private storage. Verify again against that digest. Report only substantiated prefix results, uncertain items and the unsent suffix. Never resume, rerun a native failure or claim a normal seal.

```sh
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run --silent benchmark -- measure-v3 prefix --run "$RUN"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run --silent benchmark -- measure-v3 prefix --run "$RUN" --sha256 "$PROOF"
```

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
