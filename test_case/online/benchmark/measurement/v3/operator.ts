import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  assertLease,
  deploymentGuard,
  inside,
  lease,
  mkdir,
  noLinks,
  read,
  readJSON,
  repository,
  requireThat,
  sha,
  syncDir,
  writeJSON,
} from "../../io.ts";
import { interrupted } from "./native/prefix.ts";
import { analyzeHistory } from "./history/index.ts";
import { begin, exportBundle, resume, seal, verify } from "./runtime/index.ts";
import { capacities, controls, replaySample } from "./report.ts";
import {
  compileInputs,
  current,
  digest,
  execute,
  freezeBatch,
  local,
  parseConfig,
  safeReason,
  type Batch,
  type Config,
  type Inputs,
} from "./runner.ts";

const home = path.join(repository, ".local/benchmark/issue7-i");
const now = () => new Date().toISOString();
const evidence = (root: string, i: number) => path.join(root, "sample-" + i);
const file = (root: string, name: string) => path.join(root, name + ".json");
const rawHash = (root: string, name: string) => sha(read(file(root, name)));
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function runRoot(run: string) {
  requireThat(uuid.test(run), "V3_RUN_ID");
  return local(path.join(home, "runs", run));
}
function checkPrivate(p: string, dir = false) {
  noLinks(p);
  const s = fs.lstatSync(p);
  requireThat(
    s.uid === process.getuid?.() &&
      (dir ? s.isDirectory() : s.isFile() && s.nlink === 1) &&
      (s.mode & 0o777) === (dir ? 0o700 : 0o600) &&
      fs.realpathSync(p) === p,
    "V3_PRIVATE_PATH",
  );
}
function getConfig(p: string) {
  const full = path.resolve(repository, p);
  const example = path.join(repository, "examples/measurement-v3");
  if (inside(example, full)) {
    requireThat(
      p === full || p === path.relative(repository, full),
      "V3_PATH_ALIAS",
    );
    noLinks(full);
  } else checkPrivate(local(p));
  return parseConfig(readJSON(full));
}
type Result = { seal: string } | { blocked: string };
type Proceed = {
  at: string;
  action: "start" | "stop" | "resume";
  completed: number;
};
type State = {
  run: string;
  status: "RUNNING" | "STOPPED" | "COMPLETE" | "INTERRUPTED";
  inputs: string;
  batch: Batch;
  results: Result[];
  events: Proceed[];
  active: number | null;
  reason?: string;
};
type Manifest = Pick<
  State,
  "run" | "inputs" | "batch" | "results" | "events"
> & {
  schema: "measurement-v3-bundle-1";
  report: string;
};
function state(root: string) {
  checkPrivate(root, true);
  checkPrivate(file(root, "state"));
  const s = readJSON<State>(file(root, "state"));
  requireThat(
    root === runRoot(s.run) && s.results.length <= s.batch.length,
    "V3_INVALID_STATE",
  );
  return s;
}
function runStatus(s: State) {
  return {
    run: s.run,
    status: s.status,
    completed: s.results.length,
    planned: s.batch.length,
    active: s.active,
    reason: s.reason,
  };
}
function validateResult(
  root: string,
  s: Pick<State, "batch" | "results">,
  i: number,
) {
  const result = s.results[i],
    slot = s.batch[i];
  if ("blocked" in result)
    requireThat(
      result.blocked &&
        result.blocked === slot.blocked &&
        !fs.existsSync(evidence(root, i)),
      "V3_BLOCKER_DRIFT",
    );
  else {
    const stored = verify(evidence(root, i), result.seal);
    requireThat(
      slot.frozen &&
        stored.frozen.freeze === slot.frozen.freeze &&
        [...stored.dispatches.values()].every(
          (c) => c.dispatch === "COMPLETED",
        ),
      "V3_RESUME_DRIFT",
    );
  }
}

