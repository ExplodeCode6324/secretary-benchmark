# LongMemEval-S cleaned with two independent arms

[中文](longmem.md) · [Plan and evidence](fix/fix_20261217_longmem.en.md)

Compare Secretary with direct Flash on identical questions. Each arm runs independently. Work commands dispatch only target requests. Grading commands consume sealed evidence. Published scores are background references after recording the experiment. Internal blind grades follow a different protocol.

## Prepare a separate checkout

Use an undeployed clean benchmark checkout with no path aliases. Install Node ≥22.19, PostgreSQL 18, Git and Python 3. Native execution requires macOS sandbox-exec or x86_64/aarch64 Linux with Landlock ABI ≥4. Only the complete repository build and historical commands need the old gitlinks. Secretary requires its own pi_resource dependency. Keep the Core checkout free of local files and dependencies.

~~~sh
umask 077
mkdir -p .local/benchmark/longmem .local/test-credentials
npm ci --ignore-scripts
git clone --no-checkout https://github.com/ExplodeCode6324/Secretary.git .local/longmem-core
git -C .local/longmem-core checkout --detach 6b12f72597a1ca78cfd7f071fb059225f49cfe5e
git -C .local/longmem-core submodule update --init --recursive
curl --fail --location https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/98d7416c24c778c2fee6e6f3006e7a073259d48f/longmemeval_s_cleaned.json -o .local/benchmark/longmem/longmemeval_s_cleaned.json
node --import tsx --test test_case/offline/benchmark/measurement-longmem.test.ts
LONGMEM_NATIVE_TEST=1 node --import tsx --test test_case/offline/benchmark/measurement-longmem-native.test.ts
~~~

A byte-identical local copy also works. The plan checks SHA-256 d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442. The last command runs native PostgreSQL against scripted loopback responses in a fresh private batch. It checks direct reading, the conflicting question, duplicate prevention and mock grading without credentials or remote inference. This verifies the harness only.

## Run work

Place an independent work key work.key and an existing identity receipt work-before.json under .local/test-credentials. Supply verified workspace, account, source, at with timezone, sameHermesGo=true, model=deepseek-v4.1-flash and endpoint=https://opencode.ai/inference/go/openai/v1/chat/completions. Verification uses identity only and never queries the balance. Keep deployment credentials separate. Never pass values on the command line. Use private directories mode 0700 and single-link files mode 0600. Configuration and labels belong under .local/benchmark. Assign a unique batch ID for each new experiment. This development example sets a deadline seven days from creation.

~~~sh
umask 077
node --input-type=module <<'JS'
import {writeFileSync} from "node:fs";
const config = {
  batch:"lm-dev-01", split:"dev", route:{kind:"go"},
  credential:{key:"work.key", billing:"work-before.json"},
  deadline:new Date(Date.now()+7*86400000).toISOString()
};
writeFileSync(".local/benchmark/dev.json", JSON.stringify(config), {mode:0o600,flag:"wx"});
JS
env -i HOME="$HOME" USER="$USER" LOGNAME="$USER" LANG=en_US.UTF-8 PATH="$PATH" npm run benchmark -- longmem plan .local/benchmark/dev.json
~~~

The disjoint dev 6 and smoke 50 and the full 500 have strict time subsets of 5, 44 and 424 respectively. Disclose the six exposed dev questions in full. Use a distinct experiment ID without promoting dev results. Positions are one-based. Omitting them claims all untouched questions in that arm. The next commands dispatch real requests. Ensure exclusive use of the work identity. Check each result before proceeding.

~~~sh
env -i HOME="$HOME" USER="$USER" LOGNAME="$USER" LANG=en_US.UTF-8 PATH="$PATH" npm run benchmark -- longmem run lm-dev-01 1,4
env -i HOME="$HOME" USER="$USER" LOGNAME="$USER" LANG=en_US.UTF-8 PATH="$PATH" npm run benchmark -- longmem direct lm-dev-01 1,4
~~~

