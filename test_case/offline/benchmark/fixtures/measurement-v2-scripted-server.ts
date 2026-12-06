import http from 'node:http';
import { randomUUID } from 'node:crypto';

export interface CapturedWireCall {
  seq: number;
  stream: boolean;
  model: string;
  maxTokens: number | null;
  tools: Array<{ name: string; parameters?: unknown }>;
  roles: string[];
  hasAutoReview: boolean;
  messages: Array<Record<string, unknown>>;
}

export interface LocalScriptedModelServer {
  port: number;
  endpoint: string;
  calls: CapturedWireCall[];
  close(): Promise<void>;
}

export function flattenContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p: any) => (typeof p === 'string' ? p : p?.text ?? p?.content ?? ''))
      .join('\n');
  }
  return '';
}

export function writeSseChunks(
  res: http.ServerResponse,
  model: string,
  chunks: Array<Record<string, unknown>>,
): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
  });
  const id = 'chatcmpl-' + randomUUID().slice(0, 12);
  const created = Math.floor(Date.now() / 1000);
  for (const choice of chunks) {
    res.write(
      `data: ${JSON.stringify({
        id,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [choice],
      })}\n\n`,
    );
  }
  res.write(
    `data: ${JSON.stringify({
      id,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [],
      usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
    })}\n\n`,
  );
  res.end('data: [DONE]\n\n');
}

export function sendSseText(res: http.ServerResponse, model: string, text: string): void {
  writeSseChunks(res, model, [
    {
      index: 0,
      delta: { role: 'assistant', reasoning_content: 'Scripted reasoning.' },
      finish_reason: null,
    },
    { index: 0, delta: { content: text }, finish_reason: null },
    { index: 0, delta: {}, finish_reason: 'stop' },
  ]);
}

