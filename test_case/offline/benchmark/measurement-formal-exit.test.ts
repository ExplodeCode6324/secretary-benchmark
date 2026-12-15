import assert from "node:assert/strict";
import test from "node:test";
import {
  fixedWindow,
  fixedWindowPolicy,
  freezeFormal,
  verifyFrozen,
} from "../../online/benchmark/measurement/formal/contract.ts";
import {
  disabledJudge,
  windowSchedule,
  replayWindowV3,
  type WindowOptions,
} from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import { verifySchedule } from "../../online/benchmark/measurement/formal/schedule/index.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { fixture } from "./measurement-formal-exit-fixture.ts";

for (const arm of ["secretary", "prokbot"] as const) {
  const S = arm === "secretary";
  test(
    arm +
      " W4 accepts one removal at E even with the second source still resident",
    () => {
      const { audit, E, R, sources } = fixture(arm);
      const x = audit();
      assert.equal(x.status, "MET");
      assert.equal(x.exit, E);
      assert.equal(x.restart, R);
      assert.equal(x.witness, sources[0]);
      assert.equal(x.events, 1);
      assert.equal(x.sources[0].effective, E);
      assert.ok(x.sources.every((s) => s.following! < E));
      assert.equal(x.sources[1].atExit, "PRESENT");
      assert.equal(x.sources[1].atRestart, "PRESENT");
      assert.equal(x.continuation, 32);
      assert.equal(x.continued.filter((c) => c.completed).length, 2);
      assert.ok(!JSON.stringify(x).includes("Repeated acknowledgement"));
    },
  );
  test(
    arm +
      " W4 counts a shared removal once and permits different qualifying sources",
    () => {
      const both = fixture(arm, { removed: [0, 1] }).audit();
      assert.equal(both.status, "MET");
      assert.ok(both.sources.every((s) => s.qualifying));
      assert.equal(both.events, 1);
      assert.equal(both.witness, both.sources[0].source);
      const other = fixture(arm, { removed: [1] }).audit();
      assert.equal(other.status, "MET");
      assert.equal(other.witness, other.sources[1].source);
    },
  );
  test(
    arm +
      " W4 rejects no exit, second Main of exit, restart-only and renewed residency",
    () => {
      for (const when of ["none", "late", "restart"] as const) {
        const f = fixture(arm, { when });
        const x = f.audit();
        assert.equal(x.status, "PREREQUISITE_NOT_MET", when);
        assert.equal(x.witness, null);
        if (when === "late") {
          const second = f.calls.filter(
            (c) => c.role === "main" && c.phase === "exit",
          )[1];
          assert.equal(x.sources[0].effective, second.seq);
          assert.ok(second.seq > x.exit!);
        }
        if (when === "none") assert.ok(x.sources.every((s) => !s.trigger));
      }
      for (const reappear of ["restart", "followup"] as const) {
        const x = fixture(arm, { reappear }).audit();
        assert.equal(x.status, S ? "UNRESOLVED" : "PREREQUISITE_NOT_MET");
        assert.ok(x.sources[0].renewed);
      }
    },
  );
  test(arm + " W4 never substitutes a different original at restart", () => {
    const x = fixture(arm, { swap: true }).audit();
    assert.equal(x.sources[0].atRestart, "PRESENT");
    assert.equal(x.sources[1].atExit, "PRESENT");
    assert.notEqual(x.status, "MET");
  });
  test(
    arm + " W4 keeps first-following and both 12-source coverage obligations",
    () => {
      for (const i of [0, 1]) {
        const { life, memory, audit, E } = fixture(arm);
        const b = S ? life.cuts[i] : memory.boundaries[i];
        const key = S ? "covered" : "planned";
        b[key] = 11;
        assert.equal(audit().status, "UNRESOLVED");
        b[key] = 12;
        life.cuts[i][S ? "followingWire" : "followup"] = E;
        assert.equal(audit().status, "UNRESOLVED");
      }
      const { life, audit } = fixture(arm);
      (S ? life.upkeep.opportunities : life.opportunity)[0].status = "EXCEEDED";
      assert.equal(audit().status, "UNRESOLVED");
    },
  );
  test(
    arm +
      " W4 rejects unbound designated source, point drift, wrong step and missing frame",
    () => {
      const { audit, life, memory, calls, v, E } = fixture(arm);
      const view = S ? life.originals[0] : memory.origins[0];
      const other = view.rows.find(
        (r: any) => (r.id ?? r.source) === "entry-13",
      );
      other.bound = false;
      assert.equal(audit().status, "UNRESOLVED");
      other.bound = true;
      view.seq = E + 1;
      assert.equal(audit().status, "UNRESOLVED");
      view.seq = E;
      calls[E - 1].step++;
      assert.equal(audit().status, "UNRESOLVED");
      calls[E - 1].step--;
      v.checkpoints.pop();
      assert.equal(audit().status, "UNRESOLVED");
    },
  );
  test(
    arm + " W4 requires new durable work and accepts a valid second followup",
    () => {
      const blank = fixture(arm, { blank: [28, 29] }).audit();
      assert.equal(blank.status, "PREREQUISITE_NOT_MET");
      assert.equal(blank.continuation, null);
      const second = fixture(arm, { blank: [28], retrieval: true }).audit();
      assert.equal(second.status, "MET");
      assert.equal(second.continuation, 33);
      if (S) assert.equal(second.sources[0].retrievals?.length, 1);
      const { audit, calls } = fixture(arm);
      calls.at(-1).response = "wrong-digest";
      assert.equal(audit().status, "UNRESOLVED");
    },
  );
}

