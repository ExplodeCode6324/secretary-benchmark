import { isPair } from "../pair.ts";
import { reserve } from "./reserve.ts";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { noLinks, requireThat, sha } from "../../../io.ts";
import { isolatedLima, reverseBroker } from "../../../operator/prok-tunnel.ts";
import type { ProkBotExecutorConfig } from "../../../prokbot/guest.ts";
import {
  extractAssistantToolCallsFromResponseText,
  type WireAssistantToolCall,
} from "../../v2/wire-forwarder.ts";
import type { EvidenceRef, Role } from "../contract.ts";
import type { Run, Position } from "./store.ts";
import {
  inspectRequest,
  encodeReply,
  defaultReply,
  budgetCheck,
  outputCap,
  type ScriptReply,
  type ScriptRequest,
} from "./script.ts";

export type CaptureOptions = {
  run: Run;
  position: () => Position;
  /** Host-only oracle/future checks. Called on the parsed value and exact text. */
  assertWire: (body: unknown) => void;
  /** Host-only read barrier after capture and before the scripted response. */
  onRequest?: (request: ScriptRequest, signal: AbortSignal) => Promise<void>;
  observationTimeoutMs?: number;
  script?: (request: ScriptRequest) => ScriptReply | undefined;
  onAssistantToolCalls?: (calls: WireAssistantToolCall[]) => void;
  signal?: AbortSignal;
};
export type WireCapture = {
  seq: number;
  id: string;
  startedAt: string;
  finishedAt?: string;
  body: Record<string, unknown>;
  stream: boolean;
  tools: ScriptRequest["tools"];
  assistantToolCalls: WireAssistantToolCall[];
  role?: Role;
  kind?: string;
  requestedModel?: string;
  servedModel?: string;
  maxTokens?: number | null;
  http: number;
  complete: boolean;
  error?: string;
  usage?: Record<string, unknown> | null;
  usageSource?: "scripted-cl100k-chunk1024" | "scripted-override";
  budget?: ReturnType<typeof budgetCheck>;
  reserve?: ReturnType<typeof reserve>;
  request?: EvidenceRef;
  response?: EvidenceRef;
  receipt?: EvidenceRef;
  jsonSha256?: string;
  jsonBytes?: number;
};
const version = "v3-script-1";
const now = () => new Date().toISOString();

