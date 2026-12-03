import { classifyProkV9ShellResult, prokV9SseDeltaMode, prokV9SseResponseIdMode } from "./prok-v9-shell.ts";
import type { ProkSseDeltaMode, ProkSseResponseIdMode } from "./prok-v5-turns.ts";
import { prokV9Condition, prokV8Condition as inheritedV8Condition } from "./prok-zero-reasoning.ts";
import { feedbackModeForCondition } from "./prok-v8-feedback.ts";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import { finished } from "node:stream/promises";
import { isDeepStrictEqual } from "node:util";
import { noLinks, requireThat, sha, syncDir } from "../io.ts";
import { bound, dir, put, save, seal } from "./files.ts";
import { classifyRequestKind, parseSseOutcome } from "../pi/broker.ts";
import { classifyProkBotRequestRole } from "../prokbot/broker.ts";
import { goResponseMeter, goTariff } from "../stage-c-go-provider.ts";
import { nativeProkOutputLimit, nativeProkWire, prokNativeCondition, scopedNativeProkTool } from "./prok-native-wire.ts";
import { bindReviewAction, prokGoOutputLimit, prokGoOutputPolicy, prokGoReviewPin, prokGoReviewWire, validateReviewResult, type PendingProkReview } from "./prok-go-review.ts";
import { checkProkGroup, prokV5Names, prokV5IncomingAddress, type ProkV5Call, type ProkV5Probe } from "./prok-v5-policy.ts";
import { archivedProkV5Turn, parseProkV5Json, ProkV5TurnLedger, isProkV5Family, archivedToolTurn, ProkTurnLedger, prokZeroSettings } from "./prok-zero-reasoning.ts";
import { isProkRouted, prokGoRoutingBinding, prokMultitaskOffCondition, prokGoInbound } from "./prok-go-routing.ts";
import {
  comparisonCeiling,
  directEndpoint,
  directModel,
  goWorkRoute,
  isProkGoReview,
  nativeIntegration,
  validateGoWork,
  workLimits,
  type Comparison,
  type WorkRole,
} from "./comparison.ts";
import { secretaryCapacityPolicy } from "./secretary-capacity.ts";

const allowedFields = new Set([
  "model",
  "messages",
  "stream",
  "stream_options",
  "max_tokens",
  "thinking",
  "reasoning_effort",
  "temperature",
  "tools",
  "tool_choice",
  "top_p",
  "frequency_penalty",
  "presence_penalty",
  "stop",
  "response_format",
]);
const validCount = (v: any): v is number => Number.isSafeInteger(v) && v >= 0;
const boundedBytes = 16 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function estimateGoWork(tariff: NonNullable<Comparison["tariff"]>, usage: any, from: number, to: number) {
  const directHit = usage.prompt_cache_hit_tokens;
  const directMiss = usage.prompt_cache_miss_tokens;
  const goHit = usage.prompt_tokens_details?.cached_tokens;
  const hit = goHit ?? directHit;
  if (!validCount(hit) || hit > usage.prompt_tokens ||
    (directHit !== undefined && directHit !== hit) ||
    (directMiss !== undefined && directMiss !== usage.prompt_tokens - hit)) return null;
  const base = (hit * tariff.cacheHit + (usage.prompt_tokens - hit) * tariff.cacheMiss + usage.completion_tokens * tariff.output) / 1e6;
  return goTariff(2 * base, from, Math.max(from, to));
}

export function nativeRequestRole(native: "pi" | "prokbot", body: any) {
  const tools = Array.isArray(body?.tools) ? body.tools.map((t: any) => String(t?.function?.name ?? "")) : [];
  const system = Array.isArray(body?.messages) ? body.messages
    .filter((m: any) => m?.role === "system" || m?.role === "developer")
    .map((m: any) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n") : "";
  if (native === "pi") {
    if (!tools.length && system.startsWith("You are a context summarization assistant.")) return "native_compaction";
    return classifyRequestKind(tools, system);
  }
  // The native main prompt itself discusses auto-review. Its conversation
  // tools, not that incidental text, distinguish it from the reviewer.
  if (tools.includes("Shell") && tools.includes("SendToUser")) return "main_chat";
  return classifyProkBotRequestRole(body, tools, system);
}

function policyWitness(body: any, v5 = false) {
  return { fields: Object.keys(body ?? {}).sort(), model: body?.model, stream: body?.stream ?? null,
    thinking: body?.thinking ?? null, effort: body?.reasoning_effort ?? null, temperature: body?.temperature ?? null,
    maxTokens: body?.max_tokens ?? null, maxCompletionTokens: body?.max_completion_tokens ?? null,
    tools: Array.isArray(body?.tools) ? body.tools.map((t: any) => t?.function?.name ?? null) : [],
    declarationSha256: Object.hasOwn(body ?? {}, "tools") ? bound(body.tools) : null,
    scopedToolSchemas: Array.isArray(body?.tools) ? body.tools.filter((t: any) =>
      (v5 ? prokV5Names : ["SendToUser", "Shell", "Read"]).includes(t?.function?.name)).map((t: any) => ({ name: t.function.name, parameters: t.function.parameters })) : [] };
}

function piFallbackExpected(content: string) {
  const text = content.trim();
  if (/^nothing to save[.!]?$/i.test(text)) return false;
  for (const candidate of [text, text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1],
    text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)]) {
    try { if (candidate && Array.isArray(JSON.parse(candidate).operations)) return false; }
    catch { /* Different native extract form may still match. */ }
  }
  return true;
}

function assertVisibleWire(body: unknown, blocked: string[]) {
  const blockedValue = (v: any): boolean =>
    typeof v === "string"
      ? blocked.some((s) => (s.length < 8 ? v === s : v.includes(s)))
      : v !== null &&
        typeof v === "object" &&
        Object.values(v).some(blockedValue);
  requireThat(
    !blockedValue(body),
    "Undelivered event or evaluator sentinel in transmitted request",
  );
}

function validateWire(
  body: any,
  policy: WorkRole,
  blocked: string[],
  replay: Map<string, string>,
  modelId: string,
  nativeWire = false,
  review = false,
  exactOutputTokens?: number,
  verifiedToolReplay = false,
) {
  assertVisibleWire(body, blocked);
  requireThat(
    body &&
      Object.keys(body).every((k) => allowedFields.has(k) || (review && k === "parallel_tool_calls")) &&
      body.model === modelId &&
      body.stream === !review &&
      Object.keys(body.thinking ?? {}).length === 1 &&
      body.thinking.type === "enabled" &&
      body.reasoning_effort === policy.effort &&
      (policy.temperature === null
        ? !Object.hasOwn(body, "temperature")
        : body.temperature === policy.temperature) &&
      (nativeWire || (validCount(body.max_tokens) &&
        (exactOutputTokens !== undefined
          ? body.max_tokens === exactOutputTokens
          : body.max_tokens > 0 && body.max_tokens <= workLimits.outputTokens))) &&
      (!Object.hasOwn(body, "stream_options") ||
        (Object.keys(body.stream_options ?? {}).length === 1 &&
          body.stream_options.include_usage === true)),
    "Unapproved DeepSeek wire settings",
  );
  const declared = new Set<string>();
  if (Object.hasOwn(body, "tools")) {
    requireThat(Array.isArray(body.tools), "Invalid tools declaration");
    for (const tool of body.tools) {
      const name = tool?.function?.name;
      requireThat(
        tool?.type === "function" &&
          (nativeWire || policy.tools.includes(name)) &&
          !declared.has(name),
        "Unapproved tool in DeepSeek request",
      );
      declared.add(name);
    }
  }
  requireThat(
    !Object.hasOwn(body, "tool_choice") ||
      ["auto", "none", "required"].includes(body.tool_choice) ||
      (body.tool_choice?.type === "function" &&
        declared.has(body.tool_choice.function?.name)),
    "Unapproved tool choice",
  );
  requireThat(
    Array.isArray(body.messages) && body.messages.length > 0,
    "Missing DeepSeek messages",
  );
  const turnTools = new Set<string>();
  for (const msg of body.messages) {
    const textParts =
      msg?.role === "user" &&
      Array.isArray(msg.content) &&
      msg.content.length > 0 &&
      msg.content.every(
        (part: any) =>
          part?.type === "text" &&
          typeof part.text === "string" &&
          Object.keys(part).length === 2,
      );
    requireThat(
      msg &&
        ["system", "user", "assistant", "tool"].includes(msg.role) &&
        (typeof msg.content === "string" ||
          textParts ||
          (msg.role === "assistant" && msg.content == null)),
      "Unsupported DeepSeek message",
    );
    if (msg.role === "tool") {
      requireThat(
        turnTools.delete(msg.tool_call_id),
        "Unmatched DeepSeek tool result",
      );
    } else if (msg.role === "assistant" && Object.hasOwn(msg, "tool_calls")) {
      requireThat(
        Array.isArray(msg.tool_calls) &&
          msg.tool_calls.length > 0 &&
          ((typeof msg.reasoning_content === "string" && msg.reasoning_content.length > 0) ||
            (verifiedToolReplay && !Object.hasOwn(msg, "reasoning_content"))),
        "Missing DeepSeek tool-turn reasoning replay",
      );
      for (const call of msg.tool_calls) {
        requireThat(
          call?.type === "function" &&
            typeof call.id === "string" &&
            call.id &&
            policy.tools.includes(call.function?.name) &&
            typeof call.function.arguments === "string" &&
            !turnTools.has(call.id),
          "Invalid replayed tool call",
        );
        requireThat(
          verifiedToolReplay || !replay.has(call.id) || replay.get(call.id) === msg.reasoning_content,
          "Changed DeepSeek tool-turn reasoning replay",
        );
        turnTools.add(call.id);
      }
    }
  }
  requireThat(turnTools.size === 0, "Missing DeepSeek tool results");
}

