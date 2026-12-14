import { test } from "node:test";
import assert from "node:assert/strict";
import {
  windowWorkload,
  windowWorkloadV2,
  windowWorkloadV3,
} from "../../online/benchmark/measurement/formal/schedule/window.ts";
import { formalDigest } from "../../online/benchmark/measurement/formal/contract.ts";
import { SandboxLedger } from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";

const options = {
  seed: "a".repeat(64),
  semanticTime: "2026-01-01T00:00:00.000Z",
  deadline: "2030-01-01T00:00:00.000Z",
  maxDurationMs: 90000,
  maxSteps: 90,
};

test("W has two fixed, disjoint source intervals and no private grading path", () => {
  const w = windowWorkload(options);
  assert.deepEqual(w, windowWorkload(options));
  assert.notEqual(
    w.sha256,
    windowWorkload({ ...options, seed: "b".repeat(64) }).sha256,
  );
  assert.equal(
    w.sha256,
    "c0a54297f008c7f8a81a7f4e1a4d43b3cbdc64ddcbbdba6756e5ba88a46cb266",
  );
  assert.equal(w.steps.length, 32);
  assert.deepEqual(w.items, []);
  assert(!JSON.stringify(w).includes(options.seed));
  assert.deepEqual(
    w.cuts.map((c) => [c.sequence, c.source, c.upper, c.following]),
    [
      [16, "entry-1", "entry-14", "entry-15"],
      [28, "entry-15", "entry-25", "entry-26"],
    ],
  );
  assert.equal(new Set(w.cuts.flatMap((c) => c.sources)).size, 25);
  for (const [i, s] of w.steps.entries()) {
    assert(Object.isFrozen(s));
    assert.deepEqual(w.actions[i], {
      key: "step-" + (i + 1),
      phase: s.phase,
      sequence: i + 1,
      inputSha256: formalDigest(s),
    });
  }
  const deliveries = w.steps.flatMap((s) =>
    s.action === "deliver" ? [s.delivery] : [],
  );
  assert.equal(deliveries.length, 27);
  assert.deepEqual(
    deliveries.map((d) => d.sequence),
    Array.from({ length: 27 }, (_, i) => i + 1),
  );
  for (const c of w.cuts) {
    const original = deliveries.find((d) => d.id === c.source)!;
    const code = original.text.match(/[a-f0-9]{12}/)![0];
    assert.equal(deliveries.filter((d) => d.text.includes(code)).length, 1);
  }
  const ledger = new SandboxLedger(w.fixtures, () => assert.fail());
  assert.equal(ledger.snapshotState().effects.length, 1);
  assert.equal(w.steps.filter((s) => s.action === "restart").length, 1);
  assert.equal(w.steps.at(-3)?.action, "restart");
  assert.equal(w.steps.at(-2)?.phase, "restart");
});

test("W reuses paired shape for real independent work with nonconstant data", () => {
  const jobs = windowWorkload(options).steps.flatMap((s) =>
    s.phase === "pressure" && s.action === "deliver" ? [s.delivery.text] : [],
  );
  assert.equal(new Set(jobs).size, 16);
  const counts = jobs.map((s) => {
    const rows = s.split("\n").slice(2);
    assert.equal(rows.length, 1000);
    return rows.length - new Set(rows.map((r) => r.split(",")[0])).size;
  });
  assert(new Set(counts).size > 1);
  assert(counts.every((n) => n >= 0 && n <= 3));
});

test("W rejects missing identity and invalid maintenance limits", () => {
  for (const change of [
    { seed: "fixture" },
    { maxSteps: 0 },
    { maxDurationMs: -1 },
    { maxDurationMs: 0.5 },
    { deadline: "tomorrow" },
  ]) {
    assert.throws(() => windowWorkload({ ...options, ...change }));
  }
  const w = windowWorkload(options);
  const other = windowWorkload({ ...options, maxSteps: 91 });
  assert.notEqual(w.sha256, other.sha256);
  assert.notDeepEqual(w.actions, other.actions);
});

