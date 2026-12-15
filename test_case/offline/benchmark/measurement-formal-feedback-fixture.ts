/** Synthetic strict-W archive. H2 events are emitted in occurrence order,
 * distinct from the frame's assembly order. No server or database is opened. */
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { sha } from "../../online/benchmark/io.ts";
import { framesOf, lifecycle } from "../../online/benchmark/measurement/formal/secretary/lifecycle.ts";
import { replay, load } from "../../online/benchmark/measurement/formal/journal.ts";
import { version } from "../../online/benchmark/measurement/formal/schedule/workload.ts";
import type { SourceRequest } from "../../online/benchmark/measurement/v3/secretary/observer.ts";
import { formalDigest } from "../../online/benchmark/measurement/formal/contract.ts";
import { mapRoute } from "../../online/benchmark/measurement/v3/grading/routes.ts";
import { taskEvidence, sourceEvidence } from "../../online/benchmark/measurement/v3/secretary/evidence.ts";
import { core, state } from "./measurement-formal-feedback-core.ts";
import {
  h,
  now,
  budgetReadback,
  commitment,
  journal,
  schedule as currentSchedule,
  sealJournal,
} from "./measurement-formal-feedback-journal.ts";
import {
  owner,
  session,
  syntheticStore,
} from "./measurement-formal-feedback-store.ts";

export const failure = "FORMAL_SECRETARY_CAPACITY_BLOCKED",
  observed = "FORMAL_SECRETARY_FEEDBACK_OBSERVED";
