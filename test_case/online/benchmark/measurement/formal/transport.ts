import http from "node:http";
import https from "node:https";
import { setTimeout as delay } from "node:timers/promises";
import { requireThat, sha } from "../../io.ts";
import { extractAssistantToolCallsFromResponseText } from "../v2/wire-forwarder.ts";
import type { CaptureOptions, WireCapture } from "../v3/runtime/capture.ts";
import type { ScriptRequest } from "../v3/runtime/script.ts";
import { go, isJudge, formalDigest } from "./contract.ts";
import { now } from "./journal.ts";
import { failure, host, type FormalRun } from "./run.ts";
import {
  parseObject,
  checkCommon,
  checkJudge,
  workload,
  parseResponse,
} from "./wire.ts";

export type FormalWire = WireCapture & {
  liveBudget?: ReturnType<typeof workload>["budget"] & {
    status: "WITHIN_PROVIDER" | "WITHIN_FIXTURE" | "UNOBSERVED" | "EXCEEDED";
  };
  endpoint: string;
  channel: "judge" | "target";
  requestKey?: string;
  announced: string;
  responseIDs?: string[];
  finish?: string;
  firstByteAt?: string;
  retryAfter?: string;
  sessionSha256?: string;
  userAgentSha256?: string;
};
export type JudgeRequest = {
  /** Exact bytes emitted by the isolated reader. */
  raw: Buffer | string;
  query: string;
  session: string;
  userAgent: string;
  assertWire: (value: unknown) => void;
  signal?: AbortSignal;
};
export type FormalCaptureOptions = Pick<
  CaptureOptions,
  "position" | "assertWire" | "onRequest" | "onAssistantToolCalls" | "signal"
> & {
  run: FormalRun;
  /** Host monotonic activity clock. Never a provider or scoring signal. */
  onProgress?: (active: {
    sequence: number;
    seq: number;
    kind?: string;
  }) => void;
  /** Supply the bound business slot when available. Otherwise the same
   * normalized body in one action is conservatively treated as a replay. */
  requestKey?: (request: ScriptRequest) => string;
};
type WorkRequest = FormalCaptureOptions & {
  raw: Buffer;
  session: string;
  userAgent: string;
  capability: string;
  record: FormalWire;
};
type Reply = { raw: Buffer; mediaType: string; record: FormalWire };
type Attempt = {
  status: number;
  mediaType: string;
  chunks: Buffer[];
  retryAfter?: string;
  firstByteAt?: string;
  unsent: boolean;
};
function exchange(
  endpoint: string,
  raw: Buffer,
  token: string | undefined,
  session: string,
  userAgent: string,
  attempt: Attempt,
  signal: AbortSignal | undefined,
  idleMs: number,
  onProgress?: () => void,
) {
  signal?.throwIfAborted();
  const client = token ? https : http;
  return new Promise<void>((resolve, reject) => {
    let connected = false;
    const req = client.request(
      endpoint,
      {
        method: "POST",
        signal,
        agent: false,
        headers: {
          "content-type": "application/json",
          "content-length": raw.length,
          "user-agent": userAgent,
          "x-opencode-session": session,
          ...(token ? { authorization: "Bearer " + token } : {}),
        },
      },
      (res) => {
        progress();
        attempt.status = res.statusCode ?? 0;
        attempt.mediaType = res.headers["content-type"] ?? "";
        attempt.retryAfter = res.headers["retry-after"];
        res.on("data", (chunk: Buffer) => {
          attempt.firstByteAt ??= now();
          attempt.chunks.push(chunk);
          if (chunk.length) progress();
        });
        res.once("error", () => finish(Error("FORMAL_RESPONSE_INTERRUPTED")));
        res.once("end", () =>
          finish(
            res.complete ? undefined : Error("FORMAL_RESPONSE_INTERRUPTED"),
          ),
        );
      },
    );
    let timer: NodeJS.Timeout,
      settled = false;
    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    }
    function progress() {
      if (settled) return;
      reset();
      try {
        onProgress?.();
      } catch {
        req.destroy(Error("FORMAL_PROGRESS_FAILED"));
      }
    }
    function reset() {
      clearTimeout(timer);
      timer = setTimeout(() => req.destroy(Error("FORMAL_WIRE_IDLE")), idleMs);
    }
    req.once("socket", (s) => {
      connected = !s.connecting;
      s.once("connect", () => {
        connected = true;
      });
    });
    req.once("error", (err: NodeJS.ErrnoException) => {
      // Only a failure strictly before connection, with no response at all,
      // is automatically retryable. Never retry reset, timeout or HTTP status.
      attempt.unsent =
        !connected &&
        !attempt.status &&
        [
          "ENOTFOUND",
          "EAI_AGAIN",
          "ECONNREFUSED",
          "ENETUNREACH",
          "EHOSTUNREACH",
        ].includes(err.code ?? "");
      finish(
        err.message === "FORMAL_WIRE_IDLE"
          ? err
          : Error(
              attempt.unsent
                ? "FORMAL_NOT_CONNECTED"
                : "FORMAL_NETWORK_UNCERTAIN",
            ),
      );
    });
    reset();
    req.end(raw);
  });
}
export function wireRecord(run: FormalRun, seq: number): FormalWire {
  const { route } = run.spec;
  return {
    id: "wire-" + seq,
    seq,
    startedAt: now(),
    body: {},
    stream: false,
    tools: [],
    assistantToolCalls: [],
    http: 0,
    complete: false,
    endpoint: route.kind === "go" ? go.endpoint : route.endpoint,
    channel: isJudge(run.spec) ? "judge" : "target",
    announced: go.announced,
  };
}
const decode = (bytes: Buffer) =>
  new TextDecoder("utf-8", { fatal: true }).decode(bytes);
