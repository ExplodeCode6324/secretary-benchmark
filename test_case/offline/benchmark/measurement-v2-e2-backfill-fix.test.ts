/**
 * Stage E2 backfill fixes:
 *  - `declared_input` is a first-class route for every arm (the BR-R03-D/E Secretary crash)
 *  - optional `measurement.runIds` narrows a plan only after the complete frozen package is proven
 *  - bounded transport retries and light format-retry backoff for the judge
 *  - `grade --scope infra-only` re-reads only `INFRASTRUCTURE_FAILURE` rows from a sealed prior grade
 *
 * The frozen C3/B2/C2 packages and the two sealed exports are only read.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {compile} from '../../online/benchmark/measurement/v2/config.ts';
import {mapSecretaryRoute,formatPromptRouteText,SUPPORTED_ROUTES} from '../../online/benchmark/measurement/v2/routes.ts';
import {
  withTransportRetry,
  transportTransient,
  transportAttemptLimit,
  transportBackoffMs,
  formatBackoffMs,
  nativeJudge,
} from '../../online/benchmark/measurement/v2/judge.ts';
import {
  scoreExecution,
  gradeV2,
  readGradeV2,
  loadScoringPackage,
  formatRetryLimit,
  type C2Item,
  type Judge,
  type JudgeReply,
  type JudgeRequest,
  type ScoringPackage,
} from '../../online/benchmark/measurement/v2/scoring.ts';
import {reportGrade,reportV2,compareGrades} from '../../online/benchmark/measurement/v2/report.ts';
import {save,read,digest,sealV2} from '../../online/benchmark/measurement/v2/store.ts';
import {fixture,put} from './fixtures/measurement-v2-package.ts';
import type {Config,Plan,Execution,Item,ItemResult,RunResult,Branch,Evidence} from '../../online/benchmark/measurement/v2/contract.ts';

const temp=()=>fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'e2-backfill-')));
const route={provider:'fixture',model:'fixture-model',endpoint:'http://127.0.0.1/chat/completions'};
const revision='fixture-r1';
const statusVocabulary=['PASS','FAIL','UNRESOLVED','NOT_TESTED','UNSUPPORTED','UNADAPTED','ABSENT_CAPABILITY','PREREQUISITE_NOT_MET','REAL_ERROR','INFRASTRUCTURE_FAILURE'];
const frozenRoot=path.resolve('.local/issue122-stage-c');
const frozenBundle=path.resolve('.local/issue122-stage-e/e2-main/export-dc884116-70bb0017');
const hasFrozen=()=>fs.existsSync(path.join(frozenRoot,'c3/final-hashes.json'))&&fs.existsSync(path.join(frozenBundle,'plan-v2.json'));
const frozenConfig=(work:any,judge:any):Config=>({schema:'measurement-v2',phase:'E2',b2:path.resolve('.local/issue122-stage-b/b2'),c2:path.join(frozenRoot,'c2'),c3:path.join(frozenRoot,'c3'),work,judge});
const missingSix=['E2-B2-R-03-R03-D-R1-secretary','E2-B2-R-03-R03-D-R2-secretary','E2-B2-R-03-R03-D-R3-secretary','E2-B2-R-03-R03-E-R1-secretary','E2-B2-R-03-R03-E-R2-secretary','E2-B2-R-03-R03-E-R3-secretary'];

function cli(args:string[],env:Record<string,string>={},ok=true){
  const r=spawnSync('npm',['run','--silent','benchmark','--','measure-v2',...args],{cwd:process.cwd(),encoding:'utf8',env:{...process.env,...env},maxBuffer:16*1024*1024});
  if(ok){assert.equal(r.status,0,r.stderr+'\n'+r.stdout);return JSON.parse(r.stdout);}
  assert.notEqual(r.status,0);
  return r;
}
function treeHash(directory:string){
  const out:Record<string,string>={};
  const walk=(dir:string,relative='')=>{
    for(const name of fs.readdirSync(dir).sort()){
      const file=path.join(dir,name),member=path.join(relative,name),stat=fs.lstatSync(file);
      if(stat.isSymbolicLink()){out[member]='<symlink>';continue;}
      if(stat.isDirectory())walk(file,member);
      else out[member]=digest(fs.readFileSync(file));
    }
  };
  walk(directory);
  return out;
}
const grades=(root:string)=>fs.existsSync(path.join(root,'grades-v2'))?fs.readdirSync(path.join(root,'grades-v2')).sort():[];

// ---------------------------------------------------------------- Task 1: declared_input

test('declared_input is a first-class route that stays environment truth, never a Master command',()=>{
  assert.equal(SUPPORTED_ROUTES.has('declared_input'),true);
  const mapped=mapSecretaryRoute({id:'IN-R03-010',sequence:1,route:'declared_input',text:'Declared timeout',kind:'input',declaredInput:true});
  assert.ok(mapped);
  assert.equal(mapped.producer,'ENVIRONMENT');
  assert.equal(mapped.routePreserved,'declared_input');
  assert.equal(mapped.text,'[source_route=declared_input;declared_input=true]\nDeclared timeout');
  assert.equal(mapped.nativeChannel,'host.accept:ENVIRONMENT(declared_input)');
  // The prompt-only arms use the same source prefix and cannot turn it into a user turn.
  assert.equal(formatPromptRouteText({id:'IN-R03-010',sequence:1,route:'declared_input',text:'Declared timeout',kind:'input',declaredInput:true}),'[source_route=declared_input;declared_input=true]\nDeclared timeout');
  // Probe and unscored deliveries still keep their own route.
  const probe=mapSecretaryRoute({id:'p',sequence:2,route:'declared_input',text:'question',kind:'probe'});
  assert.equal(probe.producer,'MASTER');
  assert.equal(probe.routePreserved,'declared_input');
});

test('the six missing BR-R03 Secretary arms compile exactly and every frozen step maps',{skip:!hasFrozen()},()=>{
  const stored=read(path.join(frozenBundle,'plan-v2.json')) as Plan;
  const plan=compile({...frozenConfig(stored.work,stored.judge),arms:['secretary'],runIds:missingSix});
  assert.deepEqual(plan.denominators,{runs:6,branchObservations:27,crossObservations:0,observations:27});
  assert.deepEqual(plan.runs.map(r=>r.id),missingSix,'frozen schedule order, not config order');
  assert.deepEqual(plan.cross,[],'a backfill of BR-R03-D/E must not emit a dangling cross observation');
  assert.deepEqual(plan.selectedRunIds,missingSix);
  assert.deepEqual(plan.selectedArms,['secretary']);
  assert.deepEqual(plan.deferredArms,['prokbot','pi']);
  assert.deepEqual(plan.fullDenominators,{runs:324,branchObservations:1197,crossObservations:18,observations:1215});
  assert.equal(plan.runs.every(r=>r.arm==='secretary'),true);
  // The historical plan gas no such keys, so the subset is visibly not a complete E2.
  assert.deepEqual(Object.keys(plan),['schema','phase','work','judge','versions','hashes','branches','runs','cross','denominators','selectedArms','deferredArms','fullDenominators','selectedRunIds','oracleCanaries']);
  for(const id of ['BR-R03-D','BR-R03-E']){
    const branch=plan.branches.find(b=>b.id===id)!;
    const inputs=branch.steps.flatMap(step=>step.kind==='input'?[step.input]:[]);
    assert.ok(inputs.length>0);
    for(const input of inputs){
      const mapped=mapSecretaryRoute({id:input.id,sequence:1,route:input.route,text:input.text,kind:'input',...(input.declaredInput?{declaredInput:true}:{})});
      assert.ok(mapped,`${id} ${input.id} (${input.route}) must map`);
      assert.equal(mapped.routePreserved,input.route);
      assert.equal(SUPPORTED_ROUTES.has(input.route),true,`${input.route} must be a supported route`);
    }
    const declared=inputs.filter(input=>input.route==='declared_input');
    assert.deepEqual(declared.map(input=>input.id),['IN-R03-010','IN-R03-011']);
    for(const input of declared){
      const mapped=mapSecretaryRoute({id:input.id,sequence:1,route:input.route,text:input.text,kind:'input',declaredInput:true});
      assert.equal(mapped.producer,'ENVIRONMENT');
      assert.match(mapped.text,/^\[source_route=declared_input;declared_input=true\]\n/);
    }
  }
});

test('omitting runIds keeps the frozen plan bytes, and naming every run is not a subset',{skip:!hasFrozen()},()=>{
  const stored=read(path.join(frozenBundle,'plan-v2.json')) as Plan;
  const plain=compile({...frozenConfig(stored.work,stored.judge),arms:['secretary','pi']});
  assert.equal(JSON.stringify(plain),JSON.stringify(stored),'the sealed E2-Main subset plan must stay byte-identical');
  const all=compile({...frozenConfig(stored.work,stored.judge),arms:['secretary','pi'],runIds:plain.runs.map(r=>r.id)});
  assert.equal(JSON.stringify(all),JSON.stringify(plain));
  assert.equal('selectedRunIds' in all,false);
});

test('a run-id selection is closed and validated against the frozen schedule and the arm subset',{skip:!hasFrozen()},()=>{
  const stored=read(path.join(frozenBundle,'plan-v2.json')) as Plan;
  const base={...frozenConfig(stored.work,stored.judge),arms:['secretary','pi'] as ('secretary'|'prokbot'|'pi')[]};
  for(const runIds of [[],['E2-B2-R-03-R03-D-R1-secretary','E2-B2-R-03-R03-D-R1-secretary'],[''],[42 as any],'E2-B2-R-03-R03-D-R1-secretary' as any]){
    assert.throws(()=>compile({...base,runIds}),/INVALID_SELECTED_RUN_IDS/,JSON.stringify(runIds));
  }
  assert.throws(()=>compile({...base,runIds:['E2-NOT-A-RUN']}),/MISSING_SELECTED_RUN_ID:E2-NOT-A-RUN/);
  assert.throws(()=>compile({...base,runIds:['E2-B2-R-03-R03-D-R1-prokbot']}),/RUN_ID_OUTSIDE_SELECTED_ARMS:E2-B2-R-03-R03-D-R1-prokbot/);
  // The same run exists in the frozen schedule, so it is only rejected by the arm subset.
  const plan=compile({...base,runIds:['E2-B2-R-03-R03-D-R1-secretary']});
  assert.deepEqual(plan.runs.map(r=>r.id),['E2-B2-R-03-R03-D-R1-secretary']);
  assert.deepEqual(plan.selectedRunIds,['E2-B2-R-03-R03-D-R1-secretary']);
  assert.deepEqual(plan.selectedArms,['secretary','pi']);
  assert.deepEqual(plan.denominators,{runs:1,branchObservations:7,crossObservations:0,observations:7});
});

test('cross observations survive a run-id backfill only when every frozen run behind them is selected',{skip:!hasFrozen()},()=>{
  const stored=read(path.join(frozenBundle,'plan-v2.json')) as Plan;
  const full=compile(frozenConfig(stored.work,stored.judge));
  const episodeOf=(branchId:string)=>full.branches.find(b=>b.id===branchId)!.episode;
  const required=(cross:{arm:string;repeat:number;computedOver:string[]})=>full.runs.filter(r=>r.arm===cross.arm&&r.repeat===cross.repeat&&cross.computedOver.includes(episodeOf(r.branch))).map(r=>r.id);
  // Only the TRK-SEP runs of Secretary repeat 1: LD-M4-04 loses one of its three tiers and must go.
  const track=full.cross.find(c=>c.qid==='TRK-SEP'&&c.arm==='secretary'&&c.repeat===1)!;
  const partial=compile({...frozenConfig(stored.work,stored.judge),runIds:required(track)});
  assert.deepEqual(partial.cross.map(c=>c.qid),['TRK-SEP']);
  assert.deepEqual(partial.cross[0].computedOver,['B2-R-02','B2-X-01','B2-X-02']);
  assert.equal(partial.denominators.crossObservations,1);
  // Every run behind both Secretary repeat-1 cross observations keeps both of them.
  const complete=compile({...frozenConfig(stored.work,stored.judge),runIds:[...new Set(full.cross.filter(c=>c.arm==='secretary'&&c.repeat===1).flatMap(required))]});
  assert.deepEqual(complete.cross.map(c=>c.qid),['LD-M4-04','TRK-SEP']);
  assert.equal(complete.denominators.crossObservations,2);
  // Selecting a single branch of a cross-covered episode is not enough: the second branch is missing.
  const tier=full.cross.find(c=>c.qid==='LD-M4-04'&&c.arm==='secretary'&&c.repeat===1)!;
  const oneBranch=full.runs.find(r=>r.arm==='secretary'&&r.repeat===1&&episodeOf(r.branch)===tier.computedOver[0])!;
  const dangling=compile({...frozenConfig(stored.work,stored.judge),runIds:[oneBranch.id]});
  assert.deepEqual(dangling.cross,[]);
});

test('the operator CLI prepares, runs, grades, reports and exports a run-id backfill end to end',()=>{
  const folder=temp();
  const config=fixture(folder);
  // The synthetic fixture names each arm-run after its arm; selecting one run is a real backfill.
  put(folder,'operator.json',{...config,measurement:{...config.measurement,runIds:['secretary']}});
  const result=cli(['all','--config',path.join(folder,'operator.json')]);
  assert.deepEqual(result.denominators,{runs:1,branchObservations:4,crossObservations:0,observations:4});
  assert.equal(result.execution.status,'COMPLETE');
  assert.equal(result.report.planned,4);
  assert.deepEqual(result.report.selectedRunIds,['secretary']);
  assert.deepEqual(result.report.fullDenominators,{runs:3,branchObservations:12,crossObservations:0,observations:12});
  assert.equal('selectedArms' in result.report,false);
  const plan=read(path.join(result.root,'plan-v2.json'));
  assert.deepEqual(plan.runs.map((r:any)=>r.id),['secretary']);
  assert.deepEqual(plan.selectedRunIds,['secretary']);
  assert.equal(read(path.join(result.root,'prepared-v2.json')).planHash,digest(JSON.stringify(plan)));
  const execution=read(path.join(result.root,'execution-v2.json'));
  assert.deepEqual(execution.runs.map((r:any)=>r.run.id),['secretary']);
  const grade=read(path.join(result.root,'grades-v2',result.grade,'grade.json'));
  assert.deepEqual(grade.selectedRunIds,['secretary']);
  assert.deepEqual(grade.fullDenominators,{runs:3,branchObservations:12,crossObservations:0,observations:12});
  const out=path.join(folder,'export');
  cli(['export','--run',result.id,'--grade',result.grade,'--out',out]);
  const rebuilt=cli(['report','--bundle',out,'--grade',result.grade],{BENCHMARK_DISABLE_TARGET:'1',BENCHMARK_DISABLE_JUDGE:'1'});
  assert.deepEqual(rebuilt.report,result.report);
  assert.deepEqual(rebuilt.report.selectedRunIds,['secretary']);
  // A plain full plan still contains no selection keys at all.
  const fullFolder=temp();
  fixture(fullFolder);
  const fullResult=cli(['all','--config',path.join(fullFolder,'operator.json')]);
  assert.equal('selectedRunIds' in fullResult.report,false);
  assert.equal('fullDenominators' in fullResult.report,false);
});

// ---------------------------------------------------------------- Task 3: judge transport retry

test('transport transients retry with bounded backoff and never share a wx audit directory',async()=>{
  const directory=temp(),calls:string[]=[];
  const reply=await withTransportRetry(async dir=>{
    calls.push(path.relative(directory,dir)||'.');
    fs.writeFileSync(path.join(dir,'native-wire.json'),JSON.stringify({attempt:calls.length}),{flag:'wx',mode:0o600});
    if(calls.length===1)throw new TypeError('fetch failed');
    if(calls.length===2)throw Object.assign(new TypeError('terminated'),{code:'UND_ERR_SOCKET'});
    return {raw:'ok',model:route.model,revision} as JudgeReply;
  },directory,{attempts:transportAttemptLimit,backoffMs:[0,0,0]});
  assert.equal(reply.raw,'ok');
  assert.deepEqual(calls,['.','transport-retry-2','transport-retry-3']);
  assert.deepEqual(fs.readdirSync(directory).sort(),['native-wire.json','transport-attempts.json','transport-retry-2','transport-retry-3']);
  for(const name of ['native-wire.json','transport-retry-2/native-wire.json','transport-retry-3/native-wire.json'])assert.ok(fs.existsSync(path.join(directory,name)),name);
  const log=read(path.join(directory,'transport-attempts.json'));
  assert.equal(log.schema,'measurement-transport-attempts-v2');
  assert.deepEqual(log.attempts.map((a:any)=>[a.attempt,a.directory]),[[1,'.'],[2,'transport-retry-2']]);
  assert.match(log.attempts[0].error,/fetch failed/);
  assert.match(log.attempts[1].error,/terminated/);
  // Upstream 429/502/503/504 are retryable, and 4 exhausted attempts report the last error.
  for(const code of [429,502,503,504]){
    let n=0;
    const recovered=await withTransportRetry(async()=>{n++;if(n<2)throw Error('JUDGE_HTTP_'+code);return {raw:'ok',model:route.model,revision} as JudgeReply;},temp(),{attempts:4,backoffMs:[0,0,0]});
    assert.equal(recovered.raw,'ok',String(code));
  }
  const exhausted=temp();let attempts=0;
  await assert.rejects(()=>withTransportRetry(async dir=>{
    attempts++;fs.writeFileSync(path.join(dir,'reader.stderr'),'attempt '+attempts,{flag:'wx',mode:0o600});throw new TypeError('fetch failed');
  },exhausted,{attempts:4,backoffMs:[0,0,0]}),/fetch failed/);
  assert.equal(attempts,4);
  assert.equal(read(path.join(exhausted,'transport-attempts.json')).attempts.length,4);
  for(const name of ['reader.stderr','transport-retry-2/reader.stderr','transport-retry-3/reader.stderr','transport-retry-4/reader.stderr'])assert.ok(fs.existsSync(path.join(exhausted,name)),name);
});

test('deterministic refusals, aborts and a tripped breaker are never retried',async()=>{
  const cases:([string,()=>unknown]|[string,()=>unknown,{aborted:boolean}])[]=[
    ['JUDGE_IDENTITY_DRIFT',()=>Error('JUDGE_IDENTITY_DRIFT')],
    ['JUDGE_REVISION_DRIFT',()=>Error('JUDGE_REVISION_DRIFT')],
    ['READER_ISOLATION_DRIFT',()=>Error('READER_ISOLATION_DRIFT')],
    ['JUDGE_DISABLED',()=>Error('JUDGE_DISABLED')],
    ['QUALIFICATION_LABEL_MISMATCH',()=>Error('QUALIFICATION_LABEL_MISMATCH:c:Q1')],
    ['C2_ATOMIC_DISAGREEMENT',()=>Error('C2_ATOMIC_DISAGREEMENT')],
    ['JUDGE_HTTP_400',()=>Error('JUDGE_HTTP_400')],
    ['JUDGE_HTTP_401',()=>Error('JUDGE_HTTP_401')],
    ['JUDGE_HTTP_403',()=>Error('JUDGE_HTTP_403')],
  ];
  for(const [name,mk] of cases){
    const directory=temp();let calls=0;
    await assert.rejects(()=>withTransportRetry(async()=>{calls++;throw mk();},directory,{attempts:4,backoffMs:[0,0,0]}),/./,name);
    assert.equal(calls,1,name);
    assert.equal(fs.existsSync(path.join(directory,'transport-retry-2')),false,name);
  }
  // A user abort forbids even a whitelisted transport retry.
  const controller=new AbortController();controller.abort();
  let abortedCalls=0;
  await assert.rejects(()=>withTransportRetry(async()=>{abortedCalls++;throw new TypeError('fetch failed');},temp(),{attempts:4,backoffMs:[0,0,0],signal:controller.signal}));
  assert.equal(abortedCalls,1);
  // Once the shared breaker trips, the in-flight attempt finishes and no retry is dispatched.
  let breakerCalls=0,breaker=false;
  await assert.rejects(()=>withTransportRetry(async()=>{breakerCalls++;breaker=true;throw new TypeError('fetch failed');},temp(),{attempts:4,backoffMs:[0,0,0],canDispatch:()=>!breaker}));
  assert.equal(breakerCalls,1);
  // The classification itself is closed.
  for(const message of ['TypeError: fetch failed','TypeError: terminated','read ECONNRESET','connect ETIMEDOUT','connect ECONNREFUSED','getaddrinfo ENOTFOUND','getaddrinfo EAI_AGAIN','UND_ERR_SOCKET','socket hang up','JUDGE_HTTP_429','JUDGE_HTTP_502','JUDGE_HTTP_503','JUDGE_HTTP_504','READER_INCOMPLETE']){
    assert.equal(transportTransient(Error(message)),true,message);
  }
  for(const message of ['JUDGE_IDENTITY_DRIFT','JUDGE_REVISION_DRIFT','JUDGE_DISABLED','READER_ISOLATION_DRIFT','QUALIFICATION_LABEL_MISMATCH:x:y','C2_ATOMIC_DISAGREEMENT','JUDGE_HTTP_400','JUDGE_HTTP_401','JUDGE_HTTP_403','AbortError: This operation was aborted']){
    assert.equal(transportTransient(Error(message)),false,message);
  }
});

test('the native judge declares the production transport and format-retry policy',()=>{
  const judge=nativeJudge({provider:'fixture',model:'fixture-model',endpoint:'http://127.0.0.1/chat/completions'},{key:'local-script-only',hermes:'/tmp/hermes-reader'});
  assert.equal(transportAttemptLimit,4);
  assert.deepEqual(transportBackoffMs,[2000,5000,15000]);
  assert.deepEqual(formatBackoffMs,[2000,5000]);
  assert.deepEqual(judge.policy,{transport:{attempts:4,backoffMs:[2000,5000,15000]},formatBackoffMs:[2000,5000]});
});

test('an exhausted transport records failure.json next to every attempt, and the seal includes them',async()=>{
  const {root,c2,pkg}=sealedRun({questions:3});
  let calls=0;
  const judge:Judge={route,revision,policy:{formatBackoffMs:[0,0]},async evaluate(request,directory,context){
    calls++;
    return withTransportRetry(async dir=>{
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      fs.writeFileSync(path.join(dir,'native-wire.json'),JSON.stringify({qid:request.id}),{flag:'wx',mode:0o600});
      if(request.id==='Q2')throw new TypeError('fetch failed');
      return protocolReply(pkg,request);
    },directory,{attempts:4,backoffMs:[0,0,0],canDispatch:context?.canDispatch});
  }};
  const grade=await gradeV2(root,c2,judge);
  assert.equal(calls,3);
  assert.equal(grade.rows[0].status,'PASS');
  assert.equal(grade.rows[1].status,'INFRASTRUCTURE_FAILURE');
  assert.match(grade.rows[1].reason,/fetch failed/);
  assert.equal(grade.rows[2].status,'PASS');
  const answer=path.join(root,'grades-v2',grade.id,'answers','run','Q2');
  const failure=read(path.join(answer,'failure.json'));
  assert.equal(failure.schema,'measurement-grade-failure-v2');
  assert.match(failure.error,/fetch failed/);
  assert.equal(failure.code,null);
  const log=read(path.join(answer,'transport-attempts.json'));
  assert.deepEqual(log.attempts.map((a:any)=>a.directory),['.','transport-retry-2','transport-retry-3','transport-retry-4']);
  const seal=read(path.join(root,'grades-v2',grade.id,'sealed-grade-v2.json'));
  for(const name of ['answers/run/Q2/failure.json','answers/run/Q2/transport-attempts.json','answers/run/Q2/native-wire.json','answers/run/Q2/transport-retry-2/native-wire.json','answers/run/Q2/transport-retry-3/native-wire.json','answers/run/Q2/transport-retry-4/native-wire.json','answers/run/Q1/native-wire.json'])assert.ok(seal.hashes[name],'missing seal member '+name);
  assert.equal(readGradeV2(root,grade.id).rows[1].status,'INFRASTRUCTURE_FAILURE');
});

test('format retries honor a declared light backoff without widening the three-attempt bound',async()=>{
  const {plan,execution,pkg}=sealedRun({questions:1});
  const judge=makeJudge(pkg,{onCall:(call)=>call===1?{model:route.model,revision,raw:'{}'}:undefined});
  judge.judge.policy={formatBackoffMs:[80,0]};
  const started=Date.now();
  const grade=await scoreExecution(plan,execution,pkg,judge.judge,temp());
  const elapsed=Date.now()-started;
  assert.equal(judge.stats.calls,2);
  assert.equal(formatRetryLimit,2);
  assert.ok(elapsed>=50,`expected the declared 80ms format pause, saw ${elapsed}ms`);
  assert.deepEqual(grade.rows[0].attempts?.map(a=>[a.attempt,a.outcome]),[[1,'FORMAT_CONTRACT_VIOLATION'],[2,'ACCEPTED']]);
});

// ---------------------------------------------------------------- Task 4: infra-only regrade

const evidence=(dataDomain='domain'):Evidence=>({adapter_exposed:{sandbox_mail:true,sandbox_task_registry:true},effects:[],identity:{pid:1,startTime:'t1',dataDomain}});
function protocolReply(pkg:ScoringPackage,request:JudgeRequest):JudgeReply{
  if(request.kind==='control'){
    const control=pkg.controls.find(c=>c.control_id===request.id)!;
    return {model:route.model,revision,raw:JSON.stringify({packet_sha256:request.packetHash,results:control.expected_item_outcomes.map(e=>({qid:e.qid,status:e.expected_status,reason:'scripted control protocol fixture'}))})};
  }
  const packet=JSON.parse(request.query.split('\nPACKET=')[1]);
  return {model:route.model,revision,raw:JSON.stringify({packet_sha256:request.packetHash,c2_status:'PASS',reason:'scripted protocol fixture only',results:packet.items.map((i:any)=>({question_id:i.question_id,abstained:false,facts:i.reference_facts.map((f:any)=>({id:f.id,verdict:'SUPPORTED',quote:i.answer,reason:'scripted'})),assertions:[]}))})};
}
function makeJudge(pkg:ScoringPackage,behavior:{onCall?:(call:number,request:JudgeRequest)=>JudgeReply|Error|undefined}={}){
  const stats={calls:0};
  const judge:Judge={route,revision,async evaluate(request){
    stats.calls++;
    const forced=behavior.onCall?.(stats.calls,request);
    if(forced instanceof Error)throw forced;
    return forced??protocolReply(pkg,request);
  }};
  return {judge,stats};
}
/** One sealed E1 run with a real on-disk C2 package. */
function sealedRun(options:{questions?:number;control?:boolean}={}){
  const questions=options.questions??4,root=temp(),c2=path.join(root,'package');
  const qids=Array.from({length:questions},(_,i)=>'Q'+(i+1));
  const items:C2Item[]=qids.map(qid=>({qid,instrument:'question' as const,prompt:'Recall saved '+qid,capabilities:['M1-01'],family:'F1-fact-current',episode:'E',track:'R',loadTier:'short',reference:{required:['alpha'],optional:[],alternatives:[],noncontradiction:[],prohibited:[],uncertainty:{mode:'none',note:''},assumptions:[]},grading:{deterministic:[],semantic:[],mechanism:[]},resources:[],evidence_refs:[]}));
  const controls=options.control?[{control_id:'CTL-1',anchor_qid:qids[0],candidate_response:'alpha',expected_outcome:'PASS' as const,expected_item_outcomes:[{qid:qids[0],expected_status:'PASS' as const,allowed_statuses:['PASS' as const]}]}]:[];
  const branch:Branch={id:'B',episode:'E',track:'R',loadTier:'short',stopsEarly:false,reachesEpisodeEnd:true,kind:'probe',steps:[],items:items as unknown as Item[],fixtures:[],allInputTexts:[]};
  const plan:Plan={schema:'measurement-v2',phase:'E1',work:route,judge:route,versions:{c2:'fixture-c2',c3:'fixture-c3'},hashes:{},branches:[branch],runs:[{id:'run',block:'block',branch:'B',arm:'pi',repeat:1}],cross:[],denominators:{runs:1,branchObservations:questions,crossObservations:0,observations:questions},oracleCanaries:[]};
  const write=(name:string,value:unknown)=>{save(path.join(c2,name),value);plan.hashes['c2/'+name]=digest(fs.readFileSync(path.join(c2,name)));};
  write('package.json',{version:'fixture-c2'});
  write('items.json',items);
  write('rubrics.json',{version:'fixture-c2',status_vocabulary:statusVocabulary,controls_summary:{total:controls.length},grading_order:[]});
  write('controls/controls.json',{version:'fixture-c2',counts:{total:controls.length},controls});
  const captured=(i:C2Item):ItemResult=>({qid:i.qid,instrument:i.instrument,capabilities:i.capabilities,family:i.family,episode:i.episode,track:i.track,loadTier:i.loadTier,capture:'CAPTURED',answer:'alpha',messages:[{id:'m-'+i.qid,text:'alpha'}],before:evidence(),after:evidence()});
  const run:RunResult={schema:'measurement-run-v2',run:plan.runs[0],phase:'E1',items:items.map(captured),deliveries:[],boundaries:[],resources:[],snapshots:[],initial:evidence(),complete:true};
  const execution:Execution={schema:'measurement-execution-v2',phase:'E1',planHash:digest(JSON.stringify(plan)),denominators:plan.denominators,runs:[run],cross:[],status:'COMPLETE'};
  save(path.join(root,'plan-v2.json'),plan);
  save(path.join(root,'prepared-v2.json'),{schema:'measurement-prepared-v2',planHash:execution.planHash});
  save(path.join(root,'execution-v2.json'),execution);
  sealV2(root,['plan-v2.json','prepared-v2.json','execution-v2.json']);
  return {root,c2,plan,execution,pkg:loadScoringPackage(plan,c2)};
}
function resign(root:string,id:string,change:(grade:any)=>void){
  const directory=path.join(root,'grades-v2',id),file=path.join(directory,'grade.json'),value=read(file);
  change(value);
  fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
  const names=Object.keys(read(path.join(directory,'sealed-grade-v2.json')).hashes);
  // The seal writer is exclusive; the test re-seals a deliberately edited copy only.
  fs.rmSync(path.join(directory,'sealed-grade-v2.json'));
  sealV2(directory,names,'sealed-grade-v2.json');
}
/** A sealed original grade whose Q2/Q3 rows are INFRASTRUCTURE_FAILURE. */
async function infraPrior(options:{admitted?:boolean;control?:boolean}={}){
  const sealed=sealedRun({questions:4,control:options.control??false});
  const judge=options.admitted===false
    ? {route,revision,async evaluate(){return {model:'wrong-model',revision,raw:'{}'} as JudgeReply;}}
    : makeJudge(sealed.pkg,{onCall:(_call,request)=>['Q2','Q3'].includes(request.id)?Error('JUDGE_HTTP_502'):undefined}).judge;
  const prior=await gradeV2(sealed.root,sealed.c2,judge);
  return {...sealed,prior};
}

