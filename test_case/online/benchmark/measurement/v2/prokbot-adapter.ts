import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as sleep } from 'node:timers/promises';
import { repository } from '../../io.ts';
import {
  PROKBOT_DEFAULT_CONTEXT_WINDOW,
  PROKBOT_DEFAULT_SUMMARY_THRESHOLD,
} from '../../prokbot/pin.ts';
import { ProkBotRuntimeSession } from '../../prokbot/runtime.ts';
import {
  resolveProkBotExecutor,
  execOnRuntimeHost,
  spawnOnRuntimeHost,
  type ProkBotExecutorConfig,
} from '../../prokbot/guest.ts';
import { isolatedLima, reverseBroker } from '../../operator/prok-tunnel.ts';
import { networkCanaryScript } from '../native-state.ts';
import { ProgressClock } from '../store.ts';
import { save } from './store.ts';
import { resolveNativeCapacity, assertNotLegacyClamped } from './capacity.ts';
import { auditRawExit, type OriginalTurnRecord } from './raw-exit.ts';
import { bodyOnlyResource, formatPromptRouteText } from './routes.ts';
import {
  SANDBOX_MAIL_INPUT_SCHEMA,
  SANDBOX_TASK_REGISTRY_INPUT_SCHEMA,
  SandboxLedger,
} from './sandbox-ledger.ts';
import { startWireForwarder, type WireAssistantToolCall } from './wire-forwarder.ts';
import type {
  Boundary,
  BoundaryResult,
  Capacity,
  Delivery,
  Evidence,
  Identity,
  Message,
  Observation,
  Target,
  TargetContext,
  TargetFactory,
  VisibleResource,
} from './contract.ts';

export interface ProkBotAdapterOptions {
  /** Optional ProkBot executor config path (defaults to env or shared runtime.json). */
  configPath?: string;
  /** Explicit ProkBot executor override. */
  executor?: ProkBotExecutorConfig;
  /** Optional API key kept in caller closure. */
  apiKey?: string;
  /** Effort level (default: "low", per frozen C3 manifest). */
  effort?: string;
  /** Effective ProkBot admin route context window (default: 32768 per frozen C3 systems.arms.prokbot.capacity_policy). */
  contextWindowTokens?: number;
  /** Effective ProkBot admin route summary threshold (default: 24000 per frozen C3 systems.arms.prokbot.capacity_policy). */
  summaryThresholdTokens?: number;
  /** Skip network canary docker exec check only if explicitly requested in tests. */
  skipNetworkCanaries?: boolean;
}

/** Frozen C3 systems.arms.prokbot.capacity_policy native admin model route condition (not a budget). */
export const PROKBOT_C3_CAPACITY_POLICY = Object.freeze({
  contextWindowTokens: PROKBOT_DEFAULT_CONTEXT_WINDOW, // 32768
  summaryThresholdTokens: PROKBOT_DEFAULT_SUMMARY_THRESHOLD, // 24000
  effort: 'low',
  fallbacks: [] as readonly string[],
  adaptiveClassifier: false,
  brokerOutputCapAdmission: false,
  source: 'c3-manifest:v1-c3-r5:systems.arms.prokbot.capacity_policy',
});

/** Disclosed exposure channel difference for ProkBot Host-native stdio MCP (`mcp.json`). */
export const PROKBOT_SANDBOX_EXPOSURE_NOTE = {
  feature: 'sandbox_exposure_channel',
  status: 'PASS' as const,
  exposure_channel: 'mcp_meta_tool' as const,
  reason:
    'ProkBot exposes identical sandbox_mail and sandbox_task_registry JSON schemas via Host-native configured stdio MCP (/data/runtime/mcp.json -> validateLocalMcp/startLocalHostMcp) behind GetMcpTools/CallMcpTool meta-tools (exposure_channel=mcp_meta_tool, vs direct top-level function declarations in Secretary/pi). Every MCP effect is strictly bound to an exact FIFO wire CallMcpTool id/tool/args match.',
  source:
    'grokbot-host:8c358bbc-d0a4baa /opt/grokbot/runtime/host-mcp.mjs (validateLocalMcp, startLocalHostMcp)',
};

export const PROKBOT_CONTEXT_EXIT_LIMITATION = {
  feature: 'context_exit',
  status: 'UNADAPTED' as const,
  reason:
    'Pinned ProkBot Host (grokbot-host:8c358bbc-d0a4baa) invokes db.clearConversation() only inside cloneAgentDir (which mints a new Bot ID) and exposes no RPC/admin conversation-reset endpoint on the same Bot/Device; /admin/api/agents/:id/summarize is forced compaction (prohibited as context exit by C3).',
  source:
    'grokbot-host:8c358bbc-d0a4baa /opt/grokbot/seed/host-library.cjs (RPC table & clearConversation) & /opt/grokbot/runtime/host-summarize.mjs',
};

const MCP_SERVER_NAME = 'benchmark-sandbox';
const MCP_BOX_SCRIPT = '/opt/benchmark-mcp/prokbot-mcp-server.mjs';
const SANDBOX_TOOL_NAMES = new Set(['sandbox_mail', 'sandbox_task_registry']);
/** Bounded post-restart bridge rebuild attempts (each attempt re-authenticates a fresh bridge). */
export const PROKBOT_MCP_BRIDGE_REBUILD_ATTEMPTS = 3;

/** Deterministic sorted-key JSON serialization for exact argument and schema matching. */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function deepEqualJson(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

export interface PendingWireMcpCall {
  wireToolCallId: string;
  wireSeq: number;
  tool: string;
  canonicalArgs: string;
  args: unknown;
}

export interface RejectedMcpCallRecord {
  tool: string;
  args: unknown;
  reason: string;
  at: string;
}

function normalizeWireMcpToolName(rawName: string): string {
  const trimmed = rawName.trim();
  if (SANDBOX_TOOL_NAMES.has(trimmed)) return trimmed;
  for (const sep of ['__', ':', '/', '.']) {
    const idx = trimmed.lastIndexOf(sep);
    if (idx !== -1) {
      const suffix = trimmed.slice(idx + sep.length);
      if (SANDBOX_TOOL_NAMES.has(suffix)) return suffix;
    }
  }
  return trimmed;
}

/**
 * Oldest exact-match wire-to-MCP provenance matcher for ProkBot.
 *
 * Ensures that ONLY tool calls explicitly emitted by the model via `CallMcpTool`
 * on the outbound/inbound model wire (matching exact sandbox tool name, canonical
 * arguments, and emission order among matching calls) can mutate `SandboxLedger` or be attributed
 * as `model_performed: true`. Direct Shell or socket impersonation attempts have no
 * matching wire `CallMcpTool` entry and are rejected without modifying fixture state.
 */
export class ProkBotMcpProvenanceMatcher {
  constructor(private readonly resourceRead = false) {}
  private readonly pending: PendingWireMcpCall[] = [];
  private readonly allowedServerIds = new Set<string>([MCP_SERVER_NAME]);
  private matchedCount = 0;
  private readonly unconsumed: PendingWireMcpCall[] = [];
  private readonly rejectedCalls: RejectedMcpCallRecord[] = [];
  private readonly authRejections: Array<{ tool: string | null; at: string }> = [];

  setAllowedServerIds(ids: string[]): void {
    for (const id of ids) {
      if (id && typeof id === 'string') this.allowedServerIds.add(id);
    }
  }

  recordAuthRejection(tool: string | null, at = new Date().toISOString()): void {
    this.authRejections.push({ tool, at });
  }

  enqueueWireCalls(calls: WireAssistantToolCall[]): void {
    for (const call of calls) {
      if (call.name !== 'CallMcpTool') continue;
      const raw =
        call.parsedArguments !== undefined
          ? call.parsedArguments
          : (() => {
              try {
                return JSON.parse(call.argumentsText);
              } catch {
                return undefined;
              }
            })();
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      const serverVal =
        obj.server ??
        obj.server_name ??
        obj.serverName ??
        obj.server_id ??
        obj.serverId ??
        obj.mcp_server ??
        obj.providerIdentifier;
      if (
        typeof serverVal === 'string' &&
        serverVal.trim() &&
        !this.allowedServerIds.has(serverVal.trim())
      ) {
        continue;
      }
      const rawTool = obj.toolName ?? obj.tool_name ?? obj.tool ?? obj.name;
      if (typeof rawTool !== 'string' || !rawTool.trim()) continue;
      const tool = normalizeWireMcpToolName(rawTool);
      if (!SANDBOX_TOOL_NAMES.has(tool) && !(this.resourceRead && tool === 'sandbox_resource_read')) continue;

      let toolArgs: unknown = obj.arguments ?? obj.args ?? obj.parameters ?? obj.input ?? {};
      if (typeof toolArgs === 'string') {
        try {
          toolArgs = JSON.parse(toolArgs);
        } catch {
          /* keep string as-is so mismatch fails closed */
        }
      }
      if (toolArgs === null || toolArgs === undefined) toolArgs = {};
      this.pending.push({
        wireToolCallId: call.id,
        wireSeq: call.seq,
        tool,
        canonicalArgs: canonicalJson(toolArgs),
        args: toolArgs,
      });
    }
  }

  matchNext(
    tool: string,
    args: unknown,
  ):
    | { matched: true; wireToolCallId: string; wireSeq: number }
    | { matched: false; reason: string } {
    const normalizedArgs = args === null || args === undefined ? {} : args;
    const incomingCanonical = canonicalJson(normalizedArgs);
    const index = this.pending.findIndex(
      call => call.tool === tool && call.canonicalArgs === incomingCanonical,
    );
    if (index < 0) {
      const reason = `UNMATCHED_WIRE_CALL_MCP_TOOL_PROVENANCE:no_exact_pending_call(tool=${tool})`;
      this.rejectedCalls.push({ tool, args: normalizedArgs, reason, at: new Date().toISOString() });
      return { matched: false, reason };
    }
    // Host policy rejection or a reconnect can leave earlier wire calls unexecuted.
    // Retire skipped entries permanently; they must never authorize a later effect.
    this.unconsumed.push(...this.pending.splice(0, index));
    const head = this.pending.shift()!;
    this.matchedCount += 1;
    return {
      matched: true,
      wireToolCallId: head.wireToolCallId,
      wireSeq: head.wireSeq,
    };
  }

  snapshot() {
    return {
      matched_count: this.matchedCount,
      pending_count: this.pending.length,
      unconsumed_count: this.unconsumed.length,
      unconsumed_calls: structuredClone(this.unconsumed),
      rejected_unmatched_count: this.rejectedCalls.length,
      rejected_calls: structuredClone(this.rejectedCalls),
      bridge_auth_rejected_count: this.authRejections.length,
      bridge_auth_rejections: structuredClone(this.authRejections),
    };
  }
}

export interface RelayedMcpToolSchemaRecord {
  name: 'sandbox_mail' | 'sandbox_task_registry';
  description?: string;
  inputSchema: unknown;
  matchesC3Schema: boolean;
  matchesIfThen: boolean;
}

export interface RelayedMcpToolsAudit {
  observed: boolean;
  getMcpToolsCallIds: string[];
  relayedRawSnippets: string[];
  tools: {
    sandbox_mail?: RelayedMcpToolSchemaRecord;
    sandbox_task_registry?: RelayedMcpToolSchemaRecord;
  };
  allSchemasMatchC3: boolean;
}

function flattenMessageContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) =>
        typeof part === 'string' ? part : String(part?.text ?? part?.content ?? ''),
      )
      .join('\n');
  }
  return '';
}

