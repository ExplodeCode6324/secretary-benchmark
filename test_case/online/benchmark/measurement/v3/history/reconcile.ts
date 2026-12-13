import { requireThat as check, sha } from '../../../io.ts';
import type { Execution, Plan, RunResult } from '../../v2/contract.ts';
import type { Grade, GradeRow } from '../../v2/scoring.ts';
import { mapSecretaryRoute, formatPromptRouteText, SUPPORTED_ROUTES } from '../../v2/routes.ts';
import { counts, diagnostics, summarizeRuns } from './diagnostics.ts';

type Seal = { members: number; sha256: string };
type Verification = {
  archive: string;
  members: number;
  coverage: Record<string, number>;
  seals: Record<string, Seal>;
};
type Group = 'main' | 'backfill';
const json = JSON.stringify;

function cause(s?: string) {
  return (
    [
      'PI_TURN_TIMEOUT',
      'PI_MODEL_ERROR:429',
      'PI_MODEL_ERROR:502',
      'SECRETARY_INPUT_STATE:CLAIMED',
      'C2_ATOMIC_DISAGREEMENT',
      'JUDGE_REPLY_NOT_JSON',
      'QUALIFICATION_LABEL_MISMATCH',
    ].find((code) => s?.includes(code)) ??
    (s?.includes("reading 'producer'")
      ? 'MISSING_PRODUCER'
      : /fetch failed|terminated/.test(s ?? '')
        ? 'TRANSPORT'
        : s?.includes('Invalid atomic evaluation')
          ? 'ATOMIC_FORMAT'
          : 'UNCLASSIFIED')
  );
}

function route(run: RunResult) {
  const delivery = run.deliveries.at(-1)?.delivery;
  if (!delivery || !SUPPORTED_ROUTES.has(delivery.route)) return null;
  const producer = mapSecretaryRoute(delivery).producer;
  const prompt = formatPromptRouteText(delivery);
  const allowed =
    (delivery.route === 'user_message' && producer === 'MASTER' && prompt === delivery.text) ||
    (delivery.route === 'declared_input' &&
      delivery.kind === 'input' &&
      producer === 'ENVIRONMENT' &&
      prompt.startsWith('[source_route=declared_input'));
  return { route: delivery.route, kind: delivery.kind, producer, allowed, sequence: delivery.sequence };
}
function compact(r: GradeRow) {
  return {
    status: r.status,
    scored: r.scored,
    capture: r.capture,
    error: r.status === 'INFRASTRUCTURE_FAILURE' || r.status === 'NOT_TESTED' ? cause(r.reason) : null,
    attempts:
      r.attempts?.map((a) => ({
        attempt: a.attempt,
        outcome: a.outcome,
        code: a.code,
        error: a.error ? cause(a.error) : null,
      })) ?? [],
  };
}

function verifyGradeRows(g: Grade, execution: Execution) {
  const expected = new Map<string, [string | null, string, string, number]>();
  for (const { run, items } of execution.runs)
    for (const i of items) expected.set(run.id + ':' + i.qid, [run.id, i.qid, run.arm, run.repeat]);
  for (const c of execution.cross)
    expected.set('cross:' + c.arm + ':' + c.repeat + ':' + c.qid, [null, c.qid, c.arm, c.repeat]);
  check(expected.size === execution.denominators.observations, 'MISSING_PLANNED_OBSERVATION');
  for (const r of g.rows) {
    check(json(expected.get(r.key)) === json([r.runId, r.qid, r.arm, r.repeat]), 'OBSERVATION_KEY');
    expected.delete(r.key);
  }
  check(!expected.size, 'GRADE_INCOMPLETE');
}

