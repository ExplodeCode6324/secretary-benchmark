import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { sha } from '../../online/benchmark/io.ts';
import { analyzeHistory } from '../../online/benchmark/measurement/v3/history/index.ts';
import { reconcileRows } from '../../online/benchmark/measurement/v3/history/reconcile.ts';
import { diagnostics, summarizeRuns } from '../../online/benchmark/measurement/v3/history/diagnostics.ts';
import type { RunResult } from '../../online/benchmark/measurement/v2/contract.ts';
import type { GradeRow } from '../../online/benchmark/measurement/v2/scoring.ts';

test('history preserves old failures and excludes duplicate, drifting and selected regrades', () => {
  const basic = { key: 'a:x', runId: 'a', arm: 'secretary', repeat: 1, qid: 'x', status: 'FAIL' } as GradeRow;
  const pending = { ...basic, key: 'a:y', qid: 'y', status: 'NOT_TESTED' } as GradeRow;
  const infra = {
    ...basic,
    key: 'b:x',
    runId: 'b',
    status: 'INFRASTRUCTURE_FAILURE',
    reason: 'Error: C2_ATOMIC_DISAGREEMENT',
  } as GradeRow;
  const base = [basic, pending, infra];
  const review: GradeRow[] = [basic, pending, { ...infra, status: 'PASS' }];
  const fill: GradeRow[] = [{ ...pending, status: 'FAIL' }];
  const rows = reconcileRows(base, review, fill, 2);
  assert.deepEqual(
    rows.map((x) => x.status),
    ['FAIL', 'FAIL', 'PASS'],
  );
  assert.equal(rows[2].original.error, 'C2_ATOMIC_DISAGREEMENT');
  assert.equal(rows[1].review.status, 'NOT_TESTED');
  assert.throws(() => reconcileRows(base, [pending, pending, infra], fill, 2), /DUPLICATE_ROW/);
  assert.throws(
    () => reconcileRows(base, [{ ...basic, status: 'PASS' }, pending, infra], fill, 2),
    /INHERITANCE_DRIFT/,
  );
  assert.throws(() => reconcileRows(base, review, [basic], 2), /INVALID_REPLACEMENT/);
  assert.throws(() => reconcileRows(base, review, [{ ...pending, repeat: 2 }], 2), /REVIEW_KEY/);
  assert.throws(() => reconcileRows(base, review, fill, 1), /INHERITANCE_COUNT/);
});

test('history matches native estimates only by unique bytes and counts cached input once', () => {
  const run = {
    run: { arm: 'secretary', id: 'a', repeat: 1 },
    complete: true,
    deliveries: [],
    snapshots: [],
    boundaries: [],
    final: { capacity: { contextWindow: 100 }, effects: [], maintenance: [] },
  } as unknown as RunResult;
  const request = {
    id: 'c',
    seq: 1,
    startedAt: '2026-01-02T00:00:00Z',
    finishedAt: '2026-01-02T00:00:01Z',
    request: 'h',
    response: 'r',
    model: 'm',
    servedModel: 'm',
    http: 200,
    complete: true,
    requestBytes: 128,
    maxTokens: 8,
    usage: { prompt_tokens: 20, prompt_tokens_details: { cached_tokens: 16 } },
  };
  const input = {
    wire: [request],
    sessions: [],
    core: {
      jobs: {},
      readResults: [],
      crops: 0,
      payloads: [{ role: 'MAIN', context: 'x', sha: 'h', estimate: 36, method: 'bytes', call: 'id' }],
    },
  };
  const first = diagnostics(run, input);
  assert.equal(first.requests[0].uncached, 4);
  assert.equal(first.requests[0].estimate, 36);
  assert.equal(first.requests[0].fraction, 0.2);
  assert.equal(first.requests[0].output, null);
  assert.equal(first.requests[0].latencyMs, 1000);
  assert.equal(summarizeRuns([first]).peakPrompt, 20);
  assert.equal('states' in summarizeRuns([first]), false);
  const second = diagnostics(run, {
    ...input,
    wire: [request, { ...request, id: 'retry', seq: 2, complete: false }],
  });
  assert.equal(second.requests[0].estimate, null);
  assert.equal(second.requests[1].prompt, null);
  assert.equal(second.requests[1].association, 'AMBIGUOUS');
  assert.equal(summarizeRuns([diagnostics(run, undefined)]).crops, null);
  assert.throws(() => diagnostics(run, { ...input, wire: [request, request] }), /DUPLICATE_WIRE_CALL/);
});

test('history requires private canonical paths, archive digest and all declared members', (t) => {
  const parent = '.local/benchmark';
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const dir = fs.mkdtempSync(parent + '/issue7-h-fixture-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (path: string, body: string) => {
    fs.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path, body, { mode: 0o600 });
    return sha(body);
  };
  const d2: Record<string, string> = {};
  for (const [prefix, names] of [
    ['', ['pi', 'secretary', 'prokbot', 'secretary-first', 'prokbot-r3-first', 'prokbot-run2']],
    ['archive-r1/', ['pi', 'secretary', 'prokbot']],
    ['archive-r2/', ['prokbot']],
  ] as const) {
    for (const name of names) {
      const arm = name.split('-')[0];
      const file =
        dir +
        '/d2/' +
        prefix +
        'live-scripted-' +
        name +
        (name.endsWith('first') ? '-failure' : '-receipt') +
        '.json';
      d2[file] = write(
        file,
        JSON.stringify({
          arm,
          complete: true,
          boundaries: [],
          capacity: {
            contextWindow: arm === 'prokbot' ? 32768 : 1000000,
            source: 'summaryThresholdTokens=24000',
          },
        }),
      );
    }
  }
  const archive = dir + '/source.gz',
    manifest = dir + '/manifest',
    roots = { first: randomUUID(), main: randomUUID(), backfill: randomUUID() };
  const cfg = { schema: 'history-v3', d2, source: { roots, archive, manifest, sha256: '0'.repeat(64) } };
  const blocked = (code: string) => {
    const r = analyzeHistory(cfg);
    assert.deepEqual(r.blockers, [code]);
    assert.equal(r.verified, false);
    assert(!JSON.stringify(r).includes(dir));
  };
  blocked('HISTORY_FILE_MISSING');
  fs.symlinkSync('missing', archive);
  blocked('SYMLINK_PATH');
  fs.unlinkSync(archive);
  execFileSync('python3', [
    '-I',
    '-B',
    '-c',
    "import sys,tarfile;tarfile.open(sys.argv[1],'w:gz').close()",
    archive,
  ]);
  fs.chmodSync(archive, 0o600);
  const missing = {
    roots: Object.values(roots),
    memberCount: 1,
    members: [{ path: 'absent' }],
    archiveSHA256: 'invalid',
  };
  cfg.source.sha256 = write(manifest, JSON.stringify(missing));
  blocked('ARCHIVE_CHANGED');
  missing.archiveSHA256 = sha(fs.readFileSync(archive));
  cfg.source.sha256 = write(manifest, JSON.stringify(missing));
  blocked('MISSING_MEMBER');
  write(manifest, '{}');
  blocked('MANIFEST_CHANGED');
  write(Object.keys(d2)[0], '{}');
  blocked('D2_CHANGED');
});
