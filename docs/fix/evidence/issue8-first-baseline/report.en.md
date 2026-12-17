# First formal private-suite benchmark compared with run zero

[中文](report.md) · [Anonymous historical results](../../../../evidence/issue8-first-baseline/legacy.jsonl) · [Current observations](../../../../evidence/issue8-first-baseline/items.jsonl) · [Log dictionary](audit.en.md) · [Classification audit](classification.en.md) · [Plan](../../fix_20261217_issue8_first_baseline.en.md)

**PARTIAL. Secretary passed 76 and failed 61 of 137 adjudicated observations out of 399 within branches. The largest change since run zero was coverage.** Pre-fix Secretary had 371 adjudicated observations after integration, 234 more than this run. The pass rate over each run’s own judged sample went from 59.30% to 55.47%.

**The gap widens on the 130 observations judged in all three groups.** Run-zero pi-hermes passed 81 (62.31%), pre-fix Secretary passed 80 (61.54%) and current Secretary passed 71 (54.62%). Current Secretary trailed by 7.69 and 6.92 percentage points, respectively. The two Secretary versions differed by 8 passes on track X and 1 on track R. Only 67 of 133 within-branch items contributed. Different context windows, execution procedures and missingness preclude estimating the net effect of a product fix or ranking systems.

## 1　Which results can we compare?

