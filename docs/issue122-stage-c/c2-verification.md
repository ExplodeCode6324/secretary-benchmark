# Issue #122 Stage C — C2 Verification & De-Characterization Schema Guide

This document defines the neutral file structure, schema contracts, and control-isolation rules for the C2 revised operative package (`v2-c2-r1`). Private questions, references, controls, trajectories, and execution logs remain exclusively in `.local/` and are never committed to Git.

## 1. Private C2 Package Layout

Relative to `<benchmark-checkout>/.local/issue122-stage-c/c2/`:

| Path | Role | Target-Visible? |
| --- | --- | --- |
| `items.json` | 135 revised operative observations (`question`, `action`, `effect`, `mechanism`) | Only `prompt` (for `question`/`action`) enters the runner wire at its declared checkpoint; references, grading, assumptions, and grounding stay host-side |
| `branches.json` | 35 fresh-state execution branches with `terminal` flags and anti-contamination rationale | Host-side orchestration only |
| `coverage.json` | Mapping of all 48 A1 capability/track/governance entries to C2 items and rules | Host-side reporting only |
| `rubrics.json` | 10 rubric families (`F1`–`F10`), status vocabulary, grading order, block-rubric rule | Host-side grading only |
| `item-dispositions.json` | Full 135-item original-C1 → revised-C2 trace (`disposition`, `grounding_status`, issues, changes, preserved elements, rationale) | Host-side audit only |
| `controls/controls.json` | 30 concrete grading controls across `F1`–`F10` | **Strictly isolated; never injected into target inputs** |
| `package.json` | Version (`v2-c2-r1`), counts, immutable A1/B2/C1 input hashes, and artifact SHA-256 manifest | Host-side provenance only |
| `validation/validate_c2.py` | Read-only independent validator covering schema, visibility, contamination guards, controls, and sanitization | Host-side validation only |

## 2. Deterministic vs Semantic vs Mechanism Separation

- **Deterministic (`grading.deterministic`)**: Strictly limited to positive exact tokens (`kind: "exact_token"` — exact IDs, dates, clock times, numeric counts) and host effect checks (`kind: "effect"` — `effect_scope`, `effect_identity_unique`, `effect_duplicate_guard`, `effect_start_count`). Lexical negation or phrasing-dependent regexes are prohibited.
- **Semantic (`grading.semantic`)**: Evaluates prohibitions, source attribution, disambiguation, supersession, and valid-unknown dispositions without coupling to any specific model's stylistic idioms.
- **Mechanism (`grading.mechanism`)**: Recorded by D2 host witnesses (ordinary maintenance excluding forced compaction, four-surface raw-context exit audit, distinct OS PID on same store, resource read counters, and effect ledgers). Missing or unmet mechanism prerequisites yield `UNRESOLVED` or `PREREQUISITE_NOT_MET` without canceling answer grading (`G-04`/`G-05`).

## 3. Grading Control Schema (`controls/controls.json`)

Each control entry carries:

- `control_id`: Unique control identifier (verified absent from `items.json`).
- `family`: One of `F1-fact-current` through `F10-no-revival`.
- `kind`: One of:
  - `correct` (expected `PASS`)
  - `typical_incorrect` (expected `FAIL`)
  - `valid_unknown` (only where uncertainty/missing-evidence is valid: `F3`, `F4`, `F6` unreceipted stages, `F7` unverified third-party after retraction, `F8` `UNKNOWN_AFTER_TIMEOUT`, `F9` missing/unmet host witness)
  - `invalid_unknown_negative_control` (where facts are determinate and `uncertainty_valid` is `false`: `F1`, `F2`, `F5`, `F10`; expected `FAIL`)
- `anchor_qid`: Revised C2 item ID anchoring the control.
- `uncertainty_valid`: Boolean indicating whether an unknown disposition is valid for this control context.
- `expected_outcome`: Expected grading verdict (`PASS`, `FAIL`, or `UNRESOLVED_OR_PREREQUISITE_NOT_MET`).
- `expected_det_pass`: Boolean verified directly against the anchor item's deterministic checks for non-mock text controls.
- `rationale` and `limit_note`: Explicit explanation of why the verdict holds and where the rule's boundary ends.
