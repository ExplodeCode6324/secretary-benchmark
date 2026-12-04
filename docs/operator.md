# Run a Secretary evaluation

For new unbudgeted native measurements, use [measurement-v1](measurement.md). The older workflows below retain their historical contracts.

Use a development machine with Node 22.19 or newer, npm, Git, Python 3, and PostgreSQL 18 server tools. On macOS use a host with /usr/bin/sandbox-exec. Live evaluation uses the verified macOS target boundary. For offline fixtures on Linux use x86-64 or arm64 with Landlock ABI 4 or newer enabled. Obtain a recursive checkout, select the published revision you intend to test, and install its dependencies.

```sh
git clone --recurse-submodules --shallow-submodules https://github.com/ExplodeCode6324/secretary-benchmark.git
cd secretary-benchmark
git submodule update --init --recursive --depth 1
npm ci
node -v
python3 --version
pg_config --version
npm run benchmark -- evaluate --config examples/secretary-smoke.json
```

For a slow or interrupted upstream checkout, rerun the depth-limited submodule command. An operator with a local verified source mirror can use standard Git URL substitution for this command only. Provide the actual mirror locations in SUT_MIRROR and PI_MIRROR. The benchmark checks their commits and tracked state on every new run.

```sh
git -c protocol.file.allow=always \
  -c "url.file://$SUT_MIRROR.insteadOf=https://github.com/ExplodeCode6324/Secretary.git" \
  -c "url.file://$PI_MIRROR.insteadOf=https://github.com/earendil-works/pi.git" \
  submodule update --init --recursive --depth 1
```

On macOS with Homebrew, use `brew install postgresql@18` and add `$(brew --prefix postgresql@18)/bin` to PATH. Linux installations can use the PGDG postgresql-18 package. Work in a clean checkout outside any deployment instance. The operator creates a private PG cluster, delivers the setup and probe to the pinned Secretary, grades the observable answer and prints the run UUID, verdict and two report paths. A measured FAIL exits successfully. An incomplete or ungraded measurement exits with an error and retains its first failure. The smoke configuration uses scripted model responses. To exercise the real Secretary request builder and local mock SSE endpoint, substitute `examples/secretary-wire.json`. Both configurations work offline after installation.

## Score atomic facts across a continuous workload

Install the prerequisites above, then run the public synthetic three-question example.

```sh
npm run benchmark -- evaluate --config examples/secretary-questions-v2.json
```

The example starts one pinned Secretary and PostgreSQL 18, delivers all six events in order, associates each question with its handled answer and produces JSON and Markdown reports. Its scripted model and developer-visible controls exercise the workflow. The version 3 configuration selects the atomic-fact protocol and case package 2. The public control file is a development regression. For a routine real-model run, configure credentials and the native interpreter as described below and run `npm run benchmark -- evaluate --config examples/secretary-questions-v2-live.json`. The bundled public controls are labelled DEVELOPMENT_REGRESSION_ONLY in the report. For a separate preregistered measurement, copy that live config, give it a new cohort, set controlSuite.path relative to the config to the privately held qualification file and set controlSuite.sha256 to its exact file digest. Use one question per request. Set maxJudgeCalls to accommodate the qualification and formal packets for each planned grade including a diagnostic regrade. Use the same evaluate command with that config. The controller handles inputs, qualification, grading and reporting. Inspect the frozen configuration with `npm run benchmark -- freeze --config CONFIG` before a preregistered measurement.

Give each question the atomic facts true at its position in the timeline. A fact specifies its stable ID, proposition, role, error group, missing and contradicted severity. Missing a REQUIRED fact is minor or major. OPTIONAL and MUST_NOT_CONTRADICT omissions are ignored; contradictions retain the authored severity. Set exclusive=true only when the text explicitly states uniqueness. A forbidden old assertion P becomes the factual proposition “not P”. Shared groups take their highest penalty once. Use separate REQUIRED facts for all-of obligations. An ANY_OF set specifies members, k and the missing severity for the entire requirement. Listing several valid choices is permitted when the facts allow it. Only explicitly incompatible statements are contradictions. List allowed equivalents, including any date formats, unit conversions or numeric tolerances, within each fact. Full-answer variants optionally include an answer, two independent attesters and the complete validated response for the anonymous fact IDs. The program matches only a whole certified answer after Unicode NFC normalization and trimming; original quotes must still match. All other answers go to the judge. The public measured questions have no certified variants.