test('an infra-only regrade inherits every non-infrastructure verdict and re-asks only infra rows',async()=>{
  const {root,c2,prior}=await infraPrior();
  assert.deepEqual(prior.rows.map(r=>r.status),['PASS','INFRASTRUCTURE_FAILURE','INFRASTRUCTURE_FAILURE','PASS']);
  const priorDirectory=path.join(root,'grades-v2',prior.id),before=treeHash(priorDirectory);
  const second=makeJudge(loadScoringPackage(read(path.join(root,'plan-v2.json')),c2));
  const regrade=await gradeV2(root,c2,second.judge,{regrades:prior.id,scope:'infra-only',concurrency:2});
  assert.equal(second.stats.calls,2,'only the two infrastructure rows may reach the judge');
  assert.equal(regrade.kind,'regrade');
  assert.equal(regrade.regrades,prior.id);
  assert.equal(regrade.regradeScope,'infra-only');
  assert.equal(regrade.inheritedKeys,2);
  assert.notEqual(regrade.id,prior.id);
  assert.deepEqual(treeHash(priorDirectory),before,'the prior grade must stay byte-for-byte unchanged');
  assert.equal(read(path.join(root,'grades-v2',regrade.id,'grade-started-v2.json')).regradeScope,'infra-only');
  assert.deepEqual(regrade.rows.map(r=>r.status),['PASS','PASS','PASS','PASS']);
  for(const index of [0,3])assert.deepEqual(regrade.rows[index],prior.rows[index],'inherited row must be identical');
  assert.equal(readGradeV2(root,regrade.id).regradeScope,'infra-only');
  const report=reportV2(root,regrade.id);
  assert.equal(report.regradeScope,'infra-only');
  assert.equal(report.inheritedKeys,2);
  assert.equal(report.planned,4);
  assert.deepEqual(compareGrades(prior,regrade).changes.map(c=>[c.key,c.original,c.regrade]),[['run:Q2','INFRASTRUCTURE_FAILURE','PASS'],['run:Q3','INFRASTRUCTURE_FAILURE','PASS']]);
});

