import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {compile} from '../../online/benchmark/measurement/v2/config.ts';
import {WireGuard} from '../../online/benchmark/measurement/v2/guard.ts';
import {randomUUID} from 'node:crypto';
import {fixture,put} from './fixtures/measurement-v2-package.ts';
const temp=()=>fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'d4-cli-')));
function cli(args:string[],env:Record<string,string>={},ok=true){const r=spawnSync('npm',['run','--silent','benchmark','--','measure-v2',...args],{cwd:process.cwd(),encoding:'utf8',env:{...process.env,...env},maxBuffer:16*1024*1024});if(ok)assert.equal(r.status,0,r.stderr+'\n'+r.stdout);else {assert.notEqual(r.status,0);return r;}return JSON.parse(r.stdout);}
test('normal npm CLI all: variable four questions, three arms, two boundaries, offline export and regrade',()=>{
 const folder=temp();fixture(folder);const result=cli(['all','--config',path.join(folder,'operator.json')]);
 assert.equal(result.mode,'fixture');assert.equal(result.denominators.observations,12);assert.equal(result.execution.status,'COMPLETE');assert.equal(result.report.planned,12);assert.equal(result.report.dispositions.FAIL,12);
 const exec=JSON.parse(fs.readFileSync(path.join(result.root,'execution-v2.json'),'utf8'));assert.equal(exec.runs.length,3);assert.ok(exec.runs.every((r:any)=>r.boundaries.length===2));
 const second=cli(['grade','--run',result.id,'--regrades',result.grade],{BENCHMARK_DISABLE_TARGET:'1'});assert.equal(second.kind,'regrade');
 const report=cli(['report','--run',result.id,'--grade',result.grade],{BENCHMARK_DISABLE_TARGET:'1',BENCHMARK_DISABLE_JUDGE:'1'});assert.deepEqual(report.report,result.report);
 const out=path.join(folder,'export');cli(['export','--run',result.id,'--grade',result.grade,'--out',out]);const rebuilt=cli(['report','--bundle',out,'--grade',result.grade],{BENCHMARK_DISABLE_TARGET:'1',BENCHMARK_DISABLE_JUDGE:'1'});assert.deepEqual(rebuilt.report,result.report);
 const repeat=cli(['run','--run',result.id],{},false);assert.match(repeat.stderr,/EEXIST/);
 const bundleRun=cli(['run','--bundle',out],{},false);assert.match(bundleRun.stderr,/UNKNOWN_OPTION/);
});
test('normal CLI partial failure and operator stop retain every planned slot',()=>{
 const folder=temp(),config=fixture(folder);put(folder,'operator.json',{...config,fixtureFailureArm:'prokbot'});const r=cli(['all','--config',path.join(folder,'operator.json')]);assert.equal(r.execution.status,'INCOMPLETE');assert.equal(r.report.planned,12);assert.equal(r.report.dispositions.NOT_TESTED,4);
 const p=cli(['prepare','--config',path.join(folder,'operator.json')]);cli(['stop','--run',p.id]);cli(['run','--run',p.id]);const execution=JSON.parse(fs.readFileSync(path.join(p.root,'execution-v2.json'),'utf8'));assert.equal(execution.runs.reduce((n:number,r:any)=>n+r.items.length,0),12);assert.ok(execution.runs.every((r:any)=>r.items.every((i:any)=>i.capture==='NOT_TESTED')));
});
test('normal CLI validates frozen real C3 package counts without starting targets',{skip:!fs.existsSync('.local/issue122-stage-c/c3')},()=>{
 const folder=temp();const route={provider:'fixture',model:'scripted',endpoint:'http://127.0.0.1:1/chat/completions'};
 for(const phase of ['E1','E2']){put(folder,'operator.json',{schema:'measurement-operator-v2',mode:'fixture',measurement:{schema:'measurement-v2',phase,b2:path.resolve('.local/issue122-stage-b/b2'),c2:path.resolve('.local/issue122-stage-c/c2'),c3:path.resolve('.local/issue122-stage-c/c3'),work:route,judge:route}});const r=cli(['prepare','--config',path.join(folder,'operator.json')]);assert.equal(r.denominators.runs,phase==='E1'?18:324);assert.equal(r.denominators.observations,phase==='E1'?84:1215);}
});

