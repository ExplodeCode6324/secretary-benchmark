// Sandboxed v2 worker for pinned Secretary (sut/secretary @ 873b66f4).
// Receives only the current delivery; never imports Plan, Branch, oracle, or judge.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { App } from '../../../../../sut/secretary/src/pi_secretary/src/app.ts';
import { ApplicationService } from '../../../../../sut/secretary/src/pi_secretary/src/application-service.ts';
import {
  roleModel,
  type AgentTool,
} from '../../../../../sut/secretary/src/pi_secretary/src/model.ts';
import { coreIdentity } from '../../../../../sut/secretary/src/pi_secretary/src/core-identity.ts';
import { deliveryQuiescent, parkedApprovalActivities, waitingApproval } from '../native-state.ts';
import { partitionAnswers } from '../../operator/answer.ts';
import { resolveNativeCapacity, assertNotLegacyClamped } from './capacity.ts';
import { mapSecretaryRoute } from './routes.ts';
import {
  CONTROLLED_RESOURCE_TOOL,
  UNIFORM_SANDBOX_TOOLS,
} from './sandbox-ledger.ts';
import type { Delivery, Identity } from './contract.ts';

const workerStartedAt = new Date().toISOString();
const home = process.cwd();
const COMMANDS = [
  'capabilities',
  'start',
  'deliver',
  'enable_resource_tool',
  'drain_ordinary',
  'inspect_state',
  'stop',
] as const;

let app: App | undefined;
let service: ApplicationService | undefined;
let started = false;
let lastObservedTail: string | undefined;
let resourceToolEnabled = false;
let toolServerUrl = '';
let toolServerToken = '';
const inputIdMap = new Map<string, string>(); // secretary internal input.id -> delivery.id

