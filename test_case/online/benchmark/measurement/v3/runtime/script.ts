import { getEncoding } from "js-tiktoken";
import { classifyRequestKind } from "../../../pi/broker.ts";
import { classifyProkBotRequestRole } from "../../../prokbot/broker.ts";
import { requireThat } from "../../../io.ts";
import { usableInput } from "../config.ts";
import type { Arm, Profile, Role } from "../contract.ts";

type ObjectData = Record<string, unknown>;
export type ScriptRequest = {
  arm: Arm;
  seq: number;
  body: ObjectData;
  stream: boolean;
  messages: ObjectData[];
  system: string;
  lastUser: string;
  turn: ObjectData[];
  tools: { name: string; parameters?: unknown }[];
  role: Role;
  kind: string;
};
export type ScriptReply = {
  text?: string;
  calls?: { name: string; args: ObjectData; id?: string }[];
  /** Override only for scripted usage/cache and fault tests. Null omits usage. */
  usage?: ObjectData | null;
  servedModel?: string;
};
export function flattenContent(part: unknown): string {
  if (typeof part === "string") return part;
  if (Array.isArray(part))
    return part
      .map((p) => (typeof p === "string" ? p : (p?.text ?? p?.content ?? "")))
      .join("\n");
  return "";
}
const reviewTool = (name: string) =>
  name === "classify_auto_review_action" ||
  name === "classify_sand_auto_review_action";
const summaryPrefix =
  "<user_query>\n<summary_request>\nPlease summarize the conversation so far.";

export function inspectRequest(
  arm: Arm,
  seq: number,
  body: ObjectData,
): ScriptRequest {
  const { messages } = body;
  requireThat(
    Array.isArray(messages) &&
      messages.length &&
      messages.every((m) => typeof m?.role === "string") &&
      (body.tools === undefined || Array.isArray(body.tools)) &&
      (body.stream === undefined || typeof body.stream === "boolean"),
    "V3_REQUEST_FORMAT",
  );
  const tools = (body.tools ?? []).map((t) => {
    const fn = t?.function ?? t;
    requireThat(typeof fn?.name === "string", "V3_TOOL_FORMAT");
    return { name: fn.name as string, parameters: fn.parameters as unknown };
  });
  const names = tools.map((t) => t.name);
  const system = messages
    .filter((m) => m.role === "system" || m.role === "developer")
    .map((m) => flattenContent(m.content))
    .join("\n");
  const index = messages.findLastIndex((m) => m.role === "user");
  const lastUser = flattenContent(messages[index]?.content);
  let role: Role = "main",
    kind: string;
  if (arm === "pi") {
    // pi 0.87.0 builds a standalone compaction context with no tools.
    if (
      !names.length &&
      system.startsWith("You are a context summarization assistant.")
    ) {
      kind = "pi_summary";
      role = "summary";
    } else {
      kind = classifyRequestKind(names, system);
      if (kind !== "main") role = "helper";
    }
  } else if (arm === "prokbot") {
    // A native compaction request retains the full main tool set. Match the
    // current user envelope only, never a historical request or policy prose.
    if (names.some(reviewTool)) kind = "auto_review";
    else if (body.stream === true && names.includes("SendToUser")) {
      kind =
        index === messages.length - 1 && lastUser.startsWith(summaryPrefix)
          ? "compaction_summary"
          : "main_chat";
    } else kind = classifyProkBotRequestRole(body, names, system);
    if (kind === "compaction_summary") role = "summary";
    else if (kind === "memory_extraction") role = "extraction";
    else if (kind === "auto_review" || kind === "dreaming_consolidation")
      role = "helper";
  } else {
    if (system.startsWith("CONSCIOUSNESS:")) role = "summary";
    else if (system.startsWith("COMMITMENT_EXTRACTION:")) role = "extraction";
    else if (system.startsWith("ALIGNMENT_V1.")) role = "alignment";
    else if (
      system.includes("TASK_EXECUTOR") &&
      names.includes("submit_result")
    )
      role = "task";
    kind = role;
  }
  return {
    arm,
    seq,
    body,
    stream: body.stream === true,
    messages,
    system,
    lastUser,
    turn: messages.slice(index + 1),
    tools,
    role,
    kind,
  };
}