test("Secretary requires adjacent linked source IDs, maintenance and same domain", () => {
  const { frames, ordinary, audit, life } = fixture("secretary");
  const exit = frames.find((f) => f.phase === "exit");
  const c = exit.core.calls[0];
  const input = c.sources.exited_input_ids;
  c.sources.exited_input_ids = [];
  assert.notEqual(audit().status, "MET");
  c.sources.exited_input_ids = input;
  c.request_evidence.semantic.previous_call_id = "other";
  assert.notEqual(audit().status, "MET");
  const x = fixture("secretary");
  x.life.cuts[1].upperBound = x.life.cuts[0].upperBound;
  assert.equal(x.audit().status, "UNRESOLVED");
  ordinary.distinct.pop();
  assert.equal(audit().status, "UNRESOLVED");
  ordinary.distinct.push("cycle-1");
  life.sameDomain = false;
  assert.equal(audit().status, "UNRESOLVED");
});
test("Secretary rejects conflicting, truncated, stale or mismatched final replies", () => {
  for (const options of [{ conflict: true }, { truncate: true }]) {
    const x = fixture("secretary", options).audit();
    assert.equal(x.status, "PREREQUISITE_NOT_MET");
    assert.equal(x.continuation, null);
  }
  const { frames, audit } = fixture("secretary");
  const [a, b] = frames.slice(-2);
  a.messages[0].call_id = b.messages[0].call_id;
  b.messages[0].text = "mismatched";
  assert.equal(audit().continuation, null);
});
test("ProkBot separates unrelated unbound rows, invalid archives, retained tail and unrelated removals", () => {
  const { life, memory, audit } = fixture("prokbot");
  const x = memory.origins[0];
  x.unbound.push("entry-2");
  assert.equal(audit().status, "MET");
  x.unbound.push("entry-13");
  assert.equal(audit().status, "UNRESOLVED");
  x.unbound.pop();
  const a = life.archive;
  a.complete = false;
  assert.equal(audit().status, "UNRESOLVED");
  a.complete = true;
  a.rows[0].retained.push("entry-1");
  assert.equal(audit().status, "UNRESOLVED");
  a.rows[0].retained.pop();
  a.rows[0].sources = ["entry-2"];
  assert.equal(audit().status, "PREREQUISITE_NOT_MET");
  a.rows.push(a.rows[0]);
  assert.equal(audit().status, "UNRESOLVED");
});
test("ProkBot requires SendToUser success, new transcript identity, idle and no terminal failure", () => {
  for (const options of [{ missingReceipt: true }, { stale: true }]) {
    const x = fixture("prokbot", options).audit();
    assert.equal(x.status, "PREREQUISITE_NOT_MET");
    assert.equal(x.continuation, null);
  }
  const { audit, v } = fixture("prokbot");
  const ack = v.refs.find(
    (r: any) => r.source === "prokbot.delivery" && r.phase === "followup",
  ).content.value.data.ack;
  ack.idle = false;
  assert.equal(audit().status, "UNRESOLVED");
  ack.idle = true;
  ack.terminalFailure = { code: "terminal" };
  assert.equal(audit().status, "UNRESOLVED");
});

