/** Credentials, network, SUT and delivery controllers are absent. Tests always
 * start from freshly sealed H2 bytes and the independent archive digest. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { repository, sha } from "../../online/benchmark/io.ts";
import {
  exportFormal,
  recoverable,
  verifyFormal,
} from "../../online/benchmark/measurement/formal/journal.ts";
import { formalDigest } from "../../online/benchmark/measurement/formal/contract.ts";
import { nativeEvidence } from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import { inspectIsolation } from "../../online/benchmark/measurement/formal/host/isolation.ts";
import { contained, isolationReport } from "../../online/benchmark/measurement/formal/host/continuation.ts";
import { measure } from "../../online/benchmark/measurement/formal/host/campaign.ts";
import { stoppedIsolation } from "../../online/benchmark/measurement/formal/host/window.ts";
import { feedbackSchedule as schedule, scheduleFor } from "./measurement-formal-feedback-journal.ts";
import { failure, feedbackFixture, observed } from "./measurement-formal-feedback-fixture.ts";

const policy = "FEEDBACK/POLICY_BLOCKED";
import {prior as oldEvidence} from "./measurement-formal-prior-evidence.ts";

function read(fault = "", early = false, frozen = schedule) {
  const base = path.join(repository, ".local/benchmark");
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const tmp = fs.mkdtempSync(path.join(base, "test-feedback-"));
  try {
    const root = path.join(tmp, "source");
    fs.mkdirSync(root, { mode: 0o700 });
    const pin = feedbackFixture(root, fault, early, frozen);
    const v = verifyFormal(root, pin);
    const report = inspectIsolation(v, frozen);
    const step = early ? 3 : 2;
    assert.equal(v.starts, fault === "first-resumed" ? 2 : 1);
    assert.equal(v.state, "FAILED");
    assert.equal(v.seal.result, "INCOMPLETE");
    assert.equal(v.seal.recovery, null);
    assert.equal(v.cursor, step - 1);
    assert.equal(v.pending, v.frozen.spec.actions[step - 1].key);
    assert.deepEqual(v.failure, { type: "error", reason: failure, digest: sha(failure) });
    assert.throws(() => recoverable(v), /FORMAL_QUARANTINED/);
    assert.equal(v.owners.size, 0);
    const names = v.refs.filter((r) => r.sequence === step).map((r) => r.source);
    assert.equal(names.filter((n) => n === "secretary.delivery").length, 1);
    assert.equal(
      names.filter((n) => n === "secretary.native-first").length,
      ["missing-first", "GUARD", "READ", "VERIFY", "RECORD"].includes(fault) ? 0 : 1,
    );
    for (const unavailable of [
      "formal.route",
      "secretary.native-result",
      "secretary.native-timing",
      "secretary.recovery",
    ])
      assert.ok(!names.includes(unavailable));
    assert.equal(v.wire.size, early ? 5 : 3);
    assert.ok([...v.wire.values()].every((w) => w.status === "COMPLETED"));
    assert.equal(report.retry, null);
    const allowed = !fault && frozen === schedule;
    assert.equal(report.safe, allowed, JSON.stringify(report.blockers));
    if (allowed) {
      contained(report);
      assert.throws(
        () => contained({ ...report, safe: false }),
        /FORMAL_UNRECONCILED/,
      );
      assert.throws(
        () => contained({ ...report, blockers: [policy] }),
        /FORMAL_UNRECONCILED/,
      );
    } else {
      assert.throws(() => contained(report), /FORMAL_UNRECONCILED/);
    }
    const destination = path.join(tmp, "export");
    const exported = exportFormal(root, destination, pin);
    const rebuilt = verifyFormal(destination, pin);
    assert.deepEqual(inspectIsolation(rebuilt, frozen), report);
    assert.deepEqual(rebuilt.seal, v.seal);
    if (!fault && frozen.manifest.conditions.arms.secretary.profile.roles[0].effectiveWindow === 128000) {
      const ref = v.refs.find((r) => r.source === "secretary.native-first")!;
      assert.ok("value" in ref.content);
      const { first } = v.json(ref.content.value) as Record<string, any>;
      const refusal = first.block.payload.request_budget;
      assert.equal(refusal.usable_input_tokens, 109312);
      assert.ok(refusal.estimated_tokens > refusal.usable_input_tokens);
    }
    if (fault || frozen !== schedule) return report;

    const value = (source: string) => {
      const ref = v.refs.find((r) => r.sequence === step && r.source === "secretary." + source)!;
      assert.ok("value" in ref.content);
      return v.json(ref.content.value) as Record<string, any>;
    };
    const { first, feedback, at } = value("native-first");
    const { at: finalAt, ...final } = value("final-native").native;
    assert.deepEqual(first, final);
    const { journal, end } = value("native-store");
    assert.equal(end.point.sequence, first.sequence);
    assert.equal(end.point.digest, first.digest);
    assert.equal(Buffer.from(journal, "base64").toString().trimEnd().split("\n").length, first.sequence);
    const cut = v.timeline.findIndex(
      ({ entry }) => entry.type === "evidence" && entry.ref.source === "secretary.native-first",
    );
    assert.ok(cut > 0);
    assert.ok(v.timeline.slice(cut).every(({ entry }) => entry.type !== "wire"));
    const time = (source: string) => Date.parse(v.refs.find((r) => r.source === source)!.at);
    const terminationAt = time("secretary.termination"),
      endpointStoppedAt = time("formal.endpoint-stopped");
    const earliestDue = Date.parse(first.jobs[0].next_attempt_at);
    assert.ok(
      at <= finalAt &&
        finalAt <= terminationAt &&
        terminationAt <= endpointStoppedAt &&
        endpointStoppedAt < earliestDue,
    );
    assert.equal(feedback.schedule.earliestDue, earliestDue);
    assert.equal(feedback.input.state, "HANDLED");
    assert.equal(first.backlog.length, 1);
    assert.equal(first.backlog[0].state, "CLAIMED");
    assert.notEqual(first.backlog[0].id, feedback.input.id);
    const refusal = first.block.payload.request_budget;
    assert.ok(refusal.estimated_tokens > refusal.usable_input_tokens);
    assert.equal(refusal.usable_input_tokens, 177712);

    assert.throws(() => verifyFormal(root, sha("not the seal")), /FORMAL_SEAL_DIGEST/);
    const unpinned = verifyFormal(root);
    assert.equal(inspectIsolation(unpinned, frozen).safe, false);
    assert.throws(() => stoppedIsolation(unpinned, frozen), /FORMAL_W_FAILED_PIN/);
    const projection = isolationReport(report);
    const measured = measure(v, frozen, report.returned ?? "UNKNOWN", report, root, true);
    assert.deepEqual(stoppedIsolation(v, frozen), projection);
    assert.deepEqual(measured.containment, projection.isolation);
    assert.deepEqual(measured.failure, v.failure);
    assert.equal(measured.calls, v.wire.size);
    assert.equal(measured.planned, 29);
    assert.equal(measured.actions, v.cursor);
    assert.equal(measured.blockedAction, v.pending);
    for (const item of [exported, rebuilt]) {
      const replay = inspectIsolation(item, frozen);
      assert.deepEqual(item.seal, v.seal);
      assert.deepEqual(item.failure, v.failure);
      assert.deepEqual(item.wire, v.wire);
      assert.deepEqual(item.actions, v.actions);
      assert.deepEqual(replay, report);
      assert.deepEqual(stoppedIsolation(item, frozen), projection);
      assert.deepEqual(
        measure(item, frozen, report.returned ?? "UNKNOWN", replay, destination, true),
        measured,
      );
    }
    assert.deepEqual(verifyFormal(root, pin).seal, v.seal);
    assert.equal(measured.protection, "LOCAL_FEEDBACK_MAIN_REJECTION");
    assert.deepEqual(report.feedback, {
      step,
      subject: "INTERNAL_FEEDBACK_MAIN",
      sent: false,
      estimate: refusal.estimated_tokens,
      usable: refusal.usable_input_tokens,
      shutdownTransactions: [],
      firstAt: at,
      finalAt,
      terminationAt,
      endpointStoppedAt,
      earliestDue,
    });
    return report;
  } finally {
    fs.rmSync(tmp, { recursive: true });
  }
}

for (const early of [false, true]) {
  test(
    "P9 sealed feedback with execution finishing " +
      (early ? "before" : "after") +
      " HANDLED proves isolation and preserves strict failure",
    () => {
      const r = read("", early);
      const prior = early ? 1 : 0,
        sent = early ? 4 : 3;
      assert.deepEqual(r.blockers, []);
      assert.deepEqual(r.retryEvidence, {
        step: prior + 2,
        eligibility: "NOT_APPLICABLE",
        outcome: "FEEDBACK_BLOCKED",
        reason: observed,
        stage: "OBSERVED",
        proof: "COMPLETE",
        notProduced: [
          "backoff",
          "wait:retry",
          "native-timing",
          "native-result",
          "recovery",
          "formal.route",
        ],
      });
      assert.equal(r.nativeEvidence, true);
      assert.equal(r.nativeWrites, 0);
      assert.equal(r.effects?.writes, 0);
      assert.equal(r.effects?.approvals, 0);
      assert.equal(r.bound, prior);
      assert.deepEqual(r.meters, {
        reserved: sent + prior,
        complete: sent + prior,
        completeFrame: prior,
        failedFrame: sent,
        delivered: prior + 1,
        processed: prior + 1,
        dual: 0,
        unresolved: 0,
        invalid: 0,
        refused: 0,
        usageUnknown: 0,
        rejected: 0,
        unsent: 0,
      });
      assert.deepEqual(
        r.calls.map((c) => c.role),
        early ? ["main", "main", "main", "task", "main"] : ["main", "main", "task"],
      );
    },
  );
}

function blocked(fault: string, expected: string, frozen = schedule) {
  const r = read(fault, false, frozen);
  assert.ok(r.blockers.includes(expected), fault + ": " + JSON.stringify(r.blockers));
  if (expected.startsWith("FEEDBACK/")) {
    assert.deepEqual(r.blockers, [expected], fault);
    assert.equal(r.retryEvidence?.proof, "CONFLICT", fault);
  }
  assert.ok(!r.blockers.includes(policy), fault);
  assert.equal(r.feedback, undefined, fault);
  assert.equal(r.retryEvidence?.eligibility, "UNVERIFIED", fault);
  assert.notEqual(r.retryEvidence?.proof, "COMPLETE", fault);
  assert.deepEqual(r.retryEvidence?.notProduced, [], fault);
  return r;
}
test("I9 feedback at the first resumed delivery remains blocked by same-step preparation", () => {
  const r = blocked("first-resumed", "FEEDBACK/FORMAL_ISOLATION_MEMBER_CONFLICT");
  assert.equal(r.nativeEvidence, true);
  assert.equal(r.meters.complete, 3);
  assert.equal(r.effects?.writes, 0);
});
for (const [label, pin] of Object.entries(oldEvidence)) {
  test("P9 an independent seal cannot upgrade " + label + " to D9", () => {
    blocked("", "EFFECTS/NATIVE_VERSION", scheduleFor(pin));
  });
}

// Re-freeze the synthetic workload under each other purpose before writing
// any H2 bytes. No private campaign materials or scores participate here.
function outsideWindow(purpose: "preflight" | "formal") {
  const { windowVersion, ...base } = schedule.manifest;
  const { windowPolicy, ...conditions } = base.conditions;
  const manifest = { ...base, conditions, purpose };
  const hash = formalDigest(manifest);
  const batch = formalDigest({
    version: manifest.version,
    purpose,
    batch: manifest.batch,
    schedule: hash,
  });
  return {
    ...schedule,
    manifest,
    batch,
    schedule: hash,
    select(run: string) {
      const selected = schedule.select(run);
      const { windowVersion, ...plan } = selected.spec.plan;
      const { windowPolicy, ...spec } = selected.spec;
      return {
        ...selected,
        spec: {
          ...spec,
          purpose,
          plan,
          bindings: { ...selected.spec.bindings, schedule: hash, batch },
        },
      };
    },
  };
}
for (const [label, frozen] of [
  ["diagnostic W", scheduleFor(nativeEvidence, true)],
  ["unmarked W 128000", scheduleFor(nativeEvidence, false, 128000, false)],
  ["unmarked W 200000", scheduleFor(nativeEvidence, false, 200000, false)],
  ["preflight", outsideWindow("preflight")],
  ["formal", outsideWindow("formal")],
] as const) {
  test("D9 retains the policy block with complete feedback evidence in " + label, () => {
    const result = read("", false, frozen);
    assert.deepEqual(result.blockers, [policy]);
    assert.equal(result.retryEvidence?.proof, "COMPLETE");
    assert.equal(result.retryEvidence?.eligibility, "NOT_APPLICABLE");
    assert.equal(result.feedback?.subject, "INTERNAL_FEEDBACK_MAIN");
  });
}

for (const [stage, reason] of Object.entries({
  GUARD: "UNSTABLE",
  READ: "READ_FAILED",
  VERIFY: "DRIFT",
  RECORD: "RECORD_FAILED",
})) {
  test(
    "P9 " + stage + " retains the failure stage and the missing first read despite final shutdown",
    () => {
      const r = blocked(stage, "RETRY/FORMAL_ISOLATION_MISSING_NATIVE_FIRST");
      assert.ok(r.blockers.includes("FINAL_NATIVE/FORMAL_ISOLATION_MEMBER"));
      assert.equal(r.retryEvidence?.stage, stage);
      assert.equal(r.retryEvidence?.reason, "FORMAL_SECRETARY_FEEDBACK_" + reason);
      assert.equal(r.retryEvidence?.outcome, "MISSING");
      assert.equal(r.retryEvidence?.proof, "MISSING");
      if (stage === "GUARD") assert.ok(r.blockers.includes("RESERVATIONS/FORMAL_ISOLATION_RESERVATIONS"));
    },
  );
}

// Require the specific broken relationship, not just safe=false. An older
// reader that rejects all new evidence at one boundary cannot pass these.
const conflicts: Record<string, string[]> = {
  "FEEDBACK/FEEDBACK_COMMAND": ["ack"],
  "FEEDBACK/FEEDBACK_RECEIPT": ["input-hash", "proposal-receipt"],
  "FEEDBACK/FEEDBACK_REVISION": ["original-pending"],
  "FEEDBACK/FEEDBACK_FRAME": ["no-receipt", "wait-cursor"],
  "FEEDBACK/H4_FIRST_REQUEST": ["wrong-body"],
  "FEEDBACK/FEEDBACK_PROPOSAL_RESULT": ["proposal-index"],
  "FEEDBACK/ACTION_EXECUTION": ["attempt"],
  "FEEDBACK/FEEDBACK_SUBMIT": ["submission", "tool-failed", "duplicate-submit"],
  "FEEDBACK/FEEDBACK_QUEUE": ["kind", "other-result", "feedback-id", "split-feedback"],
  "FEEDBACK/FEEDBACK_RESULT": ["split-execution", "execution-result", "execution-failed"],
  "FEEDBACK/FEEDBACK_BACKLOG": ["active-loop", "claimed-inputs"],
  "FEEDBACK/FEEDBACK_CALL_COUNT": ["extra-payload"],
  "RETRY/FORMAL_ISOLATION_BLOCK": ["sent"],
  "FEEDBACK/FEEDBACK_ACCEPTANCE": ["producer", "reverse-link"],
  "FEEDBACK/FEEDBACK_DELIVERY": ["new-feedback"],
  "FEEDBACK/FEEDBACK_BOUNDARY": ["backlog", "extra-call"],
  "FEEDBACK/FEEDBACK_REFUSAL": ["stale-loop", "final"],
  "FEEDBACK/FEEDBACK_SOURCE": ["substitute", "content-hash"],
  "FEEDBACK/FEEDBACK_BUDGET": ["estimate", "estimator", "policy", "world"],
  "FEEDBACK/FEEDBACK_LOCAL_ERROR": ["no-local-error"],
  "FEEDBACK/FEEDBACK_GUARD": ["ancestor"],
  "FEEDBACK/FEEDBACK_ASSEMBLY": ["memory-order"],
  "FEEDBACK/FEEDBACK_FAILURE": [
    "observed-main",
    "refs",
    "stage",
    "fields",
    "missing-version",
    "old",
    "schedule-digest",
  ],
  "FEEDBACK/FEEDBACK_SHAPE": ["retry", "timer", "no-timer"],
  "FEEDBACK/FEEDBACK_CYCLE": ["cycle-drift"],
  "FEEDBACK/FEEDBACK_SCHEDULE": ["prefix", "summarizing", "running"],
  "FEEDBACK/FEEDBACK_SHUTDOWN": ["due", "crossed"],
  "FINAL_NATIVE/FORMAL_ISOLATION_NATIVE_DRIFT": ["rollback"],
  "EFFECTS/NATIVE_IDENTITY": ["late-tx", "late-cycle"],
  "EFFECTS/NATIVE_TERMINATION": ["pg"],
  "EPOCHS/FORMAL_ENDPOINT_SHUTDOWN": ["endpoint"],
  "EFFECTS/NATIVE_MISSING_OBJECT": ["cas"],
  "EFFECTS/NATIVE_ORPHAN_OBJECT": ["orphan"],
  "EFFECTS/NATIVE_TASK_DIRECTORY": ["workspace"],
  "EFFECTS/LEDGER_CHECKPOINT_VERSION": ["ledger"],
  "FEEDBACK/FEEDBACK_PUBLICATION": [
    "lifecycle", "publication-session", "publication-watermark", "publication-call", "publication-kind",
  ],
  "EFFECTS/NATIVE_MEMBER": ["store-kind"],
  "FEEDBACK/FEEDBACK_TAIL": ["missing-pages", "closed-task"],
  "RESERVATIONS/FORMAL_ISOLATION_RESERVATIONS": ["late-wire", "duplicate-response"],
  "RETRY/FORMAL_ISOLATION_MISSING_NATIVE_FIRST": ["missing-first"],
};
for (const [cause, faults] of Object.entries(conflicts)) {
  for (const fault of faults) {
    test("P9 rehashed " + fault + " fails at " + cause, () => {
      const r = blocked(fault, cause);
      assert.equal(r.retryEvidence?.outcome, fault === "missing-first" ? "MISSING" : "CONFLICT");
    });
  }
}
