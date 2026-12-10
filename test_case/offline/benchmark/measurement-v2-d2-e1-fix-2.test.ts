import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  isFreshHostMcpStatus,
  PROKBOT_MCP_BRIDGE_REBUILD_ATTEMPTS,
  readOnlyDiagnosticKey,
  rebuildBridgeWithBoundedAttempts,
  type BridgeRebuildAttemptRecord,
} from '../../online/benchmark/measurement/v2/adapters.ts';

const daemon = fileURLToPath(
  new URL('../../online/benchmark/prokbot/run_daemon.py', import.meta.url),
);
const mcpScript = fileURLToPath(
  new URL('../../online/benchmark/measurement/v2/prokbot-mcp-server.mjs', import.meta.url),
);

function python(t: any, body: string) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'd2-e1-fix-2-daemon-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'test.py');
  fs.writeFileSync(
    script,
    `import importlib.util, json, sys, io, time, threading\nfrom pathlib import Path\nfrom types import SimpleNamespace\nfrom unittest.mock import patch\nspec=importlib.util.spec_from_file_location("daemon",sys.argv[1])\nm=importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\nroot=Path(sys.argv[2])\nHOST_RUNNING=SimpleNamespace(returncode=0,stdout="running|true|0|0|false|2026-12-06T00:00:00Z|",stderr="")\nHOST_EXITED=SimpleNamespace(returncode=0,stdout="exited|false|2|137|true|2026-12-06T00:00:00Z|2026-12-06T00:10:00Z",stderr="")\n${body}\nprint("PASS")\n`,
  );
  const result = spawnSync('python3', [script, daemon, dir], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS/);
}

// ---------------------------------------------------------------------------
// F1 — docker inspect liveness template must use top-level .RestartCount
// ---------------------------------------------------------------------------

test('F1: _host_liveness template uses top-level .RestartCount and parses every real field', (t) => {
  python(
    t,
    `
source=Path(m.__file__).read_text("utf-8")
assert "{{.State.RestartCount}}" not in source, "stale .State.RestartCount template key must be gone"
assert "{{.RestartCount}}" in source, "top-level .RestartCount must be used"
assert m.READ_ONLY_RETRY_ATTEMPTS==6, m.READ_ONLY_RETRY_ATTEMPTS
assert list(m.READ_ONLY_RETRY_BACKOFF_S)==[0.5,1.0,2.0,4.0,8.0], m.READ_ONLY_RETRY_BACKOFF_S
assert abs(sum(m.READ_ONLY_RETRY_BACKOFF_S)-15.5)<1e-9, m.READ_ONLY_RETRY_BACKOFF_S

c=m.ProkBotRunController(); c.project="prokb-fix"
seen=[]
def fake_sh(cmd,**kw):
    seen.append(cmd)
    return HOST_RUNNING
with patch.object(m,"sh",fake_sh):
    live=c._host_liveness()
fmt=seen[0][seen[0].index("--format")+1]
assert fmt=="{{.State.Status}}|{{.State.Running}}|{{.RestartCount}}|{{.State.ExitCode}}|{{.State.OOMKilled}}|{{.State.StartedAt}}|{{.State.FinishedAt}}", fmt
assert seen[0][:3]==["docker","inspect","--format"], seen[0]
assert live["observable"] is True, live
assert live["status"]=="running" and live["running"] is True, live
assert live["restartCount"]==0 and live["exitCode"]==0 and live["oomKilled"] is False, live
assert live["startedAt"]=="2026-12-06T00:00:00Z" and live["finishedAt"] is None, live

with patch.object(m,"sh",lambda *a,**k: HOST_EXITED):
    dead=c._host_liveness()
assert dead["observable"] is True and dead["running"] is False, dead
assert dead["restartCount"]==2 and dead["exitCode"]==137 and dead["oomKilled"] is True, dead

# A template that Docker cannot render (non-zero exit) must stay honestly unobservable.
with patch.object(m,"sh",lambda *a,**k: SimpleNamespace(returncode=1,stdout="",stderr="template: :1:2: executing \\"\\" at <.State.RestartCount>: can't evaluate field")):
    unobservable=c._host_liveness()
assert unobservable["observable"] is False, unobservable
`,
  );
});

