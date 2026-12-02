import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import {
  processStatus,
  repository,
  sha,
  until,
} from "../../online/benchmark/io.ts";
import { confirmGroupStopped } from "../../online/benchmark/operator/sandbox.ts";
import {
  load,
  openSeal,
  rootFor,
} from "../../online/benchmark/operator/files.ts";

const bothOff = { BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" };
const prefix = "experiment-test-" + randomUUID().slice(0, 8);
const temp = path.join(repository, ".local", prefix);
fs.mkdirSync(temp, { recursive: true, mode: 0o700 });
const parents: string[] = [];
function json(file: string, data: unknown) {
  fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
  return file;
}
function setup(name: string, target = "scripted-good", repeats = 2) {
  const id = prefix + "-" + name;
  const child = load(
    path.join(repository, "examples/secretary-questions-v2.json"),
  );
  child.target = target;
  child.controlSuite.path = path.join(
    repository,
    "examples/secretary-atomic-controls.json",
  );
  const childFile = json(path.join(temp, id + "-child.json"), child);
  const data = {
    kind: "experiment",
    version: 1,
    id,
    child: childFile,
    repeats,
  };
  const file = json(path.join(temp, id + ".json"), data);
  const root = path.join(repository, ".local/benchmark/experiments", id);
  parents.push(root);
  return { id, root, file, data, child, childFile };
}
const hook = path.join(temp, "fault.cjs");
// A test-only process injection terminates at actual durable filesystem transitions.
fs.writeFileSync(
  hook,
  `
const fs=require('node:fs');
const original=fs.linkSync;
fs.linkSync=function(from,to) {
  const value=original.apply(this,arguments);
  if(typeof to==="string" && to.endsWith(process.env.TEST_SUFFIX)) {
    fs.writeFileSync(process.env.TEST_WITNESS,String(process.pid));
    if(process.env.TEST_RELEASE) {
      const deadline = Date.now() + 45000;
      while (!fs.existsSync(process.env.TEST_RELEASE) && Date.now() < deadline)
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);
    } else if(process.env.TEST_HOLD==="1") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,12000);
    else process.kill(process.pid,'SIGKILL');
  }
  return value;
};`,
);
function launch(
  args: string[],
  env: Record<string, string> = {},
  inject = false,
) {
  const ps = spawn(
    process.execPath,
    [
      ...(inject ? ["--require", hook] : []),
      "--import",
      "tsx",
      "test_case/online/benchmark/cli.ts",
      ...args,
    ],
    {
      cwd: repository,
      env: {
        PATH: process.env.PATH,
        LANG: "C",
        TMPDIR: process.env.TMPDIR ?? "/tmp",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "",
    stderr = "";
  ps.stdout.on("data", (b) => (stdout += b));
  ps.stderr.on("data", (b) => (stderr += b));
  const done = (async () => {
    const [code, signal] = await once(ps, "close");
    return { code, signal, stdout, stderr };
  })();
  return { ps, done };
}
function cli(args: string[], env: Record<string, string> = {}) {
  return launch(args, env).done;
}
function expectOK(r: { code: any; stderr: string; stdout: string }) {
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout);
}
function evaluate(file: string) {
  return ["evaluate", "--config", file];
}
function status(root: string) {
  return openSeal(path.join(root, "plan.json"));
}
function marked(root: string, n: number) {
  return openSeal(path.join(root, "slots", String(n), "finished.json"));
}
test.after(() => {
  for (const root of parents) {
    if (fs.existsSync(path.join(root, "plan.json")))
      for (const slot of status(root).slots)
        fs.rmSync(rootFor(slot.id), { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
  fs.rmSync(temp, { recursive: true, force: true });
});
test("configured public CLI measures scheduled slots, imports a read-only baseline, replays and regrades", async () => {
  const a = setup("good");
  const f = expectOK(await cli(["freeze", "--config", a.file]));
  assert.equal(f.plan.limits.workload, 2 * f.plan.limits.perSlot.workload);
  assert.notEqual(f.plan.slots[0].digest, f.plan.slots[1].digest);
  const original = expectOK(await cli(evaluate(a.file)));
  assert.deepEqual(original.coverage, { planned: 6, executed: 6, graded: 6 });
  const firstReport = load(original.json);
  assert.deepEqual(
    firstReport.slots.map((s: any) => s.run),
    f.plan.slots.map((s: any) => s.id),
  );
  assert.equal(firstReport.qualification.productUsability, "UNASSESSED");
  for (const slot of f.plan.slots)
    assert.ok(fs.existsSync(path.join(rootFor(slot.id), "stopped.json")));
  const ref = path.join(temp, "baseline");
  const exported = expectOK(
    await cli(
      ["export-run", "--run", f.plan.slots[0].id, "--output", ref],
      bothOff,
    ),
  );
  const b = setup("bad", "scripted-bad");
  const reference = { name: "fixed", path: ref, sha256: exported.sha256 };
  const policy = {
    version: 1,
    allowSameParentReleaseUnverified: false,
    thresholds: [
      {
        metric: "requiredHit",
        unit: "ratio",
        reducer: "every-repeat",
        operator: ">=",
        threshold: "1",
        minimumCoverage: "1",
      },
    ],
  };
  json(b.file, { ...b.data, references: [reference], policy });
  const second = expectOK(await cli(evaluate(b.file)));
  const r = load(second.json);
  assert.equal(r.compatibility[0].reference.sha256, exported.sha256);
  assert.equal(r.compatibility[0].questions.length, 3);
  assert.equal(r.slots.length, 2);
  assert.equal(r.slots[1].status, "COMPLETE");
  assert.ok(
    r.slots.every((s: any) =>
      s.questions.some((q: any) => q.verdict === "FAIL"),
    ),
  );
  assert.equal(r.compatibility[0].retrospectivePolicy.retrospective, true);
  const replay = expectOK(
    await cli(
      ["report", "--experiment", b.id, "--output", path.join(temp, "replay")],
      bothOff,
    ),
  );
  for (const k of ["json", "report"])
    assert.deepEqual(fs.readFileSync(replay[k]), fs.readFileSync(second[k]));
  const duplicate = expectOK(await cli(evaluate(b.file), bothOff));
  assert.deepEqual(duplicate, second);
  const fresh = path.join(temp, "regrade");
  const diagnostic = expectOK(
    await cli(
      [
        "regrade",
        "--experiment",
        b.id,
        "--reference",
        "fixed",
        "--output",
        fresh,
      ],
      { BENCHMARK_DISABLE_TARGET: "1" },
    ),
  );
  assert.equal(diagnostic.sourceBundleSha256, reference.sha256);
  assert.equal(
    openSeal(path.join(fresh, "reference-grade.json")).grade,
    diagnostic.grade,
  );
  assert.deepEqual(fs.readdirSync(path.join(ref, "grades")), ["original"]);
  assert.equal(
    sha(fs.readFileSync(path.join(ref, "bundle.json"))),
    reference.sha256,
  );
  const bad = setup("bad-ref");
  json(bad.file, {
    ...bad.data,
    references: [{ ...reference, sha256: "a".repeat(64) }],
  });
  assert.match((await cli(evaluate(bad.file))).stderr, /index mismatch/);
  assert.ok(!fs.existsSync(path.join(bad.root, "slots")));
});
test("public policy fixtures pool actual independent repeats and retain a sealed blank and wrong answer in the same fact denominator", async () => {
  const demos = path.join(temp, "public-policy-fixtures");
  execFileSync(
    process.execPath,
    ["examples/prepare-policy-fixtures.mjs", demos],
    { cwd: repository },
  );
  const run = async (name: string) => {
    const file = path.join(demos, name + ".json");
    const config = load(file);
    config.id = prefix + "-fixture-" + name;
    json(file, config);
    parents.push(
      path.join(repository, ".local/benchmark/experiments", config.id),
    );
    const output = expectOK(await cli(evaluate(file)));
    return load(output.json);
  };
  const pooled = await run("pooled");
  const [rule] = pooled.qualification.thresholds;
  assert.equal(pooled.qualification.retrospective, false);
  const trackedDirty = Boolean(
    execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], {
      cwd: repository,
      encoding: "utf8",
    }).trim(),
  );
  assert.equal(
    pooled.qualification.qualification,
    trackedDirty ? "UNASSESSED" : "PASS",
  );
  assert.equal(rule.status, trackedDirty ? "INSUFFICIENT_EVIDENCE" : "PASS");
  assert.deepEqual(
    rule.pooled,
    trackedDirty ? null : { numerator: "6", denominator: "8" },
  );
  assert.deepEqual(
    rule.evidence.map((r: any) => r.value),
    [
      { numerator: "3", denominator: "4" },
      { numerator: "3", denominator: "4" },
    ],
  );
  assert.equal(new Set(pooled.slots.map((s: any) => s.run)).size, 2);
  const ref = path.join(demos, "baseline");
  const archive = expectOK(
    await cli(
      ["export-run", "--run", pooled.slots[0].run, "--output", ref],
      bothOff,
    ),
  );
  const referenced = path.join(demos, "historical.json");
  const id = prefix + "-fixture-reference";
  parents.push(path.join(repository, ".local/benchmark/experiments", id));
  json(referenced, {
    ...load(path.join(demos, "pooled.json")),
    id,
    references: [{ name: "prior", path: ref, sha256: archive.sha256 }],
  });
  const mixed = load(expectOK(await cli(evaluate(referenced))).json);
  assert.deepEqual(mixed.qualification.thresholds[0].pooled, rule.pooled);
  const historical = mixed.compatibility[0];
  assert.equal(historical.reference.sha256, archive.sha256);
  assert.equal(historical.retrospectivePolicy.retrospective, true);
  assert.equal(historical.retrospectivePolicy.thresholds[0].pooled, null);
  assert.equal(
    historical.retrospectivePolicy.thresholds[0].status,
    "INSUFFICIENT_EVIDENCE",
  );
  for (const name of ["blank", "wrong"]) {
    const r = await run(name);
    const [threshold] = r.qualification.thresholds;
    const [slot] = r.slots;
    assert.equal(
      slot.questions[0].verdict,
      name === "blank" ? "MISSING" : "FAIL",
    );
    assert.deepEqual(slot.metrics.requiredHit, {
      numerator: 2,
      denominator: 4,
      rate: 0.5,
    });
    assert.deepEqual(threshold.evidence[0].value, {
      numerator: "2",
      denominator: "4",
    });
    assert.equal(threshold.evidence[0].covered, 3);
    assert.equal(threshold.status, "FAIL");
  }
});
test("sealed partial CLI coverage fails for two or zero of three", async () => {
  for (const [ackIndex, count, repeats] of [
    [4, 2, 1],
    [0, 0, 1],
    [4, 2, 2],
  ]) {
    const a = setup("partial-" + count + "-" + repeats);
    const thresholds = ["executionCoverage", "gradingCoverage"].map(
      (metric) => ({
        metric,
        unit: "ratio",
        reducer: "every-repeat",
        operator: ">=",
        threshold: "1",
        minimumCoverage: count === 0 ? "0" : "1",
      }),
    );
    json(a.file, {
      ...a.data,
      repeats,
      policy: {
        version: 1,
        allowSameParentReleaseUnverified: false,
        thresholds,
      },
    });
    const killed = await launch(
      evaluate(a.file),
      {
        TEST_SUFFIX: "/events/" + ackIndex + ".ack.json",
        TEST_WITNESS: path.join(temp, "prefix-" + count),
      },
      true,
    ).done;
    assert.equal(killed.signal, "SIGKILL", killed.stderr);
    const original = status(a.root).slots[0];
    const worker = openSeal(path.join(rootFor(original.id), "worker.json"));
    await confirmGroupStopped(worker.pgid);
    const again = await cli(evaluate(a.file));
    assert.equal(again.code, 1, again.stderr);
    const report = load(JSON.parse(again.stdout).json);
    assert.deepEqual(report.coverage, {
      planned: 3 * repeats,
      executed: count,
      graded: count,
    });
    if (repeats === 2) {
      const [first, second] = report.slots;
      assert.equal(first.status, "HALTED");
      assert.deepEqual(first.coverage, { planned: 3, executed: 2, graded: 2 });
      assert.equal(second.status, "NOT_STARTED");
      assert.ok(!fs.existsSync(path.join(a.root, "slots/2/started.json")));
      assert.ok(!fs.existsSync(rootFor(second.run)));
      for (const threshold of report.qualification.thresholds)
        assert.equal(threshold.evidence[1].value, null);
      const replay = expectOK(
        await cli(
          [
            "report",
            "--experiment",
            a.id,
            "--output",
            path.join(temp, "two-repeat-replay"),
          ],
          bothOff,
        ),
      );
      const closed = JSON.parse(again.stdout);
      for (const key of ["report", "json"])
        assert.deepEqual(
          fs.readFileSync(replay[key]),
          fs.readFileSync(closed[key]),
        );
    }
    assert.equal(report.qualification.qualification, "FAIL");
    for (const threshold of report.qualification.thresholds) {
      assert.equal(threshold.status, "FAIL");
      assert.deepEqual(threshold.evidence[0].value, {
        numerator: String(count),
        denominator: "3",
      });
    }
  }
});
test("suspended original target keeps its parent pending until stop-only seals the acknowledged prefix", async () => {
  const a = setup("suspended");
  const witness = path.join(temp, "five-events");
  const first = launch(
    evaluate(a.file),
    {
      TEST_SUFFIX: "/events/4.ack.json",
      TEST_HOLD: "1",
      TEST_WITNESS: witness,
    },
    true,
  );
  let suspended: any;
  try {
    await until(() => fs.existsSync(witness), 30000);
    const [slot, sibling] = status(a.root).slots;
    const child = rootFor(slot.id);
    const worker = openSeal(path.join(child, "worker.json"));
    assert.equal(worker.pid, worker.pgid);
    assert.equal(processStatus(worker), "RUNNING");
    process.kill(-worker.pgid, "SIGSTOP");
    suspended = worker;
    first.ps.kill("SIGKILL");
    assert.equal((await first.done).signal, "SIGKILL");
    const before = fs.readFileSync(path.join(a.root, "slots/1/started.json"));
    const admission = await cli(evaluate(a.file));
    assert.equal(admission.code, 1, admission.stderr);
    const waiting = JSON.parse(admission.stdout);
    assert.equal(waiting.phase, "AWAITING_CHILD_RECOVERY");
    assert.equal(waiting.reason, "OWNED_TARGET_EXIT_PENDING");
    assert.deepEqual(waiting.unstarted, [sibling.id]);
    assert.deepEqual(waiting.attempts, []);
    assert.deepEqual(waiting.recoverArgs, [
      "recover-run",
      "--run",
      slot.id,
      "--stop-only",
      "true",
    ]);
    assert.ok(!fs.existsSync(path.join(a.root, "closed.json")));
    assert.ok(!fs.existsSync(path.join(a.root, "slots/1/finished.json")));
    assert.ok(!fs.existsSync(rootFor(sibling.id)));
    assert.ok(!fs.existsSync(path.join(child, "execution.json")));
    assert.equal((await cli(waiting.recoverArgs, bothOff)).code, 1);
    const pending = expectOK(
      await cli(
        [
          "report",
          "--experiment",
          a.id,
          "--output",
          path.join(temp, "suspended-replay"),
        ],
        bothOff,
      ),
    );
    assert.deepEqual(
      fs.readFileSync(pending.json),
      fs.readFileSync(waiting.json),
    );
    const duplicate = await cli(evaluate(a.file));
    assert.equal(duplicate.code, 1);
    assert.deepEqual(JSON.parse(duplicate.stdout), waiting);
    assert.equal(processStatus(worker), "RUNNING");
    process.kill(-worker.pgid, "SIGCONT");
    suspended = undefined;
    await confirmGroupStopped(worker.pgid);
    assert.equal(
      expectOK(await cli(waiting.recoverArgs, bothOff)).status,
      "STOPPED",
    );
    const execution = openSeal(path.join(child, "execution.json"));
    assert.equal(execution.events.length, 5);
    assert.equal(execution.partial, true);
    const resumed = await cli(evaluate(a.file));
    assert.equal(resumed.code, 1, resumed.stderr);
    const report = load(JSON.parse(resumed.stdout).json);
    assert.deepEqual(
      report.coverage,
      { planned: 6, executed: 2, graded: 2 },
      String(report.slots[0].error),
    );
    assert.deepEqual(
      report.slots.map((r: any) => r.status),
      ["HALTED", "NOT_STARTED"],
    );
    assert.deepEqual(
      fs.readFileSync(path.join(a.root, "slots/1/started.json")),
      before,
    );
    assert.ok(!fs.existsSync(path.join(a.root, "slots/2/started.json")));
    assert.ok(!fs.existsSync(rootFor(sibling.id)));
  } finally {
    first.ps.kill("SIGKILL");
    await first.done;
    if (suspended && processStatus(suspended) === "RUNNING") {
      process.kill(-suspended.pgid, "SIGCONT");
      await confirmGroupStopped(suspended.pgid);
    }
  }
});
test("concurrent original recover-run keeps its child lease until stop-only finishes; the parent can recover the same prefix", async () => {
  const a = setup("child-lease");
  const killed = await launch(
    evaluate(a.file),
    {
      TEST_SUFFIX: "/events/4.ack.json",
      TEST_WITNESS: path.join(temp, "leased-prefix"),
    },
    true,
  ).done;
  assert.equal(killed.signal, "SIGKILL", killed.stderr);
  const [slot, next] = status(a.root).slots;
  const source = rootFor(slot.id);
  await confirmGroupStopped(openSeal(path.join(source, "worker.json")).pgid);
  const witness = path.join(temp, "child-has-lease");
  const release = path.join(temp, "release-child-lease");
  const stop = launch(
    ["recover-run", "--run", slot.id, "--stop-only", "true"],
    {
      ...bothOff,
      TEST_SUFFIX: "/stopped.json",
      TEST_WITNESS: witness,
      TEST_RELEASE: release,
    },
    true,
  );
  try {
    await until(() => fs.existsSync(witness), 30000);
    const busy = await cli(evaluate(a.file));
    assert.equal(busy.code, 1);
    assert.ok(!fs.existsSync(path.join(a.root, "closed.json")));
    assert.match(busy.stderr, /CONTROLLER_BUSY/);
    assert.ok(!fs.existsSync(path.join(a.root, "slots/1/finished.json")));
    assert.ok(!fs.existsSync(rootFor(next.id)));
  } finally {
    fs.writeFileSync(release, "release");
    assert.equal(expectOK(await stop.done).status, "STOPPED");
  }
  const retry = await cli(evaluate(a.file));
  assert.equal(retry.code, 1, retry.stderr);
  const r = load(JSON.parse(retry.stdout).json);
  assert.deepEqual(r.coverage, { planned: 6, executed: 2, graded: 2 });
  assert.deepEqual(
    r.slots.map((s: any) => s.run),
    [slot.id, next.id],
  );
  assert.deepEqual(
    r.slots.map((s: any) => s.status),
    ["HALTED", "NOT_STARTED"],
  );
  assert.ok(!fs.existsSync(rootFor(next.id)));
});
test("two normal CLI processes cannot claim an experiment concurrently; crash before dispatch never replaces a slot", async () => {
  const a = setup("concurrent"),
    witness = path.join(temp, "lock-witness");
  json(a.file, {
    ...a.data,
    policy: {
      version: 1,
      allowSameParentReleaseUnverified: false,
      thresholds: [
        {
          metric: "executionCoverage",
          unit: "ratio",
          reducer: "every-repeat",
          operator: ">=",
          threshold: "1",
          minimumCoverage: "0",
        },
      ],
    },
  });
  const one = launch(
    evaluate(a.file),
    {
      TEST_SUFFIX: "/slots/1/started.json",
      TEST_HOLD: "1",
      TEST_WITNESS: witness,
    },
    true,
  );
  try {
    for (let i = 0; i < 500 && !fs.existsSync(witness); i++)
      await new Promise((r) => setTimeout(r, 30));
    assert.ok(fs.existsSync(witness));
    const two = await cli(evaluate(a.file));
    assert.notEqual(two.code, 0);
    assert.match(two.stderr, /CONTROLLER_BUSY/);
  } finally {
    one.ps.kill("SIGKILL");
    await one.done;
  }
  const resumed = await cli(evaluate(a.file));
  assert.equal(resumed.code, 1, resumed.stderr);
  const report = load(JSON.parse(resumed.stdout).json);
  assert.equal(report.slots[0].status, "HALTED");
  assert.equal(report.slots[1].status, "NOT_STARTED");
  const [threshold] = report.qualification.thresholds;
  assert.equal(threshold.status, "INSUFFICIENT_EVIDENCE");
  assert.equal(threshold.evidence[1].value, null);
  assert.deepEqual(report.coverage, { planned: 6, executed: 0, graded: 0 });
  assert.ok(!fs.existsSync(rootFor(status(a.root).slots[0].id)));
});
test("crash after execution seal recovers the same domain and crash between slots resumes only the next slot", async () => {
  for (const [name, suffix] of [
    ["pregrade", "/stopped.json"],
    ["between", "/slots/1/finished.json"],
  ]) {
    const a = setup(name),
      witness = path.join(temp, name + "-witness");
    const first = await launch(
      evaluate(a.file),
      { TEST_SUFFIX: suffix, TEST_WITNESS: witness },
      true,
    ).done;
    assert.equal(first.signal, "SIGKILL", first.stderr);
    assert.ok(fs.existsSync(witness));
    const planned = status(a.root).slots;
    const before = fs.readFileSync(
      path.join(rootFor(planned[0].id), "execution.json"),
    );
    const resumed = expectOK(await cli(evaluate(a.file)));
    assert.equal(resumed.coverage.graded, 6);
    assert.deepEqual(
      fs.readFileSync(path.join(rootFor(planned[0].id), "execution.json")),
      before,
    );
    assert.equal(marked(a.root, 1).id, planned[0].id);
    assert.equal(marked(a.root, 2).id, planned[1].id);
    assert.ok(marked(a.root, 2).previousGapMs >= 0);
  }
});
test("controller death after the local work server receives a request retains the uncertain reservation and suppresses the following slot", async () => {
  const a = setup("uncertain");
  let received = 0;
  let confirm!: () => void;
  const arrived = new Promise<void>((resolve) => {
    confirm = resolve;
  });
  const srv = http.createServer(async (req) => {
    for await (const _ of req) {
    }
    received++;
    confirm();
  });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  const port = (srv.address() as { port: number }).port;
  const adapter = "test_case/offline/benchmark/fixtures/c-native-bridge.ts";
  const role = (allocations: number[]) => ({
    effort: "low",
    temperature: null,
    tools: ["lookup"],
    allocations,
  });
  json(a.childFile, {
    ...a.child,
    target: "native",
    cohort: "public-rehearsal",
    billingPolicy: "record-only",
    workload: "deepseek-rehearsal",
    timeoutSeconds: 900,
    workloadCallsPerEvent: 8,
    maxJudgeCalls: 40,
    comparison: {
      phase: "formal",
      boundary: "fresh-session",
      rehearsalEndpoint: `http://127.0.0.1:${port}/chat/completions`,
      release: {
        model: "synthetic-release",
        returnedModel: "deepseek-flash",
        checkedAt: "2026-11-28T00:00:00.000Z",
        source: "https://api-docs.deepseek.com/quick_start/pricing",
      },
      tariff: null,
      roles: {
        main: role([2, 1, 1, 1, 1, 1]),
        memory: role([0, 0, 1, 1, 0, 0]),
      },
      adapter: {
        entry: adapter,
        sha256: sha(fs.readFileSync(path.join(repository, adapter))),
      },
    },
  });
  const first = launch(evaluate(a.file));
  let timeout: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      arrived,
      first.done.then((r) => {
        throw Error(r.stderr);
      }),
      new Promise((_, reject) => {
        timeout = setTimeout(
          () => reject(Error("loopback work did not arrive")),
          30000,
        );
      }),
    ]);
    first.ps.kill("SIGKILL");
    await first.done;
    const again = await cli(evaluate(a.file));
    assert.equal(again.code, 1, again.stderr);
    const receipt = marked(a.root, 1);
    assert.match(receipt.error, /uncertain|unsettled/i);
    assert.equal(receipt.requests.length, 1);
    assert.equal(receipt.requests[0].settled, false);
    const [original, next] = status(a.root).slots;
    assert.equal(status(a.root).resumeAfterReconciliation, false);
    assert.ok(!fs.existsSync(rootFor(next.id)));
    // A terminal parent can leave the interrupted facility for explicit stop-only recovery.
    const recovered = expectOK(
      await cli(
        ["recover-run", "--run", original.id, "--stop-only", "true"],
        bothOff,
      ),
    );
    assert.equal(recovered.status, "STOPPED");
    assert.equal(marked(a.root, 1).status, "HALTED");
    assert.ok(!fs.existsSync(path.join(a.root, "slots/2/started.json")));
    const replay = expectOK(
      await cli(
        [
          "report",
          "--experiment",
          a.id,
          "--output",
          path.join(temp, "default-stop-replay"),
        ],
        bothOff,
      ),
    );
    const closed = JSON.parse(again.stdout);
    for (const key of ["json", "report"])
      assert.deepEqual(
        fs.readFileSync(replay[key]),
        fs.readFileSync(closed[key]),
      );
    assert.equal(received, 1);
  } finally {
    clearTimeout(timeout);
    first.ps.kill("SIGKILL");
    srv.closeAllConnections();
    await new Promise<void>((r) => srv.close(() => r()));
  }
});

test("only original account reconciliation releases an unstarted repeat; the lost grade and spent reservation retain their original identity", async () => {
  const a = setup("settlement");
  json(a.file, { ...a.data, resumeAfterReconciliation: true });
  const account = path.join(temp, "settlement-account");
  fs.mkdirSync(account, { recursive: true, mode: 0o700 });
  const vars = { BENCHMARK_OPERATOR_ACCOUNT: account };
  const first = await launch(
    evaluate(a.file),
    {
      ...vars,
      TEST_SUFFIX: "/execution.json",
      TEST_WITNESS: path.join(temp, "settlement-execution"),
    },
    true,
  ).done;
  assert.equal(first.signal, "SIGKILL", first.stderr);
  const [slot, next] = status(a.root).slots,
    source = rootFor(slot.id);
  const recorded = fs.readFileSync(path.join(source, "execution.json"));
  const { claim, send } =
    await import("../../online/benchmark/operator/transport.ts");
  const oldFetch = globalThis.fetch,
    oldAccount = process.env.BENCHMARK_OPERATOR_ACCOUNT,
    oldKey = process.env.SECRETARY_BENCHMARK_JUDGE_KEY;
  let attempts = 0;
  try {
    process.env.BENCHMARK_OPERATOR_ACCOUNT = account;
    process.env.SECRETARY_BENCHMARK_JUDGE_KEY = "local-synthetic-reader";
    await claim(openSeal(path.join(source, "manifest.json")), slot.id);
    globalThis.fetch = async (input) => {
      if (String(input).endsWith("/usage")) {
        const w = {
          status: "ok",
          percent: 0,
          resetsAt: new Date(Date.now() + 86400000).toISOString(),
        };
        return Response.json({ usage: { rolling: w, weekly: w, monthly: w } });
      }
      attempts++;
      throw Error("fixture connection closed after transport dispatch");
    };
    await assert.rejects(
      send(
        source,
        openSeal(path.join(source, "manifest.json")),
        "judge",
        JSON.stringify({
          model: "deepseek-v4.1-flash",
          stream: true,
          max_tokens: 128,
          messages: [],
        }),
      ),
      /fixture connection closed/,
    );
  } finally {
    globalThis.fetch = oldFetch;
    if (oldAccount === undefined) delete process.env.BENCHMARK_OPERATOR_ACCOUNT;
    else process.env.BENCHMARK_OPERATOR_ACCOUNT = oldAccount;
    if (oldKey === undefined) delete process.env.SECRETARY_BENCHMARK_JUDGE_KEY;
    else process.env.SECRETARY_BENCHMARK_JUDGE_KEY = oldKey;
  }
  assert.equal(attempts, 1);
  assert.ok(!fs.existsSync(path.join(source, "stopped.json")));
  const early = await cli(evaluate(a.file), vars);
  assert.equal(early.code, 1, early.stderr);
  const recovery = JSON.parse(early.stdout);
  assert.equal(recovery.phase, "AWAITING_CHILD_RECOVERY");
  assert.deepEqual(recovery.unstarted, [next.id]);
  assert.equal(recovery.attempts.length, 1);
  assert.equal(recovery.run, slot.id);
  assert.ok(!fs.existsSync(path.join(a.root, "closed.json")));
  assert.ok(!fs.existsSync(path.join(a.root, "slots/1/finished.json")));
  assert.ok(!fs.existsSync(rootFor(next.id)));
  const repeatEarly = await cli(evaluate(a.file), vars);
  assert.deepEqual(JSON.parse(repeatEarly.stdout), recovery);
  const offlineRecovery = expectOK(
    await cli(
      [
        "report",
        "--experiment",
        a.id,
        "--output",
        path.join(temp, "recovery-replay"),
      ],
      bothOff,
    ),
  );
  for (const key of ["json", "report"])
    assert.deepEqual(
      fs.readFileSync(offlineRecovery[key]),
      fs.readFileSync(recovery[key]),
    );
  const blocked = setup("multiple-parents");
  assert.match(
    (await cli(evaluate(blocked.file), vars)).stderr,
    /Account reconciliation pending/,
  );
  assert.deepEqual(recovery.recoverArgs, [
    "recover-run",
    "--run",
    slot.id,
    "--stop-only",
    "true",
  ]);
  const stopped = expectOK(
    await cli(recovery.recoverArgs, { ...vars, ...bothOff }),
  );
  assert.equal(stopped.run, slot.id);
  assert.equal(stopped.status, "STOPPED");
  assert.ok(!fs.existsSync(path.join(source, "grades")));
  const pending = await cli(evaluate(a.file), vars);
  assert.equal(pending.code, 1, pending.stderr);
  const partial = load(JSON.parse(pending.stdout).json);
  assert.equal(partial.slots[0].status, "AWAITING_RECONCILIATION");
  assert.deepEqual(partial.coverage, { planned: 6, executed: 3, graded: 0 });
  const offline = await cli(
    [
      "report",
      "--experiment",
      a.id,
      "--output",
      path.join(temp, "pending-replay"),
    ],
    bothOff,
  );
  assert.equal(offline.code, 0, offline.stderr);
  assert.deepEqual(
    fs.readFileSync(JSON.parse(offline.stdout).json),
    fs.readFileSync(JSON.parse(pending.stdout).json),
  );
  const alternate = {
    BENCHMARK_OPERATOR_ACCOUNT: path.join(temp, "wrong-account"),
  };
  assert.match(
    (await cli(evaluate(a.file), alternate)).stderr,
    /different freeze/,
  );
  const reservation = marked(a.root, 1).requests[0];
  const priorFinish = fs.readFileSync(
    path.join(a.root, "slots/1/finished.json"),
  );
  const again = await cli(evaluate(a.file), vars);
  assert.equal(again.code, 1);
  assert.ok(!fs.existsSync(rootFor(next.id)));
  const foreign = setup("different");
  assert.match(
    (await cli(evaluate(foreign.file), vars)).stderr,
    /Account reconciliation pending/,
  );
  const proof = json(path.join(temp, "private-proof.json"), {
    attempt: reservation.id,
    run: slot.id,
    freeze: slot.digest,
    wireDigest: reservation.wireDigest,
    disposition: "retain-full-ceiling",
    basis: "Fixture confirms one synthetic reader dispatch and no response.",
  });
  const reconciled = expectOK(
    await cli(
      [
        "reconcile-call",
        "--run",
        slot.id,
        "--attempt",
        reservation.id,
        "--evidence",
        proof,
        "--approval",
        sha(fs.readFileSync(proof)),
      ],
      vars,
    ),
  );
  assert.equal(reconciled.originalFreezeClosed, true);
  const resumed = await cli(evaluate(a.file), vars);
  assert.equal(resumed.code, 1, resumed.stderr);
  const report = load(JSON.parse(resumed.stdout).json);
  assert.equal(
    report.slots[0].continuation.requests[0].attempt,
    reservation.id,
  );
  assert.deepEqual(report.coverage, { planned: 6, executed: 6, graded: 3 });
  assert.equal(report.slots[1].status, "COMPLETE");
  assert.ok(report.slots[1].gapSincePriorSlotMs >= 0);
  assert.deepEqual(
    fs.readFileSync(path.join(a.root, "slots/1/finished.json")),
    priorFinish,
  );
  assert.deepEqual(
    fs.readFileSync(path.join(source, "execution.json")),
    recorded,
  );
  assert.equal(
    fs
      .readdirSync(path.join(source, "transport"))
      .filter((n) => n.endsWith(".request.json")).length,
    1,
  );
});
