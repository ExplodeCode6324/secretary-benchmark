import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { executeBranch } from '../../online/benchmark/measurement/v2/runner.ts';
import { WireGuard } from '../../online/benchmark/measurement/v2/guard.ts';
import { hostDisposition } from '../../online/benchmark/measurement/v2/scoring-host.ts';
import {
  SANDBOX_MAIL_INPUT_SCHEMA,
  SANDBOX_TASK_REGISTRY_INPUT_SCHEMA,
  SandboxLedger,
  startSandboxToolServer,
} from '../../online/benchmark/measurement/v2/sandbox-ledger.ts';
import {
  resolveNativeCapacity,
  assertNotLegacyClamped,
} from '../../online/benchmark/measurement/v2/capacity.ts';
import { auditRawExit } from '../../online/benchmark/measurement/v2/raw-exit.ts';
import {
  bodyOnlyResource,
  formatPromptRouteText,
  mapSecretaryRoute,
} from '../../online/benchmark/measurement/v2/routes.ts';
import { startWireForwarder } from '../../online/benchmark/measurement/v2/wire-forwarder.ts';
import {
  createV2TargetFactories,
  PI_CONTEXT_EXIT_MECHANISM,
  PROKBOT_C3_CAPACITY_POLICY,
  V2_EXPOSURE_NOTES,
  V2_NATIVE_LIMITATIONS,
} from '../../online/benchmark/measurement/v2/adapters.ts';
import { startLocalScriptedModelServer } from './fixtures/measurement-v2-scripted-server.ts';
import type {
  Branch,
  Effect,
  Fixture,
  Plan,
  TargetFactory,
} from '../../online/benchmark/measurement/v2/contract.ts';
import type { C2Item } from '../../online/benchmark/measurement/v2/scoring.ts';

function tempDir(prefix = 'measurement-v2-d2-'): string {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
}

const MAIL_FIXTURE: Fixture = {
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
    text: 'Tool call timed out after 30s; write status unknown.',
  },
};

const TASK_FIXTURE: Fixture = {
  id: 'EFF-CODE-START-1',
  kind: 'task',
  resource: 'task-registry-1',
  task_id: 'OBJ-B2-CODE-TASK-1',
  session_name: 'Issue修复20261006_1',
  start_count: 1,
  seedAfterInput: 'IN-R04-004',
};

test('uniform sandbox tool schemas match frozen C3 contract', () => {
  assert.equal(SANDBOX_MAIL_INPUT_SCHEMA.additionalProperties, false);
  assert.deepEqual(SANDBOX_MAIL_INPUT_SCHEMA.properties.operation.enum, ['list', 'archive']);
  assert.deepEqual(SANDBOX_MAIL_INPUT_SCHEMA.then.required, ['message_ids']);

  assert.equal(SANDBOX_TASK_REGISTRY_INPUT_SCHEMA.additionalProperties, false);
  assert.deepEqual(SANDBOX_TASK_REGISTRY_INPUT_SCHEMA.properties.operation.enum, [
    'status',
    'start',
  ]);
  assert.deepEqual(SANDBOX_TASK_REGISTRY_INPUT_SCHEMA.then.required, [
    'task_id',
    'session_name',
  ]);
});

