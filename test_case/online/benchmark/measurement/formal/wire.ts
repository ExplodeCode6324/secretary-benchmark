import { requireThat } from "../../io.ts";
import { inspectRequest, outputCap, estimate } from "../v3/runtime/script.ts";
import { usableInput } from "../v3/config.ts";
import { go, type FormalSpec } from "./contract.ts";
import { category } from "../v3/runtime/reserve.ts";

type Data = Record<string, any>;
// Check the original bytes, including escaped spellings. JSON.parse silently
// overwrites duplicate model, thinking, cap or tool members.
export function parseObject(text: string): Data {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw Error("FORMAL_INVALID_JSON");
  }
  requireThat(
    json && typeof json === "object" && !Array.isArray(json),
    "FORMAL_INVALID_JSON",
  );
  const scopes: Set<string>[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") scopes.push(new Set());
    if (text[i] === "}") scopes.pop();
    if (text[i] !== '"') continue;
    const start = i;
    for (i++; text[i] !== '"'; i++) if (text[i] === "\\") i++;
    let next = i + 1;
    while (/\s/.test(text[next])) next++;
    if (text[next] !== ":") continue;
    const key = JSON.parse(text.slice(start, i + 1)),
      names = scopes.at(-1)!;
    requireThat(!names.has(key), "FORMAL_DUPLICATE_MEMBER");
    names.add(key);
  }
  return json;
}
export function checkCommon(body: Data) {
  requireThat(
    body.model === go.model &&
      !("models" in body) &&
      !("fallback" in body) &&
      !("fallbacks" in body) &&
      !("provider" in body) &&
      (body.n === undefined || body.n === 1),
    "FORMAL_MODEL_DRIFT",
  );
}
export function checkJudge(body: Data, query: string) {
  requireThat(
    body.stream === true &&
      body.thinking?.type === "enabled" &&
      !body.tools &&
      !body.functions &&
      !body.tool_choice &&
      !body.instructions &&
      !body.prompt &&
      !body.context &&
      !body.system &&
      !body.metadata &&
      Array.isArray(body.messages) &&
      body.messages.length === 1 &&
      body.messages[0]?.role === "user" &&
      body.messages[0].content === query &&
      Object.keys(body.messages[0]).length === 2 &&
      query.trim(),
    "FORMAL_JUDGE_WIRE",
  );
}
export function workload(spec: FormalSpec, seq: number, body: Data) {
  const { arm, profile } = spec.plan;
  const request = inspectRequest(arm, seq, body),
    { role, kind, tools } = request;
  const b = profile.roles.find((r) => r.role === role);
  requireThat(b, "FORMAL_ROLE");
  if (arm === "secretary") {
    const off = role === "alignment" || profile.workPolicy === "off-v1";
    requireThat(
      request.stream &&
        body.stream_options?.include_usage === true &&
        (off
          ? body.thinking?.type === "disabled" &&
            !("reasoning_effort" in body) &&
            (role !== "alignment" || !tools.length)
          : body.thinking?.type === "enabled" &&
            body.reasoning_effort === "low"),
      "FORMAL_CORE_THINKING",
    );
  }
  if (arm === "prokbot" && profile.workPolicy === "off-v1") {
    if (kind === "auto_review") {
      // The fixed native approval route selects low independently. This
      // exception cannot be obtained by adding a classifier to a chat turn.
      const proposal = parseObject(request.lastUser).proposed_tool_call;
      requireThat(
        role === "helper" &&
          !request.stream &&
          tools.length === 1 &&
          /^classify_(sand_)?auto_review_action$/.test(tools[0].name) &&
          request.messages.at(-1)?.role === "user" &&
          proposal &&
          typeof proposal === "object" &&
          !Array.isArray(proposal) &&
          typeof proposal.action === "string" &&
          proposal.action.trim() &&
          body.thinking?.type === "enabled" &&
          body.reasoning_effort === "low",
        "FORMAL_PROK_APPROVAL",
      );
    } else
      requireThat(
        body.thinking?.type === "disabled" && body.reasoning_effort === "none",
        "FORMAL_PROK_THINKING",
      );
  }
  const cap = outputCap(body);
  requireThat(cap !== null, "FORMAL_CAP_UNKNOWN");
  if (arm === "secretary" && profile.workPolicy === "off-v1")
    requireThat(
      cap === b.generation?.requestOutputTokens ||
        cap === b.generation?.retryRequestOutputTokens,
      "FORMAL_CORE_CAP",
    );
  const allowed =
    arm === "prokbot" && kind !== "auto_review" ? 4096 : b.outputTokens;
  if (arm === "prokbot" && profile.workPolicy === "off-v1")
    requireThat(cap === allowed, "FORMAL_PROK_CAP");
  requireThat(cap <= allowed, "FORMAL_CAP_EXCEEDED");
  const toolReserve = tools.length ? b.toolReserve : 0;
  const usable = usableInput(b, cap, toolReserve);
  // Independent approximate audit. Secretary's exact native estimator and
  // remaining World reservation are bound by H3's pre-send diagnostics.
  const estimateTokens = estimate(JSON.stringify(body));
  requireThat(
    arm === "secretary" || estimateTokens <= usable,
    "FORMAL_INPUT_EXCEEDED",
  );
  return {
    request,
    budget: {
      cap,
      allowed,
      usable,
      toolReserve,
      estimateTokens,
      safety: b.safetyTokens,
      window: b.effectiveWindow,
      input: b.inputTokens,
      kind: arm === "prokbot" ? category(request) : kind,
      reasoning: body.reasoning_effort ?? null,
      thinking: body.thinking ?? null,
    },
  };
}
export function parseResponse(raw: string, stream: boolean, disabled = false) {
  const frames: Data[] = [];
  if (stream) {
    let done = false;
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim() || line.startsWith(":")) continue;
      requireThat(!done && line.startsWith("data:"), "FORMAL_SSE_FORMAT");
      const item = line.slice(5).trim();
      if (item === "[DONE]") done = true;
      else frames.push(parseObject(item));
    }
    requireThat(done, "FORMAL_INCOMPLETE_SSE");
  } else frames.push(parseObject(raw));
  requireThat(
    frames.length &&
      frames.every(
        (f) =>
          !f.error &&
          typeof f.id === "string" &&
          f.id.trim() &&
          f.model === go.served &&
          Array.isArray(f.choices),
      ),
    "FORMAL_SERVICE_IDENTITY",
  );
  const ids = [...new Set<string>(frames.map((f) => f.id))];
  // OpenCode Go may wrap a stable inner stream in an empty role frame
  // and a usage-only trailer. Do not accept two independent answers.
  if (ids.length > 1) {
    const header = frames[0].choices[0]?.delta,
      last = frames.at(-1)!;
    requireThat(
      stream &&
        ids.length === 2 &&
        header?.role === "assistant" &&
        !header.content &&
        !header.tool_calls &&
        !header.reasoning_content &&
        frames[0].choices.length === 1 &&
        last.id === ids[0] &&
        !last.choices.length &&
        frames.slice(1, -1).every((f) => f.id === ids[1]),
      "FORMAL_UNSTABLE_RESPONSE",
    );
  }
  const choices: Data[] = frames.flatMap((f) => f.choices);
  const finished = choices.filter((c) => c.finish_reason != null);
  requireThat(
    choices.every(
      (c) => c.index === 0 && (!c.delta?.role || c.delta.role === "assistant"),
    ) &&
      finished.length === 1 &&
      finished[0] === choices.at(-1) &&
      typeof finished[0].finish_reason === "string" &&
      (stream || choices[0].message?.role === "assistant"),
    "FORMAL_INCOMPLETE_RESPONSE",
  );
  const usage: Data | null = frames.at(-1)!.usage ?? null;
  if (disabled)
    requireThat(
      choices.every((c) =>
        [c.delta, c.message].every(
          (m) =>
            !m?.reasoning_content &&
            !m?.reasoning &&
            !m?.reasoning_details?.length,
        ),
      ) &&
        frames.every(({ usage }) =>
          [
            usage?.completion_tokens_details?.reasoning_tokens,
            usage?.opencode?.tokens?.reasoning,
            usage?.reasoning_tokens,
          ].every((v) => v == null || v === 0),
        ),
      "FORMAL_UNEXPECTED_REASONING",
    );
  if (usage?.opencode?.billing_source != null)
    requireThat(
      ["go", "balance"].includes(usage.opencode.billing_source),
      "FORMAL_UNEXPECTED_BILLING",
    );
  return {
    ids,
    model: frames[0].model as string,
    usage,
    finish: finished[0].finish_reason as string,
  };
}
