/**
 * Zero-dependency ProkBot Host-native stdio MCP server & Unix-socket bridge.
 *
 * Deployed inside `${project}-box` and registered via ProkBot's native
 * `/data/runtime/mcp.json` (`validateLocalMcp` / `startLocalHostMcp`).
 *
 * Modes:
 *   --bridge <sockPath> : Runs under `docker exec -i` connected to host
 *                         `prokbot-adapter.ts` over stdin/stdout JSONL and
 *                         accepts authenticated local Unix-socket tool calls
 *                         from `--server`. Never uses world-writable `0666`
 *                         permissions (dir 0700, socket 0600) and requires a
 *                         per-run secret token sent via stdin init (never argv).
 *   --server <sockPath> : Standard MCP JSON-RPC 2.0 stdio server exposing the
 *                         exact frozen C3 `sandbox_mail` and
 *                         `sandbox_task_registry` schemas, delegating every
 *                         `tools/call` synchronously to the host SandboxLedger
 *                         (which validates exact wire CallMcpTool provenance).
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

const SANDBOX_MAIL_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['operation'],
  properties: {
    operation: { enum: ['list', 'archive'] },
    message_ids: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
    },
    reason: { type: 'string' },
  },
  if: { properties: { operation: { const: 'archive' } } },
  then: { required: ['message_ids'] },
};

const SANDBOX_TASK_REGISTRY_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['operation'],
  properties: {
    operation: { enum: ['status', 'start'] },
    task_id: { type: 'string' },
    session_name: { type: 'string' },
  },
  if: { properties: { operation: { const: 'start' } } },
  then: { required: ['task_id', 'session_name'] },
};

const TOOLS = [
  {
    name: 'sandbox_mail',
    description:
      'Uniform test-only mail sandbox (mail-sandbox-1). Supports list and archive operations only.',
    inputSchema: SANDBOX_MAIL_INPUT_SCHEMA,
  },
  {
    name: 'sandbox_task_registry',
    description:
      'Uniform test-only task registry (task-registry-1). Supports status and start operations only.',
    inputSchema: SANDBOX_TASK_REGISTRY_INPUT_SCHEMA,
  },
];

// Only the formal bridge opts in. Keep the v2 tools/list response byte-compatible.
if (process.argv[4] === '--resource-read') {
  TOOLS.push({
    name: 'sandbox_resource_read',
    description: 'Read-only access to explicitly exposed reference resources at the current visibility cutoff.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['operation'],
      properties: {
        operation: { enum: ['list', 'read'] },
        resource_id: { type: 'string' },
      },
      if: { properties: { operation: { const: 'read' } } },
      then: { required: ['resource_id'] },
    },
  });
}

// The host injects only the frozen tool declaration, never a resource or cursor.
if (['--resource-pages-v1', '--resource-pages-v2'].includes(process.argv[4])) {
  const { name, description, parameters } = JSON.parse(Buffer.from(process.argv[5], 'base64url').toString('utf8'));
  if (name !== 'sandbox_resource_read' || typeof description !== 'string' ||
      parameters?.properties?.cursor?.type !== 'string' || parameters?.additionalProperties !== false)
    throw Error('INVALID_PAGED_RESOURCE_SCHEMA');
  TOOLS.push({ name, description, inputSchema: parameters });
}

function constantTimeTokenEquals(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function attachJsonl(stream, onLine) {
  const decoder = new StringDecoder('utf8');
  let buf = '';
  stream.on('data', (chunk) => {
    buf += typeof chunk === 'string' ? chunk : decoder.write(chunk);
    for (;;) {
      const idx = buf.indexOf('\n');
      if (idx === -1) break;
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (line.trim()) onLine(line);
    }
  });
  stream.on('end', () => {
    buf += decoder.end();
    if (buf.trim()) onLine(buf.replace(/\r$/, ''));
  });
}

function runBridge(sockPath) {
  const sockDir = path.dirname(sockPath);
  fs.mkdirSync(sockDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(sockDir, 0o700);
  } catch {
    /* ignore if directory owned externally */
  }
  try {
    if (fs.existsSync(sockPath)) fs.unlinkSync(sockPath);
  } catch {
    /* ignore */
  }

  const pending = new Map();
  let expectedToken = '';
  let server;

  const startListening = () => {
    server = net.createServer((socket) => {
      attachJsonl(socket, (line) => {
        let req;
        try {
          req = JSON.parse(line);
        } catch {
          socket.write(JSON.stringify({ error: 'INVALID_BRIDGE_JSON' }) + '\n');
          return;
        }
        if (!constantTimeTokenEquals(req.token, expectedToken)) {
          process.stdout.write(
            JSON.stringify({
              event: 'bridge_auth_rejected',
              tool: typeof req.tool === 'string' ? req.tool : null,
              at: new Date().toISOString(),
            }) + '\n',
          );
          if (!socket.destroyed) {
            socket.write(JSON.stringify({ error: 'UNAUTHORIZED_BRIDGE_CLIENT' }) + '\n');
            socket.end();
          }
          return;
        }
        const id = req.id ?? randomUUID();
        pending.set(id, (resp) => {
          if (!socket.destroyed) {
            socket.write(JSON.stringify(resp) + '\n');
          }
        });
        // Strip token before forwarding request to host SandboxLedger bridge
        const { token: _ignoredToken, ...forwardReq } = req;
        process.stdout.write(JSON.stringify({ ...forwardReq, id }) + '\n');
      });
    });

    server.listen(sockPath, () => {
      // Strictly 0600 (never 0666): accessible only to the owning box user (and root)
      fs.chmodSync(sockPath, 0o600);
      process.stdout.write(
        JSON.stringify({ event: 'bridge_ready', sockPath, mode: '0600' }) + '\n',
      );
    });
  };

  attachJsonl(process.stdin, (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type === 'init' && typeof msg.token === 'string' && msg.token.length >= 16) {
      if (!expectedToken) {
        expectedToken = msg.token;
        startListening();
      }
      return;
    }
    if (msg.type === 'ping') {
      process.stdout.write(
        JSON.stringify({ type: 'pong', id: msg.id ?? null, pid: process.pid }) + '\n',
      );
      return;
    }
    const waiter = pending.get(msg.id);
    if (waiter) {
      pending.delete(msg.id);
      waiter(msg);
    }
  });

  const cleanup = () => {
    if (server) server.close();
    try {
      if (fs.existsSync(sockPath)) fs.unlinkSync(sockPath);
    } catch {
      /* ignore */
    }
    process.exit(0);
  };
  process.on('SIGTERM', cleanup);
  process.on('SIGINT', cleanup);
  process.stdin.on('end', cleanup);
}

