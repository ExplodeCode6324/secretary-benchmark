import { isDeepStrictEqual } from "node:util";
import { rolePolicy } from "./environment.ts";
import { requireThat, sha } from "../../../io.ts";
import { requiredRoles, usableInput, validateProfile } from "../config.ts";
import type { Profile, RoleBudget } from "../contract.ts";
import type { FormalWire } from "../../formal/transport.ts";
import type { ScriptRequest, WireCapture } from "../runtime/index.ts";
import type {
  DiagnosticsBudget,
  DiagnosticsCall,
  DiagnosticsOverview,
} from "../../../../../../sut/secretary-v3/src/pi_secretary/src/api/contracts.ts";

export function secretaryProfile(
  window = 32768,
  mode: Profile["mode"] = "experimental",
): Profile {
  // The 100k calibration has independent tier and reserve settings.
  // Other scripted windows keep the original fixture sizes, now explicit.
  const calibration = window === 100000;
  const tiers = (
    requestOutputTokens: number,
    retryRequestOutputTokens?: number,
  ) => ({
    requestOutputTokens,
    ...(retryRequestOutputTokens ? { retryRequestOutputTokens } : {}),
  });
  const amounts = {
    main: tiers(calibration ? 8192 : 4096),
    task: tiers(4096),
    summary: calibration ? tiers(8192, 16384) : tiers(2048, 4096),
    extraction: tiers(4096),
    alignment: calibration ? tiers(4096, 8192) : tiers(2048, 4096),
  };
  return validateProfile({
    arm: "secretary",
    mode,
    policyVersion: rolePolicy,
    roles: requiredRoles.secretary.map((role) => {
      requireThat(role !== "helper", "V3_REQUIRED_ROLES");
      const g = amounts[role];
      return {
        role,
        provider: "deepseek",
        model: "deepseek-flash",
        servedModel: "deepseek-flash",
        catalogWindow: 1000000,
        catalogOutput: 384000,
        effectiveWindow: window,
        inputTokens: calibration ? window : window - 4096,
        outputTokens: g.retryRequestOutputTokens ?? g.requestOutputTokens,
        generation: { ...g, reasoning: role === "alignment" ? "off" : "low" },
        inputSource:
          role === "task"
            ? "assignment"
            : role === "main"
              ? "session"
              : "Core projected source",
        toolReserve: calibration ? 4096 : 512,
        safetyTokens: calibration ? 5000 : 1024,
        worldReserve: role === "main" ? 6144 : 0,
      };
    }),
    secretary: {
      target: 0.3,
      normal: 0.6,
      forced: 0.8,
    },
  });
}
export type Readback = {
  role: string;
  provider: string;
  model: string;
  config: Record<string, unknown>;
  empty: DiagnosticsBudget;
  summary?: number[];
};
function checkLimits(b: RoleBudget, d: DiagnosticsBudget, tool: number) {
  requireThat(
    d.role === b.role &&
      (b.provider !== "opencode-go" ||
        (d.count_method === "utf8_bytes_upper_estimate_v1" &&
          !!d.count_source)) &&
      d.catalog_context_window === b.catalogWindow &&
      d.catalog_max_output_tokens === b.catalogOutput &&
      d.deployment_limit_verified &&
      d.effective_context_window === b.effectiveWindow &&
      d.tool_reserve_tokens === tool &&
      d.safety_margin_tokens === b.safetyTokens &&
      d.usable_input_tokens ===
        usableInput(b, d.effective_output_tokens, tool) &&
      d.effective_output_tokens > 0 &&
      d.effective_output_tokens <=
        Math.min(b.outputTokens, d.requested_output_tokens) &&
      d.world_reserve_tokens !== undefined &&
      d.world_reserve_tokens >= 0 &&
      d.world_reserve_tokens <= b.worldReserve &&
      d.estimated_tokens > 0 &&
      d.estimated_tokens <= d.usable_input_tokens &&
      d.occupancy === d.estimated_tokens / d.usable_input_tokens,
    "S_BUDGET_MISMATCH_" + b.role,
  );
}
// The v2 target pin has no extension types. Compare the v3 fields exactly
// against the frozen role, even when both DTO and worker agree on a wrong value.
function checkGeneration(b: RoleBudget, d: DiagnosticsBudget, empty: boolean) {
  const g = b.generation!;
  const policy = "generation_policy" in d ? d.generation_policy : undefined;
  const code = "S_GENERATION_" + b.role;
  requireThat(
    policy &&
      typeof policy === "object" &&
      Number.isSafeInteger(d.effective_output_tokens) &&
      "tier" in policy &&
      "business_output_limit_tokens" in policy &&
      /^[a-f0-9]{64}$/.test(d.policy_id),
    code,
  );
  const retry = policy.tier === "retry";
  const requested = retry ? g.retryRequestOutputTokens : g.requestOutputTokens;
  const business = policy.business_output_limit_tokens;
  requireThat(
    requested &&
      requested === d.requested_output_tokens &&
      (!empty ||
        (!retry &&
          business === null &&
          requested === d.effective_output_tokens)) &&
      (business === null ||
        (typeof business === "number" &&
          Number.isSafeInteger(business) &&
          business > 0 &&
          business < requested &&
          d.effective_output_tokens <= business)),
    code,
  );
  // validateProfile already bounds both tiers by the role, model and
  // maintenance half-window. Only narrower business or Pi limits can remain.
  const reductions = business === null ? [] : ["business_limit"];
  if (d.effective_output_tokens < (business ?? requested))
    reductions.push("pi_context");
  requireThat(
    isDeepStrictEqual(policy, {
      version: 1,
      tier: retry ? "retry" : "initial",
      initial_request_output_tokens: g.requestOutputTokens,
      retry_request_output_tokens: g.retryRequestOutputTokens ?? null,
      deployment_context_window: b.effectiveWindow,
      input_limit_tokens: b.inputTokens,
      role_output_limit_tokens: b.outputTokens,
      business_output_limit_tokens: business,
      requested_reasoning: g.reasoning,
      adapter_reasoning: g.reasoning,
      reasoning_fallback: null,
      reasoning_token_limit: "unsupported",
      reduction_reasons: reductions,
      ...(b.role === "main" ? { memory_layout_version: 2 } : {}),
    }),
    code,
  );
}

