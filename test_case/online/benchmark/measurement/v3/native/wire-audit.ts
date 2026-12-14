import { isDeepStrictEqual as equal } from "node:util";
import { extractAssistantToolCallsFromResponseText } from "../../v2/wire-forwarder.ts";
import { requireThat, sha } from "../../../io.ts";
import type { EvidenceRef, Plan } from "../contract.ts";
import {
  inspectRequest,
  defaultReply,
  encodeReply,
  estimate,
  budgetCheck,
} from "../runtime/script.ts";
import { reserve } from "../runtime/reserve.ts";
import type { verify, WireCapture } from "../runtime/index.ts";
import { pairPolicy } from "../pair.ts";
import { pairReply } from "../pair-workload.ts";
import { nativePreflightScript } from "./script.ts";
import { synthesis } from "./synthesis.ts";
import type { Schedule } from "../runner.ts";
import type { WindowCheck } from "../config.ts";

export type Evidence = Pick<
  ReturnType<typeof verify>,
  "frozen" | "refs" | "load" | "json" | "checkpoints"
>;
export function raw(v: Evidence, r: EvidenceRef) {
  requireThat("value" in r.content, "X_MISSING_BLOB");
  return v.load(r.content.value);
}
export function events(v: Evidence, source: string) {
  return v.refs
    .filter((r) => r.source === source)
    .map((ref) => ({ ref, data: JSON.parse(raw(v, ref).toString()) }));
}
function responseTime(response: Buffer) {
  const first = response
    .toString()
    .split("\n", 1)[0]
    .replace(/^data: /, "");
  const created = JSON.parse(first).created;
  requireThat(Number.isSafeInteger(created), "X_RESPONSE_TIMESTAMP");
  return created;
}
/** Estimate only the delivered body's marginal cost. Keep all native history,
 * wrappers and tools, replacing the exact current input in a detached copy. */
export function withoutBatch(body: Record<string, unknown>, text: string) {
  const copy = structuredClone(body);
  if (!Array.isArray(copy.messages) || !text) return null;
  const user = copy.messages.findLast((m) => m?.role === "user");
  if (typeof user?.content !== "string") return null;
  const parts = user.content.split(text);
  if (parts.length !== 2) return null;
  user.content = parts.join("");
  return estimate(JSON.stringify(copy));
}

