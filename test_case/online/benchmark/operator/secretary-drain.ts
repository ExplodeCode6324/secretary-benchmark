import type { App } from "../../../../sut/secretary/src/pi_secretary/src/app.ts";
import type { ActivitySnapshot } from "../../../../sut/secretary/src/pi_secretary/src/activity.ts";
import type {
  ApiCommand, AuthorizationRequest, CompactionJob, DecisionRequest, Execution,
  Feedback, Input, MemoryExtractionJob, ModelCall, Operation, PushDispatch,
  TaskPlan, WakeTimer,
} from "../../../../sut/secretary/src/pi_secretary/src/contracts.ts";

const worldChange = "world.change";
export type ParkedWorld = {
  pendingCount: number;
  kinds: (typeof worldChange)[];
  pending: { kind: typeof worldChange; authorizationId: string; operationId: string }[];
};

function refuseIf(blocked: unknown, reason: string): void {
  if (blocked) throw Error("SECRETARY_NOT_QUIESCENT: " + reason);
}

function checkActivity(activity: ActivitySnapshot, session: string, parked: ParkedWorld) {
  refuseIf(activity?.truncated !== false || activity.total !== activity.activities?.length ||
    activity.queue?.accepted !== 0 || activity.queue?.claimed !== 0 ||
    activity.queue?.feedback !== 0 || activity.queue?.blocked !== false ||
    activity.background_counts?.waiting !== 0 || activity.background_counts?.running !== 0,
  "activity incomplete or queue/background work outstanding");
  const waiting = new Set(parked.pending.map((p) => "authorization:" + p.authorizationId));
  for (const a of activity.activities) {
    if (["succeeded", "failed", "interrupted", "cancelled"].includes(a.status)) continue;
    refuseIf(a.status !== "waiting" || a.kind !== "authorization" || a.scope !== "main" ||
      a.session_id !== session || a.execution_id !== null || !waiting.delete(a.id), "running or unclassified activity");
  }
  refuseIf(waiting.size, "pending authorization missing from activity projection");
}

// Read-only proof from the pinned native store, not from tool text or a display label.
export function captureParkedWorld(app: App, activity = app.activitySnapshot()): ParkedWorld {
  const { host, store, world } = app;
  const session = host.session;
  const index = world?.memorySearch.status();
  refuseIf(!host.withdrawalIdle || session.state !== "IDLE" || session.active_loop_id !== null ||
    session.claimed_input_ids.length || session.model_blocked_call || !world?.configured || !world.ready ||
    index?.status !== "ready" || index.partial, "host or memory index not idle");
  const inputs = store.all<Input>("Input");
  const handled = new Set(inputs.filter((i) => ["HANDLED", "WITHDRAWN"].includes(i.state)).map((i) => i.id));
  refuseIf(inputs.length !== handled.size ||
    store.all<ModelCall>("ModelCall").some((c) => !["RESPONSE_SAVED", "INTERRUPTED", "FAILED"].includes(c.state)) ||
    store.all<CompactionJob>("CompactionJob").some((c) =>
      !["COMMITTED", "STALE", "FAILED"].includes(c.state) || c.state === "FAILED" && c.next_attempt_at) ||
    store.all<MemoryExtractionJob>("MemoryExtractionJob").some((c) =>
      !c.merged && (c.state !== "FAILED" || c.next_attempt_at)) ||
    // The synchronous messages receipt remains ACCEPTED; its durable Input owns execution.
    store.all<ApiCommand>("ApiCommand").some((c) => !["COMPLETED", "FAILED"].includes(c.state) &&
      !(c.state === "ACCEPTED" && c.command === "messages" && c.resource_ids.length === 1 &&
        c.resource_ids[0].type === "Input" && handled.has(c.resource_ids[0].id))) ||
    store.all<PushDispatch>("PushDispatch").some((p) => ["PENDING", "SENDING"].includes(p.state)) ||
    store.all<WakeTimer>("WakeTimer").some((t) => t.state === "PENDING") ||
    store.all<DecisionRequest>("DecisionRequest").some((d) => d.state === "OPEN") ||
    store.all<Feedback>("Feedback").some((f) => ["QUEUED", "DELIVERED"].includes(f.state)) ||
    store.all<Execution>("Execution").some((e) => !["SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED"].includes(e.state)) ||
    store.all<TaskPlan>("TaskPlan").some((p) => p.state === "INITIALIZING" ||
      p.state === "ACTIVE" && (p.next_due_at || p.pending_occurrences.length || p.pending_requests?.length || p.trigger.kind === "EVENT")),
  "other outstanding native work");

  const now = Date.now();
  const main = (scope: Operation["scope"]) => scope.session_id === session.id &&
    scope.task_id === null && scope.execution_id === null;
  const operations = new Map(store.all<Operation>("Operation")
    .filter((o) => !["SUCCEEDED", "FAILED", "CANCELLED"].includes(o.state)).map((o) => [o.id, o]));
  const pending: ParkedWorld["pending"] = [];
  for (const a of store.all<AuthorizationRequest>("AuthorizationRequest")) {
    if (!["PENDING", "APPROVED"].includes(a.state)) continue;
    const op = operations.get(a.operation_id);
    if (!op || a.state !== "PENDING" || a.action.action !== worldChange || !main(a.scope) ||
      a.decision_id !== null || a.decided_at !== null || a.decided_by !== null || a.consumed_at !== null ||
      !a.expires_at || !(Date.parse(a.expires_at) > now) || !main(op.scope) ||
      op.state !== "WAIT_AUTH" || op.authorization_id !== a.id || op.effect !== "NOT_STARTED" ||
      op.receipt !== null || op.error !== null || op.rule_id !== null || op.process ||
      JSON.stringify(op.action) !== JSON.stringify(a.action))
      throw Error("SECRETARY_NOT_QUIESCENT: authorization not proven parked");
    operations.delete(op.id);
    pending.push({ kind: worldChange, authorizationId: a.id, operationId: op.id });
  }
  refuseIf(operations.size, "outstanding or ambiguous operation");
  pending.sort((a, b) => a.authorizationId.localeCompare(b.authorizationId));
  const parked: ParkedWorld = { pendingCount: pending.length, kinds: pending.length ? [worldChange] : [], pending };
  checkActivity(activity, session.id, parked);
  return parked;
}

