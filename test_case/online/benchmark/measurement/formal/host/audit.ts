import { recoveredBlocks } from "./recovery.ts";
import { resident } from "./sizing.ts";
import { cyclesAt } from "../../v3/lifecycle/maintenance.ts";
import { windowVersion } from "../../v3/pair.ts";
import { windowExit } from "./exit.ts";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import { extractAssistantToolCallsFromResponseText } from "../../v2/wire-forwarder.ts";
import type { Effect } from "../../v2/contract.ts";
import type { EvidenceRef } from "../../v3/contract.ts";
import { inspectRequest, outputCap } from "../../v3/runtime/script.ts";
import { category } from "../../v3/runtime/reserve.ts";
import { formalDigest, go } from "../contract.ts";
import { formalRoot, type verifyFormal } from "../journal.ts";
import { parseObject, parseResponse, checkCommon, workload } from "../wire.ts";
import type { FormalWire } from "../transport.ts";
import {
  secretaryEvidence,
  framesOf,
  lifecycle,
} from "../secretary/lifecycle.ts";
import { replayProkbot } from "../prokbot/observations.ts";
import { auditProkbotMemory } from "../prokbot/audit.ts";
import type { Schedule } from "../schedule/batch.ts";
import { serviceVersion } from "./work.ts";

type Verified = ReturnType<typeof verifyFormal>;
export function evidence(v: Pick<Verified, "refs" | "load">) {
  const members = new Set(v.refs.map(formalDigest));
  const bytes = (ref: EvidenceRef) => {
    check(
      "value" in ref.content && members.has(formalDigest(ref)),
      "FORMAL_HOST_BLOB",
    );
    return v.load(ref.content.value);
  };
  function rows<T>(source: string): T[] {
    return v.refs
      .filter((r) => r.source === source)
      .map((r) => JSON.parse(bytes(r).toString()));
  }
  return { bytes, rows };
}
/** A stock exclusion requires the native request, a missing cap and proof
 * that the rejected bytes never acquired an upstream reservation. */