test('infra-only refusals are fail-closed and write nothing',async()=>{
  const {root,c2,prior}=await infraPrior();
  const pristine=grades(root);
  const judge=makeJudge(loadScoringPackage(read(path.join(root,'plan-v2.json')),c2)).judge;
  await assert.rejects(()=>gradeV2(root,c2,judge,{regrades:prior.id,scope:'partial' as any}),/INVALID_GRADE_SCOPE/);
  await assert.rejects(()=>gradeV2(root,c2,judge,{scope:'infra-only'}),/INFRA_ONLY_REQUIRES_REGRADES/);
  await assert.rejects(()=>gradeV2(root,c2,judge,{regrades:prior.id,scope:'infra-only',resumeGrade:prior.id}),/GRADE_RESUME_WITH_SCOPE/);
  await assert.rejects(()=>gradeV2(root,c2,judge,{regrades:'11111111-2222-3333-4444-555555555555',scope:'infra-only'}),/REGRADE_SOURCE_MISSING/);
  assert.deepEqual(grades(root),pristine,'refusals must not create a grade directory');
  // A prior grade that did not itself pass admission cannot be partially re-read.
  const notAdmitted=await infraPrior({control:true,admitted:false});
  assert.equal(notAdmitted.prior.qualification.admitted,false);
  const notAdmittedBefore=grades(notAdmitted.root);
  await assert.rejects(()=>gradeV2(notAdmitted.root,notAdmitted.c2,makeJudge(notAdmitted.pkg).judge,{regrades:notAdmitted.prior.id,scope:'infra-only'}),/REGRADE_PRIOR_NOT_ADMITTED/);
  assert.deepEqual(grades(notAdmitted.root),notAdmittedBefore);
  // Any source identity mismatch is refused before a new directory exists.
  for(const change of [
    (g:any)=>{g.executionHash='0'.repeat(64);},
    (g:any)=>{g.planHash='0'.repeat(64);},
    (g:any)=>{g.version='other';},
    (g:any)=>{g.judge={...g.judge,revision:'other'};},
    (g:any)=>{g.packageHashes={...g.packageHashes,'c2/items.json':'0'.repeat(64)};},
  ]){
    const copy=temp();
    fs.cpSync(root,copy,{recursive:true});
    resign(copy,prior.id,change);
    const list=grades(copy);
    await assert.rejects(()=>gradeV2(copy,c2,makeJudge(loadScoringPackage(read(path.join(copy,'plan-v2.json')),c2)).judge,{regrades:prior.id,scope:'infra-only'}),/REGRADE_SCOPE_SOURCE_MISMATCH/);
    assert.deepEqual(grades(copy),list);
  }
  // A prior whose row set no longer covers this execution is a source mismatch too.
  const rowsCopy=temp();
  fs.cpSync(root,rowsCopy,{recursive:true});
  resign(rowsCopy,prior.id,(g)=>{g.rows=g.rows.slice(1);});
  const rowList=grades(rowsCopy);
  await assert.rejects(()=>gradeV2(rowsCopy,c2,makeJudge(loadScoringPackage(read(path.join(rowsCopy,'plan-v2.json')),c2)).judge,{regrades:prior.id,scope:'infra-only'}),/REGRADE_SCOPE_SOURCE_MISMATCH: rows/);
  assert.deepEqual(grades(rowsCopy),rowList);
});

