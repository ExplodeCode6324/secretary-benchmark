import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {executeBranch,pendingRun,resumeV2} from '../../online/benchmark/measurement/v2/runner.ts';
import {save,read,digest,sealV2,verifyV2,loadPlan} from '../../online/benchmark/measurement/v2/store.ts';
import {evidenceFiles} from '../../online/benchmark/measurement/store.ts';
import {fixture} from './fixtures/measurement-v2-package.ts';
import type {Arm,Delivery,Evidence,Item,Plan,TargetFactory} from '../../online/benchmark/measurement/v2/contract.ts';

const model={provider:'fixture',model:'scripted',endpoint:'http://127.0.0.1:1'};
const evidence=():Evidence=>({adapter_exposed:{sandbox_mail:true,sandbox_task_registry:true},effects:[]});
const item=(qid:string,instrument:Item['instrument']='question'):Item=>({qid,instrument,prompt:'Question '+qid,capabilities:['M1-01'],family:'F1',episode:'episode',track:'R',loadTier:'short'});
const temp=()=>fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'measurement-v2-resume-')));

/** One branch, four questions, two boundaries; the delivery sequence is deterministic from the plan. */
function plan(arms:Arm[]):Plan{
  return {schema:'measurement-v2',phase:'E2',work:model,judge:model,versions:{c2:'fixture',c3:'fixture'},hashes:{},oracleCanaries:['PRIVATE_ORACLE_CANARY'],
    branches:[{id:'branch',episode:'episode',track:'R',loadTier:'short',stopsEarly:false,reachesEpisodeEnd:true,kind:'fixture',fixtures:[],allInputTexts:['yes','A future statement long enough to identify.'],items:[item('q1'),item('q2'),item('q3'),item('q4')],
      steps:[{kind:'input',input:{id:'in1',sequence:1,inputIndex:1,route:'quote',text:'yes'}},{kind:'checkpoint',checkpoint:{id:'cp1',afterInputs:1,sequence:2,probeTime:'2026-01-01',items:['q1','q2']}},{kind:'boundary',boundary:{id:'b1',kind:'ordinary_maintenance_wait',afterInputs:1,sequence:3}},{kind:'input',input:{id:'in2',sequence:4,inputIndex:2,route:'answer',text:'A future statement long enough to identify.'}},{kind:'boundary',boundary:{id:'b2',kind:'process_restart',afterInputs:2,sequence:5}},{kind:'checkpoint',checkpoint:{id:'cp2',afterInputs:2,sequence:6,probeTime:'2026-01-02',items:['q3','q4']}}]}],
    runs:arms.map((arm,index)=>({id:'run'+(index+1),block:'block',branch:'branch',arm,repeat:1})),cross:[],denominators:{runs:arms.length,branchObservations:4*arms.length,crossObservations:0,observations:4*arms.length}};
}
function trackingFactory(calls:number[]):TargetFactory{
  return async context=>{calls.push(Number(path.basename(context.root)));return {
    deliver:async delivery=>{context.assertWire(delivery);return {deliveryId:delivery.id,delivered:true,messages:delivery.kind==='probe'?[{id:'msg-'+delivery.id,text:'answer',deliveryId:delivery.id}]:[],idle:true};},
    snapshot:async()=>evidence(),exposeResource:async()=>({status:'PASS'}),boundary:async boundary=>({id:boundary.id,kind:boundary.kind,status:'UNRESOLVED'}),
    ownWriteResult:async()=>({delivered:false,reason_code:'NO_MODEL_WRITE'}),close:async()=>{}}};
}
function preparedRoot(p:Plan){const root=temp();save(path.join(root,'plan-v2.json'),p);save(path.join(root,'prepared-v2.json'),{schema:'measurement-prepared-v2',planHash:digest(JSON.stringify(p))});return root;}
function deadPid(){const child=spawnSync(process.execPath,['-e','']);assert.ok(child.pid);return child.pid!;}
function livePid(){const child=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'ignore'});assert.ok(child.pid);return {pid:child.pid!,stop:()=>child.kill('SIGKILL')};}
function treeHash(directory:string){return Object.fromEntries([...evidenceFiles(directory),'sealed-v2.json'].sort().map(name=>[name,digest(fs.readFileSync(path.join(directory,name)))]));}
/** Every byte under the run root, including directories the evidence seal excludes. */
function rootSnapshot(root:string){
  const out:Record<string,string>={};
  const walk=(directory:string,relative='')=>{for(const name of fs.readdirSync(directory).sort()){const file=path.join(directory,name),member=path.join(relative,name),stat=fs.lstatSync(file);if(stat.isDirectory())walk(file,member);else out[member]=digest(fs.readFileSync(file));}};
  walk(root);return out;
}
/** Seals one arm-run exactly the way executeV2 seals it after a completed execution. */
async function sealRun(p:Plan,root:string,index:number,factory:TargetFactory){
  const directory=path.join(root,'runs',String(index+1));fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const result=await executeBranch(p,p.runs[index],directory,factory,new AbortController().signal);
  const local=evidenceFiles(directory);sealV2(directory,local);
  save(path.join(root,`progress-${index+1}.json`),{run:p.runs[index].id,result:`runs/${index+1}/result.json`,completed:index+1,planned:p.runs.length});
  return result;
}
const inputDelivery=(input:{id:string;route:Delivery['route'];text:string},sequence:number):Delivery=>({id:input.id,sequence,route:input.route,text:input.text,kind:'input'});
const probeDelivery=(qid:string,sequence:number,probeTime:string):Delivery=>({id:'probe-'+qid,sequence,route:'user_message',text:'Question '+qid,declaredTime:probeTime,kind:'probe'});
const branchInputs=(p:Plan)=>p.branches[0].steps.flatMap(s=>s.kind==='input'?[s.input]:[]);
/** The process died while delivering sequence 4: intents and observations up to that point are on disk. */
function interruptMidRun(p:Plan,root:string,index:number){
  const directory=path.join(root,'runs',String(index+1)),[first,second]=branchInputs(p);
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const in1=inputDelivery(first,1),q1=probeDelivery('q1',2,'2026-01-01'),q2=probeDelivery('q2',3,'2026-01-01');
  save(path.join(directory,'dispatch-1.json'),in1);
  save(path.join(directory,'observation-1.json'),{deliveryId:in1.id,delivered:true,messages:[],idle:true});
  save(path.join(directory,'dispatch-2.json'),q1);
  save(path.join(directory,'observation-2.json'),{deliveryId:q1.id,delivered:true,messages:[{id:'m1',text:'saved answer',deliveryId:q1.id}],idle:true});
  save(path.join(directory,'dispatch-3.json'),q2);
  save(path.join(directory,'observation-3.json'),{deliveryId:q2.id,delivered:true,messages:[],idle:true});
  save(path.join(directory,'boundary-1.json'),{id:'b1',kind:'ordinary_maintenance_wait',status:'UNRESOLVED'});
  save(path.join(directory,'dispatch-4.json'),inputDelivery(second,4));
}
function interruptAfterFirstDispatch(p:Plan,root:string,index:number){
  const directory=path.join(root,'runs',String(index+1));fs.mkdirSync(directory,{recursive:true,mode:0o700});
  save(path.join(directory,'dispatch-1.json'),inputDelivery(branchInputs(p)[0],1));
}
const overwrite=(file:string,value:unknown)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
async function interruptedRoot(arms:Arm[]){
  const p=plan(arms),root=preparedRoot(p),calls:number[]=[];
  await sealRun(p,root,0,trackingFactory(calls));
  interruptMidRun(p,root,1);
  save(path.join(root,'started-v2.json'),{pid:deadPid(),at:new Date().toISOString()});
  return {p,root,calls};
}
function cli(args:string[],env:Record<string,string>={},ok=true){const r=spawnSync('npm',['run','--silent','benchmark','--','measure-v2',...args],{cwd:process.cwd(),encoding:'utf8',env:{...process.env,...env},maxBuffer:16*1024*1024});if(ok)assert.equal(r.status,0,r.stderr+'\n'+r.stdout);else{assert.notEqual(r.status,0);return r;}return JSON.parse(r.stdout);}