test("Secretary cannot hide renewed residency behind a second transition", () => {
  const { life, audit } = fixture("secretary");
  const exit = life.points[0];
  const { before } = exit.pairs[0];
  exit.pairs.unshift({
    before: before - 2,
    after: before - 1,
    natural: true,
    linked: true,
  });
  const result = audit();
  assert.notEqual(result.status, "MET");
  assert.ok(result.sources[0].renewed);
});

test("ProkBot recovery must belong to this session and action", () => {
  const { v, audit } = fixture("prokbot");
  const proof = v.refs.find((r: any) => r.source === "prokbot.restore");
  proof.content.value.data.session = "foreign";
  assert.equal(audit().status, "UNRESOLVED");
  proof.sequence++;
  assert.equal(audit().status, "UNRESOLVED");
});

test("A missing Main in the second followup vetoes an otherwise complete first turn", () => {
  for (const arm of ["secretary", "prokbot"] as const) {
    const { calls, audit } = fixture(arm);
    while (calls.at(-1).step === 33) calls.pop();
    const x = audit();
    assert.equal(x.continuation, 32);
    assert.equal(x.status, "UNRESOLVED");
  }
});

test("Secretary uses the smallest after across unordered pairs, even when the last candidate would pass", () => {
  const { life, E, audit } = fixture("secretary");
  for (const point of [life.points[0], life.points[2]])
    point.pairs.push({
      before: E - 3,
      after: E - 2,
      natural: true,
      linked: true,
    });
  const result = audit();
  assert.equal(result.status, "UNRESOLVED");
  assert.equal(result.sources[0].effective, E - 2);
  assert.ok(result.gaps.includes("SECRETARY_RENEWED_0"));
});

test("Earlier loss and restoration invalidate a later natural removal, including omitted or unlinked pairs", () => {
  for (const linked of [true, false, null]) {
    const { life, E, audit } = fixture("secretary", { priorLoss: true });
    if (linked !== null)
      life.points[0].pairs.unshift({
        before: E - 3,
        after: E - 2,
        natural: false,
        linked,
      });
    const result = audit();
    assert.equal(result.status, "UNRESOLVED");
    assert.equal(result.sources[0].effective, E);
    assert.equal(result.sources[0].renewed, E - 1);
    assert.ok(result.gaps.includes("SECRETARY_RENEWED_0"));
  }
});

test("Secretary resolves neither contradictory raw states nor malformed continuation SSE", () => {
  for (const i of [0, 1]) {
    const { life, audit } = fixture("secretary");
    life.originals[0].rows[i].resident = i === 0;
    assert.equal(audit().status, "UNRESOLVED");
  }
  const x = fixture("secretary", { malformed: true }).audit();
  assert.equal(x.status, "UNRESOLVED");
  assert.equal(x.continuation, null);
  assert.ok(x.gaps.includes("SECRETARY_CONTINUATION_WIRE_32"));
});
test("ProkBot can adopt at E after an intervening Main still retained the original", () => {
  const { life, E, audit, calls } = fixture("prokbot", { delayed: true });
  const { request, adopted } = life.archive.rows[0];
  assert.ok(
    calls.some((c) => c.role === "main" && c.seq > request && c.seq < E),
  );
  assert.equal(adopted, E);
  assert.equal(audit().status, "MET");
});

