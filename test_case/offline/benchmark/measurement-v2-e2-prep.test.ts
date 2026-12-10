/**
 * Stage E2 preparation:
 *  - `measurement.arms` (explicit optional arm subset, identical plan/report bytes when omitted)
 *  - bounded answer-grading concurrency and interrupted-grade resume
 * The frozen C3/C2/B2 packages are only read. The E1-r3 byte-for-byte report regression stays in
 * measurement-v2-resume.test.ts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {compile} from '../../online/benchmark/measurement/v2/config.ts';
import {
  scoreExecution,
  gradeV2,
  readGradeV2,
  loadScoringPackage,
  gradeConcurrency,
  gradeConcurrencyLimit,
  scoringVersion,
  type C2Item,
  type Judge,
  type JudgeReply,
  type JudgeRequest,
  type ScoringPackage,
} from '../../online/benchmark/measurement/v2/scoring.ts';
import {reportGrade, reportV2} from '../../online/benchmark/measurement/v2/report.ts';
import {save, read, digest, sealV2} from '../../online/benchmark/measurement/v2/store.ts';
import {executeBranch, resumeV2} from '../../online/benchmark/measurement/v2/runner.ts';
import {evidenceFiles} from '../../online/benchmark/measurement/store.ts';
import {fixture, put} from './fixtures/measurement-v2-package.ts';
import type {Config, Plan, Execution, Item, ItemResult, RunResult, Branch, Evidence, TargetFactory} from '../../online/benchmark/measurement/v2/contract.ts';

const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'e2-prep-')));
const route = {provider: 'fixture', model: 'fixture-model', endpoint: 'http://127.0.0.1/chat/completions'};
const revision = 'fixture-r1';
const statusVocabulary = ['PASS', 'FAIL', 'UNRESOLVED', 'NOT_TESTED', 'UNSUPPORTED', 'UNADAPTED', 'ABSENT_CAPABILITY', 'PREREQUISITE_NOT_MET', 'REAL_ERROR', 'INFRASTRUCTURE_FAILURE'];
const frozenRoot = path.resolve('.local/issue122-stage-c');
const frozenConfig = () => ({schema: 'measurement-v2' as const, phase: 'E2' as const, b2: path.resolve('.local/issue122-stage-b/b2'), c2: path.join(frozenRoot, 'c2'), c3: path.join(frozenRoot, 'c3'), work: route, judge: route});
const hasFrozen = () => fs.existsSync(path.join(frozenRoot, 'c3/final-hashes.json'));

function cli(args: string[], env: Record<string, string> = {}, ok = true) {
  const r = spawnSync('npm', ['run', '--silent', 'benchmark', '--', 'measure-v2', ...args], {cwd: process.cwd(), encoding: 'utf8', env: {...process.env, ...env}, maxBuffer: 16 * 1024 * 1024});
  if (ok) assert.equal(r.status, 0, r.stderr + '\n' + r.stdout);
  else {
    assert.notEqual(r.status, 0);
    return r;
  }
  return JSON.parse(r.stdout);
}
function treeHash(directory: string) {
  const out: Record<string, string> = {};
  const walk = (dir: string, relative = '') => {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name), member = path.join(relative, name), stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) {out[member] = '<symlink>';continue;}
      if (stat.isDirectory()) walk(file, member);
      else out[member] = digest(fs.readFileSync(file));
    }
  };
  walk(directory);
  return out;
}
function livePid() {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], {stdio: 'ignore'});
  assert.ok(child.pid);
  return {pid: child.pid!, stop: () => child.kill('SIGKILL')};
}
/** Rewrites chosen C3 members and re-derives final-hashes.json so only the intended invariant breaks. */
function rewriteC3(root: string, change: (files: Record<string, any>) => void) {
  const names = ['manifest.json', 'run-plan.json', 'block-schedule.json', 'e1-plan.json', 'denominators.json', 'input-hashes.json'];
  const files: Record<string, any> = Object.fromEntries(names.map((name) => [name, read(path.join(root, 'c3', name))]));
  change(files);
  const final: Record<string, unknown> = {};
  for (const name of names) {
    fs.rmSync(path.join(root, 'c3', name));
    final['private/' + name] = {sha256: put(root, 'c3/' + name, files[name])};
  }
  fs.rmSync(path.join(root, 'c3/final-hashes.json'));
  put(root, 'c3/final-hashes.json', {files: final});
}

// ---------------------------------------------------------------- Task A: explicit arm subset

test('omitting arms keeps the frozen E2 plan structure and denominators exactly as before', {skip: !hasFrozen()}, () => {
  const plain = compile(frozenConfig());
  assert.deepEqual(Object.keys(plain), ['schema', 'phase', 'work', 'judge', 'versions', 'hashes', 'branches', 'runs', 'cross', 'denominators', 'oracleCanaries']);
  assert.equal('selectedArms' in plain, false);
  assert.equal('deferredArms' in plain, false);
  assert.equal('fullDenominators' in plain, false);
  assert.deepEqual(plain.denominators, {runs: 324, branchObservations: 1197, crossObservations: 18, observations: 1215});
  // Naming every arm explicitly is not a subset: the compiled plan and its hash stay identical.
  const all = compile({...frozenConfig(), arms: ['pi', 'secretary', 'prokbot']});
  assert.equal(JSON.stringify(all), JSON.stringify(plain));
  assert.equal(digest(JSON.stringify(all)), digest(JSON.stringify(plain)));
});

test('the frozen E1-r3 plan still recompiles byte for byte on this build', {skip: !fs.existsSync(path.resolve('.local/issue122-stage-e/e1-r3/export-7095fa35-c08a-4d1c-9581-6c0f07188198/plan-v2.json'))}, () => {
  const bundle = path.resolve('.local/issue122-stage-e/e1-r3/export-7095fa35-c08a-4d1c-9581-6c0f07188198');
  const stored = read(path.join(bundle, 'plan-v2.json'));
  const plan = compile({schema: 'measurement-v2', phase: 'E1', b2: path.resolve('.local/issue122-stage-b/b2'), c2: path.join(frozenRoot, 'c2'), c3: path.join(frozenRoot, 'c3'), work: stored.work, judge: stored.judge});
  assert.equal(JSON.stringify(plan), JSON.stringify(stored));
  assert.equal(digest(JSON.stringify(plan)), read(path.join(bundle, 'prepared-v2.json')).planHash);
  assert.deepEqual(Object.keys(plan), Object.keys(stored));
});

