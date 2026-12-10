import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { digest, save, sealV2 } from '../../online/benchmark/measurement/v2/store.ts';
import {
  scoreExecution,
  qualify,
  gradeV2,
  readGradeV2,
  formatAttempts,
  formatRetryLimit,
  formatContractCode,
  type C2Item,
  type ScoringPackage,
  type Judge,
  type JudgeRequest,
  type JudgeReply,
} from '../../online/benchmark/measurement/v2/scoring.ts';
import { reportGrade } from '../../online/benchmark/measurement/v2/report.ts';
import type {
  Plan,
  Execution,
  ItemResult,
  RunResult,
  Branch,
  Evidence,
} from '../../online/benchmark/measurement/v2/contract.ts';

// ---------------------------------------------------------------------------
// D3-E1-Fix — judge reply format/schema robustness and bounded format-contract
// retry. Every fixture below is synthetic; no provider call is ever made.
// ---------------------------------------------------------------------------

const route = { provider: 'fixture', model: 'fixture-model', endpoint: 'http://127.0.0.1/chat/completions' };
const revision = 'fixture-r1';
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'd3-e1-fix-')));

const item = (qid = 'Q1', unresolved = false): C2Item => ({
  qid,
  instrument: 'question',
  prompt: 'What is the saved value?',
  capabilities: ['M1-01'],
  family: 'F1-fact-current',
  episode: 'E',
  track: 'R',
  loadTier: 'short',
  reference: {
    required: ['alpha'],
    optional: [],
    alternatives: [],
    noncontradiction: [],
    prohibited: [],
    uncertainty: unresolved ? { mode: 'UNRESOLVED', note: 'UNRESOLVED' } : { mode: 'none', note: '' },
    assumptions: [],
  },
  grading: { deterministic: [], semantic: [], mechanism: [] },
  resources: [],
  evidence_refs: [],
});

const evidence = (): Evidence => ({
  adapter_exposed: { sandbox_mail: true, sandbox_task_registry: true },
  effects: [],
  identity: { pid: 1, startTime: 't1', dataDomain: 'domain' },
});

function setup(items = [item()]) {
  const branch: Branch = {
    id: 'B',
    episode: 'E',
    track: 'R',
    loadTier: 'short',
    stopsEarly: false,
    reachesEpisodeEnd: true,
    kind: 'probe',
    steps: [],
    items,
    fixtures: [],
    allInputTexts: [],
  };
  const plan: Plan = {
    schema: 'measurement-v2',
    phase: 'E1',
    work: route,
    judge: route,
    versions: { c2: 'fixture', c3: 'fixture' },
    hashes: {},
    branches: [branch],
    runs: [{ id: 'run', block: 'block', branch: 'B', arm: 'pi', repeat: 1 }],
    cross: [],
    denominators: { runs: 1, branchObservations: items.length, crossObservations: 0, observations: items.length },
    oracleCanaries: [],
  };
  const captured = (i: C2Item): ItemResult => ({
    qid: i.qid,
    instrument: i.instrument,
    capabilities: i.capabilities,
    family: i.family,
    episode: i.episode,
    track: i.track,
    loadTier: i.loadTier,
    capture: 'CAPTURED',
    answer: 'alpha',
    messages: [{ id: 'm-' + i.qid, text: 'alpha' }],
    before: evidence(),
    after: evidence(),
  });
  const run: RunResult = {
    schema: 'measurement-run-v2',
    run: plan.runs[0],
    phase: 'E1',
    items: items.map(captured),
    deliveries: [],
    boundaries: [],
    resources: [],
    snapshots: [],
    initial: evidence(),
    complete: true,
  };
  const execution: Execution = {
    schema: 'measurement-execution-v2',
    phase: 'E1',
    planHash: digest(JSON.stringify(plan)),
    denominators: plan.denominators,
    runs: [run],
    cross: [],
    status: 'COMPLETE',
  };
  const pkg: ScoringPackage = { version: 'fixture', items, rubric: { grading_order: [] }, controls: [], hashes: {} };
  return { plan, branch, run, execution, pkg };
}

