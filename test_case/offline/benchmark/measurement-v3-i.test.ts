import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readJSON, repository } from "../../online/benchmark/io.ts";
import {
  devBlock,
  parseConfig,
  schedule,
  local,
  wireGuard,
  safeReason,
} from "../../online/benchmark/measurement/v3/runner.ts";
import { operatorCommand } from "../../online/benchmark/measurement/v3/operator.ts";
import { capacities } from "../../online/benchmark/measurement/v3/report.ts";
import {
  arms,
  candidates,
} from "../../online/benchmark/measurement/v3/contract.ts";

const read = (name: string) =>
  readJSON(path.join(repository, "examples/measurement-v3", name + ".json"));
test("I restricts preflight to scoped scripted cases and refuses mixed capability settings", () => {
  const cfg = read("preflight");
  assert.equal(parseConfig(cfg).samples.length, 11);
  for (const arm of arms) {
    const rows = cfg.samples.filter((r: { arm: string }) => r.arm === arm);
    for (const n of candidates)
      assert.ok(rows.some((r: { window: number }) => r.window === n));
  }
  for (const patch of [
    { transport: "live" },
    { token: "private" },
    { privateRoot: undefined },
    { longMemRoot: undefined },
    { longMemRoot: ".local/test-credentials" },
    { deadline: "tomorrow" },
  ])
    assert.throws(() => parseConfig({ ...cfg, ...patch }));
  for (const patch of [
    { arm: "pi", scenario: "strict" },
    { window: 123 },
    { scenario: "smoke" },
    { scenario: "routes", pressureTurns: 10 },
    { maxSteps: 0 },
    { summaryThreshold: 8000 },
  ])
    assert.throws(() =>
      parseConfig({ ...cfg, samples: [{ ...cfg.samples[0], ...patch }] }),
    );
  assert.equal(parseConfig(read("native")).samples.length, 3);
  assert.equal(parseConfig(read("recovery")).samples.length, 2);
});
test("I preserves bounded calibration, restart and the post-recovery route", () => {
  const cfg = parseConfig(read("calibration"));
  const t = schedule(cfg, cfg.samples[0]);
  assert.equal(t.trajectory?.long, true);
  assert.equal(t.actions.filter((a) => a.phase === "pressure").length, 4);
  assert.equal(t.actions.at(-2)?.action, "restart");
  assert.equal(t.actions.at(-1)?.phase, "restart");
  const full = parseConfig(read("preflight"));
  for (const s of full.samples.filter((s) => s.scenario === "routes")) {
    const r = schedule(full, s);
    assert.equal(r.deliveries.length, 13);
    assert.equal(r.deliveries.at(-1)?.id, "recovered");
    assert.ok(r.deliveries.some((d) => d.route === "declared_input"));
  }
});
test("I fails closed on host-only markers, future deliveries and metadata", () => {
  const d = {
    id: "history-2",
    sequence: 2,
    kind: "input" as const,
    route: "imported_note" as const,
    text: '{"example":"future"}',
  };
  const guard = wireGuard(["test-key"], [d], true);
  for (const body of [
    "test-key",
    { text: d.text },
    d.id,
    { answer_session_ids: [] },
  ])
    assert.throws(() => guard(body));
  guard({ messages: [{ role: "user", content: "history-1" }] });
  assert.equal(
    safeReason(new Error("/private/location")),
    "V3_RUNTIME_FAILURE",
  );
});
test("I common windows reject partial and missing evidence; keep native separately", () => {
  const checks = arms.map((arm) => ({
    arm,
    window: 64000,
    status: "FEASIBLE" as const,
    reason: "seen",
  }));
  assert.deepEqual(capacities(checks).common, [64000]);
  assert.deepEqual(capacities(checks.slice(0, 2)).common, []);
  assert.deepEqual(
    capacities([...checks, { ...checks[2], status: "UNKNOWN" }]).common,
    [],
  );
  const rejected = { ...checks[2], status: "REJECTED" as const };
  assert.equal(
    capacities([rejected, ...checks]).rows.find(
      (r) => r.arm === "prokbot" && r.window === 64000,
    )?.status,
    "REJECTED",
  );
});
test("I rejects alias paths, invalid run identifiers and unrecognized CLI switches", async () => {
  assert.throws(() => local(".local/benchmark/a/../b"), /ALIAS/);
  await assert.rejects(
    operatorCommand(["resume", "--run", "../run"]),
    /RUN_ID/,
  );
  await assert.rejects(
    operatorCommand(["preflight", "--config", "bad", "--live", "1"]),
    /ARGUMENTS/,
  );
  await assert.rejects(
    operatorCommand(["report", "--bundle", "examples/measurement-v3"]),
    /OUTSIDE_BENCHMARK_ROOT/,
  );
});

test("I halts dev on an unbound history or confirmed owner capacity block", () => {
  const cfg = parseConfig(read("secretary-capacity"));
  assert.equal(cfg.samples[0].window, 100000);
  const full = parseConfig(read("preflight"));
  assert.equal(
    full.samples.find((s) => s.scenario === "dev" && s.arm === "secretary")
      ?.window,
    "native",
  );
  const d = {
    id: "history",
    sequence: 1,
    kind: "input" as const,
    route: "imported_note" as const,
    text: "record",
  };
  const frame = {
    arm: "secretary",
    core: { overview: { session: { state: "CAPACITY_BLOCKED" } } },
    snapshot: { identity: { state: "CAPACITY_BLOCKED" } },
  };
  const check = (f: unknown) =>
    devBlock(f as Parameters<typeof devBlock>[0], d);
  assert.equal(check(frame), "CAPACITY_BLOCKED");
  frame.snapshot.identity.state = "IDLE";
  assert.equal(check(frame), "DEV_INPUT_UNVERIFIED");
  assert.equal(
    check({ ...frame, receipt: d, received: { ...d, text: "changed" } }),
    "DEV_INPUT_UNVERIFIED",
  );
  assert.equal(check({ ...frame, receipt: d, received: d }), null);
  assert.equal(
    check({ arm: "pi", receipt: { ...d, sequence: 2 } }),
    "DEV_INPUT_UNVERIFIED",
  );
});

test("I freezes optional Secretary dev restart and read separately from its input and question", () => {
  const cfg = read("secretary-capacity");
  cfg.samples[0].restartRead = true;
  const config = parseConfig(cfg);
  const sample = config.samples[0];
  for (const patch of [{ arm: "pi" }, { scenario: "window" }]) {
    assert.throws(
      () => parseConfig({ ...cfg, samples: [{ ...sample, ...patch }] }),
      /V3_SCENARIO/,
    );
  }
  const ds = [
    {
      kind: "input" as const,
      route: "imported_note" as const,
      id: "history1",
      sequence: 1,
      text: "history",
    },
    {
      kind: "probe" as const,
      route: "user_message" as const,
      id: "question",
      sequence: 2,
      text: "question",
    },
  ];
  const ordinary = schedule(config, { ...sample, restartRead: undefined }, ds);
  const extended = schedule(config, sample, ds);
  assert.deepEqual(extended.actions.slice(0, -2), ordinary.actions);
  assert.deepEqual(extended.deliveries.slice(0, -1), ds);
  assert.equal(extended.actions.at(-2)?.action, "restart");
  assert.equal(extended.deliveries.at(-1)?.kind, "unscored");
  assert.equal(extended.deliveries.at(-1)?.sequence, 3);
  assert.equal(ds.length, 2);
});
