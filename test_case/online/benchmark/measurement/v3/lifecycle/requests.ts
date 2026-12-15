import { isDeepStrictEqual } from "node:util";
import { requireThat, sha } from "../../../io.ts";
import {
  assertEvidenceRef,
  assertInstant,
  type FrozenPlan,
} from "../contract.ts";
import type { WireCapture } from "../runtime/capture.ts";
import type { CoreFrame, LifecycleFrame, Trajectory } from "./types.ts";
type Call = NonNullable<CoreFrame["calls"]>[number];
export type Request = {
  wire: WireCapture;
  phase: string;
  call?: Call;
  frame: number;
  metric?: NonNullable<LifecycleFrame["metrics"]>[number];
};

export function requests(frozen: FrozenPlan, frames: LifecycleFrame[]) {
  const calls = new Map<string, Call>();
  const observed = new Map<number, Request>();
  const links = new Map<number, string>();
  const mapped = new Map<string, number>();
  for (const f of frames) {
    for (const call of f.core?.calls ?? []) calls.set(call.id, call);
    for (const { seq, callId } of f.core?.links ?? []) {
      requireThat(
        (!links.has(seq) || links.get(seq) === callId) &&
          (!mapped.has(callId) || mapped.get(callId) === seq),
        "M_LINK_AMBIGUOUS",
      );
      links.set(seq, callId);
      mapped.set(callId, seq);
    }
    for (const wire of f.wire ?? []) {
      assertInstant(wire.startedAt);
      requireThat(
        !wire.usageSource || frozen.plan.transport === "scripted",
        "M_SCRIPT_AS_LIVE",
      );
      if (wire.finishedAt) assertInstant(wire.finishedAt);
      requireThat(
        Number.isSafeInteger(wire.seq) && wire.seq > 0,
        "M_WIRE_INDEX",
      );
      for (const ref of [wire.request, wire.response, wire.receipt]) {
        if (!ref) continue;
        assertEvidenceRef(ref, frozen);
        requireThat(
          ref.kind === "wire" &&
            "value" in ref.call &&
            ref.call.value === wire.id,
          "M_WIRE_REF",
        );
      }
      const old = observed.get(wire.seq);
      if (old) {
        requireThat(isDeepStrictEqual(old.wire, wire), "M_WIRE_FORK");
        continue;
      }
      if (wire.jsonSha256)
        requireThat(
          sha(JSON.stringify(wire.body)) === wire.jsonSha256,
          "M_REQUEST_HASH",
        );
      observed.set(wire.seq, {
        wire,
        phase: wire.request?.phase ?? f.phase,
        frame: f.sequence,
      });
    }
  }
  const ordered = [...observed.values()].sort(
    (a, b) => a.wire.seq - b.wire.seq,
  );
  for (const req of ordered) {
    const { wire } = req;
    const metrics = frames
      .flatMap((f) => f.metrics ?? [])
      .filter((m) => m.seq === wire.seq);
    requireThat(
      metrics.every((m) => isDeepStrictEqual(m, metrics[0])),
      "M_METRIC_CONFLICT",
    );
    req.metric = metrics[0];
    const call = calls.get(links.get(wire.seq) ?? "");
    if (!call) continue;
    requireThat(
      call.role === "unknown" || !wire.role || call.role === wire.role,
      "M_ROLE_MISMATCH",
    );
    if (
      call.request_evidence.status === "available" &&
      call.request_evidence.reference
    )
      req.call = call;
  }
  return ordered;
}
const count = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const nullable = (n: unknown) => (count(n) ? n : null);
const blank = {
  prompt: null,
  uncached: null,
  cached: null,
  read: null,
  write: null,
  output: null,
  reasoning: null,
};
const metricNames = Object.keys(blank) as (keyof typeof blank)[];
/** Pi/Core SDK format. Input excludes both cache categories. */
export function sdkUsage(u: Record<string, unknown>, providerPrompt?: number) {
  const { input, cacheRead, cacheWrite, output, totalTokens } = u;
  if (
    !count(input) ||
    !count(cacheRead) ||
    !count(cacheWrite) ||
    !count(output) ||
    !count(totalTokens)
  )
    return null;
  const prompt = input + cacheRead + cacheWrite;
  if (
    !prompt ||
    totalTokens !== prompt + output ||
    (providerPrompt !== undefined && providerPrompt !== prompt)
  )
    return null;
  return {
    prompt,
    uncached: input,
    cached: cacheRead + cacheWrite,
    read: cacheRead,
    write: cacheWrite,
    output,
  };
}
// v4 can explicitly mark conflicting or incomplete reasoning evidence unknown.
function reasoningCount(dto: Call["usage"], output: number, raw?: number) {
  if (!("reasoning_tokens" in dto)) return null;
  const n = dto.reasoning_tokens;
  return count(n) && n <= output && (raw === undefined || n === raw) ? n : null;
}

