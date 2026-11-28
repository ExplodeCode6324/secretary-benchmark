import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import { finished } from "node:stream/promises";
import { noLinks, requireThat, sha, syncDir } from "../io.ts";
import { dir, put, save, seal } from "./files.ts";
import {
  comparisonCeiling,
  directEndpoint,
  directModel,
  workLimits,
  type Comparison,
  type WorkRole,
} from "./comparison.ts";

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

function validateWire(
  body: any,
  policy: WorkRole,
  blocked: string[],
  replay: Map<string, string>,
) {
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
  requireThat(
    body &&
      Object.keys(body).every((k) => allowedFields.has(k)) &&
      body.model === directModel &&
      body.stream === true &&
      Object.keys(body.thinking ?? {}).length === 1 &&
      body.thinking.type === "enabled" &&
      body.reasoning_effort === policy.effort &&
      (policy.temperature === null
        ? !Object.hasOwn(body, "temperature")
        : body.temperature === policy.temperature) &&
      validCount(body.max_tokens) &&
      body.max_tokens > 0 &&
      body.max_tokens <= workLimits.outputTokens &&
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
          policy.tools.includes(name) &&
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
          typeof msg.reasoning_content === "string" &&
          msg.reasoning_content.length > 0,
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
          !replay.has(call.id) || replay.get(call.id) === msg.reasoning_content,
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
  assertTool?: (name: string, complete: boolean) => void;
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
    calls = new Map<number, { id: string; name: string }>();
  let byteCount = 0,
    status: number | null = null,
    requestId: string | null = null,
    firstByteMs: number | null = null,
    firstFrameMs: number | null = null,
    finish: string | null = null,
    model: string | null = null,
    fingerprint: string | null = null,
    usage: any = null,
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
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "secretary-benchmark/1",
        ...(options.key ? { Authorization: "Bearer " + options.key } : {}),
      },
      body: new Uint8Array(options.wire),
    });
    status = reply.status;
    requestId =
      reply.headers.get("x-request-id") ?? reply.headers.get("request-id");
    requireThat(
      !reply.ok ||
        reply.headers.get("content-type")?.split(";")[0].trim() ===
          "text/event-stream",
      "Unexpected DeepSeek response media type",
    );
    requireThat(reply.body, "Missing DeepSeek response body");
    let pending: Uint8Array = Buffer.alloc(0);
    for await (const chunk of reply.body as unknown as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted();
      if (firstByteMs === null) {
        firstByteMs = Math.round(performance.now() - began);
        arm(times.interFrameMs, "DEEPSEEK_INTER_FRAME_TIMEOUT");
      }
      byteCount += chunk.length;
      requireThat(
        byteCount <= boundedBytes,
        "DeepSeek response exceeds evidence ceiling",
      );
      chunks.push(Buffer.from(chunk));
      if (!reply.ok) continue;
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
        const data = utf8
          .decode(frame)
          .split(/\r?\n/)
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
        const event = JSON.parse(data);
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
        if (event.usage != null) usage = event.usage;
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
          if (typeof delta.reasoning_content === "string")
            reasoning += delta.reasoning_content;
          for (const call of delta.tool_calls ?? []) {
            requireThat(
              validCount(call.index),
              "Invalid DeepSeek tool response",
            );
            const item = calls.get(call.index) ?? { id: "", name: "" };
            item.id += call.id ?? "";
            item.name += call.function?.name ?? "";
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
                calls.size > 0 && reasoning,
                "Missing DeepSeek tool-call evidence at finish",
              );
              for (const item of calls.values()) {
                requireThat(
                  item.id && item.name,
                  "Incomplete DeepSeek tool call",
                );
                options.assertTool?.(item.name, true);
              }
            }
          }
        }
        await options.forward(frame, signal);
      }
      pending = pending.subarray(last);
    }
    if (!reply.ok) {
      const error = Buffer.concat(chunks).toString("utf8");
      throw Error(
        (reply.status === 402 ||
        /(?:insufficient[ _-](?:quota|credits|balance)|quota.{0,30}(?:exceed|limit|exhaust))/i.test(
          error,
        )
          ? "PROVIDER_QUOTA_LIMIT HTTP "
          : "DeepSeek HTTP ") + reply.status,
      );
    }
    requireThat(
      !pending.length && finish && model && done,
      "Incomplete DeepSeek provider stream",
    );
    requireThat(
      !calls.size ||
        (finish === "tool_calls" &&
          reasoning &&
          [...calls.values()].every((c) => c.id && c.name)),
      "Incomplete DeepSeek tool-turn evidence",
    );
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
    requestId,
    firstByteMs,
    firstFrameMs,
    finish,
    model,
    fingerprint,
    elapsedMs,
    usage,
    calls,
    reasoning,
    done,
    hold,
  };
}

