# Independent LongMemEval-S execution

> The [scope amendment](#scope-amendment-on-2026-12-17) and development results below supersede the initial proposal.

Master scoped this delivery to the public track of #8 on 2026-12-17. Base benchmark main cb4e215. Do not change products, require the private suite or competing systems, or change the units and legacy reader contracts. Freeze a clean, available Secretary checkout with exact commit and dependencies, preferring the native 1M setting. No deployment, merge, official 500-question run, other system or direct-reading control in this delivery.

1. Plan and projection. Add npm run benchmark -- longmem. Pin the #7 cleaned S bytes in plan and keep dev 6, smoke 50 and full 500 separate. Preserve original order, roles, raw timestamps, precision and conflicts. Never substitute oracle dates. Reuse the strict time test as a slice of the same results. Deliver only anonymous provenance, time, roles and content for each historical session, then the current question. Keep answers, evidence tags, later questions and grading files out of target inputs. Check counts, conflicts and sentinels.
2. Work. Run every question in an exclusively claimed directory and fresh domain through native Secretary imported_note and user_message ingestion with isolated PG, sandbox, frozen work settings and identity. Reuse formal transport, shutdown and evidence primitives without paired or memory-quality gates. Prefer 1M and DeepSeek V4.1 Flash and record actual service identity. Bind the final answer, metering, timing, first failure and per-question seal. Continue after product failures, halt on facility loss or uncertain shutdown. On restart claim only untouched questions. Never resend unknown requests.
3. Read-only scoring and reporting. Emit standard question_id/hypothesis JSONL and support separate upstream evaluate_qa.py export/import. The external judge has its own configuration and process. No work operation starts it. Bind to exact predictions, reject duplicate or mismatched labels and separate judge identities. Report type, abstention, strict time slice, coverage, graded and original denominators, fault attribution, cost and latency. Keep missing items distinct from incorrect items. An independent watcher may consume sealed results. No target on replay.
4. Acceptance. After step 1, steps 2 and 3 may proceed in parallel against a shared contract before integration. Separate targeted public tests, frozen data checks, offline native loopback and limited live development questions. Report exact candidate and readiness before dispatch. No full run. Preserve first failures and unknowns. Restore the original checkout and continue untouched questions only. Archive privately without credentials. Record bilingual usage, review and outcomes. Draw conclusions only for the tool and measured samples.

## Scope amendment on 2026-12-17

Master now requests direct Flash versus Secretary, superseding the original exclusion of direct reading and preparation for official grading. Published numbers are for reference only after recording both arms. No official judge or formal 500-question run.

1. Reuse the plan, original denominator, order, anonymous role and timestamp JSON, question text and date, input digest and work identity. Reuse touched Secretary questions read-only and finish untouched work in the original frozen checkout. Transfer the same plan and seals to an isolated checkout with separate credential storage. Serialize work under a lock. Bind a distinct direct freeze to the original batch. Do not rerun missing work.
2. Direct reading makes one stateless request per question. Join all projected sessions and the current prompt in source order as one user message with no extra system text, tools, memory service or retrieval. Use the same Flash account and endpoint, 1M, thinking off and an 8192-token answer limit. Record served model, unavailable version, usage and charges. Secretary adds native system text, maintenance, tools and a live clock. Claim and seal independently. Stop on identity or transport risks and never retry unknown effects. Keep isolated known business failures in the denominator.
3. Export standard predictions separately. Shuffle the per-question grading packets and hide the arm identity. The independent judge sees the question, reference answer and hypothesis. Record its model and settings. Keep the arm mapping private and check duplication, binding and judge identity. Report both denominators, missing rows, correct counts and conditional accuracy, joint graded intersection, wins, ties, time slices, types, abstention, charges and latency offline. Allow independent runs and paired analysis. Direct and grading work may proceed in parallel after step 1.
4. Test projection parity, no answer or future leakage, one request, failures, no duplicate dispatch, missing grades, paired intersection, blind binding, previous seals, targeted regressions and live development. Start with dev 1 and 4. Extend to both dev 6 only when feasible and scheduled. Preserve first failures and exact revisions. Continue untouched questions from their frozen sources without resending touched work.

## Development verification

- Base cb4e215. The original 791e67d plan passed. After adding direct reading, R2 requested precise judge visibility. The revised bilingual plan at 8314641 passed R3.
- The exact work revisions are Secretary harness 65cc9b70d9ee098525c313b45ec681159434f213, Core 6b12f72597a1ca78cfd7f071fb059225f49cfe5e and direct harness f02ed4c637a74123c2affe90b5d3a9ffd7ddd9f3. Both bind one plan. The order was Secretary 1, 4, direct 1, 4, 2, 3, 5, 6, then Secretary 2, 3, 5, 6. The arms ran serially without counterbalancing service timing.
- Without the historical gitlinks the original CLI loaded old products statically and the full type check required historical modules. The new entry isolates the public track. A separate checkout with historical modules passed the build. In an offline native test, a documentation commit changed HEAD and the repeat check stopped at LONGMEM_SOURCE_DRIFT. We retained this failure and repeated the scripted test in a new batch at a fixed revision. A subsequent test double had an incomplete type. Restricting it to the fields used fixed compilation.
- R1 identified inconsistent attribution and error codes. The completion file was confirmed to use atomic replacement. R2 flagged unresolved work and usage loss after evidence failures. Corrections retain first failures, usage coverage, unknown effects and reservations. Independent Claude Code R3 returned PASS_PENDING_CI at 5cb4051d9f9ba1bd9dea04e1fec6bd9a92f7f5ed. TypeScript and all 65 targeted checks passed on that revision on macOS, including public projection, native PG loopback, paired grading, fault handling, historical source checks, H2 and units. See [the guide](../longmem.en.md) and [PR #19](https://github.com/ExplodeCode6324/secretary-benchmark/pull/19).
- The 500 questions were projected offline only. All 23,867 sessions remain, with 424 strict questions and 76 time conflicts. Live work uses the exposed six-question development set. Both arms returned the same service model name with UNKNOWN version. The sameVersion flag describes evidence only. Jointly graded rows do not require a proven version match. Separate monetary fields do not establish actual settlement. We did not run formal smoke or full workloads, an official judge or other competitors.

## Internal blind grading on dev

An independent internal evaluator internal:gpt-6.3-astra (reasoning_effort=high) received shuffled packets without arm labels. Each question, reference and prediction was judged independently against the same rubric. No official judge was configured or verified. Published scores remain separate background references after recording. One question per type cannot support an overall performance claim.

| Slice | Planned | Secretary answered / graded / correct | Direct Flash answered / graded / correct | Jointly graded |
| --- | ---: | ---: | ---: | ---: |
| Dev | 6 | 6 / 6 / 6 | 6 / 6 / 5 | 6 |
| knowledge-update | 1 | 1 / 1 / 1 | 1 / 1 / 0 | 1 |
| multi-session | 1 | 1 / 1 / 1 | 1 / 1 / 1 | 1 |
| single-session-assistant | 1 | 1 / 1 / 1 | 1 / 1 / 1 | 1 |
| single-session-preference | 1 | 1 / 1 / 1 | 1 / 1 / 1 | 1 |
| single-session-user | 1 | 1 / 1 / 1 | 1 / 1 / 1 | 1 |
| temporal-reasoning | 1 | 1 / 1 / 1 | 1 / 1 / 1 | 1 |
| Strict time | 5 | 5 / 5 / 5 | 5 / 5 / 4 | 5 |
| Time conflict | 1 | 1 / 1 / 1 | 1 / 1 / 1 | 1 |
| Abstention | 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 |

Confirmed correct over the plan was 6/6 for Secretary and 5/6 for direct Flash. Among 6 jointly graded rows, one was correct only for Secretary, none only for direct Flash, five for both and none for neither. Time slices and abstention reuse the same records. Missing and unjudged rows are excluded from incorrect counts.

| Path | Requests | Input | Cached | Output | Total wall seconds | Reported / list USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Secretary | 433 | 22,394,989 | 19,794,560 | 92,034 | 3124.871 | 0 / 1.00933662 |
| Direct | 6 | 704,944 | 0 | 769 | 44.319 | 0 / 0.21240600 |

Every request included usage and both monetary fields. No network effects remained unresolved. Elapsed times sum the question durations, including Secretary ingestion and maintenance and excluding grading. Sealed evidence was replayed in a separate checkout to verify predictions, usage and denominators.

The sample delivered 284 sessions and six questions. Compared with direct reading, Secretary took 70.5 times the wall time, 31.8 times the input tokens and 4.75 times the list cost. Both arms used about 1.37 GiB in total, including 0.565 GiB of sealed evidence. A linear extrapolation from this sample gives about 7.34 hours, 11.4 GiB and USD 10.18 at list prices for 50 questions, or 73.36 hours, 114.2 GiB and USD 101.81 for 500 questions. These estimates exclude grading, backup and copies. Service latency, caching, maintenance and question length can change them. Direct full-history visibility and native ingestion differ. Six questions cannot establish a causal effect of memory.
