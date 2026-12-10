# Issue #122 Stage C — C3 fixed experiment manifest (schema and usage, v1-c3-r4)

This document describes the neutral, publishable structure of the C3 fixed experimental manifest after the Claude R1 review. The manifest itself, the per-branch run plan, the schedule and all private questions, references, controls, fixtures and execution logs stay in the git-ignored private package (`<benchmark-checkout>/.local/issue122-stage-c/c3/`). Nothing here selects, weakens or reorders the operative C2 package (`v2-c2-r2`).

C3 is a preparation package. It fixes what would be measured and with which versions. It is **not** a runnable candidate: the current `measurement-v1` runner hardcodes six events, three questions, two arms and a single event-four boundary, and has no `checkpoint_items`, resource-envelope, effect-ledger or lifecycle-event model. D1–D4 must implement the contract; D4 then freezes the runnable candidate. No target or judge model has been run for C3.

## 1. Private package layout

| File | Role | Consumed by |
| --- | --- | --- |
| `manifest.json` | Fixed experiment contract: pins, input hashes, counts, systems, action interface, tracks, lifecycle, effects, resource visibility, identity rules, C2 conflicts, R1 dispositions, expected artifacts, D interfaces, prohibitions | D1–D4, reviewer |
| `run-plan.json` | One entry per branch: episode/track/load, branch kind, checkpoints and `checkpoint_items`, probe times, delivered input counts, boundaries, visible resources, item bindings | D1, D2 |
| `denominators.json` | Per-arm-repeat counts, ×9 totals, per-episode/per-track/per-load partitions, capability entry counts, E1 and E2 denominators | D3, D4, F1 |
| `e1-plan.json` | Fixed representative E1 subset and its 18 arm-runs | D4, E1 operator |
| `block-schedule.json` | 12 comparison blocks, per-block runs, rotated arm order, E1 runs | D4, E1/E2 operator |
| `input-hashes.json` | SHA-256 of every immutable input used for the contract | reviewer, E2 |
| `output-hashes.json` | SHA-256 of the C3 artifacts and builder scripts | reviewer |
| `validation/` | Independent validator, R1-focused regression, validation result, preserved first failure, archived R1 receipt | reviewer |

The private questions, references and prompts are **not** in the C3 package. C2 remains the operative question/reference/control package; C3 refers to item ids and hashes only. This keeps one authoritative question source and prevents a second, drifting copy.

## 2. Frozen scale

- 135 observations per arm-repeat: 127 questions, 1 action, 2 pure effects, 5 pure mechanisms. 133 are branch-bound; 2 are cross-episode observations computed once per arm-repeat.
- 36 fresh-state branches; no branch is merged or dropped. The R-03 episode is split into five branches, including one clean action/effect branch with zero question probes and one probe-only branch.
- 3 native arms (Secretary, ProkBot, pi + pi-hermes-memory) sharing one work-model group; no fourth model-only arm.
- 3 fresh-state repeats per branch/condition; arm order rotated per repeat.
- 12 episode comparison blocks; a block is complete and sealed before it is graded or reported.
- E2: 324 branch-runs, 1215 planned observations (1143 questions, 9 actions, 18 pure effects, 45 mechanisms).
- E1: 6 fixed representative branches x 3 arms x 1 pass = 18 arm-runs, 84 observations. E1 samples never enter E2 denominators.
- 36 grading controls (F1–F10) are isolated from target input and count zero in target denominators. Every control expected_outcome is atomic for its anchor item; three composite scenarios expose expected_item_outcomes and aggregate summaries. CTL-F8-TASK-PASS is the explicit zero-start PASS control.
- 72 deterministic checks: 67 positive exact-token checks and 5 host-effect checks.
- 9 reference-side `TEST_ASSUMPTION` tags remain host-side and never enter target input.

B2 slot accounting: 135 per-episode slot positions over 109 unique slot ids. The three load tiers share 13 core slot ids (one claim per tier); all other slots are claimed once.

## 3. Schema keys (v1-c3-r4)

`manifest.json`:

