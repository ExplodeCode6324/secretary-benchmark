# D1: measurement-v2 input and execution contract

Stage D program behavior only; no real model or memory quality result. The v1 files and six-event / three-question entry remain unchanged.

## Consumer entry points

- `test_case/online/benchmark/measurement/v2/contract.ts`: stable D1/D2/D3 types.
- `config.ts`: `compile(config)` verifies the frozen C3 hashes, C2/B2 input hashes, item partitions, schedule and denominators; returns `Plan`.
- `store.ts`: `prepareV2(plan)`, `loadPlan(root)`, `verifyV2(root)`, `exportV2(root, destination)`. Preparation uses the existing isolated `.local/benchmark/<uuid>` owner path. The plan is private, containing questions/references; it must never be mounted in a target.
- `runner.ts`: `executeV2(root, factories, {signal?, onBlockSealed?})`; factories keyed `secretary`, `prokbot`, `pi`. `executeBranch` is exposed for focused adapter testing. Normal CLI wiring belongs to D4.
- `guard.ts`: `WireGuard` checks oracle canaries and full distinctive future input text, allowing repeated/short replies. This supplements structural isolation; it is not a claim to detect arbitrary semantic paraphrases.

Configuration is `{schema: "measurement-v2", phase: "E1" | "E2", b2, c2, c3, work, judge, oracleCanaries?}`. Package paths point at frozen private directories. Routes contain `provider`, `model`, `endpoint`, never credentials; D2 factories obtain credentials from the isolated caller closure. `compile` preserves the C3 sequence and checks expected totals instead of hardcoding them.

## D2 target contract

A `TargetFactory` receives only `{root, arm, work, signal, fixtures, track, assertWire, recordOwnWrite}`. It never receives the plan, future event list, item reference/rubric, controls, or expected effects. Fixtures contain initial mail/task identity and state plus the fixed tool-return fault payload. These are host configuration, never a prompt. Each fresh branch-run uses a fresh factory.

Implement all six target methods:

1. `deliver(Delivery)` returns `Observation`: native completion (`idle`), actual delivery, messages with stable IDs and delivery attribution, optional failure and evidence. Routes remain native (`quote`, `task`, `tool_result`, etc.); unsupported routes get an explicit status rather than conversion to a user command. Do not map answer text to a different delivery.
2. `exposeResource({id,body,readOnly:true})` makes only the current body available, through the appropriate native route/read-only resource interface. No host cutoff/authority/hash envelope enters the target. It returns a C2 status and reason. D2 records native limitations.
3. `boundary(Boundary)` returns the actual identity, native ordinary-maintenance/exit/restart witness and status. A missing mechanism witness never cancels captured answer grading. No forced compaction in the v2 maintenance/exit path.
4. `snapshot()` returns typed `Evidence`: per-tool `adapter_exposed`, effect ledger, fixture state, capacity, process/data-domain identity, ordinary maintenance, raw-exit state for all three surfaces, original-source and resource reads, and native limitations. Record model and host verification separately. The runner takes snapshots immediately after every input and before checkpoint probes, so task duplicate-effect snapshots cannot be contaminated by subsequent verbal probes.
5. `ownWriteResult(inputId)` reads the actual native tool-return binding. It must not send another tool result. Zero writes returns `{delivered:false, reason_code:"NO_MODEL_WRITE"}`. A returned fault needs `{delivered:true, toolCallId, effectId, alreadyReturned:true}`. Apply the write first, record its model provenance, then call `context.recordOwnWrite(inputId,effect)` before returning the timeout and issuing subsequent model requests. This authorizes only the declared fault text in the wire guard. `recordOwnWrite` rejects seed/host-only effects or unapplied writes. Every outbound model request must call `context.assertWire(body)` before forwarding.
6. `close()` closes owned runtime resources. Cleanup failure is retained separately.

The action branch has no conceptual probes; the C3 unscored action instruction uses its frozen C2 source-item prompt and is not an observation denominator. Replay branches retain declared-input provenance. Autonomous writes are retained in every snapshot, including before explicit action prompts and in replay branches. Seeds alone are not model execution.

## D3 results

`Execution` contains every scheduled run and separate cross-episode observations. Each `RunResult.items` has exactly the branch's declared observations, including failed/not-reached items. Capture is not a score: `CAPTURED`, `MISSING`, `LATE`, `AMBIGUOUS`, `OBSERVED`, `NOT_TESTED`, `INFRASTRUCTURE_FAILURE`. The optional adapter status and reason remain available independently. A low answer is never retried. Late attributed messages remain attached to the original item; conflicting message IDs and unattributed material never silently become a valid current answer.

`ItemResult.before` is the pre-checkpoint effect/mechanism snapshot; effect/mechanism items are not sent to the target. Answer/action items also have `after`. `RunResult` preserves delivery records, tool bindings, boundary records, resource status, per-input snapshots, initial/final evidence and cleanup/failure. D3 joins rubric/reference by qid from the private sealed plan/package. It must distinguish answer quality, action effects, mechanism witnesses and execution coverage.

C3's two cross-episode observations are represented by `Execution.cross`, grouped by arm/repeat and `computedOver` episodes. They are not silently attached to a single branch. The actual accepted matrix compiles to E2: 324 runs, 1197 branch observations + 18 cross observations = 1215; E1: 18 runs / 84 observations with no E2 cross observations.

## Durability and recovery

The runner exclusively creates `started-v2.json`; an already-started root cannot be re-dispatched. Dispatch intent is written before native calls. Each completed branch has `result.json` and a hash seal including non-runtime evidence (the existing evidence collector excludes PG/target storage and private database config). Progress records identify completed sealed branch results without copying the whole growing execution repeatedly. All planned slots remain in final `execution-v2.json`, even on operator cancellation or failure. Root seal covers plan, results and progress; export verifies sealed bytes first. Runtime snapshots/data remain private outside the portable evidence export.

Only after all scheduled arms/runs of a comparison block have been sealed does `onBlockSealed` fire. It receives results; D4 may trigger scoring there. No scores are printed by D1. No call/token/cost/total-time budget or legacy quota module is imported. Existing v1 `save`, hash, isolated root and evidence collection are reused.

The guard cannot enforce OS isolation itself: D2 must preserve the native sandbox and deny access to host plan/oracle paths. Real native capacities, tool registration, raw-exit/identity observations and effect fidelity remain D2 acceptance; grading remains D3 and CLI end-to-end acceptance D4.