/** Local OpenAI chat/completions endpoint. No upstream URL, proxy or live fallback. */
export async function startCapture(options: CaptureOptions) {
  const { run, signal } = options;
  const { arm, profile, transport } = run.frozen.plan;
  requireThat(
    transport === "scripted" && !process.env.BENCHMARK_DISABLE_TARGET,
    "V3_SCRIPTED_ONLY",
  );
  signal?.throwIfAborted();
  const observationTimeoutMs = options.observationTimeoutMs ?? 10000;
  requireThat(
    Number.isSafeInteger(observationTimeoutMs) &&
      observationTimeoutMs > 0 &&
      observationTimeoutMs <= 2147483647,
    "V3_OBSERVER_TIMEOUT_INVALID",
  );
  const token = randomBytes(32).toString("hex");
  const previous = run.refs.filter((r) => r.source === "capture.receipt");
  let sequence = previous.length;
  const records: WireCapture[] = [];
  const active = new Set<Promise<void>>();
  let closing: Promise<void> | undefined;
  let failed = false;
  const scoped = arm === "prokbot" && !!run.frozen.plan.lifecyclePolicy;
  let locked = false;
  const controller = new AbortController();
  let tunnel: Awaited<ReturnType<typeof reverseBroker>> | undefined;
  let opening: ReturnType<typeof reverseBroker> | undefined;
  const release = run.own("scripted-endpoint");
  async function answer(req: http.IncomingMessage, res: http.ServerResponse) {
    if (
      req.method !== "POST" ||
      !["/v1/chat/completions", "/chat/completions"].includes(req.url ?? "") ||
      req.headersDistinct.authorization?.length !== 1 ||
      req.headers.authorization !== "Bearer " + token
    ) {
      res.writeHead(403).end();
      return;
    }
    if (closing || signal?.aborted || failed) {
      res.writeHead(503).end();
      return;
    }
    const seq = ++sequence;
    const pos = { ...options.position() };
    const call = { value: "wire-" + seq };
    const record: WireCapture = {
      seq,
      id: call.value,
      startedAt: now(),
      stream: false,
      body: {},
      tools: [],
      assistantToolCalls: [],
      http: 400,
      complete: false,
    };
    records.push(record);
    const store = (part: string, value: unknown, mediaType?: string) =>
      run.record(
        {
          phase: pos.phase,
          sequence: pos.sequence,
          source: "capture." + part,
          sourceVersion: version,
          kind: "wire",
          call,
        },
        value,
        mediaType,
      );
    let code = "V3_REQUEST_INCOMPLETE";
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      requireThat(req.complete && !closing, "V3_REQUEST_INCOMPLETE");
      const raw = Buffer.concat(chunks);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
      code = "V3_INVALID_JSON";
      const body = JSON.parse(text);
      code = "V3_WIRE_GUARD";
      record.http = 403;
      requireThat(
        !text.includes(token) && !JSON.stringify(body).includes(token),
        "V3_TOKEN_IN_BODY",
      );
      options.assertWire(structuredClone(body));
      options.assertWire(text);
      record.request = store("request", raw, "application/json");
      record.body = body;
      const serialized = Buffer.from(JSON.stringify(body));
      record.jsonSha256 = sha(serialized);
      record.jsonBytes = serialized.length;
      code = "V3_WIRE_FORMAT";
      record.http = 422;
      const request = inspectRequest(arm, seq, body);
      const { role, kind, stream, tools } = request;
      Object.assign(record, {
        role,
        kind,
        stream,
        tools,
        requestedModel: body.model,
      });
      if (scoped || run.frozen.plan.prokbotBuild) {
        record.reserve = reserve(
          request,
          text,
          profile.roles[0].effectiveWindow,
        );
        record.maxTokens = record.reserve.cap;
        if (scoped) {
          code = "V3_SCRIPT_LOCKED";
          requireThat(!locked, code);
          code = "V3_SCRIPT_BUDGET_EXCEEDED";
          requireThat(!record.reserve.reason, code);
        }
        code = "V3_OUTPUT_CONFLICT";
        requireThat(record.reserve.capStatus !== "CONFLICT", code);
      }
      code = "V3_MODEL_DRIFT";
      const budget = profile.roles.find((r) => r.role === role);
      const candidates = profile.roles.filter((r) => r.model === body.model);
      requireThat(
        budget
          ? body.model === budget.model
          : candidates.length &&
              new Set(candidates.map((b) => b.servedModel)).size === 1,
        "V3_MODEL_DRIFT",
      );
      const model = (budget ?? candidates[0]).servedModel;
      code = "V3_OUTPUT_CONFLICT";
      record.maxTokens = outputCap(body);
      if (options.onRequest) {
        code = "V3_OBSERVER_FAILED";
        const disconnect = new AbortController();
        const disconnected = () => disconnect.abort();
        res.once("close", disconnected);
        const deadline = AbortSignal.timeout(observationTimeoutMs);
        const observing = AbortSignal.any([
          controller.signal,
          disconnect.signal,
          deadline,
        ]);
        let abortObservation: (() => void) | undefined;
        try {
          if (res.destroyed) disconnected();
          observing.throwIfAborted();
          // Race explicitly even if a faulty observer ignores the signal. A
          // late completion can never start a script or deliver a tool call.
          const stopped = new Promise<never>((_, reject) => {
            abortObservation = () => reject(observing.reason);
            observing.addEventListener("abort", abortObservation, {
              once: true,
            });
          });
          await Promise.race([
            stopped,
            options.onRequest(structuredClone(request), observing),
          ]);
          observing.throwIfAborted();
        } catch (err) {
          if (observing.aborted)
            code = deadline.aborted
              ? "V3_OBSERVER_TIMEOUT"
              : "V3_OBSERVER_ABORTED";
          throw err;
        } finally {
          if (abortObservation)
            observing.removeEventListener("abort", abortObservation);
          res.off("close", disconnected);
        }
      }
      if (scoped) {
        code = "V3_SCRIPT_LOCKED";
        requireThat(!locked, code);
        code = "V3_EXPLICIT_AUTO_REVIEW_REQUIRED";
        requireThat(
          kind !== "auto_review" ||
            (isPair(run.frozen.plan.lifecyclePolicy) && pos.phase === "tool"),
          code,
        );
      }
      code = "V3_SCRIPT_FAILED";
      const reply =
        options.script?.(structuredClone(request)) ?? defaultReply(request);
      const encoded = encodeReply(reply.servedModel ?? model, request, reply);
      requireThat(!encoded.bytes.includes(token), "V3_TOKEN_IN_BODY");
      record.usage = encoded.usage;
      record.usageSource =
        reply.usage === undefined
          ? "scripted-cl100k-chunk1024"
          : "scripted-override";
      const prompt = encoded.usage?.prompt_tokens;
      record.budget = budgetCheck(
        profile,
        request,
        typeof prompt === "number" && Number.isSafeInteger(prompt) && prompt > 0
          ? prompt
          : null,
      );
      record.servedModel = reply.servedModel ?? model;
      record.assistantToolCalls = extractAssistantToolCallsFromResponseText(
        encoded.bytes.toString(),
        seq,
      );
      code = "V3_SERVED_MODEL_DRIFT";
      requireThat(record.servedModel === model, code);
      code = "V3_SCRIPT_BUDGET_EXCEEDED";
      const completion = encoded.usage?.completion_tokens;
      requireThat(
        record.budget.status !== "EXCEEDED" &&
          !(
            typeof completion === "number" &&
            record.maxTokens !== null &&
            completion > record.maxTokens
          ),
        code,
      );
      record.response = store("response", encoded.bytes, encoded.mediaType);
      code = "V3_PROVENANCE_FAILED";
      if (record.assistantToolCalls.length)
        options.onAssistantToolCalls?.(
          structuredClone(record.assistantToolCalls),
        );
      code = "V3_TARGET_DISCONNECTED";
      await new Promise<void>((resolve, reject) => {
        res.once("close", () =>
          res.writableFinished ? resolve() : reject(Error(code)),
        );
        res.once("error", reject);
        res.writeHead(200, {
          "content-type": encoded.mediaType,
          "cache-control": "no-store",
        });
        res.end(encoded.bytes, resolve);
      });
      record.http = 200;
      record.complete = true;
    } catch {
      if (scoped) locked = true;
      record.error = code;
      if (!res.headersSent && !res.destroyed)
        res
          .writeHead(record.http, { "content-type": "application/json" })
          .end(JSON.stringify({ error: { message: code } }));
      else res.destroy();
    } finally {
      record.finishedAt = now();
      const { body, ...audit } = record;
      record.receipt = store("receipt", audit);
    }
  }
  const server = http.createServer((req, res) => {
    const job = answer(req, res).catch(() => {
      failed = true;
      res.destroy();
    });
    active.add(job);
    void job.finally(() => active.delete(job));
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
  } catch (error) {
    release();
    throw error;
  }
  const port = (server.address() as { port: number }).port;
  const baseUrl = "http://127.0.0.1:" + port + "/v1";
  const abort = () => {
    void close().catch(() => {});
  };
  const close = () =>
    (closing ??= (async () => {
      signal?.removeEventListener("abort", abort);
      controller.abort();
      const stopped = new Promise<void>((resolve) =>
        server.close(() => resolve()),
      );
      server.closeAllConnections();
      await stopped;
      await Promise.all(active);
      if (opening) await opening.catch(() => {});
      await tunnel?.close();
      requireThat(
        !server.listening && !tunnel?.alive() && !failed,
        "V3_CAPTURE_STOP_UNCONFIRMED",
      );
      release();
    })());
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) {
    await close();
    signal.throwIfAborted();
  }
  return {
    baseUrl,
    port,
    token,
    endpoint: baseUrl + "/chat/completions",
    close,
    assertOpen: () => requireThat(!locked, "V3_SCRIPT_LOCKED"),
    capturesSince: (seq: number) =>
      structuredClone(records.filter((r) => r.seq > seq)),
    state: () =>
      structuredClone({
        inFlight: active.size,
        completed: records.filter((r) => r.complete).length,
        servedModel: records.findLast((r) => r.complete)?.servedModel,
        failures: records.filter((r) => r.error),
        captures: records,
      }),
    /** Only the dedicated, verified Lima guest may receive a reverse listener. */
    async connectGuest(executor: ProkBotExecutorConfig) {
      requireThat(
        arm === "prokbot" &&
          !opening &&
          !closing &&
          executor.mode === "lima" &&
          executor.limaHome &&
          /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(executor.limaInstance ?? ""),
        "V3_VM_REQUIRED",
      );
      noLinks(executor.limaHome);
      const vm = isolatedLima(executor);
      noLinks(vm.sshConfig);
      opening = reverseBroker(vm, port, controller.signal, true);
      tunnel = await opening;
      controller.signal.throwIfAborted();
      return {
        externalBrokerCapability: token,
        externalBrokerUrl: "http://127.0.0.1:" + tunnel.guestPort + "/v1",
        alive: tunnel.alive,
      };
    },
  };
}
export type Capture = Awaited<ReturnType<typeof startCapture>>;
