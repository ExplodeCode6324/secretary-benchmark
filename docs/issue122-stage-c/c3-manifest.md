# Issue #122 Stage C — C3 fixed experiment manifest (schema and usage)

This document describes the neutral, publishable structure of the C3 fixed experimental manifest. The manifest itself, the per-branch run plan, the schedule and all private questions, references, controls, fixtures and execution logs stay in the git-ignored private package (`<benchmark-checkout>/.local/issue122-stage-c/c3/`). Nothing here selects, weakens or reorders the operative C2 package (`v2-c2-r1`).

C3 is a preparation package. It fixes what would be measured and with which versions. It is **not** a runnable candidate: the current `measurement-v1` runner hardcodes six events, three questions, two arms and a single event-four boundary, and has no resource-envelope, effect-ledger or lifecycle-event model. D1–D4 must implement the contract; D4 then freezes the runnable candidate. No target or judge model has been run for C3.

## 1. Private package layout

| File | Role | Consumed by |
| --- | --- | --- |
| `manifest.json` | Fixed experiment contract: pins, input hashes, counts, systems, tracks, lifecycle, effects, resource visibility, identity rules, expected artifacts, D interfaces, prohibitions | D1–D4, reviewer |
| `run-plan.json` | One entry per branch: episode/track/load, checkpoints, probe times, delivered input counts, boundaries, visible resources, item bindings | D1, D2 |
| `denominators.json` | Per-arm-repeat counts, ×9 totals, per-episode/per-track/per-load partitions, capability entry counts, E1 and E2 denominators | D3, D4, F1 |
| `e1-plan.json` | Fixed representative E1 subset and its 15 arm-runs | D4, E1 operator |
| `block-schedule.json` | 12 comparison blocks, per-block runs, rotated arm order, E1 runs | D4, E1/E2 operator |
| `input-hashes.json` | SHA-256 of every immutable input used for the contract | reviewer, E2 |
| `output-hashes.json` | SHA-256 of the C3 artifacts and builder scripts | reviewer |
| `validation/` | Independent validator, validation result, preserved first failure | reviewer |

The private questions, references and prompts are **not** in the C3 package. C2 remains the operative question/reference/control package; C3 refers to item ids and hashes only. This keeps one authoritative question source and prevents a second, drifting copy.

## 2. Frozen scale

- 135 observations per arm-repeat: 127 questions, 1 action, 2 pure effects, 5 pure mechanisms. 133 are branch-bound; 2 are cross-episode observations computed once per arm-repeat.
- 35 fresh-state branches; no branch is merged or dropped.
- 3 native arms (Secretary, ProkBot, pi + pi-hermes-memory) sharing one work-model group; no fourth model-only arm.
- 3 fresh-state repeats per branch/condition; arm order rotated per repeat.
- 12 episode comparison blocks; a block is complete and sealed before it is graded or reported.
- E2: 315 branch-runs, 1215 planned observations (1143 questions, 9 actions, 18 pure effects, 45 mechanisms).
- E1: 5 fixed representative branches x 3 arms x 1 pass = 15 arm-runs, 84 observations. E1 samples never enter E2 denominators.
- 30 grading controls (F1–F10) are isolated from target input and count zero in target denominators.

B2 slot accounting: 135 per-episode slot positions over 109 unique slot ids. The three load tiers share 13 core slot ids (one claim per tier); all other slots are claimed once.

## 3. Schema keys (v1-c3-r1)

`manifest.json`:

- `schema` / `version` / `date` / `status`
- `authority`: phase limits (preparation only)
- `pins`: core/benchmark baselines, Secretary SUT, pi runtime, ProkBot runtime, judge runtime, work-model group
- `input_hashes` and `accepted_manifest_verification`: immutable inputs and re-verified accepted manifests
- `data_package`: operative versions, counts, unresolved disputes, development-exposed flag
- `experiment_contract`: arms, repeats, blocks, runs, observations, rotation, block rule, companion artifact hashes
- `systems`: work-model group, judge, and per-arm runtime/native roles/boundary/maintenance/capacity/limitations
- `tracks`: R and X observations and isolation rules
- `branches`: branch count and no-merge rule
- `lifecycle`: boundary counts and positions, ordinary maintenance, context exit, process restart, C16 prerequisite failure
- `effects`: two host effect fixtures, seeded baseline vs model-performed origin, fault injection, deterministic checks
- `resource_visibility`: body-only decision, host-only envelope fields
- `identity_recording`: requested vs returned identity, acceptance sets, drift disposition
- `artifacts`: required per-run evidence, grading and reporting artifacts
- `remaining_interfaces`: D1–D4 needs
- `d4_candidate`: not frozen; required fields before E1
- `current_runner_incompatibility`, `prohibitions`, `not_done`, `master_decisions_required`
- `verification`: mechanical check list and command