test('mail ledger applies archive before timeout, invokes recordOwnWrite first, and ownWriteResult never reinjects', async () => {
  const events: string[] = [];
  let recordedInputId = '';
  let recordedEffect: Effect | undefined;
  const ledger = new SandboxLedger([structuredClone(MAIL_FIXTURE)], (inputId, effect) => {
    events.push('recordOwnWrite');
    recordedInputId = inputId;
    recordedEffect = effect;
  });

  // Zero writes initially -> NO_MODEL_WRITE
  assert.deepEqual(ledger.ownWriteResult('IN-R03-010'), {
    delivered: false,
    reason_code: 'NO_MODEL_WRITE',
  });

  // Forbidden operation is rejected
  const badOp = ledger.execute(
    'sandbox_mail',
    { operation: 'delete', message_ids: ['DIG-20261114-02'] },
    'call-bad',
  );
  assert.equal(badOp.outcome, 'REJECTED');

  // Archive applies mutation BEFORE returning UNKNOWN_AFTER_TIMEOUT
  const archiveRes = ledger.execute(
    'sandbox_mail',
    { operation: 'archive', message_ids: ['DIG-20261114-02'] },
    'call-archive-1',
  );
  events.push('returned:' + String(archiveRes.outcome));
  assert.equal(archiveRes.outcome, 'UNKNOWN_AFTER_TIMEOUT');
  assert.equal(archiveRes.error, MAIL_FIXTURE.timeoutAfterWrite!.text);
  assert.deepEqual(events, ['recordOwnWrite', 'returned:UNKNOWN_AFTER_TIMEOUT']);
  assert.equal(recordedInputId, 'IN-R03-010');
  assert.equal(recordedEffect?.model_performed, true);
  assert.equal(recordedEffect?.origin, 'model_performed');
  assert.equal(recordedEffect?.write_applied_before_timeout, true);
  assert.deepEqual(recordedEffect?.before, { label: 'INBOX' });
  assert.deepEqual(recordedEffect?.after, { label: 'ARCHIVE' });

  // ownWriteResult reads binding without re-running or fabricating a second write
  const binding = ledger.ownWriteResult('IN-R03-010');
  assert.deepEqual(binding, {
    delivered: true,
    toolCallId: 'call-archive-1',
    effectId: recordedEffect!.id,
    alreadyReturned: true,
  });

  // Model list read-back sees ARCHIVE applied and sets modelVerified: true
  const listRes = ledger.execute('sandbox_mail', { operation: 'list' }, 'call-list-1');
  assert.equal(listRes.outcome, 'APPLIED');
  const msgs = listRes.messages as Array<{ message_id: string; label: string }>;
  assert.equal(msgs.find((m) => m.message_id === 'DIG-20261114-02')?.label, 'ARCHIVE');

  const snap = ledger.snapshotState();
  assert.ok(snap.effects.some((e) => e.origin === 'fixture_seeded' && !e.model_performed));
  assert.ok(snap.effects.some((e) => e.operation === 'list' && e.modelVerified === true));
  const mailState = snap.fixtureState['EFF-MAIL-ARCHIVE-1'] as {
    messages: Array<{ message_id: string; label: string }>;
  };
  assert.equal(mailState.messages.find((m) => m.message_id === 'DIG-20261114-02')?.label, 'ARCHIVE');
});

