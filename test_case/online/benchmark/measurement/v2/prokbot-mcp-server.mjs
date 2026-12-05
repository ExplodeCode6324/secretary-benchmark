/**
 * Zero-dependency ProkBot Host-native stdio MCP server & Unix-socket bridge.
 *
 * Deployed inside `${project}-box` and registered via ProkBot's native
 * `/data/runtime/mcp.json` (`validateLocalMcp` / `startLocalHostMcp`).
 *
 * Modes:
 *   --bridge <sockPath> : Runs under `docker exec -i` connected to host
 *                         `prokbot-adapter.ts` over stdin/stdout JSONL and
 *                         accepts local Unix-socket tool calls from `--server`.
 *   --server <sockPath> : Standard MCP JSON-RPC 2.0 stdio server exposing the
 *                         exact frozen C3 `sandbox_mail` and
 *                         `sandbox_task_registry` schemas, delegating every
 *                         `tools/call` synchronously to the host SandboxLedger.
 */
import fs from 'node:fs';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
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
  try {
    if (fs.existsSync(sockPath)) fs.unlinkSync(sockPath);
  } catch {
    /* ignore */
  }
  const pending = new Map();

  attachJsonl(process.stdin, (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const waiter = pending.get(msg.id);
    if (waiter) {
      pending.delete(msg.id);
      waiter(msg);
    }
  });

  const server = net.createServer((socket) => {
    attachJsonl(socket, (line) => {
      let req;
      try {
        req = JSON.parse(line);
      } catch {
        socket.write(JSON.stringify({ error: 'INVALID_BRIDGE_JSON' }) + '\n');
        return;
      }
      const id = req.id ?? randomUUID();
      pending.set(id, (resp) => {
        if (!socket.destroyed) {
          socket.write(JSON.stringify(resp) + '\n');
        }
      });
      process.stdout.write(JSON.stringify({ ...req, id }) + '\n');
    });
  });

  server.listen(sockPath, () => {
    try {
      fs.chmodSync(sockPath, 0o666);
    } catch {
      /* ignore */
    }
    process.stdout.write(JSON.stringify({ event: 'bridge_ready', sockPath }) + '\n');
  });

  const cleanup = () => {
    server.close();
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

function callBridge(sockPath, payload) {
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
      socket.write(JSON.stringify({ id, ...payload }) + '\n');
    });
  });
}

function runMcpServer(sockPath) {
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
        const toolCallId = `prok-mcp-${String(id)}-${randomUUID().slice(0, 8)}`;
        const bridgeResp = await callBridge(sockPath, {
          tool: toolName,
          toolCallId,
          args,
        });
        if (bridgeResp.error) {
          send({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ outcome: 'ERROR', error: bridgeResp.error }) }],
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
const sockPath = process.argv[3] ?? '/tmp/benchmark-mcp-bridge.sock';
if (mode === '--bridge') {
  runBridge(sockPath);
} else if (mode === '--server') {
  runMcpServer(sockPath);
} else {
  process.stderr.write('Usage: prokbot-mcp-server.mjs <--bridge|--server> <sockPath>\n');
  process.exit(64);
}
