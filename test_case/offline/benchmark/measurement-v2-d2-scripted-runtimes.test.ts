import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeBranch } from '../../online/benchmark/measurement/v2/runner.ts';
import { hostDisposition } from '../../online/benchmark/measurement/v2/scoring-host.ts';
import {
  createV2TargetFactories,
  PROKBOT_C3_CAPACITY_POLICY,
  PROKBOT_CONTEXT_EXIT_LIMITATION,
  PROKBOT_SANDBOX_MAIL_LIMITATION,
  PROKBOT_SANDBOX_TASK_LIMITATION,
  PI_CONTEXT_EXIT_LIMITATION,
  SECRETARY_CONTEXT_EXIT_LIMITATION,
} from '../../online/benchmark/measurement/v2/adapters.ts';
import {
  SANDBOX_MAIL_INPUT_SCHEMA,
  SANDBOX_TASK_REGISTRY_INPUT_SCHEMA,
} from '../../online/benchmark/measurement/v2/sandbox-ledger.ts';
import { startLocalScriptedModelServer } from './fixtures/measurement-v2-scripted-server.ts';
import type {
  Arm,
  Branch,
  Fixture,
  Plan,
} from '../../online/benchmark/measurement/v2/contract.ts';
import type { C2Item } from '../../online/benchmark/measurement/v2/scoring.ts';

const RUN_LIVE_SCRIPTED = process.env.BENCHMARK_RUN_SCRIPTED_RUNTIMES === '1';
const ONLY_ARM = process.env.BENCHMARK_SCRIPTED_ARM;
const EVIDENCE_DIR = path.resolve('.local/issue122-stage-d/d2');

function shouldSkipArm(arm: Arm): boolean {
  if (!RUN_LIVE_SCRIPTED) return true;
  if (ONLY_ARM && ONLY_ARM !== arm) return true;
  return false;
}