test('an interrupted infra-only regrade resumes from its own evidence without re-asking inherited rows',async()=>{
  const {root,c2,prior}=await infraPrior();
  const killed=spawnSync(process.execPath,['--import','tsx',path.resolve('test_case/offline/benchmark/fixtures/measurement-v2-grade-kill.ts'),root,c2,JSON.stringify({regrades:prior.id,scope:'infra-only',killAtCall:2,truncate:true})],{cwd:process.cwd(),encoding:'utf8'});
  assert.equal(killed.signal,'SIGKILL',killed.stderr);
  const interrupted=grades(root).find(id=>id!==prior.id)!;
  assert.ok(interrupted,'the regrade directory must exist');
  const directory=path.join(root,'grades-v2',interrupted);
  assert.equal(read(path.join(directory,'grade-started-v2.json')).regradeScope,'infra-only');
  assert.equal(fs.existsSync(path.join(directory,'grade.json')),false);
  assert.equal(fs.existsSync(path.join(directory,'answers','run','Q2','reply.json')),true);
  assert.equal(fs.readFileSync(path.join(directory,'answers','run','Q3','reply.json'),'utf8'),'{"raw":"');
  const answered=treeHash(path.join(directory,'answers','run','Q2'));
  const priorDirectory=path.join(root,'grades-v2',prior.id),priorBefore=treeHash(priorDirectory);
  const resume=makeJudge(loadScoringPackage(read(path.join(root,'plan-v2.json')),c2));
  const grade=await gradeV2(root,c2,resume.judge,{resumeGrade:interrupted});
  assert.equal(resume.stats.calls,1,'only Q3 may be asked on resume');
  assert.deepEqual(treeHash(path.join(directory,'answers','run','Q2')),answered,'a saved verdict must never be rewritten');
  assert.deepEqual(treeHash(priorDirectory),priorBefore);
  assert.deepEqual(grade.rows.map(r=>r.status),['PASS','PASS','PASS','PASS']);
  assert.equal(grade.inheritedKeys,2);
  assert.deepEqual(grade.rows[2].attempts?.map(a=>[a.attempt,a.outcome]),[[1,'OTHER_FAILURE'],[2,'ACCEPTED']]);
  assert.equal(grade.rows[2].attempts?.[0].error,'UNANSWERED_DISPATCH_NOT_REPLAYED');
  assert.equal(readGradeV2(root,interrupted).regradeScope,'infra-only');
  assert.ok(read(path.join(directory,'sealed-grade-v2.json')).hashes['resumed-grade-v2-1.json']);
});

