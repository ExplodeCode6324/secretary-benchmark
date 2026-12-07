# Measurement v2 operator entry

`npm run benchmark -- measure-v2` consumes the accepted B2/C2/C3 packages without manually assembling questions or grading packets. `measure` remains the unchanged v1 three-question regression. Stage D validates programs and local scripted endpoints; actual E1/E2 provider experiments require the corresponding stage authorization. No fixture outcome is a memory score.

Copy [operator.example.json](operator.example.json) to a private location and set its paths once. Relative paths resolve against that config file, not the shell directory. Work/judge endpoints and identities must match the accepted experiment condition; use separate protected credential references for the independent judge. Credentials are read only for the requested operation, remain in parent transport closures and are never serialized into plans or target contexts. Files must be owned by the operator with mode 0600. The native reader checkout must match pinned Hermes `97a9ae8ee55d31bebce49f1fb6b5ef775323976a`. Native runtime/VM installation is reused, not deployed or provisioned by this command.

The single configured entry is:

```sh
npm run benchmark -- measure-v2 all --config /absolute/private/operator.json
```

It prepares a new owned `.local/benchmark/<UUID>`, prints that identifier to stderr, runs the complete configured schedule in its frozen order, closes every target, seals all execution blocks, qualifies the judge and grades, then prints the report. All arms in every comparison block are sealed before any score is emitted. A transport/runtime failure retains every planned observation and its reason; an adapter limitation is not a product failure. Valid low scores never trigger replay.

Diagnostic steps use the same stored configuration:

```sh
npm run benchmark -- measure-v2 prepare --config /absolute/private/operator.json
npm run benchmark -- measure-v2 run --run RUN_UUID
npm run benchmark -- measure-v2 resume --run RUN_UUID
npm run benchmark -- measure-v2 grade --run RUN_UUID
npm run benchmark -- measure-v2 report --run RUN_UUID --grade GRADE_UUID
npm run benchmark -- measure-v2 stop --run RUN_UUID
npm run benchmark -- measure-v2 export --run RUN_UUID --grade GRADE_UUID --out /absolute/private/export
```

`run` is unchanged and still single-use: it creates `started-v2.json` exclusively and never overwrites it. `resume` is the only entry that continues an interrupted run, and it is refused unless the run can be continued safely:

- `RUN_NOT_STARTED` when no `started-v2.json` exists, `RUN_ALREADY_SEALED` once the root `execution-v2.json` or `sealed-v2.json` exists, `RUN_STILL_ACTIVE` while the pid recorded in `started-v2.json` or in the latest `resumed-v2-<n>.json` is still alive, and `INVALID_RUNNER_PID` for an unusable recorded pid.
- The candidate must still be the prepared one: `RUNNER_CHANGED_SINCE_PREPARE` / `SOURCE_CHANGED_SINCE_PREPARE` refuse a resume with changed runner files or commits.
- A sealed arm-run is reused only after every sealed member is re-hashed and no unsealed evidence has appeared; otherwise the run stops with `RESUMED_RUN_SEAL_CORRUPTED` instead of silently re-running it.
- **Stop the orphaned target before resuming.** A hard-killed runner can leave a detached target process that keeps writing into `runs/<N>/`, and sealing that directory while it still writes would break the seal later. Resume therefore reads `runs/<N>/pg/postmaster.pid` and the pid in the latest `runs/<N>/pi-start-*.json` for every interrupted arm-run and refuses with `INTERRUPTED_TARGET_STILL_ACTIVE` while either is alive, or `INTERRUPTED_TARGET_PID_UNREADABLE` when a recorded pid cannot be read. Stop the database first, for example `pg_ctl -D /absolute/private/run/runs/<N>/pg -m fast -w stop`, and let any pi child exit; there is no automatic cleanup.
- Every interrupted arm-run is read and validated before the resume record is written, so a refusal leaves the run byte-for-byte unchanged: `INTERRUPTED_EVIDENCE_UNREADABLE` for truncated or unparseable evidence, `SYMLINK_EVIDENCE` for symlinked evidence, and `INTERRUPTED_RESULT_MISMATCH` when an already persisted `result.json` has the wrong schema or does not belong to the scheduled run.