function report(
  root: string,
  s: Pick<State, "run" | "inputs" | "batch" | "results" | "events">,
) {
  checkPrivate(file(root, "inputs"));
  const inputs = readJSON<Inputs>(file(root, "inputs"));
  requireThat(
    rawHash(root, "inputs") === s.inputs &&
      s.run === inputs.run &&
      s.batch.length === inputs.config.samples.length &&
      s.results.length === s.batch.length,
    "V3_INCOMPLETE_SEAL",
  );
  parseConfig(inputs.config);
  const samples = s.results.map((result, i) => {
    if ("blocked" in result) {
      validateResult(root, s, i);
      return null;
    }
    const frozen = s.batch[i].frozen;
    requireThat(frozen, "V3_UNPLANNED_SAMPLE");
    return replaySample(evidence(root, i), result.seal, inputs, i, frozen);
  });
  const receipts = samples.map((row, i) => {
    if (row) return row.receipt;
    const { arm, scenario, prokbotVariant, lifecyclePolicy } =
      inputs.config.samples[i];
    return {
      arm,
      sample: i + "-" + scenario,
      ...(prokbotVariant ? { prokbotVariant } : {}),
      ...(lifecyclePolicy ? { lifecyclePolicy } : {}),
      status: "NOT_TESTED",
      blockers: [s.batch[i].blocked!],
    };
  });
  const checks = samples.flatMap((row) =>
    row?.receipt.mode === "experimental" &&
    !row.plan.prokbotBuild &&
    !row.plan.lifecyclePolicy
      ? [row.receipt.window]
      : [],
  );
  const matrix = capacities(checks);
  // Native experiments remain outside the historical matrix, grouped by policy and immutable build.
  const groups = samples.flatMap((row) =>
    row && (row.plan.prokbotBuild || row.plan.lifecyclePolicy) ? [row] : [],
  );
  const experiments = [
    ...new Set(groups.map((g) => g.plan.lifecyclePolicy ?? "short")),
  ].map((policy) => {
    const scope = groups.filter(
      (g) => (g.plan.lifecyclePolicy ?? "short") === policy,
    );
    const builds = scope.flatMap((g) =>
      g.plan.prokbotBuild ? [g.plan.prokbotBuild] : [],
    );
    requireThat(
      builds.every((b) => isDeepStrictEqual(b, builds[0])),
      "V3_MIXED_BUILDS",
    );
    return {
      policy,
      build: builds[0] ?? null,
      windows: capacities(scope.map((g) => g.receipt.window)),
    };
  });
  const blockers = receipts.flatMap((r) =>
    r.blockers.map((reason) => ({ sample: r.sample, reason })),
  );
  const limitations = samples.flatMap((r) =>
    r && r.receipt.window.status !== "FEASIBLE"
      ? [{ sample: r.receipt.sample, ...r.receipt.window }]
      : [],
  );
  const summary = {
    run: s.run,
    status: blockers.length ? "INCOMPLETE" : "COMPLETE",
    planned: samples.length,
    executed: samples.filter(Boolean).length,
    capabilityScored: 0,
    provider: "SCRIPTED_ONLY",
    receipts,
    matrix,
    ...(experiments.length ? { experiments } : {}),
    blockers,
    limitations,
  };
  return {
    summary,
    source: inputs.source,
    events: s.events,
    controls: controls(inputs),
    samples,
  };
}
function finish(root: string, s: State) {
  const r = report(root, s);
  writeJSON(file(root, "report"), r);
  const { run, inputs, batch, results, events } = s;
  const manifest: Manifest = {
    schema: "measurement-v3-bundle-1",
    run,
    inputs,
    batch,
    results,
    events,
    report: rawHash(root, "report"),
  };
  writeJSON(file(root, "manifest"), manifest);
  s.status = "COMPLETE";
  writeJSON(file(root, "state"), s);
  return {
    ...r.summary,
    sha256: rawHash(root, "manifest"),
    reportSha256: manifest.report,
  };
}
/** Poll only between fully stopped samples. No recovery across an uncertain in-flight operation. */
async function start(config: Config, restore?: State) {
  requireThat(!process.env.BENCHMARK_DISABLE_TARGET, "V3_TARGET_DISABLED");
  const run = restore?.run ?? randomUUID(),
    root = runRoot(run);
  return lease(home, async (owner) => {
    const assertActive = () => assertLease(owner, home);
    const { inputs, corpus } = compileInputs(config, run);
    const batch = freezeBatch(inputs);
    let s: State;
    if (restore) {
      s = state(root);
      requireThat(
        s.status === "STOPPED" &&
          s.active === null &&
          isDeepStrictEqual(s, restore) &&
          s.inputs === rawHash(root, "inputs") &&
          digest(inputs) === digest(readJSON(file(root, "inputs"))) &&
          isDeepStrictEqual(batch, s.batch),
        "V3_RESUME_DRIFT",
      );
      for (let i = 0; i < s.results.length; i++) validateResult(root, s, i);
      s.events.push({
        at: now(),
        action: "resume",
        completed: s.results.length,
      });
      s.status = "RUNNING";
    } else {
      mkdir(path.dirname(root));
      fs.mkdirSync(root, { mode: 0o700 });
      writeJSON(file(root, "inputs"), inputs);
      s = {
        run,
        status: "RUNNING",
        inputs: rawHash(root, "inputs"),
        batch,
        results: [],
        events: [{ at: now(), action: "start", completed: 0 }],
        active: null,
      };
      // Reserve independent empty R chains up front. Never infer UNSENT from a missing directory.
      for (const [idx, slot] of batch.entries())
        if (slot.frozen) {
          await begin(
            {
              root: evidence(root, idx),
              frozen: slot.frozen,
              current: current(inputs, idx, assertActive),
            },
            async (r) => {
              r.checkpoint(
                { phase: "ready", sequence: 0 },
                { state: { inputs: s.inputs, idx } },
              );
            },
          );
        }
    }
    assertActive();
    writeJSON(file(root, "state"), s);
    process.stderr.write(JSON.stringify(runStatus(s)) + "\n");
    const stop = file(root, "stop-" + s.events.length);
    try {
      for (let i = s.results.length; i < batch.length; i++) {
        assertActive();
        if (fs.existsSync(stop)) {
          s.events.push({ at: now(), action: "stop", completed: i });
          s.status = "STOPPED";
          writeJSON(file(root, "state"), s);
          return runStatus(s);
        }
        s.active = i;
        writeJSON(file(root, "state"), s);
        const slot = batch[i],
          dir = evidence(root, i);
        if (slot.frozen) {
          const assertCurrent = () => {
            assertActive();
            requireThat(
              rawHash(root, "inputs") === s.inputs &&
                isDeepStrictEqual(state(root), s),
              "V3_RUN_DRIFT",
            );
          };
          const opts = {
            root: dir,
            frozen: slot.frozen,
            current: current(inputs, i, assertCurrent),
          };
          await resume(opts, async (r) => {
            requireThat(
              isDeepStrictEqual(r.json(r.checkpoints[0].state), {
                inputs: s.inputs,
                idx: i,
              }),
              "V3_RESUME_DRIFT",
            );
            await execute(
              r,
              inputs,
              i,
              path.join(home, "domains", run, String(i)),
              corpus,
            );
          });
          assertCurrent();
          const v = await seal(dir);
          s.results.push({ seal: v.digest });
        } else s.results.push({ blocked: slot.blocked });
        s.active = null;
        assertActive();
        writeJSON(file(root, "state"), s);
        process.stderr.write(JSON.stringify(runStatus(s)) + "\n");
      }
      return finish(root, s);
    } catch (err) {
      s.status = "INTERRUPTED";
      s.reason = safeReason(err);
      // Preserve first error privately. Never log endpoint, request, stderr or environment to stdout.
      writeJSON(file(root, "failure"), {
        at: now(),
        sample: s.active,
        reason: s.reason,
        stack: err instanceof Error ? err.stack : null,
      });
      writeJSON(file(root, "state"), s);
      throw err;
    }
  });
}