/** A judge whose raw replies come from a per-call script; `null` falls back to a valid PASS. */
function scripted(
  pkg: ScoringPackage,
  script: (req: JudgeRequest, call: number) => string | JudgeReply | null,
  onCall?: (req: JudgeRequest, call: number) => void,
): Judge & { calls: number } {
  const judge = {
    route,
    revision,
    // Tests take the zero-delay path; the production default is [2000, 5000].
    policy: { formatBackoffMs: [] },
    calls: 0,
    async evaluate(req: JudgeRequest): Promise<JudgeReply> {
      judge.calls++;
      onCall?.(req, judge.calls);
      const produced = script(req, judge.calls);
      if (produced !== null && typeof produced !== 'string') return produced;
      const raw = produced ?? validAnswer(req).raw;
      return { model: route.model, revision, raw };
    },
  };
  void pkg;
  return judge;
}

const answerPacket = (req: JudgeRequest) => JSON.parse(req.query.split('\nPACKET=')[1]);

/** Structurally valid atomic reply carrying a chosen c2_status. */
function validAnswer(req: JudgeRequest, status: 'PASS' | 'FAIL' = 'PASS'): { raw: string; json: any } {
  const packet = answerPacket(req);
  const facts =
    status === 'PASS'
      ? packet.items[0].reference_facts.map((f: any) => ({ id: f.id, verdict: 'SUPPORTED', quote: 'alpha', reason: 'scripted' }))
      : packet.items[0].reference_facts.map((f: any) => ({ id: f.id, verdict: 'ABSENT', quote: '', reason: 'scripted absent' }));
  const json = {
    packet_sha256: req.packetHash,
    c2_status: status,
    reason: 'scripted verdict',
    results: [{ question_id: packet.items[0].question_id, abstained: false, facts, assertions: [] }],
  };
  return { raw: JSON.stringify(json), json };
}

const controlReply = (req: JudgeRequest, pkg: ScoringPackage, statuses?: string[]) => {
  const control = pkg.controls.find((c) => c.control_id === req.id)!;
  return JSON.stringify({
    packet_sha256: req.packetHash,
    results: control.expected_item_outcomes.map((e, i) => ({
      qid: e.qid,
      status: statuses?.[i] ?? e.expected_status,
      reason: 'scripted control fixture',
    })),
  });
};

// ---------------------------------------------------------------------------
// 1. E1 pattern A — non-JSON reply and fenced JSON
// ---------------------------------------------------------------------------

test('E1 pattern A: a fenced JSON reply is accepted on the first call with no retry', async () => {
  const x = setup();
  let calls = 0;
  const judge = scripted(x.pkg, (req) => {
    calls++;
    return '```json\n' + validAnswer(req).raw + '\n```';
  });
  const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, temp());
  assert.equal(calls, 1);
  assert.equal(grade.rows[0].status, 'PASS');
  assert.equal(grade.rows[0].attempts?.length, 1);
  assert.equal(grade.rows[0].attempts?.[0].outcome, 'ACCEPTED');
});

test('E1 pattern A: a non-JSON reply is a format-contract violation, retried inside the bound, then INFRASTRUCTURE_FAILURE', async () => {
  const x = setup();
  const raws: string[] = [];
  const judge = scripted(x.pkg, () => {
    // Shape of the E1 observation: reader-side transport text, not a judge reply.
    const raw = "OpenCode Go didn't respond in time on any of 1 attempts - temporarily unavailable.";
    raws.push(raw);
    return raw;
  });
  const dir = temp();
  const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, dir);
  assert.equal(judge.calls, formatAttempts);
  assert.equal(formatAttempts, formatRetryLimit + 1);
  assert.equal(grade.rows[0].status, 'INFRASTRUCTURE_FAILURE');
  assert.equal(grade.rows[0].scored, false);
  assert.match(grade.rows[0].reason, /JUDGE_REPLY_NOT_JSON/);
  assert.equal(grade.rows[0].attempts?.length, formatAttempts);
  assert.deepEqual(grade.rows[0].attempts?.map((a) => a.attempt), [1, 2, 3]);
  assert.ok(grade.rows[0].attempts!.every((a) => a.outcome === 'FORMAT_CONTRACT_VIOLATION' && a.code === 'JUDGE_REPLY_NOT_JSON'));
  assert.equal(grade.failures.length, 1);
  assert.equal(grade.failures[0].stage, 'run:Q1');
  // Every failed attempt keeps its own raw reply; nothing is overwritten.
  const base = path.join(dir, 'answers', 'run', 'Q1');
  for (const [n, rel] of [[1, '.'], [2, 'attempt-2'], [3, 'attempt-3']] as const) {
    const saved = JSON.parse(fs.readFileSync(path.join(base, rel, 'reply.json'), 'utf8'));
    assert.equal(saved.raw, raws[n - 1]);
  }
});