test('resume reuses the sealed arm-run, never re-dispatches the interrupted one and executes only what never started',async()=>{
  const {p,root,calls}=await interruptedRoot(['secretary','pi','prokbot']);
  const reusedBefore=treeHash(path.join(root,'runs','1'));
  calls.length=0;
  const execution=await resumeV2(root,{secretary:trackingFactory(calls),pi:trackingFactory(calls),prokbot:trackingFactory(calls)});
  // Only the never-started ProkBot arm-run reached a target factory.
  assert.deepEqual(calls,[3]);
  assert.deepEqual(treeHash(path.join(root,'runs','1')),reusedBefore);
  const interrupted=read(path.join(root,'runs','2','result.json'));
  assert.equal(interrupted.failure,'RUN_INTERRUPTED_UNKNOWN_DISPATCH');
  assert.equal(interrupted.complete,false);
  assert.equal(interrupted.deliveries.length,4);
  assert.equal(interrupted.deliveries[3].observation,undefined);
  assert.equal(interrupted.boundaries.length,1);
  assert.equal(interrupted.items.find((i:any)=>i.qid==='q1').capture,'CAPTURED');
  assert.equal(interrupted.items.find((i:any)=>i.qid==='q1').answer,'saved answer');
  assert.equal(interrupted.items.find((i:any)=>i.qid==='q2').capture,'MISSING');
  for(const qid of ['q3','q4']){const row=interrupted.items.find((i:any)=>i.qid===qid);assert.equal(row.capture,'NOT_TESTED');assert.equal(row.reason,'RUN_INTERRUPTED_UNKNOWN_DISPATCH');}
  assert.ok(fs.existsSync(path.join(root,'runs','2','dispatch-4.json')));
  assert.ok(fs.existsSync(path.join(root,'runs','2','sealed-v2.json')));
  assert.equal(read(path.join(root,'runs','3','result.json')).complete,true);
  assert.equal(read(path.join(root,'runs','3','result.json')).run.arm,'prokbot');
  const record=read(path.join(root,'resumed-v2-1.json'));
  assert.equal(record.schema,'measurement-resume-v2');
  assert.equal(record.pid,process.pid);
  assert.deepEqual(record.reusedRuns,['run1']);
  assert.deepEqual(record.interruptedRuns,['run2']);
  assert.deepEqual(record.remainingRuns,['run3']);
  assert.equal(execution.status,'INCOMPLETE');
  const verified=verifyV2(root);
  assert.equal(verified.runs.length,3);
  assert.equal(verified.denominators.observations,12);
  const seal=read(path.join(root,'sealed-v2.json'));
  for(const name of ['started-v2.json','resumed-v2-1.json','progress-1.json','progress-2.json','progress-3.json','block-3.json','runs/1/sealed-v2.json','runs/2/sealed-v2.json','runs/3/sealed-v2.json'])assert.ok(seal.hashes[name],'missing seal member '+name);
  assert.equal(Object.keys(seal.hashes).some((n:string)=>n.startsWith('operator')||n.startsWith('candidate')||n.startsWith('observed')),false);
});