**An arm-run that was interrupted mid-flight is never re-dispatched.** If `runs/<N>/` exists without `runs/<N>/sealed-v2.json`, the process may have died between persisting a dispatch intent and recording its outcome, so unknown external side effects may exist. The directory and all of its `dispatch-*.json`, `observation-*.json` and `boundary-*.json` evidence are preserved untouched, and execution continues with the next arm-run. Nothing in that directory is deleted, overwritten or replayed, and a later arm-run always starts in a fresh isolation domain. Only arm-runs that never started are executed. What `result.json` becomes depends on what was already on disk:

- If no `result.json` was persisted, one is written from that evidence alone with `failure: "RUN_INTERRUPTED_UNKNOWN_DISPATCH"` and `complete: false`.
- If a `result.json` was already persisted, it is validated and then kept exactly as written, including its own `failure` and even `complete: true`; it is not re-synthesized.

Each resume writes an immutable `resumed-v2-<n>.json` (`pid`, `at`, `reusedRuns`, `interruptedRuns`, `remainingRuns`) that is included in the root seal together with every historical `progress-*.json` and `block-*.json`.

**Only a hard kill leaves a resumable run.** The root is sealed once the whole schedule is accounted for, so a resume that is itself hard-killed stays resumable. A graceful stop is not resumable: Ctrl-C, `SIGTERM` or a pending `stop-request.json` keeps its existing meaning — no further arm-run is dispatched, the remaining slots are recorded as `OPERATOR_STOP`, and the run is sealed and finished.

Preparation verifies package hashes and denominator counts (accepted E1 18 runs/84 observations; E2 324/1215). `candidate-v2.json` records commits, config/package hashes, runner file hashes and judge revision. `observed-candidate-v2.json` records actual per-run capacity witnesses and native limitations after execution, including missing witnesses rather than inferring them from configuration. These private artifacts distinguish requested configuration from observed candidate evidence. Native and scripted-native preparation and execution require a clean tracked and untracked checkout through the existing cleanSource guard. Commit the candidate before preparing; an uncommitted implementation cannot be labeled with HEAD. Changing runner files or source commits after preparation requires a new preparation/run. Dispatch is single-use even after uncertainty; never delete a started marker to retry.

Regrade sealed answers independently; the prior grade remains immutable:

```sh
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- measure-v2 grade --run RUN_UUID --regrades PRIOR_GRADE_UUID
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- measure-v2 report --bundle /absolute/private/export --grade GRADE_UUID
```

Export contains sealed execution and the explicitly selected sealed grade. Raw runtime databases are excluded; original private runtime evidence remains in the owned run. Exported bundles cannot run/stop targets. The exported operator config contains only credential paths, not values, and remains private. Grading an exported bundle still needs its original protected package/reader paths; offline report reconstruction needs neither target nor judge. There is no automatic best-grade selection or unequal-denominator architecture ranking.

For program-only smoke fixtures, `mode: "fixture"` requires both route provider/model pairs `fixture`/`scripted`. Its target replies are constant nonanswers and its judge labels them FAIL; it cannot qualify the real control suite. `fixtureFailureArm` can exercise partial failure. This mode is explicitly labeled in every operator result/candidate and never creates native capacity evidence. It does not replace native-runtime scripted endpoint acceptance. The normal CLI subprocess tests construct a synthetic package with four questions, three arms and two boundaries, then check all/step commands, partial failure, stop, regrade, export and offline rebuilding. The separate native runtime checks use `mode: "native", validation: "scripted-native"` and require both endpoints on loopback. Such candidates are labeled scripted validation. Normal native experiments require provider/model/endpoint equality with C3 for both routes; they cannot silently substitute a test endpoint.

Recovery preserves the first failed run and creates a new run after a harness correction. Root commands never manage the agile instance. No call, token, cost or total-duration budget is added. Runtime inactivity guards and an explicit stop request retain their existing fault-handling purpose.

### Private oracle sentinel

Frozen C2 has no canary field. The compiler derives `PRIVATE_C2_ORACLE_` plus the SHA-256 of frozen `items.json`, seals it in the private plan, and always enables the outbound guard. Optional operator canaries must be strings of at least 16 characters and supplement this marker. The sentinel never enters target contexts, delivered questions, resources, or fixtures. No question or expected answer is changed. This detects accidental private-plan copying; it does not prove detection of partial answer leakage with the marker removed. Structural separation of target inputs from private scoring artifacts remains the primary isolation boundary.