function checkWireGeneration(
  b: RoleBudget,
  call: DiagnosticsCall,
  w: Pick<WireCapture, "body" | "maxTokens">,
) {
  const { body } = w;
  const low = b.generation!.reasoning === "low";
  const type = low ? "enabled" : "disabled";
  requireThat(
    call.model?.api === "openai-completions" &&
      body.model === b.model &&
      body.max_tokens === w.maxTokens &&
      isDeepStrictEqual(body.thinking, { type }) &&
      (low ? body.reasoning_effort === "low" : !("reasoning_effort" in body)) &&
      ![
        "max_completion_tokens",
        "max_output_tokens",
        "budget_tokens",
        "thinking_token_budget",
        "thinking_budget",
        "thinking_budget_tokens",
        "reasoning",
      ].some((k) => k in body) &&
      "wire_generation" in call &&
      isDeepStrictEqual(call.wire_generation, {
        output_field: "max_tokens",
        output_tokens: w.maxTokens,
        thinking_type: type,
        reasoning_effort: low ? "low" : null,
      }),
    "S_WIRE_GENERATION_" + b.role,
  );
}

export function checkSettings(
  p: Profile,
  readback: Readback[],
  overview: DiagnosticsOverview,
) {
  requireThat(validateProfile(p).arm === "secretary", "V3_EXPECTED_SECRETARY");
  const policy = p.secretary!;
  for (const role of p.roles) {
    const g = role.generation!;
    const b = readback.filter((x) => x.role === role.role);
    const overviewRole = overview.roles.filter((x) => x.role === role.role);
    requireThat(b.length === 1 && overviewRole.length === 1, "S_BUDGET_ROLES");
    const { empty, config, provider, model, summary } = b[0];
    requireThat(
      provider === role.provider &&
        model === role.model &&
        config.policy === p.policyVersion &&
        config.contextLimit === role.effectiveWindow &&
        config.inputLimit === role.inputTokens &&
        config.outputLimit === role.outputTokens &&
        config.target === policy.target &&
        config.normal === policy.normal &&
        config.forced === policy.forced &&
        config.outputTokens === g.requestOutputTokens &&
        config.retryOutputTokens === (g.retryRequestOutputTokens ?? null) &&
        config.reasoning === g.reasoning &&
        config.reasoningExplicit === true &&
        config.toolReserve === role.toolReserve &&
        config.safetyTokens === role.safetyTokens &&
        isDeepStrictEqual(empty, overviewRole[0].configured_budget),
      "S_CONFIG_MISMATCH_" + role.role,
    );
    checkLimits(role, empty, 0);
    checkGeneration(role, empty, true);
    if (role.role === "summary" || role.role === "alignment")
      requireThat(
        isDeepStrictEqual(summary, [
          g.requestOutputTokens,
          g.retryRequestOutputTokens,
        ]),
        "S_RETRY_LIMIT",
      );
  }
}

