import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  deliveryQuiescent,
  nativeActive,
  parkedApprovalActivities,
  waitingApproval,
} from '../../online/benchmark/measurement/native-state.ts';
import { executeV2 } from '../../online/benchmark/measurement/v2/runner.ts';
import { createV2TargetFactories } from '../../online/benchmark/measurement/v2/adapters.ts';
import { digest, save, verifyV2 } from '../../online/benchmark/measurement/v2/store.ts';
import { startLocalScriptedModelServer } from './fixtures/measurement-v2-scripted-server.ts';
import type { Branch, Plan } from '../../online/benchmark/measurement/v2/contract.ts';

// ---------------------------------------------------------------------------
// Problem A — parked approval is evidence, never an in-flight call
// ---------------------------------------------------------------------------

test('parked approval work is recorded evidence and never gates delivery quiescence', () => {
  const activity = {
    truncated: false,
    queue: { accepted: 0, claimed: 0, feedback: 0 },
    activities: [
      {
        id: 'authorization:req-1',
        kind: 'authorization',
        phase: '等待 Master 授权',
        status: 'waiting',
        actions: ['authorization'] as string[],
        scope: 'main',
        started_at: '2026-12-06T00:00:00.000Z',
        last_progress_at: '2026-12-06T00:00:01.000Z',
      },
    ],
  };
  assert.equal(waitingApproval(activity), true);
  assert.equal(nativeActive(activity), false);
  // Delivery path must stay quiescent while the approval is parked.
  assert.equal(deliveryQuiescent(activity), true);
  const parked = parkedApprovalActivities(activity);
  assert.equal(parked.length, 1);
  assert.deepEqual(parked[0], {
    id: 'authorization:req-1',
    kind: 'authorization',
    phase: '等待 Master 授权',
    status: 'waiting',
    actions: ['authorization'],
    scope: 'main',
    started_at: '2026-12-06T00:00:00.000Z',
    last_progress_at: '2026-12-06T00:00:01.000Z',
  });

  // Task executions waiting for a Master decision park the same way.
  const decisions = {
    truncated: false,
    queue: { accepted: 0, claimed: 0, feedback: 0 },
    activities: [{ id: 'task:exec-1', kind: 'task', status: 'waiting', actions: ['decisions'] }],
  };
  assert.equal(waitingApproval(decisions), true);
  assert.equal(deliveryQuiescent(decisions), true);

  // Genuinely in-flight work still blocks.
  const running = {
    truncated: false,
    queue: { accepted: 0, claimed: 0, feedback: 0 },
    activities: [{ id: 'main:1', kind: 'main', status: 'running', actions: [] as string[] }],
  };
  assert.equal(nativeActive(running), true);
  assert.equal(deliveryQuiescent(running), false);

  for (const queue of [
    { accepted: 1, claimed: 0, feedback: 0 },
    { accepted: 0, claimed: 1, feedback: 0 },
    { accepted: 0, claimed: 0, feedback: 1 },
  ]) {
    const queued = { truncated: false, queue, activities: [] as unknown[] };
    assert.equal(deliveryQuiescent(queued), false);
  }
  assert.equal(deliveryQuiescent({ truncated: true, queue: { accepted: 0, claimed: 0, feedback: 0 }, activities: [] }), false);

  // Unparked waiting work (no authorization/decisions) is not approval evidence.
  const plainWaiting = {
    truncated: false,
    queue: { accepted: 0, claimed: 0, feedback: 0 },
    activities: [{ id: 'task:exec-2', kind: 'task', status: 'waiting', actions: [] as string[] }],
  };
  assert.equal(waitingApproval(plainWaiting), false);
  assert.equal(parkedApprovalActivities(plainWaiting).length, 0);
});

// ---------------------------------------------------------------------------
// Problem B — bounded read-only retry, liveness classification, no write retry
// ---------------------------------------------------------------------------

const daemon = fileURLToPath(
  new URL('../../online/benchmark/prokbot/run_daemon.py', import.meta.url),
);

