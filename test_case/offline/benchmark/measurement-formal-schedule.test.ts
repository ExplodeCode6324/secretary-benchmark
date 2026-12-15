import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { formalDigest } from "../../online/benchmark/measurement/formal/index.ts";
import {
  compileSchedule,
  auditOpportunity,
  type ScheduleOptions,
  routeEvidence,
} from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  compilePrivate,
  privateTimeline,
} from "../../online/benchmark/measurement/v3/grading/compiler.ts";
import { mapRoute } from "../../online/benchmark/measurement/v3/grading/routes.ts";
import { SandboxLedger } from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import type { EvidenceRef } from "../../online/benchmark/measurement/v3/contract.ts";

const root = process.env.V3_PRIVATE_PACK;
function fixture(): ScheduleOptions {
  const h = "e".repeat(64);
  const settings = {
    runtime: h,
    adapter: h,
    initial: h,
    prompts: h,
    tools: ["sandbox_mail", "sandbox_task_registry", "sandbox_resource_read"],
    permissions: ["isolated"],
  };
  const conditions = {
    source: h,
    tooling: h,
    policy: h,
    evidence: h,
    judge: h,
    arms: {
      secretary: {
        ...settings,
        profile: pairProfile("secretary", 300000),
      },
      prokbot: {
        ...settings,
        profile: pairProfile("prokbot", 300000, "native-budget-v1"),
        prokbotBuild: {
          variant: "native-budget-v1" as const,
          manifestSha256: h,
          hostImageId: "sha256:" + h,
          fingerprint: h,
        },
      },
    },
  };
  return {
    batch: "h4-fixture",
    purpose: "formal",
    root: root!,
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
    maxDurationMs: 180000,
    maxSteps: 180,
  };
}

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
  "Complete unit manifests recompute every slot and separate repeats, positions and cross keys",
  { skip: !root },
  () => {
    const formal = compileSchedule(fixture());
    const p = compilePrivate(root!, { arms: ["secretary", "prokbot"] });
    const m = formal.manifest;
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
    assert(!JSON.stringify(m).includes(root!));
    assert(!JSON.stringify(m).includes(fixture().seed));
    assert.throws(() => formal.select("foreign-run"), /H4_RUN/);
  },
);

test(
  "private input, visibility, tool returns, deadlines and restart anchors preserve C3",
  { skip: !root },
  () => {
    const c = compileSchedule(fixture());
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
    const c = compileSchedule(fixture());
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