export function replayBundle(root: string, expected?: string) {
  root = local(root);
  checkPrivate(root, true);
  for (const name of ["manifest", "report", "inputs"])
    checkPrivate(file(root, name));
  const sha256 = rawHash(root, "manifest");
  requireThat(!expected || expected === sha256, "V3_BUNDLE_DIGEST");
  const manifest = readJSON<Manifest>(file(root, "manifest"));
  requireThat(
    manifest.schema === "measurement-v3-bundle-1" && uuid.test(manifest.run),
    "V3_BUNDLE_SCHEMA",
  );
  const names = [
    "manifest.json",
    "report.json",
    "inputs.json",
    ...manifest.results.flatMap((r, i) => ("seal" in r ? ["sample-" + i] : [])),
  ];
  requireThat(
    isDeepStrictEqual(names.sort(), fs.readdirSync(root).sort()),
    "V3_BUNDLE_MEMBERS",
  );
  const r = report(root, manifest);
  const bytes = JSON.stringify(r, null, 2) + "\n";
  requireThat(
    sha(bytes) === manifest.report &&
      read(file(root, "report")).equals(Buffer.from(bytes)),
    "V3_REPORT_DRIFT",
  );
  return { ...r.summary, sha256, reportSha256: manifest.report };
}
function exportRun(root: string, out: string) {
  const s = state(root);
  requireThat(
    s.status === "COMPLETE" &&
      !inside(root, out) &&
      !fs.existsSync(out) &&
      !inside(path.join(home, "runs"), out) &&
      !inside(path.join(home, "domains"), out),
    "V3_EXPORT_DESTINATION",
  );
  const m = readJSON<Manifest>(file(root, "manifest"));
  requireThat(
    m.run === s.run &&
      isDeepStrictEqual(m.results, s.results) &&
      m.inputs === s.inputs &&
      isDeepStrictEqual(m.batch, s.batch),
    "V3_MANIFEST_DRIFT",
  );
  mkdir(path.dirname(out));
  fs.mkdirSync(out, { mode: 0o700 });
  for (const name of ["inputs", "report", "manifest"])
    writeJSON(file(out, name), readJSON(file(root, name)));
  for (const [i, result] of s.results.entries())
    if ("seal" in result) {
      const v = exportBundle(evidence(root, i), evidence(out, i));
      requireThat(v.digest === result.seal, "V3_EXPORT_DRIFT");
    }
  syncDir(out);
  return replayBundle(out, rawHash(root, "manifest"));
}
export async function operatorCommand(args: string[]) {
  deploymentGuard(repository);
  const [verb, flag, arg, flag2, arg2] = args;
  const pair = (key: string, optional?: string) => {
    requireThat(
      flag === "--" + key &&
        !!arg &&
        (args.length === 3 ||
          (!!optional &&
            args.length === 5 &&
            flag2 === "--" + optional &&
            !!arg2)),
      "V3_ARGUMENTS",
    );
    return arg;
  };
  if (verb === "history") {
    const cfg = local(pair("config"));
    checkPrivate(cfg);
    const result = analyzeHistory(readJSON(cfg));
    const run = randomUUID();
    writeJSON(file(path.join(home, "history"), run), result);
    return result.verified
      ? {
          run,
          verified: true,
          summarySha256: digest(result.summary),
          limitations: result.limitations,
        }
      : {
          run,
          verified: false,
          status: "INCOMPLETE",
          blockers: result.blockers,
        };
  }
  if (verb === "prefix") {
    const root = runRoot(pair("run", "sha256")),
      s = state(root);
    requireThat(
      s.status === "INTERRUPTED" &&
        s.active !== null &&
        s.inputs === rawHash(root, "inputs"),
      "X_NOT_INTERRUPTED",
    );
    const slot = s.batch[s.active];
    const failure = readJSON(file(root, "failure"));
    requireThat(
      slot.frozen && failure.sample === s.active && failure.reason === s.reason,
      "X_FAILURE_DRIFT",
    );
    return {
      ...interrupted(
        evidence(root, s.active),
        readJSON<Inputs>(file(root, "inputs")),
        s.active,
        slot.frozen.freeze,
        {
          state: rawHash(root, "state"),
          failure: rawHash(root, "failure"),
          inputs: s.inputs,
        },
        arg2,
      ),
      reason: s.reason,
    };
  }
  if (verb === "report") return replayBundle(pair("bundle", "sha256"), arg2);
  if (verb === "preflight") return start(getConfig(pair("config")));
  if (verb === "export") {
    const root = runRoot(pair("run", "out"));
    requireThat(arg2, "V3_OUTPUT_REQUIRED");
    return exportRun(root, local(arg2));
  }
  requireThat(["stop", "resume", "status"].includes(verb), "V3_COMMAND");
  const root = runRoot(pair("run")),
    s = state(root);
  if (verb === "status") return runStatus(s);
  if (verb === "stop") {
    if (s.status !== "RUNNING") return runStatus(s);
    writeJSON(file(root, "stop-" + s.events.length), { at: now(), run: s.run });
    const latest = state(root);
    return { ...runStatus(latest), requested: latest.status === "RUNNING" };
  }
  requireThat(s.status === "STOPPED" && s.active === null, "V3_NOT_STOPPED");
  return start(parseConfig(readJSON<Inputs>(file(root, "inputs")).config), s);
}
