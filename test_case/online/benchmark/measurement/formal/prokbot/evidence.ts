import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import { PROKBOT_NATIVE_MEMORY_TIMERS as timers } from "../../../prokbot/pin.ts";
import type { Delivery, Profile } from "../../v3/contract.ts";
import { mapRoute } from "../../v3/grading/routes.ts";
import { category, reserve } from "../../v3/runtime/reserve.ts";
import {
  flattenContent,
  inspectRequest,
  type ScriptRequest,
} from "../../v3/runtime/script.ts";
import { clipped } from "../../v3/native/synthesis.ts";
import { decodeCheckpoint, type Checkpoint } from "../../v3/native/archives.ts";
import type { NativeState } from "../../v3/native/types.ts";
import { go } from "../contract.ts";
import { type FormalWire } from "../transport.ts";
import type { WorkStep, Workload } from "../schedule/workload.ts";
import type { FormalRun } from "../run.ts";

function parts(items: unknown[]) {
  const bytes = JSON.stringify(items);
  return {
    count: items.length,
    bytes: Buffer.byteLength(bytes),
    sha256: sha(bytes),
  };
}
/** No role inferred solely from a route label. Check native wire shape before release. */
export function preSend(p: Profile, request: ScriptRequest, raw: string) {
  const { body, role, messages, tools, seq, stream } = request;
  const r = inspectRequest("prokbot", seq, JSON.parse(raw));
  const b = p.roles.find((x) => x.role === role);
  const kind = category(r);
  const audit = reserve(r, raw, p.roles[0].effectiveWindow);
  const user = messages.findLastIndex((m) => m.role === "user");
  const policy = {
    seq,
    role,
    kind,
    path: request.kind,
    requested: body.model,
    wire: sha(raw),
    budget: audit,
    roleBudget: b,
    effort: body.reasoning_effort ?? null,
    thinking: body.thinking ?? null,
    countMethod: "cl100k_base_chunks_1024",
    nativeInputEstimate: null,
    segments: {
      system: parts(
        messages.filter((m) =>
          ["system", "developer"].includes(String(m.role)),
        ),
      ),
      prefix: parts(messages.slice(0, user)),
      current: parts(messages.slice(user)),
      tools: parts(tools),
    },
  };
  check(
    b &&
      equal(request, r) &&
      body.model === go.model &&
      kind !== "unknown" &&
      request.kind !== "model_test" &&
      (kind === "approval"
        ? !stream
        : stream &&
          (body.stream_options as { include_usage?: boolean })
            ?.include_usage === true) &&
      ((kind !== "main" && kind !== "summary") ||
        (stream && tools.some((t) => t.name === "SendToUser"))),
    "FORMAL_PROK_ROLE",
  );
  check(
    !audit.reason &&
      audit.capStatus === "MATCH" &&
      audit.expected <= b.outputTokens,
    "FORMAL_PROK_RESERVE",
  );
  check(
    body.reasoning_effort === "low" &&
      (body.thinking as { type?: string })?.type === "enabled",
    "FORMAL_PROK_THINKING",
  );
  return policy;
}
export function postSend(run: FormalRun, wire: FormalWire) {
  const { request, response, receipt, seq, liveBudget } = wire;
  check(
    request &&
      response &&
      receipt &&
      "value" in request.content &&
      "value" in response.content &&
      "value" in receipt.content &&
      request.sequence === run.cursor() + 1 &&
      wire.id === "wire-" + seq &&
      wire.complete &&
      !wire.error &&
      wire.servedModel === go.served &&
      wire.announced === go.announced &&
      wire.finish &&
      wire.http === 200 &&
      wire.responseIDs?.length,
    "FORMAL_PROK_WIRE",
  );
  const raw = run.load(request.content.value).toString();
  const req = inspectRequest("prokbot", seq, JSON.parse(raw));
  check(
    equal(wire.body, req.body) &&
      wire.role === req.role &&
      req.kind === wire.kind &&
      wire.jsonSha256 === sha(JSON.stringify(req.body)) &&
      liveBudget &&
      liveBudget.kind === category(req) &&
      liveBudget.cap === wire.maxTokens &&
      liveBudget.status ===
        (run.spec.route.kind === "go" ? "WITHIN_PROVIDER" : "WITHIN_FIXTURE"),
    "FORMAL_PROK_USAGE",
  );
  const data = run.load(response.content.value).toString();
  const versions = new Set(
    (wire.stream
      ? data
          .split(/\r?\n/)
          .filter(
            (l) => l.startsWith("data:") && l.slice(5).trim() !== "[DONE]",
          )
          .map((l) => JSON.parse(l.slice(5)))
      : [JSON.parse(data)]
    ).flatMap((frame) =>
      frame.model_version == null ? [] : [frame.model_version],
    ),
  );
  check(
    versions.size <= 1 &&
      [...versions].every((x) => typeof x === "string" && x.trim()),
    "FORMAL_PROK_SERVICE_DRIFT",
  );
  return {
    seq,
    kind: category(req),
    role: req.role,
    served: wire.servedModel,
    returnedVersion: [...versions][0] ?? "UNKNOWN",
    usage: wire.usage,
    finish: wire.finish,
    liveBudget,
    inputRemaining: liveBudget.usable - Number(wire.usage!.prompt_tokens),
    evidence: [request, response, receipt],
  };
}
export function deliveryReceipt(d: Delivery, wire: FormalWire[]) {
  const route = mapRoute("prokbot", d);
  const first = wire.find((w) => w.kind === "main_chat");
  const messages = first?.body.messages as any[] | undefined;
  check(
    first?.complete &&
      first.tools.length &&
      flattenContent(
        messages?.findLast((m) => m.role === "user")?.content,
      ).includes(route.text),
    "FORMAL_PROK_FIRST_MAIN",
  );
  return { id: d.id, sequence: d.sequence, ...route, wire: first.body };
}
type Item = { id: string; user: string; assistant: string; occurredAt: number };
export function sources(req: ScriptRequest, deliveries: Delivery[]) {
  if (category(req) !== "extraction") return null;
  const { newEvidence: items } = JSON.parse(req.lastUser) as {
    newEvidence: Item[];
  };
  check(
    Array.isArray(items) &&
      items.length > 0 &&
      items.length <= timers.maxPendingEvidencePerAgent &&
      items.every(
        (x, i) =>
          typeof x.id === "string" &&
          x.id &&
          Number.isFinite(x.occurredAt) &&
          (!i || x.occurredAt >= items[i - 1].occurredAt) &&
          typeof x.user === "string" &&
          typeof x.assistant === "string",
      ) &&
      new Set(items.map((i) => i.id)).size === items.length,
    "FORMAL_PROK_SYNTHESIS",
  );
  return {
    seq: req.seq,
    items: items.map((x) => {
      const candidates = deliveries.filter(
        (d) => clipped(mapRoute("prokbot", d).text) === x.user,
      );
      const d = candidates.length === 1 ? candidates[0] : undefined;
      const text = d ? mapRoute("prokbot", d).text.trim() : null;
      return {
        evidenceId: x.id,
        occurredAt: x.occurredAt,
        delivery: d?.id ?? null,
        candidates: candidates.length,
        clipped: text === null ? null : text !== x.user,
        originalLength: text?.length ?? null,
        seenLength: x.user.length,
        seenSha256: sha(x.user),
      };
    }),
  };
}
type Extraction = NonNullable<ReturnType<typeof sources>>;
export function coverage(
  planned: string[],
  requests: Extraction[],
  state: NativeState,
) {
  const {
    state: { observer },
  } = state.storage as any;
  const attempts = requests.map((x) => {
    const ids = x.items.map((i) => i.evidenceId);
    const records = observer.records.filter(
      (r: any) =>
        r.bootId === observer.bootId &&
        r.bot === state.session &&
        r.binding === "invocation" &&
        r.invocation &&
        r.forwarded &&
        r.finishObserved &&
        r.finishCount === 1 &&
        r.evidenceCount === ids.length &&
        equal(r.evidenceIds, ids),
    );
    const r = records.length === 1 ? records[0] : null;
    return {
      ...x,
      invocation: r?.invocation ?? null,
      outcome: r?.outcome ?? null,
      changes: r?.changeCount ?? null,
    };
  });
  const delivered = attempts.flatMap((a) => a.items.map((i) => i.delivery));
  const missing = planned.filter((id) => !delivered.includes(id));
  const successful = attempts.filter(
    (a) => a.outcome === "committed" || a.outcome === "no-work",
  );
  const completed = successful.flatMap((a) => a.items.map((i) => i.delivery));
  return {
    planned,
    attempts,
    missing,
    limit: timers.maxPendingEvidencePerAgent,
    exact: equal(delivered, planned),
    completed: equal(completed, planned),
    clipped: attempts.flatMap((a) =>
      a.items.filter((i) => i.clipped).map((i) => i.delivery),
    ),
    pendingLoss:
      missing.length &&
      equal(delivered, planned.slice(-timers.maxPendingEvidencePerAgent))
        ? "PREFIX_NOT_OBSERVED"
        : null,
  };
}
export function beforeStep(w: Workload, index: number) {
  return w.steps
    .slice(0, index)
    .flatMap((s) => (s.action === "deliver" ? [s.delivery] : []));
}
export function checkpoint(state: NativeState) {
  const c = (state.storage as any).state.checkpoint as Checkpoint;
  try {
    const archives = decodeCheckpoint(c, state.session);
    return {
      observed: true,
      ids: archives.map((x) => x.id),
      summaryCount: c.selfSummaryCount,
    };
  } catch {
    return { observed: false, ids: [], summaryCount: null };
  }
}
export function transition(s: WorkStep, rawExit: boolean) {
  if (rawExit) return "raw_exit";
  if (s.phase === "restart") return "restart";
  if (s.phase === "unchanged") return "no_op";
  if (s.phase === "append") return "stable_append";
  if (s.phase === "update" || s.phase === "withdraw") return "content_update";
  return undefined;
}