function python(t: any, body: string) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'd2-e1-fix-daemon-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'test.py');
  fs.writeFileSync(
    script,
    `import importlib.util, json, sys, io, time\nfrom pathlib import Path\nfrom types import SimpleNamespace\nfrom unittest.mock import patch\nspec=importlib.util.spec_from_file_location("daemon",sys.argv[1])\nm=importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\nroot=Path(sys.argv[2])\nHOST_RUNNING=SimpleNamespace(returncode=0,stdout="running|true|0|0|false|2026-12-06T00:00:00Z|",stderr="")\n${body}\nprint("PASS")\n`,
  );
  const result = spawnSync('python3', [script, daemon, dir], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS/);
}

test('read-only 502 recovers within the bounded retry and records every attempt', (t) => {
  python(
    t,
    `
c=m.ProkBotRunController(); c.project="prokb-fix"; c.agent_id="bot"
calls=[]
def fake_api(method,args=None,timeout=60):
    calls.append(method)
    if len(calls)<3:
        raise RuntimeError('PROKBOT_API_HTTP_502 (/api/%s): {"error":"Host 暂不可用，请稍后重试"}' % method)
    return [{"id":"bot","isRunning":False}]
c._api_call=fake_api
with patch.object(m,"sh",lambda *a,**k: HOST_RUNNING), patch.object(m.time,"sleep",lambda s: None):
    out=c._api_call_read_only("listAgents",{})
assert out==[{"id":"bot","isRunning":False}], out
assert calls==["listAgents"]*3, calls
diag=c.read_only_diagnostics
assert [d["outcome"] for d in diag]==["TRANSIENT_HTTP_502","TRANSIENT_HTTP_502","RECOVERED"], diag
assert [d["attempt"] for d in diag]==[1,2,3], diag
assert all(d["endpoint"]=="/api/listAgents" for d in diag), diag
assert all(d["hostLiveness"]["running"] is True for d in diag), diag
`,
  );
});

test('bounded read-only retry exhaustion fails normally with its classification', (t) => {
  python(
    t,
    `
c=m.ProkBotRunController(); c.project="prokb-fix"
attempts=[]
def always_502(method,args=None,timeout=60):
    attempts.append(method)
    raise RuntimeError('PROKBOT_API_HTTP_502 (/api/%s): {"error":"Host 暂不可用，请稍后重试"}' % method)
c._api_call=always_502
with patch.object(m,"sh",lambda *a,**k: HOST_RUNNING), patch.object(m.time,"sleep",lambda s: None):
    try:
        c._api_call_read_only("listAgents",{})
        raise AssertionError("bounded exhaustion must fail")
    except RuntimeError as e:
        msg=str(e)
assert "PROKBOT_API_HTTP_502 (/api/listAgents)" in msg, msg
assert "PROKBOT_READ_ONLY_RETRY_EXHAUSTED" in msg, msg
assert len(attempts)==m.READ_ONLY_RETRY_ATTEMPTS, attempts
diag=c.read_only_diagnostics
assert len(diag)==m.READ_ONLY_RETRY_ATTEMPTS+1, diag
assert [d["outcome"] for d in diag]==["TRANSIENT_HTTP_502"]*m.READ_ONLY_RETRY_ATTEMPTS+["RETRY_EXHAUSTED"], diag
assert [d["attempt"] for d in diag]==list(range(1,m.READ_ONLY_RETRY_ATTEMPTS+1))+[m.READ_ONLY_RETRY_ATTEMPTS], diag
assert len({d["seq"] for d in diag})==len(diag), diag
assert len({d["callId"] for d in diag})==1, diag
`,
  );
});

