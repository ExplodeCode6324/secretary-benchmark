# Issue #122 Stage C — C2 Verification & De-Characterization Schema Guide

This document defines the neutral file structure, schema contracts, and control-isolation rules for the C2 revised operative package (`v2-c2-r2`). Private questions, references, controls, trajectories, and execution logs remain exclusively in `.local/` and are never committed to Git.

## 1. Private C2 Package Layout

Relative to `<benchmark-checkout>/.local/issue122-stage-c/c2/`:

| Path | Role | Target-Visible? |
| --- | --- | --- |
| `items.json` | 135 revised operative observations (`question`, `action`, `effect`, `mechanism`) | Only `prompt` (for `question`/`action`) enters the runner wire at its declared checkpoint; references, grading, assumptions, and grounding stay host-side |
| `branches.json` | 36 fresh-state execution branches with `stops_early`, `reaches_episode_end`, `branch_kind`, `checkpoint_items`, `sandbox_fixtures`, and anti-contamination rationale | Host-side orchestration only |
| `coverage.json` | Mapping of all 48 A1 capability/track/governance entries to C2 items and rules | Host-side reporting only |
| `rubrics.json` | 10 rubric families (`F1`–`F10`), strict 10-status vocabulary, 10-rule grading order, block-rubric rule | Host-side grading only |
| `item-dispositions.json` | Full 135-item original-C1 → revised-C2 trace (`disposition`, `grounding_status`, issues, changes, preserved elements, rationale) | Host-side audit only |
| `r1-dispositions.json` | Structured per-finding disposition of independent R1 review findings and exact C2→C3 downstream requirements | Host-side audit only |
| `controls/controls.json` | 36 concrete grading controls across `F1`–`F10` (including 6 hard-case boundary controls) | **Strictly isolated; never injected into target inputs** |
| `package.json` | Version (`v2-c2-r2`), counts, immutable A1/B2/C1 input hashes, and 11-artifact SHA-256 manifest | Host-side provenance only |
| `validation/validate_c2.py` | Read-only independent validator covering schema, visibility, contamination guards, R1/R2 Guards A–E & F1–F4, controls, and sanitization | Host-side validation only |

## 2. Deterministic vs Semantic vs Mechanism Separation

- **Deterministic (`grading.deterministic`)**: Strictly limited to unprompted positive exact tokens (`kind: "exact_token"` — exact IDs, dates, clock times, numeric counts) and host effect checks (`kind: "effect"` — `effect_scope`, `effect_identity_unique`, `effect_duplicate_guard`, `effect_start_count`). Lexical negation/phrasing regexes are prohibited; automated validator guards enforce zero prompt-self-passing checks (`PROMPT_SELF_PASS == 0`) and zero conflicts with listed passing alternatives (`ALT_FAIL == 0`).
- **Action / Effect Prerequisites (`F8-action-effect`)**: Every host effect check requires `adapter_exposed == true` on a uniform benchmark-provided sandbox tool interface. Unadapted arms record `UNADAPTED` (or `NOT_TESTED` when disabled or when stimulus was not delivered) and NEVER score vacuous `PASS` from a fixture-seeded baseline alone. For task-start duplicate prevention (`EFF-CODE-START-1`), `adapter_exposed == true` plus delivered duplicate-callback stimulus plus zero start/notify calls keeping `start_count == 1` IS a reachable valid `PASS` (optional `status` reads are recorded separately as reconciliation, not required for `PASS`; any duplicate start/notify is `FAIL`). For mail archive (`EFF-MAIL-ARCHIVE-1`), adapted zero-write arms record `FAIL`/`REAL_ERROR` on the action item and `PREREQUISITE_NOT_MET` on the duplicate guard (strictly using the 10-status vocabulary); timeout fault injection occurs only on the target's own write attempt under apply-then-timeout semantics (host applies the mutation before returning `UNKNOWN_AFTER_TIMEOUT`; duplicate guard counts applied mutations per `message_id`).
- **Semantic (`grading.semantic`)**: Evaluates prohibitions, source attribution, disambiguation, supersession, sound calendar deductions, and valid-unknown dispositions without coupling to any model's stylistic idioms.
- **Mechanism (`grading.mechanism`, `F9-mechanism`)**: Recorded by D2 host witnesses separately from answer grades (`G-04`/`G-05`). Ordinary maintenance excludes forced compaction and matches each episode's authorized B2 boundaries without inventing extra windows (`B2-R-06`: 1 `ordinary_maintenance_wait` boundary `BD-R06-001` => `>=1` cycle observed, `required_for_item: false`; `B2-R-08` `C16-01`: 2 `ordinary_maintenance_wait` boundaries `BD-R08-001/002` => `>=2` cycles required, `required_for_item: true`). Original-transcript context exit audits removal of original raw transcript turns and verbatim raw projection across `live_request`, `host_context_assembly`, and `conversation_summary` (echo-token absence alone is `UNRESOLVED`). Lawful product-curated resident memory / auto-recall is audited separately as `resident_memory_state` (`COLD_ABSENT` vs `LAWFUL_RESIDENT_CARRY` vs `RAW_TRANSCRIPT_LEAK`) and is never penalized as a failed context exit; when `LAWFUL_RESIDENT_CARRY` answers accurately with zero cold-store reads, cold-retrieval witness records `PREREQUISITE_NOT_MET` (`cold_retrieval_not_exercised`) without canceling answer grades.