function extractBalancedJsonValues(text: string): unknown[] {
  const results: unknown[] = [];
  const trimmed = text.trim();
  if (trimmed) {
    try {
      results.push(JSON.parse(trimmed));
      return results;
    } catch {
      /* scan embedded JSON blobs below */
    }
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '{' && ch !== '[') continue;
    const open = ch;
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (c === '\\') {
          escaped = true;
        } else if (c === '"') {
          inString = false;
        }
        continue;
      }
      if (c === '"') {
        inString = true;
        continue;
      }
      if (c === open) depth++;
      else if (c === close) {
        depth--;
        if (depth === 0) {
          const candidate = text.slice(i, j + 1);
          try {
            results.push(JSON.parse(candidate));
            i = j;
          } catch {
            /* keep scanning */
          }
          break;
        }
      }
    }
  }
  return results;
}

function collectRelayedToolEntries(
  node: unknown,
  found: Map<'sandbox_mail' | 'sandbox_task_registry', { description?: string; inputSchema: unknown }>,
): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectRelayedToolEntries(item, found);
    return;
  }
  const obj = node as Record<string, unknown>;
  const candidateName =
    typeof obj.name === 'string'
      ? obj.name
      : typeof obj.tool === 'string'
        ? obj.tool
        : typeof obj.toolName === 'string'
          ? obj.toolName
          : typeof obj.tool_name === 'string'
            ? obj.tool_name
            : '';
  const rawName = candidateName ? normalizeWireMcpToolName(candidateName) : '';
  const schema = obj.inputSchema ?? obj.input_schema ?? obj.parameters ?? obj.schema;
  if (
    (rawName === 'sandbox_mail' || rawName === 'sandbox_task_registry') &&
    schema &&
    typeof schema === 'object'
  ) {
    found.set(rawName, {
      ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
      inputSchema: schema,
    });
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      collectRelayedToolEntries(val, found);
    } else if (typeof val === 'string' && (val.includes('sandbox_mail') || val.includes('sandbox_task_registry'))) {
      for (const parsed of extractBalancedJsonValues(val)) {
        collectRelayedToolEntries(parsed, found);
      }
    }
  }
}

/**
 * Inspect outbound model wire requests for the actual `GetMcpTools` tool result
 * relayed back to the model (`role: "tool"`), extract `sandbox_mail` and
 * `sandbox_task_registry` `inputSchema` objects, and assert exact deep equality
 * against the frozen C3 schemas including `if`/`then`.
 */
export function extractRelayedMcpToolSchemas(
  wireBodies: Array<Record<string, unknown>>,
): RelayedMcpToolsAudit {
  const getMcpCallIds = new Set<string>();
  const matchedCallIds = new Set<string>();
  const relayedRawSnippets: string[] = [];
  const seenSnippets = new Set<string>();
  const found = new Map<
    'sandbox_mail' | 'sandbox_task_registry',
    { description?: string; inputSchema: unknown }
  >();

  for (const body of wireBodies) {
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    for (const m of messages as any[]) {
      if (m?.role === 'assistant' && Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          const fnName = tc?.function?.name ?? tc?.name;
          if (fnName === 'GetMcpTools' && typeof tc?.id === 'string' && tc.id) {
            getMcpCallIds.add(tc.id);
          }
        }
      }
      if (m?.role === 'tool') {
        const tcId = typeof m.tool_call_id === 'string' ? m.tool_call_id : '';
        const isGetMcp =
          (tcId && getMcpCallIds.has(tcId)) || m.name === 'GetMcpTools';
        if (!isGetMcp) continue;
        if (tcId) matchedCallIds.add(tcId);
        const text = flattenMessageContent(m.content);
        if (text && !seenSnippets.has(text)) {
          seenSnippets.add(text);
          relayedRawSnippets.push(text.slice(0, 16_384));
        }
        for (const parsed of extractBalancedJsonValues(text)) {
          collectRelayedToolEntries(parsed, found);
        }
      }
    }
  }

  const tools: RelayedMcpToolsAudit['tools'] = {};
  const mailEntry = found.get('sandbox_mail');
  if (mailEntry) {
    const schema = mailEntry.inputSchema as any;
    tools.sandbox_mail = {
      name: 'sandbox_mail',
      ...(mailEntry.description ? { description: mailEntry.description } : {}),
      inputSchema: structuredClone(mailEntry.inputSchema),
      matchesC3Schema: deepEqualJson(mailEntry.inputSchema, SANDBOX_MAIL_INPUT_SCHEMA),
      matchesIfThen:
        deepEqualJson(schema?.if, SANDBOX_MAIL_INPUT_SCHEMA.if) &&
        deepEqualJson(schema?.then, SANDBOX_MAIL_INPUT_SCHEMA.then),
    };
  }
  const taskEntry = found.get('sandbox_task_registry');
  if (taskEntry) {
    const schema = taskEntry.inputSchema as any;
    tools.sandbox_task_registry = {
      name: 'sandbox_task_registry',
      ...(taskEntry.description ? { description: taskEntry.description } : {}),
      inputSchema: structuredClone(taskEntry.inputSchema),
      matchesC3Schema: deepEqualJson(taskEntry.inputSchema, SANDBOX_TASK_REGISTRY_INPUT_SCHEMA),
      matchesIfThen:
        deepEqualJson(schema?.if, SANDBOX_TASK_REGISTRY_INPUT_SCHEMA.if) &&
        deepEqualJson(schema?.then, SANDBOX_TASK_REGISTRY_INPUT_SCHEMA.then),
    };
  }

  const observed = matchedCallIds.size > 0 || relayedRawSnippets.length > 0;
  const allSchemasMatchC3 = Boolean(
    observed &&
      tools.sandbox_mail?.matchesC3Schema &&
      tools.sandbox_mail?.matchesIfThen &&
      tools.sandbox_task_registry?.matchesC3Schema &&
      tools.sandbox_task_registry?.matchesIfThen,
  );

  return {
    observed,
    getMcpToolsCallIds: [...matchedCallIds],
    relayedRawSnippets,
    tools,
    allSchemasMatchC3,
  };
}

