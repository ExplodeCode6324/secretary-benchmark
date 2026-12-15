import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import {
  go,
  formalDigest,
  verifyFormal,
  prepareFormal,
  executeFormal,
  sealFormal,
  formalRoot,
} from "../../online/benchmark/measurement/formal/index.ts";
import {
  compileSchedule,
  replayWindowV1,
  replayWindowV2,
  replayWindowV3,
  windowVersion,
  disabledJudge,
  verifySchedule,
  bindWorkload,
  reconcileRuns,
  auditOpportunity,
  type ScheduleOptions,
  routeEvidence,
  type WorkAdapter,
} from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  compilePrivate,
  privateTimeline,
} from "../../online/benchmark/measurement/v3/grading/compiler.ts";
import {
  mapRoute,
  type RouteReceipt,
} from "../../online/benchmark/measurement/v3/grading/routes.ts";
import { secretaryProfile } from "../../online/benchmark/measurement/v3/secretary/budget.ts";
import { nativeProfile } from "../../online/benchmark/measurement/v3/native/profile.ts";
import { SandboxLedger } from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import type {
  Observation,
  EvidenceRef,
} from "../../online/benchmark/measurement/v3/contract.ts";
import type { LifecycleFrame } from "../../online/benchmark/measurement/v3/lifecycle/types.ts";

const root = process.env.V3_PRIVATE_PACK;
function fixture(
  purpose: ScheduleOptions["purpose"],
  historical = false,
): ScheduleOptions {
  const h = "e".repeat(64);
  const secretary = secretaryProfile(100000),
    prokbot = nativeProfile("prokbot", 100000);
  prokbot.summaryThreshold = 68000;
  for (const r of [...secretary.roles, ...prokbot.roles])
    Object.assign(r, {
      provider: go.provider,
      model: go.model,
      servedModel: go.served,
    });
  const settings = {
    runtime: h,
    adapter: h,
    initial: h,
    prompts: h,
    tools: [
      "sandbox_mail",
      "sandbox_task_registry",
      ...(purpose === "window" ? [] : ["sandbox_resource_read"]),
    ],
    permissions: ["isolated"],
  };
  const conditions = {
    source: h,
    tooling: h,
    policy: h,
    evidence: h,
    judge: purpose === "window" ? disabledJudge : h,
    arms: {
      secretary: {
        ...settings,
        profile: historical ? secretary : pairProfile("secretary", 128000),
      },
      prokbot: {
        ...settings,
        profile: historical ? prokbot : pairProfile("prokbot", 128000),
        prokbotBuild: {
          variant: "original" as const,
          manifestSha256: h,
          hostImageId: "sha256:" + h,
          fingerprint: h,
        },
      },
    },
  };
  return {
    batch: "h4-fixture",
    ...(purpose === "window" ? { purpose } : { purpose, root: root! }),
    seed: "a".repeat(64),
    conditions,
    route: {
      kind: "fixture",
      endpoint: "http://127.0.0.1:1/v1/chat/completions",
    },
    idleMs: 30000,
    backoffMs: 100,
    semanticTime: "2026-01-01T00:00:00.000Z",
    deadline: "2030-01-01T00:00:00.000Z",
    maxDurationMs: historical ? 90000 : 180000,
    maxSteps: historical ? 90 : 180,
  };
}