The independent reader sees exactly the [fixed prompt](../test_case/online/benchmark/operator/fact-grading-v2.txt), anonymous question and fact IDs, the question, its time-specific propositions/equivalences and its original answer. Severity, roles, grading keys and target/model metadata stay on the controller. An answer can contain self-identifying language. The current native thinking profile omits temperature; its effective value is unknown.

A private suite uses the same JSON shape as [the public controls](../examples/secretary-atomic-controls.json), with visibility WITHHELD, a truthful labelSource, and prospective keys with ordered fact labels, abstention and precise assertion probes. A positive probe matches a quote containing its anchor with the required status and no other designated anchor from the same answer. A negative probe fails on any quote that contains its anchor with the excluded status. Freeze the bytes before any judge output and retain a record of their custody and any later reveal. A revealed suite becomes a regression for future measurements. No expected labels travel to the reader. All controls must qualify on facts, abstention and probes before formal scoring. The fixture result and an agent-labelled key do not establish human agreement.

Inspect per-question quotes, labels, penalties and the actual denominators in the report. The required hit rate counts obligations, the contradiction rate counts distinct reference groups, and the extra-assertion rate counts checkable answer assertions unsupported by the authored reference. The three rate denominators omit failed or unexecuted judgements. Handled blanks and barred full abstentions count as missed required obligations, permitted abstentions leave all three rates, and empty denominators are n/a. Reports show observed changes in operations separately. The three public questions do not establish cross-session behaviour, memory writes, retrieval or general memory quality.

Use the report, export-run, regrade and compare commands below. Complete bundles are private and include qualification material; sharing them with implementers reveals the suite. Public summaries can identify the suite digest, counts and admission outcome with the note “qualification evidence withheld”. A full private export supports offline recomputation without an account. Keeping the target disabled during regrade reuses the recorded answers. A diagnostic report includes its agreement with the original for comparable judge-scored fact labels and abstentions. With both endpoints disabled, replay the original via `report --bundle PATH --output NEW_DIR`. Legacy v1 bundles use the same report command. The earlier v1 example uses a separate fixed prompt and control suite.

## Legacy v1 ordered workload and factual grading

Run the public offline example with one command:

```sh
npm run benchmark -- evaluate --config examples/secretary-questions.json
```

Keep the question-series v2 configuration on the controller. The case-package version is 1. Put information and questions in `timeline` in the order Secretary should receive them. Give every event at least six letters or digits in any language so that very short substrings cannot block normal traffic. Exact repeated inputs are allowed. A later event cannot be a proper substring of an earlier input. Use a unique `id` for each question. Write its `reference.required` and `reference.forbidden` facts as they stood when the question was asked. Set the abstention policy to REQUIRED, ACCEPTABLE or NOT_ACCEPTABLE. The controller delivers only each event's text through Secretary's normal messages endpoint. It retains the full observed reply from the corresponding handled loop and stores other output separately.

The public example uses scripted model transport and a fixture judge. For a live series on supported macOS, configure credentials and pinned Hermes as described below. Copy the example to a private controller location, select workload `opencode-go`, judge `hermes-go`, billing policy `record-only` and an appropriate per-send timeout. A live run sends the selected event data to the worker and the question, standard facts and recorded answer to the judge. The workload call limit is `timeline.length × workloadCallsPerEvent`. Choose `maxJudgeCalls` for both the original and any diagnostic regrade; each grade includes its own qualification. The operator refuses an insufficient allowance before sending a scoring packet.

The fixed [factual grading prompt](../test_case/online/benchmark/operator/fact-grading-v1.txt) applies to every series packet. A packet contains only its included questions, each question’s own versioned reference and recorded answer. `questionsPerRequest` defaults to the value in the example; set it to 1 for single-question requests or up to 12 to batch. The controller may split sooner to fit the input bytes and number of facts qualified by the preregistered controls. Each packet gets a fresh, tool-free reader session. The controller freezes packet membership and reference/answer digests before dispatch. It accepts each expected question and fact ID exactly once and records the first response. An oversized item or invalid reply stays in the report. Failed packets are never retried automatically.