// ---------------------------------------------------------------------------
// 2. E1 pattern B — INVALID_C2_JUDGE_STATUS
// ---------------------------------------------------------------------------

test('E1 pattern B: a legal c2_status with the reason named c2_reason is accepted on the first call', async () => {
  for (const status of ['PASS', 'FAIL'] as const) {
    const x = setup();
    let calls = 0;
    const judge = scripted(x.pkg, (req) => {
      calls++;
      const { json } = validAnswer(req, status);
      const renamed = { ...json, c2_reason: json.reason };
      delete (renamed as any).reason;
      return JSON.stringify(renamed);
    });
    const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, temp());
    assert.equal(calls, 1, 'the alias must resolve without spending a retry');
    assert.equal(grade.rows[0].status, status);
    assert.equal(grade.rows[0].reason, 'scripted verdict');
    assert.equal(grade.rows[0].attempts?.length, 1);
  }
});

test('E1 pattern B: an illegal c2_status value is never widened into a legal one', async () => {
  const x = setup();
  const judge = scripted(x.pkg, (req) => {
    const { json } = validAnswer(req);
    return JSON.stringify({ ...json, c2_status: 'MAYBE' });
  });
  const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, temp());
  assert.equal(judge.calls, formatAttempts);
  assert.equal(grade.rows[0].status, 'INFRASTRUCTURE_FAILURE');
  assert.ok(grade.rows[0].attempts!.every((a) => a.code === 'INVALID_C2_JUDGE_STATUS'));
});

test('E1 pattern B: a missing reason and two conflicting reason fields are format-contract violations', async () => {
  for (const mutate of [
    (json: any) => {
      delete json.reason;
      return json;
    },
    (json: any) => ({ ...json, c2_reason: 'a different rationale' }),
  ]) {
    const x = setup();
    const judge = scripted(x.pkg, (req) => JSON.stringify(mutate(validAnswer(req).json)));
    const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, temp());
    assert.equal(judge.calls, formatAttempts);
    assert.equal(grade.rows[0].status, 'INFRASTRUCTURE_FAILURE');
    assert.ok(
      grade.rows[0].attempts!.every((a) => a.code === 'INVALID_C2_JUDGE_STATUS' || a.code === 'JUDGE_REPLY_AMBIGUOUS_REASON'),
    );
  }
});

// ---------------------------------------------------------------------------
// 3. E1 pattern C — Invalid atomic evaluation: assertion evidence
// ---------------------------------------------------------------------------

test('E1 pattern C: a paraphrased assertion quote and an unknown assertion status are never auto-repaired', async () => {
  for (const assertion of [
    { quote: 'alpha (paraphrased)', claim: 'c', status: 'UNSUPPORTED_BY_REFERENCE', fact_ids: [] },
    { quote: 'alpha', claim: 'c', status: 'SUPPORTED_BY_REFERENCE', fact_ids: ['f1'] },
  ]) {
    const x = setup();
    const judge = scripted(x.pkg, (req) => {
      const { json } = validAnswer(req);
      json.results[0].assertions = [assertion];
      return JSON.stringify(json);
    });
    const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, temp());
    assert.equal(judge.calls, formatAttempts);
    assert.equal(grade.rows[0].status, 'INFRASTRUCTURE_FAILURE');
    assert.ok(grade.rows[0].attempts!.every((a) => a.code === 'INVALID_ATOMIC_EVALUATION'));
    assert.match(grade.rows[0].reason, /Invalid atomic evaluation: assertion evidence/);
  }
});