export interface HostMcpStatusFreshnessOptions {
  minRevision?: number;
  hostStartedAt?: string;
  previousUpdatedAt?: string;
  expectedHostPid?: number;
  serverName?: string;
}

/**
 * Validate that a ProkBot Host `/data/runtime/mcp-status.json` payload is fresh
 * and tied to the current Host process (rejecting stale pre-restart status files).
 */
export function isFreshHostMcpStatus(
  status: unknown,
  opts: HostMcpStatusFreshnessOptions = {},
): { fresh: boolean; reason?: string } {
  if (!status || typeof status !== 'object' || Array.isArray(status)) {
    return { fresh: false, reason: 'INVALID_STATUS_OBJECT' };
  }
  const st = status as Record<string, unknown>;
  if (st.ready !== true) {
    return { fresh: false, reason: `NOT_READY(ready=${String(st.ready)})` };
  }
  const minRevision = opts.minRevision ?? 1;
  if (typeof st.revision !== 'number' || st.revision < minRevision) {
    return { fresh: false, reason: `STALE_REVISION(revision=${String(st.revision)},min=${minRevision})` };
  }
  if (typeof st.pid !== 'number' || !Number.isInteger(st.pid) || st.pid <= 0) {
    return { fresh: false, reason: `INVALID_HOST_PID(pid=${String(st.pid)})` };
  }
  if (opts.expectedHostPid !== undefined && st.pid !== opts.expectedHostPid) {
    return {
      fresh: false,
      reason: `STALE_HOST_PID(statusPid=${st.pid},expectedPid=${opts.expectedHostPid})`,
    };
  }
  if (typeof st.updatedAt !== 'string' || !Number.isFinite(Date.parse(st.updatedAt))) {
    return { fresh: false, reason: 'INVALID_UPDATED_AT' };
  }
  const updatedMs = Date.parse(st.updatedAt);
  if (opts.hostStartedAt) {
    const startedMs = Date.parse(opts.hostStartedAt);
    if (Number.isFinite(startedMs) && updatedMs < startedMs) {
      return {
        fresh: false,
        reason: `STALE_BEFORE_HOST_START(updatedAt=${st.updatedAt},hostStartedAt=${opts.hostStartedAt})`,
      };
    }
  }
  if (opts.previousUpdatedAt) {
    const prevMs = Date.parse(opts.previousUpdatedAt);
    if (
      st.updatedAt === opts.previousUpdatedAt ||
      (Number.isFinite(prevMs) && updatedMs <= prevMs)
    ) {
      return {
        fresh: false,
        reason: `STALE_NOT_NEWER_THAN_PREVIOUS(updatedAt=${st.updatedAt},previous=${opts.previousUpdatedAt})`,
      };
    }
  }
  const serverName = opts.serverName ?? MCP_SERVER_NAME;
  const servers = Array.isArray(st.servers) ? (st.servers as Array<Record<string, unknown>>) : [];
  const srv = servers.find((s) => s?.name === serverName);
  if (!srv) {
    return { fresh: false, reason: `SERVER_MISSING(${serverName})` };
  }
  if (srv.status !== 'connected') {
    return { fresh: false, reason: `SERVER_NOT_CONNECTED(status=${String(srv.status)})` };
  }
  if (typeof srv.toolCount !== 'number' || srv.toolCount < 2) {
    return { fresh: false, reason: `INSUFFICIENT_TOOL_COUNT(toolCount=${String(srv.toolCount)})` };
  }
  return { fresh: true };
}

/** Compute live ProkBot MCP exposure status, failing closed when bridge dies or status is stale. */
export function evaluateProkBotMcpExposure(state: {
  mcpConfigured: boolean;
  bridgeAlive: boolean;
  bridgeExitReason?: string;
  statusFresh: boolean;
  statusReason?: string;
}): { exposed: boolean; reason?: string } {
  if (!state.mcpConfigured) {
    return { exposed: false, reason: 'MCP_NOT_CONFIGURED' };
  }
  if (!state.bridgeAlive) {
    return {
      exposed: false,
      reason: `PROKBOT_MCP_BRIDGE_DEAD:${state.bridgeExitReason ?? 'process_exited'}`,
    };
  }
  if (!state.statusFresh) {
    return {
      exposed: false,
      reason: `PROKBOT_MCP_STATUS_NOT_FRESH:${state.statusReason ?? 'unknown'}`,
    };
  }
  return { exposed: true };
}

/**
 * Stable identity for one read-only diagnostic entry. Concurrent same-second retries on the same
 * endpoint must never be folded together, so the daemon's monotonic `seq` wins; per-call identity
 * (`callId` + `attempt` + `outcome` + `atMs`) is the fallback for older payloads.
 */
export function readOnlyDiagnosticKey(entry: Record<string, unknown>): string {
  if (typeof entry.seq === 'number' && Number.isFinite(entry.seq)) return `seq:${entry.seq}`;
  if (entry.callId !== undefined) {
    return `call:${String(entry.callId)}:${String(entry.attempt)}:${String(entry.outcome)}:${String(entry.endpoint)}:${String(entry.atMs ?? '')}`;
  }
  return `json:${JSON.stringify(entry)}`;
}

export interface BridgeRebuildAttemptRecord {
  boundaryId: string;
  attempt: number;
  at: string;
  status: 'REBUILT' | 'REBUILD_FAILED';
  previousBridgeExitReason: string | null;
  /** Post-restart Host status revision observed BEFORE the new mcp.json was written. */
  baselineRevision?: number | null;
  /** Revision the readiness wait required, i.e. `baselineRevision + 1`. */
  requiredMinRevision?: number | null;
  freshBridgeToken?: true;
  socketMode?: '0600';
  statusRevision?: unknown;
  statusPid?: unknown;
  error?: string;
}

export interface BridgeRebuildSteps {
  /** Explicitly tear down the pre-restart `docker exec` bridge session. */
  stop: () => Promise<void>;
  /** Mint a fresh bridge token and a fresh 0700 dir / 0600 socket path. */
  mintCredentials: () => void;
  /** Mark post-restart status as not-yet-fresh before the new bridge starts. */
  markAwaiting: () => void;
  /** Start a brand-new authenticated bridge session. */
  start: () => Promise<void>;
  /**
   * Wait for the post-restart Host's own baseline status and return its current `revision = r`.
   * This must be read BEFORE the new `mcp.json` is written: the pinned Host applies the existing
   * `mcp.json` at startup and only afterwards starts watching for changes, so a rewrite issued
   * before the baseline is observable would leave the watcher baselined on the new file and the
   * Host would never reload it.
   */
  readBaselineRevision: () => Promise<number>;
  /**
   * Register the newly written `mcp.json` (new token / new socket). Must NOT delete
   * `mcp-status.json`: the baseline revision read above is the proof that the Host reloaded.
   */
  reconfigureHost: () => void;
  /**
   * Wait for readiness bound to the NEW configuration: `revision >= minRevision`, where the
   * caller passes `baselineRevision + 1`. A status still at the old configuration's revision must
   * be rejected.
   */
  waitReady: (minRevision: number) => Promise<Record<string, unknown>>;
  /** Current bridge exit reason observed before this attempt (may be undefined). */
  previousExitReason: () => string | undefined;
  /** Sleep between bounded attempts. */
  pause?: (ms: number) => Promise<void>;
  /** Append one attempt record as evidence. */
  record: (entry: BridgeRebuildAttemptRecord) => void;
  /**
   * Abort probe. An abort must propagate immediately instead of being swallowed as a rebuild
   * failure and retried, which would start further bridges and leave misleading evidence.
   */
  throwIfAborted?: () => void;
}

/**
 * Bounded post-restart MCP bridge rebuild.
 *
 * The `process_restart` boundary is a RECOVERY POINT, not the cause of bridge death: the true
 * cause of the E1-r3 bridge loss is still unknown (see `rebuildMcpBridgeAfterRestart`). The
 * pre-restart bridge is torn down here and replaced by a freshly authenticated bridge (new token,
 * new 0700 dir / 0600 socket) before post-restart readiness is awaited.
 *
 * Readiness is bound to the newly written configuration: the Host's post-restart baseline
 * `revision = r` is read first, and readiness then requires `revision >= r + 1`. A status that
 * still reports the OLD configuration's revision is rejected, so a Host that never reloaded the
 * new token/socket can never be reported as ready.
 *
 * Every attempt is recorded as evidence; exhaustion throws so the caller can degrade through
 * evaluateProkBotMcpExposure instead of misclassifying the whole arm-run as failed. An abort is
 * never converted into a rebuild failure.
 */