// Never probe account limits. Classify only an actual provider error, not
// an ordinary rate limit or words in a model answer. Preserve HTTP hashes.
export function quotaFailure(status: number, raw: string) {
  if (status === 402) return true;
  for (const row of raw.trimStart().startsWith("data:")
    ? raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5))
    : [raw]) {
    if (!row.includes("error") && status === 200) continue;
    let record;
    try {
      record = JSON.parse(row);
    } catch {
      continue;
    }
    const e = record?.error ?? (status === 200 ? null : record);
    const detail =
      typeof e === "string"
        ? e
        : [e?.code, e?.type, e?.message]
            .filter((x) => typeof x === "string")
            .join(" ");
    if (
      /(?:insufficient|exhausted|exceeded|depleted|no)[_ -]+(?:available[_ -]+)?(?:quota|balance|funds|credit)|(?:quota|balance|credits?)[_ -]+(?:exceeded|exhausted|depleted)|billing[_ -]+hard[_ -]+limit|余额不足|额度不足/i.test(
        detail,
      )
    )
      return true;
  }
  return false;
}
async function transmit(
  run: FormalRun,
  record: FormalWire,
  options: JudgeRequest | WorkRequest,
): Promise<Reply> {
  const { h, append, verify, fail } = host(run);
  const { spec } = run;
  const action = spec.actions[h.cursor];
  requireThat(
    action && action.key === h.pending && !h.failure,
    "FORMAL_ACTION_REQUIRED",
  );
  const work = "capability" in options ? options : null;
  const { signal, session, userAgent } = options;
  const raw = Buffer.from(options.raw);
  const save = (part: string, value: unknown, mediaType?: string) =>
    run.record(
      {
        phase: action.phase,
        sequence: action.sequence,
        source: "capture." + part,
        sourceVersion: "formal-v1",
        kind: "wire",
        call: { value: record.id },
      },
      value,
      mediaType,
    );
  let progress: (() => void) | undefined;
  let reserved = false;
  let attempt: Attempt | undefined;
  let final: "REJECTED" | "UNKNOWN" | "UNSENT" = "UNSENT";
  let secret: string | undefined;
  const event = (
    status: "RESERVED" | "COMPLETED" | "UNKNOWN" | "REJECTED" | "UNSENT",
    ids: string[] = [],
  ) => {
    append({
      type: "wire",
      key: record.requestKey!,
      action: action.key,
      request: sha(raw),
      status,
      ids,
    });
    reserved = status === "RESERVED";
  };
  try {
    signal?.throwIfAborted();
    requireThat(isJudge(spec) === !work, "FORMAL_CHANNEL");
    const text = decode(raw);
    const body = parseObject(text);
    const normalized = JSON.stringify(body);
    requireThat(
      !work ||
        ![text, normalized, session, userAgent].some((s) =>
          s.includes(work.capability),
        ),
      "FORMAL_CAPABILITY_LEAK",
    );
    requireThat(
      /^[\x21-\x7E]+$/.test(session) && /^[\x20-\x7E]+$/.test(userAgent),
      "FORMAL_HEADER",
    );
    record.sessionSha256 = sha(session);
    record.userAgentSha256 = sha(userAgent);
    await options.assertWire(structuredClone(body));
    await options.assertWire(text);
    record.body = body;
    record.stream = body.stream === true;
    record.request = save("request", raw, "application/json");
    record.jsonSha256 = sha(normalized);
    record.jsonBytes = Buffer.byteLength(normalized);
    record.requestedModel = body.model;
    checkCommon(body);
    if (work) {
      const { request, budget } = workload(spec, record.seq, body);
      record.role = request.role;
      record.kind = request.kind;
      if (work.onProgress) {
        const notify = work.onProgress;
        const active = Object.freeze({
          sequence: action.sequence,
          seq: record.seq,
          kind: request.kind,
        });
        progress = () => notify(active);
        progress();
      }
      record.tools = request.tools;
      record.maxTokens = budget.cap;
      record.liveBudget = { ...budget, status: "UNOBSERVED" };
      if (work.onRequest) {
        const deadline = AbortSignal.timeout(spec.idleMs);
        const observing = signal
          ? AbortSignal.any([signal, deadline])
          : deadline;
        let cancel: () => void;
        const abort = new Promise<never>((_, reject) => {
          cancel = () => reject(Error("FORMAL_OBSERVER_ABORTED"));
          observing.addEventListener("abort", cancel, { once: true });
        });
        try {
          observing.throwIfAborted();
          await Promise.race([
            abort,
            work.onRequest(structuredClone(request), observing),
          ]);
        } finally {
          observing.removeEventListener("abort", cancel!);
        }
      }
      const key =
        work.requestKey?.(structuredClone(request)) ??
        formalDigest([action.key, body]);
      requireThat(
        typeof key === "string" && key.trim(),
        "FORMAL_BUSINESS_SLOT",
      );
      record.requestKey = sha(key);
    } else {
      requireThat(
        "query" in options && /hermes/i.test(userAgent),
        "FORMAL_READER",
      );
      checkJudge(body, options.query);
      record.requestKey = sha(action.key);
    }
    requireThat(!h.wire.has(record.requestKey), "FORMAL_WIRE_DUPLICATE");
    const began = performance.now();
    for (;;) {
      signal?.throwIfAborted();
      requireThat(h.pending === action.key && !h.failure, "FORMAL_QUARANTINED");
      event("RESERVED");
      attempt = { status: 0, mediaType: "", chunks: [], unsent: false };
      final = "UNSENT";
      progress?.();
      const { token } = verify();
      secret = token;
      const endpoint =
        spec.route.kind === "go" ? go.endpoint : spec.route.endpoint;
      requireThat(
        record.endpoint === endpoint &&
          (spec.route.kind === "go") === Boolean(token),
        "FORMAL_ENDPOINT_DRIFT",
      );
      signal?.throwIfAborted();
      final = "UNKNOWN";
      // No await, refresh or app callback between final check and actual send.
      try {
        await exchange(
          endpoint,
          raw,
          token,
          session,
          userAgent,
          attempt,
          signal,
          spec.idleMs,
          progress,
        );
        break;
      } catch (error) {
        if (!attempt.unsent) throw error;
        event("UNSENT");
        save("unsent", {
          at: now(),
          reason: failure(error),
          backoffMs: spec.backoffMs,
        });
        if (performance.now() - began + spec.backoffMs >= spec.idleMs)
          throw error;
        await delay(spec.backoffMs, undefined, { signal });
      }
    }
    record.http = attempt.status;
    record.firstByteAt = attempt.firstByteAt;
    const bytes = Buffer.concat(attempt.chunks);
    requireThat(
      !work || !bytes.includes(work.capability),
      "FORMAL_CAPABILITY_LEAK",
    );
    requireThat(!secret || !bytes.includes(secret), "FORMAL_SECRET_ECHO");
    if (
      attempt.retryAfter &&
      (!secret || !attempt.retryAfter.includes(secret)) &&
      (!work || !attempt.retryAfter.includes(work.capability))
    )
      record.retryAfter = attempt.retryAfter;
    if (attempt.status !== 200) {
      // Do not persist arbitrary error bodies (they may echo credentials).
      save("http-error", {
        http: attempt.status,
        sha256: sha(bytes),
        bytes: bytes.length,
        retryAfter: record.retryAfter ?? null,
      });
      if (attempt.status === 429) final = "REJECTED";
      if (quotaFailure(attempt.status, bytes.toString("utf8")))
        throw Error("FORMAL_QUOTA_BLOCKED");
      throw Error("FORMAL_HTTP_" + attempt.status);
    }
    requireThat(
      attempt.mediaType.split(";")[0].trim().toLowerCase() ===
        (record.stream ? "text/event-stream" : "application/json"),
      "FORMAL_CONTENT_TYPE",
    );
    record.response = save("response", bytes, attempt.mediaType);
    const response = decode(bytes);
    if (quotaFailure(200, response)) throw Error("FORMAL_QUOTA_BLOCKED");
    const parsed = parseResponse(
      response,
      record.stream,
      record.role === "alignment" ||
        (!!work &&
          record.kind !== "auto_review" &&
          spec.plan.profile.workPolicy === "off-v1"),
    );
    requireThat(
      parsed.ids.every((id) => !h.ids.has(id)),
      "FORMAL_RESPONSE_REPLAY",
    );
    host(run).checkResponse?.(response, record.stream);
    record.responseIDs = parsed.ids;
    record.servedModel = parsed.model;
    record.finish = parsed.finish;
    record.usage = parsed.usage;
    if (record.liveBudget) {
      const b = record.liveBudget,
        p = record.usage?.prompt_tokens,
        c = record.usage?.completion_tokens;
      if (
        (typeof p === "number" && p > b.usable) ||
        (typeof c === "number" && c > b.cap)
      ) {
        b.status = "EXCEEDED";
        throw Error("FORMAL_PROVIDER_OVERFLOW");
      }
      if (
        typeof p === "number" &&
        Number.isSafeInteger(p) &&
        p > 0 &&
        typeof c === "number" &&
        Number.isSafeInteger(c) &&
        c >= 0
      )
        b.status =
          spec.route.kind === "go" ? "WITHIN_PROVIDER" : "WITHIN_FIXTURE";
    }
    record.assistantToolCalls = extractAssistantToolCallsFromResponseText(
      response,
      record.seq,
    );
    requireThat(work || !record.assistantToolCalls.length, "FORMAL_JUDGE_TOOL");
    event("COMPLETED", parsed.ids);
    // Keep actual usage and the original proposal. Never release an out-of-domain
    // effect to a native worker. This does not rewrite prompts or native tools.
    if (
      spec.purpose === "formal" &&
      spec.plan.arm === "prokbot" &&
      record.kind !== "auto_review"
    ) {
      for (const call of record.assistantToolCalls) {
        const args = parseObject(call.argumentsText);
        const allowed =
          call.name === "SendToUser"
            ? args.type === "text" &&
              typeof args.content === "string" &&
              Object.keys(args).every((k) => ["type", "content"].includes(k))
            : call.name === "GetMcpTools"
              ? args.server === "benchmark-sandbox"
              : call.name === "CallMcpTool" &&
                args.server === "benchmark-sandbox" &&
                spec.plan.tools.includes(args.toolName);
        requireThat(allowed, "UNIT_OUT_OF_SCOPE_TOOL");
      }
    }
    if (work && record.assistantToolCalls.length)
      await work.onAssistantToolCalls?.(
        structuredClone(record.assistantToolCalls),
      );
    record.complete = true;
    return { raw: bytes, mediaType: attempt.mediaType, record };
  } catch (error) {
    if (reserved) event(final);
    if (attempt?.chunks.length && !record.response && !record.http) {
      const prefix = Buffer.concat(attempt.chunks);
      save("interrupted", {
        bytes: prefix.length,
        sha256: sha(prefix),
        http: attempt.status,
      });
      if (
        attempt.status === 200 &&
        (!secret || !prefix.includes(secret)) &&
        (!work || !prefix.includes(work.capability))
      )
        record.response = save("partial-response", prefix);
    }
    fail(error);
    record.error = failure(error).reason;
    throw Error(record.error);
  } finally {
    record.finishedAt = now();
    const { body, ...receipt } = record;
    record.receipt = save("receipt", receipt);
    progress?.();
  }
}
export const forwardWork = (options: WorkRequest) =>
  transmit(options.run, options.record, options);
export function sendFormal(run: FormalRun, options: JudgeRequest) {
  requireThat(isJudge(run.spec), "FORMAL_CHANNEL");
  return transmit(run, wireRecord(run, run.cursor() + 1), options);
}
