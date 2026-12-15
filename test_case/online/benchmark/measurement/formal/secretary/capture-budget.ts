/** The Core policy ID hashes insertion-ordered JSON. Only the empty initial
 * request of the frozen formal pair is supported here. No tokenizer, request
 * estimation, credentials or Core module are used by the host. */
import { isDeepStrictEqual as equal } from "node:util";
import { getBuiltinModel } from "@earendil-works/pi-ai/providers/all";
import { requireThat as check, sha } from "../../../io.ts";
import { usableInput, validateProfile } from "../../v3/config.ts";
import type { Profile, RoleBudget } from "../../v3/contract.ts";
import { workPolicy } from "../../v3/pair.ts";
import type { Readback } from "../../v3/secretary/budget.ts";

const invalid = "FORMAL_CAPTURE_BUDGET";
const fingerprint = (value: unknown) => sha(JSON.stringify(value));

// pi-ai 0.87.0, mapped as in worker.ts, projected in Core modelPolicy order.
// Replace baseUrl in place to preserve its position, including in the raw ID.
export function checkCaptureModel(model: unknown) {
  check(
    fingerprint(model) ===
      "0c88310d4f53da5df5b51a5650d145689fb9b90134df82ce24e86575d37b3036",
    invalid,
  );
}
export function captureModel(b: RoleBudget) {
  check(
    b.provider === "opencode-go" && b.model === "deepseek-v4.1-flash",
    invalid,
  );
  const m = getBuiltinModel(b.provider, b.model);
  check(
    m &&
      m.provider === b.provider &&
      m.id === b.model &&
      m.api === "openai-completions" &&
      m.contextWindow === b.catalogWindow &&
      m.maxTokens === b.catalogOutput &&
      m.baseUrl === "https://opencode.ai/zen/go/v1" &&
      m.thinkingLevelMap?.off === null,
    invalid,
  );
  const model = {
    provider: m.provider,
    api: m.api,
    baseUrl: "<capture>",
    model: m.id,
    contextWindow: m.contextWindow,
    maxTokens: m.maxTokens,
    compat: m.compat,
    reasoning: m.reasoning,
    thinkingLevelMap: { ...m.thinkingLevelMap, off: "none" },
    samplingParams: m.samplingParams,
    input: m.input,
    inputLimits: m.inputLimits,
  };
  checkCaptureModel(model);
  return model;
}

// Construct independently of every readback field. Both the limits and the
// absence of reductions follow from validateProfile's exact pair comparison.
function expected(p: Profile, b: RoleBudget) {
  const { role } = b;
  const { target, normal, forced } = p.secretary!;
  const {
    requestOutputTokens: output,
    retryRequestOutputTokens,
    reasoning,
  } = b.generation!;
  const config = {
    policy: p.policyVersion,
    estimatorProfile:
      "js-tiktoken-1.0.21:cl100k_base+o200k_base:message-parts:chunk512-max*1.25+256:word256-byte-fallback",
    contextLimit: b.effectiveWindow,
    inputLimit: b.inputTokens,
    outputLimit: b.outputTokens,
    toolReserve: b.toolReserve,
    safetyTokens: b.safetyTokens,
    safetyRatio: 0.05,
    target,
    normal,
    forced,
    outputTokens: output,
    retryOutputTokens: retryRequestOutputTokens ?? null,
    reasoning,
    reasoningExplicit: true,
  };
  const policy = {
    version: 1,
    tier: "initial",
    initial_request_output_tokens: output,
    retry_request_output_tokens: config.retryOutputTokens,
    deployment_context_window: b.effectiveWindow,
    input_limit_tokens: b.inputTokens,
    role_output_limit_tokens: b.outputTokens,
    business_output_limit_tokens: null,
    requested_reasoning: reasoning,
    adapter_reasoning: reasoning,
    reasoning_fallback: null,
    reasoning_token_limit: "unsupported",
    reduction_reasons: [],
    ...(role === "main" ? { memory_layout_version: 2 } : {}),
  };
  return { config, role, policy, output };
}

/** Host launch and close supply the actual endpoint. On offline replay the
 * authenticated host receipt must additionally bind the recorded raw IDs. */
export function captureBudget(
  profile: Profile,
  readback: Readback[],
  baseUrl?: string,
) {
  try {
    const p = validateProfile(profile);
    check(
      p.arm === "secretary" &&
        p.workPolicy === workPolicy &&
        Array.isArray(readback) &&
        readback.length === p.roles.length &&
        (baseUrl === undefined ||
          /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(baseUrl)),
      invalid,
    );
    const main = captureModel(p.roles.find((b) => b.role === "main")!);
    const task = captureModel(p.roles.find((b) => b.role === "task")!);
    return p.roles.map((b, i) => {
      const inputs = expected(p, b);
      const { role, config, policy, output } = inputs;
      const model = role === "task" ? task : main;
      const row = readback[i];
      const { policy_id: raw, estimated_tokens: estimate } = row.empty;
      const usable = usableInput(b, output, 0);
      const retry = config.retryOutputTokens;
      check(
        typeof raw === "string" &&
          /^[a-f0-9]{64}$/.test(raw) &&
          Number.isSafeInteger(estimate) &&
          estimate > 0 &&
          estimate <= usable &&
          equal(row, {
            role,
            provider: model.provider,
            model: model.model,
            config,
            empty: {
              role,
              policy_id: raw,
              generation_policy: policy,
              estimated_tokens: estimate,
              occupancy: estimate / usable,
              usable_input_tokens: usable,
              requested_output_tokens: output,
              effective_output_tokens: output,
              catalog_context_window: model.contextWindow,
              catalog_max_output_tokens: model.maxTokens,
              effective_context_window: b.effectiveWindow,
              tool_reserve_tokens: 0,
              world_reserve_tokens: 0,
              safety_margin_tokens: b.safetyTokens,
              deployment_limit_verified: true,
              count_method: "utf8_bytes_upper_estimate_v1",
              count_source: "conservative_fallback",
              fallback_reason: "UNCALIBRATED_PROVIDER_BYTE_FALLBACK",
            },
            ...(retry === null ? {} : { summary: [output, retry] }),
          }) &&
          JSON.stringify({
            config: row.config,
            role: row.role,
            policy: row.empty.generation_policy,
            output: row.empty.effective_output_tokens,
          }) === JSON.stringify(inputs),
        invalid,
      );
      // No vision_profile on an empty request. JSON also omits samplingParams
      // when absent. Preserve every null and the producer's nested key order.
      if (baseUrl !== undefined)
        check(
          raw === fingerprint({ ...inputs, model: { ...model, baseUrl } }),
          invalid,
        );
      return { role, raw, stable: fingerprint({ ...inputs, model }) };
    });
  } catch {
    throw Error(invalid);
  }
}