test('F1: a confirmed non-running Host container fails fast on the first 502 with no fabricated recovery', (t) => {
  python(
    t,
    `
c=m.ProkBotRunController(); c.project="prokb-fix"
attempts=[]
def always_502(method,args=None,timeout=60):
    attempts.append(method)
    raise RuntimeError('PROKBOT_API_HTTP_502 (/api/%s): {"error":"Host 暂不可用，请稍后重试"}' % method)
c._api_call=always_502
slept=[]
with patch.object(m,"sh",lambda *a,**k: HOST_EXITED), patch.object(m.time,"sleep",lambda s: slept.append(s)):
    try:
        c._api_call_read_only("listAgents",{})
        raise AssertionError("non-running container must fail immediately")
    except RuntimeError as e:
        msg=str(e)
assert "PROKBOT_HOST_CONTAINER_NOT_RUNNING" in msg, msg
assert len(attempts)==1, attempts
assert slept==[], slept
diag=c.read_only_diagnostics
assert len(diag)==1, diag
assert diag[0]["outcome"]=="CONTAINER_NOT_RUNNING", diag
assert diag[0]["hostLiveness"]["observable"] is True and diag[0]["hostLiveness"]["running"] is False, diag
`,
  );
});

// ---------------------------------------------------------------------------
// F2 — per-call attribution, no same-second folding, 6-attempt bounded backoff
// ---------------------------------------------------------------------------

test('F2: concurrent same-second 502 diagnostics are never folded and stay per-call attributable', (t) => {
  python(
    t,
    `
c=m.ProkBotRunController(); c.project="prokb-fix"; c.agent_id="bot"
gate=threading.Barrier(2)
def fake_api(method,args=None,timeout=60):
    gate.wait(2)
    raise RuntimeError('PROKBOT_API_HTTP_502 (/api/%s): {"error":"Host 暂不可用，请稍后重试"}' % method)
c._api_call=fake_api
errors=[]
def worker():
    try:
        c._api_call_read_only("listAgents",{})
    except RuntimeError as e:
        errors.append(str(e))
with patch.object(m,"sh",lambda *a,**k: HOST_RUNNING), patch.object(m.time,"sleep",lambda s: None):
    threads=[threading.Thread(target=worker) for _ in range(2)]
    for th in threads: th.start()
    for th in threads: th.join(10)
assert len(errors)==2, errors
diag=c.read_only_diagnostics
# 2 concurrent calls x (6 transient attempts + 1 terminal) must all survive as distinct records.
assert len(diag)==2*(m.READ_ONLY_RETRY_ATTEMPTS+1), diag
assert len({d["seq"] for d in diag})==len(diag), "seq must be unique per record"
assert len({d["callId"] for d in diag})==2, [d["callId"] for d in diag]
for call_id in {d["callId"] for d in diag}:
    rows=[d for d in diag if d["callId"]==call_id]
    assert [r["attempt"] for r in rows]==list(range(1,m.READ_ONLY_RETRY_ATTEMPTS+1))+[m.READ_ONLY_RETRY_ATTEMPTS], rows
    assert [r["outcome"] for r in rows]==["TRANSIENT_HTTP_502"]*m.READ_ONLY_RETRY_ATTEMPTS+["RETRY_EXHAUSTED"], rows
    assert len({r["atMs"] for r in rows})>=1, rows
# No two records may be JSON-equal (that is what previously collapsed them).
keys=[json.dumps(d,sort_keys=True) for d in diag]
assert len(set(keys))==len(keys), "concurrent records must never be JSON-equal"
`,
  );
});

