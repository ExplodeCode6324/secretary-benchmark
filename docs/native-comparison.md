# Issue 122: native comparisons through the benchmark operator

The [operator](operator.md#direct-deepseek-comparison-profile-issue-122) owns delivery, the DeepSeek work broker, the independent judge, and the evidence bundle. The [profile manifest](../examples/issue122-native-profiles.json) defines three conditions in scheduled order: stock pi with pi-hermes-memory, the pinned Secretary anchor, then native ProkBot. Generate and run one condition at a time. The native platforms and their memory mechanisms are not interchangeable.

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

## Scheduler procedure for an authorized live condition

Use a clean tracked candidate checkout, not an uncommitted worktree. Make a separate owner-only settings JSON for each phase and condition. Required keys are `release: {model, returnedModel, checkedAt, source}` and `tariff` (a dated official tariff object or `null` for unknown); timestamps are UTC ISO with milliseconds. The returned alias alone is not release proof. Independently verify native roles, effective wire settings, runtime and reader, and record the dated official source snapshots before and after. Do not combine differing model/tariff windows. The formal settings also require `smoke: {run, sha256}` for the stopped matching *live* `smoke.json`, and `controlSuite: {path, sha256}` for the approved withheld file outside the checkout. Never put the private file into Git or the target VM. The broker-only work and judge credential references and the operator account are configured as documented in [operator setup](operator.md#direct-deepseek-comparison-profile-issue-122).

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