export function wireAudit(v: Evidence, script: Schedule) {
  const { plan } = v.frozen;
  const synth =
    plan.lifecyclePolicy && script.trajectory
      ? synthesis(script.trajectory)
      : undefined;
  const tool = script.actions.find(
    (a) => a.action === "deliver" && a.phase === "tool",
  );
  const task =
    tool?.action === "deliver"
      ? /catalog-[0-9a-f]{12}/.exec(tool.delivery.text)?.[0]
      : undefined;
  requireThat(plan.lifecyclePolicy !== pairPolicy || task, "RB_MISSING_TASK");
  const requests = v.refs.filter((r) => r.source === "capture.request");
  const responses = v.refs.filter((r) => r.source === "capture.response");
  const receipts = events(v, "capture.receipt");
  const ordered = receipts.sort((a, b) => a.data.seq - b.data.seq);
  const captures: WireCapture[] = [];
  let firstFailure: string | undefined;
  const rows = ordered.map(({ ref, data: w }, i) => {
    const seq = i + 1;
    const id = "wire-" + seq;
    const request = requests.filter(
      (r) => "value" in r.call && r.call.value === id,
    );
    const response = responses.filter(
      (r) => "value" in r.call && r.call.value === id,
    );
    requireThat(
      w.id === id &&
        w.seq === seq &&
        "value" in ref.call &&
        ref.call.value === id &&
        request.length === 1 &&
        equal(w.request, request[0]) &&
        w.request.sequence === ref.sequence &&
        w.request.phase === ref.phase &&
        (w.response
          ? response.length === 1 && equal(w.response, response[0])
          : !response.length),
      "X_WIRE_REFERENCE",
    );
    const bytes = raw(v, request[0]);
    const body = JSON.parse(bytes.toString());
    const r = inspectRequest("prokbot", seq, body);
    const b = reserve(
      r,
      bytes.toString(),
      plan.profile.roles[0].effectiveWindow,
    );
    const role = plan.profile.roles.find((x) => x.role === r.role);
    requireThat(
      w.jsonSha256 === sha(JSON.stringify(body)) &&
        w.jsonBytes === Buffer.byteLength(JSON.stringify(body)) &&
        equal(w.tools, JSON.parse(JSON.stringify(r.tools))) &&
        r.kind === w.kind &&
        r.role === w.role &&
        r.stream === w.stream &&
        equal(b, w.reserve) &&
        b.cap === w.maxTokens &&
        w.requestedModel === body.model,
      "X_WIRE_CALCULATION",
    );
    captures.push({ ...w, receipt: ref, body });
    const path = r.kind,
      phase = ref.phase;
    if (w.complete) {
      requireThat(
        !firstFailure &&
          !w.error &&
          w.http === 200 &&
          response.length === 1 &&
          role &&
          body.model === role.model &&
          w.servedModel === role.servedModel &&
          w.usageSource === "scripted-cl100k-chunk1024" &&
          w.usage?.prompt_tokens === b.input &&
          equal(w.budget, budgetCheck(plan.profile, r, b.input)) &&
          (!plan.lifecyclePolicy ||
            (!b.reason &&
              (b.kind !== "approval" ||
                (plan.lifecyclePolicy === pairPolicy &&
                  ref.phase === "tool")))),
        "X_WIRE_DRIFT",
      );
      const delivered = script.actions
        .slice(0, ref.sequence)
        .flatMap((a) => (a.action === "deliver" ? [a.delivery] : []));
      const reply =
        (plan.lifecyclePolicy === pairPolicy
          ? r.kind === "memory_extraction"
            ? synth?.reply(r, delivered)
            : pairReply(r, ref.phase, task!)
          : plan.tools.includes("sandbox_mail")
            ? nativePreflightScript(r)
            : synth?.reply(r, delivered)) ?? defaultReply(r);
      const actual = raw(v, response[0]);
      const expected = encodeReply(
        role.servedModel,
        r,
        reply,
        responseTime(actual),
      );
      requireThat(
        actual.equals(expected.bytes) &&
          equal(expected.usage, w.usage) &&
          equal(
            JSON.parse(
              JSON.stringify(
                extractAssistantToolCallsFromResponseText(
                  actual.toString(),
                  seq,
                ),
              ),
            ),
            w.assistantToolCalls,
          ),
        "X_RESPONSE_DRIFT",
      );
    } else {
      requireThat(
        w.error &&
          (!firstFailure ||
            w.error === "V3_SCRIPT_LOCKED" ||
            !plan.lifecyclePolicy),
        "X_UNLOCKED_RETRY",
      );
      if (!firstFailure && plan.lifecyclePolicy && b.reason)
        requireThat(
          w.error === "V3_SCRIPT_BUDGET_EXCEEDED" &&
            w.http === 422 &&
            !response.length,
          "X_REJECTION_DRIFT",
        );
      firstFailure ??= w.error;
    }
    function part(a: unknown[]) {
      return {
        count: a.length,
        bytes: Buffer.byteLength(JSON.stringify(a)),
        sha256: sha(JSON.stringify(a)),
        estimate: a.length ? estimate(JSON.stringify(a)) : 0,
      };
    }
    const modelMatch = body.model === role?.model;
    const policy =
      body.reasoning_effort === "low" && body.thinking?.type === "enabled";
    const status =
      b.reason ||
      ["HIGHER", "CONFLICT", "LOWER"].includes(b.capStatus) ||
      !modelMatch
        ? "REJECTED"
        : b.kind === "unknown" ||
            !w.complete ||
            b.capStatus === "UNKNOWN" ||
            !policy
          ? "UNKNOWN"
          : "FEASIBLE";
    return {
      seq,
      phase,
      step: ref.sequence,
      role: r.role,
      path,
      model: body.model,
      modelMatch,
      policy,
      servedModel: w.servedModel ?? null,
      http: w.http,
      error: w.error ?? null,
      startedAt: w.startedAt,
      finishedAt: w.finishedAt,
      bytes: bytes.length,
      sha256: sha(bytes),
      ...b,
      status,
      system: part(
        r.messages.filter((m) => m.role === "system" || m.role === "developer"),
      ),
      definitions: part(body.tools ?? []),
      results: part(r.messages.filter((m) => m.role === "tool")),
      cachedInput: null,
      providerUsage: null,
      output: w.usage?.completion_tokens ?? null,
    };
  });
  requireThat(
    requests.length === rows.length &&
      responses.length === captures.filter((c) => c.response).length,
    "X_WIRE_GAP",
  );
  const continuous = plan.lifecyclePolicy === "continuous-v1";
  const inputs = continuous ? events(v, "prokbot.input") : [];
  const deliveries = continuous ? events(v, "prokbot.delivery") : [];
  function batchTiming(step: number, id: string, text: string) {
    const first = rows.find((r) => r.step === step && r.kind === "main");
    const prior = rows.findLast((r) => r.step < step && r.kind === "main");
    const sent = inputs.filter(
      (x) => x.ref.sequence === step && x.data.id === id,
    );
    const done = deliveries.filter(
      (x) => x.ref.sequence === step && x.data.d.id === id,
    );
    const inputAt = sent.length === 1 ? sent[0].data.at : null;
    const recordedAt = done.length === 1 ? done[0].ref.at : null;
    const base = first
      ? withoutBatch(captures[first.seq - 1].body, text)
      : null;
    return {
      inputAt,
      recordedAt,
      elapsedMs:
        inputAt && recordedAt
          ? Date.parse(recordedAt) - Date.parse(inputAt)
          : null,
      firstMain: first?.seq ?? null,
      previousMain: prior?.seq ?? null,
      withoutBody: base,
      bodyTokens: base !== null && first ? first.input - base : null,
      // Includes changes to native wrappers and summaries. Interpret only with
      // a verified archive adopted by this Main, never as an internal counter.
      netReduction: base !== null && prior ? prior.input - base : null,
    };
  }
  const batches = script.actions.flatMap((action, i) => {
    if (action.action !== "deliver" || action.phase !== "pressure") return [];
    const d = action.delivery;
    return [
      {
        id: d.id,
        step: i + 1,
        bytes: Buffer.byteLength(d.text),
        ...(continuous ? { timing: batchTiming(i + 1, d.id, d.text) } : {}),
        sha256: sha(d.text),
        requests: rows
          .filter((x) => x.step === i + 1)
          .map((x) => ({
            seq: x.seq,
            input: x.input,
            remaining: x.remaining,
            error: x.error,
          })),
      },
    ];
  });
  return {
    captures,
    proposals: synth?.proposals ?? [],
    budget: {
      ...budgetSummary(plan, rows),
      batches,
      ultraEstimate: script.trajectory?.ultraEstimate,
    },
  };
}