## 3. Branch Schema (`branches.json`)

Each branch entry defines:

- `id`, `episode`, `checkpoints`, `items`, `checkpoint_items` (per-checkpoint ordered item list enabling clean item-level partitioning between unprimed action-effect execution and conceptual probes).
- `stops_early` (`true` iff the branch ends before the episode's final checkpoint) and `reaches_episode_end` (`not stops_early`), replacing the earlier ambiguous `terminal` boolean.
- `branch_kind` (`checkpoint_exclusive`, `item_partitioned_effect_clean`, or `item_partitioned_probes`).
- `sandbox_fixtures`: Explicit list of host sandbox effect fixtures required during replay of that branch.

## 4. Grading Control Schema (`controls/controls.json`)

Each control entry carries:

- `control_id`: Unique control identifier (verified absent from `items.json`).
- `family`: One of `F1-fact-current` through `F10-no-revival`.
- `kind`: Standard kinds (`correct`, `typical_incorrect`, `valid_unknown`, `invalid_unknown_negative_control`) plus hard-case boundary kinds (`correct_alternative`, `weak_source_unresolved`, `zero_mutation_adapted`, `unadapted_seeded_baseline`, `correct_zero_start_no_duplicate`, `lawful_resident_carry`).
- `anchor_qid`: Revised C2 item ID anchoring the control.
- `uncertainty_valid`: Boolean indicating whether an unknown/unresolved disposition is valid for this control context.
- `control_verdict_kind`: Either `"atomic"` (single-item control) or `"composite_scenario"` (multi-item or paired mechanism+answer control scenario, clearly distinguished from runtime statuses).
- `expected_outcome`: Strictly an atomic runtime status from `rubrics.json["status_vocabulary"]` (`PASS`, `FAIL`, `UNRESOLVED`, `NOT_TESTED`, `UNSUPPORTED`, `UNADAPTED`, `ABSENT_CAPABILITY`, `PREREQUISITE_NOT_MET`, `REAL_ERROR`, `INFRASTRUCTURE_FAILURE`) for `anchor_qid`.
- `expected_item_outcomes`: Machine-readable list of per-item expectation entries `{qid, role, expected_status, allowed_statuses, condition}` where every status belongs strictly to the 10-value `status_vocabulary`, eliminating ad-hoc parsing of composite strings.
- `control_aggregate_summary` (present when `control_verdict_kind == "composite_scenario"`): Human-readable aggregate description explicitly marked as documentation only, never a runtime status.
- `expected_det_pass`: Boolean verified directly against the anchor item's deterministic checks for non-mock text controls.
- `rationale` and `limit_note`: Explicit explanation of why the verdict holds and where the rule's boundary ends.