export function reconcileRows(
  base: GradeRow[],
  retry: GradeRow[],
  backfill: GradeRow[],
  inheritedKeys: number | undefined,
) {
  const index = new Map(retry.map((r) => [r.key, r]));
  const replacements = new Map(backfill.map((r) => [r.key, r]));
  check(
    index.size === retry.length && retry.length === base.length && replacements.size === backfill.length,
    'DUPLICATE_ROW',
  );
  let inherited = 0;
  const rows = base.map((old) => {
    const next = index.get(old.key);
    const replacement = replacements.get(old.key);
    check(
      next &&
        [next, replacement].every(
          (r) =>
            !r || json([r.runId, r.qid, r.arm, r.repeat]) === json([old.runId, old.qid, old.arm, old.repeat]),
        ),
      'REVIEW_KEY',
    );
    index.delete(old.key);
    if (old.runId && old.status !== 'INFRASTRUCTURE_FAILURE') {
      check(json(old) === json(next), 'INHERITANCE_DRIFT');
      inherited++;
    }
    if (replacement) {
      check(old.runId && old.status === 'NOT_TESTED', 'INVALID_REPLACEMENT');
      replacements.delete(old.key);
    }
    return {
      key: old.key,
      runId: old.runId,
      arm: old.arm,
      qid: old.qid,
      repeat: old.repeat,
      original: compact(old),
      review: compact(next),
      backfill: replacement ? compact(replacement) : null,
      status: (replacement ?? next).status,
    };
  });
  check(inherited === inheritedKeys && !index.size && !replacements.size, 'INHERITANCE_COUNT');
  return rows;
}

