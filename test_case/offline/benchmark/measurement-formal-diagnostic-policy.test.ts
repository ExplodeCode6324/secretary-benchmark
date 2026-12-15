import { windowScope } from "../../online/benchmark/measurement/formal/host/sizing.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { repository, sha } from "../../online/benchmark/io.ts";
import {
  inspectInstalledBuild,
  resolveProkBotRuntime,
  verifyBudgetLaunch,
} from "../../online/benchmark/prokbot/variant.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import {
  checkDigest,
  freezeChoices,
  verifyChoice,
} from "../../online/benchmark/measurement/formal/host/choices.ts";
import {
  freshDeadline,
  remainingWindow,
} from "../../online/benchmark/measurement/formal/host/diagnostic-window.ts";
import {
  intervention,
  clusters,
} from "../../online/benchmark/measurement/formal/host/diagnostic-campaign.ts";
import { pairClocks } from "../../online/benchmark/measurement/formal/host/diagnostic-report.ts";
import { validate } from "../../online/benchmark/measurement/formal/host/store.ts";
import { runWindow } from "../../online/benchmark/measurement/formal/host/window.ts";
import { formalCommand } from "../../online/benchmark/measurement/formal/host/index.ts";

const build = (variant: "original" | "native-budget-v1") => {
  const h = sha(variant);
  return {
    profile: pairProfile(
      "prokbot",
      windowScope.window,
      variant === "original" ? undefined : variant,
    ),
    tools: ["sandbox_mail", "sandbox_task_registry"],
    permissions: ["resource-pages-v2"],
    initial: h,
    adapter: h,
    prompts: h,
    runtime: h,
    prokbotBuild: {
      variant,
      fingerprint: h,
      manifestSha256: h,
      hostImageId: "sha256:" + h,
    },
  };
};
test("P7 binds two distinct builds and the sole missing-cap rule before a live W", () => {
  const f = freezeChoices(build);
  const go = { kind: "go" as const };
  const example = JSON.parse(
    readFileSync(path.join(repository, "examples/formal/window.json"), "utf8"),
  );
  checkDigest(f, validate({ ...example, choiceDigest: f.digest }));
  verifyChoice(f, "original", build("original"));
  verifyChoice(f, "native-budget-v1", build("native-budget-v1"));
  assert.throws(() => checkDigest(f, { route: go }), /VARIANT_DIGEST/);
  assert.throws(
    () => checkDigest(f, { route: go, choiceDigest: sha("other") }),
    /VARIANT_DIGEST/,
  );
  assert.throws(
    () => validate({ ...example, choiceDigest: "other" }),
    /HOST_CONFIG/,
  );
  assert.throws(
    () => verifyChoice(f, "native-budget-v1", build("original")),
    /VARIANT_DRIFT/,
  );
  assert.throws(
    () =>
      verifyChoice(
        { ...f, rule: { ...f.rule, sends: 1 as 0 } },
        "original",
        build("original"),
      ),
    /VARIANT_DRIFT/,
  );
  assert.throws(
    () =>
      verifyChoice(
        { ...f, original: { ...f.original, prompts: sha("swap") } },
        "native-budget-v1",
        build("native-budget-v1"),
      ),
    /VARIANT_DRIFT/,
  );
  assert.throws(() => freezeChoices(() => build("original")), /VARIANT_DRIFT/);
});
test("W01-06, expired runs, ambiguous lanes and extra inputs cannot start", async (t) => {
  const original = process.env;
  process.env = { ...original, BENCHMARK_DISABLE_JUDGE: "1" };
  t.after(() => {
    process.env = original;
  });
  delete process.env.BENCHMARK_DISABLE_TARGET;
  assert.throws(() => inspectInstalledBuild("original"), /DOUBLE_DISABLE/);
  for (let i = 1; i <= 6; i++) {
    const batch = "issue8-w-202612" + (i <= 3 ? "14" : "15") + "-0" + i;
    assert.throws(() => runWindow({ resume: batch }), /RETIRED_CAMPAIGN/);
  }
  assert.throws(
    () => freshDeadline("2001-01-01T00:00:00.000Z"),
    /FORMAL_EXPIRED/,
  );
  for (const args of [
    ["variants"],
    ["diagnostic", "window-report", "--run", "x", "--sha256", sha("x")],
    ["diagnostic", "report", "--bundle", "a", "--sha256", sha("b")],
  ])
    await assert.rejects(formalCommand(args), /DOUBLE_DISABLE/);
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  for (const variant of ["original", "native-budget-v1"] as const)
    assert.throws(() => resolveProkBotRuntime(variant), /N_TARGET_DISABLED/);
  assert.throws(
    () => verifyBudgetLaunch({ mode: "lima" }, sha("unused")),
    /N_TARGET_DISABLED/,
  );
  for (const command of ["stock", "window"])
    await assert.rejects(
      formalCommand([command, "--config", "x"]),
      /HOST_LANE/,
    );
  for (const command of ["window", "prepare", "transfer", "preflight"])
    await assert.rejects(
      formalCommand(["diagnostic", command, "--config", "x"]),
      /HOST_LANE/,
    );
  await assert.rejects(
    formalCommand(["diagnostic", "grade", "--run", "x"]),
    /JUDGE_LANE/,
  );
  await assert.rejects(
    formalCommand(["diagnostic", "stock", "--config", "x"]),
    /DIAGNOSTIC_COMMAND/,
  );
  await assert.rejects(
    formalCommand([
      "diagnostic",
      "prepare",
      "--config",
      "x",
      "--ready",
      sha("y"),
    ]),
    /HOST_FIELDS/,
  );
});
test("interruption, adjacent successes and failed denominators are retained separately", () => {
  const rows = [true, false, false, true].map((ok, i) => ({
    arm: i % 2 ? ("prokbot" as const) : ("secretary" as const),
    run: "r" + i,
    wallMs: 50 + i,
    resumed: i === 0,
    interventions:
      i === 0
        ? [
            {
              cursor: 2,
              paused: "start",
              restarted: "end",
              pauseMs: 11,
              restartMs: 12,
            },
          ]
        : [],
    result: ok ? "COMPLETE" : "INCOMPLETE",
    failure: ok
      ? null
      : { type: "error" as const, reason: "CAPACITY", digest: sha("CAPACITY") },
    actions: 4,
    calls: 5,
    unknown: [],
  }));
  const [group] = clusters(rows);
  assert.equal(group.previous, "r0");
  assert.equal(group.next, "r3");
  assert.equal(group.length, 2);
  assert.equal(intervention(rows)[0].pair, 1);
  assert.equal(pairClocks(rows)[0].uninterruptedSecretaryMinusProkbotMs, null);
  const uninterrupted = rows.map((r) => ({
    ...r,
    result: "COMPLETE",
    resumed: false,
  }));
  assert.equal(
    pairClocks(uninterrupted)[0].uninterruptedSecretaryMinusProkbotMs,
    -1,
  );
});