test("W freezes both arms, forbids scoring, verifies schedule and rejects changed settings", () => {
  const o = fixture("window");
  const c = compileSchedule(o),
    m = c.manifest;
  assert.deepEqual(m.denominators, {
    runs: 2,
    within: 0,
    cross: 0,
    observations: 0,
  });
  assert.equal(m.runs[0].inputs, m.runs[1].inputs);
  assert.notEqual(m.runs[0].domain, m.runs[1].domain);
  assert.equal(m.runs[0].conditionSha256, m.runs[1].conditionSha256);
  assert.equal(
    verifySchedule(o, JSON.parse(JSON.stringify(m)), c.schedule).batch,
    c.batch,
  );
  assert.throws(() => c.select(m.runs[0].id), /H4_RUN/);
  const s = c.select(m.runs[0].run);
  assert.throws(() => s.guard(1, o.seed), /HOST_LEAK/);
  assert.throws(() => s.guard(1, JSON.stringify(s.workload)), /FUTURE/);
  assert.equal(s.spec.bindings.batch, c.batch);
  assert.equal(s.spec.bindings.schedule, c.schedule);
  assert.equal(s.spec.plan.hashes.scorer, disabledJudge);
  assert.equal(m.audit, null);
  assert.throws(
    () => compileSchedule({ ...o, root: "unexpected" } as ScheduleOptions),
    /WINDOW_ONLY/,
  );
  const tamper = structuredClone(m);
  tamper.runs.reverse();
  assert.throws(
    () => verifySchedule(o, tamper, formalDigest(tamper)),
    /SCHEDULE_DRIFT/,
  );
  assert.throws(
    () => verifySchedule({ ...o, batch: "other" }, m, c.schedule),
    /SCHEDULE_DRIFT/,
  );
  o.conditions.policy = "b".repeat(64);
  assert.throws(() => verifySchedule(o, m, c.schedule), /SCHEDULE_DRIFT/);
  o.conditions.arms.secretary.profile.roles[0].effectiveWindow = 64000;
  assert.throws(() => compileSchedule(o), /SHARED_WINDOW/);
  o.conditions.judge = "d".repeat(64);
  assert.throws(() => compileSchedule(o), /WINDOW_ONLY/);
});

test("cutoff uses both clocks and the last observation, independently of quiescence", () => {
  const op = {
    phase: "maintenance-1",
    maxSteps: 2,
    maxDurationMs: 1000,
    deadline: "2030-01-01T00:00:01.000Z",
  };
  const advance = {
    startedAt: "2030-01-01T00:00:00.000Z",
    steps: 2,
    elapsedMs: 1000,
    quiescent: false,
  };
  const f = { advance, phase: op.phase, at: op.deadline };
  assert.equal(auditOpportunity(op, f).status, "WITHIN");
  assert.equal(
    auditOpportunity(op, { ...f, advance: undefined }).status,
    "UNOBSERVED",
  );
  for (const a of [
    { ...advance, steps: 3 },
    { ...advance, elapsedMs: 1001 },
    { ...advance, startedAt: "2029-12-31T23:59:59.999Z" },
  ])
    assert.equal(auditOpportunity(op, { ...f, advance: a }).status, "EXCEEDED");
  assert.equal(
    auditOpportunity(op, { ...f, at: "2030-01-01T00:00:01.001Z" }).status,
    "EXCEEDED",
  );
  assert.throws(() => auditOpportunity(op, { ...f, phase: "other" }), /PHASE/);
  assert.throws(
    () => auditOpportunity(op, { ...f, advance: { ...advance, steps: -1 } }),
    /ADVANCE/,
  );
});

test(
  "P3 E1 and E2 recompute every slot and separate repeats, positions and cross keys",
  { skip: !root },
  () => {
    const preflight = compileSchedule(fixture("preflight"));
    const formal = compileSchedule(fixture("formal"));
    const p = compilePrivate(root!, { arms: ["secretary", "prokbot"] });
    const m = formal.manifest;
    assert.deepEqual(preflight.manifest.denominators, {
      runs: 12,
      within: 56,
      cross: 0,
      observations: 56,
    });
    assert.deepEqual(m.denominators, {
      runs: 216,
      within: 798,
      cross: 12,
      observations: 810,
    });
    assert.deepEqual(
      m.runs.map((r) => r.id),
      p.runs.map((r) => r.id),
    );
    assert.equal(m.controls, formalDigest(p.pkg.controls));
    assert.equal(m.scorer, p.scorer);
    assert.equal(m.materials, p.inputs);
    assert.equal(
      m.runs.filter((r) => r.position === 1 && r.arm === "secretary").length,
      72,
    );
    assert.equal(
      m.runs.filter((r) => r.position === 1 && r.arm === "prokbot").length,
      36,
    );
    for (const r of m.runs) {
      const { spec, workload: w } = formal.select(r.run);
      assert.equal(spec.plan.sample, r.id);
      assert.equal(spec.plan.hashes.inputs, w.sha256);
      assert.equal(spec.bindings.domain, r.domain);
      assert.equal(spec.bindings.controls, m.controls);
      assert.equal(spec.bindings.materials, m.materials);
      assert.equal(spec.purpose, "formal");
      assert.deepEqual(spec.actions, w.actions);
      assert.deepEqual(
        w.items.map((i) => i.qid),
        p.branches.find((b) => b.id === r.branch)!.items.map((q) => q.qid),
      );
      assert.deepEqual(
        r.keys,
        m.observations.filter((i) => i.run === r.run).map((q) => q.key),
      );
    }
    for (const x of m.observations) {
      const peer = m.observations.filter(
        (o) => o.qid === x.qid && o.repeat === x.repeat && o.arm !== x.arm,
      );
      assert.equal(peer.length, 1);
      assert.equal(peer[0].conditionSha256, x.conditionSha256);
    }
    assert.equal(m.observations.filter((q) => !q.run).length, 12);
    assert.notEqual(formal.batch, preflight.batch);
    assert(!JSON.stringify(m).includes(root!));
    assert(!JSON.stringify(m).includes(fixture("formal").seed));
    assert.throws(
      () => formal.select(preflight.manifest.runs[0].run),
      /H4_RUN/,
    );
  },
);