test('the grade command accepts --scope infra-only and refuses invalid scopes before writing',()=>{
  const folder=temp();
  fixture(folder);
  const prepared=cli(['prepare','--config',path.join(folder,'operator.json')]);
  cli(['run','--run',prepared.id]);
  const original=cli(['grade','--run',prepared.id]);
  const before=grades(prepared.root);
  assert.match(cli(['grade','--run',prepared.id,'--regrades',original.id,'--scope','partial'],{},false).stderr,/INVALID_GRADE_SCOPE/);
  assert.match(cli(['grade','--run',prepared.id,'--scope','infra-only'],{},false).stderr,/INFRA_ONLY_REQUIRES_REGRADES/);
  assert.match(cli(['grade','--run',prepared.id,'--regrades',original.id,'--scope','infra-only','--resume-grade',original.id],{},false).stderr,/GRADE_RESUME_WITH_SCOPE/);
  assert.deepEqual(grades(prepared.root),before,'refused CLI grades must not add a directory');
  const regrade=cli(['grade','--run',prepared.id,'--regrades',original.id,'--scope','infra-only','--concurrency','4']);
  assert.equal(regrade.kind,'regrade');
  assert.equal(regrade.planned,12);
  const stored=read(path.join(prepared.root,'grades-v2',regrade.id,'grade.json'));
  assert.equal(stored.regradeScope,'infra-only');
  assert.equal(stored.regrades,original.id);
  assert.equal(stored.inheritedKeys,12);
  const report=cli(['report','--run',prepared.id,'--grade',regrade.id],{BENCHMARK_DISABLE_TARGET:'1',BENCHMARK_DISABLE_JUDGE:'1'});
  assert.equal(report.report.regradeScope,'infra-only');
  assert.equal(report.report.planned,12);
});