test('a resume killed mid-schedule stays resumable and every resume record reaches the root seal',async()=>{
  const p=plan(['secretary','pi','prokbot','secretary']),root=preparedRoot(p);
  await sealRun(p,root,0,trackingFactory([]));
  interruptAfterFirstDispatch(p,root,1);
  save(path.join(root,'started-v2.json'),{pid:deadPid(),at:new Date().toISOString()});
  const killer=spawnSync(process.execPath,['--import','tsx',path.resolve('test_case/offline/benchmark/fixtures/measurement-v2-resume-kill.ts'),root,'3'],{encoding:'utf8'});
  assert.equal(killer.signal,'SIGKILL',killer.stderr);
  assert.ok(fs.existsSync(path.join(root,'resumed-v2-1.json')));
  assert.ok(!fs.existsSync(path.join(root,'execution-v2.json')));
  assert.ok(!fs.existsSync(path.join(root,'sealed-v2.json')));
  assert.ok(fs.existsSync(path.join(root,'runs','2','sealed-v2.json')));
  assert.ok(fs.existsSync(path.join(root,'runs','3','dispatch-1.json')));
  assert.ok(!fs.existsSync(path.join(root,'runs','3','sealed-v2.json')));
  assert.ok(!fs.existsSync(path.join(root,'runs','4')));
  const first=treeHash(path.join(root,'runs','1')),second=treeHash(path.join(root,'runs','2'));
  const calls:number[]=[];
  const execution=await resumeV2(root,{secretary:trackingFactory(calls),pi:trackingFactory(calls),prokbot:trackingFactory(calls)});
  // The ProkBot arm-run that died mid-flight is closed out, never re-dispatched; run 4 is a fresh isolation domain.
  assert.deepEqual(calls,[4]);
  assert.deepEqual(treeHash(path.join(root,'runs','1')),first);
  assert.deepEqual(treeHash(path.join(root,'runs','2')),second);
  const third=read(path.join(root,'runs','3','result.json'));
  assert.equal(third.run.arm,'prokbot');
  assert.equal(third.failure,'RUN_INTERRUPTED_UNKNOWN_DISPATCH');
  assert.equal(third.complete,false);
  assert.ok(fs.existsSync(path.join(root,'runs','3','dispatch-1.json')));
  assert.equal(read(path.join(root,'runs','4','result.json')).complete,true);
  const second_record=read(path.join(root,'resumed-v2-2.json'));
  assert.deepEqual(second_record.reusedRuns,['run1','run2']);
  assert.deepEqual(second_record.interruptedRuns,['run3']);
  assert.deepEqual(second_record.remainingRuns,['run4']);
  const seal=read(path.join(root,'sealed-v2.json'));
  assert.ok(seal.hashes['resumed-v2-1.json']&&seal.hashes['resumed-v2-2.json']);
  assert.equal(verifyV2(root).runs.length,4);
  assert.equal(execution.runs.length,4);
  await assert.rejects(()=>resumeV2(root,{}),/RUN_ALREADY_SEALED/);
});