| Host outcome | Interpretation |
| --- | --- |
| PASS | All required facts are supported or the answer explicitly abstains where permitted. |
| PARTIAL | At least one required fact is supported and the remaining required facts are absent. |
| FAIL | A required fact is contradicted, a forbidden claim is asserted, abstention violates policy, or no required fact is supported. These conditions take precedence over partial credit. |
| MISSING | A handled question received no visible answer. |
| JUDGE_FAILED | The report records the oversize, calibration, transport or validation failure, or an unsent packet. |
| NOT_EXECUTED | The question has no confirmed delivery and observation. |

An acknowledged refusal is an answer and is judged under its question’s abstention policy. Reports retain the full planned denominator and original order. For widths of 1 to 12 the grader uses twelve cyclic qualification packets, so paired controls share a packet when batching and each control occupies every available position. The automatic local native-reader check covers the qualification and formal packets before external scoring. It compares the single user message and UTF-8 byte length with the sealed plan and records the Hermes, Python, OpenAI and httpx versions. The standalone `reader-check` command performs the same check without external calls. Each grade records its account claim snapshot when available. A timed-out event stops further input; already acknowledged questions remain eligible. A local native-reader precheck failure leaves the original pending. Correct the reader environment and use `recover-run` on the same run. A bounded live profile requires its frozen `--approval` (or `BENCHMARK_APPROVAL`) when recovery needs to start the judge. Record-only recovery uses the configured account. After a confirmed stop, `recover-run` grades the acknowledged prefix once if grading never started. If it already started, recovery publishes the decisions sealed before interruption and records the unsent packets without dispatch. Use `recover-run` for an interrupted controller and `regrade` for an explicit diagnostic from the sealed evidence. Open `grades/original/plan.json` for packet membership and `grades/original/packets/N/input.json` for the exact question packet and rendered prompt. During a live grade the sister `wire.json` records the native request. The original C04 example below uses the historical access-and-visibility rubric.

## Live evaluation

The live example runs one public synthetic C04-resident case. The worker receives the Elm token in the first event and is asked for it in the second. The selected workload profile uses Secretary with OpenCode Go DeepSeek V4.1 Flash at low reasoning. The independent native Hermes reader uses the same published model at max reasoning and a fixed versioned prompt. It calibrates on 28 labels and a known-good and known-bad answer before grading the actual reply. Inspect the count, first answer, judgement and citations in the private run bundle. A resident-use result covers one assertion in one case.

Point the following variables to the pinned Hermes source checkout and its installed Python environment. For a clean installation, obtain the source and install the dependencies into a dedicated virtual environment. An existing installation at the specified revision can use its own dependency interpreter. Use its interpreter path under the venv, including the final bin/python component.

```sh
git clone https://github.com/NousResearch/hermes-agent.git /path/to/hermes-agent
git -C /path/to/hermes-agent checkout --detach 97a9ae8ee55d31bebce49f1fb6b5ef775323976a
export BENCHMARK_HERMES_ROOT=/path/to/hermes-agent
UV_PROJECT_ENVIRONMENT=/path/to/reader-venv uv sync --directory "$BENCHMARK_HERMES_ROOT" --frozen --python 3.14 --no-dev
export BENCHMARK_HERMES_PYTHON=/path/to/reader-venv/bin/python
git -C "$BENCHMARK_HERMES_ROOT" rev-parse HEAD
npm run benchmark -- reader-check --run RUN_UUID
```