test('F2: bounded read-only backoff is exactly 6 attempts with 0.5/1/2/4/8s and only for read-only 502', (t) => {
  python(
    t,
    `
c=m.ProkBotRunController(); c.project="prokb-fix"; c.agent_id="bot"
attempts=[]
def always_502(method,args=None,timeout=60):
    attempts.append(method)
    raise RuntimeError('PROKBOT_API_HTTP_502 (/api/%s): {"error":"Host 暂不可用，请稍后重试"}' % method)
c._api_call=always_502
slept=[]
with patch.object(m,"sh",lambda *a,**k: HOST_RUNNING), patch.object(m.time,"sleep",lambda s: slept.append(s)):
    try:
        c._api_call_read_only("listAgents",{})
        raise AssertionError("bounded exhaustion must fail")
    except RuntimeError as e:
        msg=str(e)
assert len(attempts)==6, attempts
assert slept==[0.5,1.0,2.0,4.0,8.0], slept
assert abs(sum(slept)-15.5)<1e-9, slept
assert "PROKBOT_READ_ONLY_RETRY_EXHAUSTED(/api/listAgents, attempts=6)" in msg, msg

# A non-502 read-only status is never retried.
c2=m.ProkBotRunController(); c2.project="prokb-fix"
calls=[]
def fail_500(method,args=None,timeout=60):
    calls.append(method)
    raise RuntimeError('PROKBOT_API_HTTP_500 (/api/%s): boom' % method)
c2._api_call=fail_500
with patch.object(m,"sh",lambda *a,**k: HOST_RUNNING), patch.object(m.time,"sleep",lambda s: None):
    try:
        c2._api_call_read_only("listAgents",{})
        raise AssertionError("500 must not be retried")
    except RuntimeError as e:
        assert "PROKBOT_API_HTTP_500" in str(e), str(e)
assert calls==["listAgents"], calls
assert c2.read_only_diagnostics==[], c2.read_only_diagnostics

# The non-idempotent write red line (sendPrompt / createAgent / admin POST/PUT are never retried)
# is not re-asserted here: measurement-v2-d2-e1-fix.test.ts covers it, but its sendPrompt part
# also replaces _api_call with a self-authored fake, so the only assertion there that does not
# depend on the fake is that the read-only entries refuse write methods before any API call.
# The red line itself holds because the real _api_call contains no retry at all.
`,
  );
});

test('F2: adapter diagnostic key keeps concurrent same-second attempts distinct', () => {
  const base = {
    at: '2026-12-06T00:00:00Z',
    endpoint: '/api/listAgents',
    attempt: 1,
    outcome: 'TRANSIENT_HTTP_502',
  };
  const first = { ...base, seq: 1, callId: 1, atMs: 1796000000000 };
  const second = { ...base, seq: 2, callId: 2, atMs: 1796000000000 };
  assert.notEqual(readOnlyDiagnosticKey(first), readOnlyDiagnosticKey(second));

  // Legacy payload without seq must still separate by per-call identity.
  const legacyA = { ...base, callId: 7, atMs: 1796000000000 };
  const legacyB = { ...base, callId: 8, atMs: 1796000000000 };
  assert.notEqual(readOnlyDiagnosticKey(legacyA), readOnlyDiagnosticKey(legacyB));

  // An exact repeat of the same record is still deduplicated.
  assert.equal(readOnlyDiagnosticKey(first), readOnlyDiagnosticKey({ ...first }));
});

// ---------------------------------------------------------------------------
// F3 — post-restart MCP bridge rebuild
// ---------------------------------------------------------------------------

interface BridgeHandle {
  proc: ReturnType<typeof spawn>;
  token: string;
  sockPath: string;
  stop: () => Promise<void>;
}

async function startRealBridgeAt(sockPath: string, token: string): Promise<BridgeHandle> {
  const proc = spawn(process.execPath, [mcpScript, '--bridge', sockPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('BRIDGE_READY_TIMEOUT')), 10_000);
    proc.stdout!.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let idx: number;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.event === 'bridge_ready') {
          clearTimeout(timer);
          resolve();
        }
      }
    });
    proc.once('exit', (code, sig) => {
      clearTimeout(timer);
      reject(new Error(`bridge exited early: code=${code},sig=${sig}`));
    });
    proc.stdin!.write(JSON.stringify({ type: 'init', token }) + '\n');
  });
  return {
    proc,
    token,
    sockPath,
    stop: async () => {
      if (proc.exitCode !== null || proc.signalCode !== null) return;
      const exited = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
      try {
        proc.stdin?.end();
      } catch {
        /* ignore */
      }
      try {
        proc.kill('SIGTERM');
      } catch {
        /* ignore */
      }
      await exited;
    },
  };
}

async function startRealBridge(dir: string, tag: string): Promise<BridgeHandle> {
  return startRealBridgeAt(
    path.join(dir, tag, 'bridge.sock'),
    randomBytes(32).toString('hex'),
  );
}