// The offline shapes follow Core's fixture stream and the v2 D2 endpoint.
// Deliberate action/approval scenarios must supply their own frozen script.
export function autoReviewReply(
  r: ScriptRequest,
  decision: "ALLOW" | "BLOCK",
): ScriptReply {
  const name = r.tools.find((t) => reviewTool(t.name))?.name;
  requireThat(
    r.arm === "prokbot" && r.kind === "auto_review" && name && !r.stream,
    "V3_INVALID_AUTO_REVIEW",
  );
  return {
    calls: [
      {
        name,
        args: {
          decision,
          reason: "Scripted isolated test decision.",
          blocked_effect:
            decision === "ALLOW" ? "none" : "destructive_data_loss",
          outbound_authorization: "not_outbound",
          ...(decision === "BLOCK"
            ? { proposed_allow_rule: "Review isolated test action." }
            : {}),
        },
      },
    ],
  };
}
export function defaultReply(r: ScriptRequest): ScriptReply {
  const { kind, lastUser, turn } = r;
  switch (kind) {
    case "summary": {
      const summary = "Synthetic maintenance summary.";
      const prev = JSON.parse(lastUser).previous_items?.find(
        (i: ObjectData) => i.summary === summary,
      );
      return {
        text: JSON.stringify({
          items: [
            {
              tier: "ACTIVE",
              summary,
              item_id: prev?.item_id,
              goals: [],
              constraints: [],
              decisions: [],
              open_questions: [],
              unfulfilled_commitments: [],
              task_refs: [],
              pending_owner: "MAIN",
            },
          ],
        }),
      };
    }
    case "extraction":
      return { text: '{"quotes":[]}' };
    case "alignment":
      return {
        text: JSON.stringify({
          assessments: JSON.parse(lastUser).sources.map(
            ({ key }: { key: string }) => ({
              id: key,
              verdict: "uncertain",
              reason: "scripted fixture",
            }),
          ),
          proposals: [],
        }),
      };
    case "task": {
      const packet = r.messages.findLast(
        (m) =>
          m.role === "user" &&
          flattenContent(m.content).includes('"secretary.agent-task.v1"'),
      );
      const { assignment } = JSON.parse(flattenContent(packet?.content));
      return {
        calls: [
          {
            name: "submit_result",
            args: {
              outcome: "SUCCEEDED",
              summary: "Scripted test result",
              criteria: assignment.acceptance_criteria.map(
                ({ id }: { id: string }) => ({
                  id,
                  met: true,
                  evidence: "Synthetic fixture only",
                }),
              ),
              artifacts: [],
              limitations: ["Synthetic fixture only"],
            },
          },
        ],
      };
    }
    case "direct_helper":
      return { text: '{"operations":[]}' };
    case "child_helper":
      return { text: "No scripted updates." };
    case "model_test":
      return { text: "OK" };
    case "memory_extraction":
      return {
        text: (r.system + lastUser).includes(
          "<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>",
        )
          ? '{"approved":true}'
          : '{"changes":[]}',
      };
    case "pi_summary":
    case "compaction_summary":
      return { text: "Synthetic conversation summary." };
    case "auto_review":
      throw Error("V3_EXPLICIT_AUTO_REVIEW_REQUIRED");
    case "main_chat":
      if (
        r.tools.some((t) => t.name === "SendToUser") &&
        !turn.some(
          (m) =>
            (m.role === "tool" &&
              flattenContent(m.content).includes('source="SendToUser"')) ||
            (Array.isArray(m.tool_calls) &&
              m.tool_calls.some((t) => t.function?.name === "SendToUser")),
        )
      )
        return {
          calls: [
            {
              name: "SendToUser",
              args: { type: "text", content: "Scripted acknowledgement." },
            },
          ],
        };
  }
  return { text: "Scripted acknowledgement." };
}

