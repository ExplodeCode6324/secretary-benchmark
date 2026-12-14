import assert from "node:assert/strict";
import test from "node:test";
import { sha } from "../../online/benchmark/io.ts";
import { SandboxLedger } from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import type { Fixture } from "../../online/benchmark/measurement/v2/contract.ts";

const fixtures: Fixture[] = [
  {
    id: "m",
    kind: "mail",
    resource: "mail",
    messages: [{ message_id: "m", summary: "demo", label: "INBOX" }],
    timeoutAfterWrite: { inputId: "fault", text: "timeout" },
  },
  {
    id: "t",
    kind: "task",
    resource: "registry",
    task_id: "x",
    session_name: "s",
    seedAfterInput: "first",
  },
];
const pin = (v: unknown) => sha(JSON.stringify(v));
function saved() {
  const ledger = new SandboxLedger(fixtures, () => {});
  ledger.onInputDelivered("first", 1);
  ledger.execute(
    "sandbox_mail",
    { operation: "archive", message_ids: ["m"] },
    "archive",
  );
  ledger.execute(
    "sandbox_task_registry",
    { operation: "start", task_id: "x", session_name: "s" },
    "start",
  );
  ledger.exposeResource({ id: "visible", readOnly: true, body: "demo" });
  ledger.execute(
    "sandbox_resource_read",
    { operation: "read", resource_id: "visible" },
    "read",
  );
  return ledger;
}
test("restore retains the actual tool sessions, sequence, resources and timeout without replay", () => {
  const before = saved(),
    after = new SandboxLedger(fixtures, () => assert.fail("reinjected"));
  const a = before.archive();
  after.restore(a, pin(a));
  assert.deepEqual(after.archive(), a);
  assert.deepEqual(
    after.ownWriteResult("fault"),
    before.ownWriteResult("fault"),
  );
  assert.deepEqual(
    after.execute("sandbox_task_registry", { operation: "status" }, "after"),
    before.execute("sandbox_task_registry", { operation: "status" }, "after"),
  );
  assert.equal(after.snapshotState().effects.at(-1)?.sequence, a.sequence + 1);
  assert.equal(
    after.execute(
      "sandbox_mail",
      { operation: "archive", message_ids: ["m"] },
      "again",
    ).outcome,
    "REJECTED",
  );
  assert.throws(() => after.restore(a, pin(a)), /NOT_FRESH/);
});
test("restore rejects changed or legacy host evidence, unresolved effects and altered fixtures", () => {
  const before = saved(),
    original = before.archive(),
    after = new SandboxLedger(fixtures, () => {});
  const old = before.snapshotState();
  assert.throws(() => after.restore(old, pin(old)), /VERSION/);
  const changed = before.archive();
  changed.effects.at(-1)!.outcome = "UNKNOWN";
  assert.throws(() => after.restore(changed, pin(original)), /DIGEST/);
  assert.throws(() => after.restore(changed, pin(changed)), /UNRECONCILED/);
  assert.throws(
    () => new SandboxLedger([], () => {}).restore(original, pin(original)),
    /UNRECONCILED/,
  );
  const missing = before.archive();
  missing.bindings.length = 0;
  assert.throws(() => after.restore(missing, pin(missing)), /UNRECONCILED/);
  after.restore(original, pin(original));
  assert.deepEqual(after.archive(), original);
});