test('an arm subset keeps frozen run order and rotation and records the deferred arms', {skip: !hasFrozen()}, () => {
  const plain = compile(frozenConfig());
  const subset = compile({...frozenConfig(), arms: ['pi', 'secretary']});
  assert.deepEqual(subset.selectedArms, ['secretary', 'pi']);
  assert.deepEqual(subset.deferredArms, ['prokbot']);
  assert.deepEqual(subset.denominators, {runs: 216, branchObservations: 798, crossObservations: 12, observations: 810});
  assert.deepEqual(subset.fullDenominators, plain.denominators);
  // Order is the frozen order, not the config order: the subset is a subsequence of the full plan.
  const ids = new Set(subset.runs.map((r) => r.id));
  assert.deepEqual(subset.runs.map((r) => r.id), plain.runs.filter((r) => ids.has(r.id)).map((r) => r.id));
  assert.equal(subset.runs.every((r) => r.arm !== 'prokbot'), true);
  assert.equal(subset.runs.length, 216);
  const crossIds = new Set(subset.cross.map((c) => `${c.arm}:${c.repeat}:${c.qid}`));
  assert.deepEqual(subset.cross.map((c) => `${c.arm}:${c.repeat}:${c.qid}`), plain.cross.filter((c) => crossIds.has(`${c.arm}:${c.repeat}:${c.qid}`)).map((c) => `${c.arm}:${c.repeat}:${c.qid}`));
  assert.deepEqual([...new Set(subset.cross.map((c) => c.arm))], ['secretary', 'pi']);
  // Every selected arm/repeat still owns all of its branch runs, so cross observations can resolve.
  for (const pair of new Set(subset.cross.map((c) => `${c.arm}:${c.repeat}`))) {
    const [arm, repeat] = pair.split(':');
    const full = plain.runs.filter((r) => r.arm === arm && r.repeat === Number(repeat)).length;
    const kept = subset.runs.filter((r) => r.arm === arm && r.repeat === Number(repeat)).length;
    assert.equal(kept, full, pair);
  }
  // Branch definitions are arm-agnostic and stay complete.
  assert.deepEqual(subset.branches, plain.branches);
  // The deferred ProkBot share is exactly the remainder.
  assert.equal(plain.runs.length - subset.runs.length, 108);
});

test('a selected arm must exist in the frozen schedule and the list itself is closed', () => {
  const folder = temp();
  fixture(folder, ['secretary', 'pi']);
  const measurement: Config = {schema: 'measurement-v2', phase: 'E1', b2: path.join(folder, 'b2'), c2: path.join(folder, 'c2'), c3: path.join(folder, 'c3'), work: route, judge: route};
  const plan = compile({...measurement, arms: ['secretary']});
  assert.deepEqual(plan.denominators, {runs: 1, branchObservations: 4, crossObservations: 0, observations: 4});
  assert.deepEqual(plan.selectedArms, ['secretary']);
  assert.deepEqual(plan.deferredArms, ['pi']);
  assert.deepEqual(plan.fullDenominators, {runs: 2, branchObservations: 8, crossObservations: 0, observations: 8});
  assert.throws(() => compile({...measurement, arms: ['prokbot']}), /MISSING_SELECTED_ARM:prokbot/);
  for (const arms of [[], ['secretary', 'secretary'], ['codex']]) {
    assert.throws(() => compile({...measurement, arms: arms as any}), /INVALID_SELECTED_ARMS/, JSON.stringify(arms));
  }
  assert.throws(() => compile({...measurement, arms: ['secretary', 42] as any}), /INVALID_SELECTED_ARMS/);
  assert.throws(() => compile({...measurement, arms: 'secretary' as any}), /INVALID_SELECTED_ARMS/);
  // Omitting `arms` still compiles the complete two-arm schedule without selection keys.
  const plain = compile(measurement);
  assert.deepEqual(plain.denominators, {runs: 2, branchObservations: 8, crossObservations: 0, observations: 8});
  assert.equal('selectedArms' in plain, false);
});

test('a subset never skips frozen package integrity or the complete denominator', {skip: !hasFrozen()}, () => {
  const tamperedC3 = path.join(temp(), 'c3');
  fs.cpSync(path.join(frozenRoot, 'c3'), tamperedC3, {recursive: true});
  fs.appendFileSync(path.join(tamperedC3, 'run-plan.json'), ' ');
  assert.throws(() => compile({...frozenConfig(), c3: tamperedC3, arms: ['secretary']}), /C3_HASH_MISMATCH:run-plan/);
  const tamperedC2 = path.join(temp(), 'c2');
  fs.cpSync(path.join(frozenRoot, 'c2'), tamperedC2, {recursive: true});
  fs.appendFileSync(path.join(tamperedC2, 'items.json'), ' ');
  assert.throws(() => compile({...frozenConfig(), c2: tamperedC2, arms: ['secretary']}), /FROZEN_INPUT_CHANGED:c2\/items\.json/);
  // A resized frozen denominator still fails on the FULL schedule before any arm is deferred.
  const folder = temp();
  fixture(folder);
  rewriteC3(folder, (files) => {
    files['e1-plan.json'].denominator.branch_runs = 2;
    files['denominators.json'].e2.branch_runs = 2;
  });
  const measurement: Config = {schema: 'measurement-v2', phase: 'E1', b2: path.join(folder, 'b2'), c2: path.join(folder, 'c2'), c3: path.join(folder, 'c3'), work: route, judge: route};
  assert.throws(() => compile({...measurement, arms: ['secretary']}), /FROZEN_DENOMINATOR_MISMATCH/);
  assert.throws(() => compile(measurement), /FROZEN_DENOMINATOR_MISMATCH/);
});

test('the operator CLI runs, grades, reports and exports an arm subset without the deferred arm', () => {
  const folder = temp();
  const config = fixture(folder);
  // A leftover ProkBot runtime path must not be resolved or validated when no ProkBot run is planned.
  put(folder, 'operator.json', {...config, runtime: {piRuntime: '/absolute/missing/pi-runtime', prokConfig: '/absolute/missing/prok-runtime.json'}, measurement: {...config.measurement, arms: ['secretary', 'pi']}});
  const result = cli(['all', '--config', path.join(folder, 'operator.json')]);
  assert.deepEqual(result.denominators, {runs: 2, branchObservations: 8, crossObservations: 0, observations: 8});
  assert.equal(result.execution.status, 'COMPLETE');
  assert.equal(result.report.planned, 8);
  assert.deepEqual(result.report.selectedArms, ['secretary', 'pi']);
  assert.deepEqual(result.report.deferredArms, ['prokbot']);
  assert.deepEqual(result.report.fullDenominators, {runs: 3, branchObservations: 12, crossObservations: 0, observations: 12});
  const plan = read(path.join(result.root, 'plan-v2.json'));
  assert.deepEqual(plan.selectedArms, ['secretary', 'pi']);
  assert.equal(read(path.join(result.root, 'prepared-v2.json')).planHash, digest(JSON.stringify(plan)));
  const execution = read(path.join(result.root, 'execution-v2.json'));
  assert.deepEqual([...new Set(execution.runs.map((r: any) => r.run.arm))], ['secretary', 'pi']);
  assert.equal(execution.denominators.observations, 8);
  const grade = read(path.join(result.root, 'grades-v2', result.grade, 'grade.json'));
  assert.deepEqual(grade.selectedArms, ['secretary', 'pi']);
  assert.deepEqual(grade.deferredArms, ['prokbot']);
  assert.equal(grade.fullDenominators.observations, 12);
  const out = path.join(folder, 'export');
  cli(['export', '--run', result.id, '--grade', result.grade, '--out', out]);
  const rebuilt = cli(['report', '--bundle', out, '--grade', result.grade], {BENCHMARK_DISABLE_TARGET: '1', BENCHMARK_DISABLE_JUDGE: '1'});
  assert.deepEqual(rebuilt.report, result.report);
  assert.deepEqual(rebuilt.report.selectedArms, ['secretary', 'pi']);
  // The leftover runtime path is kept in the private operator config, never resolved for the subset.
  assert.equal(read(path.join(result.root, 'operator-v2.json')).runtime.prokConfig, '/absolute/missing/prok-runtime.json');
  // A full-arms grade is untouched by the new keys.
  const fullFolder = temp();
  fixture(fullFolder);
  const fullResult = cli(['all', '--config', path.join(fullFolder, 'operator.json')]);
  assert.equal('selectedArms' in fullResult.report, false);
  assert.equal(JSON.stringify(fullResult.report).includes('selectedArms'), false);
  assert.deepEqual(fullResult.denominators, {runs: 3, branchObservations: 12, crossObservations: 0, observations: 12});
});