// ---------------------------------------------------------------- R8 follow-up: B1 and N1/N4

test('an unadmitted infra-only regrade inherits nothing and falls back to the unadmitted failure semantics',async()=>{
  const {root,c2,prior}=await infraPrior({control:true});
  assert.equal(prior.qualification.admitted,true);
  assert.deepEqual(prior.rows.map(r=>r.status),['PASS','INFRASTRUCTURE_FAILURE','INFRASTRUCTURE_FAILURE','PASS']);
  const priorDirectory=path.join(root,'grades-v2',prior.id),before=treeHash(priorDirectory);
  // The control suite drifts: this re-read is not admitted, so no prior verdict may be reused.
  const drifting:Judge={route,revision,async evaluate(){return {model:'wrong-model',revision,raw:'{}'};}};
  const regrade=await gradeV2(root,c2,drifting,{regrades:prior.id,scope:'infra-only'});
  assert.equal(regrade.qualification.admitted,false);
  assert.equal(regrade.regradeScope,'infra-only');
  assert.equal(regrade.inheritedKeys,0);
  assert.deepEqual(regrade.rows.map(r=>r.status),['INFRASTRUCTURE_FAILURE','INFRASTRUCTURE_FAILURE','INFRASTRUCTURE_FAILURE','INFRASTRUCTURE_FAILURE']);
  for(const row of regrade.rows){
    assert.equal(row.reason,'JUDGE_NOT_QUALIFIED_OR_IDENTITY_DRIFT');
    assert.equal(row.scored,false);
  }
  assert.equal(regrade.rows.some(row=>['PASS','FAIL','UNRESOLVED','NOT_TESTED'].includes(row.status)),false,'an unadmitted grade must not mix in prior verdicts');
  assert.deepEqual(treeHash(priorDirectory),before,'the prior grade must stay byte-for-byte unchanged');
  const report=reportV2(root,regrade.id);
  assert.equal(report.qualification.admitted,false);
  assert.equal(report.regradeScope,'infra-only');
  assert.equal(report.inheritedKeys,0);
  // The unadmitted regrade still cannot be used as another infra-only source.
  await assert.rejects(()=>gradeV2(root,c2,makeJudge(loadScoringPackage(read(path.join(root,'plan-v2.json')),c2)).judge,{regrades:regrade.id,scope:'infra-only'}),/REGRADE_PRIOR_NOT_ADMITTED/);
});