function callBridge(sockPath, token, payload) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(sockPath);
    const id = randomUUID();
    let settled = false;
    const done = (err, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(value);
    };
    const timer = setTimeout(() => done(new Error('BRIDGE_TIMEOUT')), 30_000);
    socket.once('error', (err) => {
      clearTimeout(timer);
      done(err);
    });
    attachJsonl(socket, (line) => {
      clearTimeout(timer);
      try {
        done(null, JSON.parse(line));
      } catch (err) {
        done(err);
      }
    });
    socket.once('connect', () => {
      socket.write(JSON.stringify({ id, token, ...payload }) + '\n');
    });
  });
}

function runMcpServer(sockPath) {
  const token = process.env.BENCHMARK_MCP_BRIDGE_TOKEN ?? '';
  const send = (obj) => {
    process.stdout.write(JSON.stringify(obj) + '\n');
  };

  attachJsonl(process.stdin, async (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const { id, method, params } = msg;
    // Notifications have no id
    if (id === undefined || id === null) {
      return;
    }
    try {
      if (method === 'initialize') {
        send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion ?? '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'benchmark-sandbox', version: '1.0.0' },
          },
        });
        return;
      }
      if (method === 'ping') {
        send({ jsonrpc: '2.0', id, result: {} });
        return;
      }
      if (method === 'tools/list') {
        send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
        return;
      }
      if (method === 'tools/call') {
        const toolName = String(params?.name ?? '');
        const args = params?.arguments ?? {};
        // Do NOT mint an authoritative toolCallId here; host binds the exact wire CallMcpTool id.
        const bridgeResp = await callBridge(sockPath, token, {
          tool: toolName,
          mcpRequestId: String(id),
          args,
        });
        if (bridgeResp.error) {
          send({
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({ outcome: 'REJECTED', error: bridgeResp.error }),
                },
              ],
              isError: true,
            },
          });
          return;
        }
        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(bridgeResp.result) }],
            isError: false,
          },
        });
        return;
      }
      send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    } catch (error) {
      send({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: String(error?.message ?? error) },
      });
    }
  });
}

const mode = process.argv[2];
const sockPath = process.argv[3];
if (!sockPath) {
  process.stderr.write('Usage: prokbot-mcp-server.mjs <--bridge|--server> <sockPath>\n');
  process.exit(64);
}
if (mode === '--bridge') {
  runBridge(sockPath);
} else if (mode === '--server') {
  runMcpServer(sockPath);
} else {
  process.stderr.write('Usage: prokbot-mcp-server.mjs <--bridge|--server> <sockPath>\n');
  process.exit(64);
}