test('E1 pattern C: the first legally parseable attempt wins and earlier failures stay in the audit ledger', async () => {
  const x = setup();
  const dir = temp();
  const judge = scripted(x.pkg, (req, call) => {
    if (call === 1) {
      const { json } = validAnswer(req);
      json.results[0].assertions = [{ quote: 'alpha', claim: 'c', status: 'SUPPORTED_BY_REFERENCE', fact_ids: ['f1'] }];
      return JSON.stringify(json);
    }
    // A second valid reply must never be consulted for selection: attempt 2 is the first valid one.
    return validAnswer(req, 'FAIL').raw;
  });
  const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, dir);
  assert.equal(judge.calls, 2);
  assert.equal(grade.rows[0].status, 'FAIL');
  assert.equal(grade.rows[0].attempts?.length, 2);
  assert.equal(grade.rows[0].attempts?.[0].outcome, 'FORMAT_CONTRACT_VIOLATION');
  assert.equal(grade.rows[0].attempts?.[0].code, 'INVALID_ATOMIC_EVALUATION');
  assert.equal(grade.rows[0].attempts?.[1].outcome, 'ACCEPTED');
  const first = JSON.parse(fs.readFileSync(path.join(dir, 'answers', 'run', 'Q1', 'reply.json'), 'utf8'));
  assert.equal(first.raw.includes('SUPPORTED_BY_REFERENCE'), true);
  assert.equal(fs.existsSync(path.join(dir, 'answers', 'run', 'Q1', 'attempt-2', 'reply.json')), true);
});

// ---------------------------------------------------------------------------
// 4. Negative anti-cheat tests
// ---------------------------------------------------------------------------

test('a valid low score is never retried, even when a later call would score higher', async () => {
  for (const status of ['FAIL', 'UNRESOLVED'] as const) {
    const x = setup([item('Q1', status === 'UNRESOLVED')]);
    let calls = 0;
    const judge = scripted(x.pkg, (req, call) => {
      calls++;
      if (call === 1) {
        if (status === 'FAIL') return validAnswer(req, 'FAIL').raw;
        const { json } = validAnswer(req);
        json.c2_status = 'UNRESOLVED';
        return JSON.stringify(json);
      }
      return validAnswer(req, 'PASS').raw;
    });
    const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, temp());
    assert.equal(calls, 1, 'a legally parseable verdict must cost exactly one judge call');
    assert.equal(grade.rows[0].status, status);
    assert.equal(grade.rows[0].attempts?.length, 1);
    assert.equal(grade.rows[0].attempts?.[0].outcome, 'ACCEPTED');
  }
});

test('JUDGE_IDENTITY_DRIFT and JUDGE_REVISION_DRIFT fail immediately and are never retried', async () => {
  for (const drift of [
    { model: 'other-model', revision },
    { model: route.model, revision: 'other-revision' },
  ]) {
    const x = setup([item(), item('Q2')]);
    const judge = scripted(x.pkg, (req) => ({ ...drift, raw: validAnswer(req).raw }));
    const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, temp());
    assert.equal(judge.calls, 1, 'drift must cost exactly one judge call');
    assert.equal(grade.rows[0].status, 'INFRASTRUCTURE_FAILURE');
    assert.match(grade.rows[0].reason, /DRIFT/);
    assert.equal(grade.rows[0].attempts?.length, 1);
    assert.equal(grade.rows[0].attempts?.[0].outcome, 'OTHER_FAILURE');
    assert.equal(grade.rows[0].attempts?.[0].code, null);
    assert.equal(grade.rows[1].reason, 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT');
    assert.equal(grade.rows[1].attempts, undefined);
  }
});

test('format-contract classification is an explicit allowlist', () => {
  const retryable: [unknown, string][] = [
    [new Error('JUDGE_REPLY_NOT_JSON: Unexpected token'), 'JUDGE_REPLY_NOT_JSON'],
    [new Error('INVALID_C2_JUDGE_STATUS'), 'INVALID_C2_JUDGE_STATUS'],
    [new Error('JUDGE_REPLY_AMBIGUOUS_REASON'), 'JUDGE_REPLY_AMBIGUOUS_REASON'],
    [new Error('CONTROL_REPLY_INVALID'), 'CONTROL_REPLY_INVALID'],
    [new Error('Invalid atomic evaluation: assertion evidence'), 'INVALID_ATOMIC_EVALUATION'],
    [new Error('Invalid atomic evaluation: response digest or question count'), 'INVALID_ATOMIC_EVALUATION'],
  ];
  for (const [error, code] of retryable) assert.equal(formatContractCode(error), code);
  for (const error of [
    new Error('JUDGE_IDENTITY_DRIFT'),
    new Error('JUDGE_REVISION_DRIFT'),
    new Error('QUALIFICATION_LABEL_MISMATCH:CTL-F9-UNK-VAL:CP-R08-001-M1'),
    new Error('C2_ATOMIC_DISAGREEMENT'),
    new Error('UNSUPPORTED_UNRESOLVED'),
    new Error('JUDGE_HTTP_502'),
    new Error('READER_INCOMPLETE'),
    new Error('JUDGE_DISABLED'),
    new SyntaxError('Unexpected token'),
  ])
    assert.equal(formatContractCode(error), null, String(error));
});