const when = Date.parse(now);
const reasons: Record<string, string> = {
  GUARD: "FORMAL_SECRETARY_FEEDBACK_UNSTABLE",
  READ: "FORMAL_SECRETARY_FEEDBACK_READ_FAILED",
  VERIFY: "FORMAL_SECRETARY_FEEDBACK_DRIFT",
  RECORD: "FORMAL_SECRETARY_FEEDBACK_RECORD_FAILED",
};
export function feedbackFixture(root: string, fault = "", early = false, frozenSchedule = currentSchedule) {
  const j = journal(root, 0, "", frozenSchedule);
  const { event, record, host, spec, frozen, domain } = j;
  const { schema, arm, run, sample, repeat } = spec.plan;
  const s = syntheticStore(j),
    model = core(j, s, fault),
    budget = budgetReadback(j);
  const { all, requests, messages } = model;
  const roles = budget.map(({ role, empty }) => ({ role, configured_budget: empty }));
  const prior = early ? 1 : 0;
  const inputs: SourceRequest[] = [];
  event({ type: "start", recovery: null });
  event({ type: "open", name: "formal-endpoint" });
  let boundary: unknown;
  const timer = fault === "no-timer" ? undefined : fault === "timer";
  for (let i = 0; i <= prior + 1; i++) {
    j.step(i);
    const resumed = i === 1 && fault === "first-resumed";
    if (!resumed) j.reserve();
    const generation = s.epoch(), instance = "instance-" + generation;
    const { phase, sequence, key } = spec.actions[i];
    const step = j.workload.steps[i];
    const base = {
      schema,
      arm,
      run,
      sample,
      repeat,
      freeze: frozen.freeze,
      phase,
      sequence,
      generation,
      at: now,
      budget,
      messages: [],
      issues: [],
      status: "OBSERVED",
    };
    const point = (state: string) => ({
      cursor: s.cursor(),
      identity: {
        owner_id: owner,
        data_domain_id: owner,
        instance_id: instance,
        session_id: session,
        state,
      },
      operations: [],
      authorizations: [],
      decisions: [],
      requests,
      messages,
      issues: [],
      world: { batches: [], pending: [] },
      overview: {
        roles,
        session: { state },
        session_id: session,
        call_count: all.length,
        watermark: s.watermark(),
      },
    });
    if (step.action === "open" || resumed) {
      event({ type: "open", name: "secretary-domain" });
      record("secretary.native-initial", {
        ...j.native.initial(generation),
        ...(resumed ? { initial: boundary } : {}),
      });
      record(
        "secretary.boot",
        {
          generation,
          owner,
          instance,
          pid: 101,
          group: 101,
          db: h,
          tools: spec.plan.tools,
          containment: true,
          unauthenticated: 401,
          budget,
          timer,
        },
        1,
        { kind: "runtime" },
      );
      const { overview, ...p } = point("IDLE");
      const core = { overview, calls: [] };
      const snapshot = { ...p, core };
      const ledger = host.snapshotState();
      const effects = record("secretary.effects", ledger);
      j.mark(p.cursor);
      const evidence = [effects, record("secretary.snapshot", snapshot, 1, { kind: "diagnostic" })];
      if (resumed) j.reserve();
      else {
        j.save("COMPLETED", {
          ...base,
          ...ledger,
          watermark: { value: p.cursor },
          snapshot,
          core,
          evidence,
          wire: [],
        });
        if (fault === "first-resumed") {
          // The next prepare and failed delivery share a sequence. Keep
          // both genuine observations. Feedback still needs a unique one.
          j.step(i + 1);
          const { closed, store } = s.finish();
          boundary = closed.end;
          record("secretary.native-store", store);
          const { sequence, digest } = p.cursor;
          const native = { at: when, epoch: generation, sequence, digest, session, state: "IDLE", active: [], unresolved: [] };
          record("secretary.final-native", { owner, generation, domain, native });
          record("secretary.termination", {
            owner, generation, confirmed: true, graceful: true, quarantined: false,
            process: { state: "STOPPED", group: 101, graceful: true, acknowledged: true, forced: false, errors: [] },
            pg: { state: "STOPPED" }, tools: { state: "STOPPED" },
          });
          record("secretary.native-closed", closed);
          record("secretary.ledger", host.archive());
          record("secretary.stopped", { owner, session, generation });
          event({ type: "closed", name: "secretary-domain" });
          record("formal.endpoint-stopped", {
            domain, epoch: 1, secretaryPolicy: commitment(j, 1, [1]),
            active: 0, listening: false, tunnel: "ABSENT", calls: [],
          });
          event({ type: "closed", name: "formal-endpoint" });
          event({ type: "exit", state: "PAUSED" });
          event({ type: "start", recovery: {
            head: j.head().digest, domain, cursor: 1, process: "STOPPED",
            effects: "RECONCILED", evidenceSha256: h,
          }});
          event({ type: "open", name: "formal-endpoint" });
          model.resume();
        }
        continue;
      }
    }
    assert.equal(step.action, "deliver");
    const delivery = step.delivery;
    const route = mapRoute("secretary", delivery);
    assert.equal(route.producer, "MASTER");
    const input = {
      ...route,
      request: id(),
      inputId: id(),
      source: delivery.id,
      sequence: delivery.sequence,
    };
    inputs.push(input);
    host.onInputDelivered(delivery.id, delivery.sequence);
    const start = all.length,
      from = s.cursor().sequence;
    const blocked = model.deliver(input, key, i <= prior, early);
    const current = all.slice(start),
      wire = current.map((x) => x.wire);
    const mains = current.filter((x) => x.call.role === "main");
    record(
      "secretary.wait",
      {
        command: "deliver",
        generation,
        idleMs: spec.idleMs,
        elapsedMs: 10,
        lastProgressMs: 8,
        wireEvents: wire.length * 2,
        // Formal pairPolicy always probes the command boundary, even
        // though a non-formal observer could see a later transaction.
        cursorChanges: fault === "wait-cursor" ? 1 : 0,
        pollFailures: 0,
        from,
        through: fault === "wait-cursor" ? from + 1 : from,
        expired: false,
      },
      1,
      { kind: "runtime" },
    );
    if (fault === "GUARD") record("capture.request", wire[0].body, all.length + 1);
    const deliveryRef = record("secretary.delivery", { delivery, input }, 1, { kind: "delivery" });
    const ledger = host.snapshotState();
    const evidence = [record("secretary.effects", ledger)];
    const { overview, ...p } = point(blocked ? state : "IDLE");
    const core = {
      overview,
      calls: all.map((x) => x.call),
      maintenance: blocked ? [blocked.page] : [],
      alignment: [],
    };
    const tasks = blocked ? [blocked.task] : [];
    const snapshot = { ...p, core, tasks, transactions: s.transactions.slice(from) };
    j.mark(p.cursor);
    const watermark = { value: p.cursor };
    evidence.push(record("secretary.snapshot", snapshot, 1, { kind: "diagnostic" }));
    const requestMemory = mains.map((x) => ({ seq: x.wire.seq, pages: x.memory }));
    const refs = mains.map((x) => x.ref);
    evidence.push(...(fault === "memory-order" ? refs.reverse() : refs));
    const assembly = current.map(({ call }) => ({
      id: call.id,
      context: call.context_id,
      budget: call.budget,
    }));
    evidence.push(record("secretary.assembly", assembly, 1, { kind: "diagnostic" }));
    for (const { call, link, wire } of current) {
      const scoped = (value: string | null) =>
        value ? { value } : { reason: "NOT_APPLICABLE" as const, detail: "No scoped ID" };
      evidence.push(
        record(
          "secretary.call",
          { call, link, request: wire.request, tools: wire.assistantToolCalls, effects: [] },
          wire.seq,
          {
            kind: "diagnostic",
            call: { value: call.id },
            task: scoped(call.task_id),
            execution: scoped(call.execution_id),
          },
        ),
      );
    }
    const receipt =
      fault === "no-receipt"
        ? undefined
        : {
            ...route,
            id: delivery.id,
            sequence: delivery.sequence,
            wire: wire[fault === "wrong-body" ? 1 : 0].body,
          };
    const links = all.map((x) => x.link),
      allWires = all.map((x) => x.wire);
    // Synthetic DTOs carry just the fields these production projections consume.
    const asSnapshot = snapshot as unknown as Parameters<typeof taskEvidence>[0];
    const captures = allWires as unknown as Parameters<typeof taskEvidence>[2];
    const projected = links as Parameters<typeof taskEvidence>[3];
    const taskModes = taskEvidence(asSnapshot, spec.plan, captures, projected);
    const facts = sourceEvidence(asSnapshot, inputs, captures, projected);
    const frame = {
      ...base,
      ...ledger,
      snapshot,
      evidence,
      wire,
      assembly,
      watermark,
      receipt,
      tasks,
      taskModes,
      world: snapshot.world,
      admissions: [],
      ...facts,
      core: { ...core, requestMemory, links: links.map(({ seq, callId }) => ({ seq, callId })) },
    };
    if (!blocked) {
      record("formal.route", {
        delivery: delivery.id,
        status: "BOUND",
        request: wire[0].jsonSha256,
        wireId: wire[0].id,
      });
      j.save("COMPLETED", { ...frame, received: delivery, evidence: [deliveryRef, ...evidence] });
      continue;
    }

    const { first, handled, schedule } = blocked;
    const blockRef = record("secretary.block", { state, delivery: delivery.id, watermark, evidence });
    const frameRef = record("secretary.block-frame", frame, 1, { kind: "diagnostic" });
    const feedback = {
      input: {
        id: handled.id,
        revision: handled.revision,
        session_id: session,
        producer: handled.producer,
        state: handled.state,
      },
      schedule,
    };
    const interrupted = Object.hasOwn(reasons, fault);
    const nativeRef =
      interrupted || fault === "missing-first"
        ? null
        : record("secretary.native-first", { first, at: when, generation, owner, input, feedback });
    const failureRefs = [deliveryRef, blockRef, frameRef, nativeRef].map((r) => r && formalDigest(r));
    const reason = interrupted ? reasons[fault] : observed;
    const details = {
      version: "feedback-v1",
      stage: interrupted ? fault : "OBSERVED",
      refs: failureRefs,
      timer,
      observed: { main: mains.map((x) => x.wire.seq), receipt: !!receipt, input: "HANDLED" },
      causeDigest: interrupted ? sha("synthetic failure in " + fault) : null,
      schedule: { digest: formalDigest(schedule.rows), earliestDue: schedule.earliestDue },
    };
    if (fault === "refs") details.refs.reverse();
    if (fault === "observed-main") details.observed.main = [];
    if (fault === "missing-version") Reflect.deleteProperty(details, "version");
    if (fault === "schedule-digest") details.schedule.digest = h;
    if (fault === "stage") details.stage = "VERIFY";
    if (fault === "fields") Object.assign(details, { extra: 1 });
    if (fault === "retry") record("secretary.backoff", {});
    if (fault === "READ" || fault === "GUARD") Object.assign(details, { schedule: null });
    record("secretary.recovery-failure", {
      state,
      delivery: delivery.id,
      reason,
      digest: sha(reason),
      ...(fault === "old" ? {} : details),
    });
    const error = { reason: failure, digest: sha(failure) };
    event({ type: "error", ...error });
    j.save("UNKNOWN", error);
    // publish(..., true) projects only the completed prefix. Re-read the
    // committed bytes so later mutations cannot alter an earlier snapshot.
    j.put("head.json", JSON.stringify(j.head()));
    const { checkpoints } = replay(root);
    const prefix = framesOf({ checkpoints, json: (ref) => JSON.parse(load(root, ref).toString()) });
    const life = lifecycle({ plan: spec.plan, freeze: frozen.freeze }, j.workload, prefix);
    const meta = {
      sourceVersion: version,
      session: fault === "publication-session" ? { value: session } : j.absent,
      watermark: fault === "publication-watermark" ? watermark : j.absent,
      ...(fault === "publication-call" ? { call: { value: current[0].call.id } } : {}),
      ...(fault === "publication-kind" ? { kind: "runtime" as const } : {}),
    };
    j.step(i - 1);
    record("secretary.lifecycle", fault === "lifecycle" ? { ...life, cuts: ["forged"] } : life, 1, meta);
    if (fault !== "missing-pages")
      record("secretary.pages", { version: "resource-pages-v2", views: [] }, 1, meta);
    j.step(i);
    if (fault === "late-tx") s.commit([]);
    if (fault === "late-cycle")
      s.commit([{ ...first.jobs[0], revision: first.jobs[0].revision + 1, next_attempt_at: now }]);
    if (fault === "late-wire") record("capture.request", wire[0].body, all.length + 1);
    if (fault === "duplicate-response") record("capture.response", Buffer.from("data: [DONE]"), 1);
    const { closed, store } = s.finish(blocked.task.task.id);
    if (fault === "orphan") {
      const data = Buffer.from("unreferenced fixture bytes");
      store.objects.push([sha(data), data.toString("base64")]);
    }
    if (fault === "workspace") closed.end.files = closed.end.files.filter((f) => !f.path.endsWith("/work"));
    if (fault === "cas")
      store.objects = store.objects.filter(([k]) => k !== first.block.payload.request_ref.sha256);
    record("secretary.native-store", store, 1, fault === "store-kind" ? { kind: "host" } : {});
    record("secretary.final-native", {
      owner,
      generation,
      domain,
      native: { ...first, at: fault === "rollback" ? when - 1 : when },
    });
    const process = {
      state: "STOPPED",
      graceful: true,
      acknowledged: true,
      forced: false,
      group: 101,
      errors: [],
    };
    record(
      "secretary.termination",
      {
        owner,
        generation,
        confirmed: true,
        graceful: true,
        quarantined: true,
        process,
        pg: { state: fault === "pg" ? "RUNNING" : "STOPPED" },
        tools: { state: "STOPPED" },
      },
      1,
      { kind: "runtime" },
    );
    record("secretary.native-closed", closed, 1,
      fault === "closed-task" ? { task: { value: blocked.task.task.id } } : {});
    const archive = host.archive();
    if (fault === "ledger") archive.pageDomain = h;
    record("secretary.final-ledger", archive);
    event({ type: "closed", name: "secretary-domain" });
    if (fault === "crossed") j.advanceClock(10);
    record("formal.endpoint-stopped", {
      domain,
      epoch: generation,
      secretaryPolicy: commitment(j, generation, [generation], 1),
      active: fault === "endpoint" ? 1 : 0,
      listening: false,
      tunnel: "ABSENT",
      calls: all.map((x) => ({ id: x.wire.id, complete: true })),
    });
    event({ type: "closed", name: "formal-endpoint" });
    event({ type: "exit", state: "FAILED" });
  }
  return sealJournal(root, j);
}