test("W4 explicitly freezes this policy for both arms without altering the workload or upgrading old seals", () => {
  const h = "a".repeat(64);
  const common = {
    runtime: h,
    adapter: h,
    initial: h,
    prompts: h,
    permissions: ["isolated"],
    tools: ["sandbox_mail", "sandbox_task_registry"],
  };
  const opts: WindowOptions = {
    batch: "synthetic-exit",
    purpose: "window",
    seed: h,
    semanticTime: "2026-01-01T00:00:00.000Z",
    deadline: "2030-01-01T00:00:00.000Z",
    maxSteps: 180,
    maxDurationMs: 180000,
    idleMs: 60000,
    backoffMs: 1000,
    route: {
      kind: "fixture",
      endpoint: "http://127.0.0.1:1/v1/chat/completions",
    },
    conditions: {
      source: h,
      tooling: h,
      judge: disabledJudge,
      policy: h,
      evidence: h,
      arms: {
        secretary: {
          ...common,
          profile: pairProfile("secretary", fixedWindow),
        },
        prokbot: {
          ...common,
          profile: pairProfile("prokbot", fixedWindow),
          prokbotBuild: {
            variant: "original",
            fingerprint: h,
            manifestSha256: h,
            hostImageId: "sha256:" + h,
          },
        },
      },
    },
  };
  const old = windowSchedule(opts);
  opts.conditions.windowPolicy = fixedWindowPolicy;
  const next = windowSchedule(opts);
  assert.equal(next.manifest.conditions.windowPolicy, "issue8-fixed-200000-v2");
  assert.notEqual(old.schedule, next.schedule);
  assert.equal(old.materials, next.materials);
  assert.throws(
    () => verifySchedule(opts, old.manifest, old.schedule),
    /SCHEDULE_DRIFT/,
  );
  for (const [i, r] of next.manifest.runs.entries()) {
    assert.notEqual(old.manifest.runs[i].conditionSha256, r.conditionSha256);
    const prior = freezeFormal(old.select(r.run).spec);
    const sealed = freezeFormal(next.select(r.run).spec);
    assert.equal("windowPolicy" in prior.spec, false);
    assert.equal(verifyFrozen(sealed).spec.windowPolicy, fixedWindowPolicy);
    assert.notEqual(sealed.freeze, prior.freeze);
    const drift = structuredClone(sealed);
    delete drift.spec.windowPolicy;
    assert.throws(() => verifyFrozen(drift), /FREEZE_DRIFT/);
    assert.throws(
      () =>
        freezeFormal({
          ...sealed.spec,
          windowPolicy: "issue8-fixed-200000-v1" as any,
        }),
      /FORMAL_SPEC/,
    );
    assert.throws(
      () => freezeFormal({ ...sealed.spec, purpose: "formal" }),
      /FORMAL_W_EXIT_SCOPE/,
    );
    const wrongVersion = structuredClone(sealed.spec);
    delete wrongVersion.plan.windowVersion;
    assert.throws(() => freezeFormal(wrongVersion), /FORMAL_W_EXIT_SCOPE/);
  }
  assert.throws(() => replayWindowV3(opts), /H4_WINDOW_POLICY/);
  opts.conditions.arms.secretary.profile = pairProfile("secretary", 128000);
  opts.conditions.arms.prokbot.profile = pairProfile("prokbot", 128000);
  assert.throws(() => windowSchedule(opts), /FORMAL_W_EXIT_SCOPE/);
});