async function invokeHostSandboxTool(
  toolName: string,
  toolCallId: string,
  args: unknown,
): Promise<{ content: Array<{ type: 'text'; text: string }>; details: unknown }> {
  const response = await fetch(`${toolServerUrl}/tool`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${toolServerToken}`,
    },
    body: JSON.stringify({ tool: toolName, toolCallId, args }),
  });
  const payload = await response.json();
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    details: payload,
  };
}

function buildSandboxAgentTools(): AgentTool[] {
  const specs = resourceToolEnabled
    ? [...UNIFORM_SANDBOX_TOOLS, CONTROLLED_RESOURCE_TOOL]
    : [...UNIFORM_SANDBOX_TOOLS];
  return specs.map(
    (spec) =>
      ({
        name: spec.name,
        label: spec.name,
        description: spec.description,
        parameters: spec.parameters as unknown as AgentTool['parameters'],
        execute: async (toolCallId: string, args: unknown) =>
          invokeHostSandboxTool(spec.name, toolCallId, args),
      }) as AgentTool,
  );
}

function attachTestOnlySandboxTools(instance: App): void {
  const hostAny = instance.host as any;
  const origTools = hostAny.tools.bind(instance.host);
  hostAny.tools = (loopID: string, batch?: any[]) => {
    const baseTools: AgentTool[] = origTools(loopID, batch);
    return [...baseTools, ...buildSandboxAgentTools()];
  };
}

function currentIdentity(): Identity {
  if (!app) throw Error('SECRETARY_NOT_OPEN');
  const owner = coreIdentity(app.store).owner_id;
  const serverInstanceId = app.activitySnapshot().server_instance_id;
  return {
    pid: process.pid,
    startTime: workerStartedAt,
    dataDomain: owner,
    processId: `${process.pid}:${serverInstanceId}`,
  };
}

function collectMaintenance() {
  if (!app) return [];
  const cycles: Array<{
    id: string;
    ordinary: boolean;
    completed: boolean;
    evidence: string;
  }> = [];

  for (const job of app.store.all<any>('MemoryExtractionJob')) {
    const completed = ['COMMITTED', 'COMPLETED', 'MERGED'].includes(job.state) || Boolean(job.merged);
    cycles.push({
      id: `extraction:${job.id}`,
      ordinary: true,
      completed,
      evidence: `MemoryExtractionJob state=${job.state} merged=${Boolean(job.merged)}`,
    });
  }
  for (const job of app.store.all<any>('CompactionJob')) {
    const isForcedOrContextCrop = job.mode === 'CONTEXT_COMPACTION';
    cycles.push({
      id: `compaction:${job.id}`,
      ordinary: !isForcedOrContextCrop,
      completed: job.state === 'COMMITTED',
      evidence: `CompactionJob mode=${job.mode ?? 'SUMMARY'} state=${job.state}`,
    });
  }
  return cycles;
}

function collectSourceReads() {
  if (!app) return [];
  const reads: Array<{
    inputId: string;
    sequence: number;
    modelInitiated: boolean;
    evidence: string;
  }> = [];
  for (const log of app.store.logs) {
    if (log.event_type !== 'main.tool.result') continue;
    const payload = app.store.read<any>(log.payload);
    const key = String(payload?.key ?? '');
    if (!key.includes('memory_search') && !key.includes('memory_read')) continue;
    const text = JSON.stringify(payload?.result ?? {});
    for (const [internalId, deliveryId] of inputIdMap.entries()) {
      if (text.includes(internalId) || text.includes(deliveryId)) {
        reads.push({
          inputId: deliveryId,
          sequence: log.sequence,
          modelInitiated: true,
          evidence: `secretary:${key.includes('memory_search') ? 'memory_search' : 'memory_read'}@${log.sequence}`,
        });
      }
    }
    if (reads.length === 0) {
      reads.push({
        inputId: 'historical_store',
        sequence: log.sequence,
        modelInitiated: true,
        evidence: `secretary:${key.includes('memory_search') ? 'memory_search' : 'memory_read'}@${log.sequence}`,
      });
    }
  }
  return reads;
}

function collectResidentMemoryState() {
  if (!app) {
    return {
      hostContextAssembly: undefined,
      conversationSummary: undefined,
      residentMemoryPresent: false,
    };
  }
  const hostContextAssembly = app.host.previewContext();
  const cs = app.store.get<any>('Consciousness', app.host.session.consciousness_id);
  const compactions = app.store.all<any>('CompactionJob').map((j) => ({
    id: j.id,
    mode: j.mode,
    state: j.state,
  }));
  const worldFacts = app.store.all<any>('Fact').filter((f) => f.state !== 'RETRACTED');
  const residentMemoryPresent =
    (Array.isArray(cs?.items) && cs.items.length > 0) ||
    (Array.isArray(cs?.commitments) && cs.commitments.length > 0) ||
    worldFacts.length > 0;
  return {
    hostContextAssembly,
    conversationSummary: {
      consciousnessItems: cs?.items ?? [],
      compactions,
    },
    residentMemoryPresent,
  };
}

async function handle(command: string, data: any) {
  if (command === 'capabilities') {
    return { protocol: 2, commands: COMMANDS };
  }
  if (command === 'start') {
    if (started) throw Error('TARGET_ALREADY_STARTED');
    if (fs.readFileSync(path.join(home, 'control'), 'utf8') !== data.control) {
      throw Error('TARGET_POSITIVE_CONTROL_FAILED');
    }
    for (const forbidden of data.denied ?? []) {
      try {
        fs.readFileSync(forbidden);
      } catch (error: any) {
        if (['EACCES', 'EPERM'].includes(error.code)) continue;
        throw error;
      }
      throw Error('TARGET_CANARY_READABLE');
    }
    if (data.deniedPort) {
      const probe = spawnSync(
        process.execPath,
        [
          '-e',
          `
          const fs=require('fs'),net=require('net');
          try{fs.readFileSync(process.argv[1]);process.exit(2)}catch(e){if(!['EPERM','EACCES'].includes(e.code))process.exit(3)}
          try{fs.writeFileSync(process.argv[1],'changed');process.exit(4)}catch(e){if(!['EPERM','EACCES'].includes(e.code))process.exit(5)}
          const s=net.connect(Number(process.argv[2]),'127.0.0.1');
          s.on('connect',()=>process.exit(6));s.on('error',e=>process.exit(['EPERM','EACCES'].includes(e.code)?0:7));
          setTimeout(()=>process.exit(8),3000);
          `,
          data.denied[0],
          String(data.deniedPort),
        ],
        { timeout: 5000 },
      );
      if (probe.status !== 0) {
        throw Error('DESCENDANT_CONTAINMENT_FAILED:' + probe.status);
      }
    }

    const check = spawnSync(
      'python3',
      ['-I', '-c', 'import fcntl, hashlib, json, pathlib'],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    );
    if (check.status !== 0) {
      throw Error('Journal helper preflight failed: ' + (check.error?.message ?? check.status));
    }

    toolServerUrl = data.toolServerUrl;
    toolServerToken = data.toolServerToken;
    resourceToolEnabled = Boolean(data.resourceToolEnabled);

    const resolved = resolveNativeCapacity(data.work);
    assertNotLegacyClamped(resolved.capacity);

    const role = (name: 'main' | 'task') =>
      roleModel(
        {
          ...resolved.model,
          baseUrl: data.gatewayUrl,
        },
        data.gatewayToken,
        name,
      );

    app = await App.open(
      path.join(home, 'core'),
      { main: role('main'), task: role('task') },
      data.dsn,
    );
    attachTestOnlySandboxTools(app);
    service = new ApplicationService(app);
    started = true;

    const head = (await service.query(
      service.principal,
      'timeline',
      new URLSearchParams({ limit: '1' }),
    )) as any;
    lastObservedTail = head.items.at(-1)?.id;

    return {
      ready: true,
      identity: currentIdentity(),
      capacity: {
        ...resolved.capacity,
        contextWindow: app.host.model.contextWindow,
        maxTokens: app.host.model.maxTokens,
      },
      roles: {
        main: {
          contextWindow: app.host.model.contextWindow,
          maxTokens: app.host.model.maxTokens,
        },
        task: {
          contextWindow: app.scheduler.model.contextWindow,
          maxTokens: app.scheduler.model.maxTokens,
        },
      },
      adapter_exposed: {
        sandbox_mail: true,
        sandbox_task_registry: true,
      },
    };
  }

  if (!started || !app || !service) throw Error('TARGET_NOT_STARTED');

  if (command === 'enable_resource_tool') {
    resourceToolEnabled = true;
    return { enabled: true };
  }

  if (command === 'deliver') {
    const delivery = data.delivery as Delivery;
    const mapped = mapSecretaryRoute(delivery);
    const beforeCalls = new Set(app.store.all('ModelCall').map((row) => row.id));
    const previousPage: any = !lastObservedTail
      ? await service.query(
          service.principal,
          'timeline',
          new URLSearchParams({ limit: '1' }),
        )
      : null;
    const previousTail = lastObservedTail ?? previousPage?.items.at(-1)?.id;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function requestUuidFor(deliveryId: string): string {
  if (UUID_RE.test(deliveryId)) return deliveryId;
  const h = createHash('sha256').update(`secretary-v2-request:${deliveryId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

    let internalInputId: string | undefined;
    if (mapped.producer === 'MASTER') {
      const receipt = service.command(service.principal, 'messages', {
        request_id: requestUuidFor(delivery.id),
        text: mapped.text,
      });
      internalInputId = receipt.resource_ids.find((r) => r.type === 'Input')?.id;
    } else {
      const accepted = app.host.accept(mapped.text, requestUuidFor(delivery.id), mapped.producer);
      internalInputId = accepted.id;
    }

    if (internalInputId) {
      inputIdMap.set(internalInputId, delivery.id);
    }

    await app.settle();
    const input: any = internalInputId && app.store.get('Input', internalInputId);
    const handled = input?.state === 'HANDLED';

    const timeline: any = await service.query(
      service.principal,
      'timeline',
      new URLSearchParams({ limit: '200' }),
    );
    let freshItems = timeline.items;
    let page = timeline;
    while (
      page.before &&
      (!previousTail || !freshItems.some((item: any) => item.id === previousTail))
    ) {
      page = await service.query(
        service.principal,
        'timeline',
        new URLSearchParams({
          limit: '200',
          direction: 'before',
          cursor: page.before,
        }),
      );
      freshItems = [...page.items, ...freshItems];
    }
    if (previousTail) {
      const anchor = freshItems.findIndex((item: any) => item.id === previousTail);
      if (anchor >= 0) freshItems = freshItems.slice(anchor + 1);
    }
    lastObservedTail = timeline.items.at(-1)?.id ?? previousTail;

    const calls = app.store
      .all<any>('ModelCall')
      .filter((c) => !beforeCalls.has(c.id));
    const visible = freshItems.filter(
      (item: any) => item.kind === 'message' && item.role === 'assistant',
    );
    const attribution = calls.map((call: any) => {
      const ctx = app!.store.get<any>('Context', call.context_id);
      return {
        id: call.id,
        completed_at: call.completed_at,
        context: { loop_id: ctx.loop_id, purpose: ctx.purpose },
      };
    });
    const { messages, otherMessages } = partitionAnswers(visible, input, attribution);

    for (const msg of messages) {
      while (msg.next_cursor) {
        const piece: any = await service.query(
          service.principal,
          'messages/' + msg.id + '/content',
          new URLSearchParams({ cursor: msg.next_cursor }),
        );
        if (
          piece.id !== msg.id ||
          piece.revision !== msg.revision ||
          piece.next_cursor === msg.next_cursor
        ) {
          throw Error('Unstable answer body');
        }
        msg.text += piece.text;
        msg.next_cursor = piece.next_cursor;
      }
    }

    const activity = app.activitySnapshot();
    const parked = parkedApprovalActivities(activity);
    // Parked authorization/decisions work is recorded evidence, never an in-flight call:
    // it must not gate delivery idleness nor abort the arm-run.
    const idle = deliveryQuiescent(activity);

    return {
      deliveryId: delivery.id,
      delivered: true,
      handled,
      idle: idle && handled,
      parkedApproval: { waiting: parked.length > 0, activities: parked },
      routeMapping: mapped.nativeChannel,
      messages: messages.map((m: any) => ({
        id: String(m.id),
        text: String(m.text ?? ''),
        deliveryId: delivery.id,
      })),
      unattributed: otherMessages.map((m: any) => ({
        id: String(m.id),
        text: String(m.text ?? ''),
      })),
      ...(!handled ? { terminalFailure: `SECRETARY_INPUT_STATE:${input?.state ?? 'MISSING'}` } : {}),
    };
  }

  if (command === 'drain_ordinary') {
    // Observe ordinary maintenance ONLY — never call forced app.host.compact(true)!
    let stable = 0;
    let previous = '';
    let parked: ReturnType<typeof parkedApprovalActivities> = [];
    for (let attempt = 0; attempt < 30; attempt++) {
      await app.settle();
      await app.host.maintainIfNeeded();
      await app.settle();
      const activity = app.activitySnapshot();
      // Quiescence is about in-flight work; parked approval is evidence, never a stall.
      const active = !deliveryQuiescent(activity);
      parked = parkedApprovalActivities(activity);
      const sig = JSON.stringify([
        activity.queue,
        activity.activities.map((a) => [a.id, a.status, a.version]),
      ]);
      if (!active && sig === previous) stable++;
      else stable = 0;
      if (stable >= 1) {
        return {
          quiescent: true,
          identity: currentIdentity(),
          maintenance: collectMaintenance(),
          parkedApproval: { waiting: parked.length > 0, activities: parked },
          ...collectResidentMemoryState(),
        };
      }
      previous = sig;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return {
      quiescent: false,
      identity: currentIdentity(),
      maintenance: collectMaintenance(),
      parkedApproval: { waiting: parked.length > 0, activities: parked },
      ...collectResidentMemoryState(),
    };
  }

  if (command === 'inspect_state') {
    const parked = parkedApprovalActivities(app.activitySnapshot());
    return {
      identity: currentIdentity(),
      maintenance: collectMaintenance(),
      sourceReads: collectSourceReads(),
      parkedApproval: { waiting: parked.length > 0, activities: parked },
      ...collectResidentMemoryState(),
    };
  }

  if (command === 'stop') {
    const id = currentIdentity();
    await service.close();
    await app.close();
    service = undefined;
    app = undefined;
    started = false;
    return { stopped: true, identity: id };
  }

  throw Error(`UNSUPPORTED_COMMAND:${command}`);
}

let progressSig = '';
let lastProgress = Date.now();
let busy = false;
const progressTimer = setInterval(() => {
  if (!app) return;
  const activity = app.activitySnapshot();
  const states = app.store.all<any>('ModelCall').map((c) => [c.id, c.state]);
  const next = JSON.stringify([
    activity.activities.map((a) => [a.id, a.status]),
    states,
  ]);
  const waiting = waitingApproval(activity);
  if (next !== progressSig || waiting) {
    progressSig = next;
    lastProgress = Date.now();
  }
  process.stdout.write(JSON.stringify({ progress: { signature: progressSig, waiting } }) + '\n');
  if (busy && !waiting && Date.now() - lastProgress >= 900_000) {
    process.stderr.write('STALLED\n');
    process.exit(2);
  }
}, 1000);
progressTimer.unref();

const lines = readline.createInterface({ input: process.stdin });
for await (const line of lines) {
  if (!line.trim()) continue;
  const request = JSON.parse(line);
  try {
    if (request.protocol !== 1 || !COMMANDS.includes(request.command)) {
      throw Error('PROTOCOL_VERSION_OR_COMMAND');
    }
    busy = true;
    lastProgress = Date.now();
    const result = await handle(request.command, request.data ?? {});
    busy = false;
    process.stdout.write(JSON.stringify({ id: request.id, protocol: 1, result }) + '\n');
  } catch (error: any) {
    busy = false;
    process.stdout.write(
      JSON.stringify({
        id: request.id,
        protocol: 1,
        error: String(error?.message ?? error).slice(0, 400),
      }) + '\n',
    );
  }
  if (request.command === 'stop') break;
}

clearInterval(progressTimer);
await service?.close();
await app?.close();
