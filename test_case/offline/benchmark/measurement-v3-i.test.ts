import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readJSON, repository } from "../../online/benchmark/io.ts";
import {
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