function checkParked(parked: any): asserts parked is ParkedWorld {
  if (!parked || !Array.isArray(parked.pending) || parked.pending.length > 128 ||
    parked.pendingCount !== parked.pending.length ||
    JSON.stringify(parked.kinds) !== JSON.stringify(parked.pending.length ? [worldChange] : []) ||
    parked.pending.some((p: any) => p?.kind !== worldChange ||
      ![p.authorizationId, p.operationId].every((id) => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id))) ||
    new Set(parked.pending.map((p: any) => p.authorizationId)).size !== parked.pendingCount ||
    new Set(parked.pending.map((p: any) => p.operationId)).size !== parked.pendingCount)
    throw Error("Missing or malformed parked World authorization evidence");
}

export function checkParkedDrain(drain: any, sequence: number, inputId?: string): ParkedWorld {
  const e = drain?.evidence;
  if (drain?.sequence !== sequence || drain.quiescent !== true || e?.method !== "App.settle" ||
    typeof e.inputId !== "string" || !e.inputId || (inputId !== undefined && e.inputId !== inputId) ||
    typeof e.identity?.session !== "string" || typeof e.activity?.server_instance_id !== "string" ||
    !e.identity.process?.endsWith(":" + e.activity.server_instance_id))
    throw Error("Missing or mismatched parked World drain witness");
  checkParked(e.parkedWorld);
  checkActivity(e.activity, e.identity.session, e.parkedWorld);
  return e.parkedWorld;
}

export function checkParkedReopen(before: ParkedWorld | undefined, after: unknown) {
  checkParked(after);
  if (!before || JSON.stringify(before) !== JSON.stringify(after))
    throw Error("Parked World authorizations changed across Secretary reopen");
}

export function parkedReport(drain: any) {
  const p = drain?.evidence?.parkedWorld;
  return p ? { pendingCount: p.pendingCount, kinds: p.kinds } : null;
}

export function verifyParkedEvidence(execution: any, read: (name: string) => any, report?: any) {
  const boundarySequence = execution.manifest.config.comparison.phase === "smoke" ? 1 : 4;
  const start1 = read("native/start-1.json"), start2 = read("native/start-2.json");
  const boundary = read("native/boundary.json");
  let before: ParkedWorld | undefined;
  const rows = execution.manifest.suite.timeline.map((_: unknown, i: number) => {
    const sequence = i + 1;
    const drain = read(`native/drain-${sequence}.json`);
    const acknowledged = execution.events[i];
    if (drain) {
      const observed = acknowledged ?? read(`events/${i}.observation.json`);
      const start = sequence <= boundarySequence ? start1 : start2;
      if (!observed?.inputId || sequence > execution.events.length + 1 ||
        !start?.identity || ["process", "store", "session", "conversation"].some((key) =>
          start.identity[key] !== drain.evidence?.identity?.[key]))
        throw Error("Parked World drain does not bind to the event and native generation");
      const parked = checkParkedDrain(drain, sequence, observed.inputId);
      if (sequence === boundarySequence) before = parked;
    } else if (acknowledged || !execution.partial) throw Error("Missing acknowledged parked World drain");
    return { sequence, parkedWorld: parkedReport(drain) };
  });
  if (start2) checkParkedReopen(before, start2.parkedWorld);
  if (boundary && (!start2 || boundary.kind !== "secretary-reopen" || boundary.sequence !== boundarySequence ||
    JSON.stringify(boundary.after) !== JSON.stringify(start2.identity) ||
    boundary.before?.process !== start1?.identity?.process || boundary.before.process === boundary.after.process ||
    ["session", "store", "conversation", "cursor"].some((key) => boundary.before[key] !== boundary.after[key])))
    throw Error("Parked World reopen does not bind to the boundary");
  if (report && (report.parkedWorldContinuation !== true ||
    JSON.stringify(report.events?.map(({ sequence, parkedWorld }: any) => ({ sequence, parkedWorld }))) !== JSON.stringify(rows)))
    throw Error("Report does not match parked World drain evidence");
}

export function parkedReportLines(comparison: any): string[] {
  if (!comparison?.parkedWorldContinuation) return [];
  return ["Experimental drain: only unapproved, unapplied main-session World proposals may remain parked; no approval or write is supplied.",
    ...comparison.events.map((e: any) => `Event ${e.sequence} · parked World approvals: ${e.parkedWorld ?
      e.parkedWorld.pendingCount + (e.parkedWorld.kinds.length ? " (" + e.parkedWorld.kinds.join(", ") + ")" : "") : "unobserved"}`)];
}
