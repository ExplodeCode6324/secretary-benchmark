# Repeated evaluations and frozen references

From a recursive clean checkout with Node 22.19+, npm, Python 3, Git and PostgreSQL 18 server tools on PATH, install with `npm ci`. The following examples use local fixture workers and judges. They require no API credentials. Run from the repository root as an ordinary user.

## Run one configured evaluation

```sh
npm run benchmark -- evaluate --config examples/experiment.json
```

This public Secretary fixture handles six events and three questions in one continuous process. Its prospective policy asks whether every planned question executed. Its success or failure on answer facts is reported separately. The command prints the JSON and Markdown paths under `.local/benchmark/experiments/public-handover-fixture/reports/`. To exercise two fresh scripted positive controls instead, run:

```sh
npm run benchmark -- evaluate --config examples/experiment-control.json
```

Expect two executed and graded C04-resident questions in total. Open the two child verdicts in the printed Markdown. The final experiment status measures execution and grading completion. A measured wrong answer can have a complete execution.

## Configure a read-only reference and negative control

Use a new private directory, named `.local/control-example` below. Export the first positive repeat once. The portable bundle contains private scoring material. Keep the raw directory private.

```sh
mkdir -p .local/control-example
RUN=$(node -p "require('./.local/benchmark/experiments/public-control/reports/report.json').slots[0].run")
npm run benchmark -- export-run --run "$RUN" --output .local/control-example/reference
node --input-type=module <<'JS'
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const base = '.local/control-example/';
const child = JSON.parse(fs.readFileSync('examples/experiment-control-input.json'));
child.target = 'scripted-bad';
const sha256 = createHash('sha256').update(fs.readFileSync(base+'reference/bundle.json')).digest('hex');
const plan = {kind:'experiment',version:1,id:'public-negative-reference',child:'child.json',repeats:2,
  references:[{name:'positive',path:'reference',sha256}]};
fs.writeFileSync(base+'child.json',JSON.stringify(child),{flag:'wx',mode:0o600});
fs.writeFileSync(base+'experiment.json',JSON.stringify(plan),{flag:'wx',mode:0o600});
JS
```

The next command owns both evaluations, both original grades and the comparative report.

```sh
npm run benchmark -- evaluate --config .local/control-example/experiment.json
```

Expect two independent wrong-answer verdicts and a descriptive comparison to the exported positive verdict. JSON includes planned/executed/graded coverage, per-question outcomes, available role usage, receipt-backed costs, target latency and compatibility reasons. For measured costs, cash and list price have separate units and missing supplier fields stay unknown. Unavailable identity or rubric fields leave older bundles eligible for descriptive comparison only.

Reissue the same command to display a closed measurement. To rebuild the same report in a fresh directory with both endpoints disabled, use:

```sh
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- report --experiment public-negative-reference --output .local/control-example/replay
cmp .local/benchmark/experiments/public-negative-reference/reports/report.json .local/control-example/replay/report.json
cmp .local/benchmark/experiments/public-negative-reference/reports/report.md .local/control-example/replay/report.md
```

To grade a frozen reference again without its target, supply the reference name and a new diagnostic directory. The diagnostic links the original bundle, new grade and original digest. Its private copy can change. The imported bundle and the original parent report remain available for replay. Use the measured child's original harness and any required judge approval. The fixture example can run offline.

```sh
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- regrade --experiment public-negative-reference --reference positive --output .local/control-example/diagnostic
```

## Freeze, interruption and qualification