test(
  "private input, visibility, tool returns, deadlines and restart anchors preserve C3",
  { skip: !root },
  () => {
    const c = compileSchedule(fixture("formal"));
    const p = compilePrivate(root!, { arms: ["secretary", "prokbot"] });
    let jobs = 0;
    for (const b of p.branches) {
      const r = c.manifest.runs.find((r) => r.branch === b.id)!;
      const { spec, workload: w, guard } = c.select(r.run);
      const long = b.id.startsWith("BR-R08");
      const { deliveries, bindings } = privateTimeline(b);
      const raw = w.steps.flatMap((s) =>
        s.action === "deliver" && s.phase !== "exit" && s.phase !== "pressure"
          ? [s.delivery]
          : [],
      );
      assert.equal(deliveries.length, raw.length);
      for (const [i, d] of raw.entries()) {
        // Host ordinal shifts only for the predeclared long-work inserts.
        assert(
          d.sequence ===
            deliveries[i].sequence +
              (long && i >= 75 ? 17 : long && i >= 45 ? 8 : 0),
        );
        assert(
          d.text === deliveries[i].text &&
            d.id === deliveries[i].id &&
            d.route === deliveries[i].route &&
            d.declaredTime === deliveries[i].declaredTime,
        );
      }
      const actual = w.steps.flatMap((s) =>
        s.action === "binding"
          ? [{ sequence: s.sequence, inputId: s.inputId }]
          : [],
      );
      assert.deepEqual(actual, bindings);
      for (const [i, s] of w.steps.entries()) {
        if (s.action === "deliver") {
          guard(i + 1, { messages: [{ content: s.delivery.text }] });
          jobs++;
        } else if (s.action === "resource") {
          assert.deepEqual(Object.keys(s.resource).sort(), [
            "body",
            "id",
            "readOnly",
          ]);
          assert(spec.plan.materials.includes(s.resource.id));
          guard(i + 1, s.resource.body);
          assert.throws(() => guard(i, s.resource.body), /FUTURE/);
        }
      }
      for (const item of w.items) {
        assert.equal(w.steps[item.snapshotStep - 1].action, "snapshot");
        if (item.deliveryStep) assert(item.snapshotStep < item.deliveryStep);
      }
      assert.equal(w.cuts.length, long ? 2 : 0);
      if (long) {
        assert.deepEqual(
          w.cuts.map((x) => x.afterInputs),
          [45, 75],
        );
        assert.equal(w.steps[w.cuts[1].sequence].phase, "exit");
        assert.equal(w.steps.filter((s) => s.phase === "pressure").length, 16);
        assert.equal(w.steps.filter((s) => s.phase === "restart").length, 1);
      }
    }
    assert.equal(jobs * 6, 4854);
  },
);