test('a subset run resumes its own arm-runs and never starts the deferred arm', async () => {
  const folder = temp();
  fixture(folder);
  const measurement: Config = {schema: 'measurement-v2', phase: 'E1', b2: path.join(folder, 'b2'), c2: path.join(folder, 'c2'), c3: path.join(folder, 'c3'), work: route, judge: route, arms: ['secretary', 'pi']};
  const plan = compile(measurement);
  assert.deepEqual(plan.runs.map((r) => r.arm), ['secretary', 'pi']);
  const root = path.join(folder, 'run');
  save(path.join(root, 'plan-v2.json'), plan);
  save(path.join(root, 'prepared-v2.json'), {schema: 'measurement-prepared-v2', planHash: digest(JSON.stringify(plan))});
  const called: string[] = [];
  const factory: TargetFactory = async (context) => {
    called.push(context.arm);
    return {
      deliver: async (delivery) => ({deliveryId: delivery.id, delivered: true, messages: delivery.kind === 'probe' ? [{id: 'msg-' + delivery.id, text: 'alpha', deliveryId: delivery.id}] : [], idle: true}),
      snapshot: async () => evidence(),
      exposeResource: async () => ({status: 'PASS' as const}),
      boundary: async (boundary) => ({id: boundary.id, kind: boundary.kind, status: 'UNRESOLVED' as const}),
      ownWriteResult: async () => ({delivered: false, reason_code: 'NO_MODEL_WRITE'}),
      close: async () => {},
    };
  };
  // The Secretary arm-run is already sealed; the pi slot never started.
  const directory = path.join(root, 'runs', '1');
  fs.mkdirSync(directory, {recursive: true, mode: 0o700});
  await executeBranch(plan, plan.runs[0], directory, factory, new AbortController().signal);
  sealV2(directory, evidenceFiles(directory));
  save(path.join(root, 'progress-1.json'), {run: plan.runs[0].id, result: 'runs/1/result.json', completed: 1, planned: plan.runs.length});
  const dead = spawnSync(process.execPath, ['-e', '']).pid!;
  save(path.join(root, 'started-v2.json'), {pid: dead, at: new Date().toISOString()});
  const sealedRun = treeHash(directory);
  called.length = 0;
  const execution = await resumeV2(root, {secretary: factory, pi: factory});
  assert.deepEqual(called, ['pi'], 'the deferred ProkBot arm must never be dispatched');
  assert.deepEqual(treeHash(directory), sealedRun);
  assert.equal(execution.denominators.runs, 2);
  assert.equal(execution.denominators.observations, 8);
  assert.equal(execution.runs.length, 2);
  assert.deepEqual(execution.runs.map((r) => r.run.arm), ['secretary', 'pi']);
  assert.equal(fs.existsSync(path.join(root, 'runs', '3')), false);
  assert.equal(read(path.join(root, 'resumed-v2-1.json')).remainingRuns.length, 1);
  assert.equal(read(path.join(root, 'sealed-v2.json')).hashes['resumed-v2-1.json'] !== undefined, true);
  // The sealed subset execution grades against its own filtered denominator.
  const pkg = loadScoringPackage(plan, path.join(folder, 'c2'));
  const grade = await scoreExecution(plan, execution, pkg, makeJudge(pkg).judge, temp());
  assert.equal(grade.rows.length, 8);
  assert.deepEqual(grade.selectedArms, ['secretary', 'pi']);
  assert.deepEqual(grade.fullDenominators, {runs: 3, branchObservations: 12, crossObservations: 0, observations: 12});
  assert.deepEqual(reportGrade(grade).selectedArms, ['secretary', 'pi']);
});

// ---------------------------------------------------------------- Task C fixtures