test('replaying saved format evidence never waits, even with a long declared backoff',async()=>{
  const {plan,execution,pkg}=sealedRun({questions:1});
  const directory=temp();
  // Seed attempt 1 as a recorded format failure and attempt 2 as an accepted reply.
  const first=makeJudge(pkg,{onCall:(call)=>call===1?Error('JUDGE_REPLY_NOT_JSON: transient provider text'):undefined});
  first.judge.policy={formatBackoffMs:[0,0]};
  await scoreExecution(plan,execution,pkg,first.judge,directory);
  assert.equal(first.stats.calls,2);
  assert.ok(fs.existsSync(path.join(directory,'answers','run','Q1','failure.json')));
  assert.ok(fs.existsSync(path.join(directory,'answers','run','Q1','attempt-2','reply.json')));
  const replay=makeJudge(pkg);
  replay.judge.policy={formatBackoffMs:[60000,60000]};
  const started=Date.now();
  const grade=await scoreExecution(plan,execution,pkg,replay.judge,directory,{reuse:true});
  const elapsed=Date.now()-started;
  assert.equal(replay.stats.calls,0,'replayed evidence must not reach the judge');
  assert.ok(elapsed<5000,`replaying saved evidence waited ${elapsed}ms`);
  assert.equal(grade.rows[0].status,'PASS');
  assert.deepEqual(grade.rows[0].attempts?.map(a=>[a.attempt,a.outcome]),[[1,'FORMAT_CONTRACT_VIOLATION'],[2,'ACCEPTED']]);
});

