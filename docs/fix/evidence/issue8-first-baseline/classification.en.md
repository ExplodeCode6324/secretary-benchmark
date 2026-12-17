# #8 first private baseline · Execution classification audit

**All 42 verified Secretary observations with an official `rolling=unknown` had a working-memory summary trigger and commit by their individual cutoffs.** A subsequent main request used the update by the cutoff in 40 cases. Two commits occurred after the answer. These 42 observations span 13 arms. The other 183 within-branch unknowns came from excluded Secretary arms. An arm-level trigger cannot establish exposure at an earlier answer.

This appendix gives a human interpretation of frozen code and sealed evidence, checked offline across 108 pairs, 216 arms and 798 within-branch observations. All 12 cross observations lack an arm cutoff and have unknown rolling. Original decisions stand. There was no regrading, redispatch, simulated answer or imputation. See the [official report](report.en.md) and [arm log](../../../../evidence/issue8-first-baseline/classification.jsonl).

## Observation cutoffs and original labels

S denotes Secretary and P denotes ProkBot. Each row partitions observations by the furthest confirmed stage at the completed step's native transaction watermark, including requests from that step. This cutoff can follow the answer. A job can have segments and retries, and an arm can have several jobs. Use means inclusion in a subsequent actual main request. Understanding, reliance and correctness are separate questions.

| System, evidence, official rolling | Total | Unexecuted | Unconfirmed | No trigger trace yet | Response only | Commit without observed use | Use seen |
|---|---:|---:|---:|---:|---:|---:|---:|
| S VERIFIED unknown | 42 | 0 | 0 | 0 | 0 | 2 | 40 |
| S VERIFIED before | 169 | 0 | 0 | 6 | 149 | 1 | 13 |
| S VERIFIED once | 5 | 0 | 0 | 0 | 0 | 1 | 4 |
| S INVALID unknown | 20 | 0 | 0 | 2 | 14 | 0 | 4 |
| S FAILED unknown | 163 | 158 | 0 | 0 | 2 | 0 | 3 |
| P FAILED unknown | 399 | 397 | 2 | 0 | 0 | 0 | 0 |

- S before means zero complete maintenance cycles independently verified by the observer. Of 169 such observations, 163 already had a summary response, 14 had a commit and 13 had a subsequent use. Even once cannot establish use at answer time. Across 216 verified observations, 57 had use by the cutoff. Official results for these were 30 PASS, 13 FAIL and 14 undecided. Selection by evidence availability precludes estimating a summary benefit.
- Restricting to the actual answer request, 38 of the 42 verified unknowns had a direct working-memory snapshot link, one had a same-session revision link, one lacked a corresponding answer event and two answers preceded the commit. Eleven before and four once observations had direct links. Use by a later request differs from use by a specific answer.
- Arm 4, row 7, shows startup at native transaction 107, commit at 147, maintenance completion at 159 and use by a main request at 165. The answer receipt is event 269. Diagnostics showed 20 of 21 sources. In arm 107, row 315 ended at transaction 77, before the trigger. For row 316, answer event 143 preceded first summary receipt 149, with a commit by cutoff transaction 204. Row 335 also had a post-answer commit. Both observations in arm 1 were before even though a complete response existed and the job ultimately failed.
- All 20 INVALID S observations executed and were observable locally. Of 163 S FAILED observations, five executed and four were observable. Two P observations executed and were observable locally (rows 250 and 262). Whole-arm exclusion left official execution, observability and adjudication counts unchanged. A local answer event alone cannot restore eligibility.

## Native jobs and requests

| S evidence | Arms | VERIFIED | INVALID | FAILED |
|---|---:|---:|---:|---:|
| Planned | 108 | 63 | 6 | 39 |
| At least one working-memory trigger with full response | 86 | 63 | 6 | 17 |
| At least one commit | 28 | 19 | 1 | 8 |
| At least one subsequent main request with the update | 27 | 18 | 1 | 8 |
| At least one complete native maintenance cycle | 22 | 14 | 1 | 7 |
| At least one working-memory job ending FAILED | 74 | 57 | 6 | 11 |
| Separate context compaction | 18 | 12 | 2 | 4 |

Rows can overlap. The 22 arms without native working-memory starts or summary requests all stopped early. Their full-plan behavior is untested. The 86 arms with triggers break down as follows.

1. The journal records 138 starts including retries across 106 WORKING_MEMORY jobs. Each job had at least one full response. The 425 segment events and 64 retry events match 489 summary receipts in aggregate. Of these, 488 had wire reservation and completion, HTTP 200, a complete response, stop and native RESPONSE_SAVED. Arm 155 event 2434 failed the FORMAL_SECRETARY_CALL authorization check without a wire reservation or upstream response.
2. Of 106 jobs, 31 ended COMMITTED, 74 FAILED and one STALE (arm 37). Three eventual commits followed earlier failures. The 138 retained validation entries included 38 unauthorized new constraints, 27 constraint placement errors, 21 invalid item IDs, three duplicate IDs, one invalid new constraint source and 48 unclassified entries. Historical errors are included. These counts alone cannot identify model or system root causes.
3. Each of the 31 commits matched job state, a commit event, the same transaction's Consciousness update, covered sources and the cycle's summary_state. Thirty jobs had evidence of subsequent main-request use. One in arm 107 remained unconfirmed. Native cycles reached COMPLETE for 23 and remained PENDING for eight. Cycles for the other 75 uncommitted jobs were also PENDING. Extraction, merging and transport success alone cannot establish cycle completion.
4. Of 23 complete native cycles, three passed the observer's completeness checks and 20 showed UNRESOLVED (13 verified, one invalid and six failed arms). All 20 had a verified native completion flag, summary commit, successful extraction and merge. Each exceeded the 20-source diagnostic cap and showed truncation. This alone blocks independent confirmation. No complete-source proof was reconstructed.
5. Another 29 CONTEXT_COMPACTION jobs in 18 arms committed, reached their native target and linked to subsequent successful main requests. This separate path replaces context. It had occurred by the cutoff for 35 verified before observations and ten unknowns. These jobs add no summary calls to the totals.