// ---------------------------------------------------------------------------
// 5. Qualification: format violations retry, semantic label mismatches never do
// ---------------------------------------------------------------------------

function controlPackage() {
  const x = setup([item('Q1'), { ...item('M'), instrument: 'mechanism' as const }]);
  x.pkg.controls = [
    {
      control_id: 'c',
      anchor_qid: 'Q1',
      candidate_response: 'fixture',
      expected_outcome: 'PASS',
      expected_item_outcomes: [
        { qid: 'Q1', expected_status: 'PASS', allowed_statuses: ['PASS'] },
        { qid: 'M', expected_status: 'PREREQUISITE_NOT_MET', allowed_statuses: ['PREREQUISITE_NOT_MET', 'UNRESOLVED'] },
      ],
    },
  ];
  return x;
}

test('qualification admits only when every control label is inside its allowed statuses', async () => {
  const x = controlPackage();
  const judge = scripted(x.pkg, (req) => controlReply(req, x.pkg));
  const q = await qualify(x.pkg, judge, temp());
  assert.equal(q.admitted, true);
  assert.equal(q.checked, 1);
  assert.equal(judge.calls, 1);
  assert.equal(q.results[0].attempts.length, 1);
});

test('a semantic label mismatch is never retried and still refuses admission', async () => {
  const x = controlPackage();
  const judge = scripted(x.pkg, (req) => controlReply(req, x.pkg, ['PASS', 'PASS']));
  await assert.rejects(qualify(x.pkg, judge, temp()), /QUALIFICATION_LABEL_MISMATCH:c:M/);
  assert.equal(judge.calls, 1, 'a valid but disallowed label must not buy a retry');
});

test('a qualification format violation retries inside the bound and still refuses admission', async () => {
  const x = controlPackage();
  const judge = scripted(x.pkg, () => 'not json at all');
  await assert.rejects(qualify(x.pkg, judge, temp()), /JUDGE_REPLY_NOT_JSON/);
  assert.equal(judge.calls, formatAttempts);
});

