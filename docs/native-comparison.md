# Issue 122: native comparisons through the benchmark operator

For new unbudgeted native measurements, use [measurement-v1](measurement.md). The older workflows below retain their historical contracts.

[Measured native trajectories, resources and admission failures](fix/evidence/issue122-native-results.md)

The [operator](operator.md#direct-deepseek-comparison-profile-issue-122) owns delivery, the work broker, the independent judge, and the evidence bundle. The [profile manifest](../examples/issue122-native-profiles.json) defines three conditions in scheduled order: stock pi with pi-hermes-memory, the pinned Secretary anchor, then native ProkBot. Generate and run one condition at a time. The native platforms and their memory mechanisms are not interchangeable.

**Use `prokbot` for the unchanged matched condition.** It rejects the pinned Host's original request (absent output cap, out-of-policy declarations). The separately labelled `prokbot-native-wire` condition uses that same pinned stock Host, all six unrelated harness features off, dreaming on, no plugins/connectors installed by the run, and the verified read-only memory mounts and executor. The public model configuration exposes context and summary thresholds, not a chat output cap. The broad stock declaration set is bound by its schema digest, not approved for execution. No fields or tools are injected or removed in transit. Only exact observed role shapes are eligible. Chat and memory synthesis omit `max_tokens`: DeepSeek's [Chat Completions API](https://api-docs.deepseek.com/api/create-chat-completion) (checked 2026-11-28) documents a 64K (65,536) default for thinking enabled at low effort. Native compaction sends `max_tokens:32000`. The broker checks those role limits against one terminal usage record from the identity-checked, completed stream. It records reported completion tokens and flags counts above 4096 without rejecting on that basis. These are not matched-4096 measurements, and the check is not an upstream budget. Unproven or over-native-limit output is not released; original usage and transport evidence are preserved, even when the response was unusable. The common prompt limit, call budgets and tool checks are unchanged.

**Do not dispatch this condition yet.** The first genuine scoped Shell probe triggers native `auto_review`, which uses `stream:false`, a forced classifier tool, and a `max_tokens:16000` request. The current comparison protocol is SSE-only. It refuses that request before dispatch; the Shell result, native smoke completion and live admission do not exist. The approved differences in output cap and tool declarations do not extend to a different transport contract. Package B standalone smoke uses its own explicitly synthetic broker; its genuine executor, memory, and restart witnesses do not qualify Package D.

## Prepare once and retain the caches

Use the installed Node and recursive SUT checkout described in [operator setup](operator.md#run-a-secretary-evaluation). These commands prepare only benchmark runtime caches, not any deployed instance:

```sh
npm ci
export BENCHMARK_PI_RUNTIME_ROOT=/private/reusable/pi-prefix
npx --no-install tsx test_case/online/benchmark/pi/cli.ts prepare
npx --no-install tsx test_case/online/benchmark/pi/cli.ts verify
export BENCHMARK_PROKBOT_CONFIG=/private/reusable/prokbot-runtime.json
npx --no-install tsx test_case/online/benchmark/prokbot/cli.ts prepare --offline
npx --no-install tsx test_case/online/benchmark/prokbot/cli.ts verify
```

Use [pi installation](pi-runtime.md#prerequisites-installation-and-clean-verification) for first install and cache relocation and [ProkBot installation](prokbot-runtime.md#prerequisites-vm-environment-and-disk-space) for preparing the pinned VM cache initially. The comparison bridge uses a dedicated, already-running Lima guest, explicitly configured with no host mounts, no extra networks, no SSH agent/X11 forwarding, and an ignore-all automatic port forwarding rule. Start and stop that guest as a separate scheduler operation; the comparison owns only its own Host, box and tunnel. Do not use a deployment guest. Keep runtime paths in private configuration. A clean, writable scratch directory outside Git (`TMPDIR`) holds each pi run's empty project; the rest of its writable state is owned by the benchmark run. A nonempty project is preserved, not recursively deleted.

The ProkBot bridge receives a local per-run command capability; the trusted controller alone handles VM access, Package B management calls, and ownership. `ssh -R 127.0.0.1:0:127.0.0.1:PORT` uses a dedicated pipe and SSH session, not a global/shared forwarding configuration. The assigned guest port only reaches this run's loopback work broker. Package B's internal bridge is Host-only; the executor sees neither the broker nor provider credentials. The work route uses a native opaque capability. Since pi and ProkBot each configure one native work endpoint, the shared broker classifies their unmodified request at admission and applies the corresponding distinct allocation; Secretary uses explicitly separate routes. An unavailable, downgraded, duplicate, over-cap, or uncertain send does not earn a retry.

## Offline rehearsal

Use the checked-in local-only work server and fixture judge through the normal `comparison-config`, `freeze`, `evaluate`, `export-run`, `regrade` and `report` commands:

```sh
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts pi smoke
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts pi formal
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts secretary formal
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts prokbot smoke
npx --no-install tsx test_case/offline/benchmark/fixtures/d-prok-context-probe.ts
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts prokbot-native-wire smoke
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts prokbot-native-wire formal
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts prokbot-native-wire formal interrupted
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts pi formal auxiliary
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts pi formal pi-fallback
npx --no-install tsx test_case/offline/benchmark/fixtures/d-pi-compaction-probe.ts
npx --no-install tsx test_case/offline/benchmark/fixtures/d-rehearsal.ts secretary formal auxiliary
```

The ProkBot matched command and the two-context preflight are negative tests with zero expected synthetic upstream calls. The context probe creates two new paired sessions, shows effective settings read back from Host, and refuses both first wires before forwarding; it never enables a feature or changes the benchmark condition. The separately labelled fixture sends only deterministic loopback responses. `SendToUser` may transmit only bounded, plain text into the isolated paired session, with no channel, recipient, attachments, images, links or secret requests; shell is only `uname -m` in smoke event one, and `Read` only the current Bot's observed `memory/profile.md` in smoke event two. Declaration and executable policy are recorded separately. The six-event formal-shaped fixture can complete without Shell: it exercises the actual synthesis, compaction, restart and paired transcript, but cannot qualify the incomplete native smoke. The fixture attempts diagnostic regrade even on incomplete formal runs; the operator retains its requirement for a published original, without filling missing questions or sending new work. Auxiliary rehearsals are separate local fixtures, not timeline/scoring recommendations. Fixtures never provide provider credentials, qualify a live condition, or produce scientific scores. First errors, exact dispatched bytes and partial reports stay private. Keep failed runs; do not delete C's dispatch-owner, claims, or epoch records to retry them.

The pi compaction probe uses the same installed runtime and frozen model/role settings, three recorded synthetic turns, and the documented `compact` RPC. It disables automatic triggering only in that disposable diagnostic, sends no fixture usage, and tests actual wire conformance, not automatic threshold coverage or formal-workload behavior. Secretary's optional `task` diagnostic still records a scoped refusal on its native tool declarations; this is separate from the primary trajectory.

## OpenCode Go DeepSeek V4.1 Flash 1017 (explicit opt-in)

Set `workProfile: "opencode-go-deepseek-v4.1-flash-1017"` in each private live settings file. Omitting `workProfile` keeps the original direct configuration, historical bundle verification and byte replay. The `deepseek` / `deepseek-rehearsal` workload fields still select the comparison protocol and live/rehearsal mode; `workProfile` selects and freezes the distinct work route. Keep Go and direct reports separate.

The target uses the native `deepseek-v4.1-flash` alias from its first request, including pi memory helpers and Secretary's separate `main` and `task` roles. Only the broker sends the exact approved SSE request body to `https://opencode.ai/inference/go/openai/v1/chat/completions`. There is no endpoint override, redirect, fallback, effort conversion or request rewriting. The existing work allowance, role and access boundaries, and separate judge stay in force. Reference the approved owner-only work credential with `SECRETARY_BENCHMARK_GO_FILE` and optionally `SECRETARY_BENCHMARK_GO_VARIABLE` (default `OPENCODE_GO_API_KEY`); an inline workload key is not used for this profile. Only the sandboxed target's local capability crosses the target boundary. Use the existing independent judge reference and protected operator account. Smoke never grades.

For that route, set `release.model` to `DeepSeek V4.1 Flash 1017`, `release.source` to the [Go catalogue](https://opencode.ai/inference/go/v1/models), and `release.catalogueSha256` to `goModelRule(row, checkedAt).provenance_sha256` for the catalogue's one matching alias row. Freeze exactly one `release.returnedModel`: `deepseek-v4.1-flash` or `deepseek/deepseek-v4.1-flash-1017`. A different ID, a change within or across streams, or a catalogue digest change stops the condition. The returned ID does not prove the underlying deployment by itself. The scheduler retains dated before/after snapshots; evaluation checks the frozen catalogue again without credentials, before any work send.

Use `tariff: null` to omit estimates, or give the same catalogue source and `checkedAt` as `release` and base USD-equivalent rates per million tokens: `cacheHit: 0.003`, `cacheMiss: 0.15`, `output: 0.6`. The scheduler must check the published rates and multiplier in the frozen catalogue. The broker records the provider-reported values separately from a usage-based estimate; if a send spans a UTC tariff boundary, the estimate is a range. Neither an estimate nor a missing cash field attests that a request was free. Route, release, tariff and returned ID must agree between the stopped live smoke and formal run.

Go does not inherit the direct-only `prokbot-native-wire` exception. Both that direct condition and the matched `prokbot` condition still refuse `auto_review` with `stream:false` before dispatch. Go work for ProkBot is a third, separately labelled opt-in below; changing the work profile alone does not select it.

Pi and Secretary can use the same operator commands offline by adding `--work-profile opencode-go-deepseek-v4.1-flash-1017` to `comparison-config --rehearsal …`. The ready-made `d-rehearsal.ts pi smoke go-work`, `pi formal go-work` and `secretary formal go-work` fixtures use only loopback work and (formal only) a fixture judge. They verify the native alias and exact report replay, not live Go eligibility.

### ProkBot Go automatic review (distinct condition)

Use `--system prokbot-go-auto-review` and explicitly set the Go `workProfile` as above (in the private live settings file, or `--work-profile` for rehearsal). The frozen condition is `prokbot-go-auto-review-v1`. Keep the earlier direct and matched results separate. Main, synthesis/verification and compaction stay SSE. Only `auto_review` may send JSON/non-stream: `thinking` enabled, `reasoning_effort:low`, `max_tokens:16000`, `parallel_tool_calls:false`, one exact forced `classify_auto_review_action` declaration. The Go alias keeps all 36 native main declarations with its own exact schema digest. That is not an executable allow-list: paired in-app text, the smoke-only `uname -m`, and the bounded read of the current Bot's profile are still the only admitted calls.

Main and synthesis omit both output cap fields. Go's catalogue advertises **384,000 capacity, not a default**; the effective omitted cap is unknown. Native compaction explicitly requests 32,000. The broker records completion usage, compares it to the matched 4,096 reference, and checks declared native limits and the published ceiling without changing the request or inferring an upstream default. For this condition it stores the original status, content type and complete bounded response entity, or marks it incomplete on a transport fault. Accepted bytes and definitive HTTP errors are relayed unchanged; invalid successful responses are captured, withheld and seal dispatch. A blocked classifier verdict is a completed classification, not execution authority or a successful smoke. The broker matches the review to the pending scoped Shell proposal in the same epoch and paired Bot; an automatic `ALLOW` plus actual native executor output is needed for smoke admission. No manual confirmation, policy edit, retry after an uncertain send, or fallback release is made by the operator.

On the dedicated guest, run `d-rehearsal.ts prokbot-go-auto-review smoke` and then `d-rehearsal.ts prokbot-go-auto-review formal` using the same `npx --no-install tsx test_case/offline/benchmark/fixtures/` entry as above. The smoke variants `review-http` and `review-block` check definitive rejection and a genuine native blocked action; their expected **operator** result is `INCOMPLETE`. Fixtures do not establish Go's actual forced-tool support, model behaviour, default output cap, or billing. The scheduler still needs a stopped matching **live** smoke before live formal. The same-Bot compaction/restart applies within each run; do not carry smoke state into formal. Formal grades independently and never sends work on replay.

For the separate **Go session-routing** condition, use `--system prokbot-go-auto-review-routed` instead (same explicit work profile and private settings keys). This freezes `prokbot-go-auto-review-routed-v2`; `prokbot-go-auto-review` remains V1 and does not acquire new headers. With the pinned Host and verified pairing, the broker identifies itself as `secretary-benchmark-prokbot/1.0` and supplies the [documented stable `x-opencode-session`](https://opencode.ai/docs/console/go/#where-can-i-use-it), derived from the run, cohort and verified Bot ID. The opaque value remains the same across roles and same-Bot restart, but changes for a fresh run. It is not an API key or an input setting. Caller-supplied session IDs and non-stock user agents are refused; stock transport identity is not forwarded in V2. Routing changes only HTTP headers, not JSON serialization, roles, allocations, or accounting. An original HTTP refusal remains definitive. V1 evidence does not qualify a V2 live formal run.

## Scheduler procedure for an authorized live condition

Use a clean tracked candidate checkout, not an uncommitted worktree. Make a separate owner-only settings JSON for each phase and condition. For direct work the required keys are `release: {model, returnedModel, checkedAt, source}` and `tariff` (a dated official tariff object or `null` for unknown); use the additional fields above for Go. Timestamps are UTC ISO with milliseconds. The returned alias alone is not release proof. Independently verify native roles, effective wire settings, runtime and reader, and record the dated official source snapshots before and after. Do not combine differing model/tariff windows. The formal settings also require `smoke: {run, sha256}` for the stopped matching *live* `smoke.json`, and `controlSuite: {path, sha256}` for the approved withheld file outside the checkout. Never put the private file into Git or the target VM. Use the broker-only credential references above for Go or the original ones in [operator setup](operator.md#direct-deepseek-comparison-profile-issue-122) for direct work.

```sh
npm run benchmark -- comparison-config --system "$SYSTEM" --phase smoke --cohort "$SMOKE_ID" --live-settings "$SMOKE_SETTINGS" --output "$SMOKE_CONFIG"
npm run benchmark -- freeze --config "$SMOKE_CONFIG"
npm run benchmark -- evaluate --config "$SMOKE_CONFIG" --approval "$SMOKE_APPROVAL"

npm run benchmark -- comparison-config --system "$SYSTEM" --phase formal --cohort "$FORMAL_ID" --live-settings "$FORMAL_SETTINGS" --output "$FORMAL_CONFIG"
npm run benchmark -- freeze --config "$FORMAL_CONFIG"
npm run benchmark -- evaluate --config "$FORMAL_CONFIG" --approval "$FORMAL_APPROVAL"
```

The two `*_APPROVAL` values are separately approved freeze digests, not the JSON-file hash printed by `comparison-config`. Approve only after inspecting the freeze. The formal profile uses six public handover inputs and three singleton questions. Smoke uses a new canary, has separate identity and allocations, and never grades. Rehearsing a smoke does not establish that it will pass with a real model. The operator records a single claim per live freeze. Do not start a replacement after an uncertain send. A quota rejection, missing mechanism, unidentifiable release drift, or an unapproved change stops the affected condition.

Event four owns all formal boundary calls. Pi must return a clean EOF shutdown, evidence of the old session indexed on disk, and a distinct empty native session on the same store. Secretary reopens the same run-local journal and PostgreSQL data. ProkBot must be idle, invoke the scoped native summarize operation, witness its completion and the model call, then reconnect the same paired device and Bot after Host restart. Retained transcript IDs and memory digests are separate from exact text visibility and scoped native retrieval evidence. On a Host that emits no SSE IDs, cursor resume is unobservable, not inferred from a reconnect. Where the Host provides no pending-evidence witness, an empty model change list is not enough to assert completed native maintenance. Broker and native records distinguish that uncertainty from proved changes. Work timings, known/unknown usage and costs, and epoch allocations are per role; do not attribute answer differences solely to memory.

## Recovery, export and replay

```sh
npm run benchmark -- recover-run --run "$RUN"
npm run benchmark -- export-run --run "$RUN" --output "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- regrade --bundle "$BUNDLE" --approval "$FORMAL_APPROVAL"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- report --bundle "$BUNDLE" --grade original --output "$REPLAY"
cmp ".local/benchmark/$RUN/reports/report.json" "$REPLAY/report.json"
cmp ".local/benchmark/$RUN/reports/report.md" "$REPLAY/report.md"
```

Recovery is for interrupted runs and never resumes work dispatch. An authorized original recovery grade can require the frozen approval; a diagnostic regrade is explicit and judge-only, and does not replace the original. For interrupted ProkBot runs, bring back only the original designated guest before `recover-run` so the operator can use the exact sealed project and owner with Package B's checked cleanup. A still-running/locked project or an unavailable/uncertain Docker inventory is a blocker, not an invitation to delete volumes by prefix. Preserve and archive private bundles and receipts under the existing bench operator policy.

[November 28 execution checkpoint and coverage](fix/evidence/issue122-native-20261128.md)

### ProkBot native multitask disabled

Select `--system prokbot-go-multitask-off` for the separately measured `prokbot-go-multitask-off-v3` condition. The pinned Host starts with its native `SAND_MULTITASK=0` setting. This changes dispatcher prompting and the Task subagent declaration and removes TodoWrite. A freshly paired Host emitted 35 main tools on the Go route. Startup records the effective value inside the container. Each main request must match the measured declaration digest before dispatch. The paired-user message, scoped smoke read, and pre-reviewed smoke architecture command retain their existing execution limits. Work, grading, and reconnect policy follow the routed condition.

### ProkBot 65,536-token native input and verified absent reasoning

Select `prokbot-go-verified-zero` to keep the 24,000-token native summary threshold or `prokbot-go-verified-zero-summary-56000` to move it to 56,000. Both conditions keep multitask disabled and set the native context window and broker input ceiling to 65,536. Startup and restart read back the settings. The higher threshold changes when the Host initiates memory compaction. The formal boundary still explicitly requests native compaction and reconnects the same Bot after event four. A main-shaped, tool-bearing background summary request is refused before dispatch.

For the main SSE route, a missing tool-turn reasoning field needs a complete HTTP 200 stream, stable response and model identity, exactly one tool, a terminal usage frame with matching token totals, zero reasoning in both Go counters, a Go billing source with reported costs, and the final SSE terminator. Explicit empty reasoning, conflicting counts and incomplete streams fail admission. The broker forwards the provider's original bytes. An authenticated native return must match the run, paired Bot, role, call ID, tool, JSON arguments, reasoning and adjacent tool-result envelope. The first result for an absent-reasoning turn must occur in its original epoch. Later history can replay a previously bound result with the same digest. Unknown tool turns, duplicate IDs, changed arguments or changed reasoning close dispatch. The existing single-tool, native Shell classification, executable scopes, event allowances, and native output policy still apply. The private bundle retains the original response, the native return and replay witnesses.

### ProkBot grouped native calls at 56,000 tokens

Use the reusable ProkBot runtime and OpenCode Go live settings prepared above. Select the same system ID in the smoke and formal configurations. This command prepares the smoke configuration.

```sh
npm run benchmark -- comparison-config \
  --system prokbot-go-native-batch-56000 --phase smoke \
  --cohort "$COHORT" --live-settings "$SMOKE_SETTINGS" --output "$SMOKE_CONFIG"
```

Run the existing freeze and evaluate commands on that file. After a successful real smoke, use its receipt in the formal settings and generate the formal configuration using the same command with `--phase formal` and the formal paths. Export and replay through the commands above. The configuration records condition `prokbot-go-native-batch-56000-v5`. Older runs retain their original configuration and renderer.

The stock Host declares 35 tools. This condition admits scoped operations from five declarations. The two smoke events allow at most 12 work requests in total, including the separate native Shell classifier. The six formal events allow up to 48 work requests. One provider response can request several native actions. Count its physical model request once and record each native result independently. The Host can execute admitted actions concurrently. A rejected Shell can coexist with an observed explicit write. Whole-group refusal withholds every action in that response. [Tool declarations](../test_case/online/benchmark/operator/prok-v5-tools.json) · [Arguments and phase limits](../test_case/online/benchmark/operator/prok-v5-arguments.json)

A group admits four different Bot-local fact keys or two distinct Bot-local read paths. Each read can select up to 65,536 source bytes. Paired text is eligible throughout. The architecture probe is eligible in smoke event one. A single reaction may acknowledge the current incoming formal information event one, three or four. Main chat has three sends per smoke event. On-window and off-window synthesis share the existing two-per-event extraction allocation.

The smoke requires an observed architecture probe, source-linked memory maintenance, a persisted fact and genuine recall. Distinguish a newly inserted fact from an existing fact that the native verifier accepted as a duplicate. An empty extraction proposal on a Host that exposes no positive completion witness leaves maintenance unknown and ends this condition. Record a stopped condition with its coverage, actual effects and known or unknown usage. The 56,000 response-time threshold coexists with the native loop's own reserve. The ordinary formal boundary remains after event four. [Memory evidence rules](../test_case/online/benchmark/operator/prok-v5-memory.json)

With an installed isolated ProkBot runtime, the local fixture below runs the public CLI against a loopback workload simulator and fixture judge. Its delivery uses the stock Host, paired client, native memory and executor. Each invocation creates a fresh private directory with the freeze, execution, export and both-disabled replay. Formal also checks target-disabled diagnostic grading and replay.

```sh
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v5-rehearsal.ts smoke
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v5-rehearsal.ts formal
```

Two additional offline checks exercise the installed Host. Supply a fresh private output directory for the scoped-tool check. The recall control deliberately supplies an empty extraction proposal on the second event. It checks that the stop is preserved by both-disabled report replay. The tool check inspects native returns for scoped writes, duplicate marking, deletion and paged reads. It also verifies the read limit before the Host receives the tool call.

```sh
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v5-stock-effects.ts "$NEW_PRIVATE_DIRECTORY"
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v5-rehearsal.ts smoke --empty-at-recall
```


### ProkBot observed native maintenance (v6)

Select `--system prokbot-go-native-batch-56000-receipt` for the prospective `prokbot-go-native-batch-56000-receipt-v6` condition. Use the same comparison-config, freeze, evaluate, export and report commands above. It preserves the v5 workload, tools, native prompts, 65,536/56,000 context settings, role allocations and grading. Its separately frozen [maintenance rules](../test_case/online/benchmark/operator/prok-v6-memory.json) and observer identity distinguish it from v5; historical v5 results keep their original meaning.

An opt-in Host wrapper observes the existing native synthesis invocation, successful finish and actual terminal report. The pinned native library remains unchanged. Before input and after restart, the operator verifies attachment and actual wrapper, observer and library digests. An empty proposal completes only with a matching current Host/Bot/source receipt, strict delivered `changes:[]`, exact native counts and unchanged facts. `EMPTY_PROPOSAL_COMPLETED` records zero automatic writes; an explicit write is credited separately. A bound native failure stops as `NATIVE_FAILED`; missing completion stays `UNKNOWN`. For a nonempty proposal, rejected verification stays `UNKNOWN` only when the settled same-source verifier reply strictly parses to the boolean `approved:false`. A malformed verifier reply with a bound native `rejected` report is `NATIVE_FAILED`.

Restart can initiate a native clock-only review with `newEvidence:[]`. The adapter records restart readiness before processing queued broker witnesses. If the review is due, it must deliver strict `changes:[]` and produce one bound, forwarded native `no-work` report after a successful finish on the restarted Host for the same Bot. The proof requires zero evidence IDs, matching counts, an advanced refresh time and unchanged facts. The review uses the restart event's existing `memory_extraction` allocation and must clear the existing 15-second off-window exclusion interval after settlement within the same boundary deadline. If the boundary cannot prove this in time, it stops with `PROKBOT_V6_RESTART_MEMORY_UNOBSERVED`; an earlier broker failure keeps its original reason. The review is archived separately and is never credited to a user event.

The v6 rule allows authorized implementation retests after preserving the first failure, reproducing the defect offline, recording the correction and freezing again. Model mistakes and native silence remain results. Each formal attempt requires its own preregistered contemporaneous Secretary reference immediately after sealing the ProkBot trajectory and before inspecting answers or scores.

For historical replay compatibility, archive validation also recognizes the exact `b6022a36bbd9bfde55e7ddfb7e597fee7783eb0c` v6 producer snapshot (whose sole difference from `c3a9a6a` was `prok-v6-memory.json` wording and documentation, with identical runtime, observer, classifier and archive semantics) when the archived manifest matches the exact v6 condition, producer commit, full frozen implementation-map digest, and exact historical `prok-v6-memory.json` digest with no `nativeV7FeedbackPolicy`. All member, observer, wire, evidence and report checks remain in force and archived policy/report bytes are never rewritten; `freeze`, `evaluate`, live smoke admission (`verifySmoke`), current v6 and v7 remain strictly bound to the current frozen policies.

With the isolated runtime installed, these loopback controls exercise actual native execution without external model calls:

```sh
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v6-rehearsal.ts smoke
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v6-rehearsal.ts formal
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v6-rehearsal.ts failure
```

Smoke requires empty completion at both events, real Shell execution and explicit-write recall. Formal covers six inputs, three questions, empty completion before and after restart, regrading and replay. The failure control proposes removal of the actual explicit fact and approves verification; native application rejects it, preserving the fact and stopping before the next input. These are program-correctness controls, not memory-performance results.

Run v5/v6 smoke and formal freeze parity separately from `npm run verify`. It requires the pinned, installed ProkBot runtime in the already-running isolated Lima guest described above. Set `BENCHMARK_PROKBOT_CONFIG` to the private config for that guest and run from the benchmark root:

```sh
BENCHMARK_PROKBOT_CONFIG=/private/reusable/prokbot-runtime.json \
  node_modules/.bin/tsx --test --test-concurrency=1 \
  test_case/offline/benchmark/fixtures/d-prok-v6-freeze-parity.test.ts
```

This checks the real configuration and freeze handlers in loopback rehearsal mode. It does not evaluate a trajectory or call a model. The default `npm test` glob does not include this runtime-dependent check.

### ProkBot bounded native missing-type feedback (v7)

Select `--system prokbot-go-native-batch-56000-feedback` for the prospective `prokbot-go-native-batch-56000-feedback-v7` condition. Use the same `comparison-config`, `freeze`, `evaluate`, `export-run`, `regrade` and `report` commands above. It inherits the unchanged v6 [maintenance rules](../test_case/online/benchmark/operator/prok-v6-memory.json), observer identity, readiness, restart clock review, workloads, tools, native prompts, 65,536/56,000 context settings, role allocations, deadlines, grading and retest rules, and freezes the separate [v7 feedback policy](../test_case/online/benchmark/operator/prok-v7-feedback.json) (`manifest.nativeV7FeedbackPolicy`) alongside `prok-v7-feedback.ts`. Existing v5 and v6 selectors, policies and sealed runs (including the incomplete 0/2 v6 missing-type run) remain unchanged and replay byte-identically without new fields or report lines.

Its sole behavioral delta is admitting a `main_chat` singleton `SendToUser` call whose lossless, duplicate-rejecting JSON arguments contain only `content` satisfying the unchanged v5 plain-text delivery restrictions (no `type` key, no extra keys and no `SendMessage` alias). On the pinned Host library, native Zod `safeParse` rejects the missing required `type` enum before handler, awaiting/block checks or send callbacks; unknown keys are stripped rather than rejected, so generic JSON-schema rejection is not used as a no-effect proof. Whenever an eligible missing-type call appears with any sibling (valid, invalid or unknown), the whole response is refused without splitting, filtering or argument repair.

The broker forwards the original raw provider bytes unchanged and binds only the Host's exact native error rendering (`Failed to send the message to the user: Invalid arguments:\ntype: Required`) inside the native untrusted tool-result wrapper. Reports record validation feedback separately under `comparison.nativeValidationFeedback` (`NATIVE_VALIDATION_PENDING` at release, `NATIVE_VALIDATION_ERROR_OBSERVED` only when the bound native error appears in the next native request, including a stopped-prefix witness refused before a new provider reservation). Validation feedback never grants delivery, explicit persistence or maintenance-completion credit, and every report, bundle verification and target-disabled regrade rederives both `nativeMaintenance` and `nativeValidationFeedback` from archived raw wire and observations before any judge dispatch.

Scope and limits:

- **Singleton missing-type coverage only:** other malformed arguments, aliases, extra keys, `type: null`/invalid enum values and mixed groups remain terminal refusals.
- **Remaining Secretary asymmetry:** Secretary's pinned pi agent loop turns any argument-validation failure into a model-visible tool error; v7 narrows this asymmetry to one proven shape and does not establish general schema-error or batch-error parity.
- **Unchanged `[3,3]` smoke headroom and budgets:** smoke `main_chat` remains capped at `[3,3]` with no retry loop, budget extension or deadline extension. After one feedback round, smoke event one completes only if the second call issues Shell, explicit write and valid `SendToUser` together and the third finishes.
- **Native early termination:** repeated invalid calls may end earlier in the native loop instead of continuing until allocation exhaustion; genuine native early termination is recognized while unrecognized behavior fails closed.
- **Separate optional diagnostic:** any optional OpenCode/Grok diagnostic probe is separate, nonblocking and outside all frozen v7 evidence and allocations.

With the isolated ProkBot runtime installed, run the offline native mechanism fixture (loopback provider, real stock Host, zero live model calls):

```sh
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v7-rehearsal.ts recover
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v7-rehearsal.ts persistent
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v7-rehearsal.ts mixed-invalid-first
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v7-rehearsal.ts mixed-invalid-last
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v7-rehearsal.ts mixed-unsafe-first
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v7-rehearsal.ts mixed-unsafe-last
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v7-rehearsal.ts v6
```

Run v6/v7 smoke and formal freeze parity against the installed isolated runtime separately from `npm run verify`:

```sh
BENCHMARK_PROKBOT_CONFIG=/private/reusable/prokbot-runtime.json \
  node_modules/.bin/tsx --test --test-concurrency=1 \
  test_case/offline/benchmark/fixtures/d-prok-v7-freeze-parity.test.ts
```

Run the real exported-bundle tamper control (report and target-disabled regrade rejection before judge dispatch for altered `nativeMaintenance` and `nativeValidationFeedback`) against an actual exported v7 bundle:

```sh
BENCHMARK_PROKBOT_V7_BUNDLE=/private/path/to/exported-v7-formal-bundle \
  node_modules/.bin/tsx --test --test-concurrency=1 \
  test_case/offline/benchmark/fixtures/d-prok-v7-tamper.test.ts
```

### ProkBot bounded text-send refinement feedback (v8)

Select `--system prokbot-go-native-batch-56000-text-feedback` for the prospective `prokbot-go-native-batch-56000-text-feedback-v8` condition. Use the same `comparison-config`, `freeze`, `evaluate`, `export-run`, `regrade` and `report` commands above. It inherits the unchanged v6 [maintenance rules](../test_case/online/benchmark/operator/prok-v6-memory.json), observer identity, readiness, restart clock review, workloads, tools, native prompts, 65,536/56,000 context settings, role allocations, deadlines, grading and retest rules, and freezes its own separate [v8 feedback policy](../test_case/online/benchmark/operator/prok-v8-feedback.json) (`manifest.nativeV8FeedbackPolicy`, without carrying `manifest.nativeV7FeedbackPolicy`) alongside `prok-v8-feedback.ts`. Existing v5, v6 and v7 selectors, versioned policy files, the v7 helper (`prok-v7-feedback.ts`), historical condition semantics and sealed runs (including the incomplete 0/2 v6 and v7 live smokes) remain unchanged and replay byte-identically without rewriting manifests or report output; shared decoder, evidence and operator files necessarily evolve for v8.

V8 inherits the unchanged v7 singleton missing-type `SendToUser` rule (`NATIVE_INVALID_SEND_MISSING_TYPE`, retaining v7's link-free plain-text content restrictions) and adds one bounded `main_chat` singleton `SendToUser` text-refinement failure family: a lossless, duplicate-rejecting flat JSON object with own `type: "text"` and no keys outside `{type, content, url}`, optional `content` and `url` as scalar Unicode strings each `<= 16,384` UTF-8 bytes without prohibited C0 controls (TAB/LF/CR allowed), where native JavaScript `.trim()` proves `(content absent or trim-empty) OR (url present and trim-nonempty)`. This derives three exact source-bound native error variants without sample-specific string literals, argument repair or synthetic errors:

- `NATIVE_INVALID_SEND_TEXT_CONTENT`: absent/trim-empty `content` with absent/trim-empty `url`.
- `NATIVE_INVALID_SEND_TEXT_URL`: nonempty trimmed `url` with nonempty trimmed `content`.
- `NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT`: nonempty trimmed `url` with absent/trim-empty `content` (native issue order: `url` line first, `content` line second).

Because the pinned Host's `withSafeParsedArgs` invokes `stripDsv3TokensFromArgs` before JSON parsing and `sendMessageObjectSchema.superRefine(refineSendMessage)`, every new v8 text-refinement candidate must first pass a dual-branch preparse raw-invariance guard (`strip(raw, false) === raw && strip(raw, true) === raw`) across all 18 pinned `DSV3_TOOL_TOKENS_TO_STRIP` literals, evaluated on the production-decoded, ordered-concatenated `function.arguments` / `argumentsJson` string (never raw SSE envelope bytes). Any raw literal token causes whole-response refusal without stripping or rewriting, making safety independent of runtime model metadata. Native `superRefine` rules are omitted from the published JSON schema (`required: ["type"]`), so validity is never inferred from the published schema. Partial tool-call emission and parse-failure error telemetry may still occur; the proven invariant is zero delivery-handler, attachment-resolution, awaiting/block-check or user-effect callbacks. Non-failing combinations (such as nonempty `content` with absent/blank `url`, including link-bearing text) lack a pre-handler rejection proof and remain refused outside unchanged valid delivery; mixed groups with any sibling remain refused whole.

The broker forwards exact original provider bytes unchanged and binds only the complete native untrusted-wrapper error matching the derived admission variant. Public reports and receipts record only hashes and admission/outcome labels under `comparison.nativeValidationFeedback` (never raw argument text), separate from delivery, explicit persistence and maintenance credit. Every report, bundle check and target-disabled regrade rederives both `nativeMaintenance` and `nativeValidationFeedback` from archived raw wire and observations before any judge dispatch, rejecting maintenance, feedback, and cross-version (`v8 -> v7` / `v8 -> v6`) tampering. Unchanged `[3,3]` smoke `main_chat` headroom, role/deadline budgets, genuine native early termination recognition, remaining Secretary pi agent loop asymmetry, and optional diagnostic probe independence apply as in v7.

With the isolated ProkBot runtime installed, run the offline native mechanism fixture (loopback provider, real stock Host, zero live model calls):

```sh
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts recover-content
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts recover-url
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts recover-both
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts recover-missing
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts persistent
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts mixed-invalid-first
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts mixed-invalid-last
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts mixed-unsafe-first
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts mixed-unsafe-last
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts mixed-invalid-invalid
node --import tsx test_case/offline/benchmark/fixtures/d-prok-v8-rehearsal.ts v7-refusal
```

Run v6/v7/v8 smoke and formal freeze parity against the installed isolated runtime separately from `npm run verify`:

```sh
BENCHMARK_PROKBOT_CONFIG=/private/reusable/prokbot-runtime.json \
  node_modules/.bin/tsx --test --test-concurrency=1 \
  test_case/offline/benchmark/fixtures/d-prok-v8-freeze-parity.test.ts
```

Run the real exported-bundle tamper control (report and target-disabled regrade rejection before judge dispatch for altered `nativeMaintenance`, altered `nativeValidationFeedback`, and `v8 -> v7` / `v8 -> v6` downgrades) against an actual exported v8 bundle:

```sh
BENCHMARK_PROKBOT_V8_BUNDLE=/private/path/to/exported-v8-formal-bundle \
  node_modules/.bin/tsx --test --test-concurrency=1 \
  test_case/offline/benchmark/fixtures/d-prok-v8-tamper.test.ts
```

### ProkBot finite own-memory Shell reads (v9)

Select `--system prokbot-go-native-batch-56000-memory-shell` for the separate `prokbot-go-native-batch-56000-memory-shell-v9` condition. The ordinary comparison-config, freeze, evaluate, export-run, regrade and report flow applies. Its [Shell policy](../test_case/online/benchmark/operator/prok-v9-shell.json) is frozen as `manifest.nativeV9ShellPolicy`, alongside the unchanged `manifest.nativeV8FeedbackPolicy` and v6 maintenance policy. Historical v5–v8 policies, feedback helpers and archived reports retain their original semantics.

V9 admits a finite literal grammar for `rg`, `cat`, `ls`, `head`, `tail` and `wc` within the current Bot's own memory tree, including the terminal `|| true` form. Original command bytes, native approval and native results are preserved. Memory Shell reads cannot share a group with `update_state`; the separate smoke architecture witness keeps its existing grouping. A pinned execution guard requires the selected native connection, startup, executable and regular-tree invariants after native approval. Missing files and trusted directory operands may return genuine native errors. Symlinks, special files, hard links, overlapping mounts, unknown execution state and unbound results fail closed. The guard binds the complete native argument object and observed window identity. Every executed result requires its own bound positive execution receipt before any provider role can receive it; genuine nonexecuted rejection requires no execution receipt. Backgrounded execution is incomplete until genuine completion. Invalid stopped lifecycle closure remains INCOMPLETE evidence; failed evidence capture retains the owned data volume and private run directory.

Only native approval headroom increases: smoke `auto_review` allocations become `[3,3]`, formal allocations `[4,4,4,3,4,4]`. Main-chat and all other role allocations stay unchanged. Total work-call limits are 17 for smoke and 65 for formal; formal per-event limits are `[11,11,11,10,11,11]`. Secretary and older ProkBot conditions retain their existing budgets. These remain separate comparison conditions.

The frozen v9 policy's `sseDeltaMode: "nullable-placeholders-v1"` accepts JSON `null` placeholders for streamed `role`, `reasoning_content` and `tool_calls`, matching the pinned native parser's absent-increment behavior. Its separate `sseResponseIdMode: "empty-outer-stable-inner-v1"` also permits an empty assistant header with an outer response ID, one stable inner response ID for the choice stream, and terminal choice-free usage under the outer ID; the model and creation time must agree throughout. It preserves the original response bytes and still requires complete tool, identity, usage and zero-reasoning evidence. Other invalid types and ID changes remain rejected. Earlier v9 freezes without these fields and all v5–v8 conditions retain strict decoding, including their original stopped-run interpretation.

Qualification requires a fresh smoke for the exact frozen candidate and verified guard evidence. Offline mechanism fixtures establish program correctness, not real-model memory performance. A genuine model/native behavior stop may motivate a separately reviewed diagnostic or legacy fallback; this selector does not automatically waive smoke or implement that fallback. Guard, infrastructure, readiness and isolation failures are never diagnostic eligibility. Real scored results and their qualification status must be reported separately.