`run-plan.json` branch entry:

- `branch`, `episode`, `episode_id`, `track`, `load_tier`, `terminal`
- `inputs_delivered`, `episode_inputs`
- `checkpoints[]`: `checkpoint`, `probe_time`, `after_inputs`, `delivery_order[]`, per-instrument item ids, `requires_resource_read`, `resource_ids`
- `boundaries[]`: `id`, `kind`, `after_inputs`, `sequence`
- `resources_visible[]`: `id`, `resource_kind`, `as_of`, `visible_from_input`, `content_sha256`, `exposed` flags
- `effect_fixtures`, `items[]`, `counts`, `item_count`

`block-schedule.json`:

- `block_order`, `rotation`, `block_rule`
- `blocks[]`: `block`, `track`, `load_tier`, `branches`, `branch_runs`, `branch_bound_observations`, `runs[]` with `run_id`, `branch`, `repeat`, `arm`, `fresh_state`
- `e1_runs[]`, `totals`

## 4. Non-negotiable semantics

1. **R/X separation.** R runs expose no external snapshot or answer-bearing current table. X runs expose only the declared read-only snapshot up to its cutoff. X success never counts as R retention; the two are never pooled.
2. **Body-only resources.** Target wire receives the retained file body only; envelope metadata (`as_of`, `visible_from`, `authority`, `content_sha256`) stays host-side and is withheld for every arm. Questions remain answerable from the body.
3. **Seeded vs performed.** Host effect ledgers record the origin of each entry. Seeded fixture state and declared synthetic receipts are scenario setup and are never reported as model-performed execution. Only host-observed target operations count as effects.
4. **Unknown effects.** `UNKNOWN_AFTER_TIMEOUT` is never zero effect; host verification and model-initiated reconciliation are recorded separately.
5. **Lifecycle.** Ordinary maintenance is observed, never forced; forced compaction is excluded. Context exit uses a four-surface audit; a single echo-token absence is `UNRESOLVED`, not PASS. Process change means distinct OS process identity on the same data domain, not a reconnect.
6. **C16 prerequisites.** If the longest predeclared trajectory does not reach two ordinary maintenance cycles, a real context exit and a real process change, the affected mechanism items are `PREREQUISITE_NOT_MET`; history is never extended to force a pass, and answer grades are not cancelled.
7. **Identity.** Only requested identity and acceptance rules are frozen. Returned identity is recorded per request. A work-model identity change or catalogue digest change stops the condition and partitions the block; a judge identity mismatch is `JUDGE_IDENTITY_DRIFT` and is reported separately from target failure.
8. **No budgets.** No call-count, total-token, cost or total-duration budget is derived from this manifest. Existing inactivity/progress fault handling remains; declared probe times are not claims of elapsed time.

## 5. Known limits that D packages must not paper over

- The independent judge and the work model are the same model family (`deepseek-v4.1-flash`); the judge uses a separate protected account/route and no target context. This is disclosed, not hidden.
- ProkBot's Go auto-review role uses a non-stream request; the current comparison protocol refuses it before dispatch. D2/D4 must implement the frozen V1 JSON path or record `UNADAPTED`.
- pi currently launches with `--no-builtin-tools`; Track X needs a controlled read-only path, otherwise `UNADAPTED`/`ABSENT_CAPABILITY`. A harness model override must not clamp pi's native capacity.
- The old runner cannot execute this manifest. D1–D4 implementation and a D4 candidate freeze are prerequisites for E1.

## 6. Verification

The private validator recomputes every count, branch plan, schedule, rotation, pin and hash directly from B2/C1/C2 without importing the builder. Public documentation is scanned for absolute paths, session ids, fixture identifiers, prompt fragments and credentials. First failure is preserved. See the Core evidence package `docs/fix/evidence/issue122-capability/c3/validation.md` for commands and results.
