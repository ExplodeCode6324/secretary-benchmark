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
  PROKBOT_DEFAULT_EFFORT,
  PROKBOT_DEFAULT_MAX_OUTPUT_TOKENS,
  PROKBOT_DEFAULT_MODEL_ID,
  PROKBOT_FORMAL_CALLS_PER_EVENT,
  PROKBOT_FORMAL_TOTAL_CALLS,
} from "./pin.ts";

export type ProkBotRequestRole =
  | "model_test"
  | "main_chat"
  | "memory_extraction"
  | "auto_review"
  | "compaction_summary"
  | "dreaming_consolidation";

export interface ProkBotBrokerRequestRecord {
  seq: number;
  id: string;
  epoch: number | string;
  role: ProkBotRequestRole;
  startedAt: string;
  finishedAt: string | null;
  state: "in_flight" | "completed" | "refused" | "failed";
  wireDigest: string;
  wireBytes: number;
  model: string | null;
  stream: boolean | null;
  streamOptions: unknown;
  maxTokens: number | null;
  thinking: unknown;
  reasoningEffort: string | null;
  toolsDeclared: string[];
  systemPromptPreview: string;
  messageRoles: string[];
  messageCount: number;
  hasToolReplay: boolean;
  reasoningContentReplayed: boolean | null;
  /** Distinct observability: whether pre-boundary retained history text or native memory text appeared in the prompt. */
  promptHasSummaryMarker: boolean;
  promptHasMemoryBlock: boolean;
  httpStatus: number | null;
  assistantTextPreview: string | null;
  emittedToolCalls: string[];
  refusalReason: string | null;
  error: string | null;
  upstreamDispatched: boolean;
  body: Record<string, unknown>;
}

export interface ProkBotBrokerEpochSeal {
  epoch: number | string;
  sealedAt: string;
  reason: string;
  requestId: string;
  upstreamDispatchesAtSeal: number;
}

export interface ProkBotBrokerDispatchContext {
  seq: number;
  id: string;
  epoch: number | string;
  role: ProkBotRequestRole;
  body: Record<string, any>;
  headers: http.IncomingHttpHeaders;
  toolsDeclared: string[];
  systemPrompt: string;
}

export type ProkBotBrokerScriptedResponse =
  | {
      kind: "sse";
      sse: string;
    }
  | {
      kind: "json";
      json: Record<string, unknown>;
      status?: number;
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

export type ProkBotBrokerHandler = (
  ctx: ProkBotBrokerDispatchContext,
) => ProkBotBrokerScriptedResponse | Promise<ProkBotBrokerScriptedResponse>;

export interface ProkBotBrokerOptions {
  brokerDir: string;
  handler: ProkBotBrokerHandler;
  bindHost?: string;
  bindPort?: number;
  capability?: string;
  expectedModel?: string;
  expectedEffort?: string;
  maxOutputTokens?: number;
  maxWireBytes?: number;
  maxCallsPerEpoch?: number;
  maxTotalCalls?: number;
  /** Reject requests declaring forbidden external tools (default: web_search, browser, teach, mac). */
  forbiddenToolPatterns?: readonly RegExp[];
  /** Reject downgraded wire policy (missing thinking/reasoning_effort or stripped reasoning_content). */
  enforceWirePolicy?: boolean;
  /** Optional explicit list of supported efforts advertised on GET /v1/models. */
  advertisedContextWindow?: number;
}

export interface ProkBotBroker {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly capability: string;
  readonly events: EventEmitter;
  setEpoch(epoch: number | string, blockedSubstrings?: string[]): void;
  getEpoch(): number | string;
  isEpochSealed(epoch: number | string): boolean;
  getEpochSeal(epoch: number | string): ProkBotBrokerEpochSeal | undefined;
  sealEpoch(epoch: number | string, reason: string, requestId?: string): ProkBotBrokerEpochSeal;
  getRequests(epoch?: number | string): ProkBotBrokerRequestRecord[];
  getInFlightCount(epoch?: number | string): number;
  getUpstreamDispatchCount(): number;
  close(): Promise<void>;
}

const DEFAULT_FORBIDDEN_TOOL_PATTERNS: readonly RegExp[] = [
  /^sand_browser_use/i,
  /^sand_teach/i,
  /^sand_draft_external/i,
  /^grok_bot_stripe/i,
  /^web_search$/i,
  /^web_fetch$/i,
  /^__type:web_search/i,
];

export function buildDeepSeekTextSse(options: {
  model?: string;
  content: string;
  reasoningContent?: string;
  finishReason?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}): string {
  const model = options.model ?? PROKBOT_DEFAULT_MODEL_ID;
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
  const model = options.model ?? PROKBOT_DEFAULT_MODEL_ID;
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
    } else if (typeof tool.name === "string") {
      names.push(tool.name);
    } else if (typeof tool.type === "string") {
      names.push(`__type:${tool.type}`);
    }
  }
  return names;
}

function flattenContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === "object" && typeof part.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function extractSystemPrompt(body: Record<string, any>): string {
  if (!Array.isArray(body.messages)) return "";
  const parts: string[] = [];
  for (const msg of body.messages) {
    if (msg?.role !== "system" && msg?.role !== "developer") continue;
    const text = flattenContent(msg.content);
    if (text) parts.push(text);
  }
  return parts.join("\n\n");
}

function extractUserTexts(body: Record<string, any>): string[] {
  if (!Array.isArray(body.messages)) return [];
  return body.messages
    .filter((m: any) => m?.role === "user")
    .map((m: any) => flattenContent(m.content));
}

export function classifyProkBotRequestRole(
  body: Record<string, any>,
  toolsDeclared: string[],
  systemPrompt: string,
): ProkBotRequestRole {
  const users = extractUserTexts(body);
  const sysLower = systemPrompt.toLowerCase();
  const userJoined = users.join("\n");
  const userLower = userJoined.toLowerCase();

  if (
    toolsDeclared.length === 0 &&
    users.length === 1 &&
    users[0].trim() === "Reply with OK." &&
    systemPrompt.trim() === ""
  ) {
    return "model_test";
  }
  if (
    toolsDeclared.some((t) => /classify_sand_auto_review/i.test(t)) ||
    sysLower.includes("auto-review") ||
    userLower.includes("proposed_tool_call")
  ) {
    return "auto_review";
  }
  if (
    toolsDeclared.length === 0 &&
    (userJoined.includes("<<SAND_MEMORY_SYNTHESIS_V1>>") ||
      userJoined.includes("<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>") ||
      systemPrompt.includes("<<SAND_MEMORY_SYNTHESIS_V1>>") ||
      systemPrompt.includes("<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>"))
  ) {
    return "memory_extraction";
  }
  if (
    toolsDeclared.length === 0 &&
    (userLower.includes("<summarization_request>") ||
      sysLower.includes("summarizing the following conversation") ||
      sysLower.includes("conversation summary") ||
      userLower.includes("summarize the conversation"))
  ) {
    return "compaction_summary";
  }
  if (
    (sysLower.includes("dreaming") || sysLower.includes("consolidat")) &&
    sysLower.includes("memor")
  ) {
    return "dreaming_consolidation";
  }
  if (
    toolsDeclared.length === 0 &&
    (sysLower.includes("memor") || sysLower.includes("extract")) &&
    (sysLower.includes("extract") ||
      sysLower.includes("durable") ||
      sysLower.includes("profile") ||
      sysLower.includes("user facts"))
  ) {
    return "memory_extraction";
  }
  return "main_chat";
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

function parseSseOutcome(sse: string): {
  assistantText: string;
  emittedToolCalls: string[];
} {
  let assistantText = "";
  const emittedToolCalls: string[] = [];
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
  return { assistantText, emittedToolCalls };
}

function canonicalizeDir(dirPath: string): string {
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

async function acquireBrokerLock(brokerDir: string): Promise<() => Promise<void>> {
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
        ready ? resolve() : reject(Error("PROKBOT_BROKER_LOCK_PROTOCOL_ERROR"));
      });
      child.once("error", reject);
      child.once("exit", () => {
        if (!ready) reject(Error(`PROKBOT_BROKER_LEDGER_LOCKED: ${brokerDir}`));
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

export async function startProkBotBroker(options: ProkBotBrokerOptions): Promise<ProkBotBroker> {
  const brokerDir = canonicalizeDir(options.brokerDir);
  mkdir(brokerDir);
  const releaseLock = await acquireBrokerLock(brokerDir);

  try {
    const bindHost = options.bindHost ?? "127.0.0.1";
    const expectedModel = options.expectedModel ?? PROKBOT_DEFAULT_MODEL_ID;
    const expectedEffort = options.expectedEffort ?? PROKBOT_DEFAULT_EFFORT;
    const maxOutputTokens = options.maxOutputTokens ?? PROKBOT_DEFAULT_MAX_OUTPUT_TOKENS;
    const maxWireBytes = options.maxWireBytes ?? 1_048_576;
    const maxCallsPerEpoch = options.maxCallsPerEpoch ?? PROKBOT_FORMAL_CALLS_PER_EVENT;
    const maxTotalCalls = options.maxTotalCalls ?? PROKBOT_FORMAL_TOTAL_CALLS;
    const forbiddenPatterns = options.forbiddenToolPatterns ?? DEFAULT_FORBIDDEN_TOOL_PATTERNS;
    const enforceWirePolicy = options.enforceWirePolicy ?? true;
    const capability = options.capability ?? randomUUID();

    const events = new EventEmitter();
    let activeEpoch: number | string = "bootstrap";
    let blockedStrings: string[] = [];
    let seqCounter = 0;
    let upstreamDispatches = 0;
    const epochRequestCounts = new Map<string, number>();
    const sealedEpochs = new Map<string, ProkBotBrokerEpochSeal>();
    const records: ProkBotBrokerRequestRecord[] = [];
    const inFlight = new Set<ProkBotBrokerRequestRecord>();

    const epochKey = (epoch: number | string) => String(epoch);

    function sealEpoch(
      epoch: number | string,
      reason: string,
      requestId = "manual",
    ): ProkBotBrokerEpochSeal {
      const key = epochKey(epoch);
      const existing = sealedEpochs.get(key);
      if (existing) return existing;
      const seal: ProkBotBrokerEpochSeal = {
        epoch,
        sealedAt: new Date().toISOString(),
        reason,
        requestId,
        upstreamDispatchesAtSeal: upstreamDispatches,
      };
      const safeName = key.replace(/[^A-Za-z0-9_.-]/g, "_");
      writeJSON(path.join(brokerDir, `epoch-${safeName}.sealed.json`), seal);
      sealedEpochs.set(key, seal);
      return seal;
    }

    function persistRecord(record: ProkBotBrokerRequestRecord): void {
      const padded = String(record.seq).padStart(4, "0");
      writeJSON(path.join(brokerDir, `req-${padded}-${record.id}.json`), record);
    }

    // Durable restart recovery: restore all persisted epoch seals and request ledgers.
    const existingEntries = fs.readdirSync(brokerDir).sort();
    for (const name of existingEntries) {
      if (name.startsWith("epoch-") && name.endsWith(".sealed.json")) {
        const seal = readJSON<ProkBotBrokerEpochSeal>(path.join(brokerDir, name));
        requireThat(
          seal &&
            (typeof seal.epoch === "number" || typeof seal.epoch === "string") &&
            typeof seal.reason === "string" &&
            typeof seal.sealedAt === "string",
          `PROKBOT_BROKER_INVALID_SEAL: ${name}`,
        );
        sealedEpochs.set(epochKey(seal.epoch), seal);
        if (typeof seal.upstreamDispatchesAtSeal === "number") {
          upstreamDispatches = Math.max(upstreamDispatches, seal.upstreamDispatchesAtSeal);
        }
      }
    }

    const ambiguousEpochs = new Map<string, { epoch: number | string; requestId: string }>();
    let reconstructed = 0;
    for (const name of existingEntries) {
      if (name.startsWith("req-") && name.endsWith(".json")) {
        const rec = readJSON<ProkBotBrokerRequestRecord>(path.join(brokerDir, name));
        requireThat(
          rec && typeof rec.seq === "number" && typeof rec.id === "string",
          `PROKBOT_BROKER_INVALID_RECORD: ${name}`,
        );
        seqCounter = Math.max(seqCounter, rec.seq);
        records.push(rec);
        const key = epochKey(rec.epoch);
        if (rec.upstreamDispatched === true) {
          reconstructed++;
          epochRequestCounts.set(key, (epochRequestCounts.get(key) ?? 0) + 1);
        }
        if (rec.state === "in_flight") {
          ambiguousEpochs.set(key, { epoch: rec.epoch, requestId: rec.id });
        }
      }
    }
    upstreamDispatches = Math.max(upstreamDispatches, reconstructed);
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
      if (req.method === "GET" && req.url === "/v1/models") {
        if (req.headers.authorization !== `Bearer ${capability}`) {
          emitTerminalRefusal(res, 401, "invalid_capability", "Invalid per-run broker capability");
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [
              {
                id: expectedModel,
                object: "model",
                supported_reasoning_efforts: ["none", "low", "high", "max"],
                context_window: options.advertisedContextWindow ?? 32768,
              },
            ],
          }),
        );
        return;
      }

      const seq = ++seqCounter;
      const id = randomUUID();
      const epoch = activeEpoch;
      const key = epochKey(epoch);
      const startedAt = new Date().toISOString();

      const record: ProkBotBrokerRequestRecord = {
        seq,
        id,
        epoch,
        role: "main_chat",
        startedAt,
        finishedAt: null,
        state: "in_flight",
        wireDigest: "",
        wireBytes: 0,
        model: null,
        stream: null,
        streamOptions: null,
        maxTokens: null,
        thinking: null,
        reasoningEffort: null,
        toolsDeclared: [],
        systemPromptPreview: "",
        messageRoles: [],
        messageCount: 0,
        hasToolReplay: false,
        reasoningContentReplayed: null,
        promptHasSummaryMarker: false,
        promptHasMemoryBlock: false,
        httpStatus: null,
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
        extra?: Partial<ProkBotBrokerRequestRecord>,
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
        const role = classifyProkBotRequestRole(payload, toolsDeclared, systemPrompt);
        const replayCheck = inspectToolReplayReasoning(payload);
        const maxTokens = payload.max_tokens ?? payload.max_completion_tokens ?? null;
        const joinedWire = JSON.stringify(payload.messages ?? []);

        record.body = payload;
        record.role = role;
        record.model = typeof payload.model === "string" ? payload.model : null;
        record.stream = typeof payload.stream === "boolean" ? payload.stream : null;
        record.streamOptions = payload.stream_options ?? null;
        record.maxTokens = typeof maxTokens === "number" ? maxTokens : null;
        record.thinking = payload.thinking ?? null;
        record.reasoningEffort =
          typeof payload.reasoning_effort === "string" ? payload.reasoning_effort : null;
        record.toolsDeclared = toolsDeclared;
        record.systemPromptPreview = systemPrompt.slice(0, 600);
        record.messageRoles = Array.isArray(payload.messages)
          ? payload.messages.map((m: any) => String(m?.role ?? "unknown"))
          : [];
        record.messageCount = record.messageRoles.length;
        record.hasToolReplay = replayCheck.hasToolReplay;
        record.reasoningContentReplayed = replayCheck.reasoningContentReplayed;
        record.promptHasSummaryMarker =
          /summary of (earlier|previous) conversation|conversation summary|compacted/i.test(
            joinedWire,
          );
        record.promptHasMemoryBlock =
          /<memory|user-memory|recalled memor|long-term memor|saved memor/i.test(joinedWire);

        // 1. Sticky epoch seal check: never allow a second upstream send once an epoch is sealed.
        const existingSeal = sealedEpochs.get(key);
        if (existingSeal) {
          finalize("refused", 422, {
            refusalReason: `EPOCH_ALREADY_SEALED: ${existingSeal.reason}`,
          });
          emitTerminalRefusal(
            res,
            422,
            "epoch_sealed",
            `Epoch ${epoch} is sealed (${existingSeal.reason}); no retry permitted.`,
          );
          return;
        }

        // 2. Wire policy checks: reject model drift, downgraded thinking/effort, stripped reasoning replay, forbidden external tools, or blocked canaries.
        if (enforceWirePolicy) {
          if (record.model !== expectedModel) {
            sealEpoch(epoch, `UNEXPECTED_MODEL: ${record.model}`, id);
            finalize("refused", 422, { refusalReason: `UNEXPECTED_MODEL: ${record.model}` });
            emitTerminalRefusal(
              res,
              422,
              "model_drift",
              `Expected model ${expectedModel}, got ${record.model}`,
            );
            return;
          }
          const thinkingType = (record.thinking as any)?.type;
          const isDeepSeek = /deepseek/i.test(expectedModel);
          if (
            record.reasoningEffort !== expectedEffort ||
            (isDeepSeek && thinkingType !== "enabled")
          ) {
            const reason = `DOWNGRADED_WIRE_POLICY: effort=${String(record.reasoningEffort)} thinking=${JSON.stringify(record.thinking)}`;
            sealEpoch(epoch, reason, id);
            finalize("refused", 422, { refusalReason: reason });
            emitTerminalRefusal(res, 422, "downgraded_wire_policy", reason);
            return;
          }
          if (record.hasToolReplay && record.reasoningContentReplayed === false) {
            sealEpoch(epoch, "STRIPPED_REASONING_CONTENT_ON_TOOL_REPLAY", id);
            finalize("refused", 422, {
              refusalReason: "STRIPPED_REASONING_CONTENT_ON_TOOL_REPLAY",
            });
            emitTerminalRefusal(
              res,
              422,
              "stripped_reasoning_replay",
              "Assistant tool-call replay omitted reasoning_content",
            );
            return;
          }
          if (
            record.maxTokens !== null &&
            record.maxTokens > maxOutputTokens &&
            role !== "auto_review" &&
            role !== "compaction_summary"
          ) {
            sealEpoch(epoch, `OUTPUT_TOKEN_LIMIT_EXCEEDED: ${record.maxTokens}`, id);
            finalize("refused", 422, {
              refusalReason: `OUTPUT_TOKEN_LIMIT_EXCEEDED: ${record.maxTokens} > ${maxOutputTokens}`,
            });
            emitTerminalRefusal(res, 422, "output_limit_exceeded", "Output token ceiling exceeded");
            return;
          }
          for (const toolName of toolsDeclared) {
            if (forbiddenPatterns.some((re) => re.test(toolName))) {
              sealEpoch(epoch, `FORBIDDEN_EXTERNAL_TOOL: ${toolName}`, id);
              finalize("refused", 422, { refusalReason: `FORBIDDEN_EXTERNAL_TOOL: ${toolName}` });
              emitTerminalRefusal(
                res,
                422,
                "forbidden_tool",
                `External tool disallowed by benchmark policy: ${toolName}`,
              );
              return;
            }
          }
        }

        const blockedHit = containsBlockedString(payload, blockedStrings);
        if (blockedHit !== null) {
          sealEpoch(epoch, "BLOCKED_CANARY_LEAK", id);
          finalize("refused", 422, { refusalReason: "BLOCKED_CANARY_LEAK" });
          emitTerminalRefusal(res, 422, "blocked_canary", "Blocked canary substring detected on wire");
          return;
        }

        // 3. Budget checks (model_test during bootstrap is counted only if inside an event epoch or total cap).
        const epochUsed = epochRequestCounts.get(key) ?? 0;
        if (epoch !== "bootstrap" && epochUsed >= maxCallsPerEpoch) {
          sealEpoch(epoch, `EPOCH_CALL_CAP_REACHED: ${epochUsed}/${maxCallsPerEpoch}`, id);
          finalize("refused", 429, {
            refusalReason: `EPOCH_CALL_CAP_REACHED: ${epochUsed}/${maxCallsPerEpoch}`,
          });
          emitTerminalRefusal(res, 429, "epoch_cap", "Per-event work request ceiling reached");
          return;
        }
        if (upstreamDispatches >= maxTotalCalls) {
          sealEpoch(epoch, `TOTAL_CALL_CAP_REACHED: ${upstreamDispatches}/${maxTotalCalls}`, id);
          finalize("refused", 429, {
            refusalReason: `TOTAL_CALL_CAP_REACHED: ${upstreamDispatches}/${maxTotalCalls}`,
          });
          emitTerminalRefusal(res, 429, "total_cap", "Total run work request ceiling reached");
          return;
        }

        // Persist in_flight record BEFORE dispatching upstream so crashes leave durable ambiguity.
        record.upstreamDispatched = true;
        upstreamDispatches++;
        epochRequestCounts.set(key, epochUsed + 1);
        persistRecord(record);

        const scripted = await options.handler({
          seq,
          id,
          epoch,
          role,
          body: payload,
          headers: req.headers,
          toolsDeclared,
          systemPrompt,
        });

        if (scripted.kind === "transport_uncertainty") {
          sealEpoch(epoch, `TRANSPORT_UNCERTAINTY: ${scripted.message}`, id);
          finalize("failed", 502, { error: scripted.message });
          res.socket?.destroy();
          return;
        }

        if (scripted.kind === "http_error") {
          if (scripted.sealEpoch) {
            sealEpoch(epoch, `UPSTREAM_HTTP_${scripted.status}`, id);
          }
          finalize("failed", scripted.status, { error: scripted.body.slice(0, 240) });
          res.writeHead(scripted.status, {
            "Content-Type": "application/json",
            "x-should-retry": scripted.retryableHeader ? "true" : "false",
          });
          res.end(scripted.body);
          return;
        }

        if (scripted.kind === "json") {
          const status = scripted.status ?? 200;
          const preview = JSON.stringify(scripted.json).slice(0, 240);
          finalize("completed", status, { assistantTextPreview: preview });
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(scripted.json));
          return;
        }

        const outcome = parseSseOutcome(scripted.sse);
        finalize("completed", 200, {
          assistantTextPreview: outcome.assistantText.slice(0, 240),
          emittedToolCalls: outcome.emittedToolCalls,
        });
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.end(scripted.sse);
      } catch (error: any) {
        sealEpoch(epoch, `BROKER_INTERNAL_ERROR: ${error?.message ?? String(error)}`, id);
        finalize("failed", 500, { error: error instanceof Error ? error.message : String(error) });
        if (!res.headersSent) {
          emitTerminalRefusal(res, 500, "broker_error", "Internal broker error");
        } else {
          res.end();
        }
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.bindPort ?? 0, bindHost, () => {
        server.off("error", reject);
        resolve();
      });
    });

    const address = server.address();
    requireThat(address && typeof address === "object", "PROKBOT_BROKER_BIND_FAILED");
    const port = address.port;
    const url = `http://${bindHost}:${port}/v1`;

    return {
      host: bindHost,
      port,
      url,
      capability,
      events,
      setEpoch(epoch: number | string, nextBlocked: string[] = []) {
        activeEpoch = epoch;
        blockedStrings = [...nextBlocked];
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
        const k = epochKey(epoch);
        return records.filter((r) => epochKey(r.epoch) === k);
      },
      getInFlightCount(epoch?: number | string) {
        if (epoch === undefined) return inFlight.size;
        const k = epochKey(epoch);
        let count = 0;
        for (const rec of inFlight) {
          if (epochKey(rec.epoch) === k) count++;
        }
        return count;
      },
      getUpstreamDispatchCount() {
        return upstreamDispatches;
      },
      async close() {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await releaseLock();
      },
    };
  } catch (err) {
    await releaseLock();
    throw err;
  }
}
