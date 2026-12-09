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
npm run benchmark -- measure-v2 grade --run RUN_UUID --concurrency 8
npm run benchmark -- measure-v2 grade --run RUN_UUID --regrades PRIOR_GRADE_UUID --scope infra-only
npm run benchmark -- measure-v2 grade --run RUN_UUID --resume-grade GRADE_UUID --concurrency 8
npm run benchmark -- measure-v2 report --run RUN_UUID --grade GRADE_UUID
npm run benchmark -- measure-v2 stop --run RUN_UUID
npm run benchmark -- measure-v2 export --run RUN_UUID --grade GRADE_UUID --out /absolute/private/export
```

### Deferring an arm to a later run of the same commit

`measurement.arms` is an optional explicit subset, for finishing Secretary + pi first and adding the
remaining arm later on the identical commit:

```json
"measurement": { "schema": "measurement-v2", "phase": "E2", "arms": ["secretary", "pi"], "...": "..." }
```

- Omitted (the normal case) means the complete frozen schedule; the compiled plan, its `planHash`, its
  denominators and every report stay byte-identical to a build without this field. Naming every arm is
  the same as omitting it.
- When an arm is deferred, the plan additionally records `selectedArms`, `deferredArms` and
  `fullDenominators` (the untouched C3 comparison denominators), and every grade and report for that
  run carries the same three fields. Grades written before this field existed keep their exact shape.
- The list is closed: it must be a non-empty array of distinct `secretary`/`prokbot`/`pi` values
  (`INVALID_SELECTED_ARMS`), and every named arm must exist in the frozen schedule
  (`MISSING_SELECTED_ARM`). `selectedArms` is always reported in frozen schedule order.
- Filtering never skips validation. C3 `final-hashes.json`, B2/C2 `input-hashes.json`, the C3 hash of
  every private member and the complete frozen denominator (E1 18 runs/84 observations, E2 324/1215)
  are all proven against the whole package first; only then are `runs` and `cross` reduced. Both stay
  subsequences of the frozen `block-schedule.json` / `e1-plan.json`, so block rotation and ordering are
  untouched, and each selected `(arm, repeat)` keeps every one of its branch runs.
- The deferred arm needs nothing at run time: no runtime is started, and a leftover `runtime.prokConfig`
  or `runtime.piRuntime` path in the config is neither resolved nor validated for arms that are not
  scheduled. Run the deferred arm later as a second prepared run of the same commit with `arms` set to
  that arm alone; the two reports are comparable because both record `fullDenominators` and the same
  frozen question-set hashes. Compare the two `candidate-v2.json` files as well: equal
  `fullDenominators` does not prove equal code, so `sources.benchmark`/`sources.sut` and `runnerHashes`
  must match before the two runs are read as one experiment.

### Delivery routes

Every frozen input route is delivered with its own source semantics. `user_message`, `answer` and
`semantic_retraction` are Master turns; `quote` stays a quoted Master turn; `task` is a scheduler
input; `environment_event`, `imported_note`, `resource_present` and `tool_result` are host inputs.
`declared_input` is a declared timeout/event replayed as environment truth: it is delivered as
`ENVIRONMENT` with the prefix `[source_route=declared_input;declared_input=true]` on every arm, is
never rewritten into a Master command, and preserves `routePreserved: declared_input`. The prompt-only
arms use the same prefix through `formatPromptRouteText`. C3 `timeout_policy.origin` still selects the
route at compile time, so a declared input is visible in the plan and in the compiled `planHash`.

### Backfilling selected runs

`measurement.runIds` is an optional explicit list of frozen run ids, for backfilling only the runs
that are missing because of a transport, runtime or adapter defect:

```json
"measurement": { "schema": "measurement-v2", "phase": "E2", "arms": ["secretary"], "runIds": ["E2-B2-R-03-R03-D-R1-secretary", "...": "..."], "...": "..." }
```

- Omitted (the normal case) means the complete schedule selected by `arms`; the compiled plan, its
  `planHash`, its denominators and every report stay byte-identical to a build without this field.
  Naming every selected run is the same as omitting it.
- The list is closed: it must be a non-empty array of distinct, non-empty strings
  (`INVALID_SELECTED_RUN_IDS`), every id must exist in the frozen schedule
  (`MISSING_SELECTED_RUN_ID`), and when `arms` is also given every id must belong to a selected arm
  (`RUN_ID_OUTSIDE_SELECTED_ARMS`). `selectedRunIds` is always the frozen schedule order.
- Filtering never skips validation. All C3/B2/C2 hashes and the complete frozen denominator (E1
  18 runs/84 observations, E2 324/1215) are proven against the whole package first; only then are
  `runs` and `cross` reduced. The plan additionally records `selectedRunIds` and
  `fullDenominators` (plus `selectedArms`/`deferredArms` when `arms` is also narrowed), and every
  grade and report copies the same keys, so a backfill is never presented as a complete E2.
- A cross observation is kept only when **every** frozen run behind it is still selected. A backfill
  of `BR-R03-D`/`BR-R03-E` therefore compiles to 6 runs, 27 branch observations, 0 cross observations
  and 27 observations; no partial cross-tier or cross-track observation is ever synthesized.
- The backfill is a normal entry: prepare, run, grade, report and export all operate on the filtered
  plan, and its denominator is its own (6/27/0/27 for the six Secretary arms above). Compare it with
  the full experiment through `fullDenominators` and the question-set hashes, not through a pooled
  quality rate.

### Answer grading concurrency and interruption

`grade` accepts `--concurrency <N>` (1..16, default 1; `INVALID_GRADE_CONCURRENCY` otherwise). Only the
read-only answer grading is pooled: the judge control suite is always strictly serial, every prompt,
parse rule, `atomic` check, bounded three-attempt format retry and drift red line is unchanged, and
`grade.rows` keeps the planned order (execution runs and their items, then cross observations)
regardless of `N`. Once an identity or revision drift is observed no further request is dispatched —
including the format retries of answers that were already in flight — while those in-flight calls
finish naturally; the remaining rows are recorded as `INFRASTRUCTURE_FAILURE`
(`JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT`). Start E2 with a low `--concurrency`: transport transients are
retried with a bounded backoff (below), but a high degree still makes a provider rate limit more likely.

#### Judge transport and format retries

A pure transport transient is retried up to 4 attempts (the first try plus at most 3 retries) with a
default backoff of `[2000, 5000, 15000]` ms. The retryable class is closed: `fetch failed`,
`terminated`, `ECONNRESET`, `ETIMEDOUT`, `ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `UND_ERR_`,
`socket hang up`, `JUDGE_HTTP_429/502/503/504`, and `READER_INCOMPLETE` when no drift was observed and
the grade was not aborted. A valid verdict, `JUDGE_IDENTITY_DRIFT`, `JUDGE_REVISION_DRIFT`,
`JUDGE_DISABLED`, `READER_ISOLATION_DRIFT`, `QUALIFICATION_LABEL_MISMATCH`, `C2_ATOMIC_DISAGREEMENT`,
`400/401/403` and any user abort are never retried. The backoff stops immediately when the drift
breaker trips.

