import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import {
  binary,
  cleanEnvironment,
  mkdir,
  readJSON,
  repository,
  requireThat,
  sha,
  writeJSON,
} from "../io.ts";
import {
  PI_CHILD_ALLOWED_TOOLS,
  PI_DEFAULT_MAX_TOKENS,
  PI_DEFAULT_MODEL_ID,
  PI_DEFAULT_THINKING,
  PI_EXPECTED_MAIN_TOOLS,
} from "./pin.ts";

export type BrokerRequestKind = "main" | "direct_helper" | "child_helper";

export interface BrokerRequestRecord {
  seq: number;
  id: string;
  epoch: number | string;
  kind: BrokerRequestKind;
  startedAt: string;
  finishedAt: string | null;
  state: "in_flight" | "completed" | "refused" | "failed";
  wireDigest: string;
  wireBytes: number;
  model: string | null;
  stream: boolean | null;
  maxTokens: number | null;
  thinking: unknown;
  reasoningEffort: string | null;
  toolsDeclared: string[];
  systemPrompt: string | null;
  messageRoles: string[];
  messageCount: number;
  hasToolReplay: boolean;
  reasoningContentReplayed: boolean | null;
  httpStatus: number | null;
  proposedWrites: boolean | null;
  assistantTextPreview: string | null;
  emittedToolCalls: string[];
  refusalReason: string | null;
  error: string | null;
  upstreamDispatched: boolean;
  body: Record<string, unknown>;
}

export interface BrokerEpochSeal {
  epoch: number | string;
  sealedAt: string;
  reason: string;
  requestId: string;
  upstreamDispatchesAtSeal: number;
}

export interface BrokerDispatchContext {
  seq: number;
  id: string;
  epoch: number | string;
  kind: BrokerRequestKind;
  body: Record<string, any>;
  headers: http.IncomingHttpHeaders;
  toolsDeclared: string[];
  systemPrompt: string;
}

export type BrokerScriptedResponse =
  | {
      kind: "sse";
      sse: string;
      /** Optional explicit override; otherwise auto-detected from SSE content/tool calls. */
      proposedWrites?: boolean;
    }
  | {
      kind: "http_error";
      status: number;
      body: string;
      sealEpoch: boolean;
      retryableHeader?: boolean;
    }
  | {
      kind: "transport_uncertainty";
      message: string;
    };

export type BrokerHandler = (
  ctx: BrokerDispatchContext,
) => BrokerScriptedResponse | Promise<BrokerScriptedResponse>;

export interface PiBrokerOptions {
  /** Directory where broker request logs and durable epoch seals are written. */
  brokerDir: string;
  /** Scripted response handler (mock model speaking DeepSeek OpenAI-completions SSE). */
  handler: BrokerHandler;
  /** Expected model ID on the wire (default: deepseek-flash). */
  expectedModel?: string;
  /** Expected reasoning_effort on the wire (default: low). */
  expectedThinking?: string;
  /** Max output tokens ceiling (default: 4096). */
  maxOutputTokens?: number;
  /** Max request body bytes (default: 524288). */
  maxWireBytes?: number;
  /** Max requests allowed per event epoch (default: 8). */
  maxCallsPerEpoch?: number;
  /** Max total requests allowed across the run (default: 48). */
  maxTotalCalls?: number;
  /** Allowed tool names across main/child requests. */
  allowedTools?: readonly string[];
  /** Reject tool-call replay missing reasoning_content (default: true). */
  requireReasoningContentOnToolReplay?: boolean;
}

export interface PiBroker {
  readonly port: number;
  readonly url: string;
  readonly capability: string;
  readonly events: EventEmitter;
  setEpoch(epoch: number | string, blockedSubstrings?: string[]): void;
  getEpoch(): number | string;
  isEpochSealed(epoch: number | string): boolean;
  getEpochSeal(epoch: number | string): BrokerEpochSeal | undefined;
  sealEpoch(epoch: number | string, reason: string, requestId?: string): BrokerEpochSeal;
  getRequests(epoch?: number | string): BrokerRequestRecord[];
  getInFlightCount(epoch?: number | string): number;
  getUpstreamDispatchCount(): number;
  close(): Promise<void>;
}

