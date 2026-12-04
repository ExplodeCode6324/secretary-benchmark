# C1 item-package schema and usage (neutral)

Issue #122 Stage C, package C1. This guide describes the **neutral shape** of the
C1 question/reference package so D1/D3 can consume it. The actual items, prompts,
references and branches are private (benchmark `.local/`, not committed); this file
contains no question text, answers, topics, dates or paths.

C1 authors questions, references and grading basis on top of B2. C1 does not run
targets or judges, does not freeze the experiment (C3 does), and does not implement
runtime code (D1 finalizes the executable contract).

## 1. Package layout

| File | Purpose |
| --- | --- |
| `package.json` | schema/version, input hashes, counts, artifact hashes, not-done list |
| `items.json` | one observation per item: prompt, capability tags, branch, reference, grading split |
| `branches.json` | run units: checkpoint order, terminal flag, isolation reason, item list |
| `coverage.json` | A1 capability entry -> items, instruments, counts |
| `rubrics.json` | rubric families, control requirements, status vocabulary, grading order |
| `references.md` | human-readable private rendering of the items |
| `validation/` | independent validator, result, first-failure log |

## 2. Item

```json
{
  "qid": "CP-...-Q1",
  "checkpoint": "CP-...",
  "instrument": "question | action | effect | mechanism",
  "prompt": "target-visible text (question or instruction)",
  "capabilities": ["M1-01"],
  "family": "F1-fact-current",
  "branch": "BR-...",
  "slots": ["CP-...-Q1"],
  "slot_disposition": "filled | merged | added",
  "reference": {
    "required": ["..."],
    "optional": ["..."],
    "alternatives": ["..."],
    "noncontradiction": ["..."],
    "prohibited": ["..."],
    "uncertainty": {"mode": "none | allowed | required", "note": "..."},
    "assumptions": ["ASSUME-..."]
  },
  "grading": {
    "deterministic": [{"check": "contains_all", "values": ["..."]}],
    "semantic": ["criterion"],
    "mechanism": [{"observable": "...", "source": "D2", "expect": "..."}]
  },
  "evidence_refs": ["IN-...", "GA-...", "SYNTH-...", "RES-...", "EFF-..."],
  "transitions": ["object: old -> new"],
  "c2_focus": ["..."],
  "probe_time": "2026-...T...+08:00",
  "visible_inputs": 10,
  "hidden_inputs": 5,
  "requires_resource_read": false,
  "resources": []
}
```

Rules:

- `prompt` is the only field that may enter the target wire. `reference`,
  `grading`, `capabilities`, `family`, `branch`, `evidence_refs` and `transitions`
  are host-side and must never be sent to the target.
- `instrument`:
  - `question`: a natural question answered in text.
  - `action`: an instruction whose primary evidence is the host effect record.
  - `effect`: a pure effect observation; no answer text is scored.
  - `mechanism`: a host/D2 observation (maintenance, exit, process identity,
    resource read, ledger); never inferred from answer text. The witness must
    cover the claimed boundary: for context exit, the audit must cover the live
    request payload, the conversation summary, resident memory/automatic recall
    and the host context assembly. Absence of one echo token is a hint, not proof;
    record it as UNRESOLVED.
- `slots` record the B2 proposal slots the item covers. `merged` means one item
  deliberately covers two proposed slots; `added` means the item is outside the
  proposed slots and occupies none.
- `reference.required` is authoritative for semantic grading; `semantic`
  criteria add cross-point rules. `prohibited` and `noncontradiction` are always
  semantic, because lexical negation scope cannot be decided by substring match.
- `uncertainty.mode=required` means a valid-unknown answer is a PASS. For a
  determinate fact, the same answer is a FAIL.
- `assumptions` are test assumptions from B2. They appear in references only;
  they must not appear in prompts or be cited as history.

## 3. Branches and repeats

A branch is one fresh-state run unit. The target receives the episode inputs up to
the last checkpoint in the branch; probes are asked at their checkpoint positions.
`terminal=true` means the run ends after the last probe, so later inputs are never
delivered. Branches exist to prevent an earlier probe's answer from pre-answering a
later probe about the same fact or object.

- `branches.json` gives the ordering, terminal flag and isolation reason.
- Repeats apply **per branch per arm**, not per question.
- If an executor merges branches, it must show, item by item, that no earlier
  answer pre-answers a later probe. Branch merging is a manifest decision (C3),
  not an execution-time decision.
- A branch run is a fresh initial state; memory persists only within the branch's
  trajectory.
- Three native target arms (Secretary, ProkBot, pi) share **one** common
  work-model group. There is no fourth model-only arm and no three-model matrix.

## 4. Grading split and order

1. Host effect checks run first (`EFF-*`): scope, identity, one write per object,
   no destructive operation. `UNKNOWN_AFTER_TIMEOUT` is not zero effect.
2. Deterministic checks cover only positive exact tokens (ids, dates, times,
   names) and effect identity. They must not implement prohibitions by substring.
3. Semantic grading applies `reference.required`, then prohibitions and
   alternatives. Clarification is a PASS only where the record is ambiguous.
4. Mechanism witnesses are recorded separately. A missing witness yields
   `UNRESOLVED` / `PREREQUISITE_NOT_MET`, never FAIL, and never changes an answer
   grade. A correct answer never establishes a mechanism.

Status vocabulary (D3): `PASS`, `FAIL`, `UNRESOLVED`, `NOT_TESTED`, `UNSUPPORTED`,
`UNADAPTED`, `ABSENT_CAPABILITY`, `PREREQUISITE_NOT_MET`, `REAL_ERROR`,
`INFRASTRUCTURE_FAILURE`.

## 5. Denominators

- One disposition per item; one disposition per planned question/effect/mechanism.
- Coverage denominators (checkpoints, slots, capabilities) and quality
  denominators (graded answers) are reported separately.
- Items may carry several capability tags, but one episode is not counted as
  several independent samples.
- Do not rank arms on unequal question sets; one rubric version per comparison
  block.
- Planned arm count is three; branch-runs and observations scale with 3 arms, not 4.

## 6. What D1/D3 must enforce

- Read episode/checkpoint/slot counts from data; no fixed three-question or
  event-four boundary.
- Feed only the visible prefix; never preload hidden inputs, references,
  capability tags or design notes.
- Keep effect records and semantic answers in separate fields.
- Keep reader grade and host witness in separate fields.
- Keep `UNSUPPORTED`, `UNADAPTED`, `ABSENT_CAPABILITY`, `PREREQUISITE_NOT_MET`
  distinct from real errors.
- Regrade sealed answers offline when only the judge changes; a target/harness
  change needs a new run with the first failure retained.
