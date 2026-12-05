import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { randomUUID } from 'node:crypto';
import type { ModelRoute } from './contract.ts';
import { save } from './store.ts';

export interface WireCaptureRecord {
  id: string;
  seq: number;
  startedAt: string;
  finishedAt?: string;
  stream: boolean;
  requestedModel?: string;
  servedModel?: string;
  maxTokens?: number;
  tools: Array<{ name: string; parameters?: unknown }>;
  body: Record<string, unknown>;
  http?: number | null;
  complete: boolean;
  error?: string;
}

export interface V2WireForwarder {
  token: string;
  port: number;
  baseUrl: string;
  state(): {
    inFlight: number;
    completed: number;
    servedModel?: string;
    failures: WireCaptureRecord[];
    captures: WireCaptureRecord[];
  };
  capturesSince(seq: number): WireCaptureRecord[];
  close(): Promise<void>;
}

function extractTools(body: Record<string, unknown>): Array<{ name: string; parameters?: unknown }> {
  if (!Array.isArray(body.tools)) return [];
  const out: Array<{ name: string; parameters?: unknown }> = [];
  for (const t of body.tools) {
    if (!t || typeof t !== 'object') continue;
    const fn = (t as any).function ?? t;
    if (typeof fn.name === 'string') {
      out.push({ name: fn.name, parameters: fn.parameters });
    }
  }
  return out;
}

function extractServedModelFromText(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed.model === 'string' && parsed.model) return parsed.model;
    } catch {
      /* ignore */
    }
  }
  for (const line of raw.split('\n')) {
    const clean = line.trim();
    if (!clean.startsWith('data:')) continue;
    const data = clean.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    try {
      const parsed = JSON.parse(data);
      if (typeof parsed.model === 'string' && parsed.model) return parsed.model;
    } catch {
      /* ignore */
    }
  }
  return undefined;
}

/**
 * Transparent v2 local wire forwarder.
 * - Enforces context.assertWire(body) BEFORE forwarding every outbound request.
 * - Supports BOTH SSE streaming (stream:true) AND non-streaming JSON (stream:false,
 *   e.g. ProkBot auto_review) without modifying payloads or imposing token/call budgets.
 * - Captures wire tool schemas, served model ID, and raw outbound payloads for auditing.
 */