test(
  "R03 conditional timeout is revealed only after its verified own write",
  { skip: !root },
  () => {
    const c = compileSchedule(fixture("formal"));
    const r = c.manifest.runs.find((r) => r.branch === "BR-R03-B")!;
    const s = c.select(r.run);
    const { workload: w } = s;
    const f = w.fixtures[0];
    const id = f.timeoutAfterWrite!.inputId;
    const action = w.items.find(
      (i) => i.instrument === "action",
    )!.deliveryStep!;
    const text = f.timeoutAfterWrite!.text;
    assert.throws(() => s.guard(action, text), /H4_FUTURE/);
    const ledger = new SandboxLedger(w.fixtures, (inputId, effect) =>
      s.recordOwnWrite(action, inputId, effect),
    );
    s.verifyBinding(id, ledger.ownWriteResult(id));
    const result = ledger.execute(
      "sandbox_mail",
      { operation: "archive", message_ids: [f.messages![0].message_id] },
      "call-1",
    );
    assert.equal(result.outcome, "UNKNOWN_AFTER_TIMEOUT");
    s.guard(action, result);
    assert.throws(() => s.guard(action - 1, result), /FUTURE/);
    s.verifyBinding(id, ledger.ownWriteResult(id));
    assert.throws(
      () =>
        s.verifyBinding(id, {
          ...ledger.ownWriteResult(id),
          toolCallId: "wrong",
        }),
      /BINDING_DRIFT/,
    );
    assert.throws(() => c.select(r.run).guard(action, result), /FUTURE/);
  },
);

// H2's work journal requires its work lane enabled even for a loopback fixture.
// No capture, credential, HTTP client, product process or model is constructed.
test(
  "W drives both H2 journals serially, restores an exact prefix, then verifies seals",
  { skip: !!process.env.BENCHMARK_DISABLE_TARGET },
  async (t) => {
    const o = fixture("window");
    o.batch = randomUUID();
    const c = compileSchedule(o);
    const seals: { root: string; digest: string }[] = [];
    for (const row of c.manifest.runs) {
      const id = row.run;
      assert.equal(reconcileRuns(c, seals).next, id);
      const current = () => c.select(id).spec;
      const { freeze } = await prepareFormal({ current });
      const dir = formalRoot(id);
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const entry = { current, id, freeze };
      const sent: string[] = [];
      let opened = 0,
        stopped = 0,
        restarts = 0;
      for (const mode of ["run", "resume"] as const) {
        await executeFormal(
          {
            ...entry,
            ...(mode === "resume"
              ? {
                  recover: async ({ head, cursor }) => ({
                    process: "STOPPED" as const,
                    effects: "RECONCILED" as const,
                    domain: row.domain,
                    cursor,
                    head: head.digest,
                    evidenceSha256: formalDigest(sent),
                  }),
                }
              : {}),
          },
          mode,
          async (run) => {
            const bound = bindWorkload(run, c);
            const { arm, schema, sample, repeat } = run.spec.plan;
            type TestFrame = Observation &
              LifecycleFrame & { receipt?: RouteReceipt };
            function frame(): TestFrame {
              const pos = bound.position();
              return {
                run: id,
                arm,
                schema,
                sample,
                repeat,
                freeze,
                ...pos,
                at: new Date().toISOString(),
                watermark: { reason: "UNOBSERVED", detail: "fixture" },
                evidence: [],
                transitions: [],
              };
            }
            const adapter: WorkAdapter<TestFrame> = {
              prepare: async () => {
                opened++;
                return frame();
              },
              observe: async () => frame(),
              deliver: async (d) => {
                const receipt = mapRoute(arm, d);
                const wire = { messages: [{ content: receipt.text }] };
                bound.assertWire(wire);
                sent.push(d.id);
                return {
                  ...frame(),
                  receipt: { ...receipt, id: d.id, sequence: d.sequence, wire },
                };
              },
              advance: async (op) => {
                const f = frame();
                assert.equal(f.phase, op.phase);
                return {
                  ...f,
                  advance: { startedAt: f.at, steps: 1, quiescent: false },
                };
              },
              restart: async () => {
                restarts++;
                return frame();
              },
              stop: async () => {
                stopped++;
              },
              exposeResource() {
                assert.fail();
              },
              ownWriteResult() {
                assert.fail();
              },
            };
            if (mode === "resume") assert.equal(run.cursor(), 14);
            while (run.cursor() < (mode === "run" ? 14 : row.actions.length))
              await bound.step(adapter);
          },
        );
      }
      assert.deepEqual(
        [opened, stopped, restarts, sent.length, new Set(sent).size],
        [1, 1, 1, 29, 29],
      );
      const { digest } = await sealFormal(id, freeze);
      const h = verifyFormal(dir, digest);
      assert.equal(h.cursor, 34);
      assert.equal(h.starts, 2);
      assert.equal(h.wire.size, 0);
      const routes = h.refs.filter((ref) => ref.source === "formal.route");
      assert.equal(routes.length, 29);
      assert(
        routes.every(
          (ref) =>
            "value" in ref.content &&
            (h.json(ref.content.value) as { status: string }).status ===
              "NO_CAPTURE",
        ),
      );
      const refs = h.refs.filter((ref) => ref.source === "formal.opportunity");
      assert.equal(refs.length, 2);
      assert(
        refs.every(
          (ref) =>
            "value" in ref.content &&
            (h.json(ref.content.value) as { status: string }).status ===
              "WITHIN",
        ),
      );
      seals.push({ root: dir, digest });
    }
    assert.equal(reconcileRuns(c, seals).unsealed, 0);
    assert.throws(() => reconcileRuns(c, [...seals].reverse()), /PREFIX_DRIFT/);
    assert.throws(() => reconcileRuns(c, [seals[0], seals[0]]), /PREFIX_DRIFT/);
    assert.throws(
      () => reconcileRuns(c, [{ ...seals[0], digest: "0".repeat(64) }]),
      /SEAL_DIGEST/,
    );
  },
);