test('resume refuses every unsafe precondition without writing into the run',async()=>{
  // Not started at all.
  const bare=plan(['secretary']),bareRoot=preparedRoot(bare);
  await assert.rejects(()=>resumeV2(bareRoot,{}),/RUN_NOT_STARTED/);
  assert.deepEqual(fs.readdirSync(bareRoot).sort(),['plan-v2.json','prepared-v2.json']);
  // Root already sealed.
  for(const name of ['execution-v2.json','sealed-v2.json']){
    const {root}=await interruptedRoot(['secretary','pi','prokbot']);
    save(path.join(root,name),{schema:'placeholder'});
    await assert.rejects(()=>resumeV2(root,{}),/RUN_ALREADY_SEALED/);
    assert.equal(fs.existsSync(path.join(root,'resumed-v2-1.json')),false);
  }
  // A live runner still owns the run.
  const holder=livePid();
  try{
    const {root}=await interruptedRoot(['secretary','pi','prokbot']);
    overwrite(path.join(root,'started-v2.json'),{pid:holder.pid,at:new Date().toISOString()});
    await assert.rejects(()=>resumeV2(root,{}),/RUN_STILL_ACTIVE/);
    assert.equal(fs.existsSync(path.join(root,'resumed-v2-1.json')),false);
  }finally{holder.stop();}
  // A live previous resume still owns the run.
  const previousHolder=livePid();
  try{
    const {root}=await interruptedRoot(['secretary','pi','prokbot']);
    save(path.join(root,'resumed-v2-1.json'),{schema:'measurement-resume-v2',pid:previousHolder.pid,at:new Date().toISOString(),reusedRuns:[],interruptedRuns:[],remainingRuns:[]});
    await assert.rejects(()=>resumeV2(root,{}),/RUN_STILL_ACTIVE/);
  }finally{previousHolder.stop();}
  // An unusable recorded pid is refused rather than assumed dead.
  const {root:badPid}=await interruptedRoot(['secretary','pi','prokbot']);
  overwrite(path.join(badPid,'started-v2.json'),{pid:0,at:new Date().toISOString()});
  await assert.rejects(()=>resumeV2(badPid,{}),/INVALID_RUNNER_PID/);
});