const evidence = (): Evidence => ({adapter_exposed: {sandbox_mail: true, sandbox_task_registry: true}, effects: [], identity: {pid: 1, startTime: 't1', dataDomain: 'domain'}});
function protocolReply(pkg: ScoringPackage, request: JudgeRequest): JudgeReply {
  if (request.kind === 'control') {
    const control = pkg.controls.find((c) => c.control_id === request.id)!;
    return {model: route.model, revision, raw: JSON.stringify({packet_sha256: request.packetHash, results: control.expected_item_outcomes.map((e) => ({qid: e.qid, status: e.expected_status, reason: 'scripted control protocol fixture'}))})};
  }
  const packet = JSON.parse(request.query.split('\nPACKET=')[1]);
  return {model: route.model, revision, raw: JSON.stringify({packet_sha256: request.packetHash, c2_status: 'PASS', reason: 'scripted protocol fixture only', results: packet.items.map((i: any) => ({question_id: i.question_id, abstained: false, facts: i.reference_facts.map((f: any) => ({id: f.id, verdict: 'SUPPORTED', quote: i.answer, reason: 'scripted'})), assertions: []}))})};
}
function makeJudge(pkg: ScoringPackage, behavior: {delayMs?: number | ((call: number) => number); onCall?: (call: number, request: JudgeRequest) => JudgeReply | Error | undefined} = {}) {
  const stats = {calls: 0, inFlight: 0, maxInFlight: 0};
  const judge: Judge = {
    route,
    revision,
    // Tests take the zero-delay path; the production default is [2000, 5000].
    policy: { formatBackoffMs: [] },
    async evaluate(request) {
      stats.calls++;
      stats.inFlight++;
      stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
      try {
        const delay = typeof behavior.delayMs === 'function' ? behavior.delayMs(stats.calls) : behavior.delayMs;
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        const forced = behavior.onCall?.(stats.calls, request);
        if (forced instanceof Error) throw forced;
        if (forced) return forced;
        return protocolReply(pkg, request);
      } finally {
        stats.inFlight--;
      }
    },
  };
  return {judge, stats};
}
/** One sealed E1 run with a real on-disk C2 package, so gradeV2 is exercised end to end. */
function sealedRun(options: {questions?: number; control?: boolean} = {}) {
  const questions = options.questions ?? 4, root = temp(), c2 = path.join(root, 'package');
  const qids = Array.from({length: questions}, (_, i) => 'Q' + (i + 1));
  const items: C2Item[] = qids.map((qid) => ({qid, instrument: 'question' as const, prompt: 'Recall saved ' + qid, capabilities: ['M1-01'], family: 'F1-fact-current', episode: 'E', track: 'R', loadTier: 'short', reference: {required: ['alpha'], optional: [], alternatives: [], noncontradiction: [], prohibited: [], uncertainty: {mode: 'none', note: ''}, assumptions: []}, grading: {deterministic: [], semantic: [], mechanism: []}, resources: [], evidence_refs: []}));
  const controls = options.control
    ? [{control_id: 'CTL-1', anchor_qid: qids[0], candidate_response: 'alpha', expected_outcome: 'PASS' as const, expected_item_outcomes: [{qid: qids[0], expected_status: 'PASS' as const, allowed_statuses: ['PASS' as const]}]}]
    : [];
  const branch: Branch = {id: 'B', episode: 'E', track: 'R', loadTier: 'short', stopsEarly: false, reachesEpisodeEnd: true, kind: 'probe', steps: [], items: items as unknown as Item[], fixtures: [], allInputTexts: []};
  const plan: Plan = {schema: 'measurement-v2', phase: 'E1', work: route, judge: route, versions: {c2: 'fixture-c2', c3: 'fixture-c3'}, hashes: {}, branches: [branch], runs: [{id: 'run', block: 'block', branch: 'B', arm: 'pi', repeat: 1}], cross: [], denominators: {runs: 1, branchObservations: questions, crossObservations: 0, observations: questions}, oracleCanaries: []};
  const write = (name: string, value: unknown) => {
    save(path.join(c2, name), value);
    plan.hashes['c2/' + name] = digest(fs.readFileSync(path.join(c2, name)));
  };
  write('package.json', {version: 'fixture-c2'});
  write('items.json', items);
  write('rubrics.json', {version: 'fixture-c2', status_vocabulary: statusVocabulary, controls_summary: {total: controls.length}, grading_order: []});
  write('controls/controls.json', {version: 'fixture-c2', counts: {total: controls.length}, controls});
  const captured = (i: C2Item): ItemResult => ({qid: i.qid, instrument: i.instrument, capabilities: i.capabilities, family: i.family, episode: i.episode, track: i.track, loadTier: i.loadTier, capture: 'CAPTURED', answer: 'alpha', messages: [{id: 'm-' + i.qid, text: 'alpha'}], before: evidence(), after: evidence()});
  const run: RunResult = {schema: 'measurement-run-v2', run: plan.runs[0], phase: 'E1', items: items.map(captured), deliveries: [], boundaries: [], resources: [], snapshots: [], initial: evidence(), complete: true};
  const execution: Execution = {schema: 'measurement-execution-v2', phase: 'E1', planHash: digest(JSON.stringify(plan)), denominators: plan.denominators, runs: [run], cross: [], status: 'COMPLETE'};
  save(path.join(root, 'plan-v2.json'), plan);
  save(path.join(root, 'prepared-v2.json'), {schema: 'measurement-prepared-v2', planHash: execution.planHash});
  save(path.join(root, 'execution-v2.json'), execution);
  sealV2(root, ['plan-v2.json', 'prepared-v2.json', 'execution-v2.json']);
  return {root, c2, plan, execution, pkg: loadScoringPackage(plan, c2)};
}
function killGrade(root: string, c2: string, spec: Record<string, unknown>) {
  return spawnSync(process.execPath, ['--import', 'tsx', path.resolve('test_case/offline/benchmark/fixtures/measurement-v2-grade-kill.ts'), root, c2, JSON.stringify(spec)], {cwd: process.cwd(), encoding: 'utf8'});
}
const gradeDirectory = (root: string) => path.join(root, 'grades-v2', fs.readdirSync(path.join(root, 'grades-v2'))[0]);

// ---------------------------------------------------------------- Task C: bounded concurrency

test('answer grading concurrency keeps the planned row order and is bounded', async () => {
  const {plan, execution, pkg} = sealedRun({questions: 8});
  const sequential = makeJudge(pkg, {delayMs: 2});
  const first = await scoreExecution(plan, execution, pkg, sequential.judge, temp(), {concurrency: 1});
  assert.equal(sequential.stats.maxInFlight, 1);
  assert.equal(sequential.stats.calls, 8);
  const parallel = makeJudge(pkg, {delayMs: 2});
  const second = await scoreExecution(plan, execution, pkg, parallel.judge, temp(), {concurrency: 4});
  assert.equal(parallel.stats.maxInFlight, 4);
  assert.equal(parallel.stats.calls, 8);
  assert.deepEqual(second.rows, first.rows);
  assert.deepEqual(second.rows.map((r) => r.key), ['run:Q1', 'run:Q2', 'run:Q3', 'run:Q4', 'run:Q5', 'run:Q6', 'run:Q7', 'run:Q8']);
  assert.deepEqual(second.failures, first.failures);
  assert.equal(second.qualification.admitted, true);
  // The default stays 1 and takes the same code path.
  const fallback = makeJudge(pkg);
  const third = await scoreExecution(plan, execution, pkg, fallback.judge, temp());
  assert.equal(fallback.stats.maxInFlight, 1);
  assert.deepEqual(third.rows, first.rows);
});

test('invalid concurrency values are refused before any judge call or directory', async () => {
  const {root, c2, plan, execution, pkg} = sealedRun();
  for (const value of [0, -1, 1.5, gradeConcurrencyLimit + 1, NaN]) {
    assert.throws(() => gradeConcurrency(value), /INVALID_GRADE_CONCURRENCY/, String(value));
    await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {concurrency: value}), /INVALID_GRADE_CONCURRENCY/, String(value));
    await assert.rejects(() => scoreExecution(plan, execution, pkg, makeJudge(pkg).judge, temp(), {concurrency: value}), /INVALID_GRADE_CONCURRENCY/, String(value));
  }
  assert.equal(fs.existsSync(path.join(root, 'grades-v2')), false);
  assert.equal(gradeConcurrency(undefined), 1);
  assert.equal(gradeConcurrency(gradeConcurrencyLimit), gradeConcurrencyLimit);
});