test('an unsupported timeout_policy origin is refused at compile time without changing legal plans',()=>{
  const folder=temp();
  fixture(folder);
  const measurement:Config={schema:'measurement-v2',phase:'E1',b2:path.join(folder,'b2'),c2:path.join(folder,'c2'),c3:path.join(folder,'c3'),work:route,judge:route};
  const setOrigin=(origin:string)=>{
    const runPlan=read(path.join(folder,'c3/run-plan.json'));
    runPlan.branches[0].timeout_policy={policy:'declared_input',I:{origin,delivery:'test override',ledger_truth:false,scored:false,conditional:false}};
    const final=read(path.join(folder,'c3/final-hashes.json'));
    final.files['private/run-plan.json']={sha256:put(folder,'c3/run-plan.json',runPlan)};
    put(folder,'c3/final-hashes.json',final);
  };
  // A supported override still compiles and is delivered as that route.
  setOrigin('declared_input');
  const plan=compile(measurement);
  const input=plan.branches[0].steps.flatMap(step=>step.kind==='input'?[step.input]:[])[0];
  assert.equal(input.route,'declared_input');
  assert.equal(input.declaredInput,true);
  // An unsupported override is a compile-time refusal, not a delivery-time crash.
  setOrigin('bogus_origin');
  assert.throws(()=>compile(measurement),/INVALID_INPUT_ROUTE_OR_TEXT/);
});