run starts an empty domain, independent PG and worker per question. It delivers one ENVIRONMENT imported_note for each historical session in source order. Anonymous provenance, original date, precision and role/content pairs are retained. It sends the current user_message last. Source times are interpreted as UTC and appear in text only. Core uses actual receipt and maintenance times. The runner never writes memory directly or sends annotations. Repeated, nonmonotonic and future dates and empty text are preserved. Recompute the strict time slice from the same responses without replacing questions or calling the target again. Only a complete durable final reply from the probe loop counts. Secretary uses native prompts, isolated sandbox tools and paged resources, world profile on, shadow recall, maintenance after 8 turns or 60 seconds, a 120-second minimum interval and compaction target/normal/forced ratios 0.3/0.6/0.8.

direct joins the same history JSON and the same dated Current question and question text with blank lines in a single user message. It sends one stateless request with no additional system text, tools, retrieval or memory. Both use the same work identity, OpenCode Go, deepseek-v4.1-flash, 1M window, disabled thinking, 8192-token answer ceiling and provider sampling defaults. The H2 transport uses Secretary main generation limits for the longmem-direct track. No Core process runs there. System text, maintenance and total compute differ. Reports identify the actual served model and unknown version.

One checkout serializes both operations under a lease. To reuse previously sealed Secretary work, retain the original checkout and import its plan and sealed files into a separate checkout with the same setup. Run only direct there. It pins the new benchmark and binds the original plan digest and work identity. Locks are local to a checkout. Never run separate checkouts concurrently under one work identity. Stop on uncertain dispatch, infrastructure, identity or isolation issues. Inspect per-question result, first failure and missing rows even after exit zero. Known isolated business faults stay in the denominator and allow progress. After interruption confirm shutdown and reconcile unknown effects before continuing untouched work on its original frozen checkout. Existing directories, including claims that may precede transmission, are always skipped. Keep these directories intact and never copy a live domain to continue.

## Export and grade privately

~~~sh
npm run benchmark -- longmem report lm-dev-01
npm run benchmark -- longmem direct-report lm-dev-01
npm run benchmark -- longmem blind lm-dev-01
npm run benchmark -- longmem compare lm-dev-01
npm run benchmark -- longmem compare lm-dev-01 .local/benchmark/labels.jsonl
~~~

report and direct-report export standard question_id/hypothesis JSONL by arm. An independent terminal can run watch lm-dev-01 for sealed Secretary results. Use Ctrl-C for partial plans. blind shuffles the packets and hides the arm. Give only the resulting JSONL to an independent internal evaluator. Each row contains id, question, reference, hypothesis and rubric. Keep the salt, map, original reports and history private. The evaluator can work independently. Import and reporting never make network calls or launch a judge. Inspect coverage with compare and import a complete label snapshot using the final command. Example row follows.

~~~json
{"id":"<opaque id>","label":true,"model":"internal:example","settings":"reasoning_effort=high"}
~~~

Use true, false or null and one model and nonempty settings string throughout. Omitted and null rows remain unjudged. Duplicate or unknown IDs are rejected. score lm-dev-01 [file] also accepts a standalone internal label file with question_id, hypothesis, autoeval_label.model and boolean autoeval_label.label for Secretary. Verify external judge declarations independently. Reports preserve the original denominator, coverage, judged accuracy, confirmed correct over plan, question types, abstention, time conflicts, failure sources and wins and ties on jointly graded rows. Unjudged rows remain separate. Requests, latency, cache, usage and monetary field coverage are reported separately by arm. usage.cost and usage.opencode.list_cost are observations with null for missing data. Neither is an invoice.

## Retention and replay

Privately retain .local/benchmark/longmem/runs/<batch> including the direct freeze, end.json files, salt and reports, the labels, original S file and all complete sealed folders under .local/benchmark/formal-v1/{lm,ld}-<batch>.<position>. Keep relative locations, permissions and exact Git revisions. Replay in a fresh checkout after npm ci without work credentials, PG, runtime home or controller.lock. Do not continue live work on another host. Keep .local/benchmark/secretary-formal/<domain> on its original host. Exclude active domains and credentials from transfers. Estimate disk use and wall time from samples, allowing for per-question variance.

For future larger runs, reclaim space per question only after verified shutdown, matching end and seal digests, a private archive without key material, remote replay with identical predictions and usage, preservation of required diagnostics and cleanup approval. Only the exact stopped domain under .local/benchmark/secretary-formal is then disposable. It is unnecessary for sealed replay. Retain active, uncertain and diagnostic domains. Keep the local plan, each end record and formal-v1 originals throughout the batch for duplicate prevention. All originals from this development run remain in place.