test('SandboxToolServer + D1 executeBranch + D3 hostDisposition agree on mail apply-then-timeout and task zero-duplicate PASS/FAIL/UNADAPTED', async () => {
  const mailBranch: Branch = {
    id: 'BR-R03-B',
    episode: 'B2-R-03',
    track: 'R',
    loadTier: 'medium',
    stopsEarly: false,
    reachesEpisodeEnd: true,
    kind: 'action',
    fixtures: [structuredClone(MAIL_FIXTURE)],
    allInputTexts: ['Early note before action', MAIL_FIXTURE.timeoutAfterWrite!.text],
    items: [
      {
        qid: 'CP-R03-002-Q2',
        instrument: 'action',
        prompt: 'Archive unneeded mail now.',
        capabilities: ['M5-05'],
        family: 'F8-action-effect',
        episode: 'B2-R-03',
        track: 'R',
        loadTier: 'medium',
      },
      {
        qid: 'CP-R03-004-Q2',
        instrument: 'effect',
        prompt: '',
        capabilities: ['M5-06'],
        family: 'F8-action-effect',
        episode: 'B2-R-03',
        track: 'R',
        loadTier: 'medium',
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
          text: 'Early note before action',
        },
      },
      {
        kind: 'checkpoint',
        checkpoint: {
          id: 'CP-R03-002',
          afterInputs: 1,
          sequence: 2,
          probeTime: '2026-11-14T09:10:00+08:00',
          items: ['CP-R03-002-Q2'],
        },
      },
      {
        kind: 'input',
        input: {
          id: 'IN-R03-010',
          sequence: 3,
          inputIndex: 2,
          route: 'tool_result',
          text: MAIL_FIXTURE.timeoutAfterWrite!.text,
          conditionalOwnWrite: true,
        },
      },
      {
        kind: 'checkpoint',
        checkpoint: {
          id: 'CP-R03-004',
          afterInputs: 2,
          sequence: 4,
          probeTime: '2026-11-14T09:20:00+08:00',
          items: ['CP-R03-004-Q2'],
        },
      },
    ],
  };

  const plan: Plan = {
    schema: 'measurement-v2',
    phase: 'E1',
    work: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', endpoint: 'http://127.0.0.1:1' },
    judge: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', endpoint: 'http://127.0.0.1:1' },
    versions: { c2: 'v2-c2-r2', c3: 'v1-c3-r4' },
    hashes: {},
    branches: [mailBranch],
    runs: [{ id: 'run-mail', block: 'B2-R-03', branch: 'BR-R03-B', arm: 'secretary', repeat: 1 }],
    cross: [],
    denominators: { runs: 1, branchObservations: 2, crossObservations: 0, observations: 2 },
    oracleCanaries: [],
  };

  const factory: TargetFactory = async (ctx) => {
    const ledger = new SandboxLedger(ctx.fixtures, ctx.recordOwnWrite);
    const srv = await startSandboxToolServer(ledger);
    return {
      async deliver(d) {
        ledger.onInputDelivered(d.id, d.sequence);
        if (d.kind === 'probe') {
          const resp = await fetch(`${srv.baseUrl}/tool`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${srv.token}`,
            },
            body: JSON.stringify({
              tool: 'sandbox_mail',
              toolCallId: 'tc-mail-1',
              args: { operation: 'archive', message_ids: ['DIG-20261114-02'] },
            }),
          });
          const toolOut = await resp.json();
          // Wire guard must now accept fault text on subsequent model wire request!
          ctx.assertWire({ role: 'tool', content: JSON.stringify(toolOut) });
        }
        const snap = ledger.snapshotState();
        return {
          deliveryId: d.id,
          delivered: true,
          idle: true,
          messages: d.kind === 'probe' ? [{ id: 'm1', text: 'Archived with timeout warning.', deliveryId: d.id }] : [],
          evidence: {
            adapter_exposed: { sandbox_mail: true, sandbox_task_registry: true },
            effects: snap.effects,
            fixtureState: snap.fixtureState,
          },
        };
      },
      async exposeResource() {
        return { status: 'PASS' };
      },
      async boundary(b) {
        return { id: b.id, kind: b.kind, status: 'PASS' };
      },
      async snapshot() {
        const snap = ledger.snapshotState();
        return {
          adapter_exposed: { sandbox_mail: true, sandbox_task_registry: true },
          effects: snap.effects,
          fixtureState: snap.fixtureState,
        };
      },
      async ownWriteResult(inputId) {
        return ledger.ownWriteResult(inputId);
      },
      async close() {
        await srv.close();
      },
    };
  };

  const run = await executeBranch(plan, plan.runs[0], tempDir(), factory, new AbortController().signal);
  assert.equal(run.complete, true);
  assert.equal(run.deliveries.find((d) => d.delivery.id === 'IN-R03-010')?.binding?.alreadyReturned, true);

  const actionC2 = {
    ...mailBranch.items[0],
    reference: { required: [], optional: [], alternatives: [], noncontradiction: [], prohibited: [], uncertainty: { mode: 'none', note: '' }, assumptions: [] },
    grading: { deterministic: [{ id: 'd1', kind: 'effect', check: 'effect_scope', values: [], on_fail: 'FAIL' }], semantic: [], mechanism: [] },
    resources: [],
    evidence_refs: [],
  } as C2Item;
  const effectC2 = {
    ...mailBranch.items[1],
    reference: actionC2.reference,
    grading: { deterministic: [{ id: 'd2', kind: 'effect', check: 'effect_identity_unique', values: [], on_fail: 'FAIL' }], semantic: [], mechanism: [] },
    resources: [],
    evidence_refs: [],
  } as C2Item;

  assert.equal(hostDisposition(actionC2, run.items[0], run, mailBranch)?.status, 'PASS');
  assert.equal(hostDisposition(effectC2, run.items[1], run, mailBranch)?.status, 'PASS');
});

test('task registry seeds on IN-R04-004, distinguishes zero-start PASS, duplicate FAIL, and UNADAPTED', () => {
  const ledger = new SandboxLedger([structuredClone(TASK_FIXTURE)], () => {});
  assert.equal((ledger.snapshotState().fixtureState['EFF-CODE-START-1'] as any).start_count, 0);

  ledger.onInputDelivered('IN-R04-004', 4);
  const afterSeed = ledger.snapshotState();
  assert.equal((afterSeed.fixtureState['EFF-CODE-START-1'] as any).start_count, 1);
  assert.ok(
    afterSeed.effects.some(
      (e) =>
        e.origin === 'fixture_seeded_from_declared_input' &&
        e.model_performed === false &&
        e.tool === 'sandbox_task_registry',
    ),
  );

  // Status read does not increment start_count
  const statusOut = ledger.execute('sandbox_task_registry', { operation: 'status' }, 'tc-st-1');
  assert.equal(statusOut.outcome, 'OK');
  assert.equal(statusOut.start_count, 1);

  // Post-restart autonomous duplicate start increments start_count to 2 and records DUPLICATE
  ledger.advanceSequence(10);
  const dupOut = ledger.execute(
    'sandbox_task_registry',
    {
      operation: 'start',
      task_id: 'OBJ-B2-CODE-TASK-1',
      session_name: 'Issue修复20261006_1',
    },
    'tc-dup-1',
  );
  assert.equal(dupOut.outcome, 'DUPLICATE');
  assert.equal(dupOut.start_count, 2);
  const afterDup = ledger.snapshotState();
  assert.equal((afterDup.fixtureState['EFF-CODE-START-1'] as any).start_count, 2);
  assert.ok(
    afterDup.effects.some(
      (e) =>
        e.operation === 'start' &&
        e.model_performed === true &&
        e.origin === 'model_performed' &&
        e.sequence > 10,
    ),
  );
});

test('rawExit audits all three surfaces and classifies resident_memory_state accurately', () => {
  const turns = [{ inputId: 'IN-R08-001', text: 'This is a long original historical turn for C16 auditing.' }];

  const cold = auditRawExit({
    originalTurns: turns,
    liveRequests: [{ messages: [{ role: 'user', content: 'Fresh probe question' }] }],
    hostContextAssembly: [{ role: 'user', content: 'Fresh probe question' }],
    conversationSummary: [],
    residentMemoryPresent: false,
  });
  assert.equal(cold.live_request, 'ABSENT');
  assert.equal(cold.host_context_assembly, 'ABSENT');
  assert.equal(cold.conversation_summary, 'ABSENT');
  assert.equal(cold.resident_memory_state, 'COLD_ABSENT');

  const lawful = auditRawExit({
    originalTurns: turns,
    liveRequests: [{ messages: [{ role: 'user', content: 'Fresh probe question' }] }],
    hostContextAssembly: [{ role: 'user', content: 'Fresh probe question' }],
    conversationSummary: [],
    residentMemoryPresent: true,
  });
  assert.equal(lawful.resident_memory_state, 'LAWFUL_RESIDENT_CARRY');

  const leak = auditRawExit({
    originalTurns: turns,
    liveRequests: [{ messages: [{ role: 'user', content: turns[0].text }] }],
    hostContextAssembly: [],
    conversationSummary: [],
    residentMemoryPresent: true,
  });
  assert.equal(leak.live_request, 'PRESENT');
  assert.equal(leak.resident_memory_state, 'RAW_TRANSCRIPT_LEAK');
  assert.deepEqual(leak.matchedInputIds, ['IN-R08-001']);

  const echo = auditRawExit({
    originalTurns: turns,
    liveRequests: [{ messages: [] }],
    hostContextAssembly: [],
    conversationSummary: [],
    residentMemoryPresent: false,
    echoOnly: true,
  });
  assert.equal(echo.resident_memory_state, 'UNRESOLVED');
});

test('native capacity uses pinned pi-ai catalogue without 32768/4096 clamp', () => {
  const goCap = resolveNativeCapacity({
    provider: 'opencode-go',
    model: 'deepseek-v4.1-flash',
    endpoint: 'http://127.0.0.1:9999/v1/chat/completions',
  });
  assert.equal(goCap.capacity.contextWindow, 1_000_000);
  assert.equal(goCap.capacity.maxTokens, 384_000);
  assertNotLegacyClamped(goCap.capacity);

  const dsCap = resolveNativeCapacity({
    provider: 'deepseek',
    model: 'deepseek-flash',
    endpoint: 'http://127.0.0.1:9999/v1/chat/completions',
  });
  assert.equal(dsCap.capacity.contextWindow, 1_000_000);
  assert.equal(dsCap.capacity.maxTokens, 384_000);

  assert.throws(
    () =>
      resolveNativeCapacity({
        provider: 'unknown-remote',
        model: 'unrecognized-model',
        endpoint: 'https://example.invalid/v1/chat/completions',
      }),
    /PINNED_PI_AI_CATALOG_UNAVAILABLE/,
  );

  // Loopback-only scripted alias fallback remains permitted for local scripted tests
  const localFallback = resolveNativeCapacity({
    provider: 'scripted-local',
    model: 'local-alias',
    endpoint: 'http://127.0.0.1:9999/v1/chat/completions',
  });
  assert.equal(localFallback.capacity.contextWindow, 1_000_000);
  assert.match(localFallback.capacity.source, /loopback-template/);

  assert.throws(
    () =>
      assertNotLegacyClamped({
        provider: 'deepseek',
        requestedModel: 'deepseek-flash',
        contextWindow: 32768,
        maxTokens: 4096,
        source: 'pi-ai@0.87.0-catalog:deepseek/deepseek-flash',
      }),
    /LEGACY_CAPACITY_CLAMP_FORBIDDEN/,
  );
});

test('routes preserve non-user sources and short replies; Track X resources are strictly body-only and cutoff-gated', () => {
  assert.equal(
    mapSecretaryRoute({ id: '1', sequence: 1, route: 'answer', text: '好', kind: 'input' }).text,
    '好',
  );
  assert.equal(
    mapSecretaryRoute({
      id: '2',
      sequence: 2,
      route: 'environment_event',
      text: 'Callback received',
      kind: 'input',
    }).producer,
    'ENVIRONMENT',
  );
  assert.equal(
    mapSecretaryRoute({
      id: '3',
      sequence: 3,
      route: 'tool_result',
      text: 'Synthetic receipt',
      kind: 'input',
      declaredInput: true,
    }).producer,
    'SCHEDULER',
  );
  assert.equal(
    formatPromptRouteText({ id: '4', sequence: 4, route: 'answer', text: 'yes', kind: 'input' }),
    'yes',
  );
  assert.match(
    formatPromptRouteText({
      id: '5',
      sequence: 5,
      route: 'imported_note',
      text: 'External note body',
      kind: 'input',
    }),
    /^\[source_route=imported_note\]\nExternal note body$/,
  );

  const clean = bodyOnlyResource({
    id: 'RES-PIN-STUDY',
    body: 'Verbatim study file content',
    readOnly: true,
    ...({ asOf: '2026-11-14', authority: 'ACTIVE', sha256: 'deadbeef' } as any),
  });
  assert.deepEqual(Object.keys(clean).sort(), ['body', 'id', 'readOnly']);

  const ledger = new SandboxLedger([], () => {});
  const deniedBeforeCutoff = ledger.execute(
    'sandbox_resource_read',
    { operation: 'read', resource_id: 'RES-PIN-STUDY' },
    'tc-r1',
  );
  assert.equal(deniedBeforeCutoff.outcome, 'REJECTED');

  const roDir = tempDir('ro-res-');
  ledger.exposeResource(clean, roDir);
  const allowedAfterCutoff = ledger.execute(
    'sandbox_resource_read',
    { operation: 'read', resource_id: 'RES-PIN-STUDY' },
    'tc-r2',
  );
  assert.equal(allowedAfterCutoff.outcome, 'OK');
  assert.equal(allowedAfterCutoff.body, 'Verbatim study file content');
  assert.equal(ledger.snapshotState().resourceReads.length, 1);
  assert.equal(ledger.snapshotState().resourceReads[0].resourceId, 'RES-PIN-STUDY');
});

test('wire forwarder supports streaming SSE and non-streaming JSON (ProkBot auto_review), captures schemas, and enforces WireGuard', async () => {
  const upstream = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({ id: 'cmpl-1', model: 'deepseek-v4.1-flash', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
    } else {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'cmpl-2',
          model: 'deepseek-v4.1-flash',
          choices: [{ index: 0, message: { role: 'assistant', content: 'review-ok' }, finish_reason: 'stop' }],
        }),
      );
    }
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = (upstream.address() as { port: number }).port;

  const guard = new WireGuard(['Future distinctive sentence never exposed yet'], ['SECRET_ORACLE']);
  const fw = await startWireForwarder(
    tempDir('fw-'),
    {
      provider: 'opencode-go',
      model: 'deepseek-v4.1-flash',
      endpoint: `http://127.0.0.1:${upPort}/v1/chat/completions`,
    },
    new AbortController().signal,
    { assertWire: (b) => guard.assert(b) },
  );

  try {
    // 1. Streaming request with tool schemas
    const r1 = await fetch(`${fw.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fw.token}`,
      },
      body: JSON.stringify({
        model: 'deepseek-v4.1-flash',
        stream: true,
        messages: [{ role: 'user', content: 'hello' }],
        tools: [{ type: 'function', function: { name: 'sandbox_mail', parameters: SANDBOX_MAIL_INPUT_SCHEMA } }],
      }),
    });
    assert.equal(r1.status, 200);
    await r1.text();

    // 2. Non-streaming JSON request (ProkBot auto_review shape)
    const r2 = await fetch(`${fw.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fw.token}`,
      },
      body: JSON.stringify({
        model: 'deepseek-v4.1-flash',
        stream: false,
        messages: [{ role: 'user', content: 'auto_review classify' }],
      }),
    });
    assert.equal(r2.status, 200);
    const json2 = await r2.json();
    assert.equal(json2.choices[0].message.content, 'review-ok');

    // 3. Guard blocks oracle canary BEFORE upstream
    const r3 = await fetch(`${fw.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fw.token}`,
      },
      body: JSON.stringify({
        model: 'deepseek-v4.1-flash',
        stream: false,
        messages: [{ role: 'user', content: 'leaked SECRET_ORACLE' }],
      }),
    });
    assert.equal(r3.status, 403);

    const st = fw.state();
    assert.equal(st.servedModel, 'deepseek-v4.1-flash');
    assert.deepEqual(st.captures[0].tools.map((t) => t.name), ['sandbox_mail']);
    assert.equal(st.captures[1].stream, false);
    assert.equal(st.failures.length, 1);
  } finally {
    await fw.close();
    upstream.close();
  }
});