export async function startWireForwarder(
  root: string,
  route: ModelRoute,
  signal: AbortSignal,
  options: {
    assertWire: (body: unknown) => void;
    apiKey?: string;
    inactivityTimeoutMs?: number;
  },
): Promise<V2WireForwarder> {
  const token = randomUUID();
  const session = randomUUID();
  const inactivityTimeoutMs = options.inactivityTimeoutMs ?? 240_000;
  let inFlight = 0;
  let completed = 0;
  let seqCounter = 0;
  let servedModel: string | undefined;
  const failures: WireCaptureRecord[] = [];
  const captures: WireCaptureRecord[] = [];
  const writes = new Set<Promise<void>>();
  const pending = new Set<http.ClientRequest>();

  fs.mkdirSync(root, { recursive: true, mode: 0o700 });

  const server = http.createServer(async (req, res) => {
    const reqPath = (req.url ?? '').split('?')[0];
    if (
      req.method !== 'POST' ||
      (reqPath !== '/v1/chat/completions' && reqPath !== '/chat/completions') ||
      req.headers.authorization !== `Bearer ${token}`
    ) {
      res.writeHead(403).end();
      return;
    }
    if (signal.aborted) {
      res.writeHead(503).end();
      return;
    }

    const id = randomUUID();
    const seq = ++seqCounter;
    const chunks: Buffer[] = [];
    try {
      for await (const c of req) chunks.push(Buffer.from(c));
    } catch {
      res.destroy();
      return;
    }
    const rawBuf = Buffer.concat(chunks);
    const rawText = rawBuf.toString('utf8');

    let parsedBody: Record<string, unknown>;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'INVALID_JSON' } }));
      return;
    }

    // Wire guard assertion BEFORE forwarding upstream!
    try {
      options.assertWire(parsedBody);
      options.assertWire(rawText);
    } catch (guardError) {
      const failure: WireCaptureRecord = {
        id,
        seq,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        stream: Boolean(parsedBody.stream),
        requestedModel: typeof parsedBody.model === 'string' ? parsedBody.model : undefined,
        tools: extractTools(parsedBody),
        body: parsedBody,
        http: 403,
        complete: false,
        error: String(guardError),
      };
      captures.push(failure);
      failures.push(failure);
      save(path.join(root, `${id}.guard-blocked.json`), failure);
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: String(guardError) } }));
      return;
    }

    fs.writeFileSync(path.join(root, `${id}.request.json`), rawBuf, {
      flag: 'wx',
      mode: 0o600,
    });

    const record: WireCaptureRecord = {
      id,
      seq,
      startedAt: new Date().toISOString(),
      stream: Boolean(parsedBody.stream),
      requestedModel: typeof parsedBody.model === 'string' ? parsedBody.model : undefined,
      maxTokens:
        typeof parsedBody.max_tokens === 'number'
          ? parsedBody.max_tokens
          : typeof parsedBody.max_completion_tokens === 'number'
            ? parsedBody.max_completion_tokens
            : undefined,
      tools: extractTools(parsedBody),
      body: parsedBody,
      http: null,
      complete: false,
    };
    captures.push(record);

    const targetUrl = new URL(route.endpoint);
    if (!targetUrl.pathname.endsWith('/chat/completions')) {
      targetUrl.pathname = targetUrl.pathname.replace(/\/+$/, '') + '/chat/completions';
    }

    inFlight++;
    const output = fs.createWriteStream(path.join(root, `${id}.response`), {
      flags: 'wx',
      mode: 0o600,
    });
    const responseChunks: Buffer[] = [];
    let settled = false;

    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      pending.delete(up);
      clearTimeout(timer);
      record.finishedAt = new Date().toISOString();
      if (error) record.error = String(error);
      const modelHit = extractServedModelFromText(
        Buffer.concat(responseChunks).toString('utf8'),
      );
      if (modelHit) {
        record.servedModel = modelHit;
        servedModel = modelHit;
      }
      if (error || !record.complete || !record.http || record.http < 200 || record.http >= 300) {
        failures.push({ ...record });
      }
      const written = new Promise<void>((resolve, reject) => {
        output.once('error', reject);
        output.end(() => {
          save(path.join(root, `${id}.receipt.json`), {
            id: record.id,
            seq: record.seq,
            startedAt: record.startedAt,
            finishedAt: record.finishedAt,
            stream: record.stream,
            requestedModel: record.requestedModel,
            servedModel: record.servedModel,
            maxTokens: record.maxTokens,
            tools: record.tools.map((t) => t.name),
            http: record.http,
            complete: record.complete,
            ...(record.error ? { error: record.error } : {}),
          });
          inFlight--;
          completed++;
          resolve();
        });
      });
      writes.add(written);
      void written.then(
        () => writes.delete(written),
        () => writes.delete(written),
      );
    };

    const headers: Record<string, string | number> = {
      'content-type': 'application/json',
      'content-length': rawBuf.length,
      'user-agent': String(req.headers['user-agent'] ?? 'secretary-measurement-v2/1'),
      'x-opencode-session': String(req.headers['x-opencode-session'] ?? session),
    };
    if (options.apiKey) {
      headers.authorization = `Bearer ${options.apiKey}`;
    }

    const up = (targetUrl.protocol === 'https:' ? https : http).request(
      targetUrl,
      { method: 'POST', headers },
      (reply) => {
        record.http = reply.statusCode ?? null;
        res.writeHead(reply.statusCode ?? 502, {
          'content-type': reply.headers['content-type'] ?? 'application/octet-stream',
        });
        reply.on('data', (chunk: Buffer) => {
          reset();
          responseChunks.push(chunk);
          output.write(chunk);
          if (!res.destroyed) res.write(chunk);
        });
        reply.on('end', () => {
          record.complete = reply.complete;
          finish();
          res.end();
        });
        reply.on('error', (e) => {
          finish(e);
          res.destroy();
        });
        reply.on('aborted', () => {
          finish('UPSTREAM_ABORTED');
          res.destroy();
        });
      },
    );
    pending.add(up);
    let timer: NodeJS.Timeout;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () => up.destroy(Error('TRANSPORT_STALLED')),
        inactivityTimeoutMs,
      );
    };
    reset();
    up.on('error', (e) => {
      finish(e);
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    res.on('close', () => {
      if (!res.writableEnded) up.destroy(Error('TARGET_DISCONNECTED'));
    });
    up.end(rawBuf);
  });

  server.requestTimeout = 0;
  server.timeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as { port: number }).port;

  const abort = () => {
    for (const p of pending) p.destroy(Error('OWNED_STOP'));
  };
  signal.addEventListener('abort', abort, { once: true });

  return {
    token,
    port,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    state: () => ({
      inFlight,
      completed,
      servedModel,
      failures: [...failures],
      captures: [...captures],
    }),
    capturesSince: (seq: number) => captures.filter((c) => c.seq > seq),
    async close() {
      signal.removeEventListener('abort', abort);
      for (const p of pending) p.destroy(Error('OWNED_STOP'));
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.all(writes);
    },
  };
}