// Reproduce the documented JSON/property order independently. Semantic names for
// the memory header and turn context come from the DTO, never from a text guess.
export function segmentHashes(body: WireCapture["body"]) {
  const parts: {
    sha256: string;
    bytes: number;
    kind: string;
    message: number | null;
  }[] = [];
  function add(value: unknown, kind: string, message: number | null = null) {
    const raw = JSON.stringify(value);
    parts.push({
      sha256: sha(raw),
      bytes: Buffer.byteLength(raw),
      kind,
      message,
    });
  }
  for (const [key, value] of Object.entries(body)) {
    // Pi can leave unset properties on a pre-serialization object.
    // Only JSON properties present on the wire occupy a Core block.
    if (value === undefined) continue;
    if (key === "tools") add(value, "tool_definitions");
    else if (key === "instructions") add(value, "system_static");
    else if ((key === "messages" || key === "input") && Array.isArray(value)) {
      for (const [index, m] of value.entries()) {
        if (["system", "developer"].includes(m.role)) {
          const split =
            typeof m.content === "string"
              ? m.content.search(
                  /<derived-world-profile>|\nAvailable scopes \(data\):/,
                )
              : -1;
          if (split >= 0) {
            add(
              { ...m, content: m.content.slice(0, split) },
              "system_static",
              index,
            );
            add(m.content.slice(split), "stable_context", index);
          } else add(m, "system_static", index);
        } else add(m, "message", index);
      }
    } else add({ [key]: value }, "model_configuration");
  }
  return parts;
}
export function linkRequests(
  p: Profile,
  calls: DiagnosticsCall[],
  wire: WireCapture[],
  expected?: "WITHIN_PROVIDER" | "WITHIN_FIXTURE",
) {
  requireThat(validateProfile(p).arm === "secretary", "V3_EXPECTED_SECRETARY");
  const links: {
    seq: number;
    callId: string;
    serialization: "exact" | "json";
    segments: ReturnType<typeof segmentHashes>;
  }[] = [];
  const missing: string[] = [];
  for (const w of wire) {
    if (!w.complete || !w.request || !("value" in w.request.content)) {
      missing.push("WIRE_UNAVAILABLE:" + w.seq);
      continue;
    }
    const raw = w.request.content.value;
    const serialized = Buffer.from(JSON.stringify(w.body));
    const digest = sha(serialized);
    requireThat(
      digest === w.jsonSha256 && serialized.length === w.jsonBytes,
      "S_WIRE_CHANGED",
    );
    const matches = calls.filter(
      (c) => c.request_evidence.reference?.content_version === digest,
    );
    if (
      matches.length !== 1 ||
      wire.filter((x) => x.jsonSha256 === digest).length !== 1
    ) {
      missing.push((matches.length ? "AMBIGUOUS" : "UNMATCHED") + ":" + w.seq);
      continue;
    }
    const call = matches[0],
      { status, reference, semantic } = call.request_evidence;
    if (!reference || !semantic || status !== "available" || !call.budget) {
      missing.push("CALL_UNAVAILABLE:" + call.id);
      continue;
    }
    const role = p.roles.find((b) => b.role === call.role);
    requireThat(
      reference.bytes === String(serialized.length) &&
        reference.media_type === "application/json" &&
        role &&
        w.role === role.role &&
        semantic.role === role.role &&
        w.requestedModel === role.model &&
        w.servedModel === role.servedModel &&
        call.model?.provider === role.provider &&
        call.model.model === role.model &&
        isDeepStrictEqual(semantic.model_config, call.model),
      "S_WIRE_REFERENCE",
    );
    const segments = segmentHashes(w.body);
    requireThat(
      semantic.blocks.length === segments.length &&
        segments.every(({ sha256, bytes, kind }, i) => {
          const block = semantic.blocks[i];
          return (
            block.index === i &&
            block.sha256 === sha256 &&
            block.bytes === bytes &&
            (kind === "message"
              ? [
                  "working_memory",
                  "dynamic_turn_context",
                  "conversation_history",
                ].includes(block.kind)
              : kind === block.kind)
          );
        }),
      "S_WIRE_SEGMENT",
    );
    const chunks = [];
    for (let i = 0; i < serialized.length; i += 4096) {
      const chunk = serialized.subarray(i, i + 4096);
      chunks.push({
        sha256: sha(JSON.stringify(chunk.toString("base64"))),
        bytes: chunk.length,
      });
    }
    requireThat(
      isDeepStrictEqual(chunks, semantic.wire_chunks),
      "S_WIRE_CHUNKS",
    );
    checkLimits(role, call.budget, w.tools.length ? role.toolReserve : 0);
    checkGeneration(role, call.budget, false);
    requireThat(
      w.maxTokens === call.budget.effective_output_tokens,
      "S_WIRE_OUTPUT",
    );
    checkWireGeneration(role, call, w);
    const u = call.usage;
    if (
      u.status === "observed" &&
      u.prompt_tokens !== null &&
      u.cached_input_tokens !== null &&
      u.uncached_input_tokens !== null
    ) {
      requireThat(
        u.prompt_tokens > 0 &&
          u.prompt_tokens === u.cached_input_tokens + u.uncached_input_tokens &&
          u.prompt_tokens === w.usage?.prompt_tokens &&
          u.prompt_tokens <= call.budget.usable_input_tokens,
        "S_USAGE_MISMATCH",
      );
    } else missing.push("USAGE_UNKNOWN:" + call.id);
    if (expected) {
      const live = (w as FormalWire).liveBudget;
      requireThat(
        !w.usageSource &&
          live &&
          live.cap === w.maxTokens &&
          live.usable === call.budget.usable_input_tokens &&
          live.toolReserve === call.budget.tool_reserve_tokens &&
          live.window === call.budget.effective_context_window &&
          live.safety === call.budget.safety_margin_tokens &&
          live.input === role.inputTokens &&
          live.allowed === role.outputTokens,
        "S_FORMAL_BUDGET",
      );
      if (live.status !== expected)
        missing.push("LIVE_USAGE_UNKNOWN:" + call.id);
    } else if (w.budget?.status !== "WITHIN_SCRIPTED")
      missing.push("SCRIPT_BUDGET_UNKNOWN:" + call.id);
    links.push({
      seq: w.seq,
      callId: call.id,
      serialization:
        raw.sha256 === digest && raw.bytes === serialized.length
          ? "exact"
          : "json",
      segments,
    });
  }
  for (const call of calls)
    if (!links.some((l) => l.callId === call.id))
      missing.push("UNBOUND_CALL:" + call.id);
  return { links, missing };
}