test('a drift verdict stops dispatch of answers that have not started yet', async () => {
  const {plan, execution, pkg} = sealedRun({questions: 6});
  const drift = makeJudge(pkg, {onCall: (call) => (call === 1 ? Error('JUDGE_IDENTITY_DRIFT') : undefined)});
  const grade = await scoreExecution(plan, execution, pkg, drift.judge, temp(), {concurrency: 1});
  assert.equal(drift.stats.calls, 1);
  assert.equal(grade.rows[0].status, 'INFRASTRUCTURE_FAILURE');
  assert.match(grade.rows[0].reason, /JUDGE_IDENTITY_DRIFT/);
  assert.ok(grade.rows.slice(1).every((r) => r.reason === 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT'));
  assert.deepEqual(grade.rows.map((r) => r.status), Array.from({length: 6}, () => 'INFRASTRUCTURE_FAILURE'));
  assert.deepEqual(grade.failures.map((f) => f.stage), ['run:Q1']);
  // With a pool, only the already in-flight calls are used: they finish, nothing else is dispatched.
  const pooled = makeJudge(pkg, {delayMs: (call) => (call === 1 ? 0 : 50), onCall: (call) => (call === 1 ? Error('JUDGE_IDENTITY_DRIFT') : undefined)});
  const concurrent = await scoreExecution(plan, execution, pkg, pooled.judge, temp(), {concurrency: 3});
  assert.equal(pooled.stats.calls, 3, `dispatched ${pooled.stats.calls} calls after an early drift`);
  assert.match(concurrent.rows[0].reason, /JUDGE_IDENTITY_DRIFT/);
  assert.deepEqual(concurrent.rows.slice(1, 3).map((r) => r.status), ['PASS', 'PASS']);
  assert.ok(concurrent.rows.slice(3).every((r) => r.reason === 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT'));
  assert.deepEqual(concurrent.rows.map((r) => r.key), ['run:Q1', 'run:Q2', 'run:Q3', 'run:Q4', 'run:Q5', 'run:Q6']);
  assert.deepEqual(concurrent.failures.map((f) => f.stage), ['run:Q1']);
});

// ---------------------------------------------------------------- Task C: resume

test('an interrupted grade resumes from its own evidence and never re-asks an answered packet', async () => {
  const {root, c2, plan, execution, pkg} = sealedRun({questions: 4, control: true});
  // call 1 = control, call 2 = Q1, call 3 = Q2 (killed while writing the reply); Q3/Q4 never start.
  const killed = killGrade(root, c2, {killAtCall: 3, truncate: true});
  assert.equal(killed.signal, 'SIGKILL', killed.stderr);
  const directory = gradeDirectory(root);
  const id = path.basename(directory);
  const started = read(path.join(directory, 'grade-started-v2.json'));
  assert.equal(started.schema, 'measurement-grade-started-v2');
  assert.equal(started.id, id);
  assert.equal(started.kind, 'original');
  assert.equal(started.pid, killed.pid);
  assert.equal(started.executionHash, digest(JSON.stringify(execution)));
  assert.equal(started.planHash, execution.planHash);
  assert.equal(started.scoringVersion, scoringVersion);
  assert.deepEqual(started.judge, {route, revision});
  assert.deepEqual(started.packageHashes, pkg.hashes);
  assert.equal(fs.existsSync(path.join(directory, 'grade.json')), false);
  assert.equal(fs.existsSync(path.join(directory, 'sealed-grade-v2.json')), false);
  assert.ok(fs.existsSync(path.join(directory, 'qualification', 'CTL-1', 'reply.json')));
  assert.ok(fs.existsSync(path.join(directory, 'answers', 'run', 'Q1', 'reply.json')));
  assert.ok(fs.existsSync(path.join(directory, 'answers', 'run', 'Q2', 'request.json')));
  assert.equal(fs.readFileSync(path.join(directory, 'answers', 'run', 'Q2', 'reply.json'), 'utf8'), '{"raw":"');
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q3')), false);
  const answered = treeHash(path.join(directory, 'answers', 'run', 'Q1'));
  const control = treeHash(path.join(directory, 'qualification', 'CTL-1'));
  const truncated = fs.readFileSync(path.join(directory, 'answers', 'run', 'Q2', 'reply.json'));

  const resume = makeJudge(pkg);
  const grade = await gradeV2(root, c2, resume.judge, {resumeGrade: id, concurrency: 2});
  // Only Q2 (in a fresh slot), Q3 and Q4 reach the judge.
  assert.equal(resume.stats.calls, 3);
  assert.deepEqual(treeHash(path.join(directory, 'answers', 'run', 'Q1')), answered);
  assert.deepEqual(treeHash(path.join(directory, 'qualification', 'CTL-1')), control);
  assert.deepEqual(fs.readFileSync(path.join(directory, 'answers', 'run', 'Q2', 'reply.json')), truncated);
  assert.deepEqual(grade.rows.map((r) => r.key), ['run:Q1', 'run:Q2', 'run:Q3', 'run:Q4']);
  assert.ok(grade.rows.every((r) => r.status === 'PASS'), JSON.stringify(grade.rows.map((r) => r.status)));
  assert.deepEqual(grade.rows[1].attempts?.map((a) => [a.attempt, a.directory, a.outcome]), [[1, '.', 'OTHER_FAILURE'], [2, 'attempt-2', 'ACCEPTED']]);
  assert.equal(grade.rows[1].attempts?.[0].error, 'UNANSWERED_DISPATCH_NOT_REPLAYED');
  assert.equal(read(path.join(directory, 'resumed-grade-v2-1.json')).pid, process.pid);
  assert.equal(read(path.join(directory, 'grade.json')).id, id);
  const seal = read(path.join(directory, 'sealed-grade-v2.json'));
  for (const name of ['grade-started-v2.json', 'resumed-grade-v2-1.json', 'grade.json', 'qualification/CTL-1/request.json', 'qualification/CTL-1/reply.json', 'answers/run/Q1/request.json', 'answers/run/Q1/reply.json', 'answers/run/Q2/request.json', 'answers/run/Q2/reply.json', 'answers/run/Q2/attempt-2/request.json', 'answers/run/Q2/attempt-2/reply.json', 'answers/run/Q3/request.json', 'answers/run/Q4/reply.json']) assert.ok(seal.hashes[name], 'missing seal member ' + name);
  assert.equal(readGradeV2(root, id).rows.length, 4);
  assert.equal(reportV2(root, id).planned, 4);
  // A sealed grade is immutable: a second resume is refused and writes nothing.
  const before = treeHash(directory);
  await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {resumeGrade: id}), /GRADE_ALREADY_SEALED/);
  assert.deepEqual(treeHash(directory), before);
  assert.equal(readGradeV2(root, id).id, id);
});

test('resume refuses every unsafe grade precondition with zero writes', async () => {
  const {root, c2, pkg} = sealedRun({questions: 3, control: true});
  // No such grade at all, and a malformed identifier.
  await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {resumeGrade: '11111111-2222-3333-4444-555555555555'}), /GRADE_NOT_STARTED/);
  await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {resumeGrade: 'not-a-uuid'}), /INVALID_GRADE_ID/);
  await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {resumeGrade: '11111111-2222-3333-4444-555555555555', regrades: 'x'}), /GRADE_RESUME_WITH_REGRADES/);
  const killed = killGrade(root, c2, {killAtCall: 2});
  assert.equal(killed.signal, 'SIGKILL', killed.stderr);
  const pristine = gradeDirectory(root);
  const id = path.basename(pristine);
  assert.ok(fs.existsSync(path.join(pristine, 'answers', 'run', 'Q1', 'request.json')));
  assert.equal(fs.existsSync(path.join(pristine, 'answers', 'run', 'Q1', 'reply.json')), false);
  const rewriteStarted = (directory: string, change: (value: any) => void) => {
    const file = path.join(directory, 'grade-started-v2.json'), value = read(file);
    change(value);
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  };
  const cases: {name: string; expected: RegExp; zeroWrite: boolean; damage: (directory: string) => void}[] = [
    {name: 'missing started record', expected: /GRADE_NOT_STARTED/, zeroWrite: true, damage: (d) => fs.rmSync(path.join(d, 'grade-started-v2.json'))},
    {name: 'unreadable started record', expected: /GRADE_NOT_STARTED: grade-started-v2\.json is unreadable/, zeroWrite: true, damage: (d) => fs.writeFileSync(path.join(d, 'grade-started-v2.json'), '{"schema":')},
    {name: 'foreign grade id', expected: /GRADE_RESUME_MISMATCH: grade-started-v2\.json/, zeroWrite: true, damage: (d) => rewriteStarted(d, (s) => {s.id = '11111111-2222-3333-4444-555555555555';})},
    {name: 'changed execution', expected: /GRADE_RESUME_MISMATCH: executionHash/, zeroWrite: true, damage: (d) => rewriteStarted(d, (s) => {s.executionHash = '0'.repeat(64);})},
    {name: 'changed plan', expected: /GRADE_RESUME_MISMATCH: planHash/, zeroWrite: true, damage: (d) => rewriteStarted(d, (s) => {s.planHash = '0'.repeat(64);})},
    {name: 'changed scoring version', expected: /GRADE_RESUME_MISMATCH: scoringVersion/, zeroWrite: true, damage: (d) => rewriteStarted(d, (s) => {s.scoringVersion = 'other';})},
    {name: 'changed scoring implementation', expected: /GRADE_RESUME_MISMATCH: implementationHashes/, zeroWrite: true, damage: (d) => rewriteStarted(d, (s) => {s.implementationHashes = {...s.implementationHashes, 'scoring.ts': '0'.repeat(64)};})},
    {name: 'changed judge', expected: /GRADE_RESUME_MISMATCH: judge/, zeroWrite: true, damage: (d) => rewriteStarted(d, (s) => {s.judge = {...s.judge, revision: 'other'};})},
    {name: 'changed package', expected: /GRADE_RESUME_MISMATCH: packageHashes/, zeroWrite: true, damage: (d) => rewriteStarted(d, (s) => {s.packageHashes = {...s.packageHashes, 'c2/items.json': '0'.repeat(64)};})},
    {name: 'illegal owner pid', expected: /INVALID_GRADE_PID/, zeroWrite: true, damage: (d) => rewriteStarted(d, (s) => {s.pid = 0;})},
    {name: 'symlinked evidence', expected: /GRADE_SYMLINK/, zeroWrite: true, damage: (d) => fs.symlinkSync(path.join(d, 'answers', 'run', 'Q1'), path.join(d, 'answers', 'run', 'Q9'))},
    {name: 'mismatched saved request', expected: /GRADE_RESUME_REQUEST_MISMATCH: packet/, zeroWrite: false, damage: (d) => {const file = path.join(d, 'answers', 'run', 'Q1', 'request.json'), value = read(file);value.packetHash = '0'.repeat(64);fs.writeFileSync(file, JSON.stringify(value));}},
    {name: 'changed saved request bodies', expected: /GRADE_RESUME_REQUEST_MISMATCH: request/, zeroWrite: false, damage: (d) => {const file = path.join(d, 'answers', 'run', 'Q1', 'request.json'), value = read(file);value.query += ' ';fs.writeFileSync(file, JSON.stringify(value));}},
  ];
  for (const item of cases) {
    const copy = temp();
    fs.cpSync(root, copy, {recursive: true});
    const directory = path.join(copy, 'grades-v2', id);
    item.damage(directory);
    const before = treeHash(directory);
    await assert.rejects(() => gradeV2(copy, c2, makeJudge(pkg).judge, {resumeGrade: id}), item.expected, item.name);
    assert.equal(fs.existsSync(path.join(directory, 'grade.json')), false, item.name);
    assert.equal(fs.existsSync(path.join(directory, 'sealed-grade-v2.json')), false, item.name);
    if (item.zeroWrite) {
      assert.equal(fs.existsSync(path.join(directory, 'resumed-grade-v2-1.json')), false, item.name);
      assert.deepEqual(treeHash(directory), before, item.name);
    } else {
      // A mismatched saved request is found while replaying, after the immutable resume record.
      assert.ok(fs.existsSync(path.join(directory, 'resumed-grade-v2-1.json')), item.name);
      assert.deepEqual(Object.keys(treeHash(directory)).sort(), [...Object.keys(before), 'resumed-grade-v2-1.json'].sort(), item.name);
    }
    fs.rmSync(copy, {recursive: true, force: true});
  }
  // A live owner is never assumed dead.
  const holder = livePid();
  try {
    const copy = temp();
    fs.cpSync(root, copy, {recursive: true});
    const directory = path.join(copy, 'grades-v2', id);
    rewriteStarted(directory, (s) => {s.pid = holder.pid;});
    const before = treeHash(directory);
    await assert.rejects(() => gradeV2(copy, c2, makeJudge(pkg).judge, {resumeGrade: id}), /GRADE_STILL_ACTIVE/);
    assert.deepEqual(treeHash(directory), before);
    fs.rmSync(copy, {recursive: true, force: true});
  } finally {
    holder.stop();
  }
});

