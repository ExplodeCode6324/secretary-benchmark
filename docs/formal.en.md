# #8 private pair operator guide

[中文](formal.md) · [P3 plan](fix/fix_20261214_issue8_formal.en.md) · [H6 receipt](fix/evidence/issue8-formal/H6.md) · [W template](../examples/formal/window.json)

## W3 window qualification

An authorized operator runs the clean non-deployment candidate. Schedule exclusive access to PG18, the dedicated mount-free Lima guest and provider across checkouts. Preserve canonical origins and recursive Pi checkouts for both SUTs. Verify S and all three [R-B cold receipts](fix/evidence/issue8-formal/R-B.md). Use Node 22.19+, Python 3, Git and `npm ci --ignore-scripts`. Install licensed stock and revised [ProkBot](prokbot-runtime.md) locally. Never use deployment services, credentials or path aliases.

Copy the template into a fresh 0700 directory under this checkout’s `.local/benchmark/` as an owned 0600 regular file. Set a new 1–38 character lowercase alphanumeric `batch`, allowing hyphens after its first character. Set `coreRoot` to the canonical absolute path of the clean S checkout holding the cold receipts. Preserve semantic time and deadline. Each maintenance opportunity permits 180 steps and 180 seconds. Outbound inactivity stops after 120 seconds, with one-second backoff only for proven pre-connect failures. The controller freezes configurations, inputs and opportunities for both arms. Keep code, installation, private inputs and billing records unchanged.

The live `go` route takes two filenames under the checkout’s ignored 0700 `.local/test-credentials/`. Only the host reads these owned 0600 files, verifying a work key and [matching Hermes Go billing confirmation](fix/evidence/issue8-formal/H2.md). Never read private Hermes configuration. Use a clean environment without key, PG, Secretary or Git overrides. For rehearsals remove `credential` and supply a route object with `kind=fixture` and a dedicated `endpoint=http://127.0.0.1:PORT/v1/chat/completions`. Control the responder locally. Fixtures cannot issue a window selection.

```sh
umask 077
export BENCHMARK_DISABLE_JUDGE=1
npm run benchmark -- formal window --config "$W_CONFIG"
npm run benchmark -- formal status --run "$BATCH"
npm run benchmark -- formal stop --run "$BATCH"
npm run benchmark -- formal resume --run "$BATCH"
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal window-report --run "$BATCH" --sha256 "$DECISION"
```

- Choose `window` for the complete flow. To stop after stock inspection, start with `stock --config "$W_CONFIG"` instead and continue with `resume`. Test stock ProkBot first at 100000. A missing native cap must be proved by an actual pre-reservation rejection, original request bytes and a stopped seal. The two smaller settings require the verified capacity failures on S. Other failures stop progress. A successful stock check retains that build. In either case freeze a fresh pair with the same private seed and opportunities. Revised `native-budget-v1` fixes 100000, sets the work cap to 4096 and keeps approval at 16000. Never switch on scores.
- Run `status` in another terminal to inspect the cursor, original failure, owners, pending action, wire counts and hashes. Use `stop` on an active arm. Wait for an action boundary, verified shutdown and PAUSED before `resume`. Recheck the original state and effects. On power loss, uncertain reservation or unverified shutdown preserve all directories. Inspect H2 `formalPrefix` under both disable flags and never replay pending actions. Completed and failed domains cannot reopen.
- The private seed, commitments, exclusions and per-arm seal pins live in `.local/benchmark/formal-host-v1/<batch>/`. H2 preserves originals in the sibling `formal-v1/`. Keep the returned `decision` independently for double-disabled `window-report`. Both arms require 34 actions, 29 inputs, two source boundaries, tool use, role budgets, restart and subsequent turns. See gaps in `decision.json`. A missing returned version is UNKNOWN. Only live SELECTED may pass the private 0600 `selection.json` and separate `selectionHash` to Core. The hash covers parsed JSON serialized in original key order. Scheduler acceptance precedes R-Core. Retain first errors, prefixes and stopped volumes. Never commit raw or licensed materials.

