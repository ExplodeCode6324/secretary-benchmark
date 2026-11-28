import { requireThat } from "../io.ts";
import { PROKBOT_CLIENT_DEVICE_NAME, PROKBOT_CLIENT_PLATFORM } from "./pin.ts";

export type FetchLike = typeof globalThis.fetch;

export interface PairedDeviceCredentials {
  server: string;
  deviceId: string;
  token: string;
  deviceName: string;
  platform: string;
}

export interface ProkBotSseFrame {
  id: string | undefined;
  event: string | undefined;
  channel: string | undefined;
  payload: unknown;
  rawData: unknown;
  receivedAt: string;
}

export interface ProkBotSseSubscription {
  readonly connectedCount: number;
  readonly reconnectCount: number;
  readonly lastEventId: string;
  readonly frames: ProkBotSseFrame[];
  readonly revoked: boolean;
  close(): Promise<void>;
}

const MAX_SSE_BUFFER_BYTES = 16 * 1024 * 1024;
const FIRST_RETRY_MS = 250;
const MAX_RETRY_MS = 5_000;

export function normalizeServerOrigin(input: string): string {
  const url = new URL(String(input).trim());
  requireThat(
    (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      (url.pathname === "/" || url.pathname === "") &&
      !url.search &&
      !url.hash,
    `PROKBOT_INVALID_SERVER_ORIGIN: ${input}`,
  );
  return url.origin;
}

export function normalizePairingCode(value: string): string {
  return typeof value === "string"
    ? value.normalize("NFKC").replace(/[\s-]/g, "").toUpperCase()
    : "";
}

export function isValidPairedDevice(
  record: unknown,
): record is { deviceId: string; token: string; gatewayUrl?: string } {
  if (!record || typeof record !== "object") return false;
  const r = record as Record<string, unknown>;
  return (
    typeof r.deviceId === "string" &&
    r.deviceId.trim().length > 0 &&
    typeof r.token === "string" &&
    r.token.length >= 16 &&
    !/[^!-~]/.test(r.token)
  );
}

/**
 * Pair a truthfully named headless desktop client with ProkBot Host via POST /connect/pair.
 * Matches pinned upstream mac/clients/desktop/connection.mjs semantics.
 */
export async function pairDesktopDevice(options: {
  server: string;
  pairingKey: string;
  deviceName?: string;
  platform?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  allowDifferentGatewayOrigin?: boolean;
}): Promise<PairedDeviceCredentials> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const server = normalizeServerOrigin(options.server);
  const pairingKey = normalizePairingCode(options.pairingKey);
  requireThat(/^[A-Z0-9]{6}$/.test(pairingKey), "PROKBOT_INVALID_PAIRING_CODE");
  const deviceName = options.deviceName ?? PROKBOT_CLIENT_DEVICE_NAME;
  const platform = options.platform ?? PROKBOT_CLIENT_PLATFORM;

  const response = await fetchImpl(`${server}/connect/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pairingKey, deviceName, platform }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    redirect: "error",
  });
  const body: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(
      Error(
        response.status === 401
          ? "PROKBOT_PAIRING_CODE_INVALID_OR_EXPIRED"
          : `PROKBOT_PAIR_FAILED: HTTP ${response.status} ${body?.error ?? ""}`.trim(),
      ),
      { httpStatus: response.status },
    );
  }
  requireThat(isValidPairedDevice(body), "PROKBOT_INVALID_DEVICE_CREDENTIALS");
  if (!options.allowDifferentGatewayOrigin && typeof body.gatewayUrl === "string") {
    requireThat(
      normalizeServerOrigin(body.gatewayUrl) === server,
      `PROKBOT_GATEWAY_ORIGIN_MISMATCH: expected ${server}, got ${body.gatewayUrl}`,
    );
  }
  return {
    server,
    deviceId: body.deviceId,
    token: body.token,
    deviceName,
    platform,
  };
}

/** Verify an existing paired device token via GET /connect/status. */
export async function verifyPairedDevice(
  credentials: Pick<PairedDeviceCredentials, "server" | "deviceId" | "token">,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<{ deviceId: string; deviceName?: string; platform?: string; connected: boolean }> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const server = normalizeServerOrigin(credentials.server);
  const response = await fetchImpl(`${server}/connect/status`, {
    headers: { Authorization: `Bearer ${credentials.token}` },
    signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw Object.assign(Error(`PROKBOT_DEVICE_VERIFY_FAILED: HTTP ${response.status}`), {
      httpStatus: response.status,
    });
  }
  const status: any = await response.json();
  requireThat(
    typeof status?.deviceId === "string" && status.deviceId === credentials.deviceId,
    "PROKBOT_DEVICE_ID_MISMATCH",
  );
  return {
    deviceId: status.deviceId,
    deviceName: status.deviceName,
    platform: status.platform,
    connected: status.connected === true,
  };
}

/** Parse an SSE stream chunk-by-chunk, ignoring incomplete trailing frames and comments. */
export async function readSseStream(
  body: ReadableStream<Uint8Array>,
  consume: (frame: ProkBotSseFrame) => void | Promise<void>,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      requireThat(buffer.length <= MAX_SSE_BUFFER_BYTES, "PROKBOT_SSE_BUFFER_EXCEEDED");
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer)) !== null) {
        const block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const lines = block.split(/\r?\n/);
        const dataLines = lines
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart());
        if (dataLines.length === 0) continue;
        const dataRaw = dataLines.join("\n");
        const parsed = JSON.parse(dataRaw);
        const idLine = lines.find((l) => l.startsWith("id:"));
        const eventLine = lines.find((l) => l.startsWith("event:"));
        await consume({
          id: idLine !== undefined ? idLine.slice(3).trim() : undefined,
          event: eventLine !== undefined ? eventLine.slice(6).trim() : undefined,
          channel: typeof parsed?.channel === "string" ? parsed.channel : undefined,
          payload: parsed?.payload,
          rawData: parsed,
          receivedAt: new Date().toISOString(),
        });
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Thin headless paired-device client implementing ProkBot's POST /api/<method>
 * and SSE /events with Last-Event-ID resume, including pinned desktop shims.
 */
export class ProkBotGatewayClient {
  private server: string;
  readonly deviceId: string;
  private readonly token: string;
  private readonly fetchImpl: FetchLike;
  private closed = false;

  constructor(
    credentials: Pick<PairedDeviceCredentials, "server" | "deviceId" | "token">,
    options: { fetchImpl?: FetchLike } = {},
  ) {
    this.server = normalizeServerOrigin(credentials.server);
    this.deviceId = credentials.deviceId;
    this.token = credentials.token;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  getServer(): string {
    return this.server;
  }

  /** Update server origin (e.g. if Host container gets a new private internal bridge IP after restart). */
  setServer(server: string): void {
    this.server = normalizeServerOrigin(server);
  }

  close(): void {
    this.closed = true;
  }

  async verifyStatus(timeoutMs = 15_000) {
    return verifyPairedDevice(
      { server: this.server, deviceId: this.deviceId, token: this.token },
      { fetchImpl: this.fetchImpl, timeoutMs },
    );
  }

  async request<T = any>(
    endpoint: string,
    args: Record<string, unknown> = {},
    options: { method?: "POST" | "GET"; signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<T> {
    requireThat(!this.closed, "PROKBOT_GATEWAY_CLOSED");
    const method = options.method ?? "POST";
    const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? 60_000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
    const response = await this.fetchImpl(`${this.server}${endpoint}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.token}`,
      },
      ...(method === "GET" ? {} : { body: JSON.stringify(args) }),
      signal,
      redirect: "error",
    });
    if (!response.ok) {
      const value: any = await response.json().catch(() => null);
      throw Object.assign(
        Error(value?.message ?? value?.error ?? `HTTP ${response.status}`),
        { httpStatus: response.status, failureCode: value?.failureCode },
      );
    }
    if (response.status === 204 || response.status === 205) return null as T;
    const text = await response.text();
    return (text.length > 0 ? JSON.parse(text) : null) as T;
  }

  /**
   * Dispatch a paired-device gateway command matching pinned mac/clients/desktop/gateway.mjs shims.
   */
  async command<T = any>(
    method: string,
    args: Record<string, unknown> = {},
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<T> {
    requireThat(!this.closed, "PROKBOT_GATEWAY_CLOSED");
    if (method === "getServerAgentRoster") return { status: "disabled" } as T;
    if (method === "getMainAgent") return { agentId: null } as T;
    if (method === "resolveAgentCreation") return { kind: "box" } as T;
    if (method === "restoreTemporalAgentRouting" || method === "noteMountedAgent") return null as T;
    if (method === "noteTranscriptOpened") return null as T;
    if (method === "takeTeachLearningPrompts") return [] as T;
    let payload = args;
    if (method === "createAgent") {
      const { creationRoute: _omit, ...rest } = args;
      payload = rest;
    }
    if (method === "searchMessages" || method === "searchFiles") {
      const target = method === "searchMessages" ? "searchAgents" : "searchMedia";
      const matches = await this.request(`/api/${target}`, { query: args.query }, options);
      return { matches, coverage: { kind: "complete" } } as T;
    }
    requireThat(/^[a-zA-Z][a-zA-Z0-9]*$/.test(method), `PROKBOT_INVALID_API_METHOD: ${method}`);
    return this.request<T>(`/api/${encodeURIComponent(method)}`, payload, options);
  }

  /**
   * Subscribe to GET /events SSE stream with Last-Event-ID resume and bounded reconnect backoff.
   */
  subscribeEvents(options: {
    lastEventId?: string;
    onFrame?: (frame: ProkBotSseFrame) => void | Promise<void>;
    onConnected?: (info: { attempt: number; sentLastEventId: string | null }) => void;
    onDisconnected?: (error: unknown) => void;
    onUnauthorized?: () => void;
    connectTimeoutMs?: number;
  } = {}): ProkBotSseSubscription {
    const controller = new AbortController();
    let lastEventId = options.lastEventId ?? "";
    let connectedCount = 0;
    let reconnectCount = 0;
    let revoked = false;
    const frames: ProkBotSseFrame[] = [];

    const loop = (async () => {
      let retryMs = FIRST_RETRY_MS;
      let attempt = 0;
      while (!controller.signal.aborted && !this.closed) {
        attempt++;
        const reqController = new AbortController();
        const onOuterAbort = () => reqController.abort(controller.signal.reason);
        controller.signal.addEventListener("abort", onOuterAbort, { once: true });
        const connectTimer = setTimeout(
          () => reqController.abort(Error("PROKBOT_SSE_CONNECT_TIMEOUT")),
          options.connectTimeoutMs ?? 15_000,
        );
        try {
          const sentLastId = lastEventId || null;
          const response = await this.fetchImpl(`${this.server}/events`, {
            headers: {
              Accept: "text/event-stream",
              Authorization: `Bearer ${this.token}`,
              ...(sentLastId ? { "Last-Event-ID": sentLastId } : {}),
            },
            signal: reqController.signal,
            redirect: "error",
          });
          clearTimeout(connectTimer);
          reqController.signal.throwIfAborted();
          if (response.status === 401) {
            revoked = true;
            options.onUnauthorized?.();
            return;
          }
          requireThat(
            response.status === 200 && response.body !== null,
            `PROKBOT_SSE_HTTP_${response.status}`,
          );
          const mediaType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
          requireThat(mediaType === "text/event-stream", `PROKBOT_SSE_BAD_CONTENT_TYPE: ${mediaType}`);
          connectedCount++;
          if (connectedCount > 1) reconnectCount++;
          retryMs = FIRST_RETRY_MS;
          options.onConnected?.({ attempt, sentLastEventId: sentLastId });

          await readSseStream(response.body!, async (frame) => {
            reqController.signal.throwIfAborted();
            frames.push(frame);
            if (frame.id !== undefined && !frame.id.includes("\0")) {
              lastEventId = frame.id;
            }
            await options.onFrame?.(frame);
          });
          throw Error("PROKBOT_SSE_ENDED");
        } catch (error) {
          if (controller.signal.aborted || this.closed) return;
          options.onDisconnected?.(error);
        } finally {
          clearTimeout(connectTimer);
          controller.signal.removeEventListener("abort", onOuterAbort);
          reqController.abort();
        }
        if (controller.signal.aborted || this.closed) return;
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, retryMs);
          controller.signal.addEventListener(
            "abort",
            () => {
              clearTimeout(t);
              resolve();
            },
            { once: true },
          );
        });
        retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
      }
    })();

    return {
      get connectedCount() {
        return connectedCount;
      },
      get reconnectCount() {
        return reconnectCount;
      },
      get lastEventId() {
        return lastEventId;
      },
      get frames() {
        return frames;
      },
      get revoked() {
        return revoked;
      },
      async close() {
        controller.abort();
        await loop.catch(() => {});
      },
    };
  }
}

/**
 * Private admin bootstrap & scoped idle compaction client for ProkBot Host.
 * Sends x-grokbot-csrf: 1 on mutations without exposing admin passwords or pairing codes in public receipts.
 */
export class ProkBotAdminClient {
  private server: string;
  private cookie = "";
  private readonly fetchImpl: FetchLike;

  constructor(server: string, options: { fetchImpl?: FetchLike } = {}) {
    this.server = normalizeServerOrigin(server);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  setServer(server: string): void {
    this.server = normalizeServerOrigin(server);
  }

  clearSession(): void {
    this.cookie = "";
  }

  async api<T = any>(
    endpoint: string,
    method: "GET" | "POST" | "PUT" = "GET",
    body?: unknown,
    timeoutMs = 120_000,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET") headers["x-grokbot-csrf"] = "1";
    if (this.cookie) headers["cookie"] = this.cookie;

    const response = await this.fetchImpl(`${this.server}${endpoint}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const setCookies =
      typeof (response.headers as any).getSetCookie === "function"
        ? ((response.headers as any).getSetCookie() as string[])
        : response.headers.get("set-cookie")
          ? [response.headers.get("set-cookie")!]
          : [];
    if (setCookies.length > 0) {
      this.cookie = setCookies.map((v) => v.split(";")[0]).join("; ");
    }
    if (!response.ok) {
      const err: any = await response.json().catch(() => null);
      throw Object.assign(
        Error(`PROKBOT_ADMIN_${method}_${endpoint}_HTTP_${response.status}: ${err?.error ?? "failed"}`),
        { httpStatus: response.status, errorBody: err },
      );
    }
    if (response.status === 204) return {} as T;
    const text = await response.text();
    return (text.length > 0 ? JSON.parse(text) : {}) as T;
  }

  getSession() {
    return this.api<{ initialized: boolean; authenticated: boolean; publicUrl?: string }>(
      "/admin/api/session",
      "GET",
    );
  }

  setup(setupKey: string, password: string) {
    return this.api("/admin/api/setup", "POST", { setupKey, password });
  }

  login(password: string) {
    return this.api("/admin/api/login", "POST", { password });
  }

  getStatus() {
    return this.api<any>("/admin/api/status", "GET");
  }

  getHarnessSettings() {
    return this.api<Record<string, boolean>>("/admin/api/harness", "GET");
  }

  setHarnessSettings(settings: Record<string, boolean>) {
    return this.api<Record<string, boolean>>("/admin/api/harness", "PUT", settings);
  }

  testModel(config: Record<string, unknown>) {
    return this.api<{ ok: boolean; profileId?: string; model?: string; message?: string }>(
      "/admin/api/model/test",
      "POST",
      config,
    );
  }

  saveModel(config: Record<string, unknown>) {
    return this.api("/admin/api/model", "PUT", config);
  }

  async createPairingKey(): Promise<{ id?: string; pairingKey: string; expiresAt?: number | string }> {
    const res = await this.api<{ id?: string; pairingKey?: string; key?: string; expiresAt?: number | string }>(
      "/admin/api/pairing-keys",
      "POST",
      {},
    );
    const code = res.pairingKey ?? res.key ?? "";
    requireThat(code.length > 0, "PROKBOT_PAIRING_KEY_MISSING_IN_RESPONSE");
    return { id: res.id, pairingKey: code, expiresAt: res.expiresAt };
  }

  /**
   * Scoped idle admin compaction operation permitted ONLY at the planned boundary.
   */
  summarizeIdleAgent(agentId: string, timeoutMs = 180_000) {
    requireThat(/^[a-f0-9-]{1,128}$/i.test(agentId), `PROKBOT_INVALID_AGENT_ID: ${agentId}`);
    return this.api<{ ok: boolean; agentId: string; status: string; message?: string }>(
      `/admin/api/agents/${encodeURIComponent(agentId)}/summarize`,
      "POST",
      {},
      timeoutMs,
    );
  }
}
