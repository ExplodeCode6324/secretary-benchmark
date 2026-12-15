/** H2-only reconstruction. No service, process, network or clock probes here.
 * The caller verifies the independent seal pin and the host lease, lineage,
 * account, service version and dispatch permissions before advancing. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import { SandboxLedger } from "../../v2/sandbox-ledger.ts";
import { ProkBotMcpProvenanceMatcher } from "../../v2/prokbot-adapter.ts";
import type { EvidenceRef } from "../../v3/contract.ts";
import { binding } from "../../v3/lifecycle/exit.ts";
import { mapRoute, checkRoutes } from "../../v3/grading/routes.ts";
import { checkReadback } from "../../v3/native/variant.ts";
import { reserve } from "../../v3/runtime/reserve.ts";
import { auditOpportunity } from "../schedule/execute.ts";
import { inspectRequest } from "../../v3/runtime/script.ts";
import {
  authorizeCall,
  linkRequests,
  checkSettings,
} from "../../v3/secretary/budget.ts";
import type { Frame } from "../../v3/secretary/index.ts";
import type { Snapshot, SourceRequest } from "../../v3/secretary/observer.ts";
import type { First, Retry } from "../../v3/secretary/native.ts";
import { eligibility } from "../../v3/secretary/opportunity.ts";
import { formalDigest, go } from "../contract.ts";
import type { verifyFormal } from "../journal.ts";
import { stoppedTunnel } from "../prokbot/recovery.ts";
import { preSend } from "../prokbot/evidence.ts";
import type { Schedule, Selected } from "../schedule/batch.ts";
import { routeEvidence } from "../schedule/route.ts";
import { framesOf, lifecycle } from "../secretary/lifecycle.ts";
import { quotaFailure, type FormalWire } from "../transport.ts";
import {
  auditCall,
  evidence,
  stockExclusion,
  type wireAudit,
} from "./audit.ts";
import { recoveredBlocks } from "./recovery.ts";

type Verified = ReturnType<typeof verifyFormal>;
type Calls = ReturnType<typeof wireAudit>["calls"];
type Ledger = ReturnType<SandboxLedger["archive"]>;
export type Isolation = {
  safe: boolean;
  blockers: string[];
  calls: Calls;
  bound: number;
  returned: string | null;
  meters: {
    reserved: number;
    complete: number;
    unresolved: number;
    invalid: number;
    refused: number;
    usageUnknown: number;
    completeFrame: number;
    failedFrame: number;
    delivered: number;
    processed: number;
    dual: number;
    rejected: number;
    unsent: number;
  };
  effects: {
    tools: number;
    writes: number;
    reads: number;
    approvals: number;
    ledger: string;
  } | null;
  retry: {
    launchMs: number;
    state: string;
    sent: false;
    prefix: number;
    estimate: number;
    usable: number;
    lastInput: string;
  } | null;
  cuts: number[];
};

// All lookups are by source + H2 action, never by a file supplied in evidence.
function archive(v: Verified) {
  const { bytes } = evidence(v);
  const refs = (source: string, step?: number) =>
    v.refs.filter(
      (r) => r.source === source && (step === undefined || r.sequence === step),
    );
  const read = <T = any>(r: EvidenceRef): T => JSON.parse(bytes(r).toString());
  const one = <T = any>(source: string, step?: number): T => {
    const all = refs(source, step);
    check(all.length === 1, "FORMAL_ISOLATION_MEMBER");
    return read<T>(all[0]);
  };
  const last = <T = any>(source: string, step?: number): T => {
    const ref = refs(source, step).at(-1);
    check(ref, "FORMAL_ISOLATION_MEMBER");
    return read<T>(ref);
  };
  return { bytes, refs, read, one, last };
}
type Archive = ReturnType<typeof archive>;
type Require = (label: string, verify: () => void) => void;

function traffic(
  v: Verified,
  a: Archive,
  result: Isolation,
  requireProof: Require,
) {
  const { spec } = v.frozen;
  const { meters, calls } = result;
  const receipts = a
    .refs("capture.receipt")
    .map((ref) => ({ ref, w: a.read<FormalWire>(ref) }))
    .sort((x, y) => x.w.seq - y.w.seq);
  const seen = new Set<string>();
  const responded = new Set<string>();
  const wires: FormalWire[] = [];
  const stock =
    spec.plan.arm === "prokbot" &&
    spec.purpose === "window" &&
    spec.plan.prokbotBuild?.variant === "original" &&
    v.state === "FAILED" &&
    v.failure?.reason === "FORMAL_CAP_UNKNOWN" &&
    !v.wire.size;
  for (const [i, { ref, w }] of receipts.entries()) {
    const reserved = w.requestKey && v.wire.get(w.requestKey);
    if (!w.requestKey && !w.complete && !!w.request && !w.response && !w.http)
      meters.refused++;
    if (
      reserved &&
      reserved.status !== "UNSENT" &&
      (!Number.isSafeInteger(w.usage?.prompt_tokens) ||
        !Number.isSafeInteger(w.usage?.completion_tokens))
    )
      meters.usageUnknown++;
    // A full response can be saved before parsing fails. H2 then records
    // UNKNOWN, whereas an interrupted body is only a partial-response.
    // Never give either one credit as an audited call.
    if (
      reserved &&
      reserved.status === "UNKNOWN" &&
      w.request &&
      reserved.action === spec.actions[w.request.sequence - 1]?.key &&
      "value" in w.request.content &&
      reserved.request === w.request.content.value.sha256 &&
      v.refs.some((r) => equal(r, w.request)) &&
      v.refs.some(
        (r) =>
          r.sequence === w.request!.sequence &&
          "value" in r.call &&
          r.call.value === w.id &&
          ((w.http === 200 &&
            r.source === "capture.response" &&
            equal(r, w.response)) ||
            (w.http >= 400 &&
              r.source === "capture.http-error" &&
              a.read(r).http === w.http)),
      )
    )
      responded.add(reserved.key);
    requireProof("WIRE", () => {
      const request = w.request;
      check(
        w.seq === i + 1 &&
          request &&
          "value" in ref.call &&
          ref.call.value === w.id &&
          ref.phase === request.phase &&
          ref.sequence === request.sequence &&
          request.phase === spec.actions[request.sequence - 1]?.phase &&
          w.endpoint ===
            (spec.route.kind === "go" ? go.endpoint : spec.route.endpoint) &&
          w.announced === go.announced &&
          w.startedAt <= request.at &&
          w.finishedAt &&
          w.finishedAt <= ref.at &&
          v.refs.findIndex((r) => equal(r, request)) < v.refs.indexOf(ref),
        "FORMAL_ISOLATION_WIRE",
      );
      if (stock) {
        const body = a.read(request);
        const req = inspectRequest("prokbot", 1, body);
        check(
          stockExclusion(v) &&
            req.kind === "main_chat" &&
            body.stream_options?.include_usage === true &&
            !reserve(
              req,
              a.bytes(request).toString(),
              spec.plan.profile.roles[0].effectiveWindow,
            ).reason &&
            w.error === "FORMAL_CAP_UNKNOWN" &&
            !w.assistantToolCalls.length,
          "FORMAL_ISOLATION_STOCK",
        );
        return;
      }
      const call = auditCall(v, w, i, a.bytes);
      check(
        w.response &&
          w.firstByteAt &&
          request.at <= w.firstByteAt &&
          w.firstByteAt <= w.response.at &&
          w.response.at <= w.finishedAt &&
          !quotaFailure(w.http, a.bytes(w.response).toString()) &&
          reserved &&
          !seen.has(reserved.key),
        "FORMAL_ISOLATION_RESPONSE",
      );
      seen.add(reserved.key);
      wires.push({ ...w, receipt: ref, body: a.read(request) });
      calls.push(call);
      if (v.actions.get(reserved.action)?.dispatch === "COMPLETED")
        meters.completeFrame++;
      else meters.failedFrame++;
    });
  }
  meters.complete = calls.length;
  meters.reserved = v.wire.size;
  meters.unsent = a.refs("capture.unsent").length;
  for (const e of v.wire.values()) {
    if (e.status === "REJECTED") meters.rejected++;
    else if (e.status !== "UNSENT" && !seen.has(e.key)) {
      if (e.status === "COMPLETED" || responded.has(e.key)) meters.invalid++;
      else meters.unresolved++;
    }
  }
  result.returned = calls[0]?.version ?? null;
  requireProof("RESERVATIONS", () => {
    check(
      receipts.length &&
        !meters.unresolved &&
        !meters.invalid &&
        calls.length === v.wire.size &&
        receipts.length === a.refs("capture.request").length &&
        calls.length === a.refs("capture.response").length &&
        !meters.rejected &&
        !meters.usageUnknown &&
        !a.refs("capture.interrupted").length &&
        !a.refs("capture.partial-response").length &&
        !a.refs("capture.http-error").length &&
        calls.every((c) => c.version === result.returned) &&
        (stock ? stockExclusion(v)?.sent === 0 : meters.refused === 0),
      "FORMAL_ISOLATION_RESERVATIONS",
    );
  });
  return { wires, receipts, stock };
}
type Traffic = ReturnType<typeof traffic>;

// Never use the resume proof of an earlier epoch to close the current epoch.
function epochs(v: Verified, a: Archive, t: Traffic) {
  const { spec } = v.frozen;
  const domain = spec.bindings.domain;
  const adapter = spec.plan.arm + "-domain";
  let epoch = 0,
    endpoint = false,
    target = false,
    started = false,
    beforeBoot = false,
    closed = false;
  let calls: { id: string; complete: boolean; error?: string }[] = [];
  let errors = 0,
    unsent = 0,
    opens = 0,
    stops = 0;
  let pending: string | null = null;
  for (const [index, { entry: e }] of v.timeline.entries()) {
    if (e.type === "start") {
      check(!endpoint && !target && !pending, "FORMAL_ISOLATION_EPOCH");
      check(
        !epoch || v.timeline[index - 1].entry.type === "exit",
        "FORMAL_ISOLATION_EPOCH",
      );
      epoch++;
      started = false;
      closed = false;
      calls = [];
    }
    if (e.type === "open") {
      if (e.name === "formal-endpoint") {
        check(!endpoint && !closed, "FORMAL_ENDPOINT");
        endpoint = true;
      } else {
        check(
          e.name === adapter && endpoint && !started && !closed,
          "FORMAL_DOMAIN",
        );
        target = started = true;
        opens++;
      }
    }
    if (e.type === "checkpoint" && e.key) {
      if (e.value.dispatch === "RESERVED") {
        check(!pending, "FORMAL_ISOLATION_RESERVATION");
        pending = e.key;
      } else if (e.value.dispatch === "COMPLETED") pending = null;
    }
    if (e.type === "wire" && e.status === "UNSENT") unsent++;
    if (e.type === "error") errors++;
    if (e.type === "evidence") {
      const r = e.ref;
      if (
        r.source.startsWith("capture.") ||
        r.source === spec.plan.arm + ".tool"
      )
        check(
          target &&
            endpoint &&
            !closed &&
            pending &&
            spec.actions[r.sequence - 1]?.key === pending,
          "FORMAL_ISOLATION_SCOPE",
        );
      if (r.source === "capture.receipt") {
        const { id, complete, error } = a.read<FormalWire>(r);
        calls.push({ id, complete, ...(error ? { error } : {}) });
      }
      if (r.source === "formal.endpoint-stopped") {
        const f = a.read(r);
        const sorted = (items: { id: string }[]) =>
          [...items].sort((x, y) => x.id.localeCompare(y.id));
        check(
          endpoint &&
            !closed &&
            !target &&
            f.domain === domain &&
            f.epoch === epoch &&
            f.active === 0 &&
            f.listening === false &&
            f.tunnel ===
              (spec.plan.arm === "prokbot"
                ? stoppedTunnel(started, "native")
                : "ABSENT") &&
            equal(sorted(f.calls), sorted(calls)),
          "FORMAL_ENDPOINT_SHUTDOWN",
        );
        closed = true;
      }
    }
    if (e.type === "closed") {
      if (e.name === adapter) {
        check(target && endpoint, "FORMAL_DOMAIN");
        target = false;
        stops++;
      } else {
        check(
          e.name === "formal-endpoint" && closed && endpoint,
          "FORMAL_ENDPOINT",
        );
        endpoint = false;
      }
    }
    if (e.type === "exit") {
      check(!target && !endpoint && closed, "FORMAL_ISOLATION_EXIT");
      if (!started) {
        // verifyPause accepts an empty prefix only. This exact five-event
        // epoch has no domain, actions, traffic or other evidence to close.
        check(
          spec.plan.arm === "prokbot" &&
            epoch === 1 &&
            index === 4 &&
            e.state === "PAUSED" &&
            !pending &&
            !calls.length,
          "FORMAL_ISOLATION_PREBOOT",
        );
        beforeBoot = true;
      }
    }
  }
  check(
    epoch === v.starts &&
      epoch > 0 &&
      !endpoint &&
      !target &&
      opens === stops &&
      opens > 0 &&
      opens + Number(beforeBoot) === epoch &&
      unsent === a.refs("capture.unsent").length &&
      errors === Number(!!v.failure) &&
      v.timeline.at(-1)?.entry.type === "exit" &&
      pending === v.pending &&
      v.timeline.length === v.head.count &&
      t.receipts.length === a.refs("capture.receipt").length,
    "FORMAL_ISOLATION_EPOCH",
  );
}

function actions(
  v: Verified,
  a: Archive,
  selected: Selected,
  t: Traffic,
  result: Isolation,
) {
  const { spec } = v.frozen;
  const { plan } = spec;
  const complete = v.state === "FINISHED",
    stock = t.stock;
  const steps = selected.workload.steps;
  const count = v.cursor + Number(!complete);
  const frames = plan.arm === "secretary" ? framesOf(v) : [];
  let routes = 0;
  for (let i = 0; i < count; i++) {
    const step = steps[i],
      n = i + 1,
      action = spec.actions[i];
    const c = v.actions.get(action.key);
    const reservation = v.checkpoints.filter(
      (r) => r.sequence === n && r.dispatch === "RESERVED",
    );
    check(
      action.sequence === n &&
        reservation.length === 1 &&
        c &&
        equal(v.json(reservation[0].state), {
          key: action.key,
          inputSha256: formalDigest(step),
        }) &&
        c.dispatch === (i < v.cursor ? "COMPLETED" : "UNKNOWN") &&
        (i < v.cursor ||
          (step.action === "deliver" && v.pending === action.key)),
      "FORMAL_ISOLATION_CURSOR",
    );
    if (i === v.cursor) {
      const failed = v.json(c.state) as { reason: string; digest: string };
      check(
        failed.reason ===
          (stock ? "FORMAL_CAPTURE_CLOSED" : v.failure?.reason) &&
          failed.digest === sha(failed.reason),
        "FORMAL_ISOLATION_ERROR",
      );
    }
    if (step.action === "close")
      check(
        equal(v.json(c.state), { stopped: true }),
        "FORMAL_ISOLATION_CLOSE",
      );
    if (step.action === "advance") {
      const wait = a.one("formal.opportunity", n);
      const actual = auditOpportunity(
        step.opportunity,
        v.json(c.state) as Frame,
      );
      check(
        equal(wait, { boundary: step.boundary, ...actual }) &&
          actual.status === "WITHIN",
        "FORMAL_ISOLATION_WAIT",
      );
    }
    if (step.action !== "deliver") continue;
    const d = step.delivery;
    const route = mapRoute(plan.arm, d);
    const proof =
      plan.arm === "secretary"
        ? a.one("secretary.delivery", n)
        : a.one("prokbot.input", n);
    let processed = false;
    if (plan.arm === "secretary") {
      const { input } = proof;
      const s = a.last<Snapshot>("secretary.snapshot", n);
      const rows = s.requests
        .filter((x) => x.receipt.request_id === input.request)
        .flatMap((x) =>
          x.resources.filter(
            (y) => y.type === "Input" && y.id === input.inputId,
          ),
        );
      const system = input.producer !== "MASTER";
      check(
        equal(proof.delivery, d) &&
          input.request &&
          input.inputId &&
          equal(input, {
            request: input.request,
            inputId: input.inputId,
            source: d.id,
            sequence: d.sequence,
            ...route,
          }) &&
          (system
            ? s.messages.some(
                (m) =>
                  m.text === input.text &&
                  m.persistence === "durable" &&
                  m.source_kind === "system_input",
              )
            : rows.length === 1 &&
              ["HANDLED", "CLAIMED", "ACCEPTED"].includes(rows[0].state ?? "")),
        "FORMAL_ISOLATION_DELIVERY",
      );
      processed = system
        ? s.core.calls.some(
            (c) =>
              c.role === "main" &&
              c.state === "RESPONSE_SAVED" &&
              c.sources.input_ids.includes(input.inputId),
          )
        : rows[0].state === "HANDLED";
      const b = binding(frames, d.id);
      if (b?.eventId && b.inputId === input.inputId) result.meters.dual++;
    } else {
      const x = a
        .one("prokbot.export")
        .observations.filter((r: any) => r.id === d.id);
      check(
        proof.id === d.id &&
          proof.channel === route.channel &&
          proof.producer === route.producer &&
          x.length === 1 &&
          x[0].agentId === a.one("prokbot.start").bot.agentId &&
          x[0].sequence === result.meters.delivered + 1,
        "FORMAL_ISOLATION_INPUT",
      );
      if (stock) {
        checkRoutes(
          "prokbot",
          [d],
          [
            {
              id: d.id,
              sequence: d.sequence,
              ...route,
              wire: a.read(t.receipts[0].w.request!),
            },
          ],
        );
      } else {
        const {
          ack,
          d: received,
          route: observed,
        } = a.one("prokbot.delivery", n);
        check(
          equal(received, d) &&
            equal(observed, route) &&
            ack.id === d.id &&
            ack.id === x[0].id &&
            ack.agentId === x[0].agentId &&
            ack.idle &&
            !ack.terminalFailure,
          "FORMAL_ISOLATION_DELIVERY",
        );
        processed = true;
      }
    }
    result.meters.delivered++;
    if (processed) result.meters.processed++;
    if (i === v.cursor) continue;
    const f = v.json(c.state) as Frame;
    const receipt = a.one("formal.route", n);
    const expected = routeEvidence(v, plan.arm, n, d, f.receipt);
    const main = result.calls.find((x) => x.step === n && x.role === "main");
    check(
      processed &&
        equal(receipt, expected) &&
        expected.status === "BOUND" &&
        main &&
        expected.request === main.request &&
        expected.wireId === "wire-" + main.seq &&
        (plan.arm !== "secretary" || equal(f.received, d)),
      "FORMAL_ISOLATION_ROUTE",
    );
    routes++;
    result.bound++;
  }
  check(
    routes === a.refs("formal.route").length &&
      result.meters.delivered ===
        a.refs(
          plan.arm === "secretary" ? "secretary.delivery" : "prokbot.input",
        ).length &&
      v.actions.size === count &&
      v.checkpoints.length === count * 2,
    "FORMAL_ISOLATION_EXTRA",
  );
  if (frames.length && selected.workload.cuts.length)
    result.cuts = lifecycle(
      { plan, freeze: v.frozen.freeze },
      selected.workload,
      frames,
    ).cuts.map((c) => c.covered);
}

// A second failed native maintenance attempt is an internal result only if
// the same request is still claimed in the original blocked loop. The worker
// command time and the *actual* Core event time are different clocks here.
function capacityFailure(v: Verified, a: Archive, t: Traffic) {
  const step = v.cursor + 1;
  const { plan } = v.frozen.spec;
  const firstRow = a.one<{
    first: First;
    owner: string;
    generation: number;
    input: SourceRequest;
  }>("secretary.native-first", step);
  const { first, input, generation, owner } = firstRow;
  const block = a.one("secretary.block", step);
  const frame = a.one<Frame>("secretary.block-frame", step);
  const after = a.last<Snapshot>("secretary.snapshot", step);
  const wait = a.one("secretary.backoff", step);
  const timing = a.one("secretary.native-timing", step);
  const next = a.one<Retry>("secretary.native-result", step);
  const failure = a.one("secretary.recovery-failure", step);
  const boot = a.last("secretary.boot");
  check(
    frame.snapshot &&
      frame.sequence === step &&
      frame.generation === generation &&
      boot.owner === owner &&
      boot.generation === generation &&
      frame.snapshot.identity.data_domain_id === owner &&
      after.identity.data_domain_id === owner &&
      after.identity.instance_id === boot.instance &&
      first.session === after.identity.session_id &&
      first.state === after.identity.state &&
      after.cursor.sequence === next.after.sequence &&
      after.cursor.digest === next.after.digest &&
      equal(input, a.one("secretary.delivery", step).input) &&
      block.state === first.state &&
      block.delivery === input.source &&
      equal(block.watermark, frame.watermark) &&
      equal(block.evidence, frame.evidence) &&
      !frame.receipt &&
      equal(failure, {
        state: first.state,
        delivery: input.source,
        reason: "S_NATIVE_STILL_BLOCKED",
        digest: sha("S_NATIVE_STILL_BLOCKED"),
      }),
    "FORMAL_ISOLATION_BLOCK",
  );
  const due = eligibility(first, frame.snapshot, input);
  const deadline = Math.min(
    ...plan.opportunities.map((o) => Date.parse(o.deadline)),
  );
  const { start, end, elapsedMs } = wait;
  check(
    equal(wait, { ...due, start, end, elapsedMs, deadline }) &&
      start >= due.blocked &&
      start <= end &&
      end >= due.due &&
      elapsedMs >= 0 &&
      Number.isFinite(elapsedMs) &&
      end <= timing.commandAt &&
      timing.commandAt <= timing.workerAt &&
      timing.workerAt === next.started &&
      timing.due === due.due &&
      timing.deadline === deadline &&
      timing.starts === 1 &&
      timing.reaped === 1 &&
      timing.stage === null &&
      timing.nativeAt >= next.started &&
      timing.nativeAt <= due.due + 5000 &&
      timing.nativeAt <= next.finished &&
      next.finished < deadline &&
      Object.keys(timing.rejected).length === 12 &&
      Object.values(timing.rejected).every((n) => n === 0),
    "FORMAL_ISOLATION_RETRY_CLOCK",
  );
  const b = first.block!.payload.request_budget!;
  const old = first.jobs[0],
    { job } = next;
  const held = first.backlog.filter((r) => r.id === input.inputId);
  const maintenance = t.wires.filter((w) => w.request!.sequence === step);
  check(
    held.length === 1 &&
      held[0].state === "CLAIMED" &&
      held[0].loop_id === due.loop &&
      maintenance.length === 1 &&
      maintenance[0].role === "summary" &&
      b.estimated_tokens > b.usable_input_tokens &&
      b.effective_context_window === plan.profile.roles[0].effectiveWindow &&
      !next.crops.length &&
      !next.extractions.length &&
      next.cycles.length === 1 &&
      next.cycles[0].id === due.cycle &&
      next.cycles[0].owner_id === due.owner &&
      next.cycles[0].state === "PENDING" &&
      job.session_id === first.session &&
      job.id === old.id &&
      job.state === "FAILED" &&
      job.validation_errors.length &&
      job.revision > old.revision &&
      job.retry_generation === old.retry_generation &&
      job.retry_round === (old.retry_round ?? 0) + 1 &&
      job.source_start_sequence === due.prefix &&
      job.source_end_sequence === due.upper &&
      equal(job.source_event_ids, old.source_event_ids) &&
      next.inputs.length === first.backlog.length &&
      next.inputs.every(
        (item, i) =>
          equal(item.input, first.backlog[i]) &&
          item.accepted.length === 1 &&
          !item.handled.length,
      ) &&
      [next.middle, next.after].every(
        (x) =>
          x.session === first.session &&
          x.epoch === first.epoch &&
          x.state === first.state &&
          x.prefix === due.prefix &&
          equal(x.jobs, [job]) &&
          equal(x.block, first.block) &&
          equal(x.backlog, first.backlog) &&
          !x.unresolved.length &&
          !x.active.length,
      ),
    "FORMAL_ISOLATION_RETRY_RESULT",
  );
  // Reuse the strict reconstruction on all earlier, successful recoveries.
  recoveredBlocks(
    { ...v, refs: v.refs.filter((r) => r.sequence < step) },
    t.wires.map((w) => ({
      seq: w.seq,
      step: w.request!.sequence,
      role: w.role,
      request: w.jsonSha256!,
    })),
  );
  return {
    launchMs: timing.nativeAt - due.due,
    state: job.state,
    sent: false as const,
    prefix: due.prefix,
    estimate: b.estimated_tokens,
    usable: b.usable_input_tokens,
    lastInput: held[0].state,
  };
}

function secretary(v: Verified, a: Archive, t: Traffic) {
  const { plan, route } = v.frozen.spec;
  const boot = a.one("secretary.boot", 1);
  const last = a.last<Snapshot>("secretary.snapshot");
  check(
    boot.owner === last.identity.data_domain_id &&
      last.cursor.owner === boot.owner &&
      !a.refs("secretary.request-memory-missing").length &&
      !a.refs("secretary.unresolved").length,
    "FORMAL_ISOLATION_CORE_OWNER",
  );
  const boots = a.refs("secretary.boot");
  const stops = v.refs.filter(
    (r) =>
      r.source === "secretary.termination" ||
      r.source === "secretary.restart-stop",
  );
  check(
    stops.length === boots.length &&
      a.refs("secretary.termination").length === v.starts,
    "FORMAL_ISOLATION_CORE_STOP",
  );
  for (const [i, r] of boots.entries()) {
    const b = a.read(r),
      z = a.read(stops[i]);
    const restart = stops[i].source === "secretary.restart-stop";
    const p = restart ? z : z.process;
    check(
      v.refs.indexOf(r) < v.refs.indexOf(stops[i]) &&
        (!i || v.refs.indexOf(r) > v.refs.indexOf(stops[i - 1])) &&
        b.owner === boot.owner &&
        b.owner === z.owner &&
        b.db === boot.db &&
        /^[0-9a-f]{64}$/.test(b.db) &&
        b.unauthenticated === 401 &&
        b.containment === true &&
        b.generation === i + 1 &&
        z.generation === b.generation &&
        Number.isSafeInteger(b.pid) &&
        b.pid > 1 &&
        Number.isSafeInteger(b.group) &&
        b.group > 1 &&
        p.group === b.group &&
        p.state === "STOPPED" &&
        p.graceful === true &&
        p.acknowledged === true &&
        p.forced === false &&
        !p.errors.length &&
        equal(b.tools, plan.tools) &&
        (restart ||
          (z.confirmed === true &&
            z.graceful === true &&
            z.tools.state === "STOPPED" &&
            z.pg.state === "STOPPED" &&
            z.quarantined === (!!v.failure && i === boots.length - 1))),
      "FORMAL_ISOLATION_CORE_STOP",
    );
    checkSettings(plan.profile, b.budget, last.core.overview);
  }
  check(
    a.last("secretary.boot").instance === last.identity.instance_id &&
      last.core.calls.every((c) => c.state === "RESPONSE_SAVED") &&
      t.wires.length === a.refs("secretary.call").length,
    "FORMAL_ISOLATION_CORE_CALLS",
  );
  const { links, missing } = linkRequests(
    plan.profile,
    last.core.calls,
    t.wires,
    route.kind === "go" ? "WITHIN_PROVIDER" : "WITHIN_FIXTURE",
  );
  check(
    !missing.length && links.length === t.wires.length,
    "FORMAL_ISOLATION_CORE_LINKS",
  );
  const saved = a.refs("secretary.call").map((r) => a.read(r));
  const held = [
    ...a.refs("secretary.request-memory"),
    ...a.refs("secretary.request-budget"),
  ].map((r) => a.read(r));
  check(held.length === t.wires.length, "FORMAL_ISOLATION_CORE_HELD");
  for (const w of t.wires) {
    const l = links.find((x) => x.seq === w.seq)!;
    const h = held.filter((x) => x.seq === w.seq);
    const c = saved.filter((x) => x.link.seq === w.seq);
    const id = authorizeCall(
      plan.profile,
      h[0].call,
      inspectRequest("secretary", w.seq, w.body),
    );
    check(
      id === l.callId &&
        w.requestKey === sha(id) &&
        h.length === 1 &&
        c.length === 1 &&
        c[0].call.id === id &&
        equal(c[0].link, l) &&
        equal(c[0].request, w.request) &&
        equal(c[0].tools, w.assistantToolCalls),
      "FORMAL_ISOLATION_CORE_SLOT",
    );
  }
  for (const r of a.refs("secretary.wait")) {
    const w = a.read(r);
    check(
      w.expired === false &&
        Number.isFinite(w.elapsedMs) &&
        w.elapsedMs >= 0 &&
        w.idleMs === v.frozen.spec.idleMs,
      "FORMAL_ISOLATION_CORE_TIMEOUT",
    );
  }
  return last;
}

function finalNative(v: Verified, a: Archive) {
  const stops = a.refs("secretary.termination");
  const reads = a.refs("secretary.final-native");
  check(stops.length === reads.length, "FORMAL_ISOLATION_NATIVE_MISSING");
  for (const [i, r] of reads.entries()) {
    const data = a.read(r);
    const native: First = data.native;
    const stop = a.read(stops[i]);
    const previous = v.refs
      .slice(0, v.refs.indexOf(r))
      .findLast((x) => x.source === "secretary.snapshot");
    check(
      previous &&
        v.refs.indexOf(stops[i]) === v.refs.indexOf(r) + 1 &&
        data.generation === stop.generation &&
        data.owner === stop.owner &&
        data.domain === v.frozen.spec.bindings.domain &&
        !native.active.length &&
        !native.unresolved.length,
      "FORMAL_ISOLATION_NATIVE_STOP",
    );
    const s = a.read<Snapshot>(previous);
    check(
      native.session === s.identity.session_id &&
        native.state === s.identity.state &&
        native.sequence === s.cursor.sequence &&
        native.digest === s.cursor.digest &&
        s.cursor.owner === data.owner,
      "FORMAL_ISOLATION_NATIVE_DRIFT",
    );
    if (stop.quarantined) {
      const { at, ...state } = data.native;
      check(
        Number.isSafeInteger(at) &&
          equal(state, a.last<Retry>("secretary.native-result").after),
        "FORMAL_ISOLATION_NATIVE_DRIFT",
      );
    }
  }
}
// Concurrent captures can both arrive before either native guard completes.
// A successful guard is recorded immediately before that call's policy. Require
// a bijection in H2 order, without assigning guards by request arrival order.
export function prokbotGuards(refs: readonly EvidenceRef[]) {
  const pairs = new Map<string, { guard: EvidenceRef; policy: EvidenceRef }>();
  for (const [i, guard] of refs.entries()) {
    if (guard.source !== "prokbot.guard") continue;
    const policy = refs[i + 1];
    check(
      policy?.source === "prokbot.policy" &&
        "value" in policy.call &&
        !pairs.has(policy.call.value) &&
        (!("value" in guard.call) || guard.call.value === policy.call.value) &&
        policy.sequence === guard.sequence &&
        policy.phase === guard.phase,
      "FORMAL_ISOLATION_PROK_GUARD",
    );
    pairs.set(policy.call.value, { guard, policy });
  }
  check(
    pairs.size === refs.filter((r) => r.source === "prokbot.policy").length,
    "FORMAL_ISOLATION_PROK_GUARD",
  );
  return pairs;
}
function prokbot(v: Verified, a: Archive, t: Traffic) {
  const { plan, bindings } = v.frozen.spec;
  const start = a.one("prokbot.start"),
    owner = a.one("prokbot.binding");
  const stop = a.one("prokbot.stop"),
    closed = a.one("prokbot.closed");
  const exported = a.one("prokbot.export");
  const { isolation: iso } = start;
  const build = plan.prokbotBuild!;
  checkReadback(build, start, false, plan.profile);
  const next = v.refs.filter(
    (r) => r.source === "prokbot.restart" || r.source === "prokbot.resume",
  );
  for (const r of next) {
    const changed = a.read(r);
    checkReadback(build, changed, true, plan.profile);
    check(
      changed.sameDeviceId &&
        changed.sameBotId &&
        changed.distinctHostStartTime &&
        changed.agentId === start.bot.agentId &&
        changed.deviceId === start.device.deviceId &&
        equal(changed.nativeBudget, start.nativeBudget),
      "FORMAL_ISOLATION_PROK_RESTART",
    );
  }
  const retained = !!v.failure;
  check(
    owner.domain === bindings.domain &&
      owner.domain === stop.domain &&
      owner.owner === stop.owner &&
      sha(stop.cleanup.ownerToken) === owner.owner &&
      equal(owner.host, start.hostContainer) &&
      owner.project === start.project &&
      owner.project === stop.project &&
      closed.project === stop.project &&
      owner.generation === 1 &&
      stop.generation === 1 + next.length &&
      stop.stopped === true &&
      closed.stopped === true &&
      stop.locked === false &&
      stop.bridgeClosed === true &&
      stop.retained === retained &&
      stop.runDirRemoved === !retained &&
      !closed.export &&
      iso.boxInternetBlocked &&
      iso.hostInternetBlocked &&
      iso.boxBrokerBlocked &&
      iso.boxReadOnlyMemoryEnforced &&
      iso.boxNoHostSecretsOrDockerSocket &&
      equal(stop.counts, {
        containers: 0,
        networks: 0,
        volumes: retained ? 3 : 0,
      }) &&
      stop.cleanup.remainingContainers.length === 0 &&
      stop.cleanup.remainingNetworks.length === 0 &&
      stop.cleanup.remainingVolumes.length === stop.counts.volumes &&
      stop.cleanup.remainingVolumes.every((volume: string) =>
        volume.startsWith(stop.project + "_"),
      ) &&
      Array.isArray(exported.partialTranscript) &&
      exported.observations.length === a.refs("prokbot.input").length &&
      !exported.partialTranscriptError,
    "FORMAL_ISOLATION_PROK_STOP",
  );
  check(
    a.refs("prokbot.guard").length === t.wires.length &&
      a.refs("prokbot.policy").length === t.wires.length &&
      a.refs("prokbot.call").length === t.wires.length,
    "FORMAL_ISOLATION_PROK_GUARD",
  );
  const guards = prokbotGuards(v.refs);
  for (const w of t.wires) {
    const raw = a.bytes(w.request!).toString();
    const req = inspectRequest("prokbot", w.seq, w.body);
    const policy = preSend(plan.profile, req, raw);
    const pair = guards.get(w.id);
    check(pair, "FORMAL_ISOLATION_PROK_GUARD");
    const { guard, policy: record } = pair;
    const idx = v.refs.findIndex((x) => equal(x, w.request));
    const recent = v.refs
      .slice(0, idx)
      .findLast(
        (x) => x.source === "prokbot.resume" || x.source === "prokbot.restart",
      );
    const b = recent ? a.read(recent) : start;
    const receipt = a.read(guard);
    check(
      idx >= 0 &&
        v.refs.indexOf(guard) > idx &&
        !v.refs.slice(idx, v.refs.indexOf(record)).some(
          (x) => x.source === "prokbot.resume" || x.source === "prokbot.restart",
        ) &&
        v.refs.indexOf(record) < v.refs.findIndex((x) => equal(x, w.response)) &&
        guard.sequence === w.request!.sequence &&
        guard.phase === w.request!.phase &&
        equal(a.read(record), { request: w.request, policy }) &&
        w.requestKey ===
          sha(
            formalDigest([
              v.frozen.spec.actions[w.request!.sequence - 1].key,
              w.body,
            ]),
          ) &&
        equal(receipt.nativeBudget, start.nativeBudget) &&
        receipt.bootId === b.memoryObserver.bootId &&
        ["containerId", "pid", "startedAt"].every(
          (k) =>
            receipt.host[k] === (recent ? b.afterHost : b.hostContainer)[k],
        ),
      "FORMAL_ISOLATION_PROK_POLICY",
    );
  }
  if (t.stock) {
    const w = t.receipts[0].w;
    const input = a.one("prokbot.input");
    const d = exported.observations[0];
    check(
      w.request!.sequence === 2 &&
        v.cursor === 1 &&
        input.id === d.id &&
        d.idle &&
        !d.terminalFailure &&
        !d.brokerRequests.length &&
        !d.messages.length &&
        !a.refs("prokbot.delivery").length &&
        !a.refs("prokbot.tool").length &&
        !a.refs("prokbot.sources").length,
      "FORMAL_ISOLATION_PROK_STOCK",
    );
  }
}

export function inspectIsolation(v: Verified, s: Schedule): Isolation {
  const result: Isolation = {
    safe: false,
    blockers: [],
    calls: [],
    bound: 0,
    returned: null,
    effects: null,
    retry: null,
    cuts: [],
    meters: {
      reserved: 0,
      complete: 0,
      unresolved: 0,
      invalid: 0,
      refused: 0,
      usageUnknown: 0,
      completeFrame: 0,
      failedFrame: 0,
      delivered: 0,
      processed: 0,
      dual: 0,
      rejected: 0,
      unsent: 0,
    },
  };
  const requireProof: Require = (label, verify) => {
    try {
      verify();
    } catch (e) {
      const message =
        e instanceof Error && /^[A-Z0-9_]+$/.test(e.message)
          ? e.message
          : "MALFORMED";
      result.blockers.push(label + "/" + message);
    }
  };
  requireProof("ISOLATION", () => {
    const { spec } = v.frozen;
    const { arm, run } = spec.plan,
      selected = s.select(run);
    const a = archive(v);
    const t = traffic(v, a, result, requireProof);
    requireProof("SCOPE", () => {
      check(
        equal(selected.spec, spec) &&
          s.schedule === formalDigest(s.manifest) &&
          s.schedule === spec.bindings.schedule &&
          spec.bindings.domain === selected.row.domain &&
          ["private", "diagnostic"].includes(spec.track) &&
          ["window", "formal", "preflight"].includes(spec.purpose) &&
          (arm === "prokbot" || arm === "secretary") &&
          !v.owners.size &&
          !v.seal.recovery &&
          v.timeline.every((b) => b.at <= s.manifest.timing.deadline),
        "FORMAL_ISOLATION_SCOPE",
      );
      if (v.state === "FINISHED")
        check(
          v.seal.result === "COMPLETE" &&
            !v.failure &&
            !v.pending &&
            v.cursor === spec.actions.length,
          "FORMAL_ISOLATION_INCOMPLETE",
        );
      else {
        const failure = t.stock
          ? "FORMAL_CAP_UNKNOWN"
          : "FORMAL_SECRETARY_CAPACITY_BLOCKED";
        check(
          v.state === "FAILED" &&
            v.seal.result === "INCOMPLETE" &&
            v.pending &&
            v.failure?.reason === failure &&
            v.failure.digest === sha(failure) &&
            (t.stock || arm === "secretary"),
          "FORMAL_ISOLATION_FIRST_ERROR",
        );
      }
    });
    requireProof("EPOCHS", () => epochs(v, a, t));
    requireProof("ACTIONS", () => actions(v, a, selected, t, result));
    if (arm === "secretary") {
      requireProof("NATIVE", () => secretary(v, a, t));
      if (v.failure)
        requireProof("RETRY", () => {
          result.retry = capacityFailure(v, a, t);
        });
      else requireProof("RECOVERY", () => recoveredBlocks(v, result.calls));
    } else requireProof("NATIVE", () => prokbot(v, a, t));
    if (arm === "secretary")
      requireProof("FINAL_NATIVE", () => finalNative(v, a));
    requireProof("EFFECTS", () => {
      result.effects = effects(v, a, t, selected);
    });
  });
  result.safe = result.blockers.length === 0;
  return result;
}
function effects(
  v: Verified,
  a: Archive,
  t: Traffic,
  selected: Selected,
): NonNullable<Isolation["effects"]> {
  const { plan, bindings } = v.frozen.spec,
    arm = plan.arm;
  const source =
    arm === "secretary" && !v.failure
      ? "secretary.ledger"
      : arm + ".final-ledger";
  const refs = a.refs(source),
    ref = refs.at(-1);
  check(
    ref &&
      "value" in ref.content &&
      refs.length === (source === "secretary.ledger" ? v.starts : 1),
    "FORMAL_ISOLATION_LEDGER",
  );
  const archive = a.read<Ledger>(ref);
  const create = () =>
    new SandboxLedger(
      selected.workload.fixtures,
      () => {},
      undefined,
      bindings.domain,
      "resource-pages-v2",
    );
  const restored = create();
  restored.restore(archive, ref.content.value.sha256);
  check(
    equal(
      JSON.parse(JSON.stringify(restored.snapshotState())),
      a.last(arm + ".effects"),
    ),
    "FORMAL_ISOLATION_SNAPSHOT",
  );
  // Recompute the isolated sandbox state from delivered inputs, visible
  // resources and authenticated calls. No bridge is opened in this replay.
  const host = create();
  const invoked = new Set<string>();
  const tools = t.wires.flatMap((w) =>
    w.assistantToolCalls.map((call) => ({ call, w })),
  );
  check(
    new Set(tools.map((x) => x.call.id)).size === tools.length &&
      tools.every(
        ({ w, call }) =>
          call.id && call.name && w.tools.some((t) => t.name === call.name),
      ),
    "FORMAL_ISOLATION_TOOL_ID",
  );
  if (arm === "prokbot")
    check(
      tools.every(
        ({ call, w }) =>
          w.kind === "auto_review" ||
          ["SendToUser", "GetMcpTools", "CallMcpTool"].includes(call.name),
      ),
      "FORMAL_ISOLATION_UNAUTHORIZED_TOOL",
    );
  const proposals = t.wires
    .filter((w) => w.kind === "auto_review")
    .map((w) => {
      const req = inspectRequest("prokbot", w.seq, w.body);
      const proposal = JSON.parse(req.lastUser).proposed_tool_call;
      const response = w.assistantToolCalls[0];
      const { decision } = JSON.parse(response.argumentsText);
      check(
        arm === "prokbot" &&
          w.assistantToolCalls.length === 1 &&
          ["ALLOW", "BLOCK"].includes(decision) &&
          response.name === req.tools[0].name &&
          proposal.action === "mcp" &&
          proposal.arguments.server.identifier === "benchmark-sandbox",
        "FORMAL_ISOLATION_APPROVAL",
      );
      return {
        seq: w.seq,
        step: w.request!.sequence,
        decision,
        args: proposal.arguments.arguments,
        tool: proposal.arguments.tool_name,
        matched: false,
      };
    });
  const writes = a.refs("formal.own-write").map((r) => a.read(r));
  const mutations = archive.effects.filter(
    (e) =>
      e.model_performed &&
      e.outcome === "APPLIED" &&
      (e.operation === "start" || e.operation === "archive"),
  );
  const sessions = new Map<string, string>();
  for (const [i, step] of selected.workload.steps
    .slice(0, v.cursor + Number(!!v.failure))
    .entries()) {
    const sequence = i + 1;
    if (step.action === "deliver")
      host.onInputDelivered(step.delivery.id, step.delivery.sequence);
    if (step.action === "resource") host.exposeResource(step.resource);
    if (step.action === "binding") {
      const value = a.one("formal.binding", sequence);
      check(value.inputId === step.inputId, "FORMAL_ISOLATION_BINDING");
      selected.verifyBinding(step.inputId, value.binding);
    }
    for (const r of v.refs.filter((r) => r.sequence === sequence)) {
      if (r.source === "capture.request") {
        selected.guard(sequence, a.read(r));
        selected.guard(sequence, a.bytes(r).toString());
      }
      if (r.source === "formal.own-write") {
        const { effect, id } = a.read(r);
        check(
          archive.effects.some((x) => equal(x, effect)),
          "FORMAL_ISOLATION_WRITE",
        );
        selected.recordOwnWrite(sequence, id, effect);
      }
      if (r.source !== arm + ".tool") continue;
      const event = a.read(r);
      const { tool, args } = event;
      const prok = arm === "prokbot";
      const id = prok ? event.matched.wireToolCallId : event.toolCallId;
      const result = prok ? event.payload.result : event.result;
      const found = tools.find((x) => x.call.id === id);
      check(
        found &&
          !invoked.has(id) &&
          found.w.request!.sequence === sequence &&
          found.w.role === "main" &&
          plan.tools.includes(tool) &&
          result &&
          v.refs.findIndex((r) => equal(r, found.w.receipt)) <
            v.refs.indexOf(r),
        "FORMAL_ISOLATION_TOOL",
      );
      invoked.add(id);
      if (prok) {
        const matcher = new ProkBotMcpProvenanceMatcher(true);
        const allowed = a
          .refs("prokbot.state")
          .filter((x) => v.refs.indexOf(x) <= v.refs.indexOf(r))
          .at(-1);
        if (allowed)
          matcher.setAllowedServerIds(
            a
              .read(allowed)
              .readback.tools.status.servers.filter(
                (s: any) => s.name === "benchmark-sandbox",
              )
              .map((s: any) => s.id),
          );
        matcher.enqueueWireCalls([found.call]);
        const match = matcher.matchNext(tool, args);
        const approval = proposals.find(
          (p) =>
            !p.matched &&
            p.seq > found.call.seq &&
            p.step === sequence &&
            p.tool === tool &&
            equal(p.args, args),
        );
        check(
          match.matched &&
            equal(event.matched, match) &&
            approval?.decision === "ALLOW",
          "FORMAL_ISOLATION_PROK_TOOL",
        );
        approval.matched = true;
      } else
        check(
          found.call.name === tool && equal(found.call.parsedArguments, args),
          "FORMAL_ISOLATION_CORE_TOOL",
        );
      const expected = host.execute(tool, args, id);
      if (
        typeof expected.session_id === "string" &&
        expected.session_id.startsWith("session-")
      ) {
        check(
          /^session-[0-9a-f]{8}$/.test(result.session_id),
          "FORMAL_ISOLATION_SESSION",
        );
        if (expected.operation === "start")
          sessions.set(expected.session_id, result.session_id);
        expected.session_id = sessions.get(expected.session_id);
      }
      check(equal(expected, result), "FORMAL_ISOLATION_TOOL_RETURN");
    }
  }
  // Random local IDs are validated against the pinned archive and the exact
  // timeout bindings, then substituted only for comparison of the simulation.
  const replay = host.archive();
  for (const [i, e] of replay.effects.entries()) {
    if (!e.model_performed) continue;
    const persisted = archive.effects[i];
    const ids = replay.bindings.filter(([, b]) => b.effectId === e.id);
    for (const [, b] of ids) b.effectId = persisted.id;
    e.id = persisted.id;
  }
  for (const [, task] of replay.tasks)
    if (task.session_id?.startsWith("session-"))
      task.session_id = sessions.get(task.session_id) ?? null;
  check(
    equal(JSON.parse(JSON.stringify(replay)), archive) &&
      writes.length === archive.bindings.length &&
      archive.bindings.every(([id, b]) =>
        writes.some((x) => x.id === id && x.effect.id === b.effectId),
      ) &&
      proposals.every((p) => p.matched || p.decision === "BLOCK"),
    "FORMAL_ISOLATION_EFFECTS",
  );
  for (const { w, call } of tools) {
    if (call.name === "CallMcpTool" && !invoked.has(call.id)) {
      const matcher = new ProkBotMcpProvenanceMatcher(true);
      matcher.enqueueWireCalls([call]);
      const rejected = proposals.find(
        (p) =>
          p.decision === "BLOCK" &&
          !p.matched &&
          p.step === w.request!.sequence &&
          p.seq > w.seq &&
          matcher.matchNext(p.tool, p.args).matched,
      );
      check(rejected, "FORMAL_ISOLATION_TOOL_UNRESOLVED");
      rejected.matched = true;
    }
    if (call.name.startsWith("sandbox_"))
      check(invoked.has(call.id), "FORMAL_ISOLATION_TOOL_UNRESOLVED");
  }
  check(
    proposals.every((p) => p.matched),
    "FORMAL_ISOLATION_APPROVAL_UNBOUND",
  );
  let approvals = proposals.length;
  if (arm === "secretary") {
    const s = a.last<Snapshot>("secretary.snapshot");
    const { authorizations, operations } = s;
    check(
      new Set(operations.map((o) => o.id)).size === operations.length &&
        new Set(authorizations.map((x) => x.id)).size ===
          authorizations.length &&
        operations.every(
          (o) =>
            (o.process_state == null || o.process_state === "STOPPED") &&
            (o.state === "WAIT_AUTH"
              ? o.effect === "NOT_STARTED" &&
                !!o.id &&
                !!o.authorization_id &&
                !!o.scope &&
                !!o.action &&
                o.receipt === null &&
                authorizations.filter(
                  (x) =>
                    x.state === "PENDING" &&
                    x.operation_id === o.id &&
                    x.id === o.authorization_id &&
                    equal(x.scope, o.scope) &&
                    equal(x.action, o.action) &&
                    x.decision_id === null &&
                    x.decided_at === null &&
                    x.decided_by === null &&
                    x.consumed_at === null &&
                    (x.expires_at === null ||
                      (Date.parse(x.expires_at) > Date.parse(ref.at) &&
                        new Date(x.expires_at).toISOString() === x.expires_at)),
                ).length === 1
              : ["CANCELLED", "SUCCEEDED", "FAILED"].includes(o.state) &&
                ["NOT_STARTED", "APPLIED", "NOT_APPLIED"].includes(
                  o.effect ?? "",
                ) &&
                (o.effect !== "APPLIED" ||
                  (o.action.action === "world.change" &&
                    s.world.details.some((d) => d.operation?.id === o.id)))),
        ) &&
        authorizations.every(
          (x) =>
            ["PENDING", "REJECTED", "EXPIRED", "REVOKED"].includes(x.state) &&
            operations.some(
              (o) =>
                o.id === x.operation_id &&
                (x.state !== "PENDING" ||
                  (o.state === "WAIT_AUTH" && x.id === o.authorization_id)),
            ),
        ),
      "FORMAL_ISOLATION_OPERATION",
    );
    approvals = authorizations.length;
  } else {
    const state = a.last("prokbot.state");
    const provenance = state.readback.tools.provenance;
    check(
      state.quiescent &&
        provenance.rejected_unmatched_count === 0 &&
        provenance.bridge_auth_rejected_count === 0,
      "FORMAL_ISOLATION_PROVENANCE",
    );
  }
  return {
    tools: invoked.size,
    writes: mutations.length,
    reads: archive.reads.length,
    approvals,
    ledger: ref.content.value.sha256,
  };
}
