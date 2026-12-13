import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deploymentGuard, read, repository, requireThat as check, sha } from '../../../io.ts';
import { reconcile } from './reconcile.ts';

export type HistoryManifests = {
  schema: 'history-v3';
  source: {
    manifest: string;
    sha256: string;
    archive: string;
    roots: { first: string; main: string; backfill: string };
  };
  d2: Record<string, string>;
};

function local(p: string) {
  const full = path.join(repository, p);
  check(path.relative(repository, full) === p, 'NON_CANONICAL_PATH');
  deploymentGuard(repository, full);
  const st = fs.lstatSync(full);
  check(st.isFile() && st.nlink === 1 && st.uid === process.getuid?.() && !(st.mode & 0o077), 'UNSAFE_FILE');
  return full;
}

function scriptedReceipts(refs: Record<string, string>) {
  const expected = new Set(
    [
      'pi',
      'prokbot',
      'secretary',
      'prokbot-run2',
      'secretary-first-failure',
      'prokbot-r3-first-failure',
      'archive-r1/pi',
      'archive-r1/prokbot',
      'archive-r1/secretary',
      'archive-r2/prokbot',
    ].map((name) => {
      const [arm, prefix] = name.split('/').reverse();
      return (
        (prefix ? prefix + '/' : '') +
        'live-scripted-' +
        arm +
        (arm.endsWith('failure') ? '' : '-receipt') +
        '.json'
      );
    }),
  );
  const d2 = Object.entries(refs).map(([file, hash]) => {
    const raw = read(local(file));
    check(sha(raw) === hash, 'D2_CHANGED');
    const {
      arm,
      capacity: c,
      wireCallsCount,
      complete,
      boundaries,
      postRotationRawExit,
      resourceReads,
    } = JSON.parse(raw.toString());
    check(
      ['secretary', 'pi', 'prokbot'].includes(arm) &&
        typeof complete === 'boolean' &&
        Array.isArray(boundaries),
      'D2_RECEIPT',
    );
    const label = file.slice(file.lastIndexOf('/d2/') + 4);
    check(
      expected.delete(label) && path.basename(label).startsWith('live-scripted-' + arm + '-'),
      'D2_INVENTORY',
    );
    const current = file.endsWith('/d2/live-scripted-' + arm + '-receipt.json');
    const threshold = Number(c?.source?.match(/summaryThresholdTokens=(\d+)/)?.[1]) || null;
    if (current)
      check(
        complete &&
          c?.contextWindow === (arm === 'prokbot' ? 32768 : 1000000) &&
          (arm !== 'prokbot' || threshold === 24000),
        'D2_CAPACITY',
      );
    return {
      arm,
      hash,
      current,
      complete,
      firstFailure: file.endsWith('-first-failure.json'),
      window: c?.contextWindow ?? null,
      summaryThreshold: threshold,
      wireCallsCount: wireCallsCount ?? null,
      resourceReads: resourceReads?.length ?? null,
      postRotationLive: postRotationRawExit?.live_request ?? null,
      boundaries: boundaries.map(({ kind, status }: { kind: string; status: string }) => ({ kind, status })),
    };
  });
  const current = d2.filter((r) => r.current);
  check(
    d2.length === 10 &&
      current.length === 3 &&
      new Set(current.map((x) => x.arm)).size === 3 &&
      d2.filter((x) => x.firstFailure).length === 2,
    'D2_INCOMPLETE',
  );
  return d2;
}

// The archive decoder never runs v2 adapters, graders or code in the archive. A short
// length-prefixed pipe carries JSON, avoiding extraction of database and credential files.
function decode(source: HistoryManifests['source']) {
  check(
    /^[0-9a-f]{64}$/.test(source.sha256) &&
      Object.keys(source.roots).sort().join(',') === 'backfill,first,main' &&
      Object.values(source.roots).every((r) => /^[0-9a-f-]{36}$/.test(r)),
    'INVALID_MANIFEST',
  );
  const input = { ...source, archive: local(source.archive), manifest: local(source.manifest) };
  const child = spawnSync('python3', ['-I', '-B', fileURLToPath(new URL('./archive.py', import.meta.url))], {
    env: { PATH: process.env.PATH },
    input: JSON.stringify(input),
    maxBuffer: 256 * 1024 * 1024,
  });
  check(!child.error, 'ARCHIVE_READER_UNAVAILABLE');
  const error = child.stderr?.toString() ?? '';
  check(child.status === 0, /^[A-Z0-9_]{1,64}$/.test(error) ? error : 'ARCHIVE_DECODE');
  const data = new Map<string, unknown>(),
    raw = child.stdout;
  for (let start = 0; start < raw.length;) {
    const pos = raw.indexOf(10, start);
    check(pos > start, 'PIPE_HEADER');
    const [n, key] = raw.toString('utf8', start, pos).split(' ');
    const end = pos + 1 + Number(n);
    check(!data.has(key) && end <= raw.length && end > pos + 1, 'PIPE_RECORD');
    data.set(key, JSON.parse(raw.toString('utf8', pos + 1, end)));
    start = end;
  }
  return reconcile(data, source.roots);
}

/** Private return value. Publish only reviewed aggregate fields, never the records or configuration. */
export function analyzeHistory(manifests: unknown) {
  const schema = 'history-v3' as const;
  try {
    const cfg = manifests as HistoryManifests;
    check(cfg?.schema === schema && cfg.source && cfg.d2, 'INVALID_HISTORY_CONFIG');
    const d2 = scriptedReceipts(cfg.d2);
    const records = decode(cfg.source);
    return {
      schema,
      verified: true as const,
      sourceHash: cfg.source.sha256,
      blockers: [] as string[],
      limitations: [
        'D2_RECEIPTS_ONLY_NO_HISTORICAL_MEMBER_SEAL',
        'D2_NO_PER_CALL_USAGE',
        'DYNAMIC_CALL_DENOMINATOR',
        'AMBIGUOUS_RETRIES_UNLINKED',
        'PI_NATIVE_BUDGET_AND_START_DENOMINATOR_UNKNOWN',
        'CACHE_WRITE_UNKNOWN',
        'RAW_EXIT_AND_COLD_DEPENDENCY_UNRESOLVED',
        'OLD_PARKING_NOT_TASK_MODE_EVIDENCE',
      ],
      d2,
      ...records,
    };
  } catch (e) {
    const code = e instanceof Error ? e.message : '';
    return {
      schema,
      verified: false as const,
      blockers: [
        /^[A-Z0-9_]{1,64}$/.test(code)
          ? code
          : (e as NodeJS.ErrnoException)?.code === 'ENOENT'
            ? 'HISTORY_FILE_MISSING'
            : 'HISTORY_INVALID',
      ],
    };
  }
}