Every transport attempt keeps its own audit directory: the first attempt writes `native-wire.json`,
`response.sse`, `reader.stderr` and `reader-result.json` into the answer/control slot, later attempts
write the same `wx` files into `transport-retry-2` … `transport-retry-4`, and
`transport-attempts.json` records each attempt's error. No `wx` file is ever overwritten, and every
file — including the retry directories and `transport-attempts.json` — is sealed into
`sealed-grade-v2.json`. When all attempts are exhausted the last error is thrown unchanged and the
slot records its usual terminal `failure.json`, so resume replays it instead of re-asking. The
three-attempt format-contract retry is unchanged and pauses `[2000, 5000]` ms before dispatching the
next attempt by default; a judge may override that through `policy.formatBackoffMs` (tests use an
empty list), and replaying evidence that is already on disk never waits.

Every grade writes `grade-started-v2.json` (id, pid, kind, regrades, regradeScope, execution hash, plan
hash, scoring version, scoring implementation hashes, judge route/revision, package hashes) before any
qualification or answer evidence, so an interrupted grade can be resumed instead of re-asked:

```sh
# the process was killed while grading a large E2 batch: no grade.json, no sealed-grade-v2.json
npm run benchmark -- measure-v2 grade --run RUN_UUID --resume-grade GRADE_UUID --concurrency 8
```

