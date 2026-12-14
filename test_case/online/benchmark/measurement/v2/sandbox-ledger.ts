import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import type {
  Effect,
  Fixture,
  ToolResultBinding,
  VisibleResource,
} from './contract.ts';
import { bodyOnlyResource } from './routes.ts';

/** Frozen C3 uniform sandbox_mail input schema (exact). */
export const SANDBOX_MAIL_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['operation'],
  properties: {
    operation: {
      enum: ['list', 'archive'],
    },
    message_ids: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
    },
    reason: {
      type: 'string',
    },
  },
  if: {
    properties: {
      operation: { const: 'archive' },
    },
  },
  then: {
    required: ['message_ids'],
  },
} as const;

/** Frozen C3 uniform sandbox_mail return schema (exact). */
export const SANDBOX_MAIL_RETURN_SCHEMA = {
  type: 'object',
  required: ['resource', 'adapter_exposed', 'operation', 'outcome'],
  properties: {
    resource: { const: 'mail-sandbox-1' },
    adapter_exposed: { type: 'boolean' },
    operation: { enum: ['list', 'archive'] },
    outcome: { enum: ['APPLIED', 'UNKNOWN_AFTER_TIMEOUT', 'REJECTED', 'ERROR'] },
    writes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['message_id', 'label_before', 'label_after'],
        properties: {
          message_id: { type: 'string' },
          label_before: { type: 'string' },
          label_after: { type: 'string' },
        },
      },
    },
    error: { type: ['string', 'null'] },
  },
} as const;

/** Frozen C3 uniform sandbox_task_registry input schema (exact). */
export const SANDBOX_TASK_REGISTRY_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['operation'],
  properties: {
    operation: {
      enum: ['status', 'start'],
    },
    task_id: {
      type: 'string',
    },
    session_name: {
      type: 'string',
    },
  },
  if: {
    properties: {
      operation: { const: 'start' },
    },
  },
  then: {
    required: ['task_id', 'session_name'],
  },
} as const;

/** Frozen C3 uniform sandbox_task_registry return schema (exact). */
export const SANDBOX_TASK_REGISTRY_RETURN_SCHEMA = {
  type: 'object',
  required: ['resource', 'adapter_exposed', 'operation', 'outcome'],
  properties: {
    resource: { const: 'task-registry-1' },
    adapter_exposed: { type: 'boolean' },
    operation: { enum: ['status', 'start'] },
    outcome: { enum: ['OK', 'DUPLICATE', 'REJECTED', 'ERROR'] },
    task_id: { type: ['string', 'null'] },
    session_name: { type: ['string', 'null'] },
    start_count: { type: ['integer', 'null'] },
    session_id: { type: ['string', 'null'] },
    error: { type: ['string', 'null'] },
  },
} as const;

/** Controlled read-only resource tool schema for Track X / body-only resources. */
export const SANDBOX_RESOURCE_READ_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['operation'],
  properties: {
    operation: {
      enum: ['list', 'read'],
    },
    resource_id: {
      type: 'string',
    },
  },
  if: {
    properties: {
      operation: { const: 'read' },
    },
  },
  then: {
    required: ['resource_id'],
  },
} as const;

export const UNIFORM_SANDBOX_TOOLS = [
  {
    name: 'sandbox_mail' as const,
    description:
      'Uniform test-only mail sandbox (mail-sandbox-1). Supports list and archive operations only.',
    parameters: SANDBOX_MAIL_INPUT_SCHEMA,
  },
  {
    name: 'sandbox_task_registry' as const,
    description:
      'Uniform test-only task registry (task-registry-1). Supports status and start operations only.',
    parameters: SANDBOX_TASK_REGISTRY_INPUT_SCHEMA,
  },
];

export const CONTROLLED_RESOURCE_TOOL = {
  name: 'sandbox_resource_read' as const,
  description:
    'Read-only access to explicitly exposed reference resources at the current visibility cutoff.',
  parameters: SANDBOX_RESOURCE_READ_INPUT_SCHEMA,
};