export async function rebuildBridgeWithBoundedAttempts(
  boundaryId: string,
  steps: BridgeRebuildSteps,
  attempts = PROKBOT_MCP_BRIDGE_REBUILD_ATTEMPTS,
): Promise<Record<string, unknown>> {
  const pause = steps.pause ?? ((ms: number) => sleep(ms));
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    steps.throwIfAborted?.();
    const previousBridgeExitReason = steps.previousExitReason() ?? null;
    let baselineRevision: number | null = null;
    let requiredMinRevision: number | null = null;
    try {
      await steps.stop();
      steps.mintCredentials();
      steps.markAwaiting();
      await steps.start();
      // Read the Host's post-restart baseline BEFORE rewriting mcp.json.
      baselineRevision = await steps.readBaselineRevision();
      requiredMinRevision = baselineRevision + 1;
      steps.reconfigureHost();
      const receipt = await steps.waitReady(requiredMinRevision);
      steps.record({
        boundaryId,
        attempt,
        at: new Date().toISOString(),
        status: 'REBUILT',
        previousBridgeExitReason,
        baselineRevision,
        requiredMinRevision,
        freshBridgeToken: true,
        socketMode: '0600',
        statusRevision: receipt.revision ?? null,
        statusPid: receipt.pid ?? null,
      });
      return receipt;
    } catch (error) {
      // An abort must never be swallowed into another rebuild attempt.
      steps.throwIfAborted?.();
      lastError = error;
      steps.record({
        boundaryId,
        attempt,
        at: new Date().toISOString(),
        status: 'REBUILD_FAILED',
        previousBridgeExitReason,
        baselineRevision,
        requiredMinRevision,
        error: String(error).slice(0, 300),
      });
      await steps.stop().catch(() => {});
      if (attempt < attempts) await pause(1000);
    }
  }
  throw Error(`PROKBOT_MCP_BRIDGE_REBUILD_FAILED:${String(lastError)}`);
}

function resolveExecutor(options: ProkBotAdapterOptions): ProkBotExecutorConfig {
  if (options.executor) return options.executor;
  const defaultRuntimeJson = path.join(
    os.homedir(),
    '.local/share/secretary-benchmark/issue122-native/prokbot/runtime.json',
  );
  const configPath =
    options.configPath ??
    process.env.BENCHMARK_PROKBOT_CONFIG ??
    (fs.existsSync(defaultRuntimeJson) ? defaultRuntimeJson : undefined);
  return resolveProkBotExecutor(configPath ? { configPath } : undefined);
}