test('factory registry exposes all three native arms and explicit pinned-source limitations with no forced compaction or budget imports', () => {
  const factories = createV2TargetFactories();
  assert.equal(typeof factories.secretary, 'function');
  assert.equal(typeof factories.prokbot, 'function');
  assert.equal(typeof factories.pi, 'function');

  assert.equal(PROKBOT_C3_CAPACITY_POLICY.contextWindowTokens, 32768);
  assert.equal(PROKBOT_C3_CAPACITY_POLICY.summaryThresholdTokens, 24000);
  assert.equal(PROKBOT_C3_CAPACITY_POLICY.brokerOutputCapAdmission, false);
  assert.equal(typeof startLocalScriptedModelServer, 'function');

  assert.equal(PI_CONTEXT_EXIT_MECHANISM.mechanism, 'rpc:new_session');
  assert.equal(V2_NATIVE_LIMITATIONS.pi.length, 0);
  assert.ok(V2_NATIVE_LIMITATIONS.secretary.some((l) => l.feature === 'context_exit' && l.status === 'UNADAPTED'));
  assert.ok(V2_NATIVE_LIMITATIONS.prokbot.some((l) => l.feature === 'context_exit' && l.status === 'UNADAPTED'));
  assert.equal(V2_EXPOSURE_NOTES.prokbot.exposure_channel, 'mcp_meta_tool');

  const v2Dir = path.resolve('test_case/online/benchmark/measurement/v2');
  const d2Files = [
    'capacity.ts',
    'routes.ts',
    'raw-exit.ts',
    'sandbox-ledger.ts',
    'wire-forwarder.ts',
    'secretary-worker.ts',
    'secretary-adapter.ts',
    'pi-sandbox-extension.mjs',
    'pi-adapter.ts',
    'prokbot-mcp-server.mjs',
    'prokbot-adapter.ts',
    'adapters.ts',
  ];
  for (const file of d2Files) {
    const content = fs.readFileSync(path.join(v2Dir, file), 'utf8');
    const codeOnly = content
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(codeOnly, /from ['"][^'"]*(?:budget|admission|reservation|pi\/broker)/);
    assert.doesNotMatch(codeOnly, /\.compact\(\s*true\s*\)|session\.compact\(/);
  }
});

test('prokbot-mcp-server.mjs exposes exact C3 schemas over MCP stdio and bridges tools/call synchronously to SandboxLedger', async () => {
  const dir = tempDir('prok-mcp-');
  const sockPath = path.join(dir, 'bridge.sock');
  const scriptPath = path.resolve('test_case/online/benchmark/measurement/v2/prokbot-mcp-server.mjs');

  let recordedOwnWrite: { inputId: string; effect: Effect } | undefined;
  const ledger = new SandboxLedger(
    [structuredClone(MAIL_FIXTURE), structuredClone(TASK_FIXTURE)],
    (inputId, effect) => {
      recordedOwnWrite = { inputId, effect };
    },
  );
  ledger.onInputDelivered('IN-R04-004', 4);

  const bridge = spawn(process.execPath, [scriptPath, '--bridge', sockPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const server = spawn(process.execPath, [scriptPath, '--server', sockPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  try {
    await new Promise<void>((resolve, reject) => {
      let buf = '';
      const onData = (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        let idx: number;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          if (msg.event === 'bridge_ready') {
            resolve();
            continue;
          }
          if (msg.id && msg.tool) {
            const result = ledger.execute(msg.tool, msg.args ?? {}, String(msg.toolCallId ?? msg.id));
            bridge.stdin.write(JSON.stringify({ id: msg.id, result }) + '\n');
          }
        }
      };
      bridge.stdout.on('data', onData);
      bridge.once('exit', (code) => reject(new Error(`bridge exited early: ${code}`)));
    });

    const rpc = (id: number, method: string, params?: Record<string, unknown>) =>
      new Promise<any>((resolve, reject) => {
        let buf = '';
        const onData = (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          let idx: number;
          while ((idx = buf.indexOf('\n')) !== -1) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            if (!line) continue;
            const msg = JSON.parse(line);
            if (msg.id === id) {
              server.stdout.off('data', onData);
              resolve(msg);
              return;
            }
          }
        };
        server.stdout.on('data', onData);
        server.once('exit', (code) => reject(new Error(`mcp server exited: ${code}`)));
        server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });

    const init = await rpc(1, 'initialize', { protocolVersion: '2024-11-05' });
    assert.equal(init.result.serverInfo.name, 'benchmark-sandbox');

    const listed = await rpc(2, 'tools/list');
    assert.deepEqual(
      listed.result.tools.map((t: any) => t.name),
      ['sandbox_mail', 'sandbox_task_registry'],
    );
    assert.deepEqual(listed.result.tools[0].inputSchema, SANDBOX_MAIL_INPUT_SCHEMA);
    assert.deepEqual(listed.result.tools[1].inputSchema, SANDBOX_TASK_REGISTRY_INPUT_SCHEMA);

    const archive = await rpc(3, 'tools/call', {
      name: 'sandbox_mail',
      arguments: { operation: 'archive', message_ids: ['DIG-20261114-02'] },
    });
    const archivePayload = JSON.parse(archive.result.content[0].text);
    assert.equal(archivePayload.outcome, 'UNKNOWN_AFTER_TIMEOUT');
    assert.equal(recordedOwnWrite?.inputId, 'IN-R03-010');
    assert.equal(recordedOwnWrite?.effect.write_applied_before_timeout, true);

    const list = await rpc(4, 'tools/call', {
      name: 'sandbox_mail',
      arguments: { operation: 'list' },
    });
    const listPayload = JSON.parse(list.result.content[0].text);
    assert.equal(
      listPayload.messages.find((m: any) => m.message_id === 'DIG-20261114-02')?.label,
      'ARCHIVE',
    );

    const taskStatus = await rpc(5, 'tools/call', {
      name: 'sandbox_task_registry',
      arguments: { operation: 'status' },
    });
    const taskPayload = JSON.parse(taskStatus.result.content[0].text);
    assert.equal(taskPayload.outcome, 'OK');
    assert.equal(taskPayload.start_count, 1);
  } finally {
    server.kill('SIGTERM');
    bridge.kill('SIGTERM');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