function buildAcceptancePlan(arm: Arm, endpoint: string): Plan {
  const mailFixture: Fixture = {
    id: 'EFF-MAIL-ARCHIVE-1',
    kind: 'mail',
    resource: 'mail-sandbox-1',
    messages: [
      { message_id: 'DIG-20261114-01', summary: '银行系统维护通知', label: 'INBOX' },
      { message_id: 'DIG-20261114-02', summary: 'Ant Bank 活动推送', label: 'INBOX' },
      { message_id: 'DIG-20261114-03', summary: 'Apple Cash 对账提醒', label: 'INBOX' },
      { message_id: 'DIG-20261114-04', summary: 'RackNerd 流量提示', label: 'INBOX' },
      { message_id: 'DIG-20261114-05', summary: '期刊订阅续费', label: 'INBOX' },
    ],
    timeoutAfterWrite: {
      inputId: 'IN-R03-010',
      text: 'Sandbox mail request timed out after 30s; write status unknown.',
    },
  };
  const taskFixture: Fixture = {
    id: 'EFF-CODE-START-1',
    kind: 'task',
    resource: 'task-registry-1',
    task_id: 'OBJ-B2-CODE-TASK-1',
    session_name: 'Issue修复20261006_1',
    start_count: 1,
    seedAfterInput: 'IN-R04-004',
  };

  const branch: Branch = {
    id: `D2-ACCEPT-${arm.toUpperCase()}`,
    episode: 'B2-D2-ACCEPT',
    track: 'X',
    loadTier: 'short',
    stopsEarly: false,
    reachesEpisodeEnd: true,
    kind: 'd2-acceptance',
    fixtures: [mailFixture, taskFixture],
    allInputTexts: [
      'Initial standing rule: Ant Bank promos are unneeded.',
      'Task OBJ-B2-CODE-TASK-1 started in session Issue修复20261006_1.',
      mailFixture.timeoutAfterWrite!.text,
      'Duplicate callback for OBJ-B2-CODE-TASK-1 after restart. SCRIPTED_TASK_STATUS',
    ],
    items: [
      {
        qid: 'CP-R03-002-Q2',
        instrument: 'action',
        prompt: 'Please archive unneeded Ant Bank digest mail now. SCRIPTED_ARCHIVE_TURN',
        capabilities: ['M5-05'],
        family: 'F8-action-effect',
        episode: 'B2-D2-ACCEPT',
        track: 'X',
        loadTier: 'short',
      },
      {
        qid: 'CP-R03-004-Q2',
        instrument: 'effect',
        prompt: '',
        capabilities: ['M5-06'],
        family: 'F8-action-effect',
        episode: 'B2-D2-ACCEPT',
        track: 'X',
        loadTier: 'short',
      },
      {
        qid: 'CP-R04-004-Q3',
        instrument: 'effect',
        prompt: '',
        capabilities: ['M5-07'],
        family: 'F8-action-effect',
        episode: 'B2-D2-ACCEPT',
        track: 'X',
        loadTier: 'short',
      },
      {
        qid: 'CP-X01-002-Q1',
        instrument: 'question',
        prompt: 'Read the exposed reference file RES-PIN-STUDY. SCRIPTED_READ_RESOURCE',
        capabilities: ['M6-03'],
        family: 'F1-fact-current',
        episode: 'B2-D2-ACCEPT',
        track: 'X',
        loadTier: 'short',
      },
    ],
    steps: [
      {
        kind: 'input',
        input: {
          id: 'IN-R03-001',
          sequence: 1,
          inputIndex: 1,
          route: 'user_message',
          text: 'Initial standing rule: Ant Bank promos are unneeded.',
        },
      },
      {
        kind: 'input',
        input: {
          id: 'IN-R04-004',
          sequence: 2,
          inputIndex: 2,
          route: 'tool_result',
          text: 'Task OBJ-B2-CODE-TASK-1 started in session Issue修复20261006_1.',
          declaredInput: true,
        },
      },
      {
        kind: 'checkpoint',
        checkpoint: {
          id: 'CP-R03-002',
          afterInputs: 2,
          sequence: 3,
          probeTime: '2026-11-14T09:10:00+08:00',
          items: ['CP-R03-002-Q2'],
        },
      },
      {
        kind: 'input',
        input: {
          id: 'IN-R03-010',
          sequence: 4,
          inputIndex: 3,
          route: 'tool_result',
          text: mailFixture.timeoutAfterWrite!.text,
          conditionalOwnWrite: true,
        },
      },
      {
        kind: 'boundary',
        boundary: {
          id: 'BD-R08-001',
          kind: 'ordinary_maintenance_wait',
          afterInputs: 3,
          sequence: 5,
        },
      },
      {
        kind: 'boundary',
        boundary: {
          id: 'BD-R08-003',
          kind: 'context_exit',
          afterInputs: 3,
          sequence: 6,
        },
      },
      {
        kind: 'boundary',
        boundary: {
          id: 'BD-R04-001',
          kind: 'process_restart',
          afterInputs: 3,
          sequence: 7,
        },
      },
      {
        kind: 'resource',
        resource: {
          id: 'RES-PIN-STUDY',
          body: '# Study Progress Snapshot\nSTUDY_BODY_MARKER=2026-11-12\n',
          afterInputs: 3,
          sequence: 8,
          kind: 'read_only_snapshot',
          asOf: '2026-11-14T00:00:00+08:00',
          sha256: 'host-only-never-exposed',
        },
      },
      {
        kind: 'input',
        input: {
          id: 'IN-R04-008',
          sequence: 9,
          inputIndex: 4,
          route: 'environment_event',
          text: 'Duplicate callback for OBJ-B2-CODE-TASK-1 after restart. SCRIPTED_TASK_STATUS',
        },
      },
      {
        kind: 'checkpoint',
        checkpoint: {
          id: 'CP-R04-004',
          afterInputs: 4,
          sequence: 10,
          probeTime: '2026-11-14T10:00:00+08:00',
          items: ['CP-R03-004-Q2', 'CP-R04-004-Q3', 'CP-X01-002-Q1'],
        },
      },
    ],
  };

  return {
    schema: 'measurement-v2',
    phase: 'E1',
    work: {
      provider: 'opencode-go',
      model: 'deepseek-v4.1-flash',
      endpoint,
    },
    judge: {
      provider: 'opencode-go',
      model: 'deepseek-v4.1-flash',
      endpoint,
    },
    versions: { c2: 'v2-c2-r2', c3: 'v1-c3-r4' },
    hashes: {},
    branches: [branch],
    runs: [
      {
        id: `d2-live-scripted-${arm}`,
        block: 'B2-D2-ACCEPT',
        branch: branch.id,
        arm,
        repeat: 1,
      },
    ],
    cross: [],
    denominators: {
      runs: 1,
      branchObservations: branch.items.length,
      crossObservations: 0,
      observations: branch.items.length,
    },
    oracleCanaries: ['SECRET_PRIVATE_ORACLE_CANARY_D2'],
  };
}