export function reconcile(data: Map<string, any>, roots: Record<string, string>) {
  const verification: Verification = data.get('verified');
  check(verification, 'ARCHIVE_UNVERIFIED');
  const { seals } = verification;
  function read(group: Group) {
    const plan: Plan = data.get(group + '/plan-v2.json');
    const execution: Execution = data.get(group + '/execution-v2.json');
    check(
      plan?.schema === 'measurement-v2' &&
        plan.phase === 'E2' &&
        execution?.schema === 'measurement-execution-v2' &&
        execution.phase === 'E2' &&
        sha(json(plan)) === execution.planHash &&
        json(plan.runs) === json(execution.runs.map((r) => r.run)) &&
        json(plan.denominators) === json(execution.denominators) &&
        json(plan.cross) === json(execution.cross) &&
        plan.runs.length === plan.denominators.runs &&
        new Set(plan.runs.map((r) => r.id)).size === plan.runs.length &&
        seals[group + '/sealed-v2.json'],
      'EXECUTION_LINK',
    );
    const hash = sha(json(execution));
    const grades: Grade[] = [];
    for (const [key, value] of data) {
      if (!key.startsWith(group + '/grades-v2/')) continue;
      const g = value as Grade;
      check(
        g.schema === 'measurement-grade-v2' &&
          g.executionHash === hash &&
          g.planHash === execution.planHash &&
          key === group + '/grades-v2/' + g.id + '/grade.json' &&
          seals[key.replace('grade.json', 'sealed-grade-v2.json')],
        'GRADE_LINK',
      );
      verifyGradeRows(g, execution);
      grades.push(g);
    }
    grades.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const original = grades.find((g) => g.kind === 'original');
    const admitted = grades.filter((g) => g.qualification.admitted);
    const [base, review] = admitted;
    check(
      grades.every(
        (g) =>
          g.qualification.admitted ||
          g.failures.some((f) => cause(f.error) === 'QUALIFICATION_LABEL_MISMATCH'),
      ) &&
        original &&
        !original.qualification.admitted &&
        base?.regrades === original.id &&
        admitted.length === (group === 'main' ? 2 : 1) &&
        grades.length === (group === 'main' ? 5 : 2) &&
        grades.every(
          (g) =>
            g === original ||
            (g.kind === 'regrade' &&
              (g === base
                ? g.regrades === original.id
                : g.regradeScope === 'infra-only' && g.regrades === base.id)),
        ) &&
        admitted.every(
          (g) => g.qualification.checked === g.qualification.total && g.qualification.total === 36,
        ),
      'GRADE_CHAIN',
    );
    const runs = execution.runs.map((r, i) => {
      const key = group + '/runs/' + (i + 1);
      check(seals[key + '/sealed-v2.json'], 'RUN_SEAL_MISSING');
      return diagnostics(r, data.get(key));
    });
    return { plan, execution, grades, base, review, runs };
  }
  const first = data.get('first/interrupted');
  const main = read('main'),
    fill = read('backfill');
  for (const [group, id] of Object.entries(roots))
    check(data.get(group + '/prepared-v2.json')?.id === id, 'ROOT_ID');
  const firstSeals = Object.keys(seals).filter((k) => k.startsWith('first/'));
  check(
    first?.error === 'Error: OWNED_STOP' &&
      firstSeals.length === 15 &&
      firstSeals.every((_, i) => seals['first/runs/' + (i + 1) + '/sealed-v2.json']) &&
      json(data.get('first/plan-v2.json')) === json(main.plan),
    'FIRST_FAILURE',
  );
  const grades = [...main.grades, ...fill.grades];
  const contract = (g: Grade) => json([g.judge, g.version, g.packageHashes]);
  check(
    grades.every((g) => contract(g) === contract(main.base)) &&
      json(main.plan.hashes) === json(fill.plan.hashes),
    'SCORER_DRIFT',
  );
  check(
    main.runs.length === 216 &&
      fill.runs.length === 6 &&
      fill.runs.every((r) => r.complete) &&
      fill.execution.runs.every((r) =>
        main.execution.runs.some(
          (m) => json(m.run) === json(r.run) && cause(m.failure) === 'MISSING_PRODUCER' && route(m)?.allowed,
        ),
      ),
    'RUN_SELECTION',
  );
  const rows = reconcileRows(main.base.rows, main.review.rows, fill.base.rows, main.review.inheritedKeys);
  const missing = rows
    .filter((r) => r.status === 'NOT_TESTED')
    .map((r) => {
      const run = main.execution.runs.find((x) => x.run.id === r.runId);
      check(run && cause(run.failure) === r.review.error, 'FAILURE_LINK');
      return { key: r.key, arm: r.arm, repeat: r.repeat, cause: cause(run.failure), at: route(run) };
    });
  const replaced = new Set(fill.runs.map((r) => r.id));
  const superseded = main.runs.filter((r) => replaced.has(r.id));
  const runs = [...main.runs.filter((r) => !replaced.has(r.id)), ...fill.runs];
  check(
    rows.length === 810 &&
      rows.filter((r) => r.backfill).length === 27 &&
      new Set(runs.map((r) => r.id)).size === 216,
    'E2_DENOMINATOR',
  );
  return {
    verification,
    first: { sealedRuns: firstSeals.length, interruptedRun: 16, error: 'OWNED_STOP' },
    grades: grades.map((g) => ({
      id: g.id,
      kind: g.kind,
      prior: g.regrades ?? null,
      scope: g.regradeScope ?? 'all',
      admitted: g.qualification.admitted,
      checked: g.qualification.checked,
      total: g.qualification.total,
      inherited: g.inheritedKeys ?? null,
      errors: counts(g.failures.map((x) => cause(x.error))),
      states: counts(g.rows.map((r) => r.status)),
    })),
    rows,
    missing,
    superseded,
    runs,
    summary: {
      planned: rows.length,
      adjudicable: rows.filter((r) => r.status === 'PASS' || r.status === 'FAIL').length,
      states: counts(rows.map((r) => r.status)),
      changes: counts(rows.map((r) => r.original.status + '->' + r.status)),
      unresolvedRoutes: missing.filter((r) => !r.at?.allowed).length,
      missing: counts(missing.map((r) => r.cause)),
      arms: Object.fromEntries(
        ['secretary', 'pi'].map((arm) => [
          arm,
          {
            states: counts(rows.filter((r) => r.arm === arm).map((r) => r.status)),
            ...summarizeRuns(runs.filter((r) => r.arm === arm)),
          },
        ]),
      ),
    },
  };
}