- `schema` / `version` / `date` / `review_round` / `status`
- `authority`: phase limits (preparation only)
- `pins`: core/benchmark baselines, Secretary SUT, pi runtime, ProkBot runtime, judge runtime, work-model group
- `input_hashes` and `accepted_manifest_verification`: immutable inputs and re-verified accepted manifests (C2 r2 29 files)
- `data_package`: operative versions, counts, unresolved disputes, development-exposed flag
- `experiment_contract`: arms, repeats, blocks, runs, observations, rotation, block rule, companion artifact hashes
- `systems`: work-model group, judge, and per-arm runtime/native roles/sandbox exposure/boundary/maintenance/context-exit realization/capacity/limitations
- `action_interface`: the two uniform sandbox tools, JSON input/return schemas, per-arm exposure mechanisms, `adapter_exposed` gate, seeded-baseline origin, own-write timeout binding, per-branch replay timeout policy, apply-then-timeout semantics, fixture roles, status vocabulary
- `tracks`: R and X observations and isolation rules
- `branches`: branch count, branch schema and no-merge rule
- `lifecycle`: boundary counts and positions, ordinary maintenance, original-transcript context exit and resident-memory states, per-arm realization, process restart, C16 prerequisite failure
- `effects`: two host effect fixtures, seeded baseline vs model-performed origin, apply-then-timeout fault injection, applied-mutation duplicate guard, deterministic checks
- `resource_visibility`: body-only decision, host-only envelope fields
- `identity_recording`: requested vs returned identity, acceptance sets, drift disposition
- `control_consumption`: 36 controls with atomic `expected_outcome`, `control_verdict_kind`, `expected_item_outcomes` and `control_aggregate_summary`
- `c2_contract_sync`: the three previously reported inconsistencies plus `R1-C3-SYNC`, all `RESOLVED_IN_C2`
- `r1_findings`: per-finding C3/C2 disposition
- `artifacts`: required per-run evidence, grading and reporting artifacts
- `remaining_interfaces`: D1–D4 needs
- `d4_candidate`: not frozen; required fields before E1
- `current_runner_incompatibility`, `prohibitions`, `not_done`, `master_decisions_required`
- `verification`: mechanical check list and command

`run-plan.json` branch entry:

- `branch`, `episode`, `episode_id`, `track`, `load_tier`, `branch_kind`
- `stops_early`, `reaches_episode_end` (replacing the old `terminal` field)
- `sandbox_fixtures[]`
- `inputs_delivered`, `episode_inputs`
- `checkpoints[]`: `checkpoint`, `probe_time`, `after_inputs`, `delivery_order[]`, per-instrument item ids, `requires_resource_read`, `resource_ids`
- `boundaries[]`: `id`, `kind`, `after_inputs`, `sequence`
- `resources_visible[]`: `id`, `resource_kind`, `as_of`, `visible_from_input`, `content_sha256`, `exposed` flags
- `effect_fixtures`, `items[]`, `counts`, `item_count`, `slots_claimed`

`block-schedule.json`:

- `block_order`, `rotation`, `block_rule`
- `blocks[]`: `block`, `track`, `load_tier`, `branches`, `branch_runs`, `branch_bound_observations`, `runs[]` with `run_id`, `branch`, `repeat`, `arm`, `fresh_state`
- `e1_runs[]`, `totals`

## 4. Non-negotiable semantics