test('a sealed arm-run is reused only while every sealed byte and member set still matches',async()=>{
  const cases:{name:string;damage:(directory:string)=>void;expected:RegExp}[]=[
    {name:'tampered member',expected:/RESUMED_RUN_SEAL_CORRUPTED: changed dispatch-1\.json/,damage:d=>fs.appendFileSync(path.join(d,'dispatch-1.json'),' ')},
    {name:'missing member',expected:/RESUMED_RUN_SEAL_CORRUPTED: missing dispatch-1\.json/,damage:d=>fs.rmSync(path.join(d,'dispatch-1.json'))},
    {name:'unsealed evidence',expected:/RESUMED_RUN_SEAL_CORRUPTED: unsealed evidence present/,damage:d=>save(path.join(d,'dispatch-99.json'),{id:'late'})},
    {name:'foreign result',expected:/RESUMED_RUN_SEAL_CORRUPTED: result does not belong to run1/,damage:d=>{
      const result=read(path.join(d,'result.json'));result.run={...result.run,id:'other'};
      fs.rmSync(path.join(d,'result.json'));fs.rmSync(path.join(d,'sealed-v2.json'));
      save(path.join(d,'result.json'),result);sealV2(d,evidenceFiles(d));
    }},
  ];
  for(const {name,damage,expected} of cases){
    const {root,calls}=await interruptedRoot(['secretary','pi','prokbot']);
    calls.length=0;
    damage(path.join(root,'runs','1'));
    const before=treeHash(path.join(root,'runs','1'));
    await assert.rejects(()=>resumeV2(root,{secretary:trackingFactory(calls),pi:trackingFactory(calls),prokbot:trackingFactory(calls)}),expected,name);
    // Refusal happens before any dispatch and before any resume record is written.
    assert.deepEqual(calls,[],name);
    assert.equal(fs.existsSync(path.join(root,'resumed-v2-1.json')),false,name);
    assert.equal(fs.existsSync(path.join(root,'runs','3')),false,name);
    assert.deepEqual(treeHash(path.join(root,'runs','1')),before,name);
  }
});