// Comments and transport chunks are not model frames and cannot reset the idle
// timer. Emitted frames retain their exact bytes and [DONE] is held for settlement.
export async function streamDeepSeek(options: {
  url: string;
  wire: Buffer;
  key?: string;
  signal: AbortSignal;
  returnModel: string;
  observeIdentity: (model: string, fingerprint: string | null) => void;
  goMeter?: ReturnType<typeof goResponseMeter>;
  routing?: { "x-opencode-session"?: string; "User-Agent"?: string };
  assertTool?: (name: string, complete: boolean, argumentsJson?: string) => void;
  holdToolFrames?: boolean;
  holdAll?: boolean;
  preserveResponse?: boolean;
  verifiedZero?: boolean;
  groupedMain?: boolean;
  sseDeltaMode?: ProkSseDeltaMode;
  sseResponseIdMode?: ProkSseResponseIdMode;
  captureAssistant?: boolean;
  classify?: (reply: any) => "ALLOW" | "BLOCK";
  forward: (frame: Buffer, signal: AbortSignal) => Promise<void>;
  times?: { firstByteMs: number; interFrameMs: number; sendMs: number };
}) {
  const times = options.times ?? workLimits;
  const began = performance.now(),
    abort = new AbortController();
  const signal = AbortSignal.any([
    options.signal,
    abort.signal,
    AbortSignal.timeout(times.sendMs),
  ]);
  const chunks: Buffer[] = [],
    calls = new Map<number, { id: string; name: string; argumentsJson: string }>();
  const held: Buffer[] = [];
  let byteCount = 0,
    status: number | null = null,
    contentType: string | null = null,
    rawComplete = false,
    invalidStream: unknown,
    verdict: "ALLOW" | "BLOCK" | null = null,
    requestId: string | null = null,
    providerResponseId: string | null = null,
    firstByteMs: number | null = null,
    firstFrameMs: number | null = null,
    finish: string | null = null,
    model: string | null = null,
    fingerprint: string | null = null,
    usage: any = null,
    usageFrames = 0,
    terminalUsage = false,
    confirmedZero = false,
    assistantContent = "",
    reasoning = "",
    done: Buffer | undefined,
    hold: string | null = null;
  let idle: NodeJS.Timeout;
  const arm = (ms: number, code: string) => {
    clearTimeout(idle);
    idle = setTimeout(() => abort.abort(Error(code)), ms);
  };
  arm(times.firstByteMs, "DEEPSEEK_FIRST_BYTE_TIMEOUT");
  try {
    const reply = await fetch(options.url, {
      method: "POST",
      redirect: options.preserveResponse ? "manual" : "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "secretary-benchmark/1",
        ...options.routing,
        ...(options.key ? { Authorization: "Bearer " + options.key } : {}),
      },
      body: new Uint8Array(options.wire),
    });
    status = reply.status;
    contentType = reply.headers.get("content-type");
    requestId =
      reply.headers.get("x-request-id") ?? reply.headers.get("request-id");
    if (options.goMeter && !options.preserveResponse)
      requireThat(!reply.redirected && !(status >= 300 && status < 400), "Go comparison upstream redirect refused");
    const expectedType = options.classify ? "application/json" : "text/event-stream";
    const typeOk = contentType?.split(";")[0].trim() === expectedType;
    if (!options.preserveResponse) {
      requireThat(!reply.ok || typeOk, "Unexpected DeepSeek response media type");
      requireThat(reply.body, "Missing DeepSeek response body");
    }
    let pending: Uint8Array = Buffer.alloc(0);
    const consumeSse = async (chunk: Uint8Array) => {
      pending = Buffer.concat([pending, chunk]);
      // SSE permits either LF or CRLF line endings. Scan bytes, not decoded
      // chunks: UTF-8 characters may straddle network chunks.
      const bytes = Buffer.from(
        pending.buffer,
        pending.byteOffset,
        pending.byteLength,
      );
      const separator = /\r?\n\r?\n/g;
      const lines = bytes.toString("latin1");
      let last = 0;
      for (const match of lines.matchAll(separator)) {
        const end = match.index! + match[0].length;
        const frame = bytes.subarray(last, end);
        last = end;
        const text = utf8.decode(frame), records = text.split(/\r?\n/);
        // The exact entity is forwarded in this condition, including comments.
        // Refuse ambiguous SSE framing that another decoder could read as data.
        if (options.preserveResponse) requireThat(!/\r(?!\n)/.test(text) &&
          records.every((line) => !line || line.startsWith(":") || line.startsWith("data:")), "Unsupported ProkBot Go SSE framing");
        const data = records
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, ""))
          .join("\n");
        if (!data) continue;
        requireThat(!done, "DeepSeek data after stream terminator");
        arm(times.interFrameMs, "DEEPSEEK_INTER_FRAME_TIMEOUT");
        if (data === "[DONE]") {
          done = frame;
          continue;
        }
        firstFrameMs ??= Math.round(performance.now() - began);
        const event = options.groupedMain ? parseProkV5Json(data) : JSON.parse(data);
        requireThat(
          !event.error && Array.isArray(event.choices),
          "Malformed DeepSeek response frame",
        );
        if (event.model !== undefined) {
          requireThat(
            event.model === options.returnModel,
            "Unexpected served DeepSeek identity",
          );
          model = event.model;
        }
        if (event.system_fingerprint != null) {
          requireThat(
            typeof event.system_fingerprint === "string" &&
              (!fingerprint || event.system_fingerprint === fingerprint),
            "DeepSeek fingerprint changed within stream",
          );
          fingerprint = event.system_fingerprint;
        }
        requireThat(model, "Missing DeepSeek stream model identity");
        options.observeIdentity(model, fingerprint);
        options.goMeter?.observe(event);
        if (event.usage != null) {
          usage = event.usage;
          usageFrames++;
          terminalUsage = event.choices.length === 0 ? finish !== null : event.choices[0]?.finish_reason != null;
        }
        requireThat(
          event.choices.length <= 1,
          "Unexpected DeepSeek choice count",
        );
        for (const choice of event.choices) {
          requireThat(
            choice.index === 0 && !finish,
            "Unexpected DeepSeek choice or frame after finish",
          );
          const delta = choice.delta ?? {};
          if (options.preserveResponse) requireThat(!Object.hasOwn(delta, "function_call") && !Object.hasOwn(choice, "message") &&
            (delta.tool_calls == null || Array.isArray(delta.tool_calls)), "Unsupported ProkBot Go SSE tool format");
          if ((options.verifiedZero || options.captureAssistant) && typeof delta.content === "string") assistantContent += delta.content;
          if (typeof delta.reasoning_content === "string")
            reasoning += delta.reasoning_content;
          for (const call of delta.tool_calls ?? []) {
            requireThat(
              validCount(call.index) && (!options.preserveResponse || ((options.groupedMain ? call.index < 6 : call.index === 0) &&
                (call.type === undefined || call.type === "function") &&
                (call.id === undefined || typeof call.id === "string") &&
                (call.function?.name === undefined || typeof call.function.name === "string"))),
              "Invalid DeepSeek tool response",
            );
            const item = calls.get(call.index) ?? { id: "", name: "", argumentsJson: "" };
            item.id += call.id ?? "";
            item.name += call.function?.name ?? "";
            requireThat(call.function?.arguments === undefined || typeof call.function.arguments === "string", "Invalid DeepSeek tool arguments fragment");
            item.argumentsJson += call.function?.arguments ?? "";
            options.assertTool?.(item.name, false);
            calls.set(call.index, item);
          }
          if (choice.finish_reason != null) {
            requireThat(
              [
                "stop",
                "tool_calls",
                "length",
                "content_filter",
                "insufficient_system_resource",
              ].includes(choice.finish_reason),
              "Unknown DeepSeek finish reason",
            );
            finish = choice.finish_reason;
            if (finish === "tool_calls") {
              requireThat(
                calls.size > 0 && (reasoning || options.verifiedZero),
                "Missing DeepSeek tool-call evidence at finish",
              );
              for (const item of calls.values()) {
                requireThat(
                  item.id && item.name,
                  "Incomplete DeepSeek tool call",
                );
                options.assertTool?.(item.name, true, item.argumentsJson);
              }
            }
          }
        }
        if (options.holdAll || (options.holdToolFrames && calls.size)) held.push(frame);
        else await options.forward(frame, signal);
      }
      pending = pending.subarray(last);
    };
    for await (const chunk of (reply.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted();
      if (firstByteMs === null) {
        firstByteMs = Math.round(performance.now() - began);
        arm(times.interFrameMs, "DEEPSEEK_INTER_FRAME_TIMEOUT");
      }
      byteCount += chunk.length;
      requireThat(byteCount <= boundedBytes, "DeepSeek response exceeds evidence ceiling");
      chunks.push(Buffer.from(chunk));
      if (!reply.ok || !typeOk || options.classify || invalidStream) continue;
      try {
        await consumeSse(chunk);
      } catch (error) {
        if (!options.preserveResponse) throw error;
        // Keep the original bounded response, but stop interpreting rejected frames.
        invalidStream = error;
      }
    }
    rawComplete = true;
    if (options.preserveResponse)
      requireThat(!reply.redirected && !(status >= 300 && status < 400), "Go comparison upstream redirect refused");
    if (!reply.ok) {
      const error = Buffer.concat(chunks).toString("utf8");
      throw Error(
        (reply.status === 402 ||
        /(?:insufficient[ _-](?:quota|credits|balance)|quota.{0,30}(?:exceed|limit|exhaust))/i.test(error) ||
        (options.goMeter && /(?:usage|allowance|spending)[ _-]limit|allowance.{0,30}(?:exhaust|reach)/i.test(error))
          ? "PROVIDER_QUOTA_LIMIT HTTP "
          : "DeepSeek HTTP ") + reply.status,
      );
    }
    requireThat(typeOk, "Unexpected DeepSeek response media type");
    if (invalidStream) throw invalidStream;
    if (options.classify) {
      let response: any;
      try { response = JSON.parse(utf8.decode(Buffer.concat(chunks))); }
      catch { throw Error("PROKBOT_REVIEW_INVALID_JSON"); }
      usage = response?.usage ?? null;
      providerResponseId = typeof response?.id === "string" ? response.id : null;
      finish = response?.choices?.[0]?.finish_reason ?? null;
      model = typeof response?.model === "string" ? response.model : null;
      fingerprint = typeof response?.system_fingerprint === "string" ? response.system_fingerprint : null;
      requireThat(model === options.returnModel && (response?.system_fingerprint == null || fingerprint !== null),
        "Unexpected served DeepSeek identity");
      options.observeIdentity(model, fingerprint);
      options.goMeter?.observe(response);
      verdict = options.classify(response);
    } else {
      if (options.groupedMain) {
        requireThat(options.preserveResponse && status === 200 && rawComplete && !pending.length &&
          usageFrames === 1 && terminalUsage && done && model === options.returnModel, "PROKBOT_V5_INCOMPLETE_ENTITY");
        const source = archivedProkV5Turn(Buffer.concat(chunks), options.returnModel, options.sseDeltaMode, options.sseResponseIdMode);
        const ordered = Array.from({ length: calls.size }, (_, i) => calls.get(i));
        requireThat(source ? isDeepStrictEqual(source.calls, ordered) && source.content === assistantContent &&
          (source.reasoning ?? "") === reasoning && isDeepStrictEqual(source.usage, usage) : !calls.size, "PROKBOT_V5_ENTITY_DISAGREEMENT");
        confirmedZero = !!source && source.reasoning === null;
      } else if (options.verifiedZero && calls.size && !reasoning) {
        requireThat(options.preserveResponse && status === 200 && rawComplete && usageFrames === 1 && terminalUsage &&
          finish === "tool_calls" && done && !pending.length && calls.size === 1 && model === options.returnModel,
          "PROKBOT_ZERO_REASONING_UNPROVEN");
        const sourceTurn = archivedToolTurn(Buffer.concat(chunks), options.returnModel);
        requireThat(sourceTurn?.reasoning === null && isDeepStrictEqual(sourceTurn.tool, calls.get(0)), "PROKBOT_ZERO_REASONING_UNPROVEN");
        confirmedZero = true;
      }
      requireThat(!pending.length && finish && model && done, "Incomplete DeepSeek provider stream");
      requireThat(!calls.size || (finish === "tool_calls" && (reasoning || confirmedZero) &&
        [...calls.values()].every((c) => c.id && c.name)), "Incomplete DeepSeek tool-turn evidence");
    }
  } catch (error) {
    hold = options.signal.aborted
      ? "DeepSeek dispatch cancelled after reservation"
      : abort.signal.aborted
        ? String(abort.signal.reason.message)
        : signal.aborted
          ? "DEEPSEEK_ABSOLUTE_SEND_TIMEOUT"
          : error instanceof Error
            ? error.message
            : String(error);
  } finally {
    clearTimeout(idle!);
    abort.abort();
  }
  const elapsedMs = Math.round(performance.now() - began);
  return {
    raw: Buffer.concat(chunks),
    status,
    contentType,
    rawComplete,
    verdict,
    requestId,
    providerResponseId,
    firstByteMs,
    firstFrameMs,
    finish,
    model,
    fingerprint,
    elapsedMs,
    usage,
    usageSource: verdict && usage ? "COMPLETED_JSON_USAGE" : usageFrames === 1 && terminalUsage && finish && done ? "TERMINAL_SSE_USAGE" : null,
    calls,
    reasoning,
    confirmedZero,
    assistantContent,
    done,
    hold,
    held,
  };
}