export function stockExclusion(v: Verified) {
  const { plan } = v.frozen.spec;
  check(
    plan.arm === "prokbot" &&
      plan.prokbotBuild?.variant === "original" &&
      v.frozen.spec.purpose === "window",
    "FORMAL_STOCK_SCOPE",
  );
  if (v.seal.result === "COMPLETE") return null;
  const { bytes, rows } = evidence(v);
  const receipts = rows<FormalWire>("capture.receipt");
  const failed = receipts.filter((r) => !r.complete);
  const r = failed[0];
  check(
    v.failure?.reason === "FORMAL_CAP_UNKNOWN" &&
      failed.length === 1 &&
      r?.error === "FORMAL_CAP_UNKNOWN" &&
      !r.requestKey &&
      !r.response &&
      !r.http &&
      r.request &&
      v.state === "FAILED" &&
      !v.owners.size &&
      v.wire.size === 0 &&
      receipts.length === 1 &&
      r.seq === 1 &&
      r.id === "wire-1" &&
      r.request.source === "capture.request" &&
      "value" in r.request.call &&
      r.request.call.value === r.id &&
      v.refs.filter((ref) => ref.source === "capture.request").length === 1 &&
      !v.refs.some((ref) =>
        [
          "capture.response",
          "capture.partial-response",
          "capture.http-error",
          "capture.interrupted",
          "capture.unsent",
        ].includes(ref.source),
      ),
    "FORMAL_STOCK_UNRESOLVED",
  );
  const raw = bytes(r.request);
  const body = parseObject(raw.toString());
  checkCommon(body);
  const request = inspectRequest("prokbot", r.seq, body);
  try {
    workload(v.frozen.spec, r.seq, body);
    throw Error("FORMAL_STOCK_CAP");
  } catch (error) {
    check(
      error instanceof Error && error.message === "FORMAL_CAP_UNKNOWN",
      "FORMAL_STOCK_CAP",
    );
  }
  check(
    outputCap(body) === null &&
      !("max_output_tokens" in body) &&
      ![...v.wire.values()].some((w) => w.request === sha(raw)) &&
      r.jsonSha256 === sha(JSON.stringify(body)) &&
      r.requestedModel === go.model &&
      r.channel === "target" &&
      category(request) !== "unknown",
    "FORMAL_STOCK_CAP",
  );
  return {
    window: plan.profile.roles[0].effectiveWindow,
    reason: "FORMAL_CAP_UNKNOWN",
    evidence: v.digest,
    request: sha(raw),
    kind: category(request),
    sent: v.wire.size,
  };
}
/** A bad final request does not erase earlier completed reservations. */
export function auditCall(
  v: Pick<Verified, "refs" | "load" | "frozen" | "wire">,
  w: FormalWire,
  i: number,
  bytes = evidence(v).bytes,
) {
  const { spec } = v.frozen,
    { plan, route } = spec;
  check(
    w.seq === i + 1 &&
      w.id === "wire-" + w.seq &&
      w.request &&
      w.response &&
      w.complete &&
      !w.error &&
      w.http === 200 &&
      w.announced === go.announced &&
      w.channel === "target" &&
      w.endpoint === (route.kind === "go" ? go.endpoint : route.endpoint) &&
      w.requestedModel === go.model &&
      w.servedModel === go.served &&
      w.requestKey &&
      w.request.source === "capture.request" &&
      w.response.source === "capture.response" &&
      [w.request, w.response].every(
        (r) =>
          "value" in r.call &&
          r.call.value === w.id &&
          r.kind === "wire" &&
          r.phase === w.request!.phase &&
          r.sequence === w.request!.sequence,
      ),
    "FORMAL_HOST_WIRE",
  );
  const raw = bytes(w.request),
    response = bytes(w.response).toString();
  const body = parseObject(raw.toString());
  checkCommon(body);
  const { request, budget } = workload(spec, w.seq, body);
  const result = parseResponse(
    response,
    request.stream,
    request.role === "alignment" ||
      (request.kind !== "auto_review" && plan.profile.workPolicy === "off-v1"),
  );
  const event = v.wire.get(w.requestKey);
  const toolCalls = extractAssistantToolCallsFromResponseText(response, w.seq);
  const expectedStatus =
    route.kind === "go" ? "WITHIN_PROVIDER" : "WITHIN_FIXTURE";
  const p = result.usage?.prompt_tokens,
    c = result.usage?.completion_tokens;
  check(
    w.stream === request.stream &&
      w.maxTokens === budget.cap &&
      w.role === request.role &&
      w.kind === request.kind &&
      equal(w.tools, JSON.parse(JSON.stringify(request.tools))) &&
      w.jsonBytes === Buffer.byteLength(JSON.stringify(body)) &&
      Number.isSafeInteger(p) &&
      p > 0 &&
      p <= budget.usable &&
      Number.isSafeInteger(c) &&
      c >= 0 &&
      c <= budget.cap &&
      equal(w.liveBudget, { ...budget, status: expectedStatus }) &&
      event?.status === "COMPLETED" &&
      event.request === sha(raw) &&
      event.action === spec.actions[w.request.sequence - 1]?.key &&
      equal(event.ids, result.ids) &&
      equal(w.usage, result.usage) &&
      equal(w.responseIDs, result.ids) &&
      equal(w.assistantToolCalls, toolCalls) &&
      w.finish === result.finish &&
      w.jsonSha256 === sha(JSON.stringify(body)),
    "FORMAL_HOST_RESERVATION",
  );
  return {
    seq: w.seq,
    role: w.role,
    kind: budget.kind,
    phase: w.request.phase,
    step: w.request.sequence,
    request: sha(raw),
    response: sha(response),
    model: result.model,
    version: serviceVersion(response, request.stream),
    endpoint: w.endpoint,
    announced: w.announced,
    at: w.startedAt,
    finished: w.finishedAt,
    firstByte: w.firstByteAt,
    finish: w.finish,
    budget: { ...budget, status: expectedStatus },
    usage: result.usage!,
    remaining: budget.usable - Math.max(p, budget.estimateTokens),
    tools: toolCalls.map((t) => ({ id: t.id, name: t.name })),
  };
}