/** The held request must already be attributable to a unique native IN_FLIGHT
 * call. Check the final policy before H2 can connect to any upstream. */
export function authorizeCall(
  profile: Profile,
  call: DiagnosticsCall | null,
  r: ScriptRequest,
) {
  const b = profile.roles.find((x) => x.role === r.role);
  requireThat(
    b &&
      call &&
      call.budget &&
      call.role === r.role &&
      call.state === "IN_FLIGHT" &&
      call.model?.provider === b.provider &&
      call.model.model === b.model &&
      call.request_evidence.status === "available" &&
      call.request_evidence.reference?.content_version ===
        sha(JSON.stringify(r.body)),
    "FORMAL_SECRETARY_CALL",
  );
  const d = call.budget;
  checkLimits(b, d, r.tools.length ? b.toolReserve : 0);
  checkGeneration(b, d, false);
  checkWireGeneration(b, call, {
    body: r.body,
    maxTokens: d.effective_output_tokens,
  });
  const rendered = r.messages.find(
    (m) =>
      (m.role === "system" || m.role === "developer") &&
      typeof m.content === "string" &&
      m.content.includes("sole main session"),
  )?.content;
  const bytes =
    typeof rendered === "string"
      ? [
          ...rendered.matchAll(
            /<(?:derived-world-profile|world-recall-data)>[\s\S]*?<\/(?:derived-world-profile|world-recall-data)>/g,
          ),
        ].reduce((n, m) => n + Buffer.byteLength(m[0]), 0)
      : 0;
  requireThat(
    d.world_reserve_tokens ===
      (rendered ? Math.max(0, b.worldReserve - bytes) : 0),
    "FORMAL_SECRETARY_WORLD",
  );
  return call.id;
}