test('normal CLI grade entry resumes an interrupted grade, accepts concurrency and stays sealed', () => {
  const folder = temp();
  fixture(folder);
  const prepared = cli(['prepare', '--config', path.join(folder, 'operator.json')]);
  cli(['run', '--run', prepared.id]);
  // The grade dies on its second answer while writing that reply.
  const killed = killGrade(prepared.root, path.join(folder, 'c2'), {killAtCall: 2, truncate: true, revision: 'scripted-fixture-v1'});
  assert.equal(killed.signal, 'SIGKILL', killed.stderr);
  const gradeId = fs.readdirSync(path.join(prepared.root, 'grades-v2'))[0];
  assert.equal(fs.existsSync(path.join(prepared.root, 'grades-v2', gradeId, 'grade.json')), false);
  const resumed = cli(['grade', '--run', prepared.id, '--resume-grade', gradeId, '--concurrency', '4']);
  assert.equal(resumed.id, gradeId);
  assert.equal(resumed.planned, 12);
  const record = read(path.join(prepared.root, 'grades-v2', gradeId, 'resumed-grade-v2-1.json'));
  assert.equal(record.schema, 'measurement-grade-resume-v2');
  assert.ok(Number.isSafeInteger(record.pid) && record.pid > 0);
  assert.notEqual(record.pid, killed.pid);
  assert.ok(read(path.join(prepared.root, 'grades-v2', gradeId, 'sealed-grade-v2.json')).hashes['grade-started-v2.json']);
  assert.ok(read(path.join(prepared.root, 'grades-v2', gradeId, 'sealed-grade-v2.json')).hashes['resumed-grade-v2-1.json']);
  const report = cli(['report', '--run', prepared.id, '--grade', gradeId], {BENCHMARK_DISABLE_TARGET: '1', BENCHMARK_DISABLE_JUDGE: '1'});
  assert.equal(report.report.planned, 12);
  const out = path.join(folder, 'export');
  cli(['export', '--run', prepared.id, '--grade', gradeId, '--out', out]);
  const rebuilt = cli(['report', '--bundle', out, '--grade', gradeId], {BENCHMARK_DISABLE_TARGET: '1', BENCHMARK_DISABLE_JUDGE: '1'});
  assert.deepEqual(rebuilt.report, report.report);
  // Every refusal path of the new options.
  assert.match(cli(['grade', '--run', prepared.id, '--resume-grade', gradeId], {}, false).stderr, /GRADE_ALREADY_SEALED/);
  assert.match(cli(['grade', '--run', prepared.id, '--resume-grade', gradeId, '--regrades', gradeId], {}, false).stderr, /GRADE_RESUME_WITH_REGRADES/);
  assert.match(cli(['grade', '--bundle', out, '--resume-grade', gradeId], {}, false).stderr, /BUNDLE_IS_READ_ONLY/);
  assert.match(cli(['grade', '--run', prepared.id, '--concurrency', '99'], {}, false).stderr, /INVALID_GRADE_CONCURRENCY/);
  assert.match(cli(['grade', '--run', prepared.id, '--resume-grade', 'not-a-uuid'], {}, false).stderr, /INVALID_GRADE_ID/);
});