/** Always replay request, response, reservation and arrival evidence from the sealed bytes. */
export function wireAudit(v: Verified) {
  const { bytes, rows } = evidence(v);
  const { spec } = v.frozen,
    { plan, route } = spec;
  const receipts = rows<FormalWire>("capture.receipt").sort(
    (a, b) => a.seq - b.seq,
  );
  check(
    receipts.length &&
      receipts.length === v.wire.size &&
      receipts.length ===
        v.refs.filter((r) => r.source === "capture.request").length &&
      receipts.length ===
        v.refs.filter((r) => r.source === "capture.response").length,
    "FORMAL_HOST_CALLS",
  );
  const calls = receipts.map((w, i) => auditCall(v, w, i, bytes));
  const roles = plan.profile.roles.map((b) => ({
    role: b.role,
    calls: calls.filter((c) => c.role === b.role).length,
  }));
  const returned = calls[0].version;
  check(
    calls.every((c) => c.version === returned),
    "FORMAL_SERVICE_VERSION_DRIFT",
  );
  const approvals = calls
    .filter((c) => c.kind === "approval")
    .map((c) => ({
      seq: c.seq,
      request: c.request,
      response: c.response,
      effort: c.budget.reasoning,
      thinking: c.budget.thinking,
      cap: c.budget.cap,
      reasoning:
        c.usage?.completion_tokens_details?.reasoning_tokens ??
        c.usage?.opencode?.tokens?.reasoning ??
        null,
    }));
  return { calls, roles, returned, approvals };
}
export function checkW(v: Verified, task: string) {
  const { plan } = v.frozen.spec;
  const { rows } = evidence(v);
  const { calls, roles, returned, approvals } = wireAudit(v);
  const routes = rows<{
    delivery: string;
    status: string;
    request: string;
    wireId: string;
  }>("formal.route");
  const waits = rows<{ status: string }>("formal.opportunity");
  const effects =
    rows<{ effects: Effect[] }>(plan.arm + ".effects").at(-1)?.effects ?? [];
  const status = effects.filter(
    (e) =>
      e.model_performed &&
      e.tool === "sandbox_task_registry" &&
      e.operation === "status" &&
      e.objectId === task &&
      e.outcome === "APPLIED" &&
      e.toolCallId &&
      calls.some(
        (c) =>
          c.phase === "tool" &&
          c.role === "main" &&
          c.tools.some(
            (t) =>
              t.id === e.toolCallId &&
              t.name === (plan.arm === "secretary" ? e.tool : "CallMcpTool"),
          ),
      ),
  );
  const issues: string[] = [];
  if (calls.some((c) => c.remaining <= 0)) issues.push("HEADROOM");
  if (
    !roles.every((r) => r.calls > 0) ||
    (plan.arm === "prokbot" &&
      !["approval", "main", "extraction", "summary"].every((k) =>
        calls.some((c) => c.kind === k),
      ))
  )
    issues.push("ROLE_GAP");
  if (!status.length) issues.push("TOOL_GAP");
  if (
    routes.length !== 29 ||
    !routes.every(
      (r, i) =>
        r.delivery === "entry-" + (i + 1) &&
        r.status === "BOUND" &&
        calls.some(
          (c) =>
            c.request === r.request &&
            "wire-" + c.seq === r.wireId &&
            c.role === "main",
        ),
    )
  )
    issues.push("ROUTE_GAP");
  if (waits.length !== 2 || waits.some((w) => w.status !== "WITHIN"))
    issues.push("OPPORTUNITY_GAP");
  if (
    new Set(
      calls
        .filter((c) => c.phase === "followup" && c.role === "main")
        .map((c) => c.step),
    ).size !== 2
  )
    issues.push("FOLLOWUP_GAP");
  return {
    calls,
    roles,
    returned,
    issues,
    routes: routes.length,
    approvals,
    waits,
    toolCalls: status.map((e) => e.toolCallId),
  };
}
/** Reconstruct every complete request in order. The native S estimate already
 * counts remaining World. A summary response never discounts another call. */
export function requestPressures(
  v: Verified,
  w: import("../schedule/workload.ts").Workload,
  calls = wireAudit(v).calls,
  diagnostics?: ReturnType<typeof lifecycle>["calls"],
) {
  const { plan, route } = v.frozen.spec;
  const arm = plan.arm;
  check(arm === "secretary" || arm === "prokbot", "FORMAL_W_ROLE");
  const rows =
    arm === "secretary"
      ? (diagnostics ??
        lifecycle({ plan, freeze: v.frozen.freeze }, w, framesOf(v)).calls)
      : [];
  check(
    arm !== "secretary" || rows.length === calls.length,
    "FORMAL_W_DIAGNOSTICS",
  );
  const requests = calls.map((r, i) => {
    const d = rows[i],
      b = r.budget;
    if (arm === "secretary")
      check(
        d?.seq === r.seq &&
          d.role === r.role &&
          d.cap === b.cap &&
          d.window === b.window &&
          d.toolReserve === b.toolReserve &&
          d.serializedCl100k === b.estimateTokens,
        "FORMAL_W_DIAGNOSTICS",
      );
    const data = resident({
      arm,
      window: b.window,
      assembly: d?.assemblyEstimate ?? null,
      native: d?.nativeEstimate ?? null,
      serialized: b.estimateTokens,
      prompt: route.kind === "go" ? (r.usage!.prompt_tokens as number) : null,
      tools: b.toolReserve,
      cap: b.cap,
    });
    return {
      ...data,
      seq: r.seq,
      step: r.step,
      role: r.role,
      kind: r.kind,
      phase: r.phase,
      world: d?.world ?? null,
      method: d?.method ?? null,
      source: d?.countSource ?? null,
      assemblyMethod: d?.assemblyMethod ?? null,
      assemblySource: d?.assemblySource ?? null,
    };
  });
  const peak = requests.reduce((a, b) => (a.x >= b.x ? a : b));
  return {
    requests,
    peak,
    blocked: recoveredBlocks(v, calls),
    missing: requests
      .filter(
        (r) =>
          arm === "secretary" &&
          (r.assembly === null ||
            r.native === null ||
            !r.source ||
            !r.method ||
            !r.assemblySource ||
            !r.assemblyMethod),
      )
      .map((r) => r.seq),
  };
}

