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
import { authorizeCall, linkRequests } from "../../v3/secretary/budget.ts";
import type { Frame } from "../../v3/secretary/index.ts";
import type { Snapshot, SourceRequest } from "../../v3/secretary/observer.ts";
import type { First, Retry } from "../../v3/secretary/native.ts";
import { eligibility, unstopped } from "../../v3/secretary/opportunity.ts";
import { formalDigest, go } from "../contract.ts";
import type { verifyFormal } from "../journal.ts";
import { stoppedTunnel } from "../prokbot/recovery.ts";
import { preSend } from "../prokbot/evidence.ts";
import type { Schedule, Selected } from "../schedule/batch.ts";
import { routeEvidence } from "../schedule/route.ts";
import { feedbackScope, nativeEvidence } from "../secretary/native-store.ts";
import {
  checkCaptureProof,
  emptyPolicy,
  type Span,
} from "../secretary/capture-proof.ts";
import type { WorkStep } from "../schedule/workload.ts";
import { framesOf, lifecycle } from "../secretary/lifecycle.ts";
import { quotaFailure, type FormalWire } from "../transport.ts";
import {
  auditCall,
  evidence,
  stockExclusion,
  type wireAudit,
} from "./audit.ts";
import {
  reconstructedWrite,
  replayNative,
  type NativeAudit,
} from "../secretary/native-proof.ts";
import { pairPolicy } from "../../v3/pair.ts";
import { usableInput } from "../../v3/config.ts";
import {
  reportedStage,
  termination,
  unscoped,
  type StageEvidence,
} from "./feedback.ts";
import { checkBackoff, checkLaunch, recoveredBlocks } from "./recovery.ts";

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
  nativeWrites: number | null;
  nativeEvidence: boolean | null;
  operationChecks: {
    kind: "operation" | "authorization";
    ordinal: number;
    idDigest: string | null;
    issues: string[];
  }[];
  nativeStops: {
    ordinal: number;
    active: number | null;
    unresolved: number | null;
    issues: string[];
  }[];
  feedback?: ReturnType<typeof termination>;
  retryEvidence:
    | (StageEvidence & {
        step: number;
        eligibility: "UNVERIFIED" | "REFUSED" | "PASSED" | "NOT_APPLICABLE";
        outcome:
          | "MISSING"
          | "CONFLICT"
          | "INELIGIBLE"
          | "WAIT_REFUSED"
          | "LAUNCH_REFUSED"
          | "FEEDBACK_BLOCKED"
          | "STILL_BLOCKED";
        reason: string | null;
        notProduced: string[];
      })
    | null;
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
type Prefix = Pick<
  Verified,
  | "frozen"
  | "timeline"
  | "refs"
  | "load"
  | "json"
  | "starts"
  | "cursor"
  | "failure"
  | "head"
  | "pending"
  | "state"
>;
function archive(v: Prefix) {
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
function epochs(v: Prefix, a: Archive, receipts: number, closing = false) {
  const spans: Span[] = [];
  let start = 0;
  const { spec } = v.frozen;
  const domain = spec.bindings.domain;
  const adapter = spec.plan.arm + "-domain";
  let epoch = 0,
    endpoint = false,
    target = false,
    started = false,
    beforeBoot = 0,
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
      // replay() already checks recovery head, domain, cursor, owners,
      // pending work, checkpoint evidence and freeze. Secretary additionally
      // requires an actual PAUSED exit, never an ACTIVE recovery gap.
      const prior = v.timeline[index - 1]?.entry;
      if (epoch && spec.plan.arm === "secretary")
        check(
          prior?.type === "exit" && prior.state === "PAUSED",
          "FORMAL_CAPTURE_PAUSE",
        );
      start = index;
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
    if (e.type === "checkpoint" && spec.plan.arm === "secretary")
      check(endpoint && !closed && e.key, "FORMAL_CAPTURE_SCOPE");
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
      if (spec.plan.arm === "secretary" && r.source.startsWith("secretary."))
        check(endpoint && !closed, "FORMAL_CAPTURE_SCOPE");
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
        if (spec.plan.arm === "secretary") {
          check(
            r.kind === "host" && r.sourceVersion === "formal-v1",
            "FORMAL_CAPTURE_SCOPE",
          );
          check(
            typeof f.secretaryPolicy === "string" &&
              Object.keys(f).length === 7,
            "FORMAL_CAPTURE_POLICY",
          );
          if (started)
            spans.push({ epoch, start, end: index, policy: f.secretaryPolicy });
          else {
            // A stop can precede open, even repeatedly. Only an exact
            // no-domain prefix is valid, never an empty later capture.
            check(
              !opens &&
                index === start + 2 &&
                r.sequence === 1 &&
                r.phase === spec.actions[0].phase &&
                unscoped(r) &&
                equal(f.calls, []) &&
                !pending &&
                !calls.length &&
                spec.plan.lifecyclePolicy === pairPolicy &&
                spec.bindings.evidence === nativeEvidence &&
                f.secretaryPolicy === emptyPolicy(v.frozen, epoch),
              "FORMAL_ISOLATION_PREBOOT",
            );
            beforeBoot++;
          }
        }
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
        // ProkBot's existing single first preboot pause remains unchanged.
        check(
          (spec.plan.arm === "secretary" ||
            (spec.plan.arm === "prokbot" && epoch === 1)) &&
            index === start + 4 &&
            e.state === "PAUSED" &&
            !pending &&
            !calls.length,
          "FORMAL_ISOLATION_PREBOOT",
        );
        if (spec.plan.arm === "prokbot") beforeBoot++;
      }
    }
  }
  const tail = v.timeline.at(-1)?.entry;
  check(
    epoch === v.starts &&
      epoch > 0 &&
      !endpoint &&
      !target &&
      opens === stops &&
      (opens > 0 ||
        (spec.plan.arm === "secretary" &&
          !v.cursor &&
          (closing || v.state === "PAUSED"))) &&
      opens + beforeBoot === epoch &&
      unsent === a.refs("capture.unsent").length &&
      errors === Number(!!v.failure) &&
      (closing
        ? tail?.type === "closed" &&
          tail.name === "formal-endpoint" &&
          closed &&
          (started || v.timeline.length === start + 4)
        : tail?.type === "exit") &&
      pending === v.pending &&
      v.timeline.length === v.head.count &&
      receipts === a.refs("capture.receipt").length,
    "FORMAL_ISOLATION_EPOCH",
  );
  return spans;
}