async function pingBridge(handle: BridgeHandle): Promise<boolean> {
  const id = randomBytes(8).toString('hex');
  return new Promise<boolean>((resolve) => {
    let buf = '';
    const timer = setTimeout(() => resolve(false), 3_000);
    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let idx: number;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.type === 'pong' && msg.id === id) {
          clearTimeout(timer);
          handle.proc.stdout!.off('data', onData);
          resolve(true);
        }
      }
    };
    handle.proc.stdout!.on('data', onData);
    try {
      handle.proc.stdin!.write(JSON.stringify({ type: 'ping', id }) + '\n');
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}

test('F3: a SIGKILLed bridge is rebuilt with genuinely re-minted credentials and readiness bound to the new config', async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'd2-fix2-bridge-'));
  const records: BridgeRebuildAttemptRecord[] = [];
  let current: BridgeHandle | undefined = await startRealBridge(dir, 'gen1');
  const originalToken = current.token;
  const originalSock = current.sockPath;
  // Credentials are minted by the STEP under test (not by test scaffolding), mirroring the adapter.
  let pendingToken = '';
  let pendingSockPath = '';
  let baseline = 1;
  try {
    const killed = new Promise<void>((resolve) => current!.proc.once('exit', () => resolve()));
    current.proc.kill('SIGKILL');
    await killed;
    assert.equal(await pingBridge(current), false, 'a SIGKILLed bridge must not answer pings');

    const receipt = await rebuildBridgeWithBoundedAttempts('BD-F3-001', {
      stop: async () => {
        await current?.stop();
        current = undefined;
      },
      mintCredentials: () => {
        pendingToken = randomBytes(32).toString('hex');
        pendingSockPath = path.join(dir, `gen-${randomBytes(4).toString('hex')}`, 'bridge.sock');
      },
      markAwaiting: () => {},
      start: async () => {
        current = await startRealBridgeAt(pendingSockPath, pendingToken);
      },
      readBaselineRevision: async () => baseline,
      reconfigureHost: () => {},
      waitReady: async (minRevision: number) => {
        const alive = current !== undefined && (await pingBridge(current));
        if (!alive) throw Error('PROKBOT_MCP_BRIDGE_DEAD:process_exited');
        // Readiness must be bound to the NEW config: revision must exceed the baseline.
        assert.equal(minRevision, baseline + 1, 'readiness must require baseline + 1');
        const status = {
          ready: true,
          pid: 4242,
          revision: minRevision,
          updatedAt: '2026-12-06T08:36:42.500Z',
          servers: [
            { id: 'srv-1', name: 'benchmark-sandbox', status: 'connected', toolCount: 2 },
          ],
        };
        const freshness = isFreshHostMcpStatus(status, {
          minRevision,
          hostStartedAt: '2026-12-06T08:36:40.000Z',
          previousUpdatedAt: '2026-12-05T08:36:05.000Z',
        });
        assert.equal(freshness.fresh, true, freshness.reason);
        return status;
      },
      previousExitReason: () => 'code=null,sig=SIGKILL',
      pause: async () => {},
      record: (entry) => records.push(entry),
    });

    assert.equal(receipt.revision, 2);
    assert.equal(records.length, 1, JSON.stringify(records));
    assert.equal(records[0].status, 'REBUILT');
    assert.equal(records[0].previousBridgeExitReason, 'code=null,sig=SIGKILL');
    assert.equal(records[0].baselineRevision, 1);
    assert.equal(records[0].requiredMinRevision, 2);
    assert.equal(records[0].statusPid, 4242);

    // The rebuilt bridge must be a genuinely new, live, freshly authenticated session whose
    // credentials came from mintCredentials(), not from test scaffolding.
    assert.ok(current, 'a new bridge must exist after the rebuild');
    assert.equal(current!.token, pendingToken, 'bridge must use the token minted by mintCredentials');
    assert.equal(current!.sockPath, pendingSockPath, 'bridge must use the socket minted by mintCredentials');
    assert.notEqual(current!.token, originalToken, 'rebuild must not reuse the pre-restart token');
    assert.notEqual(current!.sockPath, originalSock, 'rebuild must not reuse the pre-restart socket');
    assert.equal(await pingBridge(current!), true, 'rebuilt bridge must answer pings');
    assert.equal(fs.statSync(path.dirname(current!.sockPath)).mode & 0o777, 0o700);
    assert.equal(fs.statSync(current!.sockPath).mode & 0o777, 0o600);

    // The old token must be rejected by the new bridge (no credential reuse across restart).
    const stale = await new Promise<any>((resolve, reject) => {
      const socket = net.createConnection(current!.sockPath);
      let buf = '';
      socket.once('error', reject);
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const nl = buf.indexOf('\n');
        if (nl !== -1) {
          socket.destroy();
          resolve(JSON.parse(buf.slice(0, nl)));
        }
      });
      socket.once('connect', () => {
        socket.write(
          JSON.stringify({ id: 'stale-1', token: originalToken, tool: 'sandbox_mail', args: { operation: 'list' } }) + '\n',
        );
      });
    });
    assert.equal(stale.error, 'UNAUTHORIZED_BRIDGE_CLIENT');
  } finally {
    await current?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('F3 B1 counter-example: readiness bound to the OLD configuration revision must be rejected', async () => {
  // The pinned Host applies the existing mcp.json at startup (writing revision 1) and only then
  // starts watching for changes. A status still at that OLD-config revision passes every
  // pre-existing check (fresher timestamp, live pid, unchanged server id) yet points at a dead
  // socket, so it must be rejected until revision >= baseline + 1.
  const baselineRevision = 1;
  const oldConfigStatus = {
    ready: true,
    pid: 4242,
    revision: baselineRevision,
    updatedAt: '2026-12-06T08:36:42.500Z',
    servers: [{ id: 'srv-1', name: 'benchmark-sandbox', status: 'connected', toolCount: 2 }],
  };
  const freshnessOpts = {
    hostStartedAt: '2026-12-06T08:36:40.000Z',
    previousUpdatedAt: '2026-12-05T08:36:05.000Z',
  };

  // The OLD, unsafe gate (fixed minRevision: 1) would have accepted this stale status.
  const unsafe = isFreshHostMcpStatus(oldConfigStatus, { minRevision: 1, ...freshnessOpts });
  assert.equal(unsafe.fresh, true, 'pre-fix gate accepted the old-config status — this is the B1 defect');

  // The required gate (baseline + 1) rejects it.
  const safe = isFreshHostMcpStatus(oldConfigStatus, {
    minRevision: baselineRevision + 1,
    ...freshnessOpts,
  });
  assert.equal(safe.fresh, false, 'old-config revision must never satisfy readiness');
  assert.match(safe.reason ?? '', /STALE_REVISION/);

  // And the rebuild loop must actually pass baseline + 1 down to the readiness gate.
  const records: BridgeRebuildAttemptRecord[] = [];
  const observedMinRevisions: number[] = [];
  await assert.rejects(
    () =>
      rebuildBridgeWithBoundedAttempts(
        'BD-F3-B1',
        {
          stop: async () => {},
          mintCredentials: () => {},
          markAwaiting: () => {},
          start: async () => {},
          readBaselineRevision: async () => baselineRevision,
          reconfigureHost: () => {},
          waitReady: async (minRevision: number) => {
            observedMinRevisions.push(minRevision);
            // Simulate a Host that never reloaded the new token/socket.
            const gate = isFreshHostMcpStatus(oldConfigStatus, {
              minRevision,
              ...freshnessOpts,
            });
            if (!gate.fresh) throw Error(`PROKBOT_NATIVE_MCP_NOT_READY(${gate.reason})`);
            return oldConfigStatus;
          },
          previousExitReason: () => 'code=null,sig=SIGKILL',
          pause: async () => {},
          record: (entry) => records.push(entry),
        },
        2,
      ),
    /PROKBOT_MCP_BRIDGE_REBUILD_FAILED/,
  );
  assert.deepEqual(observedMinRevisions, [2, 2], 'every attempt must require baseline + 1');
  assert.equal(records.length, 2);
  for (const record of records) {
    assert.equal(record.status, 'REBUILD_FAILED');
    assert.equal(record.baselineRevision, 1);
    assert.equal(record.requiredMinRevision, 2);
    assert.match(record.error ?? '', /STALE_REVISION/);
  }

  // Once the Host does reload, revision baseline + 1 is accepted.
  const reloaded = isFreshHostMcpStatus(
    { ...oldConfigStatus, revision: baselineRevision + 1 },
    { minRevision: baselineRevision + 1, ...freshnessOpts },
  );
  assert.equal(reloaded.fresh, true, reloaded.reason);
});

test('F3: an abort during rebuild propagates immediately instead of starting further bridges', async () => {
  const records: BridgeRebuildAttemptRecord[] = [];
  const controller = new AbortController();
  let starts = 0;
  await assert.rejects(
    () =>
      rebuildBridgeWithBoundedAttempts('BD-F3-ABORT', {
        stop: async () => {},
        mintCredentials: () => {},
        markAwaiting: () => {},
        start: async () => {
          starts += 1;
          // Abort arrives while the first bridge is starting.
          controller.abort(Error('OPERATOR_STOP'));
        },
        readBaselineRevision: async () => {
          throw new Error('must not read a baseline after abort');
        },
        reconfigureHost: () => {
          throw new Error('must not reconfigure after abort');
        },
        waitReady: async () => {
          throw new Error('must not await readiness after abort');
        },
        previousExitReason: () => undefined,
        pause: async () => {},
        record: (entry) => records.push(entry),
        throwIfAborted: () => controller.signal.throwIfAborted(),
      }),
    /OPERATOR_STOP/,
  );
  assert.equal(starts, 1, 'abort must not start a second bridge');
  assert.equal(records.length, 0, 'an abort must not be recorded as a misleading rebuild failure');
});

test('F3: bridge rebuild failure is fully recorded and never silently reported as success', async () => {
  const records: BridgeRebuildAttemptRecord[] = [];
  let stops = 0;
  let mints = 0;
  await assert.rejects(
    () =>
      rebuildBridgeWithBoundedAttempts('BD-F3-002', {
        stop: async () => {
          stops += 1;
        },
        mintCredentials: () => {
          mints += 1;
        },
        markAwaiting: () => {},
        start: async () => {
          throw Error('PROKBOT_MCP_BRIDGE_EXITED(code=137,sig=SIGKILL)');
        },
        readBaselineRevision: async () => {
          throw new Error('must not read a baseline for a bridge that never started');
        },
        reconfigureHost: () => {
          throw new Error('must not reconfigure a bridge that never started');
        },
        waitReady: async () => {
          throw new Error('must not await readiness without a bridge');
        },
        previousExitReason: () => 'code=null,sig=SIGKILL',
        pause: async () => {},
        record: (entry) => records.push(entry),
      }),
    /PROKBOT_MCP_BRIDGE_REBUILD_FAILED/,
  );

  assert.equal(records.length, PROKBOT_MCP_BRIDGE_REBUILD_ATTEMPTS, JSON.stringify(records));
  assert.equal(mints, PROKBOT_MCP_BRIDGE_REBUILD_ATTEMPTS, 'every attempt must re-mint credentials');
  assert.equal(stops, PROKBOT_MCP_BRIDGE_REBUILD_ATTEMPTS * 2, 'each attempt must stop before and after');
  for (const [index, record] of records.entries()) {
    assert.equal(record.status, 'REBUILD_FAILED');
    assert.equal(record.attempt, index + 1);
    assert.equal(record.boundaryId, 'BD-F3-002');
    assert.match(record.error ?? '', /PROKBOT_MCP_BRIDGE_EXITED/);
  }
});

test('F3: rebuild retries a transient bridge failure and succeeds on a later attempt', async () => {
  const records: BridgeRebuildAttemptRecord[] = [];
  let starts = 0;
  const receipt = await rebuildBridgeWithBoundedAttempts('BD-F3-003', {
    stop: async () => {},
    mintCredentials: () => {},
    markAwaiting: () => {},
    start: async () => {
      starts += 1;
      if (starts < 2) throw Error('PROKBOT_MCP_BRIDGE_READY_TIMEOUT');
    },
    readBaselineRevision: async () => 4,
    reconfigureHost: () => {},
    waitReady: async (minRevision: number) => ({ ready: true, pid: 77, revision: minRevision }),
    previousExitReason: () => undefined,
    pause: async () => {},
    record: (entry) => records.push(entry),
  });
  assert.equal(receipt.revision, 5);
  assert.deepEqual(
    records.map((r) => r.status),
    ['REBUILD_FAILED', 'REBUILT'],
  );
  assert.equal(records[1].attempt, 2);
  assert.equal(records[1].baselineRevision, 4);
  assert.equal(records[1].requiredMinRevision, 5);
});