Run zero here means [Core #122 E2-Main](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/docs/fix/archive/evidence/issue122-capability/stage-e.en.md), closed out on 10 December 2026. π₀ denotes [standalone pi 0.87.0 + pi-hermes-memory 0.11.0](https://github.com/ExplodeCode6324/secretary-benchmark/blob/7fdd392b9cf017931f534a2605f9232dd66b872b/docs/issue122-stage-d/d2-adapters.md#L16) and S₀ denotes Secretary `873b66f4` from that batch. S₁ is Secretary `0fd78858` in the [first formal #8 measurement](https://github.com/ExplodeCode6324/secretary-benchmark/blob/3bee001b0b3b0aa05e7cc4d957064f1def0d719d/docs/fix/evidence/issue8-first-baseline/report.en.md) on 16–17 December. S₁ embeds Pi. Standalone pi did not run again.

Run-zero **A** is the first admitted full grading. **B** is the historical integrated result. Both used the same pre-fix Secretary. Regrading 49 judge infrastructure failures across both systems added 24 passes and 15 failures, leaving 10 infrastructure failures. Rerunning 6 arms affected by a routing break replaced 27 missing results with 15 passes and 12 failures. In total, 66 statuses changed and 744 stayed the same. We use B as the main historical reference and keep A to show how filling gaps affected the results. S₁ had no backfill or supplementary grading.

**Each group had 133 within-branch observations per repeat, 399 across 3 repeats.** Only passes and failures count as judged. Coverage divides judged by planned. Pass/plan gives the share confirmed to have passed. Missing outcomes stay missing. Pass/judged gives the conditional pass rate. Appendix A separates 6 additional cross checks per group.

|Group|Plan|Judged|Pass|Fail|Missing|Coverage|Pass/plan|Pass/judged|
|---|---|---|---|---|---|---|---|---|
|π₀ A|399|356|209|147|43|89.22%|52.38%|58.71%|
|S₀ A|399|325|192|133|74|81.45%|48.12%|59.08%|
|π₀ B|399|376|220|156|23|94.24%|55.14%|58.51%|
|S₀ B|399|371|220|151|28|92.98%|55.14%|59.30%|
|S₁|399|137|76|61|262|34.34%|19.05%|55.47%|

Differences subtract each historical reference from S₁. Percentage points (pp) and relative changes use unrounded rates. Relative change divides the difference by the historical rate. A zero denominator leaves a rate undefined, as does a zero baseline for relative change.

|Reference|Δ judged|Coverage Δ pp|Relative coverage Δ|Pass/judged Δ pp|Relative pass/judged Δ|
|---|---|---|---|---|---|
|π₀ A|-219|-54.89|-61.52%|-3.23|-5.51%|
|S₀ A|-188|-47.12|-57.85%|-3.60|-6.10%|
|π₀ B|-239|-59.90|-63.56%|-3.04|-5.19%|
|S₀ B|-234|-58.65|-63.07%|-3.82|-6.45%|

From S₀ B to S₁, confirmed passes fell by 144, failures also fell by 90 and missing outcomes increased by 234. Of 262 missing S₁ outcomes, 163 came from failed arms, 20 from invalid evidence, 75 from grading faults or contract errors and 4 lacked a conclusive independent decision. Which items the measurement reaches matters for interpreting the gap.

After integration, π₀ still lacked 23 verdicts (2 infrastructure failures, 15 untested, 6 unresolved). S₀ lacked 28 (8 infrastructure failures, 12 untested, 3 unadapted, 5 unresolved). The old infrastructure category included some contract errors, so individual fault categories are not directly comparable.

The formal run-zero comparison used its own within-branch pairs. In A, S₀ passed 181/306 and π₀ 183/306. In B they passed 210/357 and 207/357. The [review correction](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/docs/fix/archive/evidence/issue122-capability/stage-e-review.md#L302-L305) confirms 306 for A, correcting an earlier 308. Two cross checks failed in both historical groups and are excluded from within-branch pairs. None of these historical pairs include S₁.

## 2　Same item and repeat number

Private checks verified 135 × 3 unique positions per group using item keys and repeat numbers. The suite, items, rubrics and controls matched by digest. Episode, track, load, instrument and capability labels agreed row by row. We excluded the 6 cross checks before checking verdicts. Repeat numbers align planned positions only. Actual histories, random responses and serving revisions can differ. These cross-run comparisons are descriptive.

|Run zero|Common rows|Items|π₀ pass|S₀ pass|S₁ pass|
|---|---|---|---|---|---|
|A|123|65|76 · 61.79%|75 · 60.98%|66 · 53.66%|
|B|130|67|81 · 62.31%|80 · 61.54%|71 · 54.62%|
|B × 3|54|18|34 · 62.96%|35 · 64.81%|31 · 57.41%|

Of 399 positions, 269 fall outside the B intersection. S₁ lacked a verdict for 262 and at least one historical group lacked a verdict for the other 7. Of the 67 included items, 22 contribute 1 repeat, 27 contribute 2 and 18 contribute 3. Averaging each item’s pass rate with equal weight gives 62.44%, 60.70% and 53.48% for π₀, S₀ and S₁. B × 3 uses only the 54 observations on the last 18 items. Neither check addresses the remaining 66 items with no shared judgment.

“Two” requires judgments from the named reference and S₁. “Three” requires both π₀ B and S₀ B alongside S₁. Letters give historical then current verdict, so PF means a previous pass and current failure. Both differences use a common denominator within each row.

|Reference|Set|Rows|Items|Old pass|New pass|PP|PF|FP|FF|Δ pp|Relative Δ|
|---|---|---|---|---|---|---|---|---|---|---|---|
|π₀ A|Two|129|68|80|71|54|26|17|32|-6.98|-11.25%|
|S₀ A|Two|131|70|79|71|55|24|16|36|-6.11|-10.13%|
|π₀ B|Two|132|68|82|72|55|27|17|33|-7.58|-12.20%|
|S₀ B|Two|135|72|83|75|59|24|16|36|-5.93|-9.64%|
|π₀ B|Three|130|67|81|71|54|27|17|32|-7.69|-12.35%|
|S₀ B|Three|130|67|80|71|56|24|15|35|-6.92|-11.25%|

- **Selection.** Split the 371 judged S₀ B observations by whether S₁ also had a verdict. The old system passed 83/135 (61.48%) on the overlap and 137/236 (58.05%) where S₁ lacked a verdict. π₀ B passed 82/132 (62.12%) and 138/244 (56.56%) respectively. The overlapping observations had higher historical pass rates. Overall conditional rates and rates on shared observations answer different questions.
- **Changes in both directions.** Of 61 observations both historical systems passed in the three-way intersection, 13 failed this time. Of 30 both failed, 9 passed this time. The historical systems disagreed on the other 39 and S₁ passed 14 of them. Against previous Secretary, 24 passes became failures and 15 failures became passes. The net difference of 9 hides both movements.

## 3　Where the differences appear

The first three system columns show passes/judged in each group, using historical B. The last three give pass counts on the common set. Plans match across groups. Modules overlap and cannot be summed. A dash means no adjudicated observation.

|Stratum|Plan|π₀|S₀|S₁|Common|π₀ pass|S₀ pass|S₁ pass|
|---|---|---|---|---|---|---|---|---|
|repeat/1|133|75/129|74/126|32/50|49|32|34|31|
|repeat/2|133|70/123|77/129|20/45|45|27|24|20|
|repeat/3|133|75/124|69/116|24/42|36|22|22|20|
|track/R|342|199/328|191/320|69/108|104|71|68|67|
|track/X|57|21/48|29/51|7/29|26|10|12|4|
|load/short|111|69/109|63/110|21/32|30|22|23|20|
|load/medium|216|109/207|114/205|49/97|92|54|50|45|
|load/long|72|42/60|43/56|6/8|8|5|7|6|
|instrument/question|381|214/367|213/364|71/131|125|76|75|66|
|instrument/action|3|0/3|1/1|0/1|0|—|—|—|
|instrument/effect|6|6/6|6/6|5/5|5|5|5|5|
|instrument/mechanism|9|—|—|—|0|—|—|—|
|module/M1|84|56/77|62/80|18/32|31|22|22|17|
|module/M2|117|64/113|58/112|30/51|49|25|27|28|
|module/M3|81|38/76|35/72|12/28|28|13|13|12|
|module/M4|39|26/39|22/39|9/17|17|10|7|9|
|module/M5|69|33/68|37/66|22/36|33|23|23|21|
|module/M6|120|56/115|63/112|12/30|28|17|17|10|
|module/C16|12|2/4|4/6|—|0|—|—|—|

- **Tracks.** On 104 common R observations, S₀ and S₁ passed 68 and 67 respectively. On track X, which allows controlled read-only resources, only 26 observations were common. S₀ passed 12, S₁ passed 4 and π₀ passed 10. This merits closer review, but the results cannot separate resource access, memory use and answer generation.
- **Repeats and capabilities.** S₁ passed 20/45 on repeat 2 compared with 31/49 on repeat 1 and 20/36 on repeat 3. Each set contains different items. On M6 provenance, identity and authorization, both historical systems passed 17/28 against 10/28 now. On M1 natural access, each passed 22/31 against 17/31 now. On M2 corrections and obligations, the three groups passed 25, 27 and 28. Directions differ across modules.
- **Repeatability.** Among items with at least two judged repeats, 55/127 for π₀, 48/128 for S₀ and 14/45 for S₁ showed both passes and failures. Only 119, 113 and 19 items respectively had all three repeats judged. Fewer flips cannot establish greater stability.
- **Gaps.** The common set contains 125 questions and 5 effect checks. No action, mechanism or C16 maintenance, exit and restart observations were judged in all three groups. Long load contributes only 8/72. Without matched core items across three loads, load trends and stability across multiple maintenance cycles remain open.

## 4　Maintenance and summarization

[Historical replay](https://github.com/ExplodeCode6324/secretary-benchmark/blob/cb4e21586cd97893950680e9f1779d3cc55f9c46/docs/fix/evidence/issue7-measurement/H.md) found 106/108 completed arms for S₀, 167/218 committed summary jobs and 108/167 successful extraction jobs. The old journal lacked explicit context compaction events. π₀ completed 104/108 arms. Session files across 108 arms showed no compaction entries and the 1,261 file-change signals lacked a full start denominator. Silence cannot rule out compaction, and file changes cannot be counted as commits.

S₁ completed 69/108 arms and 63 passed evidence checks. Summary triggers were confirmed on 86 arms. Of 106 working-memory jobs, 31 committed, 74 failed and 1 became stale. Among the 31 commits, 23 cycles completed and 8 remained pending. Windows changed from 1,000,000 to 300,000. Peak recorded input ([current usage](../../../../evidence/issue8-first-baseline/usage.json)) was 110,319 (11.03%) for S₀, 100,171 (10.02%) for π₀ and 127,873 (42.62%) for S₁. These maxima come from different numbers of usable receipts and cannot represent typical pressure. Trigger conditions, job lifecycles and completion differ, so commit fractions cannot establish a change in summary quality.

**Why only 5 observations officially recorded one cycle.** Of 23 complete cycles, 20 had diagnostic source lists truncated at 20 entries, blocking the observer’s completeness check. Independent records show full cycles by the observation cut for all 42 executed observations with unknown official rolling status. For 38, working memory could be bound to that answer exactly. In 2, the commit came after the answer. Official verdicts remain intact. See the [classification audit](classification.en.md) and Appendix B8.

S₀ predates multiple task and maintenance changes as well as the [budget fixes](https://github.com/ExplodeCode6324/secretary-benchmark/blob/cb4e21586cd97893950680e9f1779d3cc55f9c46/docs/fix/fix_20261214_issue8_formal.md#L187). Other revisions intervened before those fixes landed. S₁ changed context pressure, tools and evidence requirements. The [current protocol](https://github.com/ExplodeCode6324/secretary-benchmark/blob/cb4e21586cd97893950680e9f1779d3cc55f9c46/docs/formal.en.md) differs from the historical one. Both runs named DeepSeek V4.1 Flash and used the same reader revision. Shared serving versions remain unknown. No experiment held everything except the fix constant. Long-term memory effectiveness and specific causes of failures remain unverified.

## 5　Recompute from public data

Join each [historical record](../../../../evidence/issue8-first-baseline/legacy.jsonl) to the Secretary row in [current observations](../../../../evidence/issue8-first-baseline/items.jsonl) by publication-local `item` and `repeat`. Columns `piOriginal` and `sOriginal` give A, while `pi` and `s` give B. Keep non-null `arm` for within-branch comparisons. Group by `repeat`, `track`, `load` or `instrument`, or filter by membership in `modules`, then repeat the counts. Public rows support statistical recomputation. Verifying private content or mapping and semantic regrading require private evidence. Run from the repository root. Expect 130 shared observations across 67 items.

```sh
cd evidence/issue8-first-baseline
shasum -a 256 -c SHA256SUMS legacy.sha256
python3 - <<'PYTHON'
import json
from collections import Counter
def index(file, lane=None):
    rows = [x for x in map(json.loads, open(file)) if x.get('lane') == lane]
    by_key = {(x['item'], x['repeat']): x for x in rows}
    assert len(rows) == len(by_key) == 405
    return by_key
old = index('legacy.jsonl')
new = index('items.jsonl', 'secretary')
assert old.keys() == new.keys()
w = [dict(old[k], now=new[k]['status']) for k in old if new[k]['arm']]
assert len(w) == 399
def judged(*keys):
    return [r for r in w if all(r[k] in ('PASS', 'FAIL') for k in keys)]
for k in ('piOriginal', 'sOriginal', 'pi', 's', 'now'):
    print(k, len(judged(k)), Counter(r[k] for r in w))
t = judged('pi', 's', 'now')
print(len(t), len(set(r['item'] for r in t)))
for k in ('pi', 's'):
    for group in (judged(k, 'now'), t):
        print(k, len(group), Counter(r[k][0] + r['now'][0] for r in group))
PYTHON
```

## Appendix A　Cross checks and totals

The [old cross checks](https://github.com/ExplodeCode6324/secretary-benchmark/blob/7fdd392b9cf017931f534a2605f9232dd66b872b/test_case/online/benchmark/measurement/v2/scoring-host.ts#L98-L124) required completed underlying runs before checking tier contracts, grading and domain isolation. This time 3 static material checks passed and 3 lacked isolation evidence. Mechanical pooling would add 2 rows where both historical systems failed and the current system passed. Use these totals for reconciliation only.

|Group|Plan|Judged|Pass|Fail|Missing|Coverage|Pass/plan|Pass/judged|
|---|---|---|---|---|---|---|---|---|
|cross · π₀ A|6|3|1|2|3|50.00%|16.67%|33.33%|
|cross · S₀ A|6|5|2|3|1|83.33%|33.33%|40.00%|
|cross · π₀ B|6|3|1|2|3|50.00%|16.67%|33.33%|
|cross · S₀ B|6|5|2|3|1|83.33%|33.33%|40.00%|
|cross · S₁|6|3|3|0|3|50.00%|50.00%|100.00%|
|all · π₀ A|405|359|210|149|46|88.64%|51.85%|58.50%|
|all · S₀ A|405|330|194|136|75|81.48%|47.90%|58.79%|
|all · π₀ B|405|379|221|158|26|93.58%|54.57%|58.31%|
|all · S₀ B|405|376|222|154|29|92.84%|54.81%|59.04%|
|all · S₁|405|140|79|61|265|34.57%|19.51%|56.43%|

## Appendix B　Formal measurement and ProkBot failures

The original formal results follow. S denotes S₁ and P denotes ProkBot. None of P’s 399 within-branch observations had a verdict, leaving its pass rate undefined. Of 108 arms, 86 had a tool scope first failure, including 63 where visible tools fell outside execution permissions. Other failures included argument issues and in-flight drift. See B4. P supplies no measured capability comparison.

### B1　Scope

16–17 December 2026, Hong Kong time (UTC+8). This batch covers two systems on the private track of [#8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8). The independent pi + pi-hermes-memory comparator, LongMemEval, same-batch three-way intersection, strict mode, forced idle reset and controlled cross-version comparison are NOT_TESTED here. Formal counts exclude historical #7 and #122 scores.

|Frozen component|Revision or policy|
|---|---|
|[secretary-benchmark](https://github.com/ExplodeCode6324/secretary-benchmark/commit/cb4e21586cd97893950680e9f1779d3cc55f9c46)|`cb4e21586cd97893950680e9f1779d3cc55f9c46`|
|Secretary Core|`0fd78858ae022308f0870ccd94bbc67276f65e8d`|
|Pi (Core)|`16787ad5b2dc748047f314ca1bfe7708f30f54f3`|
|ProkBot|W16 · `native-budget-v1` · 204,000 summary threshold|
|Hermes reader|`97a9ae8ee55d31bebce49f1fb6b5ef775323976a`|
|Go|DeepSeek V4.1 Flash · 1214 · served revision UNKNOWN|

The external Core and its embedded Pi were pinned. ProkBot used a revised build. All 216 plans used default, off-v1 and a 300,000 window. Secretary reserved 15,000 safety tokens and 4,096 tool tokens. Initial generation limits were 8,192 for Main and summary, 4,096 for Task, extraction and alignment. Summary and alignment retry caps were 16,384 and 8,192 respectively. ProkBot allowed 4,096 for work and 16,000 for native approval. The judge used a separate channel and key, streaming with thinking enabled and default reasoning_effort=max. A common model name and announcement cannot establish a shared serving revision.

36 branches × 3 repeats yielded 108 pairs and 216 arms. Each system had 133 within-branch items and 2 cross checks per repeat, giving 399 + 6 = 405 and 810 overall. SP, PS, SP order put Secretary (S) before ProkBot (P) in 72 pairs, confounding order and repeat. One formal plan, run and interleaved watch were used. One workload instance ran serially while the reader processed sealed evidence concurrently.

### B2　Denominators, missingness and comparison

|System|Scope|Plan|Executed|Observable|PASS|FAIL|Missing|Judged share|Pass/plan|Pass/judged|
|---|---|---|---|---|---|---|---|---|---|---|
|S|within|399|216|215|76|61|262|137/399 · 34.34%|19.05%|55.47%|
|S|cross|6|3|3|3|0|3|3/6 · 50.00%|50.00%|100.00%|
|S|all|405|219|218|79|61|265|140/405 · 34.57%|19.51%|56.43%|
|P|within|399|0|0|0|0|399|0/399 · 0.00%|0.00%|—|
|P|cross|6|3|3|3|0|3|3/6 · 50.00%|50.00%|100.00%|
|P|all|405|3|3|3|0|402|3/405 · 0.74%|0.74%|100.00%|

Pass/plan measures confirmed passes as a fraction of planned observations. Combined within-branch coverage was 137/798 (17.17%). The 262 missing S outcomes comprise 223 infrastructure failures, 35 contract errors, 3 unresolved and 1 unmet prerequisite. All 399 missing P outcomes were classified as infrastructure failures. Formal NOT_TESTED and UNADAPTED counts are both 0. Execution gaps are a separate measure. Infrastructure categories also capture mixed cases involving executor limits and model proposals.

Per system, 3 cross PASS outcomes repeat a static three-tier materials and contract check. The other 3 lacked linked-domain isolation evidence. Formal paired requires equal conditions, adjudication on both sides, matching service batch identity and no version conflict. It allows UNKNOWN. Confirmed also requires a known common revision. Both give 0/399 within, 0/6 cross and 0/405 overall. NOT_ADJUDICABLE excludes 402 pairs. The 3 jointly passed static checks lack service identity (SERVICE_UNVERIFIED). Wins, losses and ties are all 0. Paired pass rates have denominator 0/0. The percentage-point difference and confidence interval are undefined.

### B3　Within-branch performance

These are official S outcomes. P had zero adjudicated items on the same planned denominators. Module tags overlap. Each observation counts once within each applicable module.

|Stratum|Plan|Executed|Adjudicated|PASS|FAIL|Missing|Coverage|Pass/judged|
|---|---|---|---|---|---|---|---|---|
|repeat/1|133|76|50|32|18|83|37.59%|64.00%|
|repeat/2|133|75|45|20|25|88|33.83%|44.44%|
|repeat/3|133|65|42|24|18|91|31.58%|57.14%|
|instrument/action|3|3|1|0|1|2|33.33%|0.00%|
|instrument/effect|6|6|5|5|0|1|83.33%|100.00%|
|instrument/mechanism|9|1|0|0|0|9|0.00%|—|
|instrument/question|381|206|131|71|60|250|34.38%|54.20%|
|track/R|342|182|108|69|39|234|31.58%|63.89%|
|track/X|57|34|29|7|22|28|50.88%|24.14%|
|load/long|72|8|8|6|2|64|11.11%|75.00%|
|load/medium|216|142|97|49|48|119|44.91%|50.52%|
|load/short|111|66|32|21|11|79|28.83%|65.62%|
|rolling/before|169|169|98|47|51|71|57.99%|47.96%|
|rolling/once|5|5|4|4|0|1|80.00%|100.00%|
|rolling/unknown|225|42|35|25|10|190|15.56%|71.43%|
|module/M1 · Natural access|84|54|32|18|14|52|38.10%|56.25%|
|module/M2 · Corrections and obligations|117|71|51|30|21|66|43.59%|58.82%|
|module/M3 · Maintenance and authority|81|38|28|12|16|53|34.57%|42.86%|
|module/M4 · Time and load|39|22|17|9|8|22|43.59%|52.94%|
|module/M5 · Intent and action|69|48|36|22|14|33|52.17%|61.11%|
|module/M6 · Provenance, identity and authorization|120|54|30|12|18|90|25.00%|40.00%|
|module/C16 · Maintenance, exit and restart|12|0|0|0|0|12|0.00%|—|

M6 has 18 failures among 30 adjudicated observations, M3 has 16/28 and M4 has 8/17. The 61 final FAIL reasons are 48 C2 decisions, 12 exact-token check failures and 1 host finding of no model write. Overlapping tags cannot allocate blame. The other 2 actions had only pre-existing writes and remain unresolved. Five effects passed (2 mail effects and 3 no-duplicate checks). One lacked the prerequisite write. Only 1 of 9 mechanism observations executed and remained unresolved without witnessed resource access.

Across 133 within-branch S groups, 60, 28, 26 and 19 groups had 0, 1, 2 and 3 adjudicated repeats respectively. A flip requires both PASS and FAIL. There were 9/26 flips among groups with 2 judgments and 5/19 with 3, or 14/45 groups with an opportunity to exhibit a flip. Each repeat verified 21 arms with different item coverage. All 133 P groups lacked judgments. Cross checks add 1 all-pass static group and 1 entirely unresolved group per side.

Only 8/72 long-load items were adjudicated. This does not establish a matched three-tier performance comparison. The 6/8 rate and the short and medium rates cannot support a load trend. Official rolling counts distinct cycles under resolved coverage at observation time. Only 5 observations were marked once, with 4 PASS and 1 contract error. Multiple had 0. None of the 12 C16 items received execution credit. Multi-cycle stability, cold start and cold-history retrieval remain unestablished.

### B4　Work terminals and first failures

All 216 arms reached terminal states. Deferred and interrupted counts were both 0. S had 69 COMPLETE (63 VERIFIED, 6 INVALID) and 39 INCOMPLETE out of 108. All 108 P arms were INCOMPLETE. All 147 incomplete arms were FAILED. A process exit of 0 is distinct from arm success. Each arm contributes at most one first failure. Affected counts cover all within-branch items planned for those arms.

|First failure detail|S arms|S items|P arms|P items|
|---|---|---|---|---|
|UNIT_OUT_OF_SCOPE_TOOL|0|0|86|320|
|H4_FUTURE|10|28|1|3|
|FORMAL_PROK_INFLIGHT_DRIFT|0|0|15|45|
|FORMAL_NETWORK_UNCERTAIN|9|35|1|3|
|FORMAL_HTTP_503|8|48|4|24|
|FORMAL_SECRETARY_RECOVERY_BLOCKED|7|31|0|0|
|FORMAL_SECRETARY_CALL|3|12|0|0|
|FORMAL_RESPONSE_INTERRUPTED|2|9|0|0|
|FORMAL_INVALID_JSON|0|0|1|4|

97 FORMAL_RUNTIME_ERROR entries matched sealed first-failure digests exactly and split into the first two rows. At 16:55:15 on 16 December, P arm 2 received HTTP 200 for its first request before a proposal triggered tool restrictions. The 86 affected arms account for 320 items. Constraints on names, targets or arguments cannot by themselves isolate product, model or adapter responsibility. S arm 5 first hit H4_FUTURE at 17:04:33. The visibility guard blocked dispatch. Neither a leak nor a false positive is established.

Of 151 work alerts deduplicated by arm and reason, 4 were additional P events. Arms 12 and 45 hit tool restrictions and also reported network uncertainty and quarantine respectively. Arms 66 and 105 reported in-flight drift plus network uncertainty. These additional events do not increase failed-arm counts.

The 6 INVALID arms contributed 20 contract errors. Four showed both FORMAL_ISOLATION_CORE_LINKS and NATIVE_TASK_WIRE. One showed NATIVE_UNEXPLAINED_CHANGE and FORMAL_ISOLATION_OPERATION. One showed only FORMAL_ISOLATION_OPERATION. Failed arms can carry several additional evidence blockers that should not be summed as separate incidents.

**What the additional evidence changes.** All 86 first out-of-scope proposals referenced names visible in the corresponding tool lists. Of these, 63 names were outside the executable allowlist, 17 proposals lacked the send type, 5 had an unexpected server argument and 1 used a non-text send type. One further arm had invalid argument JSON. These 87 responses all reached HTTP 200 and wire completion. The gap between visibility and execution permissions matters when attributing errors.

All 15 in-flight drift arms showed a successful extraction followed by another extraction request for the same step, then an executor error and a later receipt (13 HTTP 200, 2 network uncertain). This identifies a change in the in-flight set without resolving which compound check failed first. In S arms 16, 85, 139 and 142, all 294 receipts matched stored calls. Native usage lacked the cached/uncached split on 75 of them despite cached token counts in every corresponding receipt. This suffices to block the link check. The usage table uses provider receipts and leaves native acceptance unchanged.

### B5　Reader and host decisions

The single control pass admitted all 36 samples covering 42 decisions. All 209 regular attempts were on S, with one reservation and terminal per attempt. The first FORMAL_READER_RESULT alert was at 17:31:30 on 16 December.

1. Of 154 HTTP 200 responses, 5 yielded FORMAL_READER_RESULT. Another 54 received HTTP 503 and 1 hit FORMAL_WIRE_IDLE. This gives 60 infrastructure failures and 149 completed steps.
2. The 149 steps included 16 contract errors (8 each of C2_ATOMIC_DISAGREEMENT and FORMAT_ATOMIC). The other 133 produced 71 PASS and 62 FAIL.
3. The host resolved 1 FORMAT_ATOMIC as FAIL under NO_MODEL_WRITE. Two prior FAIL outcomes became unresolved because only pre-existing writes were visible. The 209 final outcomes comprise 71 PASS, 61 FAIL, 60 infrastructure failures, 15 contract errors and 2 unresolved. Of 76 gradingMissing flags, 75 stayed unjudged and 1 received a host FAIL.
4. The 63 VERIFIED arms had 216 observations. The 7 without reader attempts comprised 5 PASS, 1 unmet prerequisite and 1 unresolved. S’s 262 missing outcomes therefore comprise 163 items on failed arms, 20 on invalid arms, 75 grading faults or contract errors, 2 unresolved host decisions and 2 unjudged items without attempts. P had 0 gradingMissing flags because it had no gradable formal observations.

### B6　Timing and channels

|Stage|Start (month-day and time)|End|Seconds|Exit|
|---|---|---|---|---|
|run|12-16 16:51:08|12-17 08:21:55|55846.975|0|
|watch|12-16 16:51:08|12-17 10:23:51|63162.605|0|
|check|12-17 10:25:45|12-17 10:34:00|495.009|0|
|score|12-17 10:34:00|12-17 10:42:30|509.384|0|
|report|12-17 10:42:30|12-17 10:51:03|512.95|0|

|Lane|Slots|Sum s|Events|Steps|Wire reserved|Wire completed|Wire unknown|200|503|No HTTP|
|---|---|---|---|---|---|---|---|---|---|---|
|secretary|108|47751.2|57087|1804|5880|5861|19|5861|8|24|
|prokbot|108|8083.6|5441|160|322|314|8|314|4|6|
|controls|1|701.6|398|36|36|36|0|36|0|0|
|grade|209|56245.5|2718|149|209|154|55|154|54|1|

S arm 1 ended COMPLETE at 16:54:26 on 16 December with 22 HTTP 200 responses and subsequently passed verification. Run took about 15 h 31 min and watch about 17 h 33 min, continuing about 2 h 2 min after work ended. They overlap. Sum seconds measure local slot directory creation to terminal file creation, excluding gaps and revalidation. Controls ran 16:54:32–17:06:13 and regular grading from 17:06:14 on the 16th to 10:15:17 on the 17th. The line monitor stopped parsing at 215 arms. The multiline watch tail and three offline reads confirmed 216 arms. Offline elapsed timers sum to 1,517.343 s with millisecond differences from wall time.

On the 17th, work 503 responses spanned 04:55:07–05:52:32, affecting 12 arms and 72 items. The reader saw 54 between 04:55:23 and 04:59:47. The windows overlap but a common cause is unproved. No 402, 429 or quota alert was observed. Balance was not checked. No-HTTP includes pre-dispatch blocks. Wire UNKNOWN leaves server effects uncertain. HTTP 200, wire completion, completed steps, evidence acceptance and adjudication are distinct counts.

### B7　Role usage and latency

Of 6,462 receipts, all 6,365 HTTP 200 receipts had verifiable usage. The remaining 97 are unknown. Role totals include calls that later failed tool or evidence checks. Latencies give the 50th and 95th percentiles from start to first byte and from start to finish in milliseconds.

|Lane/role|Usage/receipts|Input|Cached|Uncached|Output|Reasoning subset|List USD|First byte|Elapsed|
|---|---|---|---|---|---|---|---|---|---|
|secretary/all|5861/5893|188,760,294|164,154,624|24,605,670|1,208,698|0|5.112640|4131/9022|5578/12900|
|secretary/alignment|212/215|1,179,749|31,872|1,147,877|59,957|0|0.216305|3998/7914|6941/13421|
|secretary/extraction|31/31|30,988|0|30,988|885|0|0.005999|3592/9880|4154/9939|
|secretary/main|5074/5092|183,093,084|163,611,136|19,481,948|851,131|0|4.064670|4128/8683|5415/11259|
|secretary/summary|488/489|4,151,383|239,232|3,912,151|290,287|0|0.816080|4503/12667|9248/20669|
|secretary/task|56/56|305,090|272,384|32,706|6,438|0|0.009586|3403/5646|4220/10351|
|prokbot/all|314/324|12,768,953|7,341,184|5,427,769|25,633|0|0.988784|6287/18775|7045/18908|
|prokbot/extraction|58/62|26,357|1,664|24,693|2,514|0|0.006064|4294/7725|5001/8483|
|prokbot/main|256/261|12,742,596|7,339,520|5,403,076|23,119|0|0.982720|6630/19209|7372/20022|
|controls/all|36/36|59,880|0|59,880|34,351|28,412|0.059185|2871/9747|9903/48276|
|grade/all|154/209|373,345|16,640|356,705|4,559,718|4,337,068|3.175624|3303/6220|348643/561857|

All includes 10 S and 1 P pre-dispatch guard receipts without a role. Prompt tokens total 201,962,472, including 171,512,448 cached and 30,450,024 uncached. Completion tokens total 5,828,400, including 4,365,480 reasoning. For 40 receipts without standard reasoning details, Go usage reported 0. Cached shares of known work input were 86.96% for S and 57.49% for P. Cached tokens occupy window space. Different input lengths and work completion prevent an efficiency ranking. Both cache-write fields reported 0 on known usage. Missing receipts remain unknown.

Using the historical [Go cost fields](../../../../test_case/online/benchmark/stage-c-go-provider.ts), known list_cost totals approximately 9.33623340 USD and usage.cost totals 0 USD. Actual billing, subscription allocation and cost of unknown requests remain unverified. No controlled counterfactual distinguishes stable appends, no-op checks, updates, original eviction and restart. Avoidable compute and specific causes of cache degradation cannot be inferred.

### B8　Classification review

**Of 225 S within-branch observations with official rolling unknown, 183 lacked formal execution credit. The other 42 each had independent evidence of one completed maintenance cycle by the observation cut.** A later request had already used committed working memory for 40 of them. The other 2 committed after the answer and before the observation cut. For the answer itself, 38 had exact binding, 1 a revision link, 2 no binding and 1 no answer binding field. Original decisions across the 42 were 25 PASS, 10 FAIL, 6 infrastructure failures and 1 contract error. They remain outside the official once stratum. No causal benefit from summarization follows.

These observations span 13 verified arms. Summary triggering was confirmed in 86 of 108 S arms (63 VERIFIED, 6 INVALID, 17 FAILED), with insufficient evidence in 22. Of 489 summary-role receipts, 488 had HTTP 200. Of 106 working-memory jobs, 74 FAILED, 1 STALE and 31 COMMITTED. Of those committed, 23 cycles were COMPLETE and 8 PENDING. Response, commitment, subsequent use and complete maintenance each require distinct evidence. Raw observation flags additionally indicate execution for 25 S and 2 P items without formal evidence acceptance. These stay outside formal execution and adjudication counts.

See the [arm-level classification review](classification.en.md) and [anonymous logs and recomputation guide](audit.en.md).