// ---------------------------------------------------------------- Task C R6: breaker, failure records, resume gates

test('a tripped breaker never starts another format attempt', async () => {
  const {plan, execution, pkg} = sealedRun({questions: 3});
  // Q1 drifts immediately; Q2 is already in flight and returns a format violation afterwards.
  const judge = makeJudge(pkg, {delayMs: (call) => (call === 2 ? 60 : 0), onCall: (call) => (call === 1 ? Error('JUDGE_IDENTITY_DRIFT') : call === 2 ? {model: route.model, revision, raw: '{}'} : undefined)});
  const directory = temp();
  const grade = await scoreExecution(plan, execution, pkg, judge.judge, directory, {concurrency: 2});
  assert.equal(judge.stats.calls, 2, 'the format retry must not be dispatched after the breaker tripped');
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q2', 'attempt-2')), false);
  assert.match(grade.rows[0].reason, /JUDGE_IDENTITY_DRIFT/);
  assert.equal(grade.rows[1].status, 'INFRASTRUCTURE_FAILURE');
  assert.equal(grade.rows[1].reason, 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT');
  assert.deepEqual(grade.rows[1].attempts?.map((a) => [a.attempt, a.code]), [[1, 'INVALID_C2_JUDGE_STATUS']]);
  assert.equal(grade.rows[2].reason, 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT');
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q3')), false);
  assert.deepEqual(grade.failures.map((f) => f.stage), ['run:Q1', 'run:Q2']);
});

test('a judge call that throws leaves a replayed failure record instead of a retryable slot', async () => {
  const {plan, execution, pkg} = sealedRun({questions: 4});
  const judge = makeJudge(pkg, {onCall: (call) => (call === 1 ? Error('JUDGE_HTTP_502') : call === 2 ? Error('JUDGE_IDENTITY_DRIFT') : undefined)});
  const directory = temp();
  const grade = await scoreExecution(plan, execution, pkg, judge.judge, directory);
  assert.equal(judge.stats.calls, 2);
  const records = [read(path.join(directory, 'answers', 'run', 'Q1', 'failure.json')), read(path.join(directory, 'answers', 'run', 'Q2', 'failure.json'))];
  for (const [index, expected] of ['Error: JUDGE_HTTP_502', 'Error: JUDGE_IDENTITY_DRIFT'].entries()) {
    const record = records[index];
    assert.equal(record.schema, 'measurement-grade-failure-v2');
    assert.equal(record.error, expected);
    assert.equal(record.code, null);
    assert.ok(Number.isFinite(Date.parse(record.at)), 'failure.json must record when it was written');
  }
  assert.deepEqual(grade.rows.map((r) => r.status), Array.from({length: 4}, () => 'INFRASTRUCTURE_FAILURE'));
  assert.match(grade.rows[0].reason, /JUDGE_HTTP_502/);
  assert.match(grade.rows[1].reason, /JUDGE_IDENTITY_DRIFT/);
  assert.equal(grade.rows[1].attempts?.[0].code, null);
  assert.equal(grade.rows[2].reason, 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT');
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q3')), false, 'a tripped breaker must not create a slot');
});

test('a resumed grade replays recorded judge failures and dispatches nothing', async () => {
  const {root, c2, pkg} = sealedRun({questions: 4});
  // Q1 drifts, Q2 fails with HTTP right after, Q3 hangs; the process dies while Q3 waits.
  // The drift lands within microseconds, so the breaker is set long before Q2's call returns.
  const killed = killGrade(root, c2, {concurrency: 3, killAfterMs: 300, calls: [{throw: 'JUDGE_IDENTITY_DRIFT'}, {delayMs: 30, throw: 'JUDGE_HTTP_502'}, {delayMs: 60000}]});
  assert.equal(killed.signal, 'SIGKILL', killed.stderr);
  const directory = gradeDirectory(root);
  const id = path.basename(directory);
  const driftFailure = treeHash(path.join(directory, 'answers', 'run', 'Q1'));
  const httpFailure = treeHash(path.join(directory, 'answers', 'run', 'Q2'));
  assert.ok(fs.existsSync(path.join(directory, 'answers', 'run', 'Q1', 'failure.json')));
  assert.ok(fs.existsSync(path.join(directory, 'answers', 'run', 'Q2', 'failure.json')));
  assert.ok(fs.existsSync(path.join(directory, 'answers', 'run', 'Q3', 'request.json')));
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q3', 'reply.json')), false);
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q4')), false);

  const resume = makeJudge(pkg);
  const grade = await gradeV2(root, c2, resume.judge, {resumeGrade: id});
  assert.equal(resume.stats.calls, 0, 'a recorded drift must forbid every new judge request');
  assert.match(grade.rows[0].reason, /JUDGE_IDENTITY_DRIFT/);
  assert.match(grade.rows[1].reason, /JUDGE_HTTP_502/);
  assert.equal(grade.rows[2].reason, 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT');
  assert.equal(grade.rows[3].reason, 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT');
  assert.deepEqual(treeHash(path.join(directory, 'answers', 'run', 'Q1')), driftFailure);
  assert.deepEqual(treeHash(path.join(directory, 'answers', 'run', 'Q2')), httpFailure);
  assert.deepEqual(grade.rows[0].attempts?.map((a) => a.error), ['Error: JUDGE_IDENTITY_DRIFT']);
  assert.deepEqual(grade.rows[1].attempts?.map((a) => a.error), ['Error: JUDGE_HTTP_502']);
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q3', 'attempt-2')), false);
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q4')), false);
});

test('a resumed grade keeps saved verdicts even when a drift was recorded elsewhere', async () => {
  const {root, c2, pkg} = sealedRun({questions: 3});
  // Q1 hangs, Q2 drifts immediately, Q3 answers PASS while Q1 is still in flight; the process dies.
  const killed = killGrade(root, c2, {concurrency: 3, killAfterMs: 300, calls: [{delayMs: 60000}, {throw: 'JUDGE_IDENTITY_DRIFT'}, {delayMs: 60}]});
  assert.equal(killed.signal, 'SIGKILL', killed.stderr);
  const directory = gradeDirectory(root);
  const id = path.basename(directory);
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q1', 'reply.json')), false);
  assert.ok(fs.existsSync(path.join(directory, 'answers', 'run', 'Q2', 'failure.json')));
  assert.ok(fs.existsSync(path.join(directory, 'answers', 'run', 'Q3', 'reply.json')));
  const saved = treeHash(path.join(directory, 'answers', 'run', 'Q3'));

  const resume = makeJudge(pkg);
  const grade = await gradeV2(root, c2, resume.judge, {resumeGrade: id});
  assert.equal(resume.stats.calls, 0);
  assert.deepEqual(grade.rows.map((r) => r.status), ['INFRASTRUCTURE_FAILURE', 'INFRASTRUCTURE_FAILURE', 'PASS']);
  assert.equal(grade.rows[0].reason, 'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT');
  assert.match(grade.rows[1].reason, /JUDGE_IDENTITY_DRIFT/);
  assert.deepEqual(treeHash(path.join(directory, 'answers', 'run', 'Q3')), saved, 'a saved verdict must never be rewritten');
  assert.equal(fs.existsSync(path.join(directory, 'answers', 'run', 'Q1', 'attempt-2')), false);
  assert.equal(readGradeV2(root, id).rows[2].status, 'PASS');
});

test('a resumed original never becomes a second sealed original', async () => {
  const {root, c2, pkg} = sealedRun({questions: 4});
  const killed = killGrade(root, c2, {killAtCall: 2});
  assert.equal(killed.signal, 'SIGKILL', killed.stderr);
  const interrupted = gradeDirectory(root);
  const id = path.basename(interrupted);
  // A fresh original is still allowed while no grade of this execution is sealed.
  const sealed = await gradeV2(root, c2, makeJudge(pkg).judge);
  assert.notEqual(sealed.id, id);
  assert.equal(sealed.kind, 'original');
  assert.ok(fs.existsSync(path.join(root, 'grades-v2', sealed.id, 'sealed-grade-v2.json')));
  const before = treeHash(interrupted);
  await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {resumeGrade: id}), /ORIGINAL_GRADE_EXISTS_USE_REGRADE/);
  assert.deepEqual(treeHash(interrupted), before);
  assert.equal(fs.existsSync(path.join(interrupted, 'resumed-grade-v2-1.json')), false);
  // A regrade stays available: it is the only way to add a second reading of the same execution.
  const regrade = await gradeV2(root, c2, makeJudge(pkg).judge, {regrades: sealed.id});
  assert.equal(regrade.kind, 'regrade');
});

test('an unsealed grade.json leftover neither blocks a new grade nor allows a resume', async () => {
  const {root, c2, pkg} = sealedRun({questions: 3});
  killGrade(root, c2, {killAtCall: 2});
  const leftover = gradeDirectory(root);
  const id = path.basename(leftover);
  // The crash window between writing grade.json and writing the seal.
  save(path.join(leftover, 'grade.json'), {schema: 'measurement-grade-v2', id, kind: 'original', rows: []});
  const fresh = await gradeV2(root, c2, makeJudge(pkg).judge);
  assert.notEqual(fresh.id, id);
  assert.ok(fs.existsSync(path.join(root, 'grades-v2', fresh.id, 'sealed-grade-v2.json')));
  await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {resumeGrade: id}), /GRADE_ALREADY_SEALED/);
});

test('a symlinked grade directory is refused at the gate', async () => {
  const {root, c2, pkg} = sealedRun({questions: 3});
  killGrade(root, c2, {killAtCall: 2});
  const real = gradeDirectory(root);
  const id = path.basename(real);
  const moved = path.join(temp(), id);
  fs.renameSync(real, moved);
  fs.symlinkSync(moved, real);
  const before = treeHash(moved);
  await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {resumeGrade: id}), /GRADE_SYMLINK/);
  assert.deepEqual(treeHash(moved), before);
  assert.equal(fs.existsSync(path.join(moved, 'resumed-grade-v2-1.json')), false);
});

test('a disabled judge is refused before any grade record is written', async () => {
  const {root, c2, pkg} = sealedRun({questions: 3});
  process.env.BENCHMARK_DISABLE_JUDGE = '1';
  try {
    await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge), /JUDGE_DISABLED/);
  } finally {
    delete process.env.BENCHMARK_DISABLE_JUDGE;
  }
  assert.equal(fs.existsSync(path.join(root, 'grades-v2')), false);
  killGrade(root, c2, {killAtCall: 2});
  const directory = gradeDirectory(root);
  const id = path.basename(directory);
  const before = treeHash(directory);
  process.env.BENCHMARK_DISABLE_JUDGE = '1';
  try {
    await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {resumeGrade: id}), /JUDGE_DISABLED/);
    await assert.rejects(() => gradeV2(root, c2, makeJudge(pkg).judge, {resumeGrade: id, concurrency: 4}), /JUDGE_DISABLED/);
  } finally {
    delete process.env.BENCHMARK_DISABLE_JUDGE;
  }
  assert.deepEqual(treeHash(directory), before);
  assert.equal(fs.existsSync(path.join(directory, 'resumed-grade-v2-1.json')), false);
});