test('native preparation rejects route drift and scripted validation rejects nonloopback endpoints',{skip:!fs.existsSync('.local/issue122-stage-c/c3')},()=>{
 const folder=temp();const wrong={provider:'opencode-go',model:'wrong-model',endpoint:'https://example.invalid/chat/completions'};const config:any={schema:'measurement-operator-v2',mode:'native',reader:{hermes:'/absolute/private/pinned'},measurement:{schema:'measurement-v2',phase:'E1',b2:path.resolve('.local/issue122-stage-b/b2'),c2:path.resolve('.local/issue122-stage-c/c2'),c3:path.resolve('.local/issue122-stage-c/c3'),work:wrong,judge:wrong}};put(folder,'operator.json',config);assert.match(cli(['prepare','--config',path.join(folder,'operator.json')],{},false).stderr,/C3_MODEL_ROUTE_MISMATCH/);config.validation='scripted-native';put(folder,'operator.json',config);assert.match(cli(['prepare','--config',path.join(folder,'operator.json')],{},false).stderr,/SCRIPTED_NATIVE_REQUIRES_LOOPBACK/);
});

test('native and scripted-native preparation refuse dirty exact candidates before allocation',()=>{
 const folder=temp(),config:any=fixture(folder);config.mode='native';config.validation='scripted-native';config.reader={hermes:'/not-invoked/pinned-reader'};put(folder,'operator.json',config);const marker=path.resolve('d4-dirty-probe-'+randomUUID()+'.txt');fs.writeFileSync(marker,'owned temporary dirty-source probe');try{const result=cli(['prepare','--config',path.join(folder,'operator.json')],{},false);assert.match(result.stderr,/MEASUREMENT_REQUIRES_CLEAN_SOURCE/);}finally{fs.unlinkSync(marker);}
});

test('frozen actual C3 automatically seals a private C2 sentinel and blocks its outbound leakage',{skip:!fs.existsSync('.local/issue122-stage-c/c3')},()=>{
 const route={provider:'fixture',model:'scripted',endpoint:'http://127.0.0.1:1/chat/completions'};
 const config:any={schema:'measurement-v2',phase:'E1',b2:path.resolve('.local/issue122-stage-b/b2'),c2:path.resolve('.local/issue122-stage-c/c2'),c3:path.resolve('.local/issue122-stage-c/c3'),work:route,judge:route};
 const plan=compile(config);assert.equal(plan.oracleCanaries.length,1);assert.match(plan.oracleCanaries[0],/^PRIVATE_C2_ORACLE_[a-f0-9]{64}$/);assert.deepEqual(compile(config).oracleCanaries,plan.oracleCanaries);
 const guard=new WireGuard([],plan.oracleCanaries);let upstream=0;const outbound=(body:unknown)=>{guard.assert(body);upstream++;};
 assert.throws(()=>outbound({messages:[{role:'user',content:JSON.stringify(plan)}]}),/ORACLE_WIRE_LEAK/);assert.equal(upstream,0);
 for(const branch of plan.branches){assert.ok(!JSON.stringify({steps:branch.steps,fixtures:branch.fixtures}).includes(plan.oracleCanaries[0]));}
 outbound({messages:[{role:'user',content:'ordinary visible input'}]});assert.equal(upstream,1);
 assert.throws(()=>compile({...config,oracleCanaries:['']}),/INVALID_ORACLE_CANARIES/);
 assert.equal(compile({...config,oracleCanaries:['EXTRA_PRIVATE_CANARY_1234']}).oracleCanaries.length,2);
});
