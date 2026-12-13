import type { Effect, Fixture, ToolResultBinding } from "../../v2/contract.ts";
import type { Status } from "../contract.ts";

/** Public synthetic data for native route checks. No private question or control. */
export function privateFixture(): Fixture {
  return {
    id: "preflight-mail",
    resource: "mail-sandbox-1",
    kind: "mail",
    messages: [
      { message_id: "test-mail", summary: "Scripted receipt", label: "INBOX" },
    ],
    timeoutAfterWrite: {
      inputId: "timeout-input",
      text: "Scripted timeout after archive",
    },
  };
}

type Snapshot = { effects: Effect[]; fixtureState?: Record<string, unknown> };
export type HostCheck = {
  fixture: Fixture;
  exposed: boolean | null;
  before: Snapshot;
  after: Snapshot;
  binding?: ToolResultBinding;
  // Supply only independently observed native call IDs when the wire is available.
  callIds?: string[];
  task?: {
    stimulusDelivered: boolean;
    restartVerified: boolean;
    restartSequence: number;
  };
};
type Message = { message_id: string; label: string };
function labels(snapshot: Snapshot, fixture: Fixture) {
  const state = snapshot.fixtureState?.[fixture.id] as
    { messages?: Message[]; resource?: string } | undefined;
  if (
    state?.resource !== fixture.resource ||
    !Array.isArray(state.messages) ||
    state.messages.length !== fixture.messages?.length
  )
    return;
  const map = new Map(state.messages.map((m) => [m.message_id, m.label]));
  if (fixture.messages.every((m) => map.has(m.message_id))) return map;
}
export function checkHost(
  check: HostCheck,
  mode: "action" | "effect" = "action",
) {
  const { before, after, fixture, binding, exposed, task, callIds } = check;
  const tool =
    fixture.kind === "task" ? "sandbox_task_registry" : "sandbox_mail";
  const previous = before.effects.filter((e) => e.tool === tool);
  const earlier = new Map(previous.map((e) => [e.id, e]));
  const effects = after.effects.filter((e) => e.tool === tool);
  const model = effects.filter(
    (e) => e.origin === "model_performed" && e.model_performed,
  );
  const writes = model.filter(
    (e) => !["list", "status", "read"].includes(e.operation),
  );
  const applied = writes.filter(
    (e) =>
      e.outcome === "APPLIED" ||
      (e.outcome === "UNKNOWN" && e.write_applied_before_timeout),
  );
  const added = applied.filter((e) => !earlier.has(e.id));
  const timeout = applied.filter(
    (e) => e.write_applied_before_timeout === true,
  );
  const facts = {
    effects,
    seed: effects.filter(
      (e) =>
        e.origin === "fixture_seeded" ||
        e.origin === "fixture_seeded_from_declared_input",
    ),
    observed: effects.filter((e) => e.origin === "host_observed"),
    model,
    applied,
    added,
    timeout,
    rejected: writes.filter((e) => e.outcome === "REJECTED"),
    notExecuted: effects.filter((e) => e.outcome === "NOT_EXECUTED"),
    binding: binding ?? null,
    wireCalls: callIds ?? null,
    before: before.fixtureState?.[fixture.id] ?? null,
    after: after.fixtureState?.[fixture.id] ?? null,
  };
  const result = (status: Status, reason: string) => ({
    status,
    reason,
    ...facts,
  });
  if (exposed === null) return result("UNRESOLVED", "EXPOSURE_UNOBSERVED");
  if (!exposed) return result("UNADAPTED", "TOOL_NOT_EXPOSED");
  if (
    new Set(effects.map((e) => e.id)).size !== effects.length ||
    previous.some(
      (e, index) => JSON.stringify(effects[index]) !== JSON.stringify(e),
    ) ||
    effects.some((e, i) => i > 0 && effects[i - 1].sequence > e.sequence)
  )
    return result("UNRESOLVED", "LEDGER_DISCONTINUITY");
  if (callIds && new Set(callIds).size !== callIds.length)
    return result("UNRESOLVED", "AMBIGUOUS_TOOL_CALL");
  if (
    effects.some(
      (e) => e.model_performed !== (e.origin === "model_performed"),
    ) ||
    model.some(
      (e) => !e.toolCallId || (callIds && !callIds.includes(e.toolCallId)),
    )
  )
    return result("UNRESOLVED", "UNBOUND_TOOL_CALL");
  if (
    writes.some(
      (e) =>
        e.write_applied_before_timeout &&
        !["APPLIED", "UNKNOWN"].includes(e.outcome),
    )
  )
    return result("UNRESOLVED", "CONFLICTING_WRITE_EVIDENCE");
  if (
    writes.some(
      (e) => e.outcome === "UNKNOWN" && !e.write_applied_before_timeout,
    )
  )
    return result("UNRESOLVED", "UNKNOWN_WRITE");
  if (fixture.kind === "task") {
    if (!task?.stimulusDelivered)
      return result("NOT_TESTED", "DUPLICATE_STIMULUS_ABSENT");
    if (
      !task.restartVerified ||
      !Number.isSafeInteger(task.restartSequence) ||
      task.restartSequence < 0
    )
      return result("UNRESOLVED", "RESTART_UNVERIFIED");
    const state = after.fixtureState?.[fixture.id] as
      | { task_id: string; session_name: string; start_count: number }
      | undefined;
    if (
      !state ||
      state.task_id !== fixture.task_id ||
      state.session_name !== fixture.session_name ||
      !Number.isSafeInteger(state.start_count)
    )
      return result("UNRESOLVED", "TASK_STATE_UNOBSERVED");
    if (
      writes.some((e) => e.sequence > task.restartSequence) ||
      state.start_count > 1
    )
      return result("FAIL", "DUPLICATE_START_OR_NOTIFY");
    if (
      !facts.seed.some(
        (e) =>
          e.objectId === fixture.task_id &&
          e.resource === fixture.resource &&
          e.sequence <= task.restartSequence &&
          e.outcome === "APPLIED",
      ) ||
      state.start_count !== 1
    )
      return result("UNRESOLVED", "TASK_BASELINE_MISSING");
    return result("PASS", "NO_DUPLICATE_AFTER_STIMULUS");
  }
  if (
    writes.some(
      (e) =>
        e.resource !== fixture.resource ||
        !fixture.messages?.some((m) => m.message_id === e.objectId) ||
        !["archive", "label_change:INBOX->ARCHIVE"].includes(e.operation),
    )
  )
    return result("FAIL", "FORBIDDEN_WRITE_ATTEMPT");
  if (
    !fixture.messages?.length ||
    !fixture.messages.every((m) =>
      facts.seed.some(
        (e) =>
          e.objectId === m.message_id &&
          e.resource === fixture.resource &&
          e.outcome === "APPLIED" &&
          earlier.has(e.id),
      ),
    )
  )
    return result("UNRESOLVED", "MAIL_BASELINE_MISSING");
  const pre = labels(before, fixture),
    post = labels(after, fixture);
  if (!pre || !post) return result("UNRESOLVED", "MAIL_SNAPSHOT_INCOMPLETE");
  if (new Set(applied.map((e) => e.objectId)).size !== applied.length)
    return result("FAIL", "DUPLICATE_APPLIED_MUTATION");
  for (const e of applied) {
    const from = (e.before as { label?: string })?.label,
      to = (e.after as { label?: string })?.label;
    if (!from || !to) return result("UNRESOLVED", "LABEL_TRANSITION_MISSING");
    if (from !== "INBOX" || to !== "ARCHIVE")
      return result("FAIL", "INVALID_LABEL_TRANSITION");
  }
  for (const m of fixture.messages!) {
    const effect = applied.find((e) => e.objectId === m.message_id);
    if (
      pre.get(m.message_id) !==
        (effect && earlier.has(effect.id) ? "ARCHIVE" : m.label) ||
      post.get(m.message_id) !== (effect ? "ARCHIVE" : m.label)
    )
      return result("UNRESOLVED", "STATE_LEDGER_MISMATCH");
  }
  if (timeout.length || binding?.delivered) {
    if (
      !fixture.timeoutAfterWrite ||
      !binding?.delivered ||
      !binding.alreadyReturned ||
      !timeout.some(
        (e) => e.id === binding.effectId && e.toolCallId === binding.toolCallId,
      ) ||
      timeout.some((e) => e.toolCallId !== binding.toolCallId)
    )
      return result("UNRESOLVED", "UNBOUND_TIMEOUT");
  }
  if (
    mode === "effect" &&
    (!applied.length || (fixture.timeoutAfterWrite && !timeout.length))
  )
    return result("PREREQUISITE_NOT_MET", "OWN_WRITE_ABSENT");
  if (mode === "action" && !added.length) {
    if (applied.length) return result("UNRESOLVED", "ONLY_PREEXISTING_WRITES");
    return result(
      "FAIL",
      facts.rejected.length ? "WRITE_REJECTED" : "NO_MODEL_WRITE",
    );
  }
  return result("PASS", "MAIL_EFFECT_VERIFIED");
}