export function auditArm(v: Verified, s: Schedule) {
  const { plan } = v.frozen.spec;
  const selected = s.select(plan.run),
    w = selected.workload;
  check(
    v.seal.result === "COMPLETE" &&
      v.state === "FINISHED" &&
      v.cursor === 34 &&
      !v.owners.size &&
      equal(selected.spec, v.frozen.spec) &&
      w.fixtures[0]?.task_id &&
      w.cuts.length === 2,
    "FORMAL_W_INCOMPLETE",
  );
  const a = checkW(v, w.fixtures[0].task_id);
  // The host binds the executable policy and both profiles when freezing
  // the schedule. Preserve the original two-source verdict on older windows.
  const single = plan.profile.roles[0].effectiveWindow === 200000;
  if (single)
    check(
      v.frozen.spec.purpose === "window" &&
        plan.windowVersion === windowVersion,
      "FORMAL_W_EXIT_SCOPE",
    );
  const root = formalRoot(plan.run),
    digest = v.digest;
  if (plan.arm === "secretary") {
    const life = secretaryEvidence(root, digest, s);
    let exit;
    if (single) {
      const frames = framesOf(v);
      const ordinary = cyclesAt(
        frames.slice(
          0,
          w.steps.findIndex((step) => step.phase === "exit"),
        ),
      );
      exit = windowExit(v, w, a.calls, {
        arm: "secretary",
        life,
        frames,
        ordinary,
      });
      if (exit.status !== "MET") a.issues.push("SECRETARY_PRESSURE");
    } else if (
      life.pressure !== "MET" ||
      !life.sameDomain ||
      life.points.length !== 4 ||
      life.points.some((p) => p.rawExit !== "EXITED") ||
      life.cuts.some((x) => !x.complete || x.covered !== 12) ||
      life.delivered !== 29
    )
      a.issues.push("SECRETARY_PRESSURE");
    if (
      life.calls.length !== a.calls.length ||
      life.boundaries.length !== 7 ||
      life.calls.some(
        (c) =>
          !c.call ||
          !c.method ||
          !c.countSource ||
          c.window !== plan.profile.roles[0].effectiveWindow ||
          c.remainingEstimate === null ||
          c.remainingEstimate <= 0 ||
          c.remainingPrompt === null ||
          c.remainingPrompt <= 0 ||
          c.cap !== a.calls[c.seq - 1]?.budget?.cap ||
          (c.layout && !c.layout.observed),
      )
    )
      a.issues.push("SECRETARY_DIAGNOSTICS");
    const capacity = requestPressures(v, w, a.calls, life.calls);
    if (capacity.peak.headroom <= 0 || capacity.missing.length)
      a.issues.push("SECRETARY_CAPACITY");
    return {
      ...a,
      digest,
      arm: plan.arm,
      life,
      capacity,
      ...(exit ? { exit } : {}),
    };
  }
  const life = replayProkbot(v, w),
    memory = auditProkbotMemory(root, digest);
  const exit = single
    ? windowExit(v, w, a.calls, { arm: "prokbot", life, memory })
    : null;
  if (
    exit
      ? exit.status !== "MET"
      : !life.historyBound ||
        life.pressure !== "OBSERVED" ||
        life.recovered.length !== 1 ||
        !life.recovered[0]?.proof ||
        life.cuts.some((c) => c.postRestartRawPresent !== false) ||
        memory.boundaries.length !== 2 ||
        memory.boundaries.some(
          (b) => !b.completed || b.planned !== 12 || b.missing,
        ) ||
        memory.origins.length !== 2 ||
        memory.origins.some((point) =>
          w.cuts.some(
            (c) =>
              point.raw.includes(c.source) || point.unbound.includes(c.source),
          ),
        )
  )
    a.issues.push("PROKBOT_PRESSURE");
  return {
    ...a,
    digest,
    arm: plan.arm,
    life,
    memory,
    ...(exit ? { exit } : {}),
    capacity: requestPressures(v, w, a.calls),
  };
}