All 108 P arms ended INCOMPLETE. There were zero compaction_summary receipts. Among 183 state and in-flight snapshots, 75 from 36 arms had a root identifier and 108 lacked one. Summary and archive counts in all snapshots were zero. The audit did not independently replay every native archive. Of 62 memory_extraction receipts, 58 completed, three had uncertain network outcomes and one was quarantined. P summary completion and archive adoption remain unconfirmed, and full-run capability is untested.

## First errors, evidence and versions

- The 147 failed arms count once each by first error. Exact comparisons with fixed error-code digests resolved 97 generic runtime errors into 86 P tool restrictions and 11 visibility guard hits (S ten, P one). The latter occurred before wire reservation. Leakage and false positives remain unproven. Among 86 first disallowed proposals, 63 used names outside the host execution allowlist, 17 omitted the send type, five had a server mismatch and one used a non-text send type. Another arm had invalid tool argument JSON. In all 87 cases, HTTP 200 and wire completion preceded rejection, and the offending tool name appeared in the request's exposed tools. The model could see tools subject to execution restrictions. The records establish neither invented tools nor successful execution or network failure.
- All 15 P INFLIGHT_DRIFT arms showed a completed pending extraction, a new extraction request in the same step, the executor error and then the new receipt, in that order. Thirteen new receipts had HTTP 200 and two (arms 66 and 105) were network-uncertain. This is consistent with a changed request set. The first failing condition of the compound check is undetermined. Including arm 12 gives three additional uncertain receipts beyond the ten first errors of that type. Arm 45 also had a quarantine rejection without reservation.
- The 27 work wire UNKNOWN outcomes comprised 12 HTTP 503, 13 network-uncertain and two interrupted responses. Both interruptions had partial responses, so http=0 cannot establish lack of dispatch. A separate 15 receipts lacked reservation, including 11 visibility guard hits, three S request authorization failures (two alignment and one summary) and one P quarantine. S ended in native RECOVERY_BLOCKED 36 times, with seven such first errors.
- Six COMPLETE S arms were INVALID. All 294 requests in arms 16, 85, 139 and 142 matched stored calls one-to-one. Native usage lacked the cached and uncached input split on 36/46, 3/18, 14/117 and 22/113 calls respectively. All 75 corresponding receipts contained cached_tokens. This suffices to fail CORE_LINKS. Missing verified slots also causes the host to append NATIVE_TASK_WIRE. No fields were backfilled. Arms 89 and 94 failed operation proof checks, with an additional unexplained change in arm 89. Final snapshots showed seven and three applied writes, plus seven and ten unapplied shell failures respectively. The exact offending operations remain undetermined.
- Frame inspection found no model_version in 6,175 full work responses. All 810 official rows retain UNKNOWN. The announcement and model name cannot resolve this. The official report covers grader channel failures, protocol errors, host overrides and missing scores. This appendix did not separately validate grader service versions, replay grades or reconstruct business outcomes.

## Log and source guide

Each line represents one arm in plan order. n, pair and obs.row are one-based arm, pair and 810-row plan positions. event is the within-arm event index, tx the native transaction and step the plan step. Request seq is the request ordinal. These indexes are separate. job is zero-based within an arm's combined WM and CTX sequence. obs.official retains the original report label and rolling the local count. The table columns map to NOT_TESTED, UNCONFIRMED, NO_TRACE, RESPONDED, COMMITTED and USED in atCut. For unexecuted observations, event points only to a missing-data record. answerWM distinguishes direct snapshot EXACT, revision REVISION and NO_BINDING. Absence of the field means there was no corresponding answer event. failedEver counts jobs with a failure by the cutoff. first refines the first error, errors preserves the original code and trigger is UNCONFIRMED without summary evidence.

Checks covered native journal chaining, referenced objects, request and response content references, call identity, session, context, revision and actual main-request working-memory blocks. For 133 successful main requests lacking a separately available snapshot object, the audit used the same-session native transaction revision. Strict answer links distinguish this case. The audit did not repeat every business operation, isolation or summary semantics check. Official evidence gates remain in force.

Benchmark paths below are relative to `test_case/online/benchmark/measurement/`. Core paths are relative to the frozen Core's `src/pi_secretary/src/`.

- Whole-arm exclusion, cutoffs and diagnostic limits appear in `formal/host/evidence.ts:66–101`, `formal/host/report.ts:62–100`, `formal/secretary/witness.ts:450–486`, `v3/lifecycle/maintenance.ts:31–117,184–255` and Core `maintenance-diagnostics.ts:41,217–220`.
- Memory commit, context replacement and use appear in Core `memory-summary.ts:348–414,502–541`, `context-assembly.ts:151–195` and `context-memory.ts:106–136`.
- Request, rejection, evidence and version rules appear in `formal/transport.ts:294–382,477–514`, `formal/prokbot/session.ts:125–165`, `formal/prokbot/observations.ts:462–484,571–584`, `v3/secretary/budget.ts:309–453`, `formal/host/isolation.ts:1255–1270,1725–1733,2155–2167` and `formal/host/work.ts:105–123`.