export function checkSecretaryPrefix(
  v: Prefix,
  steps: WorkStep[],
  wires: FormalWire[],
  closing: boolean,
) {
  const tail = v.timeline.at(-1)?.entry;
  check(
    closing
      ? v.state === "ACTIVE"
      : v.state === "PAUSED" &&
          tail?.type === "exit" &&
          tail.state === "PAUSED",
    "FORMAL_CAPTURE_PAUSE",
  );
  const a = archive(v);
  const spans = epochs(v, a, wires.length, closing);
  if (!v.cursor) {
    check(
      !spans.length && !wires.length && v.refs.length === v.starts,
      "FORMAL_ISOLATION_PREBOOT",
    );
    return;
  }
  checkCaptureProof(v, spans, steps, wires, a.read);
  secretary(v, a);
  secretaryCalls(v, a, wires);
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

type RetryEvidence = NonNullable<Isolation["retryEvidence"]>;
type NativeRow = {
  first: First;
  at: number;
  owner: string;
  generation: number;
  input: SourceRequest;
};

function matchNative(
  native: First,
  snapshot: Snapshot,
  owner: string,
  instance: string,
) {
  const { identity, cursor, core } = snapshot;
  const { watermark } = core.overview;
  check(
    owner &&
      instance &&
      native.session &&
      owner === identity.data_domain_id &&
      owner === identity.owner_id &&
      instance === identity.instance_id &&
      native.session === identity.session_id &&
      core.overview.session_id === native.session &&
      native.state === identity.state &&
      native.state === core.overview.session.state &&
      native.sequence === cursor.sequence &&
      native.digest === cursor.digest &&
      cursor.owner === owner &&
      /^[a-f0-9]{64}$/.test(native.digest) &&
      Number.isSafeInteger(native.sequence) &&
      native.sequence >= 0 &&
      Number.isSafeInteger(native.epoch) &&
      native.epoch >= 1 &&
      watermark.journal_sequence === String(native.sequence) &&
      watermark.journal_digest === native.digest &&
      watermark.owner_epoch === String(native.epoch) &&
      core.overview.call_count === core.calls.length &&
      equal(JSON.parse(Buffer.from(cursor.token, "base64url").toString()), {
        owner_id: owner,
        sequence: native.sequence,
        digest: native.digest,
      }),
    "FORMAL_ISOLATION_NATIVE_DRIFT",
  );
  const unique = (ids: string[]) =>
    Array.isArray(ids) &&
    ids.every((id) => typeof id === "string" && !!id) &&
    new Set(ids).size === ids.length;
  const unresolved = snapshot.operations
    .filter(
      (o) =>
        unstopped(o) ||
        o.effect === "UNKNOWN" ||
        ["RESULT_UNKNOWN", "DISPATCHED"].includes(o.state),
    )
    .map((o) => o.id);
  const active = core.calls
    .filter((c) => c.state === "IN_FLIGHT")
    .map((c) => c.id);
  check(
    unique(native.active) &&
      unique(native.unresolved) &&
      unique(core.calls.map((c) => c.id)) &&
      unique(snapshot.operations.map((o) => o.id)) &&
      equal([...native.active].sort(), active.sort()) &&
      equal([...native.unresolved].sort(), unresolved.sort()),
    "FORMAL_ISOLATION_NATIVE_INVENTORY",
  );
}

function position(v: Verified, ref: EvidenceRef) {
  return v.timeline.findIndex(
    (b) => b.entry.type === "evidence" && b.entry.ref === ref,
  );
}

// A missing member alone never proves that the adapter refused a retry.
// Require the exact prefix written by recoverBlocked and the corresponding
// first error and UNKNOWN checkpoint. No wall-clock or worker calls here.
function capacityBoundary(
  v: Verified,
  a: Archive,
  t: Traffic,
  selected: Selected,
  detail: RetryEvidence,
) {
  const step = v.cursor + 1;
  const { plan, actions, route, bindings } = v.frozen.spec;
  const action = actions[v.cursor];
  const request = selected.workload.steps[v.cursor];
  const checkpoint = v.actions.get(action.key);
  const code = "FORMAL_SECRETARY_CAPACITY_BLOCKED";
  const member = (name: string) => {
    const refs = a.refs("secretary." + name, step);
    if (!refs.length) {
      detail.outcome = "MISSING";
      throw Error(
        "FORMAL_ISOLATION_MISSING_" + name.toUpperCase().replaceAll("-", "_"),
      );
    }
    check(
      refs.length === 1 &&
        refs[0].sourceVersion === "core-v4" &&
        refs[0].phase === action.phase &&
        checkpoint?.evidence.some((r) => equal(r, refs[0])),
      "FORMAL_ISOLATION_MEMBER_CONFLICT",
    );
    return refs[0];
  };
  check(
    v.pinned &&
      plan.lifecyclePolicy === pairPolicy &&
      bindings.domain === selected.row.domain &&
      equal(selected.spec, v.frozen.spec) &&
      v.state === "FAILED" &&
      v.seal.result === "INCOMPLETE" &&
      !v.seal.recovery &&
      v.pending === action.key &&
      request.action === "deliver" &&
      checkpoint?.dispatch === "UNKNOWN" &&
      equal(v.failure, { type: "error", reason: code, digest: sha(code) }) &&
      equal(v.json(checkpoint.state), { reason: code, digest: sha(code) }) &&
      v.timeline.filter((b) => b.entry.type === "error").length === 1,
    "FORMAL_ISOLATION_FIRST_ERROR",
  );
  const blockRef = member("block");
  const frameRef = member("block-frame");
  const firstRef = member("native-first");
  const deliveryRef = member("delivery");
  const failureRef = member("recovery-failure");
  const block = a.read(blockRef);
  const frame = a.read<Frame>(frameRef);
  const { first, at, generation, owner, input } = a.read<NativeRow>(firstRef);
  const delivery = a.read(deliveryRef);
  const failure = a.read(failureRef);
  const boot = a.last("secretary.boot");
  const start = position(v, blockRef);
  const end = position(v, failureRef);
  const before = v.refs.slice(0, v.refs.indexOf(blockRef));
  const snapshotRef = before.findLast((r) => r.source === "secretary.snapshot");
  const prior = frame.snapshot;
  const native = first.block;
  const budget = native?.payload.request_budget;
  const role = plan.profile.roles[0];
  const snapshots = a
    .refs("secretary.snapshot", step)
    .filter((r) => position(v, r) > position(v, deliveryRef));
  check(
    start >= 0 &&
      position(v, frameRef) === start + 1 &&
      position(v, firstRef) === start + 2 &&
      end > start + 2 &&
      v.timeline[end + 1]?.entry === v.failure &&
      v.timeline[end + 2]?.entry.type === "checkpoint" &&
      !v.timeline
        .slice(end + 3)
        .some(
          ({ entry: e }) =>
            e.type === "wire" ||
            e.type === "checkpoint" ||
            e.type === "open" ||
            e.type === "start" ||
            (e.type === "evidence" &&
              ![
                "secretary.lifecycle",
                "secretary.pages",
                "secretary.answer",
                "secretary.mechanism-snapshot",
                "formal.observation",
                "secretary.native-store",
                "secretary.native-closed",
                "secretary.native-error",
                "secretary.final-native",
                "secretary.termination",
                "secretary.final-ledger",
                "formal.endpoint-stopped",
              ].includes(e.ref.source)),
        ) &&
      !a.refs("secretary.recovery", step).length &&
      !a.refs("formal.route", step).length &&
      v.refs.filter((r) => r.source === "secretary.recovery-failure").length ===
        1 &&
      a.refs("secretary.boot").length === generation &&
      before.includes(a.refs("secretary.boot").at(-1)!) &&
      boot.owner === owner &&
      boot.generation === generation &&
      frame.generation === generation &&
      frame.sequence === step &&
      frame.phase === action.phase &&
      frame.run === plan.run &&
      frame.freeze === v.frozen.freeze &&
      prior &&
      snapshotRef &&
      snapshotRef.sequence === step &&
      snapshotRef.phase === action.phase &&
      snapshotRef.sourceVersion === "core-v4" &&
      equal(a.read(snapshotRef), prior) &&
      snapshotRef === snapshots[0] &&
      before.includes(deliveryRef) &&
      before.indexOf(deliveryRef) >
        before.indexOf(a.refs("secretary.boot").at(-1)!) &&
      [deliveryRef, failureRef].every((r) =>
        equal(r.session, { value: first.session }),
      ) &&
      equal(frame.watermark, { value: prior.cursor }) &&
      [snapshotRef, blockRef, frameRef, firstRef].every(
        (r) =>
          equal(r.watermark, frame.watermark) &&
          equal(r.session, { value: first.session }),
      ) &&
      equal(delivery.delivery, request.delivery) &&
      equal(delivery.input, input) &&
      input.inputId &&
      input.request &&
      equal(input, {
        request: input.request,
        inputId: input.inputId,
        source: request.delivery.id,
        sequence: request.delivery.sequence,
        ...mapRoute("secretary", request.delivery),
      }) &&
      !frame.issues.some(
        (x) => x === "WIRE_PENDING" || x.startsWith("UNBOUND_HOST_EFFECT"),
      ) &&
      equal(block, {
        state: first.state,
        delivery: input.source,
        watermark: frame.watermark,
        evidence: frame.evidence,
      }) &&
      first.state === "CAPACITY_BLOCKED" &&
      Number.isSafeInteger(at) &&
      native &&
      native.id &&
      Array.isArray(first.jobs) &&
      Number.isSafeInteger(first.prefix) &&
      first.prefix >= 0 &&
      /^[a-f0-9]{64}$/.test(native.payload.request_ref?.sha256 ?? "") &&
      Number.isSafeInteger(native.sequence) &&
      native.sequence > 0 &&
      native.sequence <= Number(prior.core.overview.watermark.event_sequence) &&
      Date.parse(native.at) <= at &&
      at <= Date.parse(firstRef.at) &&
      native.payload.sent === false &&
      native.payload.purpose === "MAIN" &&
      native.payload.loop_id,
    "FORMAL_ISOLATION_BLOCK",
  );
  matchNative(first, prior, owner, boot.instance);
  check(
    budget &&
      budget.role === "main" &&
      role.role === "main" &&
      budget.effective_context_window === role.effectiveWindow &&
      budget.safety_margin_tokens === role.safetyTokens &&
      budget.tool_reserve_tokens === role.toolReserve &&
      budget.requested_output_tokens === role.generation?.requestOutputTokens &&
      Number.isSafeInteger(budget.effective_output_tokens) &&
      budget.effective_output_tokens > 0 &&
      budget.effective_output_tokens <= budget.requested_output_tokens &&
      budget.usable_input_tokens ===
        usableInput(role, budget.effective_output_tokens) &&
      Number.isSafeInteger(budget.estimated_tokens) &&
      budget.estimated_tokens > budget.usable_input_tokens &&
      budget.occupancy ===
        budget.estimated_tokens / budget.usable_input_tokens &&
      budget.count_method === "utf8_bytes_upper_estimate_v1" &&
      budget.count_source &&
      budget.deployment_limit_verified === true,
    "FORMAL_ISOLATION_BLOCK_BUDGET",
  );
  const priorWires = t.wires.filter((w) => before.includes(w.receipt!));
  const completed = prior.core.calls.filter(
    (c) => c.state === "RESPONSE_SAVED",
  );
  const links = linkRequests(
    plan.profile,
    completed,
    priorWires,
    route.kind === "go" ? "WITHIN_PROVIDER" : "WITHIN_FIXTURE",
  );
  const reservations = v.timeline.filter(
    (b) => b.entry.type === "wire" && b.entry.status === "RESERVED",
  );
  check(
    !links.missing.length &&
      completed.length + first.active.length === prior.core.calls.length &&
      equal(
        frame.wire,
        priorWires.filter((w) => w.request!.sequence === step),
      ) &&
      t.wires.length === v.wire.size &&
      t.receipts.length === v.wire.size &&
      reservations.length === v.wire.size &&
      v.wire.size === a.refs("capture.request").length &&
      v.wire.size === a.refs("capture.response").length &&
      !a.refs("capture.unsent").length &&
      !a.refs("capture.interrupted").length &&
      !a.refs("capture.http-error").length &&
      !a.refs("capture.partial-response").length,
    "FORMAL_ISOLATION_RETRY_TRAFFIC",
  );
  const unchanged = () => {
    const reads = a
      .refs("secretary.final-native", step)
      .filter((r) => position(v, r) > end);
    if (!reads.length) detail.outcome = "MISSING";
    check(reads.length === 1, "FORMAL_ISOLATION_RETRY_STOP");
    const ref = a.read(reads[0]);
    const { at: last, ...observed } = ref.native;
    check(
      ref.owner === owner &&
        ref.generation === generation &&
        ref.domain === bindings.domain &&
        Number.isSafeInteger(last) &&
        last >= at &&
        equal(observed, first) &&
        priorWires.length === t.wires.length &&
        !v.timeline.slice(start).some((b) => b.entry.type === "wire") &&
        snapshots.length === 1 &&
        equal(failureRef.watermark, frame.watermark),
      "FORMAL_ISOLATION_RETRY_DRIFT",
    );
  };
  const waitRefs = a.refs("secretary.backoff", step);
  const timingRefs = a.refs("secretary.native-timing", step);
  const resultRefs = a.refs("secretary.native-result", step);
  const retryWaits = a
    .refs("secretary.wait", step)
    .filter((r) => a.read(r).command === "retry");

  return {
    v,
    a,
    t,
    detail,
    step,
    plan,
    prior,
    frame,
    first,
    input,
    boot,
    links,
    priorWires,
    member,
    start,
    end,
    at,
    blockRef,
    frameRef,
    firstRef,
    deliveryRef,
    failureRef,
    failure,
    owner,
    generation,
    delivery,
    waitRefs,
    retryWaits,
    timingRefs,
    resultRefs,
    unchanged,
    budget,
    before,
    snapshots,
    native,
  };
}
export type Capacity = ReturnType<typeof capacityBoundary>;

// The retry branch requires a still-pending original delivery. A handled
// delivery or a current Main wire can never acquire this authority.
function originalRetry(boundary: Capacity) {
  const {
    v,
    a,
    t,
    detail,
    step,
    plan,
    prior,
    frame,
    first,
    input,
    boot,
    priorWires,
    member,
    start,
    end,
    at,
    deliveryRef,
    failureRef,
    failure,
    generation,
    owner,
    waitRefs,
    retryWaits,
    timingRefs,
    resultRefs,
    unchanged,
    budget,
    before,
    snapshots,
    native,
  } = boundary;
  check(
    equal(frame.evidence, before.slice(before.indexOf(deliveryRef) + 1)) &&
      !frame.receipt &&
      first.backlog.filter(
        (row) =>
          row.id === input.inputId &&
          row.session_id === first.session &&
          row.producer === input.producer &&
          (row.state === "ACCEPTED" ||
            (row.state === "CLAIMED" &&
              row.loop_id === native.payload.loop_id)),
      ).length === 1,
    "FORMAL_ISOLATION_BLOCK",
  );
  const heldInput = first.backlog.find((row) => row.id === input.inputId)!;
  check(
    input.producer === "MASTER"
      ? prior.requests.filter(
          (x) =>
            x.receipt.request_id === input.request &&
            x.resources.filter(
              (y) =>
                y.type === "Input" &&
                y.id === heldInput.id &&
                y.state === heldInput.state,
            ).length === 1,
        ).length === 1
      : prior.messages.some(
          (m) =>
            m.source_kind === "system_input" &&
            m.persistence === "durable" &&
            m.text === input.text,
        ),
    "FORMAL_ISOLATION_BLOCK_INPUT",
  );
  check(
    !t.wires.some((w) => w.request!.sequence === step && w.role === "main"),
    "FORMAL_ISOLATION_RETRY_TRAFFIC",
  );
  const proved = (reason: string, digest = sha(reason)) =>
    equal(failure, {
      state: first.state,
      delivery: input.source,
      reason,
      digest,
    });
  const stop = (
    outcome: RetryEvidence["outcome"],
    reason: string,
    notProduced: string[],
  ): never => {
    detail.outcome = outcome;
    detail.reason = reason;
    detail.notProduced = notProduced;
    throw Error("FORMAL_ISOLATION_" + outcome);
  };
  let due;
  try {
    due = eligibility(first, prior, input);
  } catch (e) {
    check(
      e instanceof Error &&
        e.message === "S_NATIVE_UNKNOWN" &&
        (first.active.length || first.unresolved.length) &&
        proved(e.message) &&
        end === start + 3 &&
        !waitRefs.length &&
        !timingRefs.length &&
        !resultRefs.length &&
        !retryWaits.length,
      "FORMAL_ISOLATION_ELIGIBILITY_CONFLICT",
    );
    unchanged();
    detail.eligibility = "REFUSED";
    return stop("INELIGIBLE", e.message, [
      "backoff",
      "native-timing",
      "native-result",
    ]);
  }
  detail.eligibility = "PASSED";
  const deadline = Math.min(
    ...plan.opportunities.map((o) => Date.parse(o.deadline)),
  );
  if (
    !waitRefs.length &&
    (proved("S_NATIVE_EXPIRED") || proved("S_NATIVE_NO_START"))
  ) {
    check(
      end === start + 3 &&
        !timingRefs.length &&
        !resultRefs.length &&
        !retryWaits.length &&
        (proved("S_NATIVE_EXPIRED")
          ? due.due >= deadline
          : due.due < deadline && Date.parse(failureRef.at) > due.due + 5000),
      "FORMAL_ISOLATION_WAIT_CONFLICT",
    );
    unchanged();
    return stop("WAIT_REFUSED", failure.reason, [
      "backoff",
      "native-timing",
      "native-result",
    ]);
  }
  check(!proved("S_NATIVE_UNKNOWN"), "FORMAL_ISOLATION_ELIGIBILITY_CONFLICT");
  const backoff = member("backoff");
  const wait = a.read(backoff);
  check(
    position(v, backoff) === start + 3 &&
      equal(backoff.watermark, frame.watermark),
    "FORMAL_ISOLATION_RETRY_ORDER",
  );
  checkBackoff(wait, due, at, deadline);
  const timingRef = member("native-timing");
  const timing = a.read(timingRef);
  const retryWait = retryWaits.length === 1 ? a.read(retryWaits[0]) : null;
  check(
    retryWait &&
      retryWait.generation === generation &&
      retryWait.expired === false &&
      retryWait.from === first.sequence &&
      retryWait.through === first.sequence &&
      retryWait.cursorChanges === 0 &&
      position(v, retryWaits[0]) > position(v, backoff) &&
      position(v, retryWaits[0]) + 1 === position(v, timingRef) &&
      equal(timingRef.watermark, frame.watermark) &&
      position(v, timingRef) < end,
    "FORMAL_ISOLATION_RETRY_ORDER",
  );
  if (!resultRefs.length && timing.starts === 0) {
    check(
      proved("UNRESOLVED", sha("S_WORKER_retry_FAILED")) &&
        position(v, timingRef) + 1 === end &&
        retryWait.wireEvents === 0 &&
        position(v, backoff) + 1 === position(v, retryWaits[0]),
      "FORMAL_ISOLATION_LAUNCH_CONFLICT",
    );
    checkLaunch(timing, wait, due.due, deadline, null);
    unchanged();
    return stop("LAUNCH_REFUSED", failure.reason, ["native-result"]);
  }
  const resultRef = member("native-result");
  const next = a.read<Retry>(resultRef);
  const after = a.last<Snapshot>("secretary.snapshot", step);
  const launchMs = checkLaunch(timing, wait, due.due, deadline, next);
  check(
    launchMs !== null &&
      proved("S_NATIVE_STILL_BLOCKED") &&
      position(v, resultRef) === position(v, timingRef) + 1 &&
      equal(resultRef.watermark, frame.watermark) &&
      snapshots.length === 2 &&
      position(v, snapshots[1]) > position(v, resultRef) &&
      position(v, snapshots[1]) < end &&
      equal(snapshots[1].watermark, { value: after.cursor }) &&
      Date.parse(timingRef.at) >= next.finished &&
      equal(snapshots[1].session, { value: first.session }) &&
      equal(failureRef.watermark, { value: after.cursor }) &&
      after.cursor.sequence > first.sequence &&
      priorWires.length + 1 === t.wires.length &&
      t.wires.at(-1)?.request &&
      position(v, t.wires.at(-1)!.receipt!) < position(v, retryWaits[0]) &&
      v.refs.findIndex((r) => equal(t.wires.at(-1)!.request, r)) >
        v.refs.indexOf(backoff),
    "FORMAL_ISOLATION_RETRY_ORDER",
  );
  matchNative(next.after, after, owner, boot.instance);
  const b = budget;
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
  detail.outcome = "STILL_BLOCKED";
  detail.reason = failure.reason;
  return {
    launchMs,
    state: job.state,
    sent: false as const,
    prefix: due.prefix,
    estimate: b.estimated_tokens,
    usable: b.usable_input_tokens,
    lastInput: held[0].state,
  };
}

// A confirmed endpoint stop before open has no worker, native stop or ledger.
function secretaryDomains(v: Prefix) {
  return v.timeline.filter(
    ({ entry: e }) => e.type === "open" && e.name === "secretary-domain",
  ).length;
}

function secretary(v: Prefix, a: Archive) {
  const { plan } = v.frozen.spec;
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
      a.refs("secretary.termination").length === secretaryDomains(v),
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
  }
  check(
    a.last("secretary.boot").instance === last.identity.instance_id &&
      last.core.calls.every((c) => c.state === "RESPONSE_SAVED"),
    "FORMAL_ISOLATION_CORE_CALLS",
  );
}

