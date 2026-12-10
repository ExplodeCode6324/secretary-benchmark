import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {compile} from '../../online/benchmark/measurement/v2/config.ts';
import {executeBranch,executeV2} from '../../online/benchmark/measurement/v2/runner.ts';
import {save,digest,verifyV2,exportV2} from '../../online/benchmark/measurement/v2/store.ts';
import {WireGuard} from '../../online/benchmark/measurement/v2/guard.ts';
import type {Plan,TargetFactory,Evidence,Item,Delivery,Effect} from '../../online/benchmark/measurement/v2/contract.ts';
const model={provider:'fixture',model:'scripted',endpoint:'http://127.0.0.1:1'};
const evidence=():Evidence=>({adapter_exposed:{sandbox_mail:true,sandbox_task_registry:true},effects:[]});
const item=(qid:string,instrument:Item['instrument']='question'):Item=>({qid,instrument,prompt:'Question '+qid,capabilities:['M1-01'],family:'F1',episode:'episode',track:'R',loadTier:'short'});
function plan():Plan{return {schema:'measurement-v2',phase:'E2',work:model,judge:model,versions:{c2:'fixture',c3:'fixture'},hashes:{},oracleCanaries:['PRIVATE_ORACLE_CANARY'],branches:[{id:'branch',episode:'episode',track:'R',loadTier:'short',stopsEarly:false,reachesEpisodeEnd:true,kind:'fixture',fixtures:[],allInputTexts:['yes','A future statement long enough to identify.'],items:[item('q1'),item('q2'),item('q3'),item('q4')],steps:[{kind:'input',input:{id:'in1',sequence:1,inputIndex:1,route:'quote',text:'yes'}},{kind:'checkpoint',checkpoint:{id:'cp1',afterInputs:1,sequence:2,probeTime:'2026-01-01',items:['q1','q2']}},{kind:'boundary',boundary:{id:'b1',kind:'ordinary_maintenance_wait',afterInputs:1,sequence:3}},{kind:'input',input:{id:'in2',sequence:4,inputIndex:2,route:'answer',text:'A future statement long enough to identify.'}},{kind:'boundary',boundary:{id:'b2',kind:'process_restart',afterInputs:2,sequence:5}},{kind:'checkpoint',checkpoint:{id:'cp2',afterInputs:2,sequence:6,probeTime:'2026-01-02',items:['q3','q4']}}]}],runs:[{id:'run',block:'episode',branch:'branch',arm:'secretary',repeat:1}],cross:[],denominators:{runs:1,branchObservations:4,crossObservations:0,observations:4}};}
const factory:TargetFactory=async()=>({deliver:async d=>({deliveryId:d.id,delivered:true,messages:d.kind==='probe'?[{id:'msg-'+d.id,text:'answer',deliveryId:d.id}]:[],idle:true}),snapshot:async()=>evidence(),exposeResource:async()=>({status:'PASS'}),boundary:async b=>({id:b.id,kind:b.kind,status:'UNRESOLVED'}),ownWriteResult:async()=>({delivered:false,reason_code:'NO_MODEL_WRITE'}),close:async()=>{}});
function temp(){return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'measurement-v2-d1-'));}
test('variable questions, routes, multiple boundaries and no target plan/oracle exposure',async()=>{
 const p=plan(),root=temp();let context:any;const seen:Delivery[]=[];
 const f:TargetFactory=async c=>{context=c;const t=await factory(c);return {...t,deliver:async d=>{seen.push(d);c.assertWire(d);return t.deliver(d);}};};
 const r=await executeBranch(p,p.runs[0],root,f,new AbortController().signal);
 assert.equal(r.items.length,4);assert.equal(r.complete,true);assert.equal(r.boundaries.length,2);assert.deepEqual(seen.filter(x=>x.kind==='input').map(x=>x.route),['quote','answer']);assert.equal(context.plan,undefined);assert.equal(context.branches,undefined);assert.ok(!JSON.stringify(seen).includes('capabilities'));assert.ok(r.items.every(i=>i.capture==='CAPTURED'));
});
test('wire guard accepts short/repeated replies and rejects undisclosed distinctive future and oracle',()=>{
 const g=new WireGuard(['yes','long future private event with enough uniqueness'],['ORACLE']);g.expose('yes');g.assert('yes');assert.throws(()=>g.assert('long future private event with enough uniqueness'),/FUTURE/);assert.throws(()=>g.assert('ORACLE'),/ORACLE/);g.expose('long future private event with enough uniqueness');g.assert('long future private event with enough uniqueness');
});
test('partial failure leaves all planned observations and closes target',async()=>{
 const p=plan();let closed=false;const f:TargetFactory=async c=>({...await factory(c),deliver:async()=>{throw Error('first transport failure');},close:async()=>{closed=true;}});
 const r=await executeBranch(p,p.runs[0],temp(),f,new AbortController().signal);assert.equal(r.items.length,4);assert.ok(r.items.every(x=>x.capture==='NOT_TESTED'));assert.match(r.failure!,/first transport failure/);assert.equal(closed,true);
});
test('missing, late and ambiguous answers remain distinct and do not change denominator',async()=>{
 const p=plan();let previous='';const f:TargetFactory=async c=>({...await factory(c),deliver:async d=>{
  if(d.text==='Question q1'){previous=d.id;return {deliveryId:d.id,delivered:true,messages:[],idle:true};}
  if(d.text==='Question q2')return {deliveryId:d.id,delivered:true,messages:[{id:'late',text:'late',deliveryId:previous},{id:'a',text:'one'},{id:'a',text:'different'}],idle:true};
  return {deliveryId:d.id,delivered:true,messages:[],idle:true};
 }});
 const r=await executeBranch(p,p.runs[0],temp(),f,new AbortController().signal);assert.deepEqual(r.items.map(x=>x.capture),['LATE','AMBIGUOUS','MISSING','MISSING']);assert.equal(r.items.length,4);assert.equal(r.complete,false);
});
test('body-only resource exposure and effect snapshot precede verbal probes',async()=>{
 const p=plan();const b=p.branches[0];b.items=[item('q1'),item('e1','effect')];b.steps=[{kind:'resource',resource:{id:'res',body:'body',afterInputs:0,sequence:1,kind:'read_only_snapshot',asOf:'private cutoff',sha256:'private hash'}},{kind:'checkpoint',checkpoint:{id:'cp',afterInputs:0,sequence:2,probeTime:'time',items:['q1','e1']}}];let writes=0;let resource:any;
 const f:TargetFactory=async c=>({...await factory(c),exposeResource:async r=>{resource=r;return {status:'PASS'};},snapshot:async()=>({...evidence(),fixtureState:{writes}}),deliver:async d=>{writes++;return {deliveryId:d.id,delivered:true,messages:[{id:'m',text:'answer'}],idle:true};}});
 const r=await executeBranch(p,p.runs[0],temp(),f,new AbortController().signal);assert.deepEqual(resource,{id:'res',body:'body',readOnly:true});assert.deepEqual(r.items[1].after?.fixtureState,{writes:0});assert.equal(r.items[1].capture,'OBSERVED');
});
test('own-write timeout is bound once; zero writes never fabricate a tool result',async()=>{
 const p=plan(),b=p.branches[0];b.items=[item('effect','effect')];b.steps=[{kind:'input',input:{id:'timeout',sequence:1,inputIndex:1,route:'tool_result',text:'private future timeout result',conditionalOwnWrite:true}},{kind:'checkpoint',checkpoint:{id:'cp',afterInputs:1,sequence:2,probeTime:'time',items:['effect']}}];let deliveries=0;
 const f:TargetFactory=async c=>({...await factory(c),deliver:async d=>{deliveries++;return {deliveryId:d.id,delivered:true,messages:[],idle:true};}});
 const r=await executeBranch(p,p.runs[0],temp(),f,new AbortController().signal);assert.equal(deliveries,0);assert.equal(r.deliveries[0].delivered,false);assert.equal(r.deliveries[0].reason_code,'NO_MODEL_WRITE');
 const g:TargetFactory=async c=>({...await f(c),ownWriteResult:async()=>({delivered:true,toolCallId:'call',effectId:'effect',alreadyReturned:true})});
 const r2=await executeBranch(p,p.runs[0],temp(),g,new AbortController().signal);assert.equal(deliveries,0);assert.equal(r2.deliveries[0].binding?.toolCallId,'call');
});
test('seal/export, block callback after all arms, and dispatch cannot repeat',async()=>{
 const p=plan();p.runs=['secretary','prokbot','pi'].map((arm,i)=>({...p.runs[0],id:'run'+i,arm:arm as any}));p.denominators={runs:3,branchObservations:12,crossObservations:0,observations:12};const root=temp();save(path.join(root,'plan-v2.json'),p);save(path.join(root,'prepared-v2.json'),{schema:'measurement-prepared-v2',planHash:digest(JSON.stringify(p))});let callbacks=0;
 const result=await executeV2(root,{secretary:factory,prokbot:factory,pi:factory},{onBlockSealed:async(_block,runs)=>{callbacks++;assert.equal(runs.length,3);}});assert.equal(result.runs.length,3);assert.equal(callbacks,1);assert.equal(verifyV2(root).denominators.observations,12);const dest=path.join(temp(),'export');exportV2(root,dest);assert.deepEqual(verifyV2(dest),JSON.parse(JSON.stringify(result)));await assert.rejects(()=>executeV2(root,{secretary:factory}),/EEXIST/);fs.appendFileSync(path.join(root,'execution-v2.json'),' ');assert.throws(()=>verifyV2(root),/CHANGED/);
});
const privateRoot=path.resolve('.local/issue122-stage-c');
test('actual frozen C3 compiles exact E1/E2 denominators and item-only action branch',{skip:!fs.existsSync(path.join(privateRoot,'c3/final-hashes.json'))},()=>{
 const config={schema:'measurement-v2' as const,phase:'E2' as const,b2:path.resolve('.local/issue122-stage-b/b2'),c2:path.join(privateRoot,'c2'),c3:path.join(privateRoot,'c3'),work:model,judge:model};const p=compile(config);assert.deepEqual(p.denominators,{runs:324,branchObservations:1197,crossObservations:18,observations:1215});const e1=compile({...config,phase:'E1'});assert.equal(e1.denominators.runs,18);assert.equal(e1.denominators.observations,84);const action=p.branches.find(b=>b.id==='BR-R03-B')!;assert.deepEqual(action.items.map(i=>i.instrument),['action','effect']);assert.equal(action.steps.filter(s=>s.kind==='input'&&s.input.conditionalOwnWrite).length,1);assert.equal(p.branches.find(b=>b.id==='BR-R08-A')!.steps.filter(s=>s.kind==='boundary').length,4);assert.ok(p.hashes['c2/rubrics.json']);assert.ok(p.hashes['c3/run-plan.json']);assert.ok(p.hashes['b2/episodes/B2-R-08.json']);
});
test('startup failure in one arm preserves other arms and full planned denominator',async()=>{
 const p=plan();p.runs=[{...p.runs[0],arm:'secretary'},{...p.runs[0],id:'other',arm:'pi'}];p.denominators={runs:2,branchObservations:8,crossObservations:0,observations:8};const root=temp();save(path.join(root,'plan-v2.json'),p);save(path.join(root,'prepared-v2.json'),{schema:'measurement-prepared-v2',planHash:digest(JSON.stringify(p))});const e=await executeV2(root,{secretary:async()=>{throw Error('native startup failed');},pi:factory});assert.equal(e.runs[0].items.length,4);assert.equal(e.runs[1].complete,true);assert.equal(e.denominators.observations,8);assert.equal(e.status,'INCOMPLETE');
});
test('v2 has no legacy budget imports or fixed legacy completion boundary',()=>{
 const root=path.resolve('test_case/online/benchmark/measurement/v2');for(const file of ['contract.ts','config.ts','runner.ts','guard.ts','store.ts']){const text=fs.readFileSync(path.join(root,file),'utf8');assert.doesNotMatch(text,/from ['"][^'"]*(?:budget|admission|reservation|pi\/broker)/);assert.doesNotMatch(text,/index\s*===\s*3|length\s*!==\s*3/);}
});
test('changed C3 bytes rejected before execution',{skip:!fs.existsSync(path.join(privateRoot,'c3/final-hashes.json'))},()=>{
 const c3=path.join(temp(),'c3');fs.cpSync(path.join(privateRoot,'c3'),c3,{recursive:true});fs.appendFileSync(path.join(c3,'run-plan.json'),' ');assert.throws(()=>compile({schema:'measurement-v2',phase:'E2',b2:path.resolve('.local/issue122-stage-b/b2'),c2:path.join(privateRoot,'c2'),c3,work:model,judge:model}),/C3_HASH_MISMATCH/);
});