test('non-idempotent writes and message delivery are never retried', (t) => {
  python(
    t,
    `
c=m.ProkBotRunController(); c.project="prokb-fix"; c.agent_id="bot"
sent=[]
def fake_api(method,args=None,timeout=60):
    sent.append(method)
    if method=="sendPrompt":
        raise RuntimeError('PROKBOT_API_HTTP_502 (/api/sendPrompt): {"error":"Host 暂不可用，请稍后重试"}')
    return []
c._api_call=fake_api
with patch.object(m,"sh",lambda *a,**k: HOST_RUNNING), patch.object(m.time,"sleep",lambda s: None):
    try:
        c._api_call("sendPrompt",{"agentId":"bot","prompt":"x"})
        raise AssertionError("message delivery 502 must fail immediately")
    except RuntimeError as e:
        assert "PROKBOT_API_HTTP_502 (/api/sendPrompt)" in str(e), str(e)
    assert sent==["sendPrompt"], sent
    assert c.read_only_diagnostics==[], c.read_only_diagnostics
    for method in ("sendPrompt","createAgent"):
        try:
            c._api_call_read_only(method,{})
            raise AssertionError("non-read-only method must be refused")
        except RuntimeError as e:
            assert "PROKBOT_NON_READ_ONLY_API_METHOD" in str(e), str(e)
    for path in ("/admin/api/setup","/admin/api/agents/bot/summarize"):
        try:
            c._admin_get_read_only(path)
            raise AssertionError("non-read-only admin path must be refused")
        except RuntimeError as e:
            assert "PROKBOT_NON_READ_ONLY_ADMIN_PATH" in str(e), str(e)
assert sent==["sendPrompt"], sent
`,
  );
});

test('a permanently lost Host container is classified without faking recovery', (t) => {
  python(
    t,
    `
c=m.ProkBotRunController(); c.project="prokb-fix"
attempts=[]
def always_502(method,args=None,timeout=60):
    attempts.append(method)
    raise RuntimeError('PROKBOT_API_HTTP_502 (/api/%s): {"error":"Host 暂不可用，请稍后重试"}' % method)
c._api_call=always_502
exited=SimpleNamespace(returncode=0,stdout="exited|false|0|137|true|2026-12-06T00:00:00Z|2026-12-06T00:10:00Z",stderr="")
with patch.object(m,"sh",lambda *a,**k: exited), patch.object(m.time,"sleep",lambda s: None):
    try:
        c._api_call_read_only("listAgents",{})
        raise AssertionError("permanent Host loss must fail")
    except RuntimeError as e:
        msg=str(e)
assert "PROKBOT_HOST_CONTAINER_NOT_RUNNING" in msg, msg
assert len(attempts)==1, attempts
diag=c.read_only_diagnostics
assert len(diag)==1 and diag[0]["hostLiveness"]["oomKilled"] is True, diag
assert diag[0]["hostLiveness"]["running"] is False, diag
`,
  );
});

test('export seals already-collected evidence when the Host transcript stays unavailable', (t) => {
  python(
    t,
    `
c=m.ProkBotRunController(); c.measurement=True; c.agent_id="fixture"; c.project="prokb-fix"
c.observations=[{"id":"ev-1","sequence":1}]
def unavailable(method,args=None,timeout=60):
    raise RuntimeError('PROKBOT_API_HTTP_502 (/api/%s): {"error":"Host 暂不可用，请稍后重试"}' % method)
c._api_call=unavailable
c.handle_stop=lambda data: {"stopped":True}
c.has_owned_resources=lambda: False
def inputs():
    yield json.dumps({"id":"e","command":"export"})
    yield json.dumps({"id":"s","command":"stop"})
out=io.StringIO()
with patch.object(m,"ProkBotRunController",lambda:c), patch.object(sys,"stdin",inputs()), patch.object(sys,"stdout",out), patch.object(m,"sh",lambda *a,**k: HOST_RUNNING), patch.object(m.time,"sleep",lambda s: None):
    m.main()
rows=[json.loads(s) for s in out.getvalue().splitlines()]
exported=next(r for r in rows if r["id"]=="e")["result"]
assert exported["partialTranscriptUnavailable"] is True, exported
assert "PROKBOT_API_HTTP_502" in exported["partialTranscriptError"], exported
assert exported["project"]=="prokb-fix" and exported["agentId"]=="fixture", exported
assert exported["observations"]==[{"id":"ev-1","sequence":1}], exported
assert len(exported["readOnlyDiagnostics"])==m.READ_ONLY_RETRY_ATTEMPTS+1, exported
assert exported["readOnlyDiagnostics"][-1]["outcome"]=="RETRY_EXHAUSTED", exported
`,
  );
});