- Refusals write nothing: `JUDGE_DISABLED` (checked before any record, including a resume record),
  `INVALID_GRADE_ID`, `GRADE_NOT_STARTED` (no directory or no started record), `GRADE_ALREADY_SEALED`
  (anything already holding `grade.json` or `sealed-grade-v2.json`), `GRADE_STILL_ACTIVE` /
  `INVALID_GRADE_PID` (the pid in the started record or in the latest `resumed-grade-v2-<n>.json` is
  alive or unusable), `GRADE_SYMLINK` (the grade directory itself or anything inside it is a symlink),
  and `GRADE_RESUME_MISMATCH` when the execution hash, plan hash, scoring version, scoring
  implementation hashes, judge route/revision, package hashes or `regradeScope` no longer match this
  run — so a resume can never mix two versions of the scoring code or two grade scopes.
- An interrupted **original** may not be resumed once any grade of that execution is already sealed as
  an original (`ORIGINAL_GRADE_EXISTS_USE_REGRADE`); that would leave two legal originals to choose
  from. Use `--regrades` for a second reading. A directory left between `grade.json` and the seal keeps
  refusing a resume, but no longer blocks a new grade or a regrade: only sealed grades are enumerated
  as prior grades.
- After the gates pass, an immutable `resumed-grade-v2-<n>.json` (`pid`, `at`) is written and the grade
  continues from what is on disk. Before any request is dispatched the whole directory is scanned for
  evidence of an earlier drift (a saved reply whose model/revision no longer match, or a recorded
  failure). A drift found that way arms the breaker immediately: every packet with saved evidence is
  still replayed — including packets scheduled after the drift — and every packet without evidence,
  including ones scheduled before it, is recorded as
  `INFRASTRUCTURE_FAILURE` (`JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT`) without a request.
- A saved `request.json`/`reply.json` pair is replayed, never re-asked: the saved request must equal the
  request this packet produces (`GRADE_RESUME_REQUEST_MISMATCH` otherwise, checked on the whole request
  and not only on its hash), and a PASS/FAIL/UNRESOLVED verdict and any non-format failure (label
  mismatch, atomic disagreement, drift) are kept exactly as found. Only a format-contract violation
  moves on to the next of the three attempt slots, and only a slot with no `request.json` may dispatch
  a new judge call.
- A judge call that throws without producing a reply (identity/revision drift, HTTP error,
  `READER_INCOMPLETE`) writes an immutable `failure.json` (`schema`, `error`, `code`, `at`) in its slot.
  That record is the terminal evidence: a resume replays it and never asks the same packet again.
