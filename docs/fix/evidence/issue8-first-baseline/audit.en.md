# Logs and recomputation

[中文](audit.md) · [Report](report.en.md) · [Plan and verification](../../fix_20261217_issue8_first_baseline.en.md) · [Classification](classification.en.md)

The UTF-8 logs are projections of frozen results. Ordinals are local to this release. The public tables support independent arithmetic checks. Original content, private identities and seals, interpreter paths, credentials and raw traffic are excluded. Authenticating the originals or rerunning semantic assessment from these files alone is impossible.

## Join keys and counts

- [arms.jsonl](../../../../evidence/issue8-first-baseline/arms.jsonl) contains 216 work slots in dispatch order. Adjacent slots form one pair, numbered 1–108. The lane is the system. Repeat is 1–3. Terminal describes the work result. Evidence describes acceptance. First preserves the executor code, detail resolves two sealed subtypes, and blockers list overlapping audit findings.
- [judges.jsonl](../../../../evidence/issue8-first-baseline/judges.jsonl) uses a separate slot sequence in creation order. Slot 1 is the single control run (36 samples, 42 decisions). Slots 2–210 are regular attempts. The two ledgers give start and end times in UTC+8, elapsed milliseconds from local creation timestamps, event and completed-step counts, wire states and captured HTTP codes. http0 means no HTTP receipt. These counts describe different stages.
- [items.jsonl](../../../../evidence/issue8-first-baseline/items.jsonl) contains one row per planned observation. Join arm to the work slot and judge to the reader slot. Null arm denotes a cross check. Null judge denotes no regular attempt. The 135 anonymous item numbers repeat on both systems in each of 3 repeats. Pair on item and repeat across systems in this frozen batch. The original condition match and service identity exclusions were verified privately. The public logs reveal no private condition digests.
- Instrument, load, track and overlapping module tags are design strata. Rolling is the official stage. Executed and observable use accepted evidence. Static denotes materials checks. Attempt and attemptReason precede the final host override. Fault records a reader infrastructure event. Host gives an independent action or effect verdict when present. Status and reason are final. Null fields indicate absence. gradingMissing can coexist with an independent FAIL.
- [classification.jsonl](../../../../evidence/issue8-first-baseline/classification.jsonl) joins n to work slot and obs.row to item row, **not** to the repeated item number. Its 798 within-branch observations retain raw execution and observability flags even when evidence was rejected. Official matches rolling. AtCut describes observed state at the cut. See the [audit](classification.en.md) for evidence levels and local event ordinals.
- [alerts.jsonl](../../../../evidence/issue8-first-baseline/alerts.jsonl) lists 211 first detections by slot and reason. Join by lane and slot. Time is monitor time, event the local detection index. Secondary marks a work alert whose code differs from the sealed first error. [stages.json](../../../../evidence/issue8-first-baseline/stages.json) records run, watch, check, score and report process timing.

## Calculation rules

- [results.json](../../../../evidence/issue8-first-baseline/results.json) holds counts by system, scope, within-branch strata and repeat stability. Sum PASS and FAIL for adjudicated, then divide by planned for coverage. Divide PASS by adjudicated only when nonzero. Count a flip if the same item had both PASS and FAIL in 3 planned repeats. Module counts overlap. The 3 shared static passes lack batch identity, leaving zero eligible pairs. Delta is null.
- [usage.json](../../../../evidence/issue8-first-baseline/usage.json) has all and role rows per lane. Sum only all rows for a grand total. Each HTTP 200 has measured usage. Prompt equals cached plus uncached. Reasoning is included in completion. reasoningFallback counts receipts using the supplementary provider reasoning field. listUSD and debitUSD sum known values only. promptP50 and promptMax are input lengths. firstByteMs and elapsedMs contain nearest-rank p50 and p95 over HTTP 200 receipts. Missing groups use null. Latency quantiles cannot be added.
- [SHA256SUMS](../../../../evidence/issue8-first-baseline/SHA256SUMS) covers the eight public data files. Run from the repository root with Python 3 and shasum. The last line should show USED 40 and COMMITTED 2.

```sh
cd evidence/issue8-first-baseline
shasum -a 256 -c SHA256SUMS
python3 - <<'PYTHON'
import collections, json
def read(name):
    with open(name + '.jsonl') as f:
        return [json.loads(line) for line in f]
a, j, r, g = map(read, ['arms','judges','items','classification'])
assert (len(a), len(j), len(r), len(g)) == (216,210,810,216)
assert len({(i['lane'], i['item'], i['repeat']) for i in r}) == 810
assert sorted(i['judge'] for i in r if i['judge']) == list(range(2,211))
for system in ['secretary','prokbot']:
    for within in [True,False]:
        rows = [i for i in r if i['lane']==system and bool(i['arm'])==within]
        counts = collections.Counter(i['status'] for i in rows)
        assert len(rows)==(399 if within else 6)
        print(system, within, len(rows), counts['PASS']+counts['FAIL'], counts)
obs = {o['row']:o for arm in g for o in arm['obs']}
assert len(obs)==798
u = [obs[i['row']] for i in r if i['arm'] and i['lane']=='secretary'
     and i['rolling']=='unknown' and i['executed']]
assert len(u)==42 and all(o['completeCycle']==1 for o in u)
print(collections.Counter(o['atCut'] for o in u))
PYTHON
```