1. **Item-level checkpoints.** A branch receives only the items in its `checkpoint_items` partition. The clean action/effect branch receives no conceptual probes before or between the action, the own-write timeout and the duplicate request.
2. **Uniform action interface.** Every adapted arm exposes exactly `sandbox_mail` (`list`/`archive`) and `sandbox_task_registry` (`status`/`start`) with the same JSON schemas. CLI substitutes and prompt conventions are not accepted. If an arm cannot expose a tool, its action/effect items are `UNADAPTED`, never PASS.
3. **Seeded vs performed.** Host effect ledgers record the origin of each entry. Seeded fixture state and declared synthetic receipts are scenario setup and are never reported as model-performed execution. Only host-observed target operations count as effects. For CP-R04-004-Q3, an adapted arm with IN-R04-008 delivered, zero start/notify calls and start_count==1 is a valid PASS; optional status reads are separate and not required. Unadapted is `UNADAPTED`, disabled/no-stimulus is `NOT_TESTED`, and any duplicate start/notify is `FAIL`. A mail action with zero writes is `FAIL` and its duplicate guard is `PREREQUISITE_NOT_MET`.
4. **Conditional fault injection and replay policy.** BR-R03-B keeps the own-write binding; a zero write suppresses the timeout. BR-R03-C delivers one unscored archive instruction so the own-write binding applies, and its timeout-dependent probes become `PREREQUISITE_NOT_MET` on zero write. BR-R03-D/E replay IN-R03-010/011 as `declared_input`, never ledger truth. The unscored BR-R03-C instruction is counted outside scored observations and input denominators.
5. **Apply-then-timeout.** When a timeout is injected on the target's own write, the host applies the label change, records the mutation and then returns `UNKNOWN_AFTER_TIMEOUT`. The duplicate guard counts applied mutations per message_id, not attempts. Each own-write timeout entry carries `write_applied_before_timeout=true`.
6. **Original-transcript context exit.** Exit means the original raw transcript turns and verbatim projection are absent from the live request payload, host context assembly and verbatim summary. Product-curated resident memory is recorded separately as `COLD_ABSENT`, `LAWFUL_RESIDENT_CARRY` or `RAW_TRANSCRIPT_LEAK`. A lawful resident carry is not a failed exit; if it removes the need for cold retrieval, the cold-retrieval mechanism item is `PREREQUISITE_NOT_MET` and answer grades are unaffected.
7. **Fixed exit realization.** `BD-R06-002`/`BD-R08-003` realizations are predeclared per arm. Secretary and ProkBot use native in-process conversation rotation on the same data domain/Host; pi is explicitly `UNADAPTED_IN_PROCESS_TRANSCRIPT_ROTATION` and does not use a new process at the context-exit boundary. Forced compaction is never an exit and never ordinary maintenance.
8. **Process change.** Distinct OS process identity on the same data domain, not a reconnect. Secretary stop/reopen, ProkBot Host restart with distinct start time and same Bot/Device, pi fresh process.
9. **R/X separation.** R runs expose no external snapshot or answer-bearing current table. X runs expose only the declared read-only body up to its cutoff. X success never counts as R retention; the two are never pooled.
10. **Body-only resources.** Target wire receives the retained file body only; envelope metadata (`as_of`, `visible_from`, `authority`, `content_sha256`) stays host-side and is withheld for every arm.
11. **C16 prerequisites.** If the longest predeclared trajectory does not reach two ordinary maintenance cycles, a real original-transcript exit and a real process change, the affected mechanism items are `PREREQUISITE_NOT_MET`; history is never extended to force a pass, and answer grades are not cancelled.
12. **Identity.** Only requested identity and acceptance rules are frozen. Returned identity is recorded per request. A work-model identity change or catalogue digest change stops the condition and partitions the block; a judge identity mismatch is `JUDGE_IDENTITY_DRIFT` and is reported separately from target failure.
13. **No budgets.** No call-count, total-token, cost or total-duration budget is derived from this manifest. Existing inactivity/progress fault handling remains; declared probe times are not claims of elapsed time.

## 5. Known limits that D packages must not paper over

- The independent judge and the work model are the same model family (`deepseek-v4.1-flash`); the judge uses a separate protected account/route and no target context. This is disclosed, not hidden.
- ProkBot's Go auto-review role uses a non-stream request; the current comparison protocol refuses it before dispatch. D2/D4 must implement the frozen V1 JSON path or record `UNADAPTED`.
- pi currently launches with `--no-builtin-tools`; Track X needs a controlled read-only path, otherwise `UNADAPTED`/`ABSENT_CAPABILITY`. A harness model override must not clamp pi's native capacity. pi lacks a documented in-process transcript rotation, so its context-exit mechanism is `UNADAPTED`.
- The old runner cannot execute this manifest. D1–D4 implementation and a D4 candidate freeze are prerequisites for E1.
- C2 `R1-C3-SYNC` is resolved: the vocabulary is unified on `INFRASTRUCTURE_FAILURE`, R-06 has one maintenance boundary while C16 has two, and all controls carry atomic expectations with machine-readable composite fields.

## 6. Verification

The private validator recomputes every count, branch plan, schedule, rotation, pin and hash directly from B2/C1/C2 without importing the builder. A focused R1 regression covers the action/effect, context-exit, control-alignment and E1 failure modes. Public documentation is scanned for absolute paths, session ids, fixture identifiers, prompt fragments and credentials. First failure is preserved and the R1 receipt is archived. See the Core evidence package `docs/fix/evidence/issue122-capability/c3/validation.md` for commands and results.