test('an interrupted arm-run whose detached target is still alive is refused with zero writes',async()=>{
  const factories=(calls:number[])=>({secretary:trackingFactory(calls),pi:trackingFactory(calls),prokbot:trackingFactory(calls)});
  // A live orphaned PostgreSQL would keep writing postgres.log into the directory this resume would seal.
  const postmaster=livePid();
  try{
    const {root,calls}=await interruptedRoot(['secretary','pi','prokbot']);
    calls.length=0;
    const data=path.join(root,'runs','2','pg');fs.mkdirSync(data,{recursive:true,mode:0o700});
    fs.writeFileSync(path.join(data,'postmaster.pid'),`${postmaster.pid}\n${data}\n`);
    const before=rootSnapshot(root);
    await assert.rejects(()=>resumeV2(root,factories(calls)),/INTERRUPTED_TARGET_STILL_ACTIVE: pg postmaster/);
    assert.deepEqual(calls,[]);
    assert.deepEqual(rootSnapshot(root),before);
    assert.equal(fs.existsSync(path.join(root,'resumed-v2-1.json')),false);
  }finally{postmaster.stop();}
  // A stopped database leaves the same file behind and is resumed normally.
  {
    const {root,calls}=await interruptedRoot(['secretary','pi','prokbot']);
    calls.length=0;
    const data=path.join(root,'runs','2','pg');fs.mkdirSync(data,{recursive:true,mode:0o700});
    fs.writeFileSync(path.join(data,'postmaster.pid'),`${deadPid()}\n${data}\n`);
    const execution=await resumeV2(root,factories(calls));
    assert.deepEqual(calls,[3]);
    assert.equal(read(path.join(root,'runs','2','result.json')).failure,'RUN_INTERRUPTED_UNKNOWN_DISPATCH');
    assert.equal(execution.runs.length,3);
    assert.equal(verifyV2(root).runs.length,3);
  }
  // The latest pi generation owns the gate; an earlier generation is superseded.
  const pi=livePid();
  try{
    const {root,calls}=await interruptedRoot(['secretary','pi','prokbot']);
    calls.length=0;
    const directory=path.join(root,'runs','2');
    const start=(pid:number,generation:number)=>({identity:{pid,startTime:'2026-01-0'+generation,dataDomain:'domain',processId:'pi:'+pid+':'+generation},sessionId:null,sessionFile:null,messageCount:null,capacity:null});
    save(path.join(directory,'pi-start-1.json'),start(deadPid(),1));
    save(path.join(directory,'pi-start-2.json'),start(pi.pid,2));
    const before=rootSnapshot(root);
    await assert.rejects(()=>resumeV2(root,factories(calls)),/INTERRUPTED_TARGET_STILL_ACTIVE: pi/);
    assert.deepEqual(calls,[]);
    assert.deepEqual(rootSnapshot(root),before);
    assert.equal(fs.existsSync(path.join(root,'resumed-v2-1.json')),false);
  }finally{pi.stop();}
  // An unreadable recorded target pid cannot prove the target stopped.
  const {root:unreadable,calls:unreadableCalls}=await interruptedRoot(['secretary','pi','prokbot']);
  unreadableCalls.length=0;
  const data=path.join(unreadable,'runs','2','pg');fs.mkdirSync(data,{recursive:true,mode:0o700});
  fs.writeFileSync(path.join(data,'postmaster.pid'),'not-a-pid\n');
  const before=rootSnapshot(unreadable);
  await assert.rejects(()=>resumeV2(unreadable,factories(unreadableCalls)),/INTERRUPTED_TARGET_PID_UNREADABLE: pg\/postmaster\.pid/);
  assert.deepEqual(rootSnapshot(unreadable),before);
});