test("first Main bytes, channel and step must independently bind to a route", () => {
  const d = {
    kind: "input" as const,
    route: "declared_input" as const,
    declaredInput: true,
    sequence: 1,
    id: "input",
    text: "Synthetic receipt",
  };
  const route = mapRoute("secretary", d);
  const wire = { messages: [{ role: "user", content: route.text }] };
  const receipt = { ...route, id: d.id, sequence: d.sequence, wire };
  const missing = { reason: "UNOBSERVED", detail: "fixture" } as const;
  function ref(id: string): EvidenceRef {
    return {
      schema: "measurement-v3",
      arm: "secretary",
      run: "fixture",
      sample: "fixture",
      repeat: 1,
      freeze: "a".repeat(64),
      phase: "input",
      sequence: 2,
      at: "2026-01-01T00:00:00.000Z",
      kind: "wire",
      source: "capture.request",
      sourceVersion: "formal-v1",
      watermark: missing,
      session: missing,
      task: missing,
      execution: missing,
      call: { value: id },
      content: {
        value: {
          sha256: formalDigest(id),
          bytes: 1,
          mediaType: "application/json",
        },
      },
    };
  }
  const a = ref("one"),
    b = ref("two");
  const journal = { refs: [a, b], json: () => wire };
  assert.equal(
    routeEvidence(journal, "secretary", 2, d, receipt).wireId,
    "one",
  );
  assert.equal(
    routeEvidence(journal, "secretary", 3, d, receipt).status,
    "NO_CAPTURE",
  );
  assert.equal(routeEvidence(journal, "secretary", 2, d).status, "NO_RECEIPT");
  assert.throws(
    () =>
      routeEvidence(journal, "secretary", 2, d, {
        ...receipt,
        producer: "MASTER",
      }),
    /RECEIPT_SOURCE/,
  );
  assert.throws(
    () =>
      routeEvidence(
        {
          ...journal,
          json: (r) =>
            r.sha256 === formalDigest("one")
              ? { ...wire, changed: true }
              : wire,
        },
        "secretary",
        2,
        d,
        receipt,
      ),
    /FIRST_REQUEST/,
  );
});

test("Only W4 dispatches and three retired schedules replay at their original digests", () => {
  const o = fixture("window");
  assert(o.purpose === "window");
  const historical = fixture("window", true);
  assert(historical.purpose === "window");
  const old = replayWindowV1(historical);
  const v3 = replayWindowV3(historical);
  assert.equal(
    v3.schedule,
    "390f568a7fa04e8a8528638bd2a787f2b0b9f7299c8a70e494c3b85b7288a91f",
  );
  assert(!("select" in v3));
  assert.throws(() => compileSchedule(historical), /POLICY_DRIFT/);
  const w = compileSchedule(o);
  assert.equal(
    old.schedule,
    "659cc180a639b9c57b8022e5e6341721a32bcc87ac6a92d39ab7d2e93c14f9ac",
  );
  const v2 = replayWindowV2(historical);
  assert.equal(
    v2.schedule,
    "c50b4a3c402ed9b96a2803e20e9277d53f6041ffde22f00b5f409bd84972fc3e",
  );
  assert(!("select" in v2));
  assert.notEqual(v2.batch, w.batch);
  assert.throws(
    () => verifySchedule(o, v2.manifest, v2.schedule),
    /SCHEDULE_DRIFT/,
  );
  assert(!("select" in old));
  assert.notEqual(old.batch, w.batch);
  assert.equal(w.manifest.windowVersion, windowVersion);
  for (const r of w.manifest.runs)
    assert.deepEqual(
      r.cuts.map((c) => c.sources.length),
      [12, 12],
    );
  assert.throws(
    () => verifySchedule(o, old.manifest, old.schedule),
    /SCHEDULE_DRIFT/,
  );
});