## Handoff from W to R-Core and F

After W finishes and double-disabled replay returns SELECTED, the scheduler verifies the original S and benchmark commits, the two arm receipts and R-B. Send the original selection and digest to R-Core. R-Core tests the same S, delivers nine private proofs and fills in the [matrix](../examples/formal/core-matrix.json) and [proof](../examples/formal/item-1.json) templates. Both templates start unapproved with missing evidence. Use lowercase hexadecimal. Raw file SHA-256 covers every byte, including any final newline.

| JSON object | Required fields and validation |
| --- | --- |
| Common identity | The matrix and all nine proofs carry `version` set to `issue8-private-pair-v1`, `core` set to the full S commit, `benchmark` set to the original 40-character live W commit and `selectionHash` set to the 64-character W receipt digest. |
| Matrix file | Add only `accepted`, `cold` and `matrix`. Only the scheduler sets `accepted=true` after checking every necessary path, proof and first failure. The cold object contains only the real cold run’s `label` and the independently retained `closed` digest. The host replays this receipt against W, the 100000 window, configuration, restart and observed boundaries. |
| matrix array | Nine rows with integer `item` in order from 1 to 9. Each row also contains `status`, `file` and `proof`. Each file is a distinct 0600 JSON basename in the same private 0700 directory. Each proof is the raw file SHA-256. No links. |
| Item proof | Common identity, matching `item` and `status`, a nonblank `coverage` string and string arrays `notTested` and `blocking`. Include actual scope and verifiable evidence locations in coverage. Additional seals, first failures and capability results are allowed. |
| Status | PASS requires both arrays empty. PASS_WITH_GAPS requires listed supplemental omissions in notTested and an empty blocking array. For untested mandatory coverage, blocked lifecycle or measurement, or insufficient evidence for attribution, use NOT_TESTED or BLOCKED, record the reason and retain accepted=false. Keep capability failures visible separately from facility and attribution readiness. |

Copy the reviewed files privately under this checkout’s `.local/benchmark/`. Put the canonical absolute matrix path and raw SHA-256 in `prior.rCore` in both configs. Set `prior.window` to W batch, decision and selectionHash. Preserve originals in the W checkout. Later commits check W's original source, ancestry, dependencies, execution-file differences and seals. Retain both commits and the differences. Changes to tested paths require a new freeze and relevant retests. Only replay historical runs with both lanes disabled. Never resume through an old cursor.

## F preflight and E work

Use the [preflight](../examples/formal/preflight.json) and [formal](../examples/formal/formal.json) templates. Keep configs, materials, confirmations and exports private. Independently copy all 74 G files to `.local/benchmark/issue8-materials/G` and check [H1](fix/evidence/issue8-formal/H1.md). Verify the existing H2 references. Use different test keys for work and judge on the same account. On an actual service refusal preserve evidence and inform the scheduler. The host does not query balances.