test('scoreExecution keeps admitted=false and refuses semantic scoring after a qualification label mismatch', async () => {
  const x = controlPackage();
  const judge = scripted(x.pkg, (req) => (req.kind === 'control' ? controlReply(req, x.pkg, ['PASS', 'PASS']) : validAnswer(req).raw));
  const grade = await scoreExecution(x.plan, x.execution, x.pkg, judge, temp());
  assert.equal(grade.qualification.admitted, false);
  assert.equal(grade.qualification.checked, 0);
  assert.equal(grade.qualification.total, 1);
  assert.equal(grade.qualification.attempts?.length, 1);
  assert.equal(grade.failures[0].stage, 'qualification');
  const answer = grade.rows.find((r) => r.qid === 'Q1')!;
  assert.equal(answer.status, 'INFRASTRUCTURE_FAILURE');
  assert.equal(answer.reason, 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT');
  assert.equal(answer.scored, false);
  assert.equal(judge.calls, 1);
});

// ---------------------------------------------------------------------------
// 6. Sealed audit: failed attempts are members of the sealed grade
// ---------------------------------------------------------------------------

test('a sealed grade keeps every failed attempt as a sealed audit member', async () => {
  const x = setup();
  const root = temp();
  const c2 = path.join(root, 'package');
  fs.mkdirSync(c2);
  fs.mkdirSync(path.join(c2, 'controls'));
  const rubric = {
    version: 'fixture',
    status_vocabulary: ['PASS', 'FAIL', 'UNRESOLVED', 'NOT_TESTED', 'UNSUPPORTED', 'UNADAPTED', 'ABSENT_CAPABILITY', 'PREREQUISITE_NOT_MET', 'REAL_ERROR', 'INFRASTRUCTURE_FAILURE'],
    grading_order: [],
    controls_summary: { total: 0 },
  };
  for (const [name, value] of Object.entries({
    'package.json': { version: 'fixture' },
    'items.json': x.pkg.items,
    'rubrics.json': rubric,
    'controls/controls.json': { version: 'fixture', controls: [], counts: { total: 0 } },
  })) {
    save(path.join(c2, name), value);
    x.plan.hashes['c2/' + name] = digest(fs.readFileSync(path.join(c2, name)));
  }
  x.execution.planHash = digest(JSON.stringify(x.plan));
  save(path.join(root, 'plan-v2.json'), x.plan);
  save(path.join(root, 'prepared-v2.json'), { schema: 'measurement-prepared-v2', planHash: x.execution.planHash });
  save(path.join(root, 'execution-v2.json'), x.execution);
  sealV2(root, ['plan-v2.json', 'prepared-v2.json', 'execution-v2.json']);

  let calls = 0;
  const judge = scripted(x.pkg, (req, call) => {
    calls++;
    if (call === 1) return 'reader transport error text';
    if (call === 2) {
      const { json } = validAnswer(req);
      json.results[0].assertions = [{ quote: 'alpha', claim: 'c', status: 'SUPPORTED_BY_REFERENCE', fact_ids: ['f1'] }];
      return JSON.stringify(json);
    }
    return validAnswer(req).raw;
  });
  const grade = await gradeV2(root, c2, judge);
  assert.equal(calls, 3);
  assert.equal(grade.rows[0].status, 'PASS');
  assert.equal(grade.rows[0].attempts?.length, 3);

  const seal = JSON.parse(fs.readFileSync(path.join(root, 'grades-v2', grade.id, 'sealed-grade-v2.json'), 'utf8'));
  const members = Object.keys(seal.hashes);
  for (const member of [
    'grade.json',
    'answers/run/Q1/request.json',
    'answers/run/Q1/reply.json',
    'answers/run/Q1/attempt-2/request.json',
    'answers/run/Q1/attempt-2/reply.json',
    'answers/run/Q1/attempt-3/request.json',
    'answers/run/Q1/attempt-3/reply.json',
  ])
    assert.ok(members.includes(member), 'missing sealed audit member ' + member);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'grades-v2', grade.id, 'answers/run/Q1/reply.json'), 'utf8')).raw, 'reader transport error text');
  // Re-reading the sealed grade re-verifies every attempt byte.
  assert.equal(readGradeV2(root, grade.id).id, grade.id);
  assert.equal(reportGrade(grade).rows[0].status, 'PASS');
});

// ---------------------------------------------------------------------------
// 7. Backward compatibility: the sealed E1 regrade still rebuilds offline
// ---------------------------------------------------------------------------

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const exportBundle = path.join(repository, '.local/issue122-stage-e/e1/export-ea3c4f72-24ea-4b41-9bf7-e46f6d855d9b');
const regradeId = 'bdd0b6b2-c398-49e3-85d5-988cbb3ed3c3';
const offlineReport = path.join(repository, '.local/issue122-stage-e/e1/e1-r2-report-offline.json');

test(
  'sealed E1 regrade still rebuilds byte-identically offline with the judge disabled',
  { skip: !fs.existsSync(path.join(exportBundle, 'sealed-v2.json')) || !fs.existsSync(offlineReport) },
  () => {
    const result = spawnSync(
      path.join(repository, 'node_modules/.bin/tsx'),
      ['test_case/online/benchmark/cli.ts', 'measure-v2', 'report', '--bundle', exportBundle, '--grade', regradeId],
      { cwd: repository, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, BENCHMARK_DISABLE_JUDGE: '1' } },
    );
    assert.equal(result.status, 0, result.stderr);
    const produced = JSON.parse(result.stdout.slice(result.stdout.indexOf('{')));
    const expected = JSON.parse(fs.readFileSync(offlineReport, 'utf8').slice(fs.readFileSync(offlineReport, 'utf8').indexOf('{')));
    assert.equal(JSON.stringify(produced), JSON.stringify(expected));
    assert.equal(produced.report.gradeId, regradeId);
    assert.equal(produced.report.qualification.admitted, true);
    assert.equal(produced.report.rows.length, 84);
  },
);