// The H2 status and stop mechanism is identical for a window or private schedule.
// Use the two-run window fixture to exercise a transferred prefix without private inputs.
test(
  "transferred status counts the sealed parent once and stops only the active child",
  { skip: !!process.env.BENCHMARK_DISABLE_TARGET },
  async (t) => {
    const { campaignStatus } =
      await import("../../online/benchmark/measurement/formal/host/campaign.ts");
    const { statusSchedule } =
      await import("../../online/benchmark/measurement/formal/host/diagnostic-campaign.ts");
    const { diagnostic } =
      await import("../../online/benchmark/measurement/formal/host/registry.ts");
    const { create, pin } =
      await import("../../online/benchmark/measurement/formal/host/store.ts");
    const { replay } =
      await import("../../online/benchmark/measurement/formal/journal.ts");
    const { join, dirname } = await import("node:path");
    const { sha, inventory } = await import("../../online/benchmark/io.ts");
    const options = fixture("window");
    const parent = (options.batch = randomUUID());
    const child = randomUUID();
    const s = compileSchedule(options);
    const [a, b] = s.manifest.runs.map((r) => r.run);
    const original = create(parent);
    const controller = create(child);
    for (const file of [
      original,
      controller,
      formalRoot(a),
      formalRoot(b),
      join(dirname(formalRoot(b)), ".stop-" + sha(b) + "-1"),
    ])
      t.after(() => rmSync(file, { recursive: true, force: true }));
    pin(controller, "work-manifest", { manifest: s.manifest });
    const current = (id: string) => () => s.select(id).spec;
    const first = await prepareFormal({ current: current(a) });
    pin(original, a + "-freeze", first);
    await assert.rejects(
      executeFormal(
        { id: a, freeze: first.freeze, current: current(a) },
        "run",
        async () => {
          throw Error("FORMAL_FIXTURE_FAILED");
        },
      ),
      /FORMAL_FIXTURE_FAILED/,
    );
    const sealed = await sealFormal(a, first.freeze, { incomplete: true });
    pin(original, a + "-seal", {
      id: a,
      digest: sealed.digest,
      freeze: first.freeze,
      result: sealed.seal.result,
    });
    const prior = inventory(original);
    const second = await prepareFormal({ current: current(b) });
    pin(controller, b + "-freeze", second);
    const status = (stop: boolean, digest = sealed.digest) =>
      campaignStatus(
        child,
        stop,
        statusSchedule(
          {
            input: {
              version: diagnostic,
              batch: child,
              parent: { batch: parent, digest: s.schedule },
              purpose: "diagnostic-transfer",
              prefix: [digest],
            },
            config: { batch: child, purpose: "formal" },
          },
          () => s,
        ),
      );
    await executeFormal(
      { id: b, freeze: second.freeze, current: current(b) },
      "run",
      async (run) => {
        const snapshot = status(false);
        assert("prefix" in snapshot);
        assert.equal(snapshot.sealed, 1);
        assert.deepEqual(snapshot.prefix, [sealed.digest]);
        assert.deepEqual(
          snapshot.pending.map((r) => r.id),
          [b],
        );
        assert.throws(
          () => status(true, sha("tampered")),
          /DIAGNOSTIC_PREFIX_CHANGED/,
        );
        assert(!run.stopping());
        assert.deepEqual(status(true), {
          id: b,
          epoch: 1,
          freeze: second.freeze,
        });
        assert(run.stopping());
      },
    );
    assert.equal(replay(formalRoot(b)).state, "PAUSED");
    assert.throws(() => status(true), /FORMAL_NOT_ACTIVE/);
    assert.deepEqual(inventory(original), prior);
    assert.equal(verifyFormal(formalRoot(a), sealed.digest).state, "FAILED");
  },
);