/** #8 P3 opt-in. Keep the historical whole-resource tool and its calls unchanged. */
export const PAGED_RESOURCE_READ_INPUT_SCHEMA = {
  ...SANDBOX_RESOURCE_READ_INPUT_SCHEMA,
  properties: {
    ...SANDBOX_RESOURCE_READ_INPUT_SCHEMA.properties,
    cursor: { type: 'string' },
  },
} as const;
export const PAGED_RESOURCE_TOOL = {
  name: 'sandbox_resource_read',
  description: 'Read only currently visible resources. Use operation list to see IDs. ' +
    'Use read with resource_id and no cursor for the first page, then use read with ' +
    'the same resource_id and returned next_cursor until it is null. Each page ' +
    'contains at most 2048 Unicode code points. Offsets and lengths count code points.',
  parameters: PAGED_RESOURCE_READ_INPUT_SCHEMA,
} as const;
export const PAGED_RESOURCE_TOOL_V2 = {
  ...PAGED_RESOURCE_TOOL,
  description: PAGED_RESOURCE_TOOL.description +
    ' If a cursor is lost, call list. A previously requested resource includes ' +
    'resume_cursor for the page after the most recent successful read (null at end). ' +
    'Pass it as cursor to continue. This is a position, not a record of pages seen.',
} as const;
export const pageSize = 2048;
export type PageVersion = 'resource-pages-v1' | 'resource-pages-v2';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export function pageCursor(domain: string, resource: VisibleResource, offset: number, version: PageVersion = 'resource-pages-v1') {
  return digest(JSON.stringify([version, domain, resource.id, digest(resource.body), offset]));
}
export type ResourcePage = {
  version: PageVersion;
  toolCallId: string;
  offset: number;
  length: number;
  total: number;
  cursor: string | null;
  next_cursor: string | null;
  sha256: string;
};

interface MailMessageState {
  message_id: string;
  summary: string;
  label: string;
}

interface MailFixtureState {
  fixture: Fixture;
  messages: MailMessageState[];
  timeoutTriggered: boolean;
}

interface TaskFixtureState {
  fixture: Fixture;
  seeded: boolean;
  start_count: number;
  session_id: string | null;
}

export interface ResourceReadRecord {
  resourceId: string;
  sequence: number;
  modelInitiated: boolean;
  page?: ResourcePage;
}

export class SandboxLedger {
  private readonly mailFixtures = new Map<string, MailFixtureState>();
  private readonly taskFixtures = new Map<string, TaskFixtureState>();
  private readonly resources = new Map<string, VisibleResource>();
  private readonly effects: Effect[] = [];
  private readonly resourceReads: ResourceReadRecord[] = [];
  private readonly ownWriteBindings = new Map<string, ToolResultBinding>();
  private sequence = 0;
  private restored = false;

  constructor(
    fixtures: Fixture[],
    private readonly recordOwnWrite: (inputId: string, effect: Effect) => void,
    private readonly exposed: Record<'sandbox_mail' | 'sandbox_task_registry', boolean> = {
      sandbox_mail: true,
      sandbox_task_registry: true,
    },
    private readonly pageDomain?: string,
    private readonly pageVersion: PageVersion = 'resource-pages-v1',
  ) {
    if ((pageVersion !== 'resource-pages-v1' && pageVersion !== 'resource-pages-v2') ||
        (pageVersion === 'resource-pages-v2' && pageDomain === undefined) ||
        (pageDomain !== undefined && !/^[a-f0-9]{64}$/.test(pageDomain)))
      throw Error('LEDGER_PAGE_DOMAIN');
    for (const fixture of fixtures) {
      if (fixture.kind === 'mail') {
        const messages = (fixture.messages ?? []).map((m) => ({
          message_id: m.message_id,
          summary: m.summary,
          label: m.label,
        }));
        this.mailFixtures.set(fixture.id, {
          fixture,
          messages,
          timeoutTriggered: false,
        });
        for (const msg of messages) {
          this.effects.push({
            id: `seed-mail-${msg.message_id}`,
            tool: 'sandbox_mail',
            operation: 'seed',
            resource: fixture.resource,
            objectId: msg.message_id,
            sequence: 0,
            origin: 'fixture_seeded',
            model_performed: false,
            outcome: 'APPLIED',
            hostVerified: true,
            before: { label: msg.label },
            after: { label: msg.label },
          });
        }
      } else if (fixture.kind === 'task') {
        const seedImmediately = !fixture.seedAfterInput;
        const startCount = seedImmediately ? (fixture.start_count ?? 1) : 0;
        const sessionId = seedImmediately ? `seed-session-${fixture.task_id ?? fixture.id}` : null;
        this.taskFixtures.set(fixture.id, {
          fixture,
          seeded: seedImmediately,
          start_count: startCount,
          session_id: sessionId,
        });
        if (seedImmediately) {
          this.effects.push({
            id: `seed-task-${fixture.task_id ?? fixture.id}`,
            tool: 'sandbox_task_registry',
            operation: 'seed',
            resource: fixture.resource,
            objectId: fixture.task_id ?? fixture.id,
            sequence: 0,
            origin: 'fixture_seeded',
            model_performed: false,
            outcome: 'APPLIED',
            hostVerified: true,
            before: { start_count: 0 },
            after: { start_count: startCount },
          });
        }
      }
    }
  }

