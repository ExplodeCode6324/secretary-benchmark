# #8 Independent units

Each branch and repetition is one pair. One instance runs the arms in order and publishes each result immediately. A separate process can grade sealed arms while the next one runs. No recall, maintenance or previous preflight result decides admission.

After recursive checkout and `npm ci --ignore-scripts`, run `npm run test:units` for a public offline self-test. It requires no private questions, model keys or VM.

## Quick start

After the one-time setup below, start from a clean non-deployment checkout. Create a plan once per new batch. The sample batch name matches the work file.

```sh
npm run benchmark -- units plan .local/benchmark/work.json
npm run benchmark -- units run replace-once
```

Start a second terminal at any time. This command reads sealed results and uses the independent reader key without occupying the target instance.

```sh
npm run benchmark -- units watch replace-once .local/benchmark/judge.json
```

For serial grading or after stopping the watcher, process the available results with one reader.

```sh
npm run benchmark -- units drain replace-once .local/benchmark/judge.json
npm run benchmark -- units report replace-once
```

Use `report` offline at any time. Use `units check replace-once` for evidence only and `units score replace-once` to replay judgments and deterministic checks. The CLI disables unrelated lanes. Only `run` can call the work model. Only `watch` and `drain` can call the judge.

## One-time setup

Use Git, Node 22.19+, Python 3, PostgreSQL 18 and the [isolated Lima runtimes](prokbot-runtime.md) in a recursive clone with canonical remotes. Start in a clean shell without PG, Git, model or deployment overrides. Set the variables below to an existing local frozen checkout and the private question pack. Never use the agile instance. The Core clone needs the pinned commit and recursive Pi objects.

```sh
umask 077
npm ci --ignore-scripts
mkdir -p .local/benchmark/issue8-materials .local/test-credentials
git clone --no-checkout --no-hardlinks "$FROZEN_CORE" .local/issue8-core
git -C .local/issue8-core checkout --detach 0fd78858ae022308f0870ccd94bbc67276f65e8d
git -C .local/issue8-core submodule update --init --recursive
cp -R "$PRIVATE_G" .local/benchmark/issue8-materials/G
cp examples/units/*.json .local/benchmark/
```

- Start with empty destinations. G contains b2, c2 and c3. To extract it from #7 use `python3 scripts/restore-issue8-materials.py "$PRIVATE_7_ARCHIVE"` and select G under the printed directory. Keep old domains separate. Exclude keys from all archives. The external Core resolves benchmark dependencies. Do not install node_modules inside it. Historical protocols still use the v3 submodule.
- Edit the private work.json batch name, semantic time, deadline and file references. Work and grading use different keys for the same Go account, each with its own identity receipt in .local/test-credentials (0700 directory and 0600 files). Set absolute paths to clean Hermes revision 97a9ae8ee55d31bebce49f1fb6b5ef775323976a and Python, and the native defaults in judge.json. Use the actual model_version for returnedVersion, or UNKNOWN if absent.
- The window is 300000. DeepSeek V4.1 Flash announcement 1214 is separate from the observed version. ProkBot is the revised W16 native-budget-v1 build. Its threshold is 204000, with 4096 work and 16000 approval output tokens. A non-null prokbotUnavailable at planning means this plan can yield only a partial baseline. Before starting work, fix the installation and create a new plan if both arms are needed. There is no fallback to a different build.

## Stopping, resuming and interpreting results

- Limit a run to two new arms with `units run replace-once 2`. Stop between commands where possible. Repeat the run command on the same batch for untouched arms. Existing work directories and grading claims are skipped even after crashes. Never rename a batch to retry, delete claims or dispatch in parallel from multiple checkouts. On UNIT_OWNER_UNCERTAIN preserve the scene and check process and domain ownership. Offline reports remain available.
- The watcher polls terminal markers every five seconds and waits for unfinished arms, including missing ones. To stop at a partial baseline, stop work first. Press Ctrl-C only after the watcher prints its summary and goes idle. Then drain later or run report directly.
- Controls run once per batch (36 samples with 42 judgments). An interruption or failure of controls leaves all semantic judgments pending for that batch. Deterministic results are still available offline. Interrupted answers remain claimed. A new quota error pauses grading. Once quota returns, drain skips that question and proceeds to the next ones.
- Keep the private evidence tree. .local/benchmark/issue8-units/BATCH contains plan.json, end.json per arm and evidence, score and analysis snapshots. Original journals live in .local/benchmark/formal-v1 by work and reader ID. Keep questions, answers, replies and credentials out of Git.
- There are 108 branch pairs and 216 arms. Each system has 399 within-branch observations and six cross checks. LD-M4-04 is static and TRK-SEP waits for evidence from its tracks. Read within with its original denominator, adjudicable coverage, missing reasons and failures. Do not assign zeros to missing items or report only finishers. Compare paired (includes same-batch unknown versions) and confirmed (verified same version only). SP/PS/SP is confounded with repetition, with Secretary first in 72 pairs. A partial baseline does not establish full coverage.