type Row = { kind: string; status: string; capStatus: string };
export function budgetSummary<T extends Row>(plan: Plan, rows: T[]) {
  const counts = [
    "main",
    "summary",
    "extraction",
    "verification",
    "approval",
    "auxiliary",
    "unknown",
  ].map((kind) => {
    const r = rows.filter((x) => x.kind === kind);
    return {
      kind,
      count: r.length,
      missing: r.filter((x) => x.capStatus === "UNKNOWN").length,
      status: !r.length
        ? "NOT_TESTED"
        : r.some((x) => x.status === "REJECTED")
          ? "REJECTED"
          : r.some((x) => x.status !== "FEASIBLE")
            ? "UNKNOWN"
            : "FEASIBLE",
    };
  });
  const rejected = rows.some((x) => x.status === "REJECTED");
  const measured =
    plan.lifecyclePolicy &&
    plan.lifecyclePolicy !== "synthesis-check-v1" &&
    counts.slice(0, 4).every((c) => c.count > 0) &&
    rows.every((x) => x.status === "FEASIBLE");
  const window: WindowCheck = {
    arm: "prokbot",
    window: plan.profile.roles[0].effectiveWindow,
    status: rejected ? "REJECTED" : measured ? "FEASIBLE" : "UNKNOWN",
    reason: rejected
      ? "X_REQUEST_REJECTED"
      : measured
        ? "X_OBSERVED_SCRIPTED_ROLES"
        : "X_ROLE_OR_BUDGET_UNOBSERVED",
  };
  return {
    window,
    counts,
    rows,
    estimator: "scripted-cl100k-chunk1024",
    catalog: [1000000, 384000],
    summaryThreshold: plan.profile.summaryThreshold!,
    extra: { tools: 0, safety: 0, world: 0 },
    components: "non-additive, included in serialized input",
    providerUsage: "NOT_TESTED",
  };
}