- A version-1 parent chooses a singleton child file, a unique experiment id, a repeat count (default one; maximum 1,000), optional named digest-bound references and an optional policy. Paths are relative to the parent file. The two control examples use the historical C04 rubric. The three-question example uses the atomic-fact rubric. Give new work a new experiment id. Existing single-run configs and their original report format remain supported.
- `npm run benchmark -- freeze --config PATH` prints ordered child identities, independent per-repeat caps, aggregate work/judge caps and the parent digest. A live parent requires `--approval DIGEST` for that complete freeze. Its child profiles retain existing credentials, calibrated reader, deployment exclusions, qualified matching smoke and underlying wire/cost limits. Never use a deployed Secretary instance. Each repeat starts fresh, seals its answers, and completes its own qualification and grading. Wrong answers count. Quota, failed qualification, contradictory service identity and unclassified faults stop subsequent admissions.
- Reissuing the identical configuration can finish the original sealed child through supported recovery and start previously unstarted slots after a controller interruption. It records the time gap. A dispatched target is never replaced within that parent. If recovery finds that the original target process group has yet to exit, the parent reports `AWAITING_CHILD_RECOVERY` with reason `OWNED_TARGET_EXIT_PENDING`. It holds the slot and starts no sibling. After the group exits, reissue the parent, or use its printed `recover-run --run UUID --stop-only true` command to seal the acknowledged prefix first. An unresolved original request still follows the reconciliation rule below. With the default `resumeAfterReconciliation: false`, an uncertain send closes the parent and leaves later repeats unstarted. To verify the original child has stopped and seal its acknowledged prefix after the owned target exits, run `npm run benchmark -- recover-run --run UUID --stop-only true` using the affected slot’s `run` from the parent JSON report. The parent keeps its original measurements and remains closed. Unknown effects retain their original identities and evidence. Set `resumeAfterReconciliation: true` **before freezing** to permit previously unstarted repeats after an eligible unsettled request. The original child must have a matching local and shared-account reservation. If the child has not recorded a verified stop, the parent returns `AWAITING_CHILD_RECOVERY` with its held attempt IDs and the frozen unstarted run IDs. After the owned target exits, use the supplied `npm run benchmark -- recover-run --run UUID --stop-only true` command. This checks ownership and seals the acknowledged prefix and stop evidence without grading. Reissue the parent to obtain the reconciliation report. The partial report remains under `pending/<repeat>/`. Apply the [operator's reconcile-call procedure](operator.md) to each original attempt and run the identical parent again. The parent verifies both account and original local receipts, keeps the first outcome, then advances in frozen order. Native work-broker sends without the shared reservation have no eligible reconciliation in this version. Their condition stops. A new higher ceiling, retry or post-hoc repeat requires its own prospective decision.
- Policy thresholds support `executionCoverage` and `gradingCoverage`, required-fact hits, correction-specific required hits/contradictions (supply the frozen `questionIds`), target latency and separately measured workload-side cash or list-price USD. All thresholds declare an operator, decimal-string threshold, unit, reducer and decimal-string minimum coverage. The public example shows the exact schema. Ratios accept `every-repeat` and `pooled`. Scalar milliseconds and USD use `every-repeat`. Results also expose unsupported intent/authority evidence in this factual case. Per-rule scope, original denominators and missing values determine each judgement. Threshold qualification concerns only that explicitly selected policy.
- Identical rules and verified comparable measurements can pool counts. Roles with matching returned aliases, matching work and judge catalogues, common fresh parent, and all other required fields aligned may form `SAME_PARENT_RELEASE_UNVERIFIED`. The prospective policy must explicitly opt in via `allowSameParentReleaseUnverified` to pool that stratum. Previously measured imports stay retrospective. Unknown serving versions, unclassified fields, different capacities and different native boundaries limit attribution.
- Compare outputs list individual field differences and the strongest applicable action. Presentation-only changes can rerender. A changed judge, prompt or rubric directs regrading compatible saved traces. A changed Secretary revision directs remeasurement of the affected histories. New tasks, model release/settings, tools, resource conditions or memory boundaries define a new group. Missing evidence permits side-by-side reference only. These recommendations do not dispatch new work. Export, archive and cleanup of a child use its printed run UUID and the existing [operator commands](operator.md).

Fresh run IDs, clocks and measured durations vary. Compare stable fixture counts and decisions across new runs. Byte-for-byte reproduction applies to the **same sealed run**. Raw reports, traces, oracle references and withheld controls must stay in the designated private evidence location.

## Configure a cost or correction threshold

Run `npm run benchmark -- evaluate --config examples/experiment-cost.json` from the repository root. This example sets a one-cent cash threshold and selects the correction at question `cedar-current`. Open `.local/benchmark/experiments/public-cost-fixture/reports/report.json` and inspect `qualification.thresholds`. A fixture supplies no provider cash receipt, so the cash rule returns `INSUFFICIENT_EVIDENCE` and its evidence value is `null`. A settled provider receipt explicitly reporting numeric zero can establish zero cash. The correction is a separate rule with its own numerator and denominator.

| Metric identifier | Unit | Source |
| --- | --- | --- |
| `requiredHit` | `ratio` | Satisfied required facts / scored required facts, including deterministic blank misses |
| `correctionRequiredHit` | `ratio` | Required-hit rate within the specified correction questions |
| `correctionContradiction` | `ratio` | Contradicted reference groups / evaluated groups on those questions |
| `executionCoverage` | `ratio` | Executed questions / planned questions |
| `gradingCoverage` | `ratio` | Graded questions / planned questions |
| `targetLatencyMs` | `ms` | Sealed target execution duration |
| `targetCashUSD` | `USD` | Total supplier-reported workload cash debits |
| `targetListPriceUSD` | `USD` | Total recorded workload list-price equivalent |
| `intentContinuity`, `authorityEffects` | `ratio` | Currently `UNSUPPORTED` on this factual case |

Use one of `<`, `<=`, `=`, `>=`, `>`. Write thresholds and minimum coverage as nonnegative decimal **strings**, using a leading zero for a fraction. Ratio and minimum-coverage values span zero through one. `questionIds` is required for both correction metrics. It must be a non-empty list of unique IDs in the child timeline. The public atomic handover IDs are `cedar-initial`, `cedar-current` and `mint-payment`. Scalar metrics require `every-repeat`. A question subset is meaningful only for a ratio. With insufficient coverage or a missing cost receipt, the measured value can be unknown even if three answers were graded. An `every-repeat` threshold fails as soon as one eligible measured repeat violates it, even when a later slot never started. It passes only when every planned repeat has sufficient evidence and passes. With no measured counterexample, missing evidence leaves the threshold insufficient. A serving identity contradiction invalidates the measurement.

A parent using a shared account freezes its private directory identity. Resume with the original account. An experiment awaiting eligible per-request reconciliation supports dual-disabled `report --experiment ID --output NEW_DIR` against its sealed partial result.


## Rehearse pooled and incomplete measurements

On a clean checkout, create three ordinary configs from the public handover case. Each uses the local echo worker and fixture judge.

```sh
mkdir -p .local
node examples/prepare-policy-fixtures.mjs .local/policy-fixtures
npm run benchmark -- evaluate --config .local/policy-fixtures/pooled.json
npm run benchmark -- evaluate --config .local/policy-fixtures/blank.json
npm run benchmark -- evaluate --config .local/policy-fixtures/wrong.json
```

Open the JSON paths printed by `evaluate`. Compare the following stable fields. A fresh measurement has its own run IDs and timings.

| Config | Child evidence | Expected policy result |
| --- | --- | --- |
| `pooled` | Two independent repeats each hit 3/4 required facts | `qualification.thresholds[0].pooled` is 6/8. The 0.75 threshold passes. |
| `blank` | The first question receives a blank. The other two answers contribute two hits. | The first verdict is `MISSING`. The required-hit evidence is 2/4 and the 0.9 threshold fails. |
| `wrong` | The same first question receives an unrelated answer. | The first verdict is `FAIL`. The required-hit evidence is again 2/4 and the 0.9 threshold fails. |

The pooled example uses the scripted-fixture stratum. An imported earlier repeat stays retrospective and contributes zero units to that parent’s pooled result. The following public regression launches the normal operator CLI, interrupts it after specific event acknowledgements, and reads the resulting sealed reports.

```sh
node --import tsx --test --test-name-pattern='sealed partial CLI coverage' test_case/offline/benchmark/operator-experiment.test.ts
```

The singleton fixtures execute and grade 2/3 and 0/3 questions. Both fail the predeclared full-coverage rules. The two-repeat fixture seals 2/3 in its first slot and leaves the second unstarted. Each `every-repeat` rule fails on the first slot, and the experiment’s policy qualification is `FAIL`. The second slot retains `NOT_STARTED` and a `null` evidence value.


### Replay of closed experiments

New parents freeze report version 2. Their closure seals the original JSON and Markdown together with the parent freeze and slot receipt digest. The offline `report --experiment ID` command verifies the evidence and restores those bytes, including the original qualification. A different prospective policy or reducer requires a fresh parent.

Finish any open experiment created with an older report format in the checkout that originally froze it. A newer checkout will reject that experiment ID when its freeze differs.

For unversioned closures, replay verifies the child manifest and reconstructs the historical result using its frozen renderer and policy implementation. The supported report families include `c2ce66f` (original coverage rules), `ce8a410` (sealed coverage and scored blanks) and `68e1a24` (a measured every-repeat counterexample survives an unstarted slot). Existing original report files must match the reconstruction before export. An unrecognized or mixed implementation, a required missing producer, or mismatched report bytes stops replay. Preserve that bundle and use its original verified checkout to inspect its report.