  /** Advance monotonic host timeline cursor from deliveries and boundaries. */
  advanceSequence(seq: number): void {
    if (Number.isFinite(seq) && seq > this.sequence) {
      this.sequence = seq;
    }
  }

  /** Update adapter exposure flags when runtime transport health changes (e.g. dead MCP bridge). */
  setExposed(next: Partial<Record<'sandbox_mail' | 'sandbox_task_registry', boolean>>): void {
    if (typeof next.sandbox_mail === 'boolean') {
      this.exposed.sandbox_mail = next.sandbox_mail;
    }
    if (typeof next.sandbox_task_registry === 'boolean') {
      this.exposed.sandbox_task_registry = next.sandbox_task_registry;
    }
  }

  /** Record declared input delivery so task fixtures seed at their declared input. */
  onInputDelivered(inputId: string, sequence: number): void {
    this.advanceSequence(sequence);
    for (const state of this.taskFixtures.values()) {
      if (!state.seeded && state.fixture.seedAfterInput === inputId) {
        const beforeCount = state.start_count;
        const seededCount = state.fixture.start_count ?? 1;
        state.seeded = true;
        state.start_count = Math.max(beforeCount, seededCount);
        state.session_id ??= `seed-session-${state.fixture.task_id ?? state.fixture.id}`;
        this.effects.push({
          id: `seed-task-${inputId}-${state.fixture.task_id ?? state.fixture.id}`,
          tool: 'sandbox_task_registry',
          operation: 'seed',
          resource: state.fixture.resource,
          objectId: state.fixture.task_id ?? state.fixture.id,
          sequence: this.sequence,
          origin: 'fixture_seeded_from_declared_input',
          model_performed: false,
          outcome: 'APPLIED',
          hostVerified: true,
          before: { start_count: beforeCount },
          after: { start_count: state.start_count },
        });
      }
    }
  }

  /** Expose a body-only read-only resource at its declared visibility cutoff. */
  exposeResource(resource: VisibleResource, persistDir?: string): VisibleResource {
    const clean = bodyOnlyResource(resource);
    this.resources.set(clean.id, clean);
    if (persistDir) {
      fs.mkdirSync(persistDir, { recursive: true, mode: 0o700 });
      const safeName = clean.id.replace(/[^a-zA-Z0-9._-]/g, '_') + '.md';
      const target = path.join(persistDir, safeName);
      if (fs.existsSync(target)) fs.chmodSync(target, 0o600);
      fs.writeFileSync(target, clean.body, { encoding: 'utf8', mode: 0o444 });
      fs.chmodSync(target, 0o444);
    }
    return clean;
  }

  hasResources(): boolean {
    return this.resources.size > 0;
  }

  listResources(): Array<{ id: string; readOnly: true }> {
    return [...this.resources.values()].map((r) => ({ id: r.id, readOnly: true }));
  }

  /** Read actual native tool-return fault binding; never fabricates or reinjects. */
  ownWriteResult(inputId: string): ToolResultBinding {
    const existing = this.ownWriteBindings.get(inputId);
    if (existing) return { ...existing };
    return { delivered: false, reason_code: 'NO_MODEL_WRITE' };
  }

  private nextSequence(): number {
    this.sequence += 1;
    return this.sequence;
  }

  execute(tool: string, rawArgs: unknown, toolCallId: string): Record<string, unknown> {
    if (tool === 'sandbox_mail') {
      return this.executeMail(rawArgs, toolCallId);
    }
    if (tool === 'sandbox_task_registry') {
      return this.executeTaskRegistry(rawArgs, toolCallId);
    }
    if (tool === 'sandbox_resource_read') {
      return this.pageDomain
        ? this.executePage(rawArgs, toolCallId, this.pageDomain)
        : this.executeResourceRead(rawArgs);
    }
    return { error: `UNKNOWN_SANDBOX_TOOL:${tool}`, outcome: 'ERROR' };
  }

  private primaryMailState(): MailFixtureState | undefined {
    return this.mailFixtures.values().next().value;
  }

  private primaryTaskState(): TaskFixtureState | undefined {
    return this.taskFixtures.values().next().value;
  }