// Even when an active call independently blocks shutdown, the already
// completed transport must still match all held and saved native slots.
function secretaryCalls(v: Prefix, a: Archive, wires: FormalWire[]) {
  const { plan, route } = v.frozen.spec;
  const last = a.last<Snapshot>("secretary.snapshot");
  const savedCalls = last.core.calls.filter(
    (c) => c.state === "RESPONSE_SAVED",
  );
  check(
    wires.length === a.refs("secretary.call").length &&
      wires.length === savedCalls.length,
    "FORMAL_ISOLATION_CORE_CALLS",
  );
  const { links, missing } = linkRequests(
    plan.profile,
    savedCalls,
    wires,
    route.kind === "go" ? "WITHIN_PROVIDER" : "WITHIN_FIXTURE",
  );
  check(
    !missing.length && links.length === wires.length,
    "FORMAL_ISOLATION_CORE_LINKS",
  );
  const saved = a.refs("secretary.call").map((r) => a.read(r));
  const held = [
    ...a.refs("secretary.request-memory"),
    ...a.refs("secretary.request-budget"),
  ].map((r) => a.read(r));
  check(held.length === wires.length, "FORMAL_ISOLATION_CORE_HELD");
  for (const w of wires) {
    const l = links.find((x) => x.seq === w.seq)!;
    const h = held.filter((x) => x.seq === w.seq);
    const c = saved.filter((x) => x.link.seq === w.seq);
    check(h.length === 1 && c.length === 1, "FORMAL_ISOLATION_CORE_SLOT");
    const id = authorizeCall(
      plan.profile,
      h[0].call,
      inspectRequest("secretary", w.seq, w.body),
    );
    check(
      id === l.callId &&
        w.requestKey === sha(id) &&
        h[0].digest === w.jsonSha256 &&
        c[0].call.id === id &&
        c[0].call.state === "RESPONSE_SAVED" &&
        c[0].call.request_evidence?.reference?.content_version ===
          w.jsonSha256 &&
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
}

// Check every shutdown separately. A failed eligibility check has no
// native-result. In that case only the unchanged native-first can bind the
// failed step to the last read. Never borrow a result from a previous step.
function finalNative(
  v: Verified,
  a: Archive,
  result: Isolation,
  requireProof: Require,
) {
  const stops = a.refs("secretary.termination");
  const reads = a.refs("secretary.final-native");
  const domains = secretaryDomains(v);
  requireProof("FINAL_NATIVE", () =>
    check(
      stops.length === reads.length && stops.length === domains,
      "FORMAL_ISOLATION_NATIVE_MISSING",
    ),
  );
  for (let i = 0; i < Math.max(stops.length, reads.length, domains); i++) {
    const entry: Isolation["nativeStops"][number] = {
      ordinal: i + 1,
      active: null,
      unresolved: null,
      issues: [],
    };
    result.nativeStops.push(entry);
    const begin = result.blockers.length;
    const verify = (fn: () => void) => requireProof("FINAL_NATIVE", fn);
    verify(() => {
      const r = reads[i];
      check(r && stops[i], "FORMAL_ISOLATION_NATIVE_MISSING");
      const data = a.read(r);
      const { at, ...native } = data.native as First & { at: number };
      entry.active = Array.isArray(native.active) ? native.active.length : null;
      entry.unresolved = Array.isArray(native.unresolved)
        ? native.unresolved.length
        : null;
      verify(() =>
        check(
          entry.active === 0 && entry.unresolved === 0,
          "FORMAL_ISOLATION_NATIVE_STOP",
        ),
      );
      const stop = a.read(stops[i]);
      const prefix = v.refs.slice(0, v.refs.indexOf(r));
      const previous = prefix.findLast(
        (x) => x.source === "secretary.snapshot",
      );
      const boot = prefix.findLast((x) => x.source === "secretary.boot");
      check(
        boot && previous && prefix.indexOf(boot) < prefix.indexOf(previous),
        "FORMAL_ISOLATION_NATIVE_MISSING",
      );
      const b = a.read(boot);
      const s = a.read<Snapshot>(previous);
      verify(() =>
        check(
          position(v, stops[i]) === position(v, r) + 1 &&
            stops[i].sequence === r.sequence &&
            stops[i].phase === r.phase &&
            data.generation === stop.generation &&
            data.generation === b.generation &&
            data.owner === stop.owner &&
            data.owner === b.owner &&
            data.domain === v.frozen.spec.bindings.domain &&
            stop.quarantined === (!!v.failure && i === stops.length - 1) &&
            stop.confirmed === true &&
            stop.graceful === true &&
            stop.process?.state === "STOPPED" &&
            stop.process?.group === b.group &&
            stop.process?.acknowledged === true &&
            stop.process?.forced === false &&
            stop.pg?.state === "STOPPED" &&
            stop.tools?.state === "STOPPED",
          "FORMAL_ISOLATION_NATIVE_TERMINATION",
        ),
      );
      verify(() => {
        check(
          Number.isSafeInteger(at) &&
            at <= Date.parse(r.at) &&
            [r, stops[i], previous].every(
              (x) =>
                x.sourceVersion === "core-v4" &&
                equal(x.watermark, { value: s.cursor }) &&
                equal(x.session, { value: native.session }),
            ),
          "FORMAL_ISOLATION_NATIVE_DRIFT",
        );
        matchNative(native, s, data.owner, b.instance);
      });
      verify(() => {
        check(!s.operations.some(unstopped), "FORMAL_ISOLATION_NATIVE_PROCESS");
      });
      if (v.failure && i === stops.length - 1) {
        const step = v.cursor + 1;
        const first = a.one<NativeRow>("secretary.native-first", step);
        const records = a.refs("secretary.native-result", step);
        const next = records.length
          ? a.one<Retry>("secretary.native-result", step)
          : null;
        check(
          r.sequence === step &&
            previous.sequence === step &&
            r.phase === v.frozen.spec.actions[step - 1].phase &&
            first.generation === data.generation &&
            first.owner === data.owner &&
            at >= (next ? next.finished : first.at) &&
            equal(native, next ? next.after : first.first),
          "FORMAL_ISOLATION_NATIVE_DRIFT",
        );
      }
    });
    entry.issues = result.blockers
      .slice(begin)
      .map((b) => b.slice("FINAL_NATIVE/".length));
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
        !v.refs
          .slice(idx, v.refs.indexOf(record))
          .some(
            (x) =>
              x.source === "prokbot.resume" || x.source === "prokbot.restart",
          ) &&
        v.refs.indexOf(record) <
          v.refs.findIndex((x) => equal(x, w.response)) &&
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
    retryEvidence: null,
    nativeStops: [],
    nativeWrites: null,
    nativeEvidence: v.frozen.spec.plan.arm === "secretary" ? false : null,
    operationChecks: [],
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
    let t: Traffic = { wires: [], receipts: [], stock: false };
    requireProof("TRAFFIC", () => {
      t = traffic(v, a, result, requireProof);
    });
    requireProof("SCOPE", () => {
      check(
        v.pinned &&
          spec.plan.lifecyclePolicy === pairPolicy &&
          s.manifest.version === pairPolicy &&
          s.manifest.conditions.evidence === spec.bindings.evidence &&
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
    requireProof("EPOCHS", () => {
      const spans = epochs(v, a, t.receipts.length);
      if (arm === "secretary")
        checkCaptureProof(v, spans, selected.workload.steps, t.wires, a.read);
    });
    requireProof("ACTIONS", () => actions(v, a, selected, t, result));
    let candidate: Capacity | undefined;
    let native: NativeAudit | undefined;
    if (arm === "secretary") {
      requireProof("NATIVE", () => secretary(v, a));
      let slots = false;
      requireProof("NATIVE", () => {
        secretaryCalls(v, a, t.wires);
        slots = true;
      });
      // Always audit earlier successful blocks, even if this step has no retry.
      requireProof("RECOVERY", () => {
        const step = v.cursor + 1;
        if (v.failure)
          check(
            !v.refs.some(
              (r) => r.sequence > step && r.source.startsWith("secretary."),
            ),
            "FORMAL_RECOVERY_ORPHAN",
          );
        recoveredBlocks(
          v.failure
            ? { ...v, refs: v.refs.filter((r) => r.sequence < step) }
            : v,
          result.calls,
        );
      });
      if (v.failure) {
        const detail: RetryEvidence = {
          step: v.cursor + 1,
          eligibility: "UNVERIFIED",
          outcome: "CONFLICT",
          reason: null,
          notProduced: [],
        };
        result.retryEvidence = detail;
        requireProof("RETRY", () => {
          const stage = reportedStage(v, detail.step);
          if (stage) Object.assign(detail, stage, { proof: "CONFLICT" });
          check(slots, "FORMAL_ISOLATION_RETRY_TRAFFIC");
          const b = capacityBoundary(v, a, t, selected, detail);
          if (
            b.frame.receipt ||
            "feedback" in a.read(b.firstRef) ||
            "version" in b.failure ||
            t.wires.some(
              (w) => w.request!.sequence === detail.step && w.role === "main",
            ) ||
            b.prior.requests.some(
              (x) =>
                x.receipt.request_id === b.input.request &&
                x.resources.some(
                  (y) =>
                    y.type === "Input" &&
                    y.id === b.input.inputId &&
                    y.state === "HANDLED",
                ),
            )
          ) {
            detail.proof = "CONFLICT";
            candidate = b;
          } else result.retry = originalRetry(b);
        });
        if (detail.stage && detail.outcome === "MISSING")
          detail.proof = "MISSING";
      }
      finalNative(v, a, result, requireProof);
      requireProof("EFFECTS", () => {
        check(v.pinned, "NATIVE_PIN");
        native = replayNative(v, t.wires);
        if (!slots) native.issues.push("NATIVE_TASK_WIRE");
        result.nativeWrites = slots ? native.nativeWrites : null;
        result.nativeEvidence = native.complete;
        check(!native.issues.length, native.issues[0]);
      });
      requireProof("EFFECTS", () => {
        const snapshot = a.last<Snapshot>("secretary.snapshot");
        const ledger = a
          .refs(v.failure ? "secretary.final-ledger" : "secretary.ledger")
          .at(-1);
        operationChecks(snapshot, ledger, result.operationChecks, native);
      });
    } else requireProof("NATIVE", () => prokbot(v, a, t));
    requireProof("EFFECTS", () => {
      result.effects = effects(v, a, t, selected);
    });
    if (candidate) {
      const b = candidate;
      requireProof("FEEDBACK", () => {
        check(native?.complete, "FEEDBACK_NATIVE");
        const verified = termination(b, s, native);
        if (result.blockers.length) return;
        result.feedback = verified;
        Object.assign(b.detail, {
          proof: "COMPLETE",
          eligibility: "NOT_APPLICABLE",
          outcome: "FEEDBACK_BLOCKED",
          notProduced: [
            "backoff",
            "wait:retry",
            "native-timing",
            "native-result",
            "recovery",
            "formal.route",
          ],
        });
        // Only a proven failed Secretary deliver in the explicitly reviewed
        // strict W freeze can leave an independent, unsent diagnostic P slot.
        if (
          spec.plan.arm !== "secretary" ||
          spec.track !== "private" ||
          spec.purpose !== "window" ||
          spec.plan.lifecyclePolicy !== feedbackScope.version ||
          spec.plan.windowVersion !== feedbackScope.workload ||
          spec.windowPolicy !== feedbackScope.windowPolicy ||
          spec.plan.profile.roles.some(
            (r) => r.effectiveWindow !== feedbackScope.window,
          ) ||
          spec.bindings.evidence !== nativeEvidence ||
          s.manifest.diagnostic ||
          s.manifest.purpose !== "window" ||
          s.manifest.version !== feedbackScope.version ||
          s.manifest.windowVersion !== feedbackScope.workload ||
          s.manifest.conditions.windowPolicy !== feedbackScope.windowPolicy
        )
          result.blockers.push("FEEDBACK/POLICY_BLOCKED");
      });
    }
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
      refs.length === (source === "secretary.ledger" ? secretaryDomains(v) : 1),
    "FORMAL_ISOLATION_LEDGER",
  );
  if (arm === "secretary") {
    const snapshots = a.refs("secretary.snapshot");
    const observations = a.refs("secretary.effects");
    check(
      snapshots.length === observations.length &&
        snapshots.every(
          (s, i) =>
            s.sequence === observations[i].sequence &&
            s.phase === observations[i].phase &&
            v.refs.indexOf(observations[i]) < v.refs.indexOf(s) &&
            (!i ||
              v.refs.indexOf(snapshots[i - 1]) <
                v.refs.indexOf(observations[i])),
        ),
      "FORMAL_ISOLATION_SNAPSHOT",
    );
  }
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
    approvals = s.authorizations.length;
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

// Native operations and approvals are independent of the simulated ledger.
// Keep both directions of WAIT_AUTH/PENDING. A missing ledger must not hide
// operation failures, and an earlier failed operation must not hide later ones.
export function operationChecks(
  snapshot: Snapshot,
  ledger: EvidenceRef | undefined,
  checks: Isolation["operationChecks"],
  native?: NativeAudit,
) {
  const { operations, authorizations } = snapshot;
  const add = (
    kind: "operation" | "authorization",
    ordinal: number,
    id: unknown,
  ) => {
    const issues: string[] = [];
    const idDigest = typeof id === "string" && id ? sha(id) : null;
    checks.push({ kind, ordinal, idDigest, issues });
    if (!idDigest) issues.push("MISSING_ID");
    if (!native) issues.push("MISSING_NATIVE_PROOF");
    return issues;
  };
  const ops = Array.isArray(operations) ? operations : [];
  const auths = Array.isArray(authorizations) ? authorizations : [];
  for (const [i, o] of ops.entries()) {
    const issues = add("operation", i + 1, o?.id);
    if (!o || !o.scope || !o.action?.action || !o.state || !o.effect)
      issues.push("MISSING_OPERATION");
    if (!o) continue;
    if (ops.filter((other) => other?.id === o.id).length !== 1)
      issues.push("DUPLICATE");
    if (unstopped(o)) issues.push("PROCESS_STOP");
    const proof = native?.operations.get(o.id);
    if (proof) issues.push(...proof.issues);
    if (
      o.state !== "WAIT_AUTH" &&
      o.effect === "NOT_APPLIED" &&
      o.action?.action !== "world.change" &&
      (o.action?.action !== "shell.run" ||
        o.state !== "FAILED" ||
        o.process_state !== "STOPPED" ||
        !o.receipt ||
        proof?.kind !== "shell")
    )
      issues.push("MISSING_NATIVE_NONSTART");
    if (
      o.action?.action === "shell.run" &&
      ["FAILED", "SUCCEEDED"].includes(o.state) &&
      o.effect !== "NOT_APPLIED"
    )
      issues.push("UNPROVEN_SHELL");
    if (o.state === "WAIT_AUTH") {
      if (o.effect !== "NOT_STARTED" || o.receipt !== null)
        issues.push("PENDING_EFFECT");
      if (
        !o.authorization_id ||
        auths.filter(
          (x) =>
            x?.state === "PENDING" &&
            x.operation_id === o.id &&
            x.id === o.authorization_id &&
            equal(x.scope, o.scope) &&
            equal(x.action, o.action) &&
            x.decision_id === null &&
            x.decided_at === null &&
            x.decided_by === null &&
            x.consumed_at === null &&
            (x.expires_at === null ||
              ((!ledger || Date.parse(x.expires_at) > Date.parse(ledger.at)) &&
                Number.isFinite(Date.parse(x.expires_at)) &&
                new Date(x.expires_at).toISOString() === x.expires_at)),
        ).length !== 1
      )
        issues.push("PENDING_AUTHORIZATION");
      if (!ledger) issues.push("MISSING_LEDGER_TIME");
    } else {
      if (
        !["CANCELLED", "SUCCEEDED", "FAILED"].includes(o.state) ||
        !["NOT_STARTED", "APPLIED", "NOT_APPLIED"].includes(o.effect ?? "")
      )
        issues.push("UNRESOLVED");
      if (["DISPATCHED", "RESULT_UNKNOWN"].includes(o.state) && !o.receipt)
        issues.push("MISSING_RECEIPT");
      if (o.effect === "APPLIED") {
        if (o.action?.action === "world.change") {
          if (
            !Array.isArray(snapshot.world?.details) ||
            !snapshot.world.details.some((d) => d?.operation?.id === o.id)
          )
            issues.push("MISSING_WORLD_DETAIL");
        } else if (
          o.action?.action !== "file.write" ||
          o.state !== "SUCCEEDED" ||
          o.action.expected_resource_revision !== "ABSENT" ||
          o.revision !== "3" ||
          o.rule_id !== "builtin:workspace-write" ||
          o.rule_revision !== "1" ||
          o.authorization_id !== null ||
          o.scope_id !== null ||
          o.process_state !== null ||
          o.retry_of !== null ||
          o.resolution !== null ||
          !o.receipt ||
          !ledger ||
          proof?.kind !== "write" ||
          proof.issues.length ||
          !reconstructedWrite(native, o)
        )
          issues.push("APPLIED_UNSUPPORTED");
      }
    }
  }
  for (const [i, x] of auths.entries()) {
    const issues = add("authorization", i + 1, x?.id);
    if (!x) continue;
    if (auths.filter((other) => other?.id === x.id).length !== 1)
      issues.push("DUPLICATE");
    if (!["PENDING", "REJECTED", "EXPIRED", "REVOKED"].includes(x.state))
      issues.push("AUTHORIZATION_STATE");
    if (
      ops.filter(
        (o) =>
          o &&
          o.id === x.operation_id &&
          (x.state !== "PENDING" ||
            (o.state === "WAIT_AUTH" && x.id === o.authorization_id)),
      ).length !== 1
    )
      issues.push("UNBOUND_AUTHORIZATION");
  }
  check(
    Array.isArray(operations) && Array.isArray(authorizations),
    "FORMAL_ISOLATION_OPERATION_MISSING",
  );
  check(
    checks.every((row) => !row.issues.length) &&
      (!native ||
        [...native.operations.keys()].every((id) =>
          ops.some((o) => o.id === id),
        )),
    "FORMAL_ISOLATION_OPERATION",
  );
}