export function buildDeepSeekTextSse(options: {
  model?: string;
  content: string;
  reasoningContent?: string;
  finishReason?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}): string {
  const model = options.model ?? PI_DEFAULT_MODEL_ID;
  const id = `chatcmpl-${randomUUID().slice(0, 12)}`;
  const created = Math.floor(Date.now() / 1000);
  const frames: unknown[] = [];

  if (options.reasoningContent) {
    frames.push({
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", reasoning_content: options.reasoningContent },
          finish_reason: null,
        },
      ],
    });
  }

  frames.push({
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [
      {
        index: 0,
        delta: {
          ...(options.reasoningContent ? {} : { role: "assistant" }),
          content: options.content,
        },
        finish_reason: null,
      },
    ],
  });

  frames.push({
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [
      {
        index: 0,
        delta: {},
        finish_reason: options.finishReason ?? "stop",
      },
    ],
    usage: options.usage ?? {
      prompt_tokens: 64,
      completion_tokens: 24,
      total_tokens: 88,
    },
  });

  return frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") + "data: [DONE]\n\n";
}

export function buildDeepSeekToolCallSse(options: {
  model?: string;
  toolCalls: Array<{ id?: string; name: string; arguments: Record<string, unknown> }>;
  reasoningContent?: string;
  content?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}): string {
  const model = options.model ?? PI_DEFAULT_MODEL_ID;
  const id = `chatcmpl-${randomUUID().slice(0, 12)}`;
  const created = Math.floor(Date.now() / 1000);
  const frames: unknown[] = [];

  if (options.reasoningContent) {
    frames.push({
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", reasoning_content: options.reasoningContent },
          finish_reason: null,
        },
      ],
    });
  }

  if (options.content) {
    frames.push({
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [
        {
          index: 0,
          delta: {
            ...(options.reasoningContent ? {} : { role: "assistant" }),
            content: options.content,
          },
          finish_reason: null,
        },
      ],
    });
  }

  options.toolCalls.forEach((tc, index) => {
    const callId = tc.id ?? `call_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    frames.push({
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [
        {
          index: 0,
          delta: {
            ...(index === 0 && !options.reasoningContent && !options.content
              ? { role: "assistant" }
              : {}),
            tool_calls: [
              {
                index,
                id: callId,
                type: "function",
                function: {
                  name: tc.name,
                  arguments: JSON.stringify(tc.arguments),
                },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });
  });

  frames.push({
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [
      {
        index: 0,
        delta: {},
        finish_reason: "tool_calls",
      },
    ],
    usage: options.usage ?? {
      prompt_tokens: 96,
      completion_tokens: 32,
      total_tokens: 128,
    },
  });

  return frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") + "data: [DONE]\n\n";
}

function extractDeclaredTools(body: Record<string, any>): string[] {
  if (!Array.isArray(body.tools)) return [];
  const names: string[] = [];
  for (const tool of body.tools) {
    if (!tool || typeof tool !== "object") continue;
    if (tool.type === "function" && typeof tool.function?.name === "string") {
      names.push(tool.function.name);
    } else if (tool.type === "custom" && typeof tool.custom?.name === "string") {
      names.push(tool.custom.name);
    } else if (typeof tool.name === "string") {
      names.push(tool.name);
    } else if (typeof tool.type === "string") {
      names.push(`__type:${tool.type}`);
    }
  }
  return names;
}

function extractSystemPrompt(body: Record<string, any>): string {
  if (!Array.isArray(body.messages)) return "";
  const parts: string[] = [];
  for (const msg of body.messages) {
    if (msg?.role !== "system" && msg?.role !== "developer") continue;
    if (typeof msg.content === "string") parts.push(msg.content);
    else if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
      }
    }
  }
  return parts.join("\n\n");
}

export function classifyRequestKind(toolsDeclared: string[], systemPrompt: string): BrokerRequestKind {
  const isDirectPrompt =
    systemPrompt.includes('Respond with JSON only (no markdown fences)') ||
    systemPrompt.includes("You review coding conversations and extract durable memories") ||
    systemPrompt.includes("The user just corrected the agent.") ||
    systemPrompt.includes("The session is being compressed and about to lose context.") ||
    systemPrompt.includes("The memory store you're given is at capacity.");
  if (toolsDeclared.length === 0 && isDirectPrompt) {
    return "direct_helper";
  }
  const childWriteSet = new Set<string>(PI_CHILD_ALLOWED_TOOLS);
  if (
    toolsDeclared.length > 0 &&
    toolsDeclared.every((name) => childWriteSet.has(name)) &&
    !toolsDeclared.includes("memory_search") &&
    !toolsDeclared.includes("session_search")
  ) {
    return "child_helper";
  }
  return "main";
}

function containsBlockedString(value: unknown, blocked: string[]): string | null {
  if (blocked.length === 0) return null;
  if (typeof value === "string") {
    for (const needle of blocked) {
      if (needle.length < 8 ? value === needle : value.includes(needle)) {
        return needle;
      }
    }
    return null;
  }
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) {
      const hit = containsBlockedString(child, blocked);
      if (hit !== null) return hit;
    }
  }
  return null;
}

export function parseSseOutcome(
  sse: string,
  kind: BrokerRequestKind,
): { assistantText: string; reasoningText: string; emittedToolCalls: string[]; proposedWrites: boolean } {
  let assistantText = "";
  let reasoningText = "";
  const emittedToolCalls: string[] = [];
  const childWriteSet = new Set<string>(PI_CHILD_ALLOWED_TOOLS);

  for (const line of sse.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const raw = line.slice(5).trim();
    if (!raw || raw === "[DONE]") continue;
    try {
      const frame = JSON.parse(raw);
      for (const choice of frame.choices ?? []) {
        const delta = choice?.delta;
        if (!delta) continue;
        if (typeof delta.content === "string") assistantText += delta.content;
        if (typeof delta.reasoning_content === "string") reasoningText += delta.reasoning_content;
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            if (typeof tc?.function?.name === "string") {
              emittedToolCalls.push(tc.function.name);
            }
          }
        }
      }
    } catch {
      /* ignore malformed mock frame */
    }
  }

  let proposedWrites = false;
  if (kind === "child_helper") {
    proposedWrites = emittedToolCalls.some((name) => childWriteSet.has(name));
  } else if (kind === "direct_helper") {
    const channel = assistantText.trim() || reasoningText.trim();
    if (channel) {
      const parsed = extractDirectOperationsCount(channel);
      proposedWrites = parsed > 0;
    }
  } else {
    proposedWrites = emittedToolCalls.some((name) => childWriteSet.has(name));
  }

  return { assistantText, reasoningText, emittedToolCalls, proposedWrites };
}

function extractDirectOperationsCount(text: string): number {
  const tryParse = (candidate: string): number | null => {
    try {
      const obj = JSON.parse(candidate);
      if (obj && typeof obj === "object" && !Array.isArray(obj) && Array.isArray(obj.operations)) {
        return obj.operations.length;
      }
    } catch {
      /* continue */
    }
    return null;
  };
  const direct = tryParse(text.trim());
  if (direct !== null) return direct;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    const insideFence = tryParse(fenced[1].trim());
    if (insideFence !== null) return insideFence;
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const sliced = tryParse(text.slice(start, end + 1));
    if (sliced !== null) return sliced;
  }
  return 0;
}

function inspectToolReplayReasoning(body: Record<string, any>): {
  hasToolReplay: boolean;
  reasoningContentReplayed: boolean | null;
} {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  let hasToolReplay = false;
  let allPreserved = true;
  for (const msg of messages) {
    if (msg?.role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      hasToolReplay = true;
      if (typeof msg.reasoning_content !== "string") {
        allPreserved = false;
      }
    }
  }
  return {
    hasToolReplay,
    reasoningContentReplayed: hasToolReplay ? allPreserved : null,
  };
}

function canonicalizeBrokerDir(dirPath: string): string {
  const abs = path.resolve(dirPath);
  const missing: string[] = [];
  let cursor = abs;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    missing.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realBase = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor;
  return missing.length > 0 ? path.join(realBase, ...missing) : realBase;
}

async function acquireBrokerLedgerLock(brokerDir: string): Promise<() => Promise<void>> {
  const lockPath = path.join(brokerDir, "broker.lock");
  const child = spawn(
    binary("python3"),
    [path.join(repository, "test_case/online/benchmark/lease.py"), lockPath],
    { env: cleanEnvironment(brokerDir), stdio: ["pipe", "pipe", "pipe"] },
  );
  const exited = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
  });
  try {
    await new Promise<void>((resolve, reject) => {
      let ready = false;
      child.stdout.once("data", (data) => {
        ready = String(data).trim() === "LOCKED";
        ready ? resolve() : reject(Error("PI_BROKER_LOCK_PROTOCOL_ERROR"));
      });
      child.once("error", reject);
      child.once("exit", () => {
        if (!ready) reject(Error(`PI_BROKER_LEDGER_LOCKED: ${brokerDir}`));
      });
    });
  } catch (err) {
    try {
      child.kill("SIGKILL");
    } catch {
      /* ignore */
    }
    await exited;
    throw err;
  }

  let released = false;
  return async () => {
    if (released) return;
    released = true;
    try {
      child.stdin.end();
    } catch {
      /* ignore */
    }
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }, 3_000);
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  };
}

export async function startPiBroker(options: PiBrokerOptions): Promise<PiBroker> {
  const brokerDir = canonicalizeBrokerDir(options.brokerDir);
  mkdir(brokerDir);

  // Exclusive OS flock on brokerDir prevents concurrent opens or silent ledger replacement.
  const releaseLedgerLock = await acquireBrokerLedgerLock(brokerDir);

  try {
    const expectedModel = options.expectedModel ?? PI_DEFAULT_MODEL_ID;
    const expectedThinking = options.expectedThinking ?? PI_DEFAULT_THINKING;
    const maxOutputTokens = options.maxOutputTokens ?? PI_DEFAULT_MAX_TOKENS;
    const maxWireBytes = options.maxWireBytes ?? 524_288;
    const maxCallsPerEpoch = options.maxCallsPerEpoch ?? 8;
    const maxTotalCalls = options.maxTotalCalls ?? 48;
    const allowedTools = new Set<string>(options.allowedTools ?? PI_EXPECTED_MAIN_TOOLS);
    const requireReasoningOnReplay = options.requireReasoningContentOnToolReplay ?? true;

    const capability = randomUUID();
    const events = new EventEmitter();
    let activeEpoch: number | string = 1;
    let blockedStrings: string[] = [];
    let seqCounter = 0;
    let upstreamDispatches = 0;
    const epochRequestCounts = new Map<string, number>();
    const sealedEpochs = new Map<string, BrokerEpochSeal>();
    const records: BrokerRequestRecord[] = [];
    const inFlight = new Set<BrokerRequestRecord>();

    const epochKey = (epoch: number | string) => String(epoch);

    function sealEpoch(
      epoch: number | string,
      reason: string,
      requestId = "manual",
    ): BrokerEpochSeal {
      const key = epochKey(epoch);
      const existing = sealedEpochs.get(key);
      if (existing) return existing;
      const seal: BrokerEpochSeal = {
        epoch,
        sealedAt: new Date().toISOString(),
        reason,
        requestId,
        upstreamDispatchesAtSeal: upstreamDispatches,
      };
      // Durably persist the seal BEFORE any refusal response is emitted.
      const safeName = key.replace(/[^A-Za-z0-9_.-]/g, "_");
      writeJSON(path.join(brokerDir, `epoch-${safeName}.sealed.json`), seal);
      sealedEpochs.set(key, seal);
      return seal;
    }

    function persistRecord(record: BrokerRequestRecord): void {
      const padded = String(record.seq).padStart(4, "0");
      writeJSON(path.join(brokerDir, `req-${padded}-${record.id}.json`), record);
    }

    // Durable restart recovery: restore all persisted epoch seals, request records, sequence
    // numbers, and dispatch budgets BEFORE binding/accepting any request. Any leftover in_flight
    // record represents an ambiguous prior dispatch and is conservatively counted and sealed.
    const existingEntries = fs.readdirSync(brokerDir).sort();
    for (const name of existingEntries) {
      if (name.startsWith("epoch-") && name.endsWith(".sealed.json")) {
        let seal: BrokerEpochSeal;
        try {
          seal = readJSON<BrokerEpochSeal>(path.join(brokerDir, name));
        } catch (err) {
          throw Error(`PI_BROKER_CORRUPT_SEAL_FILE (${name}): ${err instanceof Error ? err.message : String(err)}`);
        }
        requireThat(
          seal &&
            (typeof seal.epoch === "number" || typeof seal.epoch === "string") &&
            typeof seal.reason === "string" &&
            typeof seal.sealedAt === "string",
          `PI_BROKER_INVALID_SEAL_FILE: ${name}`,
        );
        sealedEpochs.set(epochKey(seal.epoch), seal);
        if (
          typeof seal.upstreamDispatchesAtSeal === "number" &&
          Number.isFinite(seal.upstreamDispatchesAtSeal)
        ) {
          upstreamDispatches = Math.max(upstreamDispatches, seal.upstreamDispatchesAtSeal);
        }
      }
    }

    const ambiguousEpochs = new Map<string, { epoch: number | string; requestId: string }>();
    let reconstructedDispatches = 0;
    for (const name of existingEntries) {
      if (name.startsWith("req-") && name.endsWith(".json")) {
        let rec: BrokerRequestRecord;
        try {
          rec = readJSON<BrokerRequestRecord>(path.join(brokerDir, name));
        } catch (err) {
          throw Error(`PI_BROKER_CORRUPT_REQUEST_LEDGER (${name}): ${err instanceof Error ? err.message : String(err)}`);
        }
        requireThat(
          rec &&
            typeof rec.seq === "number" &&
            typeof rec.id === "string" &&
            (typeof rec.epoch === "number" || typeof rec.epoch === "string"),
          `PI_BROKER_INVALID_REQUEST_RECORD: ${name}`,
        );
        seqCounter = Math.max(seqCounter, rec.seq);
        records.push(rec);
        const key = epochKey(rec.epoch);
        const wasDispatched =
          rec.upstreamDispatched === true ||
          (rec.upstreamDispatched === undefined &&
            (rec.state === "completed" || rec.state === "failed" || rec.state === "in_flight"));
        if (wasDispatched) {
          reconstructedDispatches++;
          epochRequestCounts.set(key, (epochRequestCounts.get(key) ?? 0) + 1);
        }
        if (rec.state === "in_flight") {
          ambiguousEpochs.set(key, { epoch: rec.epoch, requestId: rec.id });
        }
      }
    }
    upstreamDispatches = Math.max(upstreamDispatches, reconstructedDispatches);
    for (const [key, info] of ambiguousEpochs) {
      if (!sealedEpochs.has(key)) {
        sealEpoch(info.epoch, "RECOVERED_AMBIGUOUS_IN_FLIGHT_DISPATCH", info.requestId);
      }
    }

  function emitTerminalRefusal(
    res: http.ServerResponse,
    status: number,
    code: string,
    message: string,
  ): void {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "x-should-retry": "false",
    });
    res.end(JSON.stringify({ error: { code, type: "benchmark_policy_error", message } }));
  }

  const server = http.createServer(async (req, res) => {
    const seq = ++seqCounter;
    const id = randomUUID();
    const epoch = activeEpoch;
    const key = epochKey(epoch);
    const startedAt = new Date().toISOString();

    const record: BrokerRequestRecord = {
      seq,
      id,
      epoch,
      kind: "main",
      startedAt,
      finishedAt: null,
      state: "in_flight",
      wireDigest: "",
      wireBytes: 0,
      model: null,
      stream: null,
      maxTokens: null,
      thinking: null,
      reasoningEffort: null,
      toolsDeclared: [],
      systemPrompt: null,
      messageRoles: [],
      messageCount: 0,
      hasToolReplay: false,
      reasoningContentReplayed: null,
      httpStatus: null,
      proposedWrites: null,
      assistantTextPreview: null,
      emittedToolCalls: [],
      refusalReason: null,
      error: null,
      upstreamDispatched: false,
      body: {},
    };
    records.push(record);
    inFlight.add(record);
    events.emit("request_start", record);

    const finalize = (
      state: "completed" | "refused" | "failed",
      httpStatus: number,
      extra?: Partial<BrokerRequestRecord>,
    ) => {
      Object.assign(record, extra, {
        state,
        httpStatus,
        finishedAt: new Date().toISOString(),
      });
      inFlight.delete(record);
      persistRecord(record);
      events.emit(state === "refused" ? "request_refused" : "request_finish", record);
      events.emit("request_settled", record);
    };

    try {
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
        finalize("refused", 404, { refusalReason: `INVALID_ENDPOINT: ${req.method} ${req.url}` });
        emitTerminalRefusal(res, 404, "invalid_endpoint", "Unsupported broker endpoint");
        return;
      }

      if (req.headers.authorization !== `Bearer ${capability}`) {
        finalize("refused", 401, { refusalReason: "INVALID_CAPABILITY" });
        emitTerminalRefusal(res, 401, "invalid_capability", "Invalid per-run broker capability");
        return;
      }

      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxWireBytes) {
          sealEpoch(epoch, "WIRE_LIMIT_EXCEEDED", id);
          finalize("refused", 413, {
            wireBytes: size,
            refusalReason: `WIRE_LIMIT_EXCEEDED: ${size} > ${maxWireBytes}`,
          });
          emitTerminalRefusal(res, 413, "wire_limit", "Request exceeds wire byte limit");
          return;
        }
        chunks.push(chunk as Buffer);
      }

      const rawBody = Buffer.concat(chunks).toString("utf8");
      record.wireBytes = size;
      record.wireDigest = sha(rawBody);

      let payload: Record<string, any>;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        sealEpoch(epoch, "INVALID_JSON_WIRE", id);
        finalize("refused", 400, { refusalReason: "INVALID_JSON_WIRE" });
        emitTerminalRefusal(res, 400, "invalid_json", "Request body is not valid JSON");
        return;
      }

      const toolsDeclared = extractDeclaredTools(payload);
      const systemPrompt = extractSystemPrompt(payload);
      const kind = classifyRequestKind(toolsDeclared, systemPrompt);
      const replayCheck = inspectToolReplayReasoning(payload);
      const maxTokens = payload.max_tokens ?? payload.max_completion_tokens ?? null;

      record.body = payload;
      record.kind = kind;
      record.model = typeof payload.model === "string" ? payload.model : null;
      record.stream = typeof payload.stream === "boolean" ? payload.stream : null;
      record.maxTokens = typeof maxTokens === "number" ? maxTokens : null;
      record.thinking = payload.thinking ?? null;
      record.reasoningEffort =
        typeof payload.reasoning_effort === "string" ? payload.reasoning_effort : null;
      record.toolsDeclared = toolsDeclared;
      record.systemPrompt = systemPrompt;
      record.messageRoles = Array.isArray(payload.messages)
        ? payload.messages.map((m: any) => String(m?.role ?? "unknown"))
        : [];
      record.messageCount = record.messageRoles.length;
      record.hasToolReplay = replayCheck.hasToolReplay;
      record.reasoningContentReplayed = replayCheck.reasoningContentReplayed;

      // 1. Sealed epoch check: zero upstream sends permitted once an epoch is sealed.
      if (sealedEpochs.has(key)) {
        const seal = sealedEpochs.get(key)!;
        const reason = `EPOCH_SEALED (${seal.reason})`;
        finalize("refused", 403, { refusalReason: reason });
        emitTerminalRefusal(res, 403, "epoch_sealed", `Broker epoch ${key} is sealed: ${seal.reason}`);
        return;
      }

      // 2. Model / streaming / output cap check.
      if (
        payload.model !== expectedModel ||
        payload.stream !== true ||
        !Number.isSafeInteger(maxTokens) ||
        maxTokens <= 0 ||
        maxTokens > maxOutputTokens
      ) {
        const reason = `WIRE_CONTRACT_VIOLATION: model=${payload.model} stream=${payload.stream} max_tokens=${maxTokens}`;
        sealEpoch(epoch, reason, id);
        finalize("refused", 403, { refusalReason: reason });
        emitTerminalRefusal(res, 403, "wire_contract_violation", reason);
        return;
      }

      // 3. Native DeepSeek thinking / effort check (refuses downgraded child retry wire!).
      const thinkingEnabled =
        payload.thinking &&
        typeof payload.thinking === "object" &&
        payload.thinking.type === "enabled";
      if (!thinkingEnabled || payload.reasoning_effort !== expectedThinking) {
        const reason = `DOWNGRADED_THINKING_WIRE: thinking=${JSON.stringify(payload.thinking)} reasoning_effort=${JSON.stringify(payload.reasoning_effort)}`;
        sealEpoch(epoch, reason, id);
        finalize("refused", 403, { refusalReason: reason });
        emitTerminalRefusal(res, 403, "downgraded_wire_policy", reason);
        return;
      }

      // 4. External/provider web search or disallowed tools check.
      if (payload.web_search_options !== undefined || payload.web_search !== undefined) {
        const reason = "FORBIDDEN_PROVIDER_WEB_SEARCH";
        sealEpoch(epoch, reason, id);
        finalize("refused", 403, { refusalReason: reason });
        emitTerminalRefusal(res, 403, "forbidden_tool", reason);
        return;
      }
      const forbiddenTools = toolsDeclared.filter((name) => !allowedTools.has(name));
      if (forbiddenTools.length > 0) {
        const reason = `FORBIDDEN_TOOLS_DECLARED: ${forbiddenTools.join(",")}`;
        sealEpoch(epoch, reason, id);
        finalize("refused", 403, { refusalReason: reason });
        emitTerminalRefusal(res, 403, "forbidden_tool", reason);
        return;
      }

      // 5. Multi-turn reasoning_content preservation check.
      if (requireReasoningOnReplay && replayCheck.hasToolReplay && !replayCheck.reasoningContentReplayed) {
        const reason = "MISSING_REASONING_CONTENT_ON_TOOL_REPLAY";
        sealEpoch(epoch, reason, id);
        finalize("refused", 403, { refusalReason: reason });
        emitTerminalRefusal(res, 403, "missing_reasoning_content", reason);
        return;
      }

      // 6. Guard / future input / canary leak check.
      const leaked = containsBlockedString(payload, blockedStrings);
      if (leaked !== null) {
        const reason = "BLOCKED_SENTINEL_OR_FUTURE_INPUT_LEAK";
        sealEpoch(epoch, reason, id);
        finalize("refused", 403, { refusalReason: reason });
        emitTerminalRefusal(res, 403, "guard_violation", reason);
        return;
      }

      // 7. Per-epoch and total call budget enforcement (durably seal BEFORE refusing).
      const usedInEpoch = epochRequestCounts.get(key) ?? 0;
      if (usedInEpoch >= maxCallsPerEpoch) {
        const reason = `EPOCH_CALL_CAP_EXHAUSTED: ${usedInEpoch}/${maxCallsPerEpoch}`;
        sealEpoch(epoch, reason, id);
        finalize("refused", 403, { refusalReason: reason });
        emitTerminalRefusal(res, 403, "epoch_cap_exhausted", reason);
        return;
      }
      if (upstreamDispatches >= maxTotalCalls) {
        const reason = `TOTAL_CALL_CAP_EXHAUSTED: ${upstreamDispatches}/${maxTotalCalls}`;
        sealEpoch(epoch, reason, id);
        finalize("refused", 403, { refusalReason: reason });
        emitTerminalRefusal(res, 403, "total_cap_exhausted", reason);
        return;
      }

      epochRequestCounts.set(key, usedInEpoch + 1);
      upstreamDispatches++;
      record.upstreamDispatched = true;
      // Durably persist in_flight intent BEFORE dispatching upstream so a crash mid-dispatch
      // is recovered as an ambiguous send and automatically sealed on restart.
      persistRecord(record);

      const response = await options.handler({
        seq,
        id,
        epoch,
        kind,
        body: payload,
        headers: req.headers,
        toolsDeclared,
        systemPrompt,
      });

      if (response.kind === "transport_uncertainty") {
        // Durably seal BEFORE emitting terminal 4xx so no fallback/retry can issue a second upstream send.
        sealEpoch(epoch, `TRANSPORT_UNCERTAINTY: ${response.message}`, id);
        finalize("failed", 403, { error: response.message });
        emitTerminalRefusal(res, 403, "transport_uncertainty", response.message);
        return;
      }

      if (response.kind === "http_error") {
        if (response.sealEpoch) {
          sealEpoch(epoch, `HTTP_ERROR_${response.status}`, id);
        }
        finalize("failed", response.status, { error: response.body.slice(0, 300) });
        res.writeHead(response.status, {
          "Content-Type": "application/json",
          "x-should-retry": response.retryableHeader ? "true" : "false",
        });
        res.end(response.body);
        return;
      }

      const parsed = parseSseOutcome(response.sse, kind);
      const proposedWrites =
        response.proposedWrites !== undefined ? response.proposedWrites : parsed.proposedWrites;

      finalize("completed", 200, {
        proposedWrites,
        assistantTextPreview: parsed.assistantText.slice(0, 300),
        emittedToolCalls: parsed.emittedToolCalls,
      });

      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
      res.end(response.sse);
    } catch (error: any) {
      const msg = error instanceof Error ? error.message : String(error);
      sealEpoch(epoch, `BROKER_INTERNAL_ERROR: ${msg}`, id);
      finalize("failed", 500, { error: msg });
      if (!res.headersSent) {
        emitTerminalRefusal(res, 500, "broker_error", msg);
      } else {
        res.end();
      }
    }
  });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });

    const addr = server.address();
    requireThat(addr && typeof addr === "object", "PI_BROKER_BIND_FAILED");
    const port = addr.port;

    return {
      port,
      url: `http://127.0.0.1:${port}/v1`,
      capability,
      events,
      setEpoch(epoch: number | string, blocked: string[] = []) {
        activeEpoch = epoch;
        blockedStrings = [...blocked];
      },
      getEpoch() {
        return activeEpoch;
      },
      isEpochSealed(epoch: number | string) {
        return sealedEpochs.has(epochKey(epoch));
      },
      getEpochSeal(epoch: number | string) {
        return sealedEpochs.get(epochKey(epoch));
      },
      sealEpoch,
      getRequests(epoch?: number | string) {
        if (epoch === undefined) return [...records];
        const key = epochKey(epoch);
        return records.filter((r) => epochKey(r.epoch) === key);
      },
      getInFlightCount(epoch?: number | string) {
        if (epoch === undefined) return inFlight.size;
        const key = epochKey(epoch);
        let count = 0;
        for (const r of inFlight) {
          if (epochKey(r.epoch) === key) count++;
        }
        return count;
      },
      getUpstreamDispatchCount() {
        return upstreamDispatches;
      },
      async close() {
        try {
          await new Promise<void>((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
          });
        } finally {
          await releaseLedgerLock();
        }
      },
    };
  } catch (err) {
    await releaseLedgerLock();
    throw err;
  }
}