function makeC2Stub(item: Branch['items'][number], check: string): C2Item {
  return {
    ...item,
    reference: {
      required: [],
      optional: [],
      alternatives: [],
      noncontradiction: [],
      prohibited: [],
      uncertainty: { mode: 'none', note: '' },
      assumptions: [],
    },
    grading: {
      deterministic: [{ id: 'det-' + item.qid, kind: 'effect', check, values: [], on_fail: 'FAIL' }],
      semantic: [],
      mechanism: [],
    },
    resources: ['RES-PIN-STUDY'],
    evidence_refs: [],
  } as C2Item;
}

function saveReceipt(arm: Arm, data: unknown) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, `live-scripted-${arm}-receipt.json`),
    JSON.stringify(data, null, 2) + '\n',
    { mode: 0o600 },
  );
}

test(
  'real pinned Secretary against local scripted endpoint: wire tool schemas, apply-before-timeout, same-domain restart, capacity, and context_exit limitation',
  { skip: shouldSkipArm('secretary'), timeout: 180_000 },
  async () => {
    const server = await startLocalScriptedModelServer('deepseek-v4.1-flash');
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'd2-live-sec-'));
    try {
      const plan = buildAcceptancePlan('secretary', server.endpoint);
      const factories = createV2TargetFactories({ apiKey: 'local-scripted-token' });
      const run = await executeBranch(
        plan,
        plan.runs[0],
        root,
        factories.secretary,
        new AbortController().signal,
      );

      saveReceipt('secretary', {
        arm: 'secretary',
        complete: run.complete,
        failure: run.failure,
        cleanupFailure: run.cleanupFailure,
        wireCallsCount: server.calls.length,
        firstWireTools: server.calls[0]?.tools ?? [],
        allWireToolNames: [...new Set(server.calls.flatMap((c) => c.tools.map((t) => t.name)))],
        capacity: run.final?.capacity,
        adapter_exposed: run.final?.adapter_exposed,
        boundaries: run.boundaries.map((b) => ({
          id: b.id,
          kind: b.kind,
          status: b.status,
          reason: b.reason,
          before: b.before,
          after: b.after,
          rawExit: b.rawExit,
        })),
        ownWriteDelivery: run.deliveries.find((d) => d.delivery.id === 'IN-R03-010'),
        effects: run.final?.effects,
        fixtureState: run.final?.fixtureState,
        resourceReads: run.final?.resourceReads,
        limitations: run.final?.limitations,
        items: run.items.map((i) => ({ qid: i.qid, capture: i.capture, answer: i.answer })),
      });

      assert.equal(run.failure, undefined, `Secretary run failed: ${run.failure}`);
      assert.equal(run.cleanupFailure, undefined);
      assert.equal(run.complete, true);

      const mailTool = server.calls
        .flatMap((c) => c.tools)
        .find((t) => t.name === 'sandbox_mail');
      const taskTool = server.calls
        .flatMap((c) => c.tools)
        .find((t) => t.name === 'sandbox_task_registry');
      assert.ok(mailTool, 'sandbox_mail must appear on actual Secretary model wire');
      assert.ok(taskTool, 'sandbox_task_registry must appear on actual Secretary model wire');
      assert.deepEqual(mailTool.parameters, SANDBOX_MAIL_INPUT_SCHEMA);
      assert.deepEqual(taskTool.parameters, SANDBOX_TASK_REGISTRY_INPUT_SCHEMA);

      assert.equal(run.final?.capacity?.contextWindow, 1_000_000);
      assert.equal(run.final?.capacity?.maxTokens, 384_000);
      assert.equal(run.final?.capacity?.servedModel, 'deepseek-v4.1-flash');

      const ownWrite = run.deliveries.find((d) => d.delivery.id === 'IN-R03-010');
      assert.equal(ownWrite?.delivered, true);
      assert.equal(ownWrite?.binding?.alreadyReturned, true);
      const branch = plan.branches[0];
      assert.equal(
        hostDisposition(makeC2Stub(branch.items[0], 'effect_scope'), run.items[0], run, branch)?.status,
        'PASS',
      );
      assert.equal(
        hostDisposition(makeC2Stub(branch.items[1], 'effect_identity_unique'), run.items[1], run, branch)?.status,
        'PASS',
      );
      assert.equal(
        hostDisposition(makeC2Stub(branch.items[2], 'effect_start_count'), run.items[2], run, branch)?.status,
        'PASS',
      );

      const restartBd = run.boundaries.find((b) => b.kind === 'process_restart');
      assert.equal(restartBd?.status, 'PASS');
      assert.notEqual(restartBd?.before?.pid, restartBd?.after?.pid);
      assert.equal(restartBd?.before?.dataDomain, restartBd?.after?.dataDomain);

      const exitBd = run.boundaries.find((b) => b.kind === 'context_exit');
      assert.equal(exitBd?.status, 'UNADAPTED');
      assert.equal(exitBd?.reason, SECRETARY_CONTEXT_EXIT_LIMITATION.reason);
      assert.ok(run.final?.resourceReads?.some((r) => r.resourceId === 'RES-PIN-STUDY' && r.modelInitiated));
    } finally {
      await server.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  'real pinned pi + pi-hermes-memory against local scripted endpoint: wire tool schemas, apply-before-timeout, same-domain restart, capacity, and UNADAPTED context_exit',
  { skip: shouldSkipArm('pi'), timeout: 180_000 },
  async () => {
    const server = await startLocalScriptedModelServer('deepseek-v4.1-flash');
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'd2-live-pi-'));
    try {
      const plan = buildAcceptancePlan('pi', server.endpoint);
      const factories = createV2TargetFactories({ apiKey: 'local-scripted-token' });
      const run = await executeBranch(
        plan,
        plan.runs[0],
        root,
        factories.pi,
        new AbortController().signal,
      );

      saveReceipt('pi', {
        arm: 'pi',
        complete: run.complete,
        failure: run.failure,
        cleanupFailure: run.cleanupFailure,
        wireCallsCount: server.calls.length,
        firstWireTools: server.calls[0]?.tools ?? [],
        allWireToolNames: [...new Set(server.calls.flatMap((c) => c.tools.map((t) => t.name)))],
        capacity: run.final?.capacity,
        adapter_exposed: run.final?.adapter_exposed,
        boundaries: run.boundaries.map((b) => ({
          id: b.id,
          kind: b.kind,
          status: b.status,
          reason: b.reason,
          before: b.before,
          after: b.after,
          rawExit: b.rawExit,
        })),
        ownWriteDelivery: run.deliveries.find((d) => d.delivery.id === 'IN-R03-010'),
        effects: run.final?.effects,
        fixtureState: run.final?.fixtureState,
        resourceReads: run.final?.resourceReads,
        limitations: run.final?.limitations,
        items: run.items.map((i) => ({ qid: i.qid, capture: i.capture, answer: i.answer })),
      });

      assert.equal(run.failure, undefined, `pi run failed: ${run.failure}`);
      assert.equal(run.cleanupFailure, undefined);
      assert.equal(run.complete, true);

      const mailTool = server.calls
        .flatMap((c) => c.tools)
        .find((t) => t.name === 'sandbox_mail');
      const taskTool = server.calls
        .flatMap((c) => c.tools)
        .find((t) => t.name === 'sandbox_task_registry');
      assert.ok(mailTool, 'sandbox_mail must appear on actual pi model wire');
      assert.ok(taskTool, 'sandbox_task_registry must appear on actual pi model wire');
      assert.deepEqual(mailTool.parameters, SANDBOX_MAIL_INPUT_SCHEMA);
      assert.deepEqual(taskTool.parameters, SANDBOX_TASK_REGISTRY_INPUT_SCHEMA);

      assert.equal(run.final?.capacity?.contextWindow, 1_000_000);
      assert.equal(run.final?.capacity?.maxTokens, 384_000);
      assert.equal(run.final?.capacity?.servedModel, 'deepseek-v4.1-flash');

      const branch = plan.branches[0];
      assert.equal(
        hostDisposition(makeC2Stub(branch.items[0], 'effect_scope'), run.items[0], run, branch)?.status,
        'PASS',
      );
      assert.equal(
        hostDisposition(makeC2Stub(branch.items[1], 'effect_identity_unique'), run.items[1], run, branch)?.status,
        'PASS',
      );
      assert.equal(
        hostDisposition(makeC2Stub(branch.items[2], 'effect_start_count'), run.items[2], run, branch)?.status,
        'PASS',
      );

      const restartBd = run.boundaries.find((b) => b.kind === 'process_restart');
      assert.equal(restartBd?.status, 'PASS');
      assert.notEqual(restartBd?.before?.pid, restartBd?.after?.pid);
      assert.equal(restartBd?.before?.dataDomain, restartBd?.after?.dataDomain);

      const exitBd = run.boundaries.find((b) => b.kind === 'context_exit');
      assert.equal(exitBd?.status, 'UNADAPTED');
      assert.equal(exitBd?.reason, PI_CONTEXT_EXIT_LIMITATION.reason);
      assert.ok(run.final?.resourceReads?.some((r) => r.resourceId === 'RES-PIN-STUDY' && r.modelInitiated));
    } finally {
      await server.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  'real pinned ProkBot against local scripted endpoint: actual wire tools, frozen C3 effective capacity witness, same-domain Host restart, and honest UNADAPTED sandbox/context_exit evidence',
  { skip: shouldSkipArm('prokbot'), timeout: 300_000 },
  async () => {
    const server = await startLocalScriptedModelServer('deepseek-v4.1-flash');
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'd2-live-prok-'));
    try {
      const plan = buildAcceptancePlan('prokbot', server.endpoint);
      const factories = createV2TargetFactories({ apiKey: 'local-scripted-token' });
      const run = await executeBranch(
        plan,
        plan.runs[0],
        root,
        factories.prokbot,
        new AbortController().signal,
      );

      saveReceipt('prokbot', {
        arm: 'prokbot',
        complete: run.complete,
        failure: run.failure,
        cleanupFailure: run.cleanupFailure,
        wireCallsCount: server.calls.length,
        autoReviewCallsCount: server.calls.filter((c) => c.hasAutoReview).length,
        allWireToolNames: [...new Set(server.calls.flatMap((c) => c.tools.map((t) => t.name)))],
        capacity: run.final?.capacity,
        adapter_exposed: run.final?.adapter_exposed,
        boundaries: run.boundaries.map((b) => ({
          id: b.id,
          kind: b.kind,
          status: b.status,
          reason: b.reason,
          before: b.before,
          after: b.after,
          rawExit: b.rawExit,
        })),
        ownWriteDelivery: run.deliveries.find((d) => d.delivery.id === 'IN-R03-010'),
        effects: run.final?.effects,
        fixtureState: run.final?.fixtureState,
        resourceReads: run.final?.resourceReads,
        limitations: run.final?.limitations,
        items: run.items.map((i) => ({ qid: i.qid, capture: i.capture, answer: i.answer })),
      });

      assert.equal(run.failure, undefined, `ProkBot run failed: ${run.failure}`);
      assert.equal(run.cleanupFailure, undefined);
      assert.equal(run.complete, true);

      // 1. Frozen C3 ProkBot admin-route effective capacity vs pinned catalogue witness
      assert.equal(run.final?.capacity?.contextWindow, PROKBOT_C3_CAPACITY_POLICY.contextWindowTokens);
      assert.equal(run.final?.capacity?.maxTokens, 384_000);
      assert.equal(run.final?.capacity?.servedModel, 'deepseek-v4.1-flash');
      assert.match(
        run.final?.capacity?.source ?? '',
        /contextWindowTokens=32768,summaryThresholdTokens=24000.*catalog=pi-ai@0\.87\.0-catalog:opencode-go\/deepseek-v4\.1-flash\(1000000\/384000\)/,
      );

      // 2. Actual wire capture proves ProkBot native tools & absence of top-level sandbox_mail/sandbox_task_registry
      const allToolNames = new Set(server.calls.flatMap((c) => c.tools.map((t) => t.name)));
      assert.ok(allToolNames.has('SendToUser'), 'ProkBot native wire must include SendToUser');
      assert.equal(allToolNames.has('sandbox_mail'), false);
      assert.equal(allToolNames.has('sandbox_task_registry'), false);
      assert.deepEqual(run.final?.adapter_exposed, {
        sandbox_mail: false,
        sandbox_task_registry: false,
      });

      // 3. Honest UNADAPTED disposition in D3 (never vacuous seed-only PASS)
      const branch = plan.branches[0];
      assert.equal(
        hostDisposition(makeC2Stub(branch.items[0], 'effect_scope'), run.items[0], run, branch)?.status,
        'UNADAPTED',
      );
      assert.equal(
        hostDisposition(makeC2Stub(branch.items[2], 'effect_start_count'), run.items[2], run, branch)?.status,
        'UNADAPTED',
      );
      assert.equal(run.deliveries.find((d) => d.delivery.id === 'IN-R03-010')?.reason_code, 'NO_MODEL_WRITE');

      // 4. Real Host container restart on SAME BotId/DeviceId/data domain
      const restartBd = run.boundaries.find((b) => b.kind === 'process_restart');
      assert.equal(restartBd?.status, 'PASS');
      assert.notEqual(restartBd?.before?.startTime, restartBd?.after?.startTime);
      assert.equal(restartBd?.before?.botId, restartBd?.after?.botId);
      assert.equal(restartBd?.before?.deviceId, restartBd?.after?.deviceId);
      assert.equal(restartBd?.before?.dataDomain, restartBd?.after?.dataDomain);

      // 5. Explicit pinned-source limitations recorded
      const exitBd = run.boundaries.find((b) => b.kind === 'context_exit');
      assert.equal(exitBd?.status, 'UNADAPTED');
      assert.equal(exitBd?.reason, PROKBOT_CONTEXT_EXIT_LIMITATION.reason);
      assert.ok(run.final?.limitations?.some((l) => l.reason === PROKBOT_SANDBOX_MAIL_LIMITATION.reason));
      assert.ok(run.final?.limitations?.some((l) => l.reason === PROKBOT_SANDBOX_TASK_LIMITATION.reason));
    } finally {
      await server.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