type Epoch = {
  sequence: number;
  blocked: string[];
  accepting: boolean;
  used: Map<string, number>;
  wireDigests: Set<string>;
  pending: Set<Promise<void>>;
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

export async function deepSeekGateway(
  root: string,
  m: any,
  trajectory: AbortSignal,
  key?: string,
  authorize?: (assertHealthy: () => void) => Promise<void>,
) {
  const comparison: Comparison = m.config.comparison;
  const live = m.config.workload === "deepseek";
  requireThat(live ? !!key : !key, "DeepSeek work authentication mismatch");
  requireThat(
    live === Boolean(authorize),
    "Live DeepSeek dispatch requires execution admission",
  );
  trajectory.throwIfAborted();
  ownDispatch(root);
  const url = live ? directEndpoint : comparison.rehearsalEndpoint!;
  const capabilities = new Map(
    Object.keys(comparison.roles).map((role) => [role, randomUUID()]),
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
  ) => {
    if (++refusals <= 128)
      save(path.join(root, "rejected-work", randomUUID() + ".json"), {
        at: new Date().toISOString(),
        role,
        sequence: sequence ?? null,
        reason,
      });
  };
  async function handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    started: Epoch | undefined,
  ) {
    const role = /^\/role\/([a-z][a-z0-9_-]*)\/v1\/chat\/completions$/.exec(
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
      res.writeHead(409).end();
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
      const bytes = Buffer.concat(chunks),
        body = JSON.parse(utf8.decode(bytes));
      const policy = comparison.roles[role];
      attemptSignal.throwIfAborted();
      requireThat(!key || !bytes.includes(key), "Credential in outbound body");
      requireThat(
        ![...capabilities.values()].some((s) => bytes.includes(s)),
        "Capability in outbound body",
      );
      validateWire(body, policy, started.blocked, replay);
      const used = started.used.get(role) ?? 0;
      requireThat(
        used < policy.allocations[started.sequence - 1] &&
          total < comparisonCeiling(m.config),
        "DeepSeek role/epoch allowance exhausted",
      );
      const digest = sha(bytes);
      requireThat(
        !started.wireDigests.has(digest),
        "Repeated DeepSeek wire in the same epoch",
      );
      const at = new Date().toISOString();
      const reqPath = path.join(transport, id);
      // Save exact request and synchronous durable reservation before first send.
      put(reqPath + ".wire", bytes);
      save(reqPath + ".request.json", {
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
      started.wireDigests.add(digest);
      started.used.set(role, used + 1);
      total++;
      const outcome = await streamDeepSeek({
        url,
        wire: bytes,
        key,
        signal: attemptSignal,
        returnModel: comparison.release.returnedModel,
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
        assertTool(name, complete) {
          requireThat(
            policy.tools.some((tool) =>
              complete ? tool === name : tool.startsWith(name),
            ),
            "Unapproved DeepSeek response tool",
          );
        },
        async forward(frame, streaming) {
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
      if (
        !failure &&
        [...outcome.calls.values()].some(
          (call) =>
            !policy.tools.includes(call.name) ||
            (replay.has(call.id) && replay.get(call.id) !== outcome.reasoning),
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
        usage.prompt_tokens > workLimits.contextTokens
      )
        failure = "DeepSeek prompt exceeded offered context";
      if (failure) refuse(failure);
      const tariff = comparison.tariff;
      const cost =
        live &&
        tariff &&
        validCount(usage?.prompt_cache_hit_tokens) &&
        validCount(usage?.prompt_cache_miss_tokens) &&
        validCount(usage?.completion_tokens) &&
        usage.prompt_tokens ===
          usage.prompt_cache_hit_tokens + usage.prompt_cache_miss_tokens
          ? (usage.prompt_cache_hit_tokens * tariff.cacheHit +
              usage.prompt_cache_miss_tokens * tariff.cacheMiss +
              usage.completion_tokens * tariff.output) /
            1e6
          : null;
      put(reqPath + ".sse", raw);
      save(reqPath + ".response.json", {
        id,
        at,
        kind: "workload",
        role,
        sequence: started.sequence,
        status: outcome.status,
        requestId: outcome.requestId,
        rawDigest: sha(raw),
        firstByteMs: outcome.firstByteMs,
        firstFrameMs: outcome.firstFrameMs,
        elapsedMs: outcome.elapsedMs,
        finishReason: outcome.finish,
        models: outcome.model ? [outcome.model] : [],
        usage: usage ?? null,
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
          cash_debit_usd: null,
          billing_source: cost === null ? null : "frozen-tariff-estimate",
          identity: {
            model: outcome.model,
            fingerprint: outcome.fingerprint,
            version:
              outcome.model === comparison.release.model ? outcome.model : null,
          },
        },
      });
      requireThat(
        !failure && !attemptSignal.aborted,
        failure ??
          firstFailure ??
          "Target did not receive a complete DeepSeek stream",
      );
      for (const call of outcome.calls.values())
        replay.set(call.id, outcome.reasoning);
      const delivered = finished(res, { signal: attemptSignal, cleanup: true });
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
      if (!reserved) rejection(role, started?.sequence, reason);
      if (res.headersSent) res.destroy();
      else
        res
          .writeHead(409, { "Content-Type": "application/json" })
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