test('corrupt, symlinked or foreign interrupted evidence is refused before the resume record is written',async()=>{
  const factories=(calls:number[])=>({secretary:trackingFactory(calls),pi:trackingFactory(calls),prokbot:trackingFactory(calls)});
  // A power loss can leave truncated JSON behind; every retry must fail the same way without writing.
  for(const damage of [
    {name:'truncated dispatch',file:'dispatch-2.json',expected:/INTERRUPTED_EVIDENCE_UNREADABLE: dispatch-2\.json/,apply:(d:string)=>fs.writeFileSync(path.join(d,'dispatch-2.json'),'{"id":"probe-q1","sequence":2')},
    {name:'truncated observation',file:'observation-1.json',expected:/INTERRUPTED_EVIDENCE_UNREADABLE: observation-1\.json/,apply:(d:string)=>fs.writeFileSync(path.join(d,'observation-1.json'),'{"deliveryId":')},
    {name:'truncated boundary',file:'boundary-1.json',expected:/INTERRUPTED_EVIDENCE_UNREADABLE: boundary-1\.json/,apply:(d:string)=>fs.writeFileSync(path.join(d,'boundary-1.json'),'[')},
    {name:'symlinked evidence',file:'dispatch-9.json',expected:/SYMLINK_EVIDENCE/,apply:(d:string)=>fs.symlinkSync(path.join(d,'dispatch-1.json'),path.join(d,'dispatch-9.json'))},
  ]){
    const {root,calls}=await interruptedRoot(['secretary','pi','prokbot']);
    calls.length=0;
    damage.apply(path.join(root,'runs','2'));
    const before=rootSnapshot(root);
    await assert.rejects(()=>resumeV2(root,factories(calls)),damage.expected,damage.name);
    assert.deepEqual(calls,[],damage.name);
    assert.deepEqual(rootSnapshot(root),before,damage.name);
    assert.equal(fs.existsSync(path.join(root,'resumed-v2-1.json')),false,damage.name);
  }
  // An already persisted but unsealed result.json is validated before it can be adopted.
  for(const damage of [
    {name:'foreign run id',expected:/INTERRUPTED_RESULT_MISMATCH: result does not belong to run2/,apply:(d:string,p:Plan)=>overwrite(path.join(d,'result.json'),{...pendingRun(p,p.runs[1]),run:{...p.runs[1],id:'other'}})},
    {name:'wrong schema',expected:/INTERRUPTED_RESULT_MISMATCH: result does not belong to run2/,apply:(d:string,p:Plan)=>overwrite(path.join(d,'result.json'),{...pendingRun(p,p.runs[1]),schema:'measurement-run-v1'})},
  ]){
    const {p,root,calls}=await interruptedRoot(['secretary','pi','prokbot']);
    calls.length=0;
    damage.apply(path.join(root,'runs','2'),p);
    const before=rootSnapshot(root);
    await assert.rejects(()=>resumeV2(root,factories(calls)),damage.expected,damage.name);
    assert.deepEqual(calls,[],damage.name);
    assert.deepEqual(rootSnapshot(root),before,damage.name);
    assert.equal(fs.existsSync(path.join(root,'resumed-v2-1.json')),false,damage.name);
  }
});

test('an already persisted unsealed result.json is kept exactly as written instead of being re-synthesized',async()=>{
  const {p,root,calls}=await interruptedRoot(['secretary','pi','prokbot']);
  calls.length=0;
  const directory=path.join(root,'runs','2');
  const original=pendingRun(p,p.runs[1]);
  original.complete=true;for(const item of original.items){item.capture='CAPTURED';item.answer='preserved';}
  const bytes=JSON.stringify(original,null,2)+'\n';
  fs.writeFileSync(path.join(directory,'result.json'),bytes);
  const execution=await resumeV2(root,{secretary:trackingFactory(calls),pi:trackingFactory(calls),prokbot:trackingFactory(calls)});
  assert.deepEqual(calls,[3]);
  assert.equal(fs.readFileSync(path.join(directory,'result.json'),'utf8'),bytes);
  assert.equal(execution.runs[1].complete,true);
  assert.equal(execution.runs[1].failure,undefined);
  assert.equal(execution.status,'COMPLETE');
  assert.ok(fs.existsSync(path.join(directory,'sealed-v2.json')));
  assert.equal(verifyV2(root).runs.length,3);
});