let tokenizer: ReturnType<typeof getEncoding> | undefined;
export function estimate(text: string) {
  tokenizer ??= getEncoding("cl100k_base");
  let count = 0;
  for (let i = 0; i < text.length; i += 1024)
    count += tokenizer.encode(text.slice(i, i + 1024), [], []).length;
  return count;
}
export function outputCap(body: ObjectData) {
  const caps = [body.max_tokens, body.max_completion_tokens].filter(
    (v) => v !== undefined,
  );
  if (!caps.length) return null;
  const v = caps[0];
  requireThat(
    caps.length === 1 &&
      typeof v === "number" &&
      Number.isSafeInteger(v) &&
      v > 0,
    "V3_OUTPUT_CONFLICT",
  );
  return v;
}
export function budgetCheck(
  profile: Profile,
  r: ScriptRequest,
  prompt: number | null,
) {
  requireThat(profile.arm === r.arm, "V3_ARM_CONFLICT");
  if (prompt !== null && (!Number.isSafeInteger(prompt) || prompt <= 0))
    prompt = null;
  const role = profile.roles.find((b) => b.role === r.role);
  const maxTokens = outputCap(r.body);
  if (!role)
    return {
      role: r.role,
      maxTokens,
      status: "UNOBSERVED",
      reason: "NO_ROLE_PROFILE",
    } as const;
  requireThat(r.body.model === role.model, "V3_MODEL_DRIFT");
  if (maxTokens === null)
    return {
      role: r.role,
      maxTokens,
      status: "UNOBSERVED",
      reason: "NO_OUTPUT_CAP",
    } as const;
  const limit =
    profile.arm === "secretary"
      ? r.role === "summary" || r.role === "alignment"
        ? role.generation?.retryRequestOutputTokens
        : role.generation?.requestOutputTokens
      : role.outputTokens;
  requireThat(limit, "V3_GENERATION_TIERS");
  const toolReserve = r.tools.length ? role.toolReserve : 0;
  const usable = usableInput(role, maxTokens, toolReserve);
  const status =
    maxTokens > limit ||
    maxTokens > role.outputTokens ||
    usable < 0 ||
    (prompt !== null && prompt > usable)
      ? "EXCEEDED"
      : prompt === null
        ? "UNOBSERVED"
        : "WITHIN_SCRIPTED";
  return {
    role: r.role,
    status,
    maxTokens,
    usable,
    toolReserve,
    prompt,
    limit,
    safety: role.safetyTokens,
    worldUpperBound: role.worldReserve,
    effectiveWindow: role.effectiveWindow,
  } as const;
}
export function encodeReply(
  model: string,
  r: ScriptRequest,
  reply: ScriptReply,
  created = Math.floor(Date.now() / 1000),
) {
  const calls =
    reply.calls?.map(({ name, args, id }, i) => {
      requireThat(
        r.tools.some((t) => t.name === name),
        "V3_UNDECLARED_TOOL",
      );
      return {
        id: id ?? "call_v3_" + r.seq + "_" + i,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      };
    }) ?? [];
  requireThat(
    calls.length
      ? new Set(calls.map((c) => c.id)).size === calls.length
      : typeof reply.text === "string",
    "V3_SCRIPT_REPLY",
  );
  const finish_reason = calls.length ? "tool_calls" : "stop";
  const reasoning_content =
    (r.body.thinking as { type?: string } | undefined)?.type === "disabled" ||
    r.body.reasoning_effort === "none"
      ? undefined
      : "Scripted fixture.";
  const message = {
    role: "assistant",
    reasoning_content,
    content: reply.text ?? null,
    ...(calls.length ? { tool_calls: calls } : {}),
  };
  const id = "chatcmpl-v3-" + r.seq;
  const base = { id, created, model };
  const prompt = estimate(JSON.stringify(r.body)),
    output = estimate(JSON.stringify(message));
  const usage =
    reply.usage === undefined
      ? {
          prompt_tokens: prompt,
          // The local script has no prompt cache. Leave caller-supplied
          // usage untouched so missing provider counters stay unknown.
          ...(r.arm === "secretary"
            ? { prompt_tokens_details: { cached_tokens: 0 } }
            : {}),
          completion_tokens: output,
          total_tokens: prompt + output,
        }
      : reply.usage;
  if (!r.stream)
    return {
      usage,
      mediaType: "application/json",
      bytes: Buffer.from(
        JSON.stringify({
          ...base,
          object: "chat.completion",
          choices: [{ index: 0, message, finish_reason }],
          ...(usage ? { usage } : {}),
        }),
      ),
    };
  const event = (choices: unknown[], stats?: ObjectData) =>
    "data: " +
    JSON.stringify({
      ...base,
      object: "chat.completion.chunk",
      choices,
      ...(stats ? { usage: stats } : {}),
    }) +
    "\n\n";
  const piece = (delta: ObjectData) =>
    event([{ index: 0, delta, finish_reason: null }]);
  const text =
    piece({ role: "assistant", reasoning_content }) +
    (reply.text ? piece({ content: reply.text }) : "") +
    (calls.length
      ? piece({ tool_calls: calls.map((c, index) => ({ index, ...c })) })
      : "") +
    event([{ index: 0, delta: {}, finish_reason }]) +
    (usage ? event([], usage) : "") +
    "data: [DONE]\n\n";
  return { usage, mediaType: "text/event-stream", bytes: Buffer.from(text) };
}