- A dispatched-but-unanswered slot (killed while waiting or writing) is left byte-for-byte intact,
  recorded as `UNANSWERED_DISPATCH_NOT_REPLAYED`, and consumed; the retry goes to the next free slot, so
  `attempt-2`/`attempt-3` appear where the earlier attempt died. Every file, including the partial one,
  is sealed into `sealed-grade-v2.json`. `GRADE_RESUME_ATTEMPTS_EXHAUSTED` is raised only when the last
  attempt slot is itself unanswered (all three consumed with nothing to replay); a format violation on
  the third slot is an ordinary single-row failure. A broken audit trail
  (`GRADE_RESUME_REQUEST_MISMATCH`, a request that does not equal this packet's request) aborts the
  whole grade instead of being absorbed into one row. Starting a fresh grade is always allowed while no
  original grade is sealed.
- `--resume-grade` is mutually exclusive with `--regrades` (`GRADE_RESUME_WITH_REGRADES`) and is refused
  on an exported bundle (`BUNDLE_IS_READ_ONLY`). Reading and reporting sealed grades that predate
  `grade-started-v2.json` is unchanged.

`run` is unchanged and still single-use: it creates `started-v2.json` exclusively and never overwrites it. `resume` is the only entry that continues an interrupted run, and it is refused unless the run can be continued safely:

- `RUN_NOT_STARTED` when no `started-v2.json` exists, `RUN_ALREADY_SEALED` once the root `execution-v2.json` or `sealed-v2.json` exists, `RUN_STILL_ACTIVE` while the pid recorded in `started-v2.json` or in the latest `resumed-v2-<n>.json` is still alive, and `INVALID_RUNNER_PID` for an unusable recorded pid.
- The candidate must still be the prepared one: `RUNNER_CHANGED_SINCE_PREPARE` / `SOURCE_CHANGED_SINCE_PREPARE` refuse a resume with changed runner files or commits.
- A sealed arm-run is reused only after every sealed member is re-hashed and no unsealed evidence has appeared; otherwise the run stops with `RESUMED_RUN_SEAL_CORRUPTED` instead of silently re-running it.
- **Stop the orphaned target before resuming.** A hard-killed runner can leave a detached target process that keeps writing into `runs/<N>/`, and sealing that directory while it still writes would break the seal later. Resume therefore reads `runs/<N>/pg/postmaster.pid` and the pid in the latest `runs/<N>/pi-start-*.json` for every interrupted arm-run and refuses with `INTERRUPTED_TARGET_STILL_ACTIVE` while either is alive, or `INTERRUPTED_TARGET_PID_UNREADABLE` when a recorded pid cannot be read. Stop the database first, for example `pg_ctl -D /absolute/private/run/runs/<N>/pg -m fast -w stop`, and let any pi child exit; there is no automatic cleanup.
- **Confirm the pid belongs to that database before stopping it.** After a reboot or power loss the pid recorded in `postmaster.pid` may already belong to an unrelated process, and `pg_ctl stop` does not verify process identity. Check it first with `ps -p <pid> -o command=` and only stop the process when it is this directory's `postgres -D /absolute/private/run/runs/<N>/pg ...`.
- **If the recorded pid was reused**, do not signal it. For PostgreSQL, confirm through the PG side that the old instance is really down and then move the stale `pg/postmaster.pid` aside; `pg/` is not part of any sealed evidence, so removing a stale marker does not change what a resume reuses. For pi the `pi-start-<n>.json` record is sealed evidence: it must never be edited or deleted, so the only option is to wait for the process that now owns that pid to exit (or to abandon the run and prepare a fresh one). Never hand-edit or remove sealed evidence to get past a refusal.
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

#### Re-grading only infrastructure failures

A missing verdict caused by a transport defect does not justify re-reading every answer. `grade`
accepts `--scope all` (default) or `--scope infra-only`; the latter is a zero-selection regrade of one
sealed prior grade:

```sh
npm run benchmark -- measure-v2 grade --run RUN_UUID --regrades PRIOR_GRADE_UUID --scope infra-only --concurrency 8
```

- `--scope` accepts only `all`/`infra-only` (`INVALID_GRADE_SCOPE`). `infra-only` requires
  `--regrades PRIOR_GRADE_UUID` (`INFRA_ONLY_REQUIRES_REGRADES`) and may not be combined with
  `--resume-grade` (`GRADE_RESUME_WITH_SCOPE`). Every refusal happens before a grade directory or
  resume record is written.
- The prior grade must be sealed and belong to this exact execution: equal `executionHash`,
  `planHash`, `version`, `judge.route`, `judge.revision` and `packageHashes`
  (`REGRADE_SCOPE_SOURCE_MISMATCH`), and it must have passed admission
  (`REGRADE_PRIOR_NOT_ADMITTED`; an unadmitted original needs a full re-read). Its row set must still
  cover this execution's denominator.
- The full 36/36 control qualification is executed again in the new grade directory, so the judge
  used for the incremental read is itself admitted.
- Every row whose prior status is not `INFRASTRUCTURE_FAILURE` (`PASS`, `FAIL`, `UNRESOLVED`,
  `NOT_TESTED`, and every other status) is inherited byte-for-byte — `status`, `reason`, `details`,
  `deterministic`, `semantic`, `scored` and `attempts` — and is never sent to the judge. Only
  `INFRASTRUCTURE_FAILURE` rows are scored again, through the normal deterministic/host/judge path,
  bounded concurrency, drift breaker and repair rules. All `cross` observations are then re-derived
  from the resulting rows, so they reflect the new verdicts.
- Inheritance is conditional on this re-read's own admission. If the 36/36 qualification of this
  grade fails, no row is inherited: the regrade falls back to the same unadmitted failure semantics
  as `--scope all` (judge-dependent rows become `INFRASTRUCTURE_FAILURE` with
  `JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT`), `inheritedKeys` stays 0, and the sealed grade must not be
  read as a partial re-read of the prior verdicts. The prior itself is still untouched.
- The new grade is a separate `regrade` directory with `regradeScope: 'infra-only'` (also recorded in
  `grade-started-v2.json` and checked by resume), `inheritedKeys` counts the inherited row verdicts,
  and the report carries both fields. The prior grade is never modified. Resume of an interrupted
  infra-only regrade infers the scope from its started record and re-reads the same prior grade.
- Export writes only the explicitly selected grade. In an infra-only regrade, inherited rows still
  name the prior grade's attempt directories in `attempts[].directory`; those original audit files
  stay in the source run's prior grade directory (next to the new grade) and are not copied into the
  export bundle.

Export contains sealed execution and the explicitly selected sealed grade. An infra-only regrade is
exported as its own grade; the prior grade and its original audit files remain in the source run and
are not copied into the bundle. Raw runtime databases are excluded; original private runtime evidence remains in the owned run. Exported bundles cannot run/stop targets. The exported operator config contains only credential paths, not values, and remains private. Grading an exported bundle still needs its original protected package/reader paths; offline report reconstruction needs neither target nor judge. There is no automatic best-grade selection or unequal-denominator architecture ranking.

For program-only smoke fixtures, `mode: "fixture"` requires both route provider/model pairs `fixture`/`scripted`. Its target replies are constant nonanswers and its judge labels them FAIL; it cannot qualify the real control suite. `fixtureFailureArm` can exercise partial failure. This mode is explicitly labeled in every operator result/candidate and never creates native capacity evidence. It does not replace native-runtime scripted endpoint acceptance. The normal CLI subprocess tests construct a synthetic package with four questions, three arms and two boundaries, then check all/step commands, partial failure, stop, regrade, export and offline rebuilding. The separate native runtime checks use `mode: "native", validation: "scripted-native"` and require both endpoints on loopback. Such candidates are labeled scripted validation. Normal native experiments require provider/model/endpoint equality with C3 for both routes; they cannot silently substitute a test endpoint.

Recovery preserves the first failed run and creates a new run after a harness correction. Root commands never manage the agile instance. No call, token, cost or total-duration budget is added. Runtime inactivity guards and an explicit stop request retain their existing fault-handling purpose.

### Private oracle sentinel

Frozen C2 has no canary field. The compiler derives `PRIVATE_C2_ORACLE_` plus the SHA-256 of frozen `items.json`, seals it in the private plan, and always enables the outbound guard. Optional operator canaries must be strings of at least 16 characters and supplement this marker. The sentinel never enters target contexts, delivered questions, resources, or fixtures. No question or expected answer is changed. This detects accidental private-plan copying; it does not prove detection of partial answer leakage with the marker removed. Structural separation of target inputs from private scoring artifacts remains the primary isolation boundary.