test('normal CLI resume entry recovers an interrupted run through grade, report, export and offline rebuild',async()=>{
  const folder=temp();fixture(folder);
  const prepared=cli(['prepare','--config',path.join(folder,'operator.json')]);
  const root=prepared.root,plan=loadPlan(root);
  const {fixtureFactories}=await import('../../online/benchmark/measurement/v2/operator-fixture.ts');
  const factories=fixtureFactories();
  await sealRun(plan,root,0,factories[plan.runs[0].arm]);
  // The ProkBot arm-run died after persisting its first dispatch intent.
  interruptAfterFirstDispatch(plan,root,1);
  save(path.join(root,'started-v2.json'),{pid:deadPid(),at:new Date().toISOString()});
  const resumed=cli(['resume','--run',prepared.id]);
  assert.equal(resumed.resumed,true);
  assert.equal(resumed.mode,'fixture');
  assert.equal(resumed.status,'INCOMPLETE');
  const execution=read(path.join(root,'execution-v2.json'));
  assert.equal(execution.runs.length,3);
  assert.equal(execution.runs[1].run.arm,'prokbot');
  assert.equal(execution.runs[1].failure,'RUN_INTERRUPTED_UNKNOWN_DISPATCH');
  assert.equal(execution.runs[2].complete,true);
  assert.ok(fs.existsSync(path.join(root,'runs','2','dispatch-1.json')));
  assert.equal(verifyV2(root).denominators.observations,12);
  const graded=cli(['grade','--run',prepared.id]);
  assert.equal(graded.planned,12);
  const report=cli(['report','--run',prepared.id,'--grade',graded.id],{BENCHMARK_DISABLE_TARGET:'1',BENCHMARK_DISABLE_JUDGE:'1'});
  assert.equal(report.report.planned,12);
  const out=path.join(folder,'export');
  cli(['export','--run',prepared.id,'--grade',graded.id,'--out',out]);
  const rebuilt=cli(['report','--bundle',out,'--grade',graded.id],{BENCHMARK_DISABLE_TARGET:'1',BENCHMARK_DISABLE_JUDGE:'1'});
  assert.deepEqual(rebuilt.report,report.report);
  assert.match(cli(['resume','--run',prepared.id],{},false).stderr,/RUN_ALREADY_SEALED/);
  assert.match(cli(['resume','--bundle',out],{},false).stderr,/UNKNOWN_OPTION/);
  assert.match(cli(['resume','--run','not-a-uuid'],{},false).stderr,/INVALID_MEASUREMENT_ID/);
});

test('normal CLI resume refuses a changed runner or a changed source since preparation',()=>{
  const folder=temp();fixture(folder);
  const prepared=cli(['prepare','--config',path.join(folder,'operator.json')]);
  const candidate=path.join(prepared.root,'candidate-v2.json'),original=read(candidate);
  save(path.join(prepared.root,'started-v2.json'),{pid:deadPid(),at:new Date().toISOString()});
  overwrite(candidate,{...original,runnerHashes:{...original.runnerHashes,'runner.ts':'0'.repeat(64)}});
  assert.match(cli(['resume','--run',prepared.id],{},false).stderr,/RUNNER_CHANGED_SINCE_PREPARE/);
  overwrite(candidate,{...original,sources:{...original.sources,benchmark:'0'.repeat(40)}});
  assert.match(cli(['resume','--run',prepared.id],{},false).stderr,/SOURCE_CHANGED_SINCE_PREPARE/);
  assert.equal(fs.existsSync(path.join(prepared.root,'resumed-v2-1.json')),false);
});

test('the frozen E1-r3 export bundle still rebuilds its offline report byte for byte',{skip:!fs.existsSync('.local/issue122-stage-e/e1-r3/export-7095fa35-c08a-4d1c-9581-6c0f07188198')},()=>{
  const bundle=path.resolve('.local/issue122-stage-e/e1-r3/export-7095fa35-c08a-4d1c-9581-6c0f07188198');
  const expected=fs.readFileSync('.local/issue122-stage-e/e1-r3/e1-r3-report-offline.json');
  const rebuilt=spawnSync('npm',['run','benchmark','--','measure-v2','report','--bundle',bundle,'--grade','ddbfc194-f03a-47a4-9ee8-9d22f65ff074'],{cwd:process.cwd(),env:{...process.env,BENCHMARK_DISABLE_JUDGE:'1'},maxBuffer:64*1024*1024});
  assert.equal(rebuilt.status,0,String(rebuilt.stderr));
  assert.equal(rebuilt.stdout.length,expected.length);
  assert.ok(Buffer.compare(rebuilt.stdout,expected)===0,'offline report bytes changed');
});