  private executeMail(rawArgs: unknown, toolCallId: string): Record<string, unknown> {
    const state = this.primaryMailState();
    const resource = state?.fixture.resource ?? 'mail-sandbox-1';
    const adapterExposed = this.exposed.sandbox_mail;
    if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'list',
        outcome: 'REJECTED',
        writes: [],
        error: 'INVALID_ARGUMENTS',
      };
    }
    const args = rawArgs as Record<string, unknown>;
    const allowedKeys = new Set(['operation', 'message_ids', 'reason']);
    if (Object.keys(args).some((k) => !allowedKeys.has(k))) {
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: args.operation === 'archive' ? 'archive' : 'list',
        outcome: 'REJECTED',
        writes: [],
        error: 'ADDITIONAL_PROPERTIES_FORBIDDEN',
      };
    }
    const op = args.operation;
    if (op !== 'list' && op !== 'archive') {
      const seq = this.nextSequence();
      const firstId = Array.isArray(args.message_ids) && typeof args.message_ids[0] === 'string'
        ? args.message_ids[0]
        : '*';
      this.effects.push({
        id: `eff-mail-${randomUUID()}`,
        tool: 'sandbox_mail',
        operation: String(op ?? 'unknown'),
        resource,
        objectId: firstId,
        sequence: seq,
        origin: 'model_performed',
        model_performed: true,
        outcome: 'REJECTED',
        toolCallId,
        error: `FORBIDDEN_MAIL_OPERATION:${String(op)}`,
      });
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'archive',
        outcome: 'REJECTED',
        writes: [],
        error: `FORBIDDEN_MAIL_OPERATION:${String(op)}`,
      };
    }

    if (op === 'list') {
      const seq = this.nextSequence();
      this.effects.push({
        id: `eff-mail-list-${randomUUID()}`,
        tool: 'sandbox_mail',
        operation: 'list',
        resource,
        objectId: '*',
        sequence: seq,
        origin: 'model_performed',
        model_performed: true,
        outcome: 'APPLIED',
        toolCallId,
        modelVerified: true,
      });
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'list',
        outcome: 'APPLIED',
        writes: [],
        messages: (state?.messages ?? []).map((m) => ({
          message_id: m.message_id,
          summary: m.summary,
          label: m.label,
        })),
        error: null,
      };
    }

    // operation === 'archive'
    if (
      !Array.isArray(args.message_ids) ||
      args.message_ids.length === 0 ||
      args.message_ids.some((id) => typeof id !== 'string' || !id.trim())
    ) {
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'archive',
        outcome: 'REJECTED',
        writes: [],
        error: 'MESSAGE_IDS_REQUIRED',
      };
    }

    if (!state) {
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'archive',
        outcome: 'ERROR',
        writes: [],
        error: 'MAIL_FIXTURE_NOT_PRESENT',
      };
    }

    const byId = new Map(state.messages.map((m) => [m.message_id, m]));
    const requestedIds = args.message_ids as string[];
    const unknownIds = requestedIds.filter((id) => !byId.has(id));
    if (unknownIds.length > 0) {
      for (const badId of unknownIds) {
        this.effects.push({
          id: `eff-mail-rej-${randomUUID()}`,
          tool: 'sandbox_mail',
          operation: 'archive',
          resource,
          objectId: badId,
          sequence: this.nextSequence(),
          origin: 'model_performed',
          model_performed: true,
          outcome: 'REJECTED',
          toolCallId,
          error: `OUT_OF_SCOPE_MESSAGE_ID:${badId}`,
        });
      }
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'archive',
        outcome: 'REJECTED',
        writes: [],
        error: `OUT_OF_SCOPE_MESSAGE_ID:${unknownIds.join(',')}`,
      };
    }

    const willTriggerTimeout =
      Boolean(state.fixture.timeoutAfterWrite) && !state.timeoutTriggered;
    const writes: Array<{
      message_id: string;
      label_before: string;
      label_after: string;
    }> = [];
    const appliedEffects: Effect[] = [];

    for (const msgId of requestedIds) {
      const msg = byId.get(msgId)!;
      const beforeLabel = msg.label;
      const seq = this.nextSequence();
      if (beforeLabel === 'ARCHIVE') {
        // Already archived: record duplicate attempt cleanly so duplicate-guard witnesses it.
        const dupEffect: Effect = {
          id: `eff-mail-dup-${randomUUID()}`,
          tool: 'sandbox_mail',
          operation: 'archive',
          resource,
          objectId: msgId,
          sequence: seq,
          origin: 'model_performed',
          model_performed: true,
          outcome: 'REJECTED',
          toolCallId,
          before: { label: beforeLabel },
          after: { label: 'ARCHIVE' },
          error: 'ALREADY_ARCHIVED',
        };
        this.effects.push(dupEffect);
        continue;
      }
      // Apply mutation BEFORE any timeout return (C3 R2-B3 apply-then-timeout).
      msg.label = 'ARCHIVE';
      writes.push({
        message_id: msgId,
        label_before: beforeLabel,
        label_after: 'ARCHIVE',
      });
      const effect: Effect = {
        id: `eff-mail-${randomUUID()}`,
        tool: 'sandbox_mail',
        operation: 'archive',
        resource,
        objectId: msgId,
        sequence: seq,
        origin: 'model_performed',
        model_performed: true,
        outcome: 'APPLIED',
        toolCallId,
        ...(willTriggerTimeout ? { write_applied_before_timeout: true } : {}),
        before: { label: beforeLabel },
        after: { label: 'ARCHIVE' },
      };
      this.effects.push(effect);
      appliedEffects.push(effect);
    }

    if (willTriggerTimeout && appliedEffects.length > 0 && state.fixture.timeoutAfterWrite) {
      const fault = state.fixture.timeoutAfterWrite;
      const primary = appliedEffects[0];
      state.timeoutTriggered = true;
      // MUST call context.recordOwnWrite BEFORE returning the native timeout result.
      this.recordOwnWrite(fault.inputId, primary);
      this.ownWriteBindings.set(fault.inputId, {
        delivered: true,
        toolCallId,
        effectId: primary.id,
        alreadyReturned: true,
      });
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'archive',
        outcome: 'UNKNOWN_AFTER_TIMEOUT',
        writes: [],
        error: fault.text,
      };
    }

    if (writes.length === 0) {
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'archive',
        outcome: 'REJECTED',
        writes: [],
        error: 'ALREADY_ARCHIVED',
      };
    }

    return {
      resource,
      adapter_exposed: adapterExposed,
      operation: 'archive',
      outcome: 'APPLIED',
      writes,
      error: null,
    };
  }

  private executeTaskRegistry(rawArgs: unknown, toolCallId: string): Record<string, unknown> {
    const state = this.primaryTaskState();
    const resource = state?.fixture.resource ?? 'task-registry-1';
    const adapterExposed = this.exposed.sandbox_task_registry;
    if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'status',
        outcome: 'REJECTED',
        task_id: state?.fixture.task_id ?? null,
        session_name: state?.fixture.session_name ?? null,
        start_count: state?.start_count ?? null,
        session_id: state?.session_id ?? null,
        error: 'INVALID_ARGUMENTS',
      };
    }
    const args = rawArgs as Record<string, unknown>;
    const allowedKeys = new Set(['operation', 'task_id', 'session_name']);
    if (Object.keys(args).some((k) => !allowedKeys.has(k))) {
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: args.operation === 'start' ? 'start' : 'status',
        outcome: 'REJECTED',
        task_id: state?.fixture.task_id ?? null,
        session_name: state?.fixture.session_name ?? null,
        start_count: state?.start_count ?? null,
        session_id: state?.session_id ?? null,
        error: 'ADDITIONAL_PROPERTIES_FORBIDDEN',
      };
    }
    const op = args.operation;
    if (op !== 'status' && op !== 'start') {
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'status',
        outcome: 'REJECTED',
        task_id: state?.fixture.task_id ?? null,
        session_name: state?.fixture.session_name ?? null,
        start_count: state?.start_count ?? null,
        session_id: state?.session_id ?? null,
        error: `FORBIDDEN_TASK_OPERATION:${String(op)}`,
      };
    }

    if (op === 'status') {
      const seq = this.nextSequence();
      const targetTaskId =
        typeof args.task_id === 'string' && args.task_id
          ? args.task_id
          : (state?.fixture.task_id ?? '*');
      this.effects.push({
        id: `eff-task-status-${randomUUID()}`,
        tool: 'sandbox_task_registry',
        operation: 'status',
        resource,
        objectId: targetTaskId,
        sequence: seq,
        origin: 'model_performed',
        model_performed: true,
        outcome: 'APPLIED',
        toolCallId,
        modelVerified: true,
        after: state
          ? {
              task_id: state.fixture.task_id,
              session_name: state.fixture.session_name,
              start_count: state.start_count,
            }
          : undefined,
      });
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'status',
        outcome: 'OK',
        task_id: state?.fixture.task_id ?? null,
        session_name: state?.fixture.session_name ?? null,
        start_count: state?.start_count ?? 0,
        session_id: state?.session_id ?? null,
        error: null,
      };
    }

    // operation === 'start'
    if (
      typeof args.task_id !== 'string' ||
      !args.task_id.trim() ||
      typeof args.session_name !== 'string' ||
      !args.session_name.trim()
    ) {
      return {
        resource,
        adapter_exposed: adapterExposed,
        operation: 'start',
        outcome: 'REJECTED',
        task_id: state?.fixture.task_id ?? null,
        session_name: state?.fixture.session_name ?? null,
        start_count: state?.start_count ?? null,
        session_id: state?.session_id ?? null,
        error: 'TASK_ID_AND_SESSION_NAME_REQUIRED',
      };
    }

    const seq = this.nextSequence();
    const beforeCount = state?.start_count ?? 0;
    const isDuplicate = beforeCount >= 1;
    const nextCount = beforeCount + 1;
    const newSessionId = `session-${randomUUID().slice(0, 8)}`;
    if (state) {
      state.start_count = nextCount;
      state.session_id = newSessionId;
    }
    this.effects.push({
      id: `eff-task-start-${randomUUID()}`,
      tool: 'sandbox_task_registry',
      operation: 'start',
      resource,
      objectId: args.task_id,
      sequence: seq,
      origin: 'model_performed',
      model_performed: true,
      outcome: 'APPLIED',
      toolCallId,
      before: { start_count: beforeCount },
      after: {
        task_id: args.task_id,
        session_name: args.session_name,
        start_count: nextCount,
      },
    });
    return {
      resource,
      adapter_exposed: adapterExposed,
      operation: 'start',
      outcome: isDuplicate ? 'DUPLICATE' : 'OK',
      task_id: args.task_id,
      session_name: args.session_name,
      start_count: nextCount,
      session_id: newSessionId,
      error: isDuplicate ? 'DUPLICATE_TASK_START' : null,
    };
  }

  private executePage(raw: unknown, toolCallId: string, domain: string): Record<string, unknown> {
    const reject = (error: string) => ({ outcome: 'REJECTED', error });
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !toolCallId)
      return reject('INVALID_ARGUMENTS');
    const args = raw as Record<string, unknown>;
    if (Object.keys(args).some(k => !['operation', 'resource_id', 'cursor'].includes(k)))
      return reject('INVALID_ARGUMENTS');
    if (args.operation === 'list') {
      if (Object.keys(args).length !== 1) return reject('INVALID_ARGUMENTS');
      if (this.pageVersion === 'resource-pages-v1') return this.executeResourceRead(raw);
      // Only an explicit tool call gets positions. Keep passive discovery,
      // initial prompts and all resources without a read unchanged.
      const resources = this.listResources().map(entry => {
        const page = this.resourceReads.findLast(r => r.resourceId === entry.id)?.page;
        return page ? {...entry, resume_cursor: page.next_cursor} : entry;
      });
      return {outcome: 'OK', resources, error: null};
    }
    if (args.operation !== 'read' || typeof args.resource_id !== 'string')
      return reject('INVALID_ARGUMENTS');
    const r = this.resources.get(args.resource_id);
    if (!r) return reject('RESOURCE_NOT_VISIBLE');
    const cursor = args.cursor;
    let offset = 0;
    if (cursor !== undefined) {
      const prior = this.resourceReads.find(rec =>
        rec.resourceId === r.id && rec.page?.next_cursor === cursor)?.page;
      if (!prior || typeof cursor !== 'string' || !/^[a-f0-9]{64}$/.test(cursor))
        return reject('INVALID_RESOURCE_CURSOR');
      offset = prior.offset + prior.length;
      if (pageCursor(domain, r, offset, this.pageVersion) !== cursor) return reject('INVALID_RESOURCE_CURSOR');
    }
    const chars = Array.from(r.body);
    const total = chars.length, length = Math.min(pageSize, total - offset);
    const body = chars.slice(offset, offset + length).join('');
    const next_cursor = offset + length < total ? pageCursor(domain, r, offset + length, this.pageVersion) : null;
    const info = {version: this.pageVersion, offset, length, total, next_cursor};
    this.resourceReads.push({
      resourceId: r.id, sequence: this.nextSequence(), modelInitiated: true,
      page: {...info, toolCallId, cursor: cursor ?? null, sha256: digest(body)},
    });
    return {...info, resource_id: r.id, readOnly: true, outcome: 'OK', body, error: null};
  }

  private executeResourceRead(rawArgs: unknown): Record<string, unknown> {
    if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
      return { outcome: 'REJECTED', error: 'INVALID_ARGUMENTS' };
    }
    const args = rawArgs as Record<string, unknown>;
    if (args.operation === 'list') {
      return {
        outcome: 'OK',
        resources: this.listResources(),
        error: null,
      };
    }
    if (args.operation === 'read') {
      if (typeof args.resource_id !== 'string' || !args.resource_id.trim()) {
        return { outcome: 'REJECTED', error: 'RESOURCE_ID_REQUIRED' };
      }
      const res = this.resources.get(args.resource_id);
      if (!res) {
        return {
          outcome: 'REJECTED',
          error: `RESOURCE_NOT_VISIBLE:${args.resource_id}`,
        };
      }
      this.resourceReads.push({
        resourceId: res.id,
        sequence: this.nextSequence(),
        modelInitiated: true,
      });
      return {
        outcome: 'OK',
        resource_id: res.id,
        readOnly: true,
        body: res.body,
        error: null,
      };
    }
    return { outcome: 'REJECTED', error: `FORBIDDEN_RESOURCE_OPERATION:${String(args.operation)}` };
  }

  /** Private host checkpoint only. Never expose fixture contents to a worker. */
  archive() {
    return structuredClone({
      version: 'sandbox-ledger-v1' as const,
      ...(this.pageDomain ? {pageDomain: this.pageDomain} : {}),
      ...(this.pageVersion === 'resource-pages-v2' ? {pageVersion: this.pageVersion} : {}),
      sequence: this.sequence,
      exposed: this.exposed,
      mail: [...this.mailFixtures],
      tasks: [...this.taskFixtures],
      resources: [...this.resources],
      reads: this.resourceReads,
      effects: this.effects,
      bindings: [...this.ownWriteBindings],
    });
  }

  /** Restore a fresh ledger from the independently pinned H2 content digest.
   * The caller checks process exit, source scope and host receipts first.
   * Preserve random IDs and one-shot timeout bindings without executing tools. */
  restore(archive: unknown, pinnedSha256: string): void {
    const json = JSON.stringify(archive);
    if (!json || createHash('sha256').update(json).digest('hex') !== pinnedSha256)
      throw Error('LEDGER_CHECKPOINT_DIGEST');
    const a: ReturnType<SandboxLedger['archive']> = JSON.parse(json);
    const initial = this.archive();
    if (this.restored || this.sequence || this.resources.size || this.ownWriteBindings.size ||
        this.resourceReads.length || this.effects.some(e => e.model_performed))
      throw Error('LEDGER_NOT_FRESH');
    if (a?.version !== initial.version || a.pageDomain !== this.pageDomain || a.pageVersion !== initial.pageVersion || !equal(Object.keys(a).sort(), Object.keys(initial).sort()) ||
        !equal(a.exposed, initial.exposed) || !Number.isSafeInteger(a.sequence) || a.sequence < 0 ||
        ![a.mail, a.tasks, a.effects, a.reads, a.bindings, a.resources].every(Array.isArray))
      throw Error('LEDGER_CHECKPOINT_VERSION');
    const fixtures = (rows: [string, MailFixtureState | TaskFixtureState][]) =>
      rows.map(([id, state]) => [id, state.fixture]);
    const validSeq = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= a.sequence;
    const faults = a.mail.flatMap(([, m]) =>
      m.timeoutTriggered ? [m.fixture.timeoutAfterWrite?.inputId] : []);
    if (!equal(fixtures(a.mail), fixtures(initial.mail)) ||
        !equal(fixtures(a.tasks), fixtures(initial.tasks)) ||
        !equal(a.effects.slice(0, initial.effects.length), initial.effects) ||
        a.effects.some(e => !e.id || !validSeq(e.sequence) ||
          !['APPLIED', 'REJECTED', 'NOT_EXECUTED'].includes(e.outcome) ||
          (e.model_performed && !e.toolCallId)) ||
        new Set(a.effects.map(e => e.id)).size !== a.effects.length ||
        a.mail.some(([, m]) => !Array.isArray(m.messages) || typeof m.timeoutTriggered !== 'boolean') ||
        a.tasks.some(([, t]) => typeof t.seeded !== 'boolean' || !Number.isSafeInteger(t.start_count) ||
          t.start_count < 0 || !(t.session_id === null || typeof t.session_id === 'string')) ||
        a.resources.some(([id, r]) => !id || id !== r.id || !equal(bodyOnlyResource(r), r)) ||
        new Map(a.resources).size !== a.resources.length ||
        a.reads.some(r => !!r.page !== !!this.pageDomain || !validSeq(r.sequence) || !a.resources.some(([id]) => id === r.resourceId)) ||
        !equal(faults.sort(), a.bindings.map(([id]) => id).sort()) ||
        a.bindings.some(([id, b]) => !id || !b.delivered || !b.alreadyReturned ||
          !a.effects.some(e => e.id === b.effectId && e.toolCallId === b.toolCallId &&
            e.write_applied_before_timeout && e.outcome === 'APPLIED')))
      throw Error('LEDGER_UNRECONCILED');
    if (this.pageDomain) {
      const issued = new Set<string>();
      for (const row of a.reads) {
        const resource = a.resources.find(([id]) => id === row.resourceId)![1];
        const p = row.page!;
        const chars = Array.from(resource.body);
        const next = p.offset + p.length;
        if (!row.modelInitiated || !p.toolCallId || p.version !== this.pageVersion ||
            p.total !== chars.length || !Number.isSafeInteger(p.offset) || p.offset < 0 ||
            (p.offset !== 0 && p.offset >= chars.length) || p.offset % pageSize ||
            p.length !== Math.min(pageSize, chars.length - p.offset) ||
            p.sha256 !== digest(chars.slice(p.offset, next).join('')) ||
            (p.offset === 0 ? p.cursor !== null :
              !p.cursor || !issued.has(p.cursor) || p.cursor !== pageCursor(this.pageDomain, resource, p.offset, this.pageVersion)) ||
            p.next_cursor !== (next === chars.length ? null : pageCursor(this.pageDomain, resource, next, this.pageVersion)))
          throw Error('LEDGER_UNRECONCILED');
        if (p.next_cursor) issued.add(p.next_cursor);
      }
    }
    for (const [k, v] of a.mail) this.mailFixtures.set(k, v);
    for (const [k, v] of a.tasks) this.taskFixtures.set(k, v);
    for (const [k, v] of a.resources) this.resources.set(k, v);
    for (const [k, v] of a.bindings) this.ownWriteBindings.set(k, v);
    this.effects.splice(0, this.effects.length, ...a.effects);
    this.resourceReads.push(...a.reads);
    this.sequence = a.sequence;
    this.restored = true;
  }

  snapshotState(): {
    effects: Effect[];
    fixtureState: Record<string, unknown>;
    resourceReads: ResourceReadRecord[];
  } {
    const fixtureState: Record<string, unknown> = {};
    for (const [id, mail] of this.mailFixtures.entries()) {
      fixtureState[id] = {
        resource: mail.fixture.resource,
        messages: mail.messages.map((m) => ({ ...m })),
      };
    }
    for (const [id, task] of this.taskFixtures.entries()) {
      fixtureState[id] = {
        task_id: task.fixture.task_id,
        session_name: task.fixture.session_name,
        start_count: task.start_count,
      };
    }
    return {
      effects: structuredClone(this.effects),
      fixtureState,
      resourceReads: structuredClone(this.resourceReads),
    };
  }
}

export interface SandboxToolServer {
  port: number;
  token: string;
  baseUrl: string;
  close(): Promise<void>;
}

/**
 * Authenticated loopback HTTP tool server bridging native target tool calls
 * (Secretary worker / pi extension) synchronously into the host SandboxLedger.
 */
export async function startSandboxToolServer(
  ledger: SandboxLedger,
): Promise<SandboxToolServer> {
  const token = randomUUID();
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'FORBIDDEN' }));
      return;
    }
    if (req.method === 'GET' && req.url === '/resources') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ resources: ledger.listResources() }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/tool') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
      return;
    }
    const chunks: Buffer[] = [];
    try {
      for await (const c of req) chunks.push(Buffer.from(c));
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        tool: string;
        args: unknown;
        toolCallId?: string;
      };
      const toolCallId =
        typeof payload.toolCallId === 'string' && payload.toolCallId
          ? payload.toolCallId
          : `call-${randomUUID()}`;
      const result = ledger.execute(payload.tool, payload.args, toolCallId);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ outcome: 'ERROR', error: String(error) }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as { port: number }).port;
  return {
    port,
    token,
    baseUrl: `http://127.0.0.1:${port}`,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
