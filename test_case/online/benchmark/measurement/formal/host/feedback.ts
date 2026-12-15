/** Pure failed-frame audit. Append order, frame order and wire order are
 * distinct. The host cannot supply a retry, send or admission capability. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { EvidenceRef, Delivery } from "../../v3/contract.ts";
import type { Frame } from "../../v3/secretary/index.ts";
import type { SourceRequest } from "../../v3/secretary/observer.ts";
import {
  sourceEvidence,
  taskEvidence,
  worldEvidence,
} from "../../v3/secretary/evidence.ts";
import { formalDigest } from "../contract.ts";
import type { verifyFormal } from "../journal.ts";
import type { Schedule } from "../schedule/batch.ts";
import { routeEvidence } from "../schedule/route.ts";
import { publish } from "../secretary/witness.ts";
import { feedbackVersion, nativeEvidence } from "../secretary/native-store.ts";
import type { NativeAudit } from "../secretary/native-proof.ts";
import type { Capacity } from "./isolation.ts";

type Verified = ReturnType<typeof verifyFormal>;
const reasons = {
  GUARD: "FORMAL_SECRETARY_FEEDBACK_UNSTABLE",
  READ: "FORMAL_SECRETARY_FEEDBACK_READ_FAILED",
  VERIFY: "FORMAL_SECRETARY_FEEDBACK_DRIFT",
  RECORD: "FORMAL_SECRETARY_FEEDBACK_RECORD_FAILED",
  OBSERVED: "FORMAL_SECRETARY_FEEDBACK_OBSERVED",
} as const;
type Stage = keyof typeof reasons;
export type StageEvidence = {
  stage?: Stage;
  proof?: "MISSING" | "CONFLICT" | "COMPLETE";
};
// An adapter-stage report is descriptive only. Even an authenticated
// OBSERVED reason cannot prove anything about the native causal chain.
export function reportedStage(v: Verified, step: number) {
  const refs = v.refs.filter(
    (r) => r.sequence === step && r.source === "secretary.recovery-failure",
  );
  if (refs.length !== 1 || v.frozen.spec.bindings.evidence !== nativeEvidence)
    return;
  const { content } = refs[0];
  if (!("value" in content)) return;
  const body = v.json(content.value) as Record<string, unknown>;
  const stage = body?.stage as Stage;
  if (body?.version !== feedbackVersion || !Object.hasOwn(reasons, stage))
    return;
  const reason = reasons[stage];
  if (body.reason === reason && body.digest === sha(reason))
    return { stage, reason };
}
function index(v: Verified, r: EvidenceRef) {
  return v.timeline.findIndex(
    (b) => b.entry.type === "evidence" && equal(b.entry.ref, r),
  );
}

// H2 run.record defaults for every slot the publisher does not bind.
// Keep replay independent of the controller and its authorization module.
const unbound = {
  reason: "UNOBSERVED",
  detail: "No independent binding at collection",
};
function noIds(r: EvidenceRef) {
  return (
    equal(r.call, unbound) &&
    equal(r.task, unbound) &&
    equal(r.execution, unbound)
  );
}
export function unscoped(r: EvidenceRef) {
  return noIds(r) && equal(r.session, unbound) && equal(r.watermark, unbound);
}

function frameEvidence(b: Capacity) {
  const {
    v,
    a,
    step,
    prior,
    deliveryRef,
    frame,
    first,
    input,
    boot,
    links,
    priorWires,
    member,
    start,
  } = b;
  const { plan } = v.frozen.spec;
  const wires = priorWires.filter((w) => w.request!.sequence === step);
  const main = wires.filter((w) => w.role === "main");
  const delivered = index(v, deliveryRef);
  const snapshot = member("snapshot"),
    effects = member("effects"),
    assembly = member("assembly"),
    wait = member("wait");
  const current = a.read(effects);
  const previous = v.refs.findLast(
    (r) => r.source === "secretary.snapshot" && r.sequence < step,
  );
  const boundary = previous && a.read(previous).cursor;
  const waitData = a.read(wait);
  const reserved = v.timeline.findIndex(
    ({ entry: e }) =>
      e.type === "checkpoint" &&
      e.value.sequence === step &&
      e.value.dispatch === "RESERVED",
  );
  check(
    main.length &&
      frame.receipt &&
      input.producer === "MASTER" &&
      frame.status === "OBSERVED" &&
      !frame.received &&
      frame.schema === plan.schema &&
      frame.arm === plan.arm &&
      frame.sample === plan.sample &&
      frame.repeat === plan.repeat &&
      frame.generation === first.epoch &&
      equal(frame.budget, boot.budget) &&
      deliveryRef.kind === "delivery" &&
      previous &&
      wait.kind === "runtime" &&
      effects.kind === "host" &&
      snapshot.kind === "diagnostic" &&
      equal(wait.watermark, deliveryRef.watermark) &&
      equal(effects.watermark, deliveryRef.watermark) &&
      index(v, previous) < reserved &&
      equal(deliveryRef.watermark, { value: boundary }) &&
      waitData.command === "deliver" &&
      waitData.generation === first.epoch &&
      // Under pairPolicy the progress probe always returns the starting cursor.
      waitData.cursorChanges === 0 &&
      waitData.from === boundary.sequence &&
      waitData.through === boundary.sequence &&
      index(v, wait) === delivered - 1 &&
      index(v, effects) === delivered + 1 &&
      index(v, snapshot) === delivered + 2 &&
      index(v, assembly) === delivered + 3 &&
      equal(a.read(assembly), frame.assembly) &&
      equal(current, {
        effects: frame.effects,
        fixtureState: frame.fixtureState,
        resourceReads: frame.resourceReads,
      }),
    "FEEDBACK_FRAME",
  );
  const guards = [
    ...a.refs("secretary.request-memory", step),
    ...a.refs("secretary.request-budget", step),
  ].map((ref) => ({ ref, read: a.read(ref) }));
  const calls = a.refs("secretary.call", step);
  const common = (ref: EvidenceRef) =>
    ref.sequence === step &&
    ref.phase === frame.phase &&
    ref.sourceVersion === "core-v4" &&
    equal(ref.session, { value: first.session });
  check(
    guards.length === wires.length &&
      calls.length === wires.length &&
      start === delivered + 4 + wires.length &&
      [effects, snapshot, assembly, wait, deliveryRef].every(noIds) &&
      [effects, snapshot, assembly, wait, deliveryRef, ...calls].every(
        common,
      ) &&
      [assembly, ...calls].every(
        (r) => r.kind === "diagnostic" && equal(r.watermark, frame.watermark),
      ) &&
      v.timeline
        .slice(reserved + 1, delivered)
        .every(
          ({ entry: e }) =>
            e.type === "wire" ||
            (e.type === "evidence" &&
              e.ref.sequence === step &&
              [
                "secretary.request-memory",
                "secretary.request-budget",
                "capture.request",
                "capture.response",
                "capture.receipt",
                "secretary.tool",
                "formal.own-write",
                "secretary.wait",
              ].includes(e.ref.source)),
        ),
    "FEEDBACK_MEMBERS",
  );
  const ordered = wires.map((w, i) => {
    const matches = guards.filter((g) => g.read.seq === w.seq);
    check(matches.length === 1, "FEEDBACK_ORDER");
    const { read, ref } = matches[0];
    const call = prior.core.calls.find((c) => sha(c.id) === w.requestKey);
    check(call, "FEEDBACK_ORDER");
    const link = links.links.find((l) => l.seq === w.seq);
    const evidence = a.read(calls[i]);
    const ids = (id: string | null) =>
      id ? { value: id } : { reason: "NOT_APPLICABLE", detail: "No scoped ID" };
    const order = (status: string) =>
      v.timeline.findIndex(
        ({ entry: e }) =>
          e.type === "wire" && e.key === w.requestKey && e.status === status,
      );
    const positions = [
      reserved,
      index(v, w.request!),
      index(v, ref),
      order("RESERVED"),
      index(v, w.response!),
      order("COMPLETED"),
      index(v, w.receipt!),
      index(v, wait),
    ];
    check(
      common(ref) &&
        ref.kind === "diagnostic" &&
        ref.source ===
          (w.role === "main"
            ? "secretary.request-memory"
            : "secretary.request-budget") &&
        equal(ref.call, { value: call.id }) &&
        equal(ref.task, unbound) &&
        equal(ref.execution, unbound) &&
        equal(ref.watermark, { value: read.cursor }) &&
        positions.every((p, i) => p >= 0 && (!i || p > positions[i - 1])) &&
        index(v, calls[i]) === delivered + 4 + i &&
        equal(calls[i].call, { value: call.id }) &&
        equal(calls[i].task, ids(call.task_id)) &&
        equal(calls[i].execution, ids(call.execution_id)) &&
        equal(evidence, {
          call,
          link,
          request: w.request,
          tools: w.assistantToolCalls,
          effects: current.effects.filter(
            (e: { toolCallId: string }) =>
              e.toolCallId &&
              w.assistantToolCalls.some((t) => t.id === e.toolCallId),
          ),
        }),
      "FEEDBACK_ORDER",
    );
    return { ref, read };
  });
  const memories = ordered.filter(
    (g) => g.ref.source === "secretary.request-memory",
  );
  const requestMemory = memories.map(({ read }) => ({
    seq: read.seq,
    pages: read.memory,
  }));
  const inputs = a
    .refs("secretary.delivery")
    .map((r) => a.read(r).input as SourceRequest);
  const ids = new Set(ordered.map((g) => g.read.call.id));
  const facts = sourceEvidence(prior, inputs, priorWires, links.links);
  const receipt = {
    id: input.source,
    sequence: input.sequence,
    channel: input.channel,
    producer: input.producer,
    text: input.text,
    wire: main[0].body,
  };
  const route = routeEvidence(
    v,
    "secretary",
    step,
    b.delivery.delivery as Delivery,
    frame.receipt,
  );
  check(
    equal(frame.evidence, [
      effects,
      snapshot,
      ...memories.map((m) => m.ref),
      assembly,
      ...calls,
    ]) &&
      equal(frame.receipt, receipt) &&
      route.status === "BOUND" &&
      route.wireId === main[0].id &&
      equal(frame.core, {
        ...prior.core,
        requestMemory,
        links: links.links.map(({ seq, callId }) => ({ seq, callId })),
      }) &&
      equal(frame.tasks, prior.tasks) &&
      equal(
        frame.taskModes,
        taskEvidence(prior, plan, priorWires, links.links),
      ) &&
      equal(frame.world, prior.world) &&
      equal(
        frame.admissions,
        JSON.parse(JSON.stringify(worldEvidence(prior, priorWires))),
      ) &&
      equal(
        frame.messages,
        prior.messages.filter(
          (m) => m.role === "assistant" && m.call_id && ids.has(m.call_id),
        ),
      ) &&
      equal(frame.issues, [
        ...prior.issues,
        ...memories.flatMap((m) => m.read.issues),
      ]) &&
      Object.entries(facts).every(([key, value]) =>
        equal(frame[key as keyof Frame], value),
      ),
    "FEEDBACK_ASSEMBLY",
  );
  return { held: ordered.map((x) => x.read), main: main.map((w) => w.seq) };
}

// Replay the ordinary failed publication using a verifier instead of a
// writer. Every returned reference must already be in the sealed timeline.
function tail(b: Capacity, s: Schedule) {
  const { v, step, end, a } = b;
  const { spec, freeze } = v.frozen;
  let i = end + 3;
  const evidence = (source: string) => {
    const e = v.timeline[i++]?.entry;
    check(e?.type === "evidence" && e.ref.source === source, "FEEDBACK_TAIL");
    return e.ref;
  };
  publish(
    {
      frozen: { plan: spec.plan, freeze },
      spec,
      checkpoints: v.checkpoints,
      json: v.json,
      load: v.load,
      refs: v.refs.slice(0, v.refs.indexOf(b.failureRef) + 1),
      record(meta, value) {
        const r = evidence(meta.source);
        check(
          unscoped(r) &&
            r.sequence === meta.sequence &&
            r.phase === meta.phase &&
            r.sourceVersion === meta.sourceVersion &&
            r.kind === meta.kind &&
            equal(a.read(r), JSON.parse(JSON.stringify(value))),
          "FEEDBACK_PUBLICATION",
        );
        return r;
      },
    },
    s,
    true,
  );
  const store = evidence("secretary.native-store"),
    final = evidence("secretary.final-native"),
    stop = evidence("secretary.termination"),
    closed = evidence("secretary.native-closed"),
    ledger = evidence("secretary.final-ledger");
  check(
    equal(v.timeline[i++]?.entry, { type: "closed", name: "secretary-domain" }),
    "FEEDBACK_TAIL",
  );
  const endpoint = evidence("formal.endpoint-stopped");
  check(
    [store, final, stop, closed, ledger, endpoint].every(
      (r) => r.sequence === step && r.phase === b.frame.phase,
    ) &&
      [store, final, closed].every((r) => r.kind === "diagnostic") &&
      [store, final, stop, closed, ledger].every(noIds) &&
      unscoped(endpoint) &&
      stop.kind === "runtime" &&
      ledger.kind === "host" &&
      endpoint.kind === "host" &&
      endpoint.sourceVersion === "formal-v1" &&
      equal(v.timeline[i++]?.entry, {
        type: "closed",
        name: "formal-endpoint",
      }) &&
      equal(v.timeline[i++]?.entry, { type: "exit", state: "FAILED" }) &&
      i === v.timeline.length,
    "FEEDBACK_TAIL",
  );
  return {
    finalAt: a.read(final).native.at as number,
    terminationAt: Date.parse(stop.at),
    endpointStoppedAt: Date.parse(endpoint.at),
  };
}

export function termination(b: Capacity, s: Schedule, native: NativeAudit) {
  const {
    v,
    step,
    a,
    frame,
    boot,
    at,
    first,
    firstRef,
    blockRef,
    frameRef,
    deliveryRef,
    failureRef,
    failure,
    owner,
    generation,
    input,
    start,
    end,
  } = b;
  const { feedback } = a.read(firstRef);
  check(
    v.frozen.spec.bindings.evidence === nativeEvidence &&
      boot.timer === false &&
      feedback?.schedule &&
      end === start + 3 &&
      [blockRef, frameRef, firstRef, failureRef].every(noIds) &&
      blockRef.kind === "host" &&
      frameRef.kind === "diagnostic" &&
      firstRef.kind === "diagnostic" &&
      failureRef.kind === "host" &&
      equal(a.read(firstRef), {
        first,
        at,
        generation,
        owner,
        input,
        feedback,
      }) &&
      !first.active.length &&
      !first.unresolved.length &&
      !b.waitRefs.length &&
      !b.retryWaits.length &&
      !b.timingRefs.length &&
      !b.resultRefs.length,
    "FEEDBACK_SHAPE",
  );
  b.unchanged();
  const { held, main } = frameEvidence(b);
  const { finalAt, terminationAt, endpointStoppedAt } = tail(b, s);
  const { earliestDue, estimate, usable } = native.feedback({
    frame,
    first,
    input,
    feedback,
    held,
  });
  const reason = reasons.OBSERVED;
  check(
    equal(failure, {
      state: first.state,
      delivery: input.source,
      reason,
      digest: sha(reason),
      version: feedbackVersion,
      stage: "OBSERVED",
      refs: [deliveryRef, blockRef, frameRef, firstRef].map(formalDigest),
      observed: { main, receipt: true, input: "HANDLED" },
      causeDigest: null,
      schedule: { digest: formalDigest(feedback.schedule.rows), earliestDue },
      timer: false,
    }),
    "FEEDBACK_FAILURE",
  );
  check(
    Date.parse(frameRef.at) <= at &&
      at <= finalAt &&
      Date.parse(failureRef.at) <= finalAt &&
      finalAt <= terminationAt &&
      terminationAt <= endpointStoppedAt &&
      endpointStoppedAt < earliestDue &&
      v.timeline
        .slice(start)
        .every((e, i) => !i || v.timeline[start + i - 1].at <= e.at),
    "FEEDBACK_SHUTDOWN",
  );
  return {
    step,
    subject: "INTERNAL_FEEDBACK_MAIN" as const,
    sent: false as const,
    estimate,
    usable,
    shutdownTransactions: [] as number[],
    firstAt: at,
    finalAt,
    terminationAt,
    endpointStoppedAt,
    earliestDue,
  };
}