- Choose a clean Hermes checkout at `97a9ae8ee55d31bebce49f1fb6b5ef775323976a` and an absolute Python executable path. With both lanes disabled, reader-check observes the request in an empty HOME using a built-in response and returns READER_ONLY. On macOS the reader subprocess also has networking disabled. Copy the entire measured defaults object to both configs. The examples use this offline reader’s ultra → max mapping. H5 independently checks the actual calls. Keep each frozen config immutable.
- Use separate new labels with identical timing, credential references, reader and W/R-Core handoffs. Launch and resume recheck conditions. Every send regenerates current inputs. PG18 and both licensed runtimes must be verifiable. Separately review the same candidate’s controlled long chain, pressure, tools, roles and recovery. Start only after scheduler acceptance of W, R-Core and R-B and exclusive allocation.
- Preflight covers 12 fresh domains and 56 observations. After the first work arm completes one action and still has actions remaining, request stop in another terminal. Wait for PAUSED and resume the same batch. Use status to check progress. Start controls after all work seals. H5 runs 36 independent controls. The ready digest requires all 42 items, routing, budgets, processing opportunities and a clean pause/resume. For control format failures only, one explicit control-review is possible. Preserve and investigate other failures.
- Copy the preflight label and ready into preflight.batch and preflight.digest of the formal config. Prepare replays the controls and prerequisites before freezing the new manifest. Run executes 216 fresh domains serially in SP, PS, SP order. All 798 within-branch keys require sealed terminal states before H5 adds 12 cross checks. Preflight and formal use separate controls and outcomes. windowTimes lists measured W stock and paired durations. Timing projections use observed 50th and 90th percentiles from H2 startup to shutdown, including observed pauses, and extrapolate to 108 domains per arm. Missing timings are null. Use them to revise scheduling only.

```sh
umask 077
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal reader-check --config "$CHECK"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal preflight --config "$CHECK"
npm run benchmark -- formal status --run "$CHECK_BATCH"
npm run benchmark -- formal stop --run "$CHECK_BATCH"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal resume --run "$CHECK_BATCH"
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal grade --run "$CHECK_BATCH" --phase controls
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal prepare --config "$FORMAL"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal run --run "$RUN"
```

## Independent G scoring and D stage replay

Start these examples and the preceding preflight commands with both switches unset. Enable the indicated lane per line. Confirm work sealing and target shutdown before qualifying the judge. Run controls first. Only H5-verifiable control format errors allow an additional `--phase control-review` on preflight or formal. After qualification run grade. To continue a pause, keep the phase or regrades argument and append `--resume-grade "$JUDGE_ID"`. Status shows judge IDs. Stop takes effect at an action boundary. After original grading, an explicit `--regrades eligible` permits one additional review for a format error, proven pre-connect failure or recorded 429 rejection. Retain the original. Never retry uncertain requests, resample semantic outcomes or splice batches. See [H5](fix/evidence/issue8-formal/H5.md) for scoring and bias.

```sh
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal grade --run "$RUN" --phase controls
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal grade --run "$RUN"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal export --run "$RUN" --grade "$GRADE" --out "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal report --bundle "$BUNDLE" --sha256 "$SHA"
```

- Use a new BUNDLE name directly under `.local/benchmark/exports/`. Optional GRADE selects the last actual grade or review. Omit it for partial exports. Keep the returned raw bundle.json digest separately. The package contains private G, conditions, plan, continuous sealed work prefix, judge seals and original or reviewed tables. Double-disabled replay needs no credentials, running products or services. It recompiles the schedule, validates raw bytes and H2 seals and rebuilds each report. Separately retain all unsealed original files, first failures and reconciliation records.
- INCOMPLETE retains observed denominators and first failures. REBUILT describes successful reconstruction. Distinguish missing execution, missing grading and actual capability failures per row. Show planned, executed, adjudicable and passed counts by arm, with separate same-batch and version-confirmed intersections. Avoid ranking an empty intersection. Missing version is UNKNOWN. SP leads 72 times, PS 36 times. Order correlates with repeat. Disclose same-model, visible-development-control and subject-name limitations. Pi-hermes and LongMemEval remain DEFERRED. Publish only sanitized stage findings.

## Diagnostics after W01

- After a checkout upgrade, double-disabled `window-report --run "$BATCH" --sha256 "$FAILED_SEAL"` replays a failed work arm using its reconciled H2 seal. Expect the original commit, INCOMPLETE, disabled resume and exit 1. Inspect unsealed prefixes with the read-only H2 API.
- The host tracks real requests, reservations, response progress and verified native activity to refresh idle clocks. Maintenance opportunities, startup and shutdown have separate checks. S retains its native 120-second timeout per model call, so a slow provider may stop before host inactivity. Keep uncertain reservations and never resend them.