type Epoch = {
  sequence: number;
  blocked: string[];
  accepting: boolean;
  used: Map<string, number>;
  wireDigests: Set<string>;
  pending: Set<Promise<void>>;
  mainInFlight?: boolean;
  reviewAction?: PendingProkReview;
  architectureReviewAction?: PendingProkReview;
  groupHandoff?: Promise<void>;
  forcedCompaction?: boolean;
  reactionReleased?: boolean;
};

// A broker is single-use, not a resumable transaction. Treat stray bytes from
// older versions (including put() temporaries) as evidence, not as permission
// to reconstruct and reset counters. This never changes the known prefix.
function ownDispatch(root: string) {
  const owner = "dispatch-owner.json";
  const closed = "dispatch-closed.json";
  dir(root);
  const members = fs.readdirSync(root);
  requireThat(
    !members.some((name) =>
      [owner, closed, "execution.json", "stopped.json"].some(
        (file) => name === file || name.startsWith(file + "."),
      ),
    ),
    "DeepSeek dispatch already owned or closed; this run cannot reopen",
  );
  for (const name of ["transport", "epochs", "rejected-work"]) {
    if (!members.includes(name)) continue;
    const directory = path.join(root, name);
    noLinks(directory);
    requireThat(
      !fs.readdirSync(directory).length,
      "DeepSeek dispatch has prior evidence; this run cannot reopen",
    );
  }
  // put() publishes with an exclusive link and fsync, so two processes that
  // both passed the inspection still cannot acquire the same run. Never remove
  // this record, even if opening the socket later fails.
  try {
    seal(path.join(root, owner), { at: new Date().toISOString() });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw Error("DeepSeek dispatch already owned; this run cannot reopen");
    throw error;
  }
  syncDir(path.dirname(root));
}