test("W never retries attempted arms, even when both arms fail their capability checks", () => {
  const verdict = sha("pair-decision");
  const first = {
    result: "INCOMPLETE",
    status: "FAIL",
    digest: sha("secretary"),
  };
  const complete = { ...first, result: "COMPLETE" };
  const second = { ...complete, digest: sha("prokbot") };
  assert.deepEqual(remainingWindow("example", [first], first.digest), [
    "example-pair.window.W-prokbot",
  ]);
  assert.deepEqual(remainingWindow("example", [complete, second], verdict), []);
  assert.deepEqual(
    remainingWindow(
      "example",
      [complete, { ...second, result: "INCOMPLETE" }],
      second.digest,
    ),
    [],
  );
  assert.throws(
    () => remainingWindow("example", [first, second], first.digest),
    /DIAGNOSTIC_STOP/,
  );
  assert.throws(
    () => remainingWindow("example", [complete], verdict),
    /DIAGNOSTIC_STOP/,
  );
  assert.throws(
    () => remainingWindow("example", [first], verdict),
    /DIAGNOSTIC_STOP/,
  );
  assert.throws(
    () => remainingWindow("example", [], verdict),
    /DIAGNOSTIC_PARENT/,
  );
});
test("a selected W requires explicit, selection-bound evidence of a downstream gap before consuming its successor", async (t) => {
  const { coreGap } =
    await import("../../online/benchmark/measurement/formal/host/diagnostic-core.ts");
  const { version } =
    await import("../../online/benchmark/measurement/formal/schedule/index.ts");
  const { core } =
    await import("../../online/benchmark/measurement/formal/host/core.ts");
  const { writeJSON, mkdir } = await import("../../online/benchmark/io.ts");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const base = path.join(repository, ".local/benchmark");
  mkdir(base);
  const dir = mkdtempSync(path.join(base, "test-gap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scope = {
    ...windowScope,
    version,
    core,
    benchmark: "c".repeat(40),
    selectionHash: sha("W"),
  } as const;
  const batch = "selected";
  let n = 0;
  function store(o: unknown) {
    const file = path.join(dir, ++n + ".json");
    writeJSON(file, o);
    return { file, sha256: sha(readFileSync(file)) };
  }
  const run = (ref?: ReturnType<typeof store>) =>
    coreGap(ref, batch, scope, dir, "original");
  assert.throws(() => run(), /CORE_GAP_REQUIRED/);
  const sample = JSON.parse(
    readFileSync(
      path.join(repository, "examples/formal/diagnostic-r-core-gap.json"),
      "utf8",
    ),
  );
  assert.throws(() => run(store(sample)), /CORE_SCOPE/);
  const gap = { ...sample, batch, selectionHash: scope.selectionHash };
  for (const delta of [
    { window: 128000 },
    { windowPolicy: undefined },
    { windowPolicy: "issue8-fixed-200000-v1" },
  ])
    assert.throws(() => run(store({ ...gap, ...delta })));
  assert.equal(
    run(store(gap)).filter((g) => g.status === "NOT_TESTED").length,
    10,
  );
  gap.matrix[0].status = "FAIL";
  assert.throws(() => run(store(gap)), /CORE_ITEM/);
  const proof = {
    ...scope,
    status: "FAIL",
    item: 1,
    coverage: "capability",
    blocking: [],
    notTested: [],
  };
  gap.matrix[0].proof = store({ ...proof, blocking: ["unresolved"] });
  assert.throws(() => run(store(gap)), /CORE_PROOF/);
  gap.matrix[0].proof = store({ ...proof, selectionHash: sha("another W") });
  assert.throws(() => run(store(gap)), /CORE_PROOF/);
  for (const delta of [
    { window: 128000 },
    { windowPolicy: "issue8-fixed-200000-v1" },
    { windowPolicy: undefined },
  ]) {
    gap.matrix[0].proof = store({ ...proof, ...delta });
    assert.throws(() => run(store(gap)), /CORE_PROOF|HOST_FIELDS/);
  }
  gap.matrix[0].proof = store(proof);
  assert.deepEqual(run(store(gap))[0], {
    gate: "R-Core-1",
    status: "FAIL",
    evidence: gap.matrix[0].proof.sha256,
  });
  gap.matrix[0].proof.sha256 = sha("tamper");
  assert.throws(() => run(store(gap)), /EXTERNAL_DIGEST/);
  assert.throws(() => run(store({ ...gap, accepted: true })), /HOST_FIELDS/);
});