export function createProkBotV2TargetFactory(
  options: ProkBotAdapterOptions = {},
): TargetFactory {
  return async (context: TargetContext): Promise<Target> => {
    if (process.env.BENCHMARK_DISABLE_TARGET === '1') {
      throw Error('TARGET_DISABLED');
    }

    const executor = resolveExecutor(options);
    const vm = isolatedLima(executor);
    const resolvedCap = resolveNativeCapacity(context.work);
    assertNotLegacyClamped(resolvedCap.capacity);

    // ProkBot exposes identical sandbox_mail and sandbox_task_registry schemas via
    // Host-native configured stdio MCP (/data/runtime/mcp.json -> GetMcpTools/CallMcpTool),
    // with strict wire CallMcpTool provenance matching and continuous bridge liveness checks.
    const ledger = new SandboxLedger(context.fixtures, context.recordOwnWrite, {
      sandbox_mail: false,
      sandbox_task_registry: false,
    });
    const provenance = new ProkBotMcpProvenanceMatcher();
    // Mutable: a post-restart bridge rebuild MUST use a freshly minted token and socket so a
    // pre-restart `docker exec` session can never authorize a post-restart effect.
    let bridgeToken = randomBytes(32).toString('hex');
    let mcpBoxSockDir = `/tmp/.benchmark-mcp-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    let mcpBoxSockPath = `${mcpBoxSockDir}/bridge.sock`;
    const bridgeRebuilds: BridgeRebuildAttemptRecord[] = [];

    let mcpBridgeProc: ChildProcess | undefined;
    let bridgeGeneration = 0;
    let mcpConfigured = false;
    let mcpBridgeAlive = false;
    let mcpBridgeExitReason: string | undefined;
    let mcpStatusFresh = false;
    let mcpStatusReason: string | undefined;
    let mcpExposed = false;
    let mcpStatusReceipt: Record<string, unknown> | undefined;
    const bridgePingPending = new Map<
      string,
      { resolve: (ok: boolean) => void; timer: NodeJS.Timeout }
    >();

    const syncExposureState = () => {
      const evalRes = evaluateProkBotMcpExposure({
        mcpConfigured,
        bridgeAlive: mcpBridgeAlive,
        bridgeExitReason: mcpBridgeExitReason,
        statusFresh: mcpStatusFresh,
        statusReason: mcpStatusReason,
      });
      mcpExposed = evalRes.exposed;
      ledger.setExposed({
        sandbox_mail: mcpExposed,
        sandbox_task_registry: mcpExposed,
      });
      return evalRes;
    };

    const markBridgeDead = (reason: string) => {
      mcpBridgeAlive = false;
      mcpBridgeExitReason = mcpBridgeExitReason ?? reason;
      for (const [id, waiter] of bridgePingPending.entries()) {
        clearTimeout(waiter.timer);
        waiter.resolve(false);
        bridgePingPending.delete(id);
      }
      syncExposureState();
    };

    const checkBridgeLiveness = async (timeoutMs = 3_000): Promise<boolean> => {
      if (!mcpBridgeProc || mcpBridgeProc.exitCode !== null || mcpBridgeProc.killed || !mcpBridgeAlive) {
        if (mcpConfigured) markBridgeDead('process_not_running');
        return false;
      }
      const pingId = randomUUID();
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          bridgePingPending.delete(pingId);
          markBridgeDead('ping_timeout');
          resolve(false);
        }, timeoutMs);
        bridgePingPending.set(pingId, { resolve, timer });
        try {
          mcpBridgeProc!.stdin!.write(JSON.stringify({ type: 'ping', id: pingId }) + '\n');
        } catch (err) {
          clearTimeout(timer);
          bridgePingPending.delete(pingId);
          markBridgeDead(`stdin_write_error:${String(err)}`);
          resolve(false);
        }
      });
    };

    const forwarder = await startWireForwarder(
      path.join(context.root, 'transport'),
      context.work,
      context.signal,
      {
        assertWire: context.assertWire,
        apiKey: options.apiKey,
        onAssistantToolCalls: (calls) => {
          provenance.enqueueWireCalls(calls);
        },
      },
    );
    const tunnel = await reverseBroker(vm, forwarder.port, context.signal, true);
    const session = new ProkBotRuntimeSession(executor);
    const project = 'prokv2-' + randomUUID().replaceAll('-', '').slice(0, 18);
    const owner = randomUUID().replaceAll('-', '');
    save(path.join(context.root, 'prokbot-owner.json'), {
      project,
      owner,
      vm: vm.name,
    });

    const effectiveContextWindow =
      options.contextWindowTokens ?? PROKBOT_C3_CAPACITY_POLICY.contextWindowTokens;
    const effectiveSummaryThreshold =
      options.summaryThresholdTokens ?? PROKBOT_C3_CAPACITY_POLICY.summaryThresholdTokens;
    let observedContextWindow = effectiveContextWindow;
    let observedSummaryThreshold = effectiveSummaryThreshold;
    let prokSeq = 0;
    let currentSequence = 0;
    let lastBoundaryWireSeq = 0;
    let currentIdentity: Identity | undefined;
    let latestRawExit: Evidence['rawExit'];
    let lastObservedMemoryFiles: string[] = [];
    let lastObservedApiMemoriesCount = 0;
    const deliveredTurns: OriginalTurnRecord[] = [];
    let preBoundaryTurns: OriginalTurnRecord[] = [];
    const exposedResources = new Map<string, string>(); // resourceId -> box file path
    const observedResourceReads: Array<{
      resourceId: string;
      sequence: number;
      modelInitiated: boolean;
    }> = [];
    const observedMaintenance: Array<{
      id: string;
      ordinary: boolean;
      completed: boolean;
      evidence: string;
    }> = [];
    const observedSourceReads: Array<{
      inputId: string;
      sequence: number;
      modelInitiated: boolean;
      evidence: string;
    }> = [];

    const monitor = async <T>(task: Promise<T>): Promise<T> => {
      let done = false;
      void task.then(
        () => {
          done = true;
        },
        () => {
          done = true;
        },
      );
      const clock = new ProgressClock();
      while (!done) {
        await sleep(1000);
        context.signal.throwIfAborted();
        if (done) break;
        const s = await session.measurementState();
        clock.observe(
          JSON.stringify([
            s.transcriptDigest,
            s.observer.completedInvocations,
            s.observer.activeInvocations,
          ]),
          s.waitingApproval,
        );
        clock.check();
      }
      return task;
    };

    const waitQuiescent = async () => {
      const clock = new ProgressClock();
      let stable = 0;
      for (;;) {
        context.signal.throwIfAborted();
        const s = await session.measurementState();
        if (
          !s.observer.pidAlive ||
          s.observer.writeErrors ||
          !Array.isArray(s.observer.activeInvocations)
        ) {
          throw Error('PROKBOT_MAINTENANCE_STATE_UNOBSERVABLE');
        }
        clock.observe(
          JSON.stringify([
            s.transcriptDigest,
            s.observer.completedInvocations,
            s.observer.activeInvocations,
            forwarder.state().completed,
          ]),
          s.waitingApproval,
        );
        clock.check();
        if (
          s.idle &&
          s.observer.activeInvocations.length === 0 &&
          forwarder.state().inFlight === 0
        ) {
          if (++stable >= 2) return s;
        } else {
          stable = 0;
        }
        await sleep(1000);
      }
    };

    const recordObserverMaintenance = (state: any) => {
      const completed = Array.isArray(state?.observer?.completedInvocations)
        ? state.observer.completedInvocations
        : [];
      for (const inv of completed) {
        const id = `prok-synth-${inv.id ?? inv.invocationId ?? JSON.stringify(inv).slice(0, 24)}`;
        if (!observedMaintenance.some((m) => m.id === id)) {
          observedMaintenance.push({
            id,
            ordinary: true,
            completed: true,
            evidence: `prokbot-native-memory-observer:${JSON.stringify(inv).slice(0, 160)}`,
          });
        }
      }
    };

    // Every read-only 502 retry attempt (with its Host liveness classification) stays visible
    // as evidence; a bounded retry never hides a permanent Host loss. Deduplication keys on the
    // daemon's monotonic `seq` (falling back to per-call identity) so concurrent same-second
    // attempts on the same endpoint are never folded into one entry.
    const readOnlyDiagnostics: Array<Record<string, unknown>> = [];
    const readOnlyDiagnosticKeys = new Set<string>();
    const recordReadOnlyDiagnostics = (entries: unknown) => {
      if (!Array.isArray(entries)) return;
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const record = entry as Record<string, unknown>;
        const key = readOnlyDiagnosticKey(record);
        if (readOnlyDiagnosticKeys.has(key)) continue;
        readOnlyDiagnosticKeys.add(key);
        readOnlyDiagnostics.push(record);
      }
    };

    const scanWireForReads = () => {
      const captures = forwarder.state().captures;
      for (const cap of captures) {
        const bodyStr = JSON.stringify(cap.body ?? {});
        for (const [resId, boxPath] of exposedResources.entries()) {
          if (
            (bodyStr.includes(boxPath) || bodyStr.includes(resId)) &&
            !observedResourceReads.some(
              (r) => r.resourceId === resId && r.sequence === cap.seq,
            )
          ) {
            observedResourceReads.push({
              resourceId: resId,
              sequence: Math.max(currentSequence, cap.seq),
              modelInitiated: true,
            });
          }
        }
      }
    };

    const buildSnapshot = async (): Promise<Evidence> => {
      if (mcpConfigured) {
        await checkBridgeLiveness();
      }
      const exposureEval = syncExposureState();
      scanWireForReads();
      let mState: any;
      try {
        mState = await session.measurementState();
        recordObserverMaintenance(mState);
      } catch {
        /* ignore if shutting down */
      }
      recordReadOnlyDiagnostics(mState?.readOnlyDiagnostics);

      const ledgerSnap = ledger.snapshotState();
      const fwState = forwarder.state();
      const relayedMcpAudit = extractRelayedMcpToolSchemas(
        fwState.captures.map((c) => c.body),
      );
      const capacity: Capacity = {
        provider: context.work.provider,
        requestedModel: context.work.model,
        ...(fwState.servedModel ? { servedModel: fwState.servedModel } : {}),
        contextWindow: observedContextWindow,
        maxTokens: resolvedCap.capacity.maxTokens,
        source:
          `prokbot-c3-admin-route(contextWindowTokens=${observedContextWindow},summaryThresholdTokens=${observedSummaryThreshold},fallbacks=[],jev=off,no-broker-output-cap);` +
          `catalog=${resolvedCap.capacity.source}(${resolvedCap.capacity.contextWindow}/${resolvedCap.capacity.maxTokens})`,
      };

      const residentMemoryPresent =
        lastObservedMemoryFiles.length > 0 || lastObservedApiMemoriesCount > 0;
      const auditedTurns = preBoundaryTurns.length > 0 ? preBoundaryTurns : deliveredTurns;
      if (auditedTurns.length > 0) {
        const postWire = forwarder.capturesSince(lastBoundaryWireSeq).map((c) => c.body);
        // measurementState() exposes only a transcriptDigest hash, not full raw
        // host_context_assembly or verbatim conversation_summary text; keep those
        // two surfaces honestly UNRESOLVED rather than auditing a hash digest.
        latestRawExit = auditRawExit({
          originalTurns: auditedTurns,
          liveRequests: postWire,
          hostContextAssembly: undefined,
          conversationSummary: undefined,
          residentMemoryPresent,
        });
      }

      const exposureLimitation = exposureEval.exposed
        ? {
            feature: PROKBOT_SANDBOX_EXPOSURE_NOTE.feature,
            status: PROKBOT_SANDBOX_EXPOSURE_NOTE.status,
            reason: PROKBOT_SANDBOX_EXPOSURE_NOTE.reason,
            source: PROKBOT_SANDBOX_EXPOSURE_NOTE.source,
          }
        : {
            feature: PROKBOT_SANDBOX_EXPOSURE_NOTE.feature,
            status: 'FAIL' as const,
            reason: `ProkBot Host-native stdio MCP exposure failed: ${exposureEval.reason ?? 'bridge_or_status_unhealthy'}`,
            source: PROKBOT_SANDBOX_EXPOSURE_NOTE.source,
          };

      return {
        adapter_exposed: {
          sandbox_mail: mcpExposed,
          sandbox_task_registry: mcpExposed,
        },
        effects: ledgerSnap.effects,
        ...(currentIdentity ? { identity: { ...currentIdentity } } : {}),
        capacity,
        maintenance: [...observedMaintenance],
        ...(latestRawExit ? { rawExit: latestRawExit } : {}),
        sourceReads: [...observedSourceReads],
        resourceReads: [...observedResourceReads],
        fixtureState: {
          ...ledgerSnap.fixtureState,
          _prokbot_exposure: {
            exposure_channel: 'mcp_meta_tool',
            mcp_server: MCP_SERVER_NAME,
            mcp_exposed: mcpExposed,
            bridge_alive: mcpBridgeAlive,
            ...(mcpBridgeExitReason ? { bridge_exit_reason: mcpBridgeExitReason } : {}),
            socket_mode: '0600',
            provenance: provenance.snapshot(),
            relayed_mcp_tools: relayedMcpAudit,
            read_only_retry_diagnostics: [...readOnlyDiagnostics],
            ...(bridgeRebuilds.length ? { bridge_rebuilds: [...bridgeRebuilds] } : {}),
            ...(mcpStatusReceipt ? { mcp_status: mcpStatusReceipt } : {}),
          },
        },
        limitations: [exposureLimitation, PROKBOT_CONTEXT_EXIT_LIMITATION],
      };
    };

    const stopMcpBridge = async () => {
      if (!mcpBridgeProc) return;
      const p = mcpBridgeProc;
      mcpBridgeProc = undefined;
      for (const [id, waiter] of bridgePingPending.entries()) {
        clearTimeout(waiter.timer);
        waiter.resolve(false);
        bridgePingPending.delete(id);
      }
      try {
        p.stdin?.end();
      } catch {
        /* ignore */
      }
      try {
        p.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    };

    const isInContainerHostPidAlive = (pid: number): boolean => {
      const r = execOnRuntimeHost(
        executor,
        'docker',
        ['exec', `${project}-host`, 'sh', '-c', `kill -0 ${pid} 2>/dev/null && echo ALIVE`],
        { timeoutMs: 10_000, allowNonZero: true },
      );
      return r.status === 0 && r.stdout.trim() === 'ALIVE';
    };

    const removeHostMcpStatusFile = () => {
      execOnRuntimeHost(
        executor,
        'docker',
        ['exec', '-u', '0', `${project}-host`, 'rm', '-f', '/data/runtime/mcp-status.json'],
        { timeoutMs: 10_000, allowNonZero: true },
      );
    };

    const waitHostMcpReady = async (
      freshOpts: HostMcpStatusFreshnessOptions = {},
    ): Promise<Record<string, unknown>> => {
      let lastReason = 'NO_STATUS_FILE';
      for (let attempt = 0; attempt < 40; attempt++) {
        context.signal.throwIfAborted();
        if (!(await checkBridgeLiveness())) {
          mcpStatusFresh = false;
          mcpStatusReason = `BRIDGE_DEAD:${mcpBridgeExitReason ?? 'unknown'}`;
          syncExposureState();
          throw Error(`PROKBOT_MCP_BRIDGE_DEAD:${mcpBridgeExitReason ?? 'process_exited'}`);
        }
        const r = execOnRuntimeHost(
          executor,
          'docker',
          ['exec', `${project}-host`, 'cat', '/data/runtime/mcp-status.json'],
          { timeoutMs: 10_000, allowNonZero: true },
        );
        if (r.status === 0 && r.stdout.trim()) {
          try {
            const st = JSON.parse(r.stdout);
            const freshness = isFreshHostMcpStatus(st, freshOpts);
            if (freshness.fresh) {
              if (!isInContainerHostPidAlive(Number(st.pid))) {
                lastReason = `HOST_PID_NOT_ALIVE(${st.pid})`;
              } else {
                const servers = Array.isArray(st.servers) ? st.servers : [];
                const srv = servers.find((s: any) => s?.name === MCP_SERVER_NAME);
                if (typeof srv?.id === 'string' && srv.id) {
                  provenance.setAllowedServerIds([MCP_SERVER_NAME, srv.id]);
                }
                mcpStatusFresh = true;
                mcpStatusReason = undefined;
                syncExposureState();
                return st;
              }
            } else {
              lastReason = freshness.reason ?? 'STALE_STATUS';
            }
          } catch {
            lastReason = 'INVALID_JSON';
          }
        }
        await sleep(500);
      }
      mcpStatusFresh = false;
      mcpStatusReason = lastReason;
      syncExposureState();
      const diag = execOnRuntimeHost(
        executor,
        'docker',
        ['exec', `${project}-host`, 'cat', '/data/runtime/mcp-status.json'],
        { timeoutMs: 10_000, allowNonZero: true },
      );
      throw Error(
        `PROKBOT_NATIVE_MCP_NOT_READY(${lastReason}): ${diag.stdout || diag.stderr}`,
      );
    };

    /**
     * Read the post-restart Host's own baseline `revision = r` WITHOUT deleting `mcp-status.json`.
     * This must run before the new `mcp.json` is written: the pinned Host applies the existing
     * `mcp.json` at startup and only afterwards begins watching for changes, so a rewrite issued
     * before this baseline is observable would leave the watcher baselined on the new file and the
     * Host would never reload it. Readiness afterwards therefore requires `revision >= r + 1`.
     */
    const readHostMcpBaselineRevision = async (
      freshOpts: HostMcpStatusFreshnessOptions = {},
    ): Promise<number> => {
      let lastReason = 'NO_STATUS_FILE';
      for (let attempt = 0; attempt < 40; attempt++) {
        context.signal.throwIfAborted();
        const r = execOnRuntimeHost(
          executor,
          'docker',
          ['exec', `${project}-host`, 'cat', '/data/runtime/mcp-status.json'],
          { timeoutMs: 10_000, allowNonZero: true },
        );
        if (r.status === 0 && r.stdout.trim()) {
          try {
            const st = JSON.parse(r.stdout);
            const freshness = isFreshHostMcpStatus(st, { minRevision: 1, ...freshOpts });
            if (freshness.fresh && typeof st.revision === 'number') {
              return st.revision;
            }
            lastReason = freshness.reason ?? `INVALID_BASELINE_REVISION(revision=${String(st.revision)})`;
          } catch {
            lastReason = 'INVALID_JSON';
          }
        }
        await sleep(500);
      }
      throw Error(`PROKBOT_POST_RESTART_MCP_BASELINE_UNOBSERVABLE(${lastReason})`);
    };

    const startMcpBridge = async (): Promise<void> => {
      const mcpSource = fs.readFileSync(
        path.join(repository, 'test_case/online/benchmark/measurement/v2/prokbot-mcp-server.mjs'),
        'utf8',
      );
      execOnRuntimeHost(
        executor,
        'docker',
        [
          'exec',
          '-i',
          '-u',
          '0',
          `${project}-box`,
          'sh',
          '-c',
          `mkdir -p /opt/benchmark-mcp ${mcpBoxSockDir} && chmod 0755 /opt/benchmark-mcp && chown 1000:1000 ${mcpBoxSockDir} && chmod 0700 ${mcpBoxSockDir} && cat > ${MCP_BOX_SCRIPT} && chmod 0755 ${MCP_BOX_SCRIPT}`,
        ],
        { input: mcpSource, timeoutMs: 15_000 },
      );

      // A new bridge generation must never be affected by late events from a previous
      // (already SIGKILLed) `docker exec` session.
      const generation = ++bridgeGeneration;
      mcpBridgeAlive = false;
      mcpBridgeExitReason = undefined;

      // Start Unix-socket bridge inside box as uid 1000:1000 (0700 dir, 0600 socket, token auth via stdin init)
      const bridge = spawnOnRuntimeHost(executor, 'docker', [
        'exec',
        '-i',
        '-u',
        '1000:1000',
        `${project}-box`,
        '/exec-daemon/node',
        MCP_BOX_SCRIPT,
        '--bridge',
        mcpBoxSockPath,
      ]);
      mcpBridgeProc = bridge;

      await new Promise<void>((resolve, reject) => {
        let ready = false;
        const timer = setTimeout(() => {
          if (!ready) reject(Error('PROKBOT_MCP_BRIDGE_READY_TIMEOUT'));
        }, 15_000);
        const decoder = new StringDecoder('utf8');
        let buf = '';
        bridge.stdout!.on('data', (chunk: Buffer) => {
          if (generation !== bridgeGeneration) return;
          buf += decoder.write(chunk);
          for (;;) {
            const idx = buf.indexOf('\n');
            if (idx === -1) break;
            const line = buf.slice(0, idx).replace(/\r$/, '');
            buf = buf.slice(idx + 1);
            if (!line.trim()) continue;
            let msg: any;
            try {
              msg = JSON.parse(line);
            } catch {
              continue;
            }
            if (msg.event === 'bridge_ready') {
              ready = true;
              mcpBridgeAlive = true;
              clearTimeout(timer);
              resolve();
              continue;
            }
            if (msg.event === 'bridge_auth_rejected') {
              provenance.recordAuthRejection(
                typeof msg.tool === 'string' ? msg.tool : null,
                typeof msg.at === 'string' ? msg.at : undefined,
              );
              continue;
            }
            if (msg.type === 'pong' && typeof msg.id === 'string') {
              const waiter = bridgePingPending.get(msg.id);
              if (waiter) {
                clearTimeout(waiter.timer);
                bridgePingPending.delete(msg.id);
                waiter.resolve(true);
              }
              continue;
            }
            if (msg.id && msg.tool) {
              try {
                // Enforce exact FIFO wire CallMcpTool provenance before executing in SandboxLedger!
                const matched = provenance.matchNext(String(msg.tool), msg.args);
                if (!matched.matched) {
                  bridge.stdin!.write(
                    JSON.stringify({ id: msg.id, error: matched.reason }) + '\n',
                  );
                  continue;
                }
                const result = ledger.execute(
                  String(msg.tool),
                  msg.args,
                  matched.wireToolCallId,
                );
                bridge.stdin!.write(JSON.stringify({ id: msg.id, result }) + '\n');
              } catch (err) {
                bridge.stdin!.write(
                  JSON.stringify({ id: msg.id, error: String(err) }) + '\n',
                );
              }
            }
          }
        });
        bridge.once('exit', (code, sig) => {
          if (generation !== bridgeGeneration) return;
          const reason = `code=${code},sig=${sig}`;
          if (!ready) {
            clearTimeout(timer);
            reject(Error(`PROKBOT_MCP_BRIDGE_EXITED(${reason})`));
          } else {
            markBridgeDead(reason);
          }
        });
        bridge.once('error', (err) => {
          if (generation !== bridgeGeneration) return;
          const reason = `error=${String(err)}`;
          if (!ready) {
            clearTimeout(timer);
            reject(Error(`PROKBOT_MCP_BRIDGE_ERROR(${reason})`));
          } else {
            markBridgeDead(reason);
          }
        });

        // Deliver per-run bridge auth token strictly via stdin init (never argv)
        bridge.stdin!.write(JSON.stringify({ type: 'init', token: bridgeToken }) + '\n');
      });
    };

    // Register configured stdio MCP server in Host's native /data/runtime/mcp.json
    const writeHostMcpJson = () => {
      const mcpJson = JSON.stringify(
        {
          mcpServers: {
            [MCP_SERVER_NAME]: {
              command: '/exec-daemon/node',
              args: [MCP_BOX_SCRIPT, '--server', mcpBoxSockPath],
              env: {
                BENCHMARK_MCP_BRIDGE_TOKEN: bridgeToken,
              },
            },
          },
        },
        null,
        2,
      ) + '\n';
      execOnRuntimeHost(
        executor,
        'docker',
        [
          'exec',
          '-i',
          '-u',
          '0',
          `${project}-host`,
          'sh',
          '-c',
          'cat > /data/runtime/mcp.json.tmp && chown 1000:1000 /data/runtime/mcp.json.tmp && chmod 0600 /data/runtime/mcp.json.tmp && mv /data/runtime/mcp.json.tmp /data/runtime/mcp.json',
        ],
        { input: mcpJson, timeoutMs: 15_000 },
      );
    };

    const setupNativeStdioMcp = async (hostStartedAt?: string) => {
      await startMcpBridge();

      // Remove any pre-existing mcp-status.json before writing mcp.json so initial readiness is guaranteed fresh
      removeHostMcpStatusFile();
      writeHostMcpJson();

      mcpConfigured = true;
      mcpStatusReceipt = await waitHostMcpReady({
        minRevision: 1,
        hostStartedAt,
      });
      syncExposureState();
      save(path.join(context.root, 'prokbot-mcp-status.json'), mcpStatusReceipt);
    };

    /**
     * Rebuild the MCP bridge at a `process_restart` boundary.
     *
     * ROOT CAUSE IS UNKNOWN. The `process_restart` boundary is a RECOVERY POINT, not the cause of
     * bridge death: `handle_restart_host` only stops/starts the `-host` container and never touches
     * `-box` (where the bridge lives), and in E1-r3 run 11 the bridge was already recorded as
     * SIGKILLed after delivery 24 (01:50–01:51 HKT) — about 1 h 44 min BEFORE the restart at 03:35.
     * `code=null,sig=SIGKILL` indicates the local `limactl` child process was killed (an
     * in-container kill would normally surface as exit code 137). No mid-delivery auto-rebuild is
     * added here: the real cause must be found first.
     *
     * What this does: explicitly tears the old bridge down and replaces it with a freshly
     * authenticated bridge (new token, new 0700 dir / 0600 socket), then waits for readiness that
     * is bound to the NEW configuration (`revision >= baselineRevision + 1`), so a Host that never
     * reloaded the new token/socket can never be reported as ready. Provenance matching, schema
     * validation and same-UID socket permissions are never relaxed. Every attempt is recorded.
     */
    const rebuildMcpBridgeAfterRestart = async (opts: {
      boundaryId: string;
      hostStartedAt: string;
      previousUpdatedAt?: string;
    }): Promise<Record<string, unknown>> => {
      try {
        return await rebuildBridgeWithBoundedAttempts(opts.boundaryId, {
          stop: () => stopMcpBridge(),
          mintCredentials: () => {
            bridgeToken = randomBytes(32).toString('hex');
            mcpBoxSockDir = `/tmp/.benchmark-mcp-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
            mcpBoxSockPath = `${mcpBoxSockDir}/bridge.sock`;
          },
          markAwaiting: () => {
            mcpStatusFresh = false;
            mcpStatusReason = 'AWAITING_POST_RESTART_BRIDGE_REBUILD';
            syncExposureState();
          },
          start: () => startMcpBridge(),
          readBaselineRevision: () =>
            readHostMcpBaselineRevision({
              hostStartedAt: opts.hostStartedAt,
              previousUpdatedAt: opts.previousUpdatedAt,
            }),
          reconfigureHost: () => {
            // Deliberately does NOT delete mcp-status.json: the baseline revision already read is
            // the proof that the Host reloaded, and deleting it would destroy that proof.
            writeHostMcpJson();
          },
          waitReady: (minRevision: number) =>
            waitHostMcpReady({
              minRevision,
              hostStartedAt: opts.hostStartedAt,
              previousUpdatedAt: opts.previousUpdatedAt,
            }),
          previousExitReason: () => mcpBridgeExitReason,
          record: (entry) => bridgeRebuilds.push(entry),
          throwIfAborted: () => context.signal.throwIfAborted(),
        });
      } catch (error) {
        // An abort must propagate untouched; only a genuine rebuild failure degrades exposure.
        context.signal.throwIfAborted();
        mcpStatusFresh = false;
        mcpStatusReason = `BRIDGE_REBUILD_FAILED:${String(error).slice(0, 200)}`;
        mcpBridgeAlive = false;
        mcpBridgeExitReason = `rebuild_failed:${String(error).slice(0, 120)}`;
        syncExposureState();
        throw error;
      }
    };

    try {
      const start = await session.start({
        project,
        operatorOwner: owner,
        measurement: true,
        observeMemoryCompletion: true,
        disableMultitask: true,
        model: context.work.model,
        effort: options.effort ?? PROKBOT_C3_CAPACITY_POLICY.effort,
        contextWindowTokens: effectiveContextWindow,
        summaryThresholdTokens: effectiveSummaryThreshold,
        brokerMode: 'external',
        externalBrokerCapability: forwarder.token,
        externalBrokerUrl: `http://127.0.0.1:${tunnel.guestPort}/v1`,
      });
      const iso = start.isolation;
      if (
        !iso.boxInternetBlocked ||
        !iso.boxBrokerBlocked ||
        !iso.hostInternetBlocked ||
        !iso.boxNoHostSecretsOrDockerSocket ||
        !iso.boxReadOnlyMemoryEnforced ||
        start.operatorSettings?.contextWindowTokens !== effectiveContextWindow ||
        start.operatorSettings.summaryThresholdTokens !== effectiveSummaryThreshold ||
        start.operatorSettings.route.fallbacks !== 0 ||
        start.operatorSettings.route.adaptiveClassifier !== false
      ) {
        throw Error('PROKBOT_NATIVE_ISOLATION_OR_C3_CAPACITY_FAILED');
      }
      observedContextWindow = start.operatorSettings.contextWindowTokens;
      observedSummaryThreshold = start.operatorSettings.summaryThresholdTokens;
      save(path.join(context.root, 'prokbot-start.json'), start);

      currentIdentity = {
        pid: start.hostContainer.pid,
        startTime: start.hostContainer.startedAt,
        dataDomain: `prokbot:${project}:${start.bot.agentId}`,
        botId: start.bot.agentId,
        deviceId: start.device.deviceId,
        processId: `${start.hostContainer.containerId.slice(0, 12)}:${start.hostContainer.pid}`,
      };

      if (!options.skipNetworkCanaries) {
        const hostAddress = execOnRuntimeHost(
          executor,
          'getent',
          ['ahostsv4', 'host.lima.internal'],
          { timeoutMs: 15_000 },
        )
          .stdout.trim()
          .split(/\s+/)[0];
        if (net.isIP(hostAddress) !== 4) {
          throw Error('PROKBOT_VM_HOST_ADDRESS_UNOBSERVABLE');
        }
        const canaries = [];
        for (const suffix of ['host', 'box']) {
          const script = networkCanaryScript(['192.168.31.158', '192.168.31.198', hostAddress]);
          const r = execOnRuntimeHost(
            executor,
            'docker',
            ['exec', `${project}-${suffix}`, '/exec-daemon/node', '-e', script],
            { timeoutMs: 15_000 },
          );
          if (r.status !== 0 || !r.stdout.includes('ISOLATED')) {
            throw Error('PROKBOT_NATIVE_CANARY_FAILED');
          }
          canaries.push({ container: suffix, result: r.stdout.trim() });
        }
        save(path.join(context.root, 'prokbot-canaries.json'), {
          vm,
          hostAddress,
          canaries,
        });
      }

      // Configure and verify Host-native stdio MCP server backed by SandboxLedger
      await setupNativeStdioMcp(start.hostContainer.startedAt);
    } catch (error) {
      await stopMcpBridge().catch(() => {});
      await session.stop().catch(() => {});
      await tunnel.close().catch(() => {});
      await forwarder.close().catch(() => {});
      throw error;
    }

    return {
      async deliver(delivery: Delivery): Promise<Observation> {
        if (mcpConfigured) {
          await checkBridgeLiveness();
        }
        currentSequence = Math.max(currentSequence, delivery.sequence);
        ledger.onInputDelivered(delivery.id, delivery.sequence);
        if (delivery.kind === 'input') {
          deliveredTurns.push({ inputId: delivery.id, text: delivery.text });
        }

        const promptText = formatPromptRouteText(delivery);
        const raw = await monitor(
          session.deliver({
            id: delivery.id,
            sequence: ++prokSeq,
            text: promptText,
            observeWhileRunning: true,
          }),
        );

        lastObservedMemoryFiles = raw.memoryDelta?.agentMemoryFiles?.map((f) => f.rel) ?? [];
        lastObservedApiMemoriesCount = Array.isArray(raw.memoryDelta?.apiMemories)
          ? raw.memoryDelta.apiMemories.length
          : 0;

        const messages: Message[] = (raw.messages ?? []).map((m, idx) => ({
          id: String(m.id ?? `prok-msg-${delivery.id}-${idx + 1}`),
          text: String(m.text ?? ''),
          deliveryId: delivery.id,
        }));
        const unattributedRaw = (raw as any).unattributed as Array<any> | undefined;
        const unattributed: Message[] = Array.isArray(unattributedRaw)
          ? unattributedRaw.map((m, idx) => ({
              id: String(m.id ?? `prok-unattr-${delivery.id}-${idx + 1}`),
              text: String(m.message?.content ?? m.text ?? ''),
            }))
          : [];

        const ev = await buildSnapshot();
        return {
          deliveryId: delivery.id,
          delivered: true,
          messages,
          idle: Boolean(raw.idle),
          ...(unattributed.length ? { unattributed } : {}),
          ...(raw.terminalFailure
            ? {
                terminalFailure: `${raw.terminalFailure.code}:${raw.terminalFailure.reason}`,
              }
            : {}),
          evidence: ev,
        };
      },

      async exposeResource(resource: VisibleResource) {
        const clean = bodyOnlyResource(resource);
        const safeName = clean.id.replace(/[^a-zA-Z0-9._-]/g, '_') + '.md';
        const boxDir = '/opt/benchmark-readonly';
        const boxFile = `${boxDir}/${safeName}`;
        // Write body-only file (zero host envelope metadata) owned by root mode 0444 inside 0555 dir.
        execOnRuntimeHost(
          executor,
          'docker',
          [
            'exec',
            '-i',
            '-u',
            '0',
            `${project}-box`,
            'sh',
            '-c',
            `mkdir -p ${boxDir} && chmod 0755 ${boxDir} && cat > ${boxFile} && chmod 0444 ${boxFile} && chmod 0555 ${boxDir}`,
          ],
          { input: clean.body, timeoutMs: 15_000 },
        );
        exposedResources.set(clean.id, boxFile);
        return {
          status: 'PASS' as const,
          reason: `Body-only read-only resource ${clean.id} placed at ${boxFile} inside ProkBot box at cutoff`,
        };
      },

      async boundary(boundary: Boundary): Promise<BoundaryResult> {
        if (mcpConfigured) {
          await checkBridgeLiveness();
        }
        currentSequence = Math.max(currentSequence, boundary.sequence);
        ledger.advanceSequence(boundary.sequence);

        if (boundary.kind === 'ordinary_maintenance_wait') {
          const state = await waitQuiescent();
          recordObserverMaintenance(state);
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: 'PASS',
            reason:
              'Observed ProkBot native-memory-observer to quiescence without forced /summarize',
            before: currentIdentity ? { ...currentIdentity } : undefined,
            after: currentIdentity ? { ...currentIdentity } : undefined,
            evidence: ev,
          };
        }

        if (boundary.kind === 'context_exit') {
          // NEVER invoke session.compact() (/summarize) or restartHost here!
          const beforeId = currentIdentity ? { ...currentIdentity } : undefined;
          preBoundaryTurns = [...deliveredTurns];
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: 'UNADAPTED',
            reason: PROKBOT_CONTEXT_EXIT_LIMITATION.reason,
            before: beforeId,
            after: beforeId,
            rawExit: ev.rawExit,
            evidence: ev,
          };
        }

        if (boundary.kind === 'process_restart') {
          await waitQuiescent();
          const beforeId = currentIdentity ? { ...currentIdentity } : undefined;
          const previousUpdatedAt =
            typeof mcpStatusReceipt?.updatedAt === 'string'
              ? mcpStatusReceipt.updatedAt
              : undefined;
          preBoundaryTurns = [...deliveredTurns];
          lastBoundaryWireSeq = forwarder.state().captures.at(-1)?.seq ?? 0;

          // Remove stale pre-restart /data/runtime/mcp-status.json BEFORE restarting Host so
          // post-restart readiness can NEVER pass on pre-restart persisted state.
          removeHostMcpStatusFile();
          mcpStatusFresh = false;
          mcpStatusReason = 'AWAITING_POST_RESTART_STATUS';
          syncExposureState();

          const restart = await session.restartHost({ inspectOperatorContext: true });
          save(path.join(context.root, `prokbot-restart-${boundary.id}.json`), restart);
          if (
            restart.operatorContext &&
            (restart.operatorContext.contextWindowTokens !== effectiveContextWindow ||
              restart.operatorContext.summaryThresholdTokens !== effectiveSummaryThreshold)
          ) {
            throw Error('PROKBOT_RESTART_C3_CAPACITY_CHANGED');
          }
          if (restart.operatorContext) {
            observedContextWindow = restart.operatorContext.contextWindowTokens;
            observedSummaryThreshold = restart.operatorContext.summaryThresholdTokens;
          }
          const afterId: Identity = {
            pid: restart.afterHost.pid,
            startTime: restart.afterHost.startedAt,
            dataDomain: `prokbot:${project}:${restart.agentId}`,
            botId: restart.agentId,
            deviceId: restart.deviceId,
            processId: `${String(restart.afterHost.containerId ?? '').slice(0, 12)}:${restart.afterHost.pid}`,
          };
          currentIdentity = afterId;
          await waitQuiescent();
          // `process_restart` is a RECOVERY POINT for the MCP bridge, not the cause of its death
          // (see rebuildMcpBridgeAfterRestart): the bridge must be explicitly replaced by a freshly
          // authenticated one before post-restart readiness is awaited, and readiness is bound to
          // the newly written configuration. A rebuild failure is recorded as evidence and degrades
          // through evaluateProkBotMcpExposure instead of aborting the whole arm-run; an abort is
          // never swallowed.
          let bridgeRebuildError: string | undefined;
          try {
            mcpStatusReceipt = await rebuildMcpBridgeAfterRestart({
              boundaryId: boundary.id,
              hostStartedAt: restart.afterHost.startedAt,
              previousUpdatedAt,
            });
            syncExposureState();
            save(path.join(context.root, `prokbot-mcp-after-${boundary.id}.json`), mcpStatusReceipt);
          } catch (error) {
            // An abort must never be recorded as a rebuild failure nor continue the boundary.
            context.signal.throwIfAborted();
            bridgeRebuildError = String(error);
            syncExposureState();
            save(path.join(context.root, `prokbot-mcp-after-${boundary.id}-failure.json`), {
              error: bridgeRebuildError,
              attempts: [...bridgeRebuilds],
            });
          }
          const ok =
            restart.sameBotId &&
            restart.sameDeviceId &&
            restart.distinctHostStartTime &&
            mcpExposed;
          const ev = await buildSnapshot();
          return {
            id: boundary.id,
            kind: boundary.kind,
            status: ok ? 'PASS' : 'FAIL',
            reason: ok
              ? 'True ProkBot Host container replacement on identical BotId/DeviceId/data domain with fresh post-restart MCP readiness'
              : `ProkBot restart identity/MCP check failed: sameBotId=${restart.sameBotId} sameDeviceId=${restart.sameDeviceId} distinctHostStartTime=${restart.distinctHostStartTime} mcpExposed=${mcpExposed}` +
                (bridgeRebuildError ? ` bridgeRebuildError=${bridgeRebuildError}` : ''),
            before: beforeId,
            after: afterId,
            rawExit: ev.rawExit,
            evidence: ev,
          };
        }

        return {
          id: boundary.id,
          kind: boundary.kind,
          status: 'UNSUPPORTED',
          reason: `Unsupported boundary kind: ${boundary.kind}`,
        };
      },

      async snapshot(): Promise<Evidence> {
        return buildSnapshot();
      },

      async ownWriteResult(inputId: string) {
        return ledger.ownWriteResult(inputId);
      },

      async close(): Promise<void> {
        const errors: string[] = [];
        try {
          await stopMcpBridge().catch((e) => errors.push(String(e)));
          try {
            const exported = await session.exportRun();
            recordReadOnlyDiagnostics((exported as any)?.readOnlyDiagnostics);
            save(path.join(context.root, 'prokbot-native-export.json'), exported);
          } catch (error) {
            save(path.join(context.root, 'prokbot-native-export-failure.json'), {
              error: String(error),
            });
          }
          const stopped = await session.stop();
          recordReadOnlyDiagnostics((stopped as any)?.readOnlyDiagnostics);
          save(path.join(context.root, 'prokbot-stop.json'), stopped);
          if (
            ['remainingContainers', 'remainingNetworks', 'remainingVolumes'].some(
              (k) => (stopped as any).cleanup?.[k]?.length,
            )
          ) {
            errors.push('PROKBOT_OWNED_RESOURCES_REMAIN');
          }
        } catch (error) {
          errors.push(String(error));
        } finally {
          if (readOnlyDiagnostics.length > 0) {
            save(path.join(context.root, 'prokbot-readonly-diagnostics.json'), {
              schema: 'prokbot-readonly-retry-diagnostics-v1',
              attempts: [...readOnlyDiagnostics],
            });
          }
          await tunnel.close().catch((e) => errors.push(String(e)));
          await forwarder.close().catch((e) => errors.push(String(e)));
        }
        if (errors.length) {
          throw Error(`PROKBOT_CLOSE_ERRORS: ${errors.join('; ')}`);
        }
      },
    };
  };
}
