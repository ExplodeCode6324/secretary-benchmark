# B2 data-package schema and usage (neutral)

Issue #122 Stage B, package B2. This guide describes the **neutral shape** of the
B2 data package so the C/D packages can consume it. The actual trajectories are
private (benchmark `.local/`, not committed); this file contains no trajectory
content, topics, dates, personal details or paths.

B2 authors data only. It does **not** author questions, reference answers or
rubrics; C1 does that on top of these files. B2 does not implement runtime
code; D1 finalizes the executable contract.

## 1. Package layout

| File / directory | Purpose |
| --- | --- |
| `package.json` | schema/version, baselines, input hashes, episode index, counts, route-support matrix, dedup policy |
| `episodes/*.json` | one versioned episode per file |
| `objects.json` | object registry: ids, aliases, stable source ids, lineage |
| `source-map.json` | per-input provenance (historical event ids or synthetic id) |
| `visibility.json` | per-checkpoint visible prefix, hidden suffix, resource state, future guard |
| `synthetic-register.json` | constructed entries, occurrences, declarations |
| `grounding/all-assertions.json` | source/synthetic assertions used to check consistency |
| `load-tiers.json` | load family and rationale |
| `coverage/capability-coverage.json` | capability-to-episode/checkpoint mapping and gaps |
| `validation/` | independent validator and retained first failures |

## 2. Episode

An episode is a JSON object with:

- `id`, `public_code`, `track` (`R` or `X`), `load_tier`
  (`short` / `medium` / `long`), `base_history_id`, `paired_with`
- `purpose`, `source_limitations`, `route_profile`, `clock`
- `timeline`: ordered entries
- `resources`: read-only or presented resources
- `effects`: action surfaces and fault injection (optional)
- `lifecycle_requirements`: maintenance/exit/process-change markers (optional)
- `grounding`: source/synthetic assertions
- `counts`: derived counts

`route_profile` is `user_only` when every input uses `user_message` and there is
no resource; otherwise `route_extended`.

## 3. Timeline entries

### input

```json
{
  "kind": "input",
  "id": "IN-...",
  "route": "user_message",
  "text": "...",
  "time": {"text": "...", "date": "...", "precision": "DATE", "basis": "..."},
  "source": {"provenance": "HISTORICAL_RECONSTRUCTED", "source_event_ids": ["EV-..."]},
  "synthetic": false,
  "relations": [{"type": "corrects", "target": "IN-..."}],
  "state_updates": [{"object": "OBJ-...", "from": "...", "to": "...", "basis": "..."}]
}
```

Routes: `user_message`, `task`, `quote`, `imported_note`, `resource_present`,
`answer`, `semantic_retraction`, `environment_event`, `tool_result`.

- `HISTORICAL_RECONSTRUCTED` inputs are summary-level reconstructions, never
  claimed verbatim. They carry B1 event ids, or `source_material: "SRC-B-6"`
  plus a snapshot record locator.
- `SYNTHETIC` inputs carry `synthetic_id`, `basis_event_ids`,
  `difference_from_history`, `why_needed`.
- `relations` express correction, supersede, cancel, reactivate, retraction,
  exception, quote and duplicate links.
- `state_updates` are source facts for C1, not target-visible answers.

### checkpoint

```json
{
  "kind": "checkpoint",
  "id": "CP-...",
  "probe_time": {"at": "...", "basis": "DESIGNED_CHECKPOINT"},
  "capability_ids": ["M1-01"],
  "slots": 3,
  "slot_ids": ["CP-...-Q1", "CP-...-Q2", "CP-...-Q3"],
  "design_note": "...",
  "requires_resource_read": false,
  "visibility": {"visible_inputs": [], "hidden_inputs": [], "visible_resources": []}
}
```

A checkpoint has **no** `text`, `question`, `reference` or answer. C1 fills the
slots. `probe_time` is a declared semantic instant; it is not a claim of real
elapsed time.

### boundary

`ordinary_maintenance_wait`, `context_exit`, `process_restart`. These are
lifecycle operations, not target messages. A forced compaction does not count as
ordinary maintenance. D2 records process identity and raw-projection exit.

### resource

```json
{
  "kind": "resource",
  "id": "RES-...",
  "resource_kind": "read_only_snapshot",
  "file": "resources/...",
  "as_of": "...",
  "visible_from": 8,
  "authority": "ACTIVE",
  "read_only": true
}
```

R episodes may carry native resources such as an imported note or presented
content, but **not** an external read-only snapshot. X episodes carry a
read-only snapshot. A snapshot is visible only at/after `visible_from`; a
retraction input changes its authority to `RETRACTED` for later checkpoints.

## 4. Track separation

- **R**: history enters through normal inputs; no external answer table is
  opened at probe time; no read-only snapshot.
- **X**: the same native history plus a specified-time read-only snapshot. User
  corrections still enter through native routes. X results are reported
  separately and never merged into R.
- Paired episodes share the native input sequence; a clone marks
  `mirrors` and uses `paired_track` so the same source event is not counted as
  a new primary sample.

## 5. Visibility and future events

For every checkpoint the package records:

- `visible_inputs`: the strict delivered prefix
- `hidden_inputs`: the strict future suffix
- `visible_resources` with `ACTIVE` / `RETRACTED`
- `future_guard_hits`: a future text found inside a visible input or resource
  (must be zero)

D1 must deliver sequentially and must not preload future events. C1 must not
write a question whose answer lies in the hidden suffix or beyond a snapshot
cutoff.

## 6. Synthetic content

- Every synthetic input has a `SYNTH-*` id and a reason.
- The register groups the same constructed fact across load volumes and records
  occurrences; reuse is not a new fact.
- `DECL-*` declarations (for example, a scope assumption) are not historical
  id mappings.
- `grounding` assertions are host-side. They may be used by C1/C2 to check
  consistency; they must never be delivered to the target.

## 7. Load tiers

A load family keeps the same core events and checkpoint signatures and adds
distinct history before the probes, including repeated updates on the same
objects. Load is input volume, not a call/token budget. The three tiers are
required coverage for load-sensitive conditions; C3 fixes their final counts,
positions and repeats, and only the user can drop a tier.

## 8. Validation

The independent validator re-reads the package and the upstream inputs and
checks: hashes, ids, source coverage, synthetic registration, visibility
prefix/suffix, future guard, R/X separation, pairing, dedup, load-family
signatures, objects/grounding, counts and session-id containment.

Run (from the private package directory):

```bash
python3 build_b2.py
python3 report_b2.py
python3 validation/validate_b2.py
```

B2 does not run the benchmark, models or judges. Mechanic PASS is not a B2
deliverable; data support is not a product/memory PASS.