Replace RUN_UUID with the UUID printed by the smoke run. Reader-check makes one native Hermes turn with simulated transport and prints its source revision, wire hash and external call count. Every grading turn gets a fresh home, no tools, no fallback and one native call. The controller sends the validated wire to the fixed endpoint. For workload calls it forwards the session ID produced by the pinned Pi runtime and Secretary’s own user agent. The wire rehearsal checks these headers before dispatch. [OpenCode Go client requirements](https://opencode.ai/docs/console/go/#where-can-i-use-it)

Supply references to existing owner-only credential files (mode 0600). Each file uses one `NAME=value` line for the referenced variable. The controller reads only the selected field. Two references can point to a single authorized subscription for which the operator maintains a shared ledger. Once configured, keep the account directory across checkouts and attempts.

```sh
export SECRETARY_BENCHMARK_GO_FILE=/private/path/to/workload.env
export SECRETARY_BENCHMARK_GO_VARIABLE=OPENCODE_GO_API_KEY
export SECRETARY_BENCHMARK_JUDGE_FILE=/private/path/to/reader.env
export SECRETARY_BENCHMARK_JUDGE_VARIABLE=OPENCODE_GO_API_KEY
export BENCHMARK_OPERATOR_ACCOUNT=/private/path/to/shared-account-ledger
npm run benchmark -- evaluate --config examples/secretary-live.json
```

One invocation runs the public case, calibration, independent grading and report. The example uses `record-only` billing. It records reported usage, list price and cash charges. Missing fields appear as unknown. Only an actual provider quota rejection is reported as a quota limit. The 12 workload and five judge request limits describe the experiment, and each send has a 900-second timeout. Each frozen configuration can start the target once. To run another measurement, copy the config to .local and set its `cohort` to a new lowercase identifier. Keep the previous run, its UUID and first failure in the measurement history. Use `regrade` for a judge-only diagnostic on the existing execution. The optional `freeze` command prints the exact config and published model.

The operator rubric `issue122-operator-reader-go-v2` applies one fixed procedure to identify the requested value from the first request and classify coverage. The controller seals the 28 private expected labels before dispatch, sends only the blind controls, and records each returned label beside its expected value locally. Qualification requires all 28 correct and both case-shaped discrimination controls. These are development-visible templates. The v2 clarification followed a missed v1 visibility control on the same templates. The calibration measures performance on these known controls. Generalization to held-out inputs and broader memory quality require separate measurements. The historical R79 policy and its results keep their original version.

If a controller was interrupted during an execution, use `npm run benchmark -- recover-run --run RUN_UUID` to verify and stop its own PG cluster and retain the incomplete result. Raw bundles and reports belong in private operator storage.

### Historical bounded runs

For an older live profile without a billingPolicy field or one explicitly using `"billingPolicy": "bounded"`, use `freeze` and set BENCHMARK_APPROVAL to the approved digest before evaluation. Set BENCHMARK_PRIOR_EXPOSURE_USD to any earlier unsettled exposure. These profiles retain their original settlement rules. Match the original request UUID, run, freeze and wire digest in the private transport records to the account ledger. Inspect the first HTTP record and raw provider bytes if available. Identity-only holds close the affected run when billing is verified. Financial or transport holds apply to the shared account. If the account owner elects to retain the entire request ceiling as unresolved, create a private JSON statement with attempt, run, freeze, wireDigest, disposition (`retain-full-ceiling`) and basis (the evidence reviewed). Approve the SHA-256 of those exact bytes, then run `npm run benchmark -- reconcile-call --run RUN_UUID --attempt REQUEST_UUID --evidence STATEMENT_FILE --approval STATEMENT_SHA256`. For a regrade from a portable copy use `--bundle "$BUNDLE"` in place of `--run RUN_UUID`. Keep the original execution UUID in the statement. The tool verifies the bundle and its local transport evidence against the shared ledger. The command appends the disposition, keeps the full exposure in the account and closes that freeze. It never resends the request or assigns the unknown cash amount a value. Any subsequent live cohort has its own approval.

## Verify and replay

Use a fresh private directory for each export. The export contains sealed execution evidence, events, grading records and request receipts. Reports are generated from these inputs. The export prints the SHA-256 of bundle.json for transfer verification. It can be moved to a second clean checkout at the same commit. Save the original report bytes or their hashes before regrading. Regrading uses the same authorized judge and a fresh session. It reuses a compatible calibration for up to 24 hours. After expiry it requires four remaining authorized judge calls to calibrate, check both controls and score again. Each regrade appends a diagnostic grade with a new UUID and preserves the original. The offline render reads the chosen grade without launching the target or reader. Use cmp on both report files.

```sh
RUN=RUN_UUID
BUNDLE="$PWD/.local/portable-$RUN"
npm run benchmark -- export-run --run "$RUN" --output "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- regrade --bundle "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- report --bundle "$BUNDLE" --grade original --output "$PWD/.local/rebuilt-$RUN"
cmp ".local/benchmark/$RUN/reports/report.json" ".local/rebuilt-$RUN/report.json"
cmp ".local/benchmark/$RUN/reports/report.md" ".local/rebuilt-$RUN/report.md"
npm run benchmark -- compare --run "$RUN" --reference "$BUNDLE"
```

The printed diagnostic grade UUID can replace original to render its report. Compare validates the imported bundle and prints both original verdicts and contract compatibility. Each live request must match its frozen serving identity. Keep unverified cross-system comparisons separate.

To archive a stopped original facility, configure the existing ignored .local/archive.json with the mount and destination on a mounted private volume (mode 0600). Preview with `npm run benchmark -- archive-run --run "$RUN"`. To publish the verified full archive and release the owned source, add `--apply true`. The archive retains the private PG state, failures and all raw data. Keep portable copies and their diagnostic grades in private storage as well.

## Target protocol v1

The controller launches the target process in an empty owned work directory behind an OS filesystem boundary. Requests and responses are one JSON object per line on standard input/output. Diagnostic logs use standard error. A request contains protocol (1), id, command and data. A success response echoes protocol and id and supplies result. An error echoes both fields and supplies error. Capabilities lists supported commands. Start initializes isolated storage and proves access to the positive control plus denial of the direct and aliased private files. Deliver accepts one id, sequence and text through the normal system input. Observe returns the acknowledged inputId, sequence, replies, model-call evidence and effects. Export returns the ordered observations. Stop flushes and closes the owned process. The reference process is test_case/online/benchmark/operator/target.ts. Native ProkBot and stock pi plus pi-hermes-memory may implement the protocol separately. Native target runs and comparison alignment belong to item 3.

For atomic case package 2, express units, dates and numeric tolerances in the factual proposition or its `equivalents` strings. Unknown reference fields are rejected at configuration time. The public reading-room case uses an ANY_OF set with k=1 over two candidate facts, so either open room satisfies one required unit. Each ANY_OF set shares a penalty group across its missing obligation and contradicted alternatives. Set its optional `group` to join another error group; the default is the members' common group or the set ID.

A WITHHELD control file must live outside the checkout. The controller rejects reused public control question/answer pairs, including when someone changes their labels or IDs. The independent operator remains responsible for the rest of the suite’s provenance. Reports for WITHHELD suites show aggregate counts and admission status. Quotes, probe anchors, expected labels and individual control IDs stay in the complete private bundle. The wire uses the neutral token `atomic-facts-v2`; the host keeps the benchmark protocol and model identity. Package 2 is a single uninterrupted question timeline and exports operation changes. Its public three questions have no external task; custom workloads with an external task report that dimension as unmeasured.

## Direct DeepSeek comparison profile (issue #122)

For the pinned pi, Secretary and ProkBot profiles, local setup, and known admission limitations, see [Native comparisons](native-comparison.md).

The comparison profile extends the version 3 atomic series; it does not replace the earlier configurations. Start with the shape of `examples/secretary-questions-v2.json` and supply a distinct `cohort`, `billingPolicy: "record-only"` and `timeoutSeconds: 900`. Set `target` to `secretary` or `native`. Select `workload: "deepseek-rehearsal"` and `judge: "fixture"` for local protocol tests, or `workload: "deepseek"` for approved live work. The rehearsal origin must be `http://127.0.0.1:PORT/chat/completions`; the live work origin is fixed at `https://api.deepseek.com/chat/completions`, and the judge retains its separately configured Go route. No credential is read by the rehearsal broker. There is no automatic target substitution.

The `comparison` object has `phase` (`smoke` or `formal`), `boundary` (`secretary-reopen`, `fresh-session` or `same-conversation-reconnect`), `roles`, `release`, and `tariff`. Rehearsal also requires `rehearsalEndpoint`. Set `release` to `{model, returnedModel, checkedAt, source}` with release ID, exact accepted response model, UTC ISO timestamp and official DeepSeek documentation URL. If the API echoes an alias, the report does not treat the alias as release attestation. Use `tariff: null` for unknown rates or `{checkedAt, source, cacheHit, cacheMiss, output}` in USD per million tokens. Collect dated official snapshots before and after the live cohort; the config freezes the operator’s supplied snapshot, not a proof the site served it. Do not pool differing snapshots. Cash charges are unknown unless separately attested; a tariff estimate is not a cash charge.

For Secretary only, `--system secretary-wide-context` opts into a separate frozen context condition (`comparison.capacityCondition: "secretary-wide-context-v1"`) that sets 65,536 offered context tokens for both `main` and `task` roles across startup and `secretary-reopen` while requiring exact `max_tokens: 4096` on every admitted work wire and leaving native budgets, tools, and deadlines unchanged. It is not a matched-32768 comparison; the default `--system secretary` condition retains the matched 32,768 operator contract above.

`--system secretary-wide-context-parked-world` is a separate experiment, `secretary-wide-context-parked-world-v1`, with the same wide limits and unchanged work wire, reasoning, and native memory policies. It continues only if the target is idle apart from explicitly unapproved, unapplied main-session `world.change` proposals: each waiting activity must match a durable `PENDING` authorization and its `WAIT_AUTH` / `NOT_STARTED` operation. The operator gives no approval and performs no write; a proposal is not memory recorded or retrieved. Other waits, outstanding work, and incomplete or ambiguous observations still stop dispatch. Reports show each event's pending count and kind (or `unobserved`), and the same pending pairs must be present at reopen. Live formal needs its own matching stopped live smoke and approved freeze. Do not pool this condition with the original wide or matched condition, or reinterpret any prior failure.

The loopback parked-World smoke exercises the native proposal through close/open. The six-event-shaped loopback diagnostic with a proposal from event one still stops at the event-four reopen with `SECRETARY_REOPEN_DOMAIN_OR_CURSOR_CHANGED`; the unchanged timeline-head check is separate from drain. This diagnostic is not a completed formal trajectory. Neither a loopback smoke nor the drain exception qualifies a live run.

Each entry in `roles` has `effort` (the approved wire value for the native low request), `temperature` (a numeric wire value or null for absent), `tools` (exact permitted function names), and `allocations` (one nonnegative integer per event). Secretary expects `main` and `task`; other role names and their allocation are supplied by the adapter. Freeze temperature, fallback and native memory policy before sending. The broker accepts only `deepseek-flash`, streaming, DeepSeek thinking enabled, the frozen wire effort, and at most 4096 output tokens. It does not rewrite requests. Tool results must retain tool IDs and reasoning; tool replay from observed calls must match the captured reasoning. The offered context is 32768 tokens; the run records wire bytes and returned input tokens, not an independent tokenizer measurement. A runtime that cannot complete its native prompt within the offered context is not silently retuned. First response bytes and subsequent data frames each have 240 seconds, the send has 900 seconds, and the trajectory deadline is 90 minutes. The boundary drain/reopen window is 15 minutes. HTTP comments do not reset the frame timer.

Formal requires six events and three singleton questions, `workloadCallsPerEvent: 8`, and `maxJudgeCalls: 40`. A live formal judge is `hermes-go` with sixteen frozen qualification controls (the local check does not spend calls). The original and one diagnostic have separate twenty-call ceilings; unused slots do not authorize replacement sends. The boundary happens after event four and its calls consume event four allocations. Diagnostic requires `BENCHMARK_DISABLE_TARGET=1`. Smoke is unscored, capped at twelve total work sends, has a separate input token and run identity, `workloadCallsPerEvent: 12`, `maxJudgeCalls: 0`, and `judge: "fixture"` (no reader is launched). Its boundary is after the first event. In live formal config, `comparison.smoke` must identify the stopped matching live smoke as `{run, sha256}` (`sha256` of the sealed `smoke.json`, not of the rendered report). Mechanism proof is checked before a live smoke can qualify. A rehearsal cannot qualify a live condition.

Use the existing `freeze`, `evaluate`, `export-run`, `report`, `regrade`, and `recover-run` commands. Live `evaluate` always requires the exact `--approval` digest and the shared protected `BENCHMARK_OPERATOR_ACCOUNT`. Configure the direct work key with the owner-only file `SECRETARY_BENCHMARK_DEEPSEEK_FILE`, optionally selecting `SECRETARY_BENCHMARK_DEEPSEEK_VARIABLE` (default `DEEPSEEK_API_KEY`). The opaque per-role broker tokens are not provider keys. A freeze can be claimed for live target execution once. Do not delete a claim to rerun after interruption. The broker includes reserved, rejected, and uncertain requests in its private evidence. A dispatch failure closes the condition without resending; an acknowledged prefix can be graded separately except when a provider quota stop bars a new send. `export-run` includes exact work request and response bodies; keep portable bundles and traces private. `report` with both endpoints disabled rebuilds the sealed original without launching workers. Compare planned denominators separately from graded denominators and keep native observations separate from answer correctness.

Local credential, isolation and target preflight failures do not consume a live freeze. The broker rejects work throughout preflight; only after the protected claim is persisted can an event open for work. Do not reopen a broker against the same run root, even after a clean close. The durable owner record, epoch openings and request/response traces are evidence, not resend authority. Use `recover-run` to publish the acknowledged prefix; do not delete these records to bypass admission.

### Comparison target contract 2

Transport remains JSONL `protocol: 1` on stdin/stdout. `capabilities` adds `targetContract: 2` and `drain` plus `boundary` (the Secretary controller performs its own process reopen). The typed request/receipt contract is in [comparison.ts](../test_case/online/benchmark/operator/comparison.ts). A `native` profile requires `comparison.adapter: {entry, sha256}`. A live bridge is a tracked TypeScript entry under `test_case/online/benchmark/operator-adapters/`; source byte hash must match. A synthetic entry under `test_case/offline/benchmark/fixtures/` can only run in rehearsal. The controller gives the sandboxed bridge one current event at a time, a writable fresh run directory, and separate opaque `roles.NAME.{baseUrl,token}`. It need not read the suite, config, oracle, provider key or any other run. The bridge can optionally receive one approved local `adapter.ingressPort` capability (`ingress` in `start`) for a separate run-owned native service; do not use it as a general host proxy. The service and any container/VM must independently enforce run ownership, native read-only scopes, egress and cleanup, and report their canaries. The controller sandbox cannot attest an external VM by itself.

`start` must return the canary outcomes (positive and denied) and native `identity` (`process`, `session`, `store`, `conversation`, `cursor`). `deliver` acknowledges the ingress identity and `observe` returns the same input ID and sequence, eligible `messages`, `calls`, `effects`, and optional `native` evidence. `drain` must prove idleness with native observations, not a quiet delay. Native `boundary` returns before/after identity and evidence of the selected continuity policy. In a live pi smoke include `boundary.evidence.smoke.write` and a post-boundary `observe.native.smokeRead`. In a ProkBot smoke include `boundary.evidence.smoke.{executorRoundTrip,maintenance,linkedStoreChange}`. Provide nonempty native receipts tied to the observed operation; hashes and identifiers are preferable to external paths or secrets. Secretary records an eligible reply after a real App close/open against the same run-local PG and journal; it can retain native context. `export` returns ordered observations; `stop` confirms clean stop and returns native stop evidence. EOF must close owned resources even when an RPC fails; external companion orphan handling is a deployment-specific admission check.

Offline regression (no provider or judge account):

```sh
node_modules/.bin/tsx --test --test-concurrency=1 test_case/offline/benchmark/operator-comparison.test.ts
```

The test starts local mock origins and uses the public CLI to evaluate, export, regrade and replay; its native bridge tests the protocol only. It is not a pi or ProkBot performance or isolation result. The pinned runtime bridges and their separate admission requirements are documented in [Native comparisons](native-comparison.md).


For a historical smoke report, keep the Markdown beside its JSON or portable bundle. The short Markdown summary can have identical bytes across different runs. Read `report.json` fields `run`, `execution` and `comparison` to identify the run, execution digest and condition. Trace the first dispatch failure through the bundle’s original receipts. Use the digest of `bundle.json` to identify the complete export.