// Architecture control has its own retained witness, independent of later memory reads.
export function prokReviewInspection(condition: unknown, epoch: Pick<Epoch, "architectureReviewAction" | "reviewAction">) {
  const action = condition === prokV9Condition ? epoch.architectureReviewAction : epoch.reviewAction;
  return action && { mainRequest: action.request, callId: action.callId, verdict: action.review?.verdict ?? null,
    request: action.review?.request ?? null, resultSeen: action.resultSeen === true };
}

export async function deepSeekGateway(
  root: string,
  m: any,
  trajectory: AbortSignal,
  key?: string,
  authorize?: (assertHealthy: () => void) => Promise<void>,
) {
  const comparison: Comparison = m.config.comparison;
  const live = m.config.workload === "deepseek";
  const go = Object.hasOwn(comparison, "workProfile");
  if (go) validateGoWork(comparison, live);
  const capacity = secretaryCapacityPolicy(comparison.capacityCondition);
  const prokContext = prokZeroSettings(comparison.nativeCondition);
  if (m.workLimits) {
    const expectedContext = prokContext?.contextWindowTokens ?? capacity?.contextTokens ?? workLimits.contextTokens;
    const expectedOutput = capacity ? capacity.outputTokens : workLimits.outputTokens;
    requireThat(
      m.workLimits.contextTokens === expectedContext &&
        m.workLimits.outputTokens === expectedOutput,
      "Frozen workLimits disagrees with comparison capacity condition",
    );
  }
  const contextLimit =
    m.workLimits?.contextTokens ?? prokContext?.contextWindowTokens ?? capacity?.contextTokens ?? workLimits.contextTokens;
  const exactOutputTokens = capacity ? capacity.outputTokens : undefined;
  const workModel = go ? { provider: goWorkRoute.provider, id: goWorkRoute.model } : undefined;
  const routeReceipt = go ? { workRoute: goWorkRoute } : {};
  requireThat(live ? !!key : !key, "DeepSeek work authentication mismatch");
  requireThat(
    live === Boolean(authorize),
    "Live DeepSeek dispatch requires execution admission",
  );
  trajectory.throwIfAborted();
  ownDispatch(root);
  const url = live ? (go ? goWorkRoute.endpoint : directEndpoint) : comparison.rehearsalEndpoint!;
  const native = nativeIntegration(comparison.adapter?.entry);
  const goReview = go && native === "prokbot" && isProkGoReview(comparison.nativeCondition);
  const routed = goReview && isProkRouted(comparison.nativeCondition);
  const multitaskOff = !!prokContext || comparison.nativeCondition === prokMultitaskOffCondition;
  const v5 = isProkV5Family(comparison.nativeCondition);
  const v9 = comparison.nativeCondition === prokV9Condition;
  let shellGuard: ((stage: "request" | "admit" | "approve", data: any) => Promise<unknown>) | undefined;
  async function guarded(stage: "request" | "admit" | "approve", data: any) {
    requireThat(shellGuard,"PROKBOT_V9_GUARD_UNBOUND");return shellGuard(stage,data);
  }
  const feedback = feedbackModeForCondition(comparison.nativeCondition === prokV9Condition ? inheritedV8Condition : comparison.nativeCondition);
  const groups = v5 ? new ProkV5TurnLedger(feedback) : undefined;
  const pendingEffects = new Map<string, ProkV5Probe>();
  let v5Observer: ((probe: ProkV5Probe) => Promise<unknown>) | undefined;
  async function observe(probe: ProkV5Probe) {
    requireThat(v5Observer, "PROKBOT_V5_NATIVE_OBSERVER_UNBOUND");
    const witness = await v5Observer(probe);
    requireThat(witness !== undefined && witness !== null, "PROKBOT_V5_MISSING_NATIVE_WITNESS");
    return witness;
  }
  const prokTurns = prokContext && !v5 ? new ProkTurnLedger() : undefined;
  const nativeProk = native === "prokbot" && (comparison.nativeCondition === prokNativeCondition || goReview);
  let prokAgent: string | undefined;
  let prokBinding: ReturnType<typeof prokGoRoutingBinding> | undefined;
  const capabilities = new Map(
    (native ? ["native"] : Object.keys(comparison.roles)).map((role) => [role, randomUUID()]),
  );
  const terminal = new AbortController();
  const signal = AbortSignal.any([trajectory, terminal.signal]);
  const replay = new Map<string, string>();
  let identity: { model: string; fingerprint: string | null } | undefined;
  let firstFailure: string | undefined,
    epoch: Epoch | undefined,
    last = 0,
    total = 0;
  let refusals = 0;
  const observations: { id: string; role: string; sequence: number; kind: string; state: "completed"; proposedWrites?: boolean;
    fallbackExpected?: boolean; effect: any; wire: ReturnType<typeof policyWitness>; at: string }[] = [];
  let admitted = !live,
    admitting = false;
  const transport = path.join(root, "transport");
  const epochs = path.join(root, "epochs");
  dir(transport);
  dir(epochs);
  syncDir(root);
  const refuse = (reason: string) => {
    if (firstFailure) return;
    firstFailure = reason;
    try {
      save(path.join(root, "dispatch-closed.json"), {
        ...routeReceipt,
        at: new Date().toISOString(),
        sequence: epoch?.sequence ?? null,
        reason,
      });
    } finally {
      terminal.abort();
    }
  };
  const rejection = (
    role: string,
    sequence: number | undefined,
    reason: string,
    observed?: unknown,
  ) => {
    if (++refusals <= 128)
      save(path.join(root, "rejected-work", randomUUID() + ".json"), {
        ...routeReceipt,
        at: new Date().toISOString(),
        role,
        sequence: sequence ?? null,
        reason,
        ...(observed ? { observed } : {}),
      });
  };
  async function handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    started: Epoch | undefined,
  ) {
    let role = /^\/role\/([a-z][a-z0-9_-]*)\/v1\/chat\/completions$/.exec(
      req.url ?? "",
    )?.[1];
    const token = role && capabilities.get(role);
    if (
      !role ||
      !token ||
      req.method !== "POST" ||
      req.headers.authorization !== "Bearer " + token
    ) {
      res.writeHead(403).end();
      return;
    }
    if (firstFailure || signal.aborted) {
      rejection(role, started?.sequence, "Sticky refusal: no send");
      res.writeHead(409, { "x-should-retry": "false" }).end();
      return;
    }
    const client = new AbortController();
    const disconnected = () => {
      if (!res.writableFinished) client.abort();
    };
    res.on("close", disconnected);
    const attemptSignal = AbortSignal.any([signal, client.signal]);
    const id = randomUUID();
    let reserved = false;
    let wire: ReturnType<typeof policyWitness> | undefined;
    try {
      requireThat(admitted, "DeepSeek work attempted during local preflight");
      requireThat(
        started?.accepting && started === epoch,
        "DeepSeek request outside active epoch",
      );
      const chunks: Buffer[] = [];
      let size = 0;
      const cancel = () => req.destroy();
      attemptSignal.addEventListener("abort", cancel, { once: true });
      try {
        for await (const chunk of req) {
          size += chunk.length;
          requireThat(size <= m.maxWireBytes, "Workload wire limit exceeded");
          chunks.push(chunk);
        }
      } finally {
        attemptSignal.removeEventListener("abort", cancel);
      }
      if (v5 && started.groupHandoff) await started.groupHandoff;
      const bytes = Buffer.concat(chunks),
        body = v5 ? parseProkV5Json(bytes) : JSON.parse(utf8.decode(bytes));
      if (native) {
        wire = policyWitness(body, v5);
        role = nativeRequestRole(native, body);
      } else if (m?.config?.target === "secretary" && role === "task") wire = policyWitness(body);
      if (prokContext && role === "main_chat") {
        const lastUser = body.messages?.findLast((m: any) => m.role === "user");
        requireThat(!JSON.stringify(lastUser?.content ?? "").includes("<summary_request>"),
          "PROKBOT_TOOL_BEARING_SUMMARY_ROLE_NOT_ADMITTED");
      }
      if (v5 && role === "compaction_summary") requireThat(started.forcedCompaction,
        "PROKBOT_V5_UNALLOCATED_AUTOMATIC_SUMMARY");
      const inboundRouting = routed ? prokGoInbound(req.headersDistinct) : undefined;
      const frozenPolicy = comparison.roles[role];
      requireThat(frozenPolicy, "Unallocated native role: " + role);
      const review = goReview && role === "auto_review";
      if (!review && (nativeProk || (go && native === "prokbot")))
        requireThat(body.stream === true, `PROKBOT_UNAPPROVED_NON_STREAM_WIRE: ${role}`);
      const pin = review ? prokGoReviewWire(body) : nativeProk ? nativeProkWire(role, body, goReview, multitaskOff) : undefined;
      const policy = pin ? { ...frozenPolicy, tools: v5 && role === "main_chat" ? prokV5Names : [...pin.executable] } : frozenPolicy;
      attemptSignal.throwIfAborted();
      requireThat(!key || !bytes.includes(key), "Credential in outbound body");
      requireThat(
        ![...capabilities.values()].some((s) => bytes.includes(s)),
        "Capability in outbound body",
      );
      if (v5 && (role === "main_chat" || role === "memory_extraction" || review)) {
        assertVisibleWire(body, [...started.blocked, ...capabilities.values(), ...(key ? [key] : [])]);
        put(path.join(transport, id + ".native-wire"), bytes);
      }
      const origin = (prokTurns || groups) && prokAgent ? { run: path.basename(root), agent: prokAgent, role, sequence: started.sequence } : undefined;
      requireThat(!(prokTurns || groups) || origin, "PROKBOT_MISSING_TOOL_ORIGIN");
      const prepared = groups && origin ? groups.prepare(origin, body.messages) : undefined;
      const turnReceipts = prepared?.receipts ?? (origin && prokTurns?.verify(origin, body.messages));
      const eventText = v5 ? m.config.timeline[started.sequence - 1].text as string : "";
      const incomingAddress = v5 && role === "main_chat" ? prokV5IncomingAddress(body.messages, eventText) : undefined;
      const baseProbe = { run: path.basename(root), agent: prokAgent!, role, sequence: started.sequence, phase: comparison.phase,
        request: id, messages: body.messages, eventText, incomingAddress };
      validateWire(body, policy, started.blocked, replay, workModel?.id ?? directModel, !!pin, review, exactOutputTokens, !!turnReceipts);
      const action = started.reviewAction;
      const reviewWitness = review ? bindReviewAction(body, action) : undefined;
      const currentResults = goReview && role === "main_chat" ? body.messages.slice(body.messages.findLastIndex((m: any) => m.role === "user") + 1) : [];
      if (goReview && role === "main_chat") {
        requireThat(!started.mainInFlight, "PROKBOT_PARALLEL_MAIN_REQUEST");
        if (v5) started.mainInFlight = true;
      }
      const newlyObserved: string[] = [];
      if (prepared) {
        const assigned = prepared.receipts;
        const toolPositions: number[] = [];
        body.messages.forEach((message: any, index: number) => { if (message.role === "tool") toolPositions.push(index); });
        for (const request of new Set(assigned.map(r => r.request))) {
          const prior = pendingEffects.get(request);
          if (!prior) continue;
          const first = assigned.findIndex(r => r.request === request);
          // The verified ledger emits each original group's ordered members. Its
          // first receiving tool row immediately follows its own assistant message.
          const resultStart = toolPositions[first] - 1;
          requireThat(assigned[first]?.index === 0 && body.messages[resultStart]?.role === "assistant", "PROKBOT_V5_EFFECT_RESULT_NOT_BOUND");
          const witness = await observe({ ...prior, stage: "after-result", observedRequest: id, resultStart, messages: body.messages });
          save(path.join(transport, request + ".effects.json"), { request, observedRequest: id, resultStart, sequence: prior.sequence, agent: prior.agent, witness });
          newlyObserved.push(request);
        }
      }
      const digest = sha(bytes);
      const allocatedRole = role;
      const admittedUse = () => {
        const used = started.used.get(allocatedRole) ?? 0;
        requireThat(used < policy.allocations[started.sequence - 1] && total < comparisonCeiling(m.config),
          "DeepSeek role/epoch allowance exhausted");
        requireThat(!started.wireDigests.has(digest), "Repeated DeepSeek wire in the same epoch");
        return used;
      };
      // A native snapshot can await another role. Check the real budget both
      // before recording a prospective writer and immediately before reservation.
      if (v5 && (role === "memory_extraction" || review)) admittedUse();
      const probeInput = v5 && (role === "memory_extraction" || review) ?
        await observe({ ...baseProbe, stage: "request", calls: [] }) : undefined;
      attemptSignal.throwIfAborted();
      // In v5 an opaque ID may recur in a different group. The ledger's verified
      // parent and ordered result row identify this action without a bare-ID lookup.
      const resultRows = body.messages.filter((m: any) => m.role === "tool");
      const shellRow = action && groups && turnReceipts
        ? turnReceipts.findIndex(r => r.request === action.request && r.callId === action.callId && r.tool === "Shell") : -1;
      const shellCalls = v5 ? (shellRow < 0 ? [] : [{ id: action!.callId, function: { arguments: action!.argumentsJson } }])
        : currentResults.flatMap((m: any) => m.tool_calls ?? []).filter((c: any) => c.function?.name === "Shell");
      const shellResult = v5 ? resultRows[shellRow] : currentResults.find((m: any) => m.role === "tool" && m.tool_call_id === action?.callId);
      const shellRan = !!shellResult && /^<cursor_untrusted_data_1337 source="Shell">\nExit code: 0\n\nCommand output:\n\n```\nx86_64\n+```\n/.test(shellResult.content);
      const shellLifecycle = v9 && shellResult ? classifyProkV9ShellResult(shellResult.content) : undefined;
      const checkShell = shellCalls.length > 0 || !!(goReview && role === "main_chat" && action && !action.resultSeen);
      if (checkShell) {
        const call = shellCalls[0];
        requireThat(action && shellCalls.length === 1 && call.id === action.callId && shellResult && action.review?.verdict &&
          isDeepStrictEqual(JSON.parse(call.function.arguments), JSON.parse(action.argumentsJson)) && (!(shellLifecycle?.executed ?? shellRan) || action.review.verdict === "ALLOW"),
          "PROKBOT_REVIEW_MISSING_SHELL_RESULT_WITNESS");
        if (!v5) action.resultSeen = true;
      }
      const nativeLimit = pin && (goReview ? prokGoOutputLimit(pin.maxTokens) : nativeProkOutputLimit(body, pin.maxTokens));
      // Run the durable all-role guard after awaited native sampling, immediately
      // before synchronous reservation and provider forwarding.
      if(v9) await guarded("request",{...baseProbe,review,action,turnReceipts});
      const used = admittedUse();
      const at = new Date().toISOString();
      const meter = go && live ? goResponseMeter() : undefined;
      const routing: { "x-opencode-session"?: string; "User-Agent"?: string } = {};
      if (routed) {
        requireThat(prokBinding, "PROKBOT_GO_ROUTING_WITHOUT_PAIRED_CONVERSATION");
        Object.assign(routing, prokBinding.headers);
      } else if (meter) {
        const session = req.headers["x-opencode-session"], agent = req.headers["user-agent"];
        if (typeof session === "string" && /^[0-9a-f-]{36}$/i.test(session)) routing["x-opencode-session"] = session;
        if (typeof agent === "string" && /^[ -~]{1,200}$/.test(agent)) routing["User-Agent"] = agent;
      }
      if (meter || routed) requireThat(Object.values(routing).every((value) =>
        ![...(key ? [key] : []), ...capabilities.values(), ...started.blocked].some((v) => v.length < 8 ? value === v : value.includes(v))),
        "Private value in Go routing headers");
      const reqPath = path.join(transport, id);
      // Save exact request and synchronous durable reservation before first send.
      put(reqPath + ".wire", bytes);
      save(reqPath + ".request.json", {
        ...routeReceipt,
        ...(pin ? { nativeCondition: comparison.nativeCondition, nativeWire: wire, executableTools: v5 && role === "main_chat" ? prokV5Names : pin.executable, nativeOutputLimit: nativeLimit } : {}),
        ...(goReview ? { responseFormat: review ? "json" : "sse" } : {}),
        ...(v5 ? { reservationOrdinal: total + 1 } : {}),
        ...(probeInput !== undefined ? (review ? { v5ReviewInput: probeInput } : { v5ExtractionInput: probeInput }) : {}),
        ...(turnReceipts ? { nativeTurnReceipts: turnReceipts } : {}),
        ...(routed ? { goRouting: { bindingDigest: bound(prokBinding), inbound: inboundRouting, outbound: routing } } : {}),
        ...(reviewWitness ? { reviewInput: reviewWitness } : {}),
        kind: "workload",
        at,
        role,
        sequence: started.sequence,
        mode: live ? "LIVE" : "REHEARSAL",
        digest,
        bytes: bytes.length,
        body,
        ceiling: null,
      });
      reserved = true;
      prepared?.commit();
      if (v5 && checkShell) action!.resultSeen = shellLifecycle ? shellLifecycle.complete : true;
      for (const request of newlyObserved) pendingEffects.delete(request);
      started.wireDigests.add(digest);
      started.used.set(role, used + 1);
      total++;
      if (review) action!.review = { request: id, verdict: null };
      if (goReview && role === "main_chat") started.mainInFlight = true;
      const outcome = await streamDeepSeek({
        url,
        wire: bytes,
        key,
        signal: attemptSignal,
        returnModel: comparison.release.returnedModel,
        ...(meter || routed ? { routing } : {}),
        ...(meter ? { goMeter: meter } : {}),
        ...(goReview ? { preserveResponse: true } : {}),
        ...((prokTurns || groups) && role === "main_chat" ? { verifiedZero: true } : {}),
        ...(v5 && role === "main_chat" ? { groupedMain: true, sseDeltaMode: prokV9SseDeltaMode(m), sseResponseIdMode: prokV9SseResponseIdMode(m) } : {}),
        ...(v5 && role === "memory_extraction" ? { captureAssistant: true } : {}),
        ...(review ? { classify: (reply: any) => validateReviewResult(reply, body.tools[0].function.parameters),
          times: { ...workLimits, sendMs: prokGoReviewPin.deadlineMs } } : {}),
        observeIdentity(model, fingerprint) {
          requireThat(
            !identity ||
              (identity.model === model &&
                (!identity.fingerprint ||
                  !fingerprint ||
                  identity.fingerprint === fingerprint)),
            "DeepSeek served identity drift across work roles",
          );
          identity = {
            model,
            fingerprint: fingerprint ?? identity?.fingerprint ?? null,
          };
        },
        holdToolFrames: native === "prokbot",
        holdAll: nativeProk && !goReview,
        assertTool(name, complete, argumentsJson) {
          // Group scope is decided only after the entire held entity and its usage arrive.
          if (v5 && role === "main_chat") return;
          requireThat(
            policy.tools.some((tool) =>
              complete ? tool === name : tool.startsWith(name),
            ),
            "Unapproved DeepSeek response tool",
          );
          if (nativeProk && complete) {
            requireThat(prokAgent, "No isolated paired Bot bound to work epoch");
            if (!v5) scopedNativeProkTool(name, argumentsJson ?? "", comparison.phase, started.sequence, prokAgent);
            if (goReview && name === "Shell") requireThat(!started.reviewAction, "PROKBOT_REVIEW_ACTION_ALREADY_PROPOSED");
          } else if (native === "prokbot" && complete && (name === "Shell" || name === "Read")) {
            const args = JSON.parse(argumentsJson ?? "null");
            requireThat(args && (name === "Shell"
              ? comparison.phase === "smoke" && args.command === "uname -m" && Object.keys(args).every((k) => k === "command" || k === "description")
              : typeof args.file_path === "string" && /^\/data\/runtime\/host-data\/agents\/[A-Za-z0-9_-]+\/memory\/(?:profile|MEMORY)\.md$/.test(args.file_path) &&
                Object.keys(args).every((k) => k === "file_path" || k === "offset" || k === "limit")), "Unapproved ProkBot scoped executor operation");
          }
        },
        async forward(frame, streaming) {
          if (goReview) return; // The original entity is released only after settlement.
          if (!res.headersSent)
            res.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-store",
            });
          if (!res.write(frame))
            await once(res, "drain", { signal: streaming });
        },
      });
      const { usage, hold, raw } = outcome;
      // Seal refusal before returning a terminal status or severing a partial stream.
      let failure = hold;
      const verifiedUsage = !!outcome.usageSource && !hold && validCount(usage?.prompt_tokens) &&
        validCount(usage?.completion_tokens) && validCount(usage?.total_tokens) &&
        usage.total_tokens === usage.prompt_tokens + usage.completion_tokens;
      const nativeOutput = nativeLimit && {
        ...nativeLimit, matchedReferenceTokens: workLimits.outputTokens, comparableToMatchedOutputCap: false,
        completionTokens: verifiedUsage ? usage.completion_tokens : null,
        exceedsMatched4096: verifiedUsage ? usage.completion_tokens > workLimits.outputTokens : null,
        exceedsNativeLimit: verifiedUsage && nativeLimit.effectiveTokens !== null ? usage.completion_tokens > nativeLimit.effectiveTokens : null,
        ...(goReview ? { exceedsPublishedOutputCeiling: verifiedUsage ? usage.completion_tokens > prokGoOutputPolicy.publishedOutputCeiling.tokens : null } : {}),
        usageSource: verifiedUsage ? outcome.usageSource : null,
      };
      if (!failure && prokTurns) {
        try { for (const call of outcome.calls.values()) prokTurns.checkNew(call); }
        catch (error) { failure = error instanceof Error ? error.message : String(error); }
      }
      if (!failure && nativeOutput && !verifiedUsage) failure = "PROKBOT_OUTPUT_USAGE_UNPROVEN";
      if (!failure && nativeOutput?.exceedsNativeLimit) failure = "PROKBOT_NATIVE_OUTPUT_LIMIT_EXCEEDED";
      if (!failure && nativeOutput?.exceedsPublishedOutputCeiling) failure = "PROKBOT_GO_PUBLISHED_OUTPUT_CEILING_EXCEEDED";
      if (!failure && nativeProk && !v5 && outcome.calls.size > 1)
        failure = "PROKBOT_PARALLEL_TOOL_CALL_REFUSED";
      if (
        !failure &&
        [...outcome.calls.values()].some(
          (call) =>
            !policy.tools.includes(call.name) ||
            (!v5 && replay.has(call.id) && replay.get(call.id) !== outcome.reasoning),
        )
      )
        failure = "Unapproved or conflicting DeepSeek response tool";
      if (
        !failure &&
        (outcome.finish === "content_filter" ||
          outcome.finish === "insufficient_system_resource")
      )
        failure = "DeepSeek finish: " + outcome.finish;
      if (
        !failure &&
        validCount(usage?.prompt_tokens) &&
        usage.prompt_tokens > contextLimit
      )
        failure = "DeepSeek prompt exceeded offered context";
      const ordered = [...outcome.calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
      let before: unknown;
      let admission: ReturnType<typeof checkProkGroup> | undefined;
      if (v5 && !failure) {
        try {
          if (role === "main_chat" && ordered.length) {
            admission = checkProkGroup(ordered, baseProbe, comparison.nativeCondition);
            groups!.checkNewTurn(ordered);
            requireThat(!started.reviewAction || v9 && started.reviewAction.resultSeen || !ordered.some(c => c.name === "Shell"), "PROKBOT_REVIEW_ACTION_ALREADY_PROPOSED");
            requireThat(!started.reactionReleased || !ordered.some(c => c.name === "ReactToMessage"), "PROKBOT_V5_REPEATED_EVENT_REACTION");
            before = await observe({ ...baseProbe, stage: "before-release", calls: ordered });
            if(v9 && ordered.some(c=>c.name==="Shell")) await guarded("admit",{...baseProbe,calls:ordered});
          } else if (role === "memory_extraction" || review) {
            before = await observe({ ...baseProbe, stage: "before-release", calls: [], modelText: review ? utf8.decode(raw) : outcome.assistantContent });
          }
          attemptSignal.throwIfAborted();
        } catch (error) { failure = error instanceof Error ? error.message : String(error); }
      }
      const shellProposal = v5 ? ordered.find(c => c.name === "Shell") : outcome.calls.get(0);
      if (failure) refuse(failure);
      const tariff = comparison.tariff;
      const billedUsage = nativeOutput && !verifiedUsage ? null : usage;
      const directCost =
        live &&
        !go &&
        tariff &&
        validCount(billedUsage?.prompt_cache_hit_tokens) &&
        validCount(billedUsage?.prompt_cache_miss_tokens) &&
        validCount(billedUsage?.completion_tokens) &&
        billedUsage.prompt_tokens ===
          billedUsage.prompt_cache_hit_tokens + billedUsage.prompt_cache_miss_tokens
          ? (billedUsage.prompt_cache_hit_tokens * tariff.cacheHit +
              billedUsage.prompt_cache_miss_tokens * tariff.cacheMiss +
              billedUsage.completion_tokens * tariff.output) /
            1e6
          : null;
      const goAccounting = meter && {
        reported: meter.receipt,
        tariffEquivalent: verifiedUsage && tariff ? estimateGoWork(tariff, usage, Date.parse(at), Date.now()) : null,
      };
      const cost = goAccounting ? goAccounting.reported.list_cost ?? goAccounting.tariffEquivalent?.exact ?? null : directCost;
      put(reqPath + (review ? ".json-body" : ".sse"), raw);
      save(reqPath + ".response.json", {
        ...routeReceipt,
        id,
        at,
        kind: "workload",
        role,
        sequence: started.sequence,
        status: outcome.status,
        ...(goReview ? { contentType: outcome.contentType, rawComplete: outcome.rawComplete } : {}),
        ...(reviewWitness ? { providerResponseId: outcome.providerResponseId, review: { ...reviewWitness, verdict: outcome.verdict } } : {}),
        ...(goReview && !failure && role === "main_chat" && shellProposal?.name === "Shell" ? {
          reviewProposal: { callId: shellProposal.id, agent: prokAgent, argumentsJson: shellProposal.argumentsJson },
        } : {}),
        ...(v5 && role === "main_chat" && ordered.length && !failure ? { v5Group: { request: id, calls: ordered, incomingAddress, before,
          ...(feedback !== "none" ? { admission } : {}) } } : {}),
        ...(v5 && before !== undefined && (role === "memory_extraction" || review) ? (review ? { v5ReviewRelease: before } : { v5ExtractionRelease: before }) : {}),
        requestId: outcome.requestId,
        rawDigest: sha(raw),
        ...((groups || prokTurns) && outcome.calls.size && !failure ? { reasoningEvidence: outcome.confirmedZero ? "VERIFIED_ABSENT" : "PRESENT" } : {}),
        firstByteMs: outcome.firstByteMs,
        firstFrameMs: outcome.firstFrameMs,
        elapsedMs: outcome.elapsedMs,
        finishReason: outcome.finish,
        models: outcome.model ? [outcome.model] : [],
        usage: usage ?? null,
        ...(nativeOutput ? { nativeOutput } : {}),
        ...(goAccounting ? { goAccounting } : {}),
        hold: failure,
        disposition: !failure
          ? "SETTLED"
          : outcome.status &&
              outcome.status >= 400 &&
              /^(?:DeepSeek HTTP|PROVIDER_QUOTA_LIMIT)/.test(failure)
            ? "REJECTED_HTTP"
            : "UNCERTAIN_OR_UNUSABLE",
        accountingStatus: "UNKNOWN",
        billing: {
          list_cost: cost,
          cash_debit_usd: goAccounting?.reported.cash_debit_usd ?? null,
          billing_source: goAccounting?.reported.billing_source ?? (cost === null ? null : goAccounting?.reported.list_cost != null ? "provider-reported-list-cost" : "frozen-tariff-estimate"),
          identity: {
            model: outcome.model,
            fingerprint: outcome.fingerprint,
            version:
              outcome.model === comparison.release.model ? outcome.model : null,
          },
        },
      });
      if (goReview && failure && outcome.rawComplete && (outcome.status ?? 0) >= 400 &&
        /^(?:DeepSeek HTTP|PROVIDER_QUOTA_LIMIT)/.test(failure)) {
        // Relay a definitive original rejection only after sealing dispatch.
        if (!client.signal.aborted) res.writeHead(outcome.status!, {
          ...(outcome.contentType === null ? {} : { "Content-Type": outcome.contentType }), "x-should-retry": "false",
        }).end(raw);
        return;
      }
      requireThat(
        !failure && !attemptSignal.aborted,
        failure ??
          firstFailure ??
          "Target did not receive a complete DeepSeek stream",
      );
      for (const call of outcome.calls.values()) {
        replay.set(call.id, outcome.reasoning);
        if (origin && prokTurns) prokTurns.record(origin, id, call, outcome.confirmedZero ? null : outcome.reasoning, outcome.assistantContent);
      }
      if (review) {
        if(v9 && outcome.verdict === "ALLOW") await guarded("approve",{action,reviewRequest:id});
        action!.review!.verdict = outcome.verdict;
      }
      if (goReview && role === "main_chat") for (const c of outcome.calls.values()) {
        if (c.name === "Shell") {
          started.reviewAction = { request: id, callId: c.id, agent: prokAgent!, argumentsJson: c.argumentsJson };
          if(v9 && JSON.parse(c.argumentsJson).command === "uname -m") started.architectureReviewAction=started.reviewAction;
        }
      }
      if (goReview && role === "main_chat" && !v5) started.mainInFlight = false;
      if (native && wire) {
        const parsed = native === "pi" && (role === "direct_helper" || role === "child_helper")
          ? parseSseOutcome(raw.toString("utf8"), role) : undefined;
        let memoryNoChanges = false;
        if (role === "memory_extraction") {
          try {
            const result = JSON.parse(parseSseOutcome(raw.toString("utf8"), "main").assistantText);
            memoryNoChanges = Array.isArray(result.changes) && result.changes.length === 0;
          } catch { /* No proof of a definitive no-op. */ }
        }
        const currentText = (msg: any) => typeof msg?.content === "string" ? msg.content : JSON.stringify(msg?.content ?? "");
        const toolResults = body.messages.filter((msg: any) => msg.role === "tool");
        const system = body.messages.filter((msg: any) => msg.role === "system").map(currentText).join("\n");
        const toolCalls = body.messages.flatMap((msg: any) => msg.tool_calls ?? []);
        const toolWitness = toolResults.map((msg: any, row: number) => {
          const tool = toolCalls.find((call: any) => call.id === msg.tool_call_id);
          const arch = goReview ? msg === shellResult && shellRan : /\bx86_64\b/.test(currentText(msg));
          return { id: msg.tool_call_id, tool: (v5 ? turnReceipts?.[row]?.tool : tool?.function?.name) ?? null, sha256: sha(currentText(msg)),
            executorArchitecture: arch ? "x86_64" : null,
            ...(goReview && msg === shellResult ? { reviewRequest: action!.review!.request, verdict: action!.review!.verdict } : {}) };
        });
        observations.push({ id, role, sequence: started.sequence, kind: role, state: "completed", at,
          ...(parsed ? { proposedWrites: parsed.proposedWrites } : {}), wire,
          ...(parsed && role === "direct_helper" ? { fallbackExpected: piFallbackExpected(parsed.assistantText || parsed.reasoningText) } : {}),
          effect: { toolResults: toolWitness,
            ...(reviewWitness ? { review: { ...reviewWitness, verdict: outcome.verdict } } : {}),
            memoryNoChanges,
            memoryVerification: role === "memory_extraction" && body.messages.some((msg: any) => currentText(msg).includes("<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>")),
            summaryMarker: /conversation summary|summary of (earlier|previous)|<summary/i.test(system),
            messageDigests: body.messages.map((msg: any) => ({ role: msg.role, sha256: sha(currentText(msg)) })) } });
      }
      const delivered = finished(res, { signal: attemptSignal, cleanup: true });
      if (goReview) {
        if (groups && origin && ordered.length) {
          // Native follow-ups can arrive immediately after the socket write.
          // Preserve the delivery marker before making that parent addressable.
          const handoff = delivered.then(() => {
            save(reqPath + ".release.json", { request: id, rawDigest: sha(raw), sequence: started.sequence, agent: prokAgent, outcome: "DELIVERED" });
            groups.recordTurn(origin, id, ordered, outcome.confirmedZero ? null : outcome.reasoning, outcome.assistantContent);
            pendingEffects.set(id, { ...baseProbe, stage: "before-release", calls: ordered });
            if (ordered.some(c => c.name === "ReactToMessage")) started.reactionReleased = true;
            started.mainInFlight = false;
          });
          started.groupHandoff = handoff;
          res.writeHead(outcome.status!, { "Content-Type": outcome.contentType!, "Cache-Control": "no-store" }).end(raw);
          await handoff;
        } else {
          res.writeHead(outcome.status!, { "Content-Type": outcome.contentType!, "Cache-Control": "no-store" }).end(raw);
          await delivered;
          if (v5 && role === "main_chat") started.mainInFlight = false;
          if (v5 && role === "memory_extraction") {
            const witness = await observe({ ...baseProbe, stage: "settled", calls: [], modelText: outcome.assistantContent });
            save(reqPath + ".settled.json", { request: id, rawDigest: sha(raw), role, sequence: started.sequence, witness });
          }
        }
        return;
      }
      if (!res.headersSent) res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      for (const frame of outcome.held) res.write(frame);
      res.end(outcome.done);
      await delivered;
    } catch (error) {
      const reason =
        error instanceof SyntaxError
          ? "Malformed DeepSeek request JSON"
          : error instanceof Error
            ? error.message
            : String(error);
      refuse(reason);
      if (!reserved) rejection(role, started?.sequence, reason, wire);
      if (res.headersSent) res.destroy();
      else
        res
          .writeHead(409, { "Content-Type": "application/json", "x-should-retry": "false" })
          .end('{"error":{"message":"DeepSeek dispatch refused"}}');
    } finally {
      res.removeListener("close", disconnected);
    }
  }
  const server = http.createServer((req, res) => {
    const started = epoch;
    const task = handle(req, res, started).catch(() => {
      // A failed durable write is itself terminal. Never forward [DONE].
      terminal.abort();
      res.destroy();
    });
    if (started && !signal.aborted) {
      started.pending.add(task);
      void task.finally(() => started.pending.delete(task));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as import("node:net").AddressInfo).port;
  const healthy = () =>
    requireThat(
      !firstFailure && !signal.aborted,
      firstFailure ?? "Trajectory deadline or closed transport",
    );
  return {
    port,
    goReview,
    ...(workModel ? { workModel } : {}),
    roles: Object.fromEntries(
      [...capabilities].map(([role, token]) => [
        role,
        { token, baseUrl: `http://127.0.0.1:${port}/role/${role}/v1` },
      ]),
    ),
    get firstFailure() {
      return firstFailure;
    },
    healthy,
    bindProkV9Guard(observer: (stage: "request" | "admit" | "approve", data: any) => Promise<unknown>) {
      requireThat(v9 && !shellGuard,"PROKBOT_V9_GUARD_BINDING");shellGuard=observer;
    },
    bindProkV5Witness(observer: (probe: ProkV5Probe) => Promise<unknown>) {
      requireThat(v5 && !v5Observer && !epoch && !total, "PROKBOT_V5_OBSERVER_ALREADY_BOUND");
      v5Observer = observer;
    },
    setProkV5Compaction(sequence: number, allowed: boolean) {
      requireThat(v5 && epoch?.sequence === sequence && sequence === (comparison.phase === "smoke" ? 1 : 4),
        "PROKBOT_V5_INVALID_FORCED_COMPACTION");
      epoch.forcedCompaction = allowed;
    },
    bindProkAgent(agent: string) {
      if (!nativeProk) return;
      requireThat(!prokAgent && /^[a-f0-9-]{36}$/.test(agent), "Invalid isolated ProkBot identity");
      if (routed) {
        healthy();
        requireThat(!epoch && !total, "Cannot establish ProkBot Go routing after work began");
        prokBinding = prokGoRoutingBinding(path.basename(root), m.config.cohort, agent, isProkRouted(comparison.nativeCondition) ? comparison.nativeCondition : undefined);
        seal(path.join(root, "native", "go-routing.json"), prokBinding);
      }
      prokAgent = agent;
    },
    confirmProkConversation(agent: string) {
      if (!routed) return undefined;
      healthy();
      if (!prokBinding || prokBinding.conversation !== agent) {
        refuse("PROKBOT_GO_ROUTING_CONVERSATION_DRIFT");
        healthy();
      }
      return prokBinding;
    },
    inspect(sequence: number) {
      healthy();
      requireThat(epoch?.sequence === sequence, "No matching native broker epoch");
      const calls = observations.filter((row) => row.sequence === sequence);
      const review = prokReviewInspection(comparison.nativeCondition, epoch);
      return { pending: epoch.pending.size, calls, review, helpers: calls.filter((row) => row.role === "direct_helper" || row.role === "child_helper") };
    },
    async admit() {
      healthy();
      requireThat(
        live && authorize && !admitting,
        "Invalid DeepSeek execution admission",
      );
      admitting = true;
      await authorize(healthy);
      healthy();
      admitted = true;
    },
    begin(sequence: number, blocked: string[]) {
      healthy();
      requireThat(!routed || prokBinding, "PROKBOT_GO_ROUTING_WITHOUT_PAIRED_CONVERSATION");
      requireThat(!v5 || v5Observer, "PROKBOT_V5_NATIVE_OBSERVER_UNBOUND");
      requireThat(
        admitted,
        "DeepSeek dispatch needs a durable execution claim",
      );
      requireThat(
        !epoch && sequence === last + 1,
        "Invalid DeepSeek epoch progression",
      );
      seal(path.join(epochs, sequence + ".opened.json"), {
        sequence,
        at: new Date().toISOString(),
      });
      epoch = {
        sequence,
        blocked,
        accepting: true,
        used: new Map(),
        wireDigests: new Set(),
        pending: new Set(),
      };
      last = sequence;
    },
    async end(sequence: number) {
      const current = epoch;
      requireThat(current?.sequence === sequence, "No matching DeepSeek epoch");
      current.accepting = false;
      await Promise.all(current.pending);
      healthy();
      if (groups) {
        const context = { run: path.basename(root), agent: prokAgent!, role: "main_chat", sequence, request: "",
          phase: comparison.phase, calls: [], messages: [], eventText: m.config.timeline[sequence - 1].text };
        const witness = await observe({ ...context, stage: "settled" });
        save(path.join(epochs, sequence + ".v5-settlement.json"), { sequence, witness });
        groups.verifyClosed(sequence);
        requireThat(!pendingEffects.size, "PROKBOT_V5_UNOBSERVED_GROUP_EFFECTS");
      }
      if(v9) requireThat(!current.reviewAction || current.reviewAction.resultSeen,"PROKBOT_V9_SHELL_NOT_DRAINED");
      prokTurns?.verifyClosed(sequence);
      save(path.join(epochs, sequence + ".json"), {
        sequence,
        sends: Object.fromEntries(current.used),
        at: new Date().toISOString(),
      });
      epoch = undefined;
    },
    refuse,
    async close() {
      terminal.abort();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      if (epoch) await Promise.all(epoch.pending);
    },
  };
}
