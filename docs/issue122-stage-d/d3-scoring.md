# D3: versioned capability scoring and reports

Program validation only. No external target/judge workload has run; scripted qualification is not evidence of a model's semantic competence.

## D4 entry points

All modules are under `test_case/online/benchmark/measurement/v2/`:

- `loadScoringPackage(plan, c2Directory)` (`scoring.ts`) verifies exact C2 items, rubric, package and controls bytes against the sealed plan's hashes. It consumes the complete C2 status vocabulary, control count, composite per-item outcomes and positive-token/effect checks. Frozen C2 is never rewritten.
- `nativeJudge(plan.judge, {key, hermes, python?, signal?})` (`judge.ts`) returns the production judge transport. `hermes` must name the clean pinned reader checkout, revision `97a9ae8ee55d31bebce49f1fb6b5ef775323976a`; `python` may select its compatible isolated interpreter. The credential stays in the parent transport, not the Hermes environment. The reader retains one native blinded, tool-free, memory-free streaming turn with ultra reasoning. Route/model and returned revision/model are verified. No model-call retries or low-score retries occur. Startup/post-response inactivity guards are not a workload budget.
- `gradeV2(root, c2Directory, judge, {regrades?: priorGradeId})` verifies sealed execution and scores all planned observations. The first grade is `original`; an existing original requires an explicit regrade source. Each new UUID has immutable request/reply/evidence files, `grade.json` and `sealed-grade-v2.json`. Root execution is untouched. No target is imported or called, so `BENCHMARK_DISABLE_TARGET=1` supports independent regrading.
- `readGradeV2(root, gradeId)` verifies the entire grade seal. `reportV2(root, gradeId)` (`report.ts`) reconstructs from sealed evidence and grade with no judge calls; it works with `BENCHMARK_DISABLE_JUDGE=1`. `reportGrade(grade)` is the pure report builder; `compareGrades(original,regrade)` lists changes without choosing a higher score.
- `scoreExecution(plan, execution, package, judge, directory)` is the injected-transport test/integration function. `Judge.evaluate(request,directory)` returns `{raw,model,revision}`. A custom scripted judge must be explicitly labelled fixture evidence. Do not pass a target runtime as judge.

D4 should call grading after the execution seal exists. This implementation grades all sealed blocks at once, which satisfies the rule that no block's score is seen before all its scheduled arms are sealed. It does not need manual answer or scoring packet assembly. CLI export should include a selected grade directory and its separate grade seal in addition to D1's execution export; execution seals intentionally remain unchanged after grading.

## Scoring behavior

Host effect/mechanism checks precede semantic scoring. Native exposure, seeded-vs-model provenance, exact resource/object scope, actual label transitions, own-write timeout binding, duplicates and the post-stimulus/pre-probe snapshot are checked. Unknown writes remain unresolved, never assumed zero. Task no-duplicate PASS requires exposed tool, actual stimulus, same-domain process change, seeded baseline, unchanged count and no post-restart start/notify attempt; optional status reads remain a diagnostic. All autonomous writes in the host snapshot participate, including before the explicit prompt.

Mail `fixtureState` is not needed for effect identity: `Effect.before/after.label`, resource, objectId, toolCallId and `origin=model_performed` provide the witness. Mail operations are `archive` or the explicit `label_change:INBOX->ARCHIVE`. Task state is `Evidence.fixtureState[fixture.id] = {task_id, session_name, start_count}`. Seed effects must be present with non-model provenance. D2 owns those observations; no answer is interpreted as a ledger.

C16 checks actual ordinary maintenance cycles, three raw-exit surfaces and process/store identity. Lawful resident carry is a successful exit but an unmet cold-retrieval premise. Missing mechanism evidence cannot suppress paired answer grading. Model-initiated source/resource reads are separate from answer quality. Cross-tier and R/X observations have explicit rows and preserve their full planned denominator.

Semantic scoring reuses atomic-fact packet/response validation and scoring, augmented with C2's complete alternatives, uncertainty, source-authority and prohibition rules. A PASS cannot contradict the atomic facts. Genuine weak-source UNRESOLVED must be allowed in the reference. Exact-token checks are the frozen positive checks only; no new phrasing/negation regexes. Every scheduled item and cross observation receives one C2 status, with separate capture and scoring fields.

The 36 qualification controls are blinded: expected labels, rationale, kind and aggregate summaries are excluded from judge packets. Composite controls are checked per `expected_item_outcomes.allowed_statuses`, not a concatenated summary. C2's F8/F9 controls are textual mock scenarios for judge qualification; they are never substituted for actual runtime host evidence. Deterministic host algorithms have independent positive/negative fixtures. Qualification failure or identity drift preserves all slots and records judge failures, never an apparent quality PASS.

Reports partition by arm/capability/track/load/repeat, display execution/grading/quality/effect/mechanism denominators, and retain every disposition. Question-set fingerprints identify comparable subsets. There is no pooled architecture ranking, and E1/E2 never mix. Quality counts only scored PASS/FAIL questions, with quality coverage shown separately so ungraded/unknown items cannot silently improve the denominator.

## Validation

Run `node --import tsx --test test_case/offline/benchmark/measurement-v2-d3.test.ts` plus `npm run check`. Private-package tests run when the accepted C2/C3/B2 directories are present; public CI skips only those private fixtures. To exercise the actual pinned Hermes reader against a local scripted SSE server, provide `BENCHMARK_HERMES_ROOT` and optional `BENCHMARK_HERMES_PYTHON` to that test. No provider credential is needed: the test uses a loopback server and a synthetic local token. A real semantic qualification on the approved independent judge belongs to E.

Private first-failure, successive tests and native-reader receipts are retained in the local D3 evidence directory. No private scenario text or credentials are in these public examples.