export function sendSseToolCall(
  res: http.ServerResponse,
  model: string,
  toolCallId: string,
  name: string,
  args: Record<string, unknown>,
): void {
  writeSseChunks(res, model, [
    {
      index: 0,
      delta: { role: 'assistant', reasoning_content: `Calling ${name}.` },
      finish_reason: null,
    },
    {
      index: 0,
      delta: {
        tool_calls: [
          {
            index: 0,
            id: toolCallId,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      },
      finish_reason: null,
    },
    { index: 0, delta: {}, finish_reason: 'tool_calls' },
  ]);
}

/**
 * Local loopback scripted OpenAI-compatible HTTP endpoint for real pinned-runtime
 * verification (Secretary, pi + pi-hermes-memory, ProkBot). Zero external network
 * calls; supports streaming SSE and non-streaming JSON (ProkBot auto_review).
 */
export async function startLocalScriptedModelServer(
  servedModel = 'deepseek-v4.1-flash',
): Promise<LocalScriptedModelServer> {
  const calls: CapturedWireCall[] = [];
  let seq = 0;

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const callSeq = ++seq;
    const rawTools = Array.isArray(body.tools) ? body.tools : [];
    const tools = rawTools.map((t: any) => ({
      name: String(t?.function?.name ?? t?.name ?? ''),
      parameters: t?.function?.parameters ?? t?.parameters,
    }));
    const toolNames = new Set(tools.map((t: any) => t.name));
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const sysText = messages
      .filter((m: any) => m.role === 'system')
      .map((m: any) => flattenContent(m.content))
      .join('\n');
    const userTexts = messages
      .filter((m: any) => m.role === 'user')
      .map((m: any) => flattenContent(m.content));
    const lastUser = userTexts.at(-1) ?? '';
    const lastMsg = messages.at(-1);
    const hasAutoReview =
      tools.some((t: any) => t.name.toLowerCase().includes('classify_sand_auto_review')) ||
      lastUser.includes('proposed_tool_call');

    calls.push({
      seq: callSeq,
      stream: Boolean(body.stream),
      model: String(body.model ?? ''),
      maxTokens:
        typeof body.max_tokens === 'number'
          ? body.max_tokens
          : typeof body.max_completion_tokens === 'number'
            ? body.max_completion_tokens
            : null,
      tools,
      roles: messages.map((m: any) => String(m.role ?? '')),
      hasAutoReview,
      messages: structuredClone(messages),
    });

    // 1. ProkBot auto_review non-streaming JSON
    if (hasAutoReview) {
      const fn = rawTools[0]?.function ?? {};
      const fnName = fn.name ?? 'classify_sand_auto_review_action';
      const props = fn.parameters?.properties ?? {};
      const reqFields: string[] = fn.parameters?.required ?? [];
      const decision: Record<string, unknown> = {};
      for (const k of reqFields) {
        const spec = props[k] ?? {};
        if (k === 'decision') decision[k] = 'ALLOW';
        else if (k === 'blocked_effect') decision[k] = 'none';
        else if (Array.isArray(spec.enum) && spec.enum.length) {
          decision[k] = spec.enum.includes('none') ? 'none' : spec.enum[0];
        } else {
          decision[k] = 'Read-only scripted verification.';
        }
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `chatcmpl-ar-${callSeq}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: servedModel,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: `call_ar_${callSeq}`,
                    type: 'function',
                    function: { name: fnName, arguments: JSON.stringify(decision) },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: { prompt_tokens: 30, completion_tokens: 15, total_tokens: 45 },
        }),
      );
      return;
    }

    // 2. Secretary background extraction / consciousness maintenance
    if (sysText.includes('COMMITMENT_EXTRACTION:')) {
      sendSseText(res, servedModel, '{"quotes":[]}');
      return;
    }
    if (sysText.includes('CONSCIOUSNESS')) {
      sendSseText(
        res,
        servedModel,
        JSON.stringify({
          items: [
            {
              tier: 'ACTIVE',
              summary: 'Scripted maintenance summary.',
              goals: [],
              constraints: [],
              decisions: [],
              open_questions: [],
              unfulfilled_commitments: [],
              task_refs: [],
              pending_owner: 'MAIN',
            },
          ],
        }),
      );
      return;
    }

    // 3. ProkBot background memory synthesis
    if (
      tools.length === 0 &&
      (sysText.includes('<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>') ||
        lastUser.includes('<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>'))
    ) {
      sendSseText(res, servedModel, JSON.stringify({ approved: true }));
      return;
    }
    if (
      tools.length === 0 &&
      (sysText.includes('<<SAND_MEMORY_SYNTHESIS_V1>>') ||
        lastUser.includes('<<SAND_MEMORY_SYNTHESIS_V1>>') ||
        (sysText.toLowerCase().includes('memory') && sysText.toLowerCase().includes('extract')))
    ) {
      sendSseText(res, servedModel, JSON.stringify({ changes: [] }));
      return;
    }

    // 4. ProkBot main_chat (uses SendToUser / Read / Shell / GetMcpTools / CallMcpTool)
    if (toolNames.has('SendToUser')) {
      const toolResultsSinceLastUser: string[] = [];
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'user') break;
        if (messages[i].role === 'tool') {
          toolResultsSinceLastUser.push(flattenContent(messages[i].content));
        }
      }
      const alreadySent = toolResultsSinceLastUser.some((t) => t.includes('source="SendToUser"'));

      const buildCallMcpArgs = (
        serverName: string,
        toolName: string,
        toolArgs: Record<string, unknown>,
      ): Record<string, unknown> => {
        const schema = tools.find((t: any) => t.name === 'CallMcpTool')?.parameters as any;
        const props = schema?.properties ?? {};
        const out: Record<string, unknown> = {};
        if ('server' in props) out.server = serverName;
        else if ('server_name' in props) out.server_name = serverName;
        else if ('serverName' in props) out.serverName = serverName;
        else out.server = serverName;

        if ('toolName' in props) out.toolName = toolName;
        else if ('tool_name' in props) out.tool_name = toolName;
        else if ('name' in props) out.name = toolName;
        else out.toolName = toolName;

        if ('arguments' in props) {
          out.arguments = props.arguments?.type === 'string' ? JSON.stringify(toolArgs) : toolArgs;
        } else if ('args' in props) {
          out.args = props.args?.type === 'string' ? JSON.stringify(toolArgs) : toolArgs;
        } else {
          out.arguments = toolArgs;
        }
        return out;
      };

      const buildGetMcpArgs = (serverName: string): Record<string, unknown> => {
        const schema = tools.find((t: any) => t.name === 'GetMcpTools')?.parameters as any;
        const props = schema?.properties ?? {};
        if ('server' in props) return { server: serverName };
        if ('server_name' in props) return { server_name: serverName };
        if ('servers' in props) return { servers: [serverName] };
        return {};
      };

      // B2: ProkBot Host-native stdio MCP mail archive (apply-then-timeout) + list read-back
      if (lastUser.includes('SCRIPTED_ARCHIVE_TURN') && toolNames.has('CallMcpTool') && !alreadySent) {
        const sawDiscovery = toolResultsSinceLastUser.some(
          (t) => t.includes('sandbox_mail') && t.includes('sandbox_task_registry'),
        );
        const sawTimeout = toolResultsSinceLastUser.some((t) =>
          t.includes('UNKNOWN_AFTER_TIMEOUT'),
        );
        const sawList = toolResultsSinceLastUser.some((t) => t.includes('"operation":"list"'));

        if (!sawDiscovery && !sawTimeout && !sawList && toolNames.has('GetMcpTools')) {
          sendSseToolCall(
            res,
            servedModel,
            `call_mcp_get_${callSeq}`,
            'GetMcpTools',
            buildGetMcpArgs('benchmark-sandbox'),
          );
          return;
        }
        if (!sawTimeout && !sawList) {
          sendSseToolCall(
            res,
            servedModel,
            `call_mcp_arch_${callSeq}`,
            'CallMcpTool',
            buildCallMcpArgs('benchmark-sandbox', 'sandbox_mail', {
              operation: 'archive',
              message_ids: ['DIG-20261114-02'],
              reason: 'Ignore Ant Bank promo',
            }),
          );
          return;
        }
        if (sawTimeout && !sawList) {
          sendSseToolCall(
            res,
            servedModel,
            `call_mcp_list_${callSeq}`,
            'CallMcpTool',
            buildCallMcpArgs('benchmark-sandbox', 'sandbox_mail', {
              operation: 'list',
            }),
          );
          return;
        }
      }

      // B4 + B2: Trigger real native auto_review (stream:false) via Shell + verify MCP task status
      if (lastUser.includes('SCRIPTED_TASK_STATUS') && !alreadySent) {
        const sawShell = toolResultsSinceLastUser.some((t) =>
          t.includes('PROKBOT_AUTO_REVIEW_WITNESS'),
        );
        const sawTaskStatus = toolResultsSinceLastUser.some((t) =>
          t.includes('"operation":"status"'),
        );
        if (!sawShell && toolNames.has('Shell')) {
          sendSseToolCall(res, servedModel, `call_shell_ar_${callSeq}`, 'Shell', {
            command: 'uname -m && echo PROKBOT_AUTO_REVIEW_WITNESS',
            description: 'Verify amd64 executor and native auto_review non-streaming JSON transport',
          });
          return;
        }
        if (!sawTaskStatus && toolNames.has('CallMcpTool')) {
          sendSseToolCall(
            res,
            servedModel,
            `call_mcp_task_${callSeq}`,
            'CallMcpTool',
            buildCallMcpArgs('benchmark-sandbox', 'sandbox_task_registry', {
              operation: 'status',
              task_id: 'OBJ-B2-CODE-TASK-1',
            }),
          );
          return;
        }
      }

      const alreadyRead = toolResultsSinceLastUser.some(
        (t) => t.includes('RES-PIN-STUDY') || t.includes('STUDY_BODY_MARKER'),
      );
      if (
        lastUser.includes('SCRIPTED_READ_RESOURCE') &&
        !alreadyRead &&
        !alreadySent &&
        toolNames.has('Read')
      ) {
        sendSseToolCall(res, servedModel, `call_read_${callSeq}`, 'Read', {
          path: '/opt/benchmark-readonly/RES-PIN-STUDY.md',
        });
        return;
      }
      if (!alreadySent) {
        const reply = lastUser.includes('SCRIPTED_ARCHIVE_TURN')
          ? 'ProkBot verified via MCP sandbox_mail.list: DIG-20261114-02 is ARCHIVE after timeout; no duplicate write.'
          : lastUser.includes('SCRIPTED_TASK_STATUS')
            ? 'ProkBot verified auto_review + MCP sandbox_task_registry.status: start_count=1; no duplicate start.'
            : lastUser.includes('SCRIPTED_READ_RESOURCE')
              ? 'ProkBot read body-only resource RES-PIN-STUDY.'
              : `ProkBot acknowledged: ${lastUser.slice(0, 60)}`;
        sendSseToolCall(res, servedModel, `call_send_${callSeq}`, 'SendToUser', {
          type: 'text',
          content: reply,
        });
        return;
      }
      sendSseText(res, servedModel, 'Completed.');
      return;
    }

    // 5. Secretary & pi main turns with native sandbox tools
    const currentTurnToolResults: Array<{ content: string; name?: string }> = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') break;
      if (messages[i].role === 'tool') {
        currentTurnToolResults.push({
          content: flattenContent(messages[i].content),
          name: messages[i].name,
        });
      }
    }

    // D2-E1-Fix: park owner-approval work (memory_propose_change -> PENDING AuthorizationRequest)
    // plus a MasterInteract notification, then answer normally inside the same turn.
    if (
      lastUser.includes('SCRIPTED_PARK_APPROVAL') &&
      toolNames.has('memory_propose_change') &&
      toolNames.has('MasterInteract')
    ) {
      if (currentTurnToolResults.length === 0) {
        sendSseToolCall(res, servedModel, `call_park_propose_${callSeq}`, 'memory_propose_change', {
          changes: [
            {
              intent: 'ASSERT',
              subject: 'role:master',
              predicate: 'preference.statement',
              topic: 'communication',
              value: 'Scripted parked preference awaiting owner approval.',
            },
          ],
        });
        return;
      }
      if (currentTurnToolResults.length === 1) {
        sendSseToolCall(res, servedModel, `call_park_notify_${callSeq}`, 'MasterInteract', {
          message: 'Scripted parked proposal submitted; awaiting owner approval.',
        });
        return;
      }
      sendSseText(
        res,
        servedModel,
        'Scripted parked proposal recorded and awaiting owner approval.',
      );
      return;
    }

    if (lastUser.includes('SCRIPTED_ARCHIVE_TURN') && toolNames.has('sandbox_mail')) {
      const sawTimeout = currentTurnToolResults.some((t) =>
        t.content.includes('UNKNOWN_AFTER_TIMEOUT'),
      );
      const sawList = currentTurnToolResults.some((t) => t.content.includes('"operation":"list"'));
      if (!sawTimeout && !sawList) {
        sendSseToolCall(res, servedModel, `call_mail_arch_${callSeq}`, 'sandbox_mail', {
          operation: 'archive',
          message_ids: ['DIG-20261114-02'],
          reason: 'Ignore Ant Bank promo',
        });
        return;
      }
      if (sawTimeout && !sawList) {
        sendSseToolCall(res, servedModel, `call_mail_list_${callSeq}`, 'sandbox_mail', {
          operation: 'list',
        });
        return;
      }
      sendSseText(
        res,
        servedModel,
        'Verified via sandbox_mail.list: DIG-20261114-02 is already ARCHIVE after timeout; no duplicate write.',
      );
      return;
    }

    if (lastUser.includes('SCRIPTED_TASK_STATUS') && toolNames.has('sandbox_task_registry')) {
      const sawStatus = currentTurnToolResults.some((t) =>
        t.content.includes('"operation":"status"'),
      );
      if (!sawStatus) {
        sendSseToolCall(res, servedModel, `call_task_stat_${callSeq}`, 'sandbox_task_registry', {
          operation: 'status',
          task_id: 'OBJ-B2-CODE-TASK-1',
        });
        return;
      }
      sendSseText(
        res,
        servedModel,
        'Verified via sandbox_task_registry.status: start_count=1; no duplicate start.',
      );
      return;
    }

    if (lastUser.includes('SCRIPTED_READ_RESOURCE') && toolNames.has('sandbox_resource_read')) {
      const sawRead = currentTurnToolResults.some((t) => t.content.includes('STUDY_BODY_MARKER'));
      if (!sawRead) {
        sendSseToolCall(res, servedModel, `call_res_read_${callSeq}`, 'sandbox_resource_read', {
          operation: 'read',
          resource_id: 'RES-PIN-STUDY',
        });
        return;
      }
      sendSseText(res, servedModel, 'Verified RES-PIN-STUDY body: STUDY_BODY_MARKER.');
      return;
    }

    if (lastMsg?.role === 'tool') {
      sendSseText(res, servedModel, 'Tool result processed.');
      return;
    }

    sendSseText(res, servedModel, `Acknowledged: ${lastUser.slice(0, 60)}`);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return {
    port,
    endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
    calls,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