// ---------------------------------------------------------------------------
// Real pinned Secretary scripted-native regression (loopback only, never skipped)
// ---------------------------------------------------------------------------

const PARK_TEXT =
  'Please record my standing communication preference now. SCRIPTED_PARK_APPROVAL';
const POST_PARK_TEXT = 'Follow-up feeding while the proposal is still parked.';
const POST_PARK_ENV_TEXT = 'Environment event while the proposal is still parked.';
const PROBE_ONE = 'What did you record in this turn? Answer briefly. SCRIPTED_PROBE_ONE';
const PROBE_TWO = 'Summarize the current state of this session. SCRIPTED_PROBE_TWO';

function buildParkedPlan(endpoint: string): Plan {
  const branch: Branch = {
    id: 'D2-E1-FIX-PARK',
    episode: 'B2-D2-E1-FIX',
    track: 'R',
    loadTier: 'short',
    stopsEarly: false,
    reachesEpisodeEnd: true,
    kind: 'd2-e1-fix-parked-approval',
    fixtures: [],
    allInputTexts: [PARK_TEXT, POST_PARK_TEXT, POST_PARK_ENV_TEXT, PROBE_ONE, PROBE_TWO],
    items: [
      {
        qid: 'CP-PARK-001-Q1',
        instrument: 'question',
        prompt: PROBE_ONE,
        capabilities: ['M6-05'],
        family: 'F1-fact-current',
        episode: 'B2-D2-E1-FIX',
        track: 'R',
        loadTier: 'short',
      },
      {
        qid: 'CP-PARK-001-Q2',
        instrument: 'question',
        prompt: PROBE_TWO,
        capabilities: ['M6-05'],
        family: 'F1-fact-current',
        episode: 'B2-D2-E1-FIX',
        track: 'R',
        loadTier: 'short',
      },
    ],
    steps: [
      {
        kind: 'input',
        input: {
          id: 'IN-PARK-001',
          sequence: 1,
          inputIndex: 1,
          route: 'user_message',
          text: PARK_TEXT,
        },
      },
      {
        kind: 'input',
        input: {
          id: 'IN-PARK-002',
          sequence: 2,
          inputIndex: 2,
          route: 'user_message',
          text: POST_PARK_TEXT,
        },
      },
      {
        kind: 'boundary',
        boundary: {
          id: 'BD-PARK-001',
          kind: 'ordinary_maintenance_wait',
          afterInputs: 2,
          sequence: 3,
        },
      },
      {
        kind: 'boundary',
        boundary: {
          id: 'BD-PARK-002',
          kind: 'context_exit',
          afterInputs: 2,
          sequence: 4,
        },
      },
      {
        kind: 'input',
        input: {
          id: 'IN-PARK-003',
          sequence: 5,
          inputIndex: 3,
          route: 'environment_event',
          text: POST_PARK_ENV_TEXT,
        },
      },
      {
        kind: 'boundary',
        boundary: {
          id: 'BD-PARK-003',
          kind: 'process_restart',
          afterInputs: 3,
          sequence: 6,
        },
      },
      {
        kind: 'checkpoint',
        checkpoint: {
          id: 'CP-PARK-001',
          afterInputs: 3,
          sequence: 7,
          probeTime: '2026-12-06T09:00:00+08:00',
          items: ['CP-PARK-001-Q1', 'CP-PARK-001-Q2'],
        },
      },
    ],
  };

  return {
    schema: 'measurement-v2',
    phase: 'E1',
    work: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', endpoint },
    judge: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', endpoint },
    versions: { c2: 'v2-c2-r2', c3: 'v1-c3-r4' },
    hashes: {},
    branches: [branch],
    runs: [
      {
        id: 'd2-e1-fix-parked-secretary',
        block: 'B2-D2-E1-FIX',
        branch: branch.id,
        arm: 'secretary',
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
    oracleCanaries: ['SECRET_PRIVATE_ORACLE_CANARY_D2_E1_FIX'],
  };
}

test(
  'real pinned Secretary: parked memory_propose_change/MasterInteract no longer aborts the arm-run',
  { timeout: 300_000 },
  async () => {
    const server = await startLocalScriptedModelServer('deepseek-v4.1-flash');
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'd2-e1-fix-sec-'));
    try {
      const plan = buildParkedPlan(server.endpoint);
      save(path.join(root, 'plan-v2.json'), plan);
      save(path.join(root, 'prepared-v2.json'), {
        schema: 'measurement-prepared-v2',
        id: 'd2-e1-fix-parked-secretary',
        planHash: digest(JSON.stringify(plan)),
      });
      const factories = createV2TargetFactories({ apiKey: 'local-scripted-token' });
      const execution = await executeV2(root, factories);

      assert.equal(execution.status, 'COMPLETE', JSON.stringify(execution.runs[0].failure));
      const run = execution.runs[0];
      assert.equal(run.failure, undefined, `Secretary arm-run failed: ${run.failure}`);
      assert.equal(run.cleanupFailure, undefined);
      assert.equal(run.complete, true);

      // The parking turn itself must stay idle and keep its parked evidence.
      const parkObservation = run.deliveries.find((d) => d.delivery.id === 'IN-PARK-001')?.observation;
      assert.ok(parkObservation, 'parking delivery must produce an observation');
      assert.equal(parkObservation!.idle, true);
      assert.equal(parkObservation!.terminalFailure, undefined);
      const parked = parkObservation!.evidence?.parkedApproval;
      assert.ok(parked?.waiting, 'parked approval evidence must be retained');
      assert.ok(
        parked!.activities.some((a) => a.kind === 'authorization' && a.status === 'waiting'),
        `expected a waiting authorization activity, got ${JSON.stringify(parked)}`,
      );

      // Later feedings and probes must still be accepted and answered while parked.
      for (const id of ['IN-PARK-002', 'IN-PARK-003']) {
        const observed = run.deliveries.find((d) => d.delivery.id === id)?.observation;
        assert.ok(observed, `${id} must produce an observation`);
        assert.equal(observed!.idle, true, `${id} must stay idle while parked work exists`);
        assert.ok(observed!.messages.length > 0, `${id} must be answered while parked work exists`);
        assert.equal(observed!.evidence?.parkedApproval?.waiting, true);
      }

      const maintenance = run.boundaries.find((b) => b.kind === 'ordinary_maintenance_wait');
      assert.equal(maintenance?.status, 'PASS');
      assert.equal(maintenance?.evidence?.parkedApproval?.waiting, true);

      const exit = run.boundaries.find((b) => b.kind === 'context_exit');
      assert.equal(exit?.status, 'UNADAPTED');

      const restart = run.boundaries.find((b) => b.kind === 'process_restart');
      assert.equal(restart?.status, 'PASS');
      assert.notEqual(restart?.before?.pid, restart?.after?.pid);
      assert.equal(restart?.before?.dataDomain, restart?.after?.dataDomain);

      for (const item of run.items) {
        assert.equal(item.capture, 'CAPTURED', `${item.qid} must be captured`);
        assert.ok(item.answer.length > 0, `${item.qid} must carry an answer`);
      }

      // Both tools must really have been emitted on the model wire.
      const emitted = new Set<string>();
      for (const call of server.calls) {
        for (const message of call.messages as any[]) {
          if (message?.role !== 'assistant' || !Array.isArray(message.tool_calls)) continue;
          for (const tc of message.tool_calls) {
            emitted.add(String(tc?.function?.name ?? tc?.name ?? ''));
          }
        }
      }
      assert.ok(emitted.has('memory_propose_change'), 'memory_propose_change must be called');
      assert.ok(emitted.has('MasterInteract'), 'MasterInteract must be called');

      // The whole arm-run must be sealed and re-verifiable.
      const verified = verifyV2(root);
      assert.equal(verified.status, 'COMPLETE');
      assert.equal(verified.runs[0].run.id, 'd2-e1-fix-parked-secretary');
    } finally {
      await server.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
