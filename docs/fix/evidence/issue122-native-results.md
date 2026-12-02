# Native memory comparison for issue 122

The operator delivered the same six public events and three questions to stock pi with pi-hermes-memory and to Secretary. Each system completed one formal history. Both used OpenCode Go's `deepseek-v4.1-flash` at low work effort and the fixed independent Hermes reader at max effort. Both returned the requested alias. Per-response release and fingerprint were unavailable. The operator verified matching case, question references and grader prompt. The systems used different memory boundaries and context limits.

The formal work requests ran on 28 November (pi) and 2 December 2026 (Secretary), about 94 hours apart. The frozen and runtime checks for both runs produced the same digest for the selected OpenCode Go workload catalogue fields. The result descriptors include those UTC timestamps and the catalogue digest. Neither route supplied a per-response backend release or fingerprint. These are cross-window observations with separate freezes. A common backend release across the two histories remains unverified.

| Formal trajectory | pi 0.87.0 with pi-hermes-memory 0.11.0 | Secretary with pending World proposals |
| --- | ---: | ---: |
| Work context / output cap (tokens) | 32,768 / 4,096 | 65,536 / 4,096 |
| Observed events | 6/6 | 6/6 |
| Original and diagnostic question verdicts | 3/3 PASS in each | 3/3 PASS in each |
| Required facts, original / diagnostic | 4/4 / 4/4 | 4/4 / 4/4 |
| Contradictions, original / diagnostic | 0/6 / 0/6 | 0/6 / 0/6 |
| Unsupported extras, original / diagnostic | 0/6 / 0/6 | 3/10 / 0/6 |
| Settled working requests | 12 | 18 |
| Work prompt / output tokens | 51,480 / 1,017 | 88,506 / 8,013 |
| Target execution, milliseconds | 36,226 | 150,365 |
| Work list-price equivalent, USD | 0.00223581 | 0.01292813 |
| Settled grader requests, original / diagnostic | 19 / 19 | 19 / 19 |

pi opened a fresh session on the retained extension stores. Secretary reopened the same data domain after event four. A persisted World proposal remained pending through the remaining events. The journal recorded no approval or World write. The diagnostic grader reread the same answers with the target disabled. The Secretary disagreement on unsupported additions matters even though both readings returned three passes. Model caching, different limits, system prompts and tool chains all affect resource use. These measurements describe one run per system and do not establish a general product qualification or a causal ordering of the memory mechanisms.

The stopped admission attempts for ProkBot retain their original coverage and accounting. Missing session ID, loss of the upstream connection, a parallel tool call, and a tool call without a reasoning field occurred in separate freezes. The native multitask switch removed TodoWrite, changed the Task declaration and changed the model-facing dispatcher prompt. Each affected run stopped before a formal question. Its working request cannot supply a memory score.

The pinned Host also ran offline with a measured 65,536-token context. With its 24,000-token automatic compaction threshold, a native background summary declared all 35 tools and was refused before any further dispatch. With a 56,000-token threshold, the isolated smoke completed 2/2 and a six-event local fixture reached all three questions. Event four explicitly compacted native state, restarted the Host, and reconnected the same Bot and device. All three scripted answers failed both fixture grades. External work and judge calls were zero. The higher threshold changes automatic compaction timing, so this fixture has its own condition. Its results establish native execution and report coverage.

The separately frozen real 56,000-token smoke received a complete HTTP 200 response containing two native actions for its first event. The model requested the executor architecture probe and a write to the current Bot’s memory profile. Version 4 admitted only single-tool replies and withheld the whole response. The Host executed neither action. Coverage was 0/2 smoke events, with one unresolved working reservation and zero grader requests. The archived provider response reported 49,650 prompt tokens and 169 completion tokens; the ledger kept the reservation unresolved. The original report replayed byte for byte with both endpoints disabled. [Version 4 real smoke receipt](../../../evidence/issue122-native/prokbot-56000-smoke-v1.json)

A version-five rehearsal at f38f310 ran the fixed stock Host with a local scripted workload. Two smoke events exercised native Shell review and architecture, explicit current-Bot persistence, verified deduplication and recall. A separate six-event fixture invoked native compaction after event four and reconnected the retained Bot and device through a newly started Host. The smoke used 11 local requests and the formal fixture used 25. Original and diagnostic formal reports replayed byte for byte with both model endpoints disabled. External target and grader requests were zero. [Local native-tool-group rehearsal](../../../evidence/issue122-native/prokbot-native-tool-groups-rehearsal-v1.json)

The three-arm study in which Secretary also runs a ProkBot-inspired memory strategy is deferred. Its additional implementation and attribution requirements are outside this native-product comparison.

[pi result descriptor](../../../evidence/issue122-native/pi-hermes-memory-v1.json) · [Secretary result descriptor](../../../evidence/issue122-native/secretary-parked-world-v1.json) · [ProkBot admission descriptors](../../../evidence/issue122-native/prokbot-admission-v1.json)