/** OpenAI prompt_tokens is inclusive. Missing cache observations are not cache misses. */
function stats(req: Request) {
  const { wire: w, call: c } = req;
  const u = w.usage;
  const rawPrompt = u?.prompt_tokens,
    completion = u?.completion_tokens;
  const cached = (u?.prompt_tokens_details as { cached_tokens?: number })
    ?.cached_tokens;
  const reasoning = (
    u?.completion_tokens_details as { reasoning_tokens?: number }
  )?.reasoning_tokens;
  const missing = (reason: string) => ({
    ...blank,
    validation: "unknown",
    reason,
  });
  if (!w.complete || w.http !== 200) return missing("INCOMPLETE");
  if (u && "input" in u) {
    const sdk = sdkUsage(u);
    if (!sdk) return missing("INVALID_SDK_USAGE");
    if (
      c &&
      (c.usage.status !== "observed" ||
        c.usage.prompt_tokens !== sdk.prompt ||
        c.usage.cached_input_tokens !== sdk.cached ||
        c.usage.output_tokens !== sdk.output)
    )
      return missing("CORE_USAGE_CONFLICT");
    return {
      ...sdk,
      reasoning: c ? reasoningCount(c.usage, sdk.output) : null,
      validation: c?.usage.validation ?? "sdk_only",
      reason: null,
    };
  }
  if (
    u &&
    (!count(rawPrompt) ||
      !rawPrompt ||
      !count(completion) ||
      (u.total_tokens !== undefined &&
        (!count(u.total_tokens) ||
          rawPrompt + completion !== u.total_tokens)) ||
      (cached !== undefined && (!count(cached) || cached > rawPrompt)) ||
      (reasoning !== undefined &&
        (!count(reasoning) || reasoning > completion)))
  )
    return missing("INVALID_USAGE");
  const dto = c?.usage;
  if (dto) {
    const {
      prompt_tokens: p,
      uncached_input_tokens: i,
      cached_input_tokens: k,
      output_tokens: o,
    } = dto;
    if (
      dto.status !== "observed" ||
      !count(p) ||
      !p ||
      !count(i) ||
      !count(k) ||
      !count(o) ||
      i + k !== p ||
      (u &&
        (p !== rawPrompt ||
          o !== completion ||
          (cached !== undefined && k !== cached)))
    )
      return missing(dto.fallback_reason ?? "CORE_USAGE_CONFLICT");
    return {
      prompt: p,
      uncached: i,
      cached: k,
      read: nullable(cached),
      write: null,
      output: o,
      reasoning: reasoningCount(dto, o, reasoning),
      validation: dto.validation ?? "unknown",
      reason: null,
    };
  }
  if (!count(rawPrompt) || !count(completion)) return missing("MISSING_USAGE");
  return {
    prompt: rawPrompt,
    cached: nullable(cached),
    read: nullable(cached),
    write: null,
    uncached: count(cached) ? rawPrompt - cached : null,
    output: completion,
    reasoning: nullable(reasoning),
    validation: w.usageSource ? "scripted" : "provider_prompt_checked",
    reason: null,
  };
}
export function cacheReport(
  frozen: FrozenPlan,
  trajectory: Trajectory,
  ordered: Request[],
) {
  const calls = ordered.map((req) => {
    const { wire: w, phase, call } = req;
    const s = stats(req);
    const metric = req.metric;
    const sdk = metric?.sdk
      ? sdkUsage(metric.sdk, s.prompt ?? undefined)
      : null;
    const consistent =
      sdk &&
      s.output === sdk.output &&
      (s.cached === null || s.cached === sdk.cached) &&
      (s.read === null || s.read === sdk.read);
    const semantic = call?.request_evidence.semantic;
    const role = w.role ?? call?.role ?? "unknown";
    const budget = frozen.plan.profile.roles.find((b) => b.role === role);
    const elapsed = w.finishedAt
      ? Date.parse(w.finishedAt) - Date.parse(w.startedAt)
      : null;
    return {
      seq: w.seq,
      id: w.id,
      call: call?.id ?? null,
      phase,
      role,
      transport: frozen.plan.transport,
      usageSource: w.usageSource ?? null,
      provider: budget?.provider ?? null,
      model: w.servedModel ?? null,
      ...s,
      ...(consistent ? sdk : {}),
      sdkCrosscheck: metric?.sdk
        ? consistent
          ? "verified"
          : "conflict"
        : null,
      estimate:
        nullable(call?.budget?.estimated_tokens) ?? nullable(metric?.estimate),
      estimateMethod: call?.budget?.count_method ?? metric?.method ?? null,
      ...(frozen.plan.windowVersion
        ? {
            inputSource: budget?.inputSource ?? null,
            estimateSource: call?.budget?.count_source ?? null,
            fallbackReason: call?.budget?.fallback_reason ?? null,
            baseline: call?.budget?.baseline_call_id ?? null,
            generation: call?.budget?.generation_policy ?? null,
            requested: call?.budget?.requested_output_tokens ?? null,
            effective: call?.budget?.effective_output_tokens ?? null,
            cap: w.maxTokens ?? null,
            usable: call?.budget?.usable_input_tokens ?? null,
            worldRemaining: call?.budget?.world_reserve_tokens ?? null,
            toolReserve: call?.budget?.tool_reserve_tokens ?? null,
            estimateHeadroom: call?.budget
              ? call.budget.usable_input_tokens - call.budget.estimated_tokens
              : null,
            scriptedHeadroom:
              call?.budget && s.prompt !== null
                ? call.budget.usable_input_tokens - s.prompt
                : (w.reserve?.remaining ?? null),
          }
        : {}),
      latencyMs:
        nullable(call?.latency_ms) ??
        nullable(metric?.latencyMs) ??
        nullable(elapsed),
      effectiveWindow: budget?.effectiveWindow ?? null,
      occupancy: s.prompt && budget ? s.prompt / budget.effectiveWindow : null,
      previousCall: semantic?.previous_call_id ?? null,
      changedBlock: semantic?.earliest_changed_block ?? null,
      prefixLowerBoundBytes:
        semantic?.prefix_match_kind === "verified_chunk_lower_bound"
          ? nullable(semantic.prefix_match_bytes)
          : null,
      blocks: semantic?.blocks ?? null,
    };
  });
  const phases = new Set([
    ...trajectory.steps.map((s) => s.phase),
    ...calls.map((c) => c.phase),
  ]);
  const roles = new Set([
    ...frozen.plan.profile.roles.map((b) => b.role),
    ...calls.map((c) => c.role),
  ]);
  const groups = [...phases].flatMap((phase) =>
    [...roles].map((role) => {
      const rows = calls.filter((c) => c.role === role && c.phase === phase);
      const totals = Object.fromEntries(
        [...metricNames, "latencyMs" as const, "estimate" as const].map((k) => {
          const values = rows.map((r) => r[k]).filter(count);
          return [
            k,
            {
              observed: values.length,
              total: values.length ? values.reduce((a, b) => a + b, 0) : null,
              peak: values.length ? Math.max(...values) : null,
            },
          ];
        }),
      );
      return { phase, role, observedCalls: rows.length, totals };
    }),
  );
  return { calls, groups };
}