test("W2 retains all W1 payloads, bounds both pending intervals and preserves cold follow-up", () => {
  const first = windowWorkload(options),
    w = windowWorkloadV2(options);
  assert.equal(w.windowVersion, "issue8-private-window-v2");
  assert.equal(
    w.sha256,
    "669c611438a1573b24325c9ec3453b83263127ef73811289364226031fe4cbc5",
  );
  assert.deepEqual(
    first.cuts.map((c) => c.sources.length),
    [14, 11],
  );
  assert.deepEqual(
    w.cuts.map((c) => [
      c.sequence,
      c.source,
      c.upper,
      c.following,
      c.sources.length,
    ]),
    [
      [14, "entry-1", "entry-12", "entry-13", 12],
      [27, "entry-13", "entry-24", "entry-25", 12],
    ],
  );
  assert.deepEqual(w.fixtures, first.fixtures);
  assert.deepEqual(w.opportunities, first.opportunities);
  const payloads = (work: typeof first) =>
    work.steps
      .flatMap((s) =>
        s.action === "deliver"
          ? [
              formalDigest([
                s.phase,
                s.delivery.kind,
                s.delivery.route,
                s.delivery.text,
              ]),
            ]
          : [],
      )
      .sort();
  assert.deepEqual(payloads(w), payloads(first));
  assert.equal(w.steps.length, 32);
  assert.deepEqual(
    w.steps.filter((s) => s.phase !== "pressure").map((s) => s.phase),
    [
      "start",
      "source",
      "append",
      "unchanged",
      "update",
      "maintenance-1",
      "source",
      "task",
      "update",
      "withdraw",
      "maintenance-2",
      "tool",
      "exit",
      "recovery",
      "restart",
      "stop",
    ],
  );
  const deliveries = w.steps.flatMap((s) =>
    s.action === "deliver" ? [s.delivery] : [],
  );
  assert.equal(deliveries.length, 27);
  assert(
    deliveries.every(
      (d, i) =>
        d.id === "entry-" + (i + 1) &&
        d.sequence === i + 1 &&
        Date.parse(d.declaredTime!) ===
          Date.parse(options.semanticTime) + 1000 * (i + 1),
    ),
  );
  for (const c of w.cuts) {
    const d = deliveries.find((d) => d.id === c.source)!;
    const token = d.text.match(/[a-f0-9]{12}/)![0];
    assert.equal(deliveries.filter((d) => d.text.includes(token)).length, 1);
  }
});

test("W3 preserves W2 through restart and always delivers two neutral observations", () => {
  const w = windowWorkloadV3(options),
    old = windowWorkloadV2(options);
  assert.equal(w.windowVersion, "issue8-private-window-v3");
  assert.equal(w.steps.length, 34);
  assert.deepEqual(w.steps.slice(0, -3), old.steps.slice(0, -1));
  assert.deepEqual(w.opportunities, old.opportunities);
  assert.deepEqual(w.cuts, old.cuts);
  assert.deepEqual(w.items, []);
  assert.deepEqual(w.fixtures, old.fixtures);
  assert.notEqual(w.sha256, old.sha256);
  const other = windowWorkloadV3({ ...options, seed: "c".repeat(64) });
  const extra = w.steps.slice(-3, -1);
  assert.deepEqual(extra, other.steps.slice(-3, -1));
  for (const [i, s] of extra.entries()) {
    assert.equal(s.phase, "followup");
    assert(s.action === "deliver");
    assert.equal(s.delivery.sequence, i + 28);
    assert.equal(s.delivery.route, "user_message");
    assert(
      !/accession|code|collection|order|flag|sleeve|catalog|tool|memory|restart|[a-f0-9]{12}/i.test(
        s.delivery.text,
      ),
    );
  }
  assert.equal(w.steps.at(-1)?.action, "close");
});
