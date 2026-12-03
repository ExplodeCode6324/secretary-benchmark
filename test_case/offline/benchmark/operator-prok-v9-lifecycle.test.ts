import test from 'node:test';
import assert from 'node:assert/strict';
import {sha} from '../../online/benchmark/io.ts';
import {assertProkV9Lifecycle,prokV9ClosureErrors} from '../../online/benchmark/operator/prok-v9-shell.ts';
import {v9ArgumentPolicy,observedSelection} from './fixtures/v9-shell-receipt.ts';
function fixture(){
 const policy={guard:{runtimeFiles:{},boxImageId:'image',restore:'restore',daemonProcessExecutable:{link:'exe',sha256:'d'.repeat(64)}}};
 const selected={windowIndex:2,daemonPort:14002,routerPort:1339,ownerTokenSha256:'a'.repeat(64)};
 const binding={bootId:'boot',agent:'agent',id:'id',kind:'native-navigation',method:'probe',commandSha256:sha('curl -sf --max-time 2 "http://127.0.0.1:9224/json/list"'),argumentsSha256:'b'.repeat(64)};
 const bindingSha256=sha(JSON.stringify(binding));
 const evidence={selected,image:'image',passwordDatabaseHome:'/root',desktop:[{pid:3}],cdp:{port:9224,listenerAbsent:true,listeners:[],owners:[]},files:[],processes:[{port:14002,cwd:'/workspace',restore:'restore',executableLink:'exe',executableSha256:'d'.repeat(64)}]};
 Object.assign(policy.guard,v9ArgumentPolicy);observedSelection(evidence,selected);
 const contextAttestationSha256=sha(JSON.stringify(evidence));
 const before={binding,bindingSha256,selected,contextAttestationSha256,at:'2026-12-03T12:00:00Z'};
 const after={bindingSha256,bootId:'boot',resultSha256:'c'.repeat(64),outcome:'failure',exitCode:7,at:'2026-12-03T12:00:01Z'};
 const state:any={schema:'prok-native-shell-closure-v1',valid:true,hostStopped:true,stoppedAt:'2026-12-03T12:00:02Z',errors:[],states:[{bootId:'boot',sealed:false}],lifecycleBefore:[before],lifecycleAfter:[after],interruptions:[],contexts:[{bindingSha256,bootId:'boot',agent:'agent',selected,ready:true,evidence,contextAttestationSha256}]};
 return {policy,state,before,after};
}
test('native lifecycle pairs preserve genuine curl failure and live in-flight records are not fabricated completions',()=>{
 const {policy,state}=fixture();assert.doesNotThrow(()=>assertProkV9Lifecycle(state,policy,true));state.lifecycleAfter=[];
 assert.doesNotThrow(()=>assertProkV9Lifecycle(state,policy));assert.throws(()=>assertProkV9Lifecycle(state,policy,true),/LIFECYCLE_DIFFERS/);
});
test('only an ordered stopped snapshot can explain a missing native lifecycle after receipt',()=>{
 for(const defect of [undefined,'stop-before-start','after-exists','unrelated','no-stopped-proof']){
  const {policy,state,before}=fixture();state.lifecycleAfter=[];
  state.states[0].activeNavigation=[before.bindingSha256];
  state.interruptions=[{bindingSha256:before.bindingSha256,bootId:'boot',beforeAt:before.at,stoppedAt:state.stoppedAt,reason:'stop',activeAtStop:true,noAfterInStoppedSnapshot:true}];
  if(defect==='stop-before-start')state.stoppedAt=state.interruptions[0].stoppedAt='2026-12-03T11:59:59Z';
  if(defect==='after-exists')state.lifecycleAfter=[fixture().after];
  if(defect==='unrelated')state.interruptions[0].bindingSha256='unknown';
  if(defect==='no-stopped-proof')state.hostStopped=false;
  if(defect)assert.throws(()=>assertProkV9Lifecycle(state,policy,true),/LIFECYCLE_DIFFERS/);else assert.doesNotThrow(()=>assertProkV9Lifecycle(state,policy,true));
 }
});
test('swallowed lifecycle refusal seals non-result helper traffic and post-final callback violations',()=>{
 for(const oldBoot of [false,true]){const {policy,state}=fixture();if(oldBoot)state.states[0].sealed=true;else state.sealed=true;
  assert.throws(()=>assertProkV9Lifecycle(state,policy),/LIFECYCLE_DIFFERS/);assert.throws(()=>assertProkV9Lifecycle(state,policy,true),/LIFECYCLE_DIFFERS/);
 }
 for(const defect of ['late-after','wrong-boot','missing-context']){const {policy,state}=fixture();
  if(defect==='late-after')state.lifecycleAfter[0].at='2026-12-03T12:00:03Z';
  if(defect==='wrong-boot')state.lifecycleAfter[0].bootId='other';
  if(defect==='missing-context')state.contexts=[];
  assert.throws(()=>assertProkV9Lifecycle(state,policy,true),/LIFECYCLE_DIFFERS/);
 }
});
test('native lifecycle outer identity must equal the outside observer identity',()=>{
 for(const key of ['ownerTokenSha256','daemonPort']){const f=fixture(),state=JSON.parse(JSON.stringify(f.state)),value=key==='daemonPort'?14003:'f'.repeat(64);
  state.lifecycleBefore[0].selected[key]=value;state.contexts[0].selected[key]=value;
  assert.throws(()=>assertProkV9Lifecycle(state,f.policy,true),/LIFECYCLE_DIFFERS/);
 }
});
test('stopped invalid lifecycle closures are recomputed for partial evidence without inventing a seal',()=>{
 for(const cause of ['missing_completed_after','invalid_after_order','unpaired_prior_boot','before_after_stop','after_without_before']){
  const {policy,state}=fixture();
  if(cause==='missing_completed_after')state.lifecycleAfter=[];
  if(cause==='invalid_after_order')state.lifecycleAfter[0].at='2026-12-03T12:00:03Z';
  if(cause==='unpaired_prior_boot'){state.lifecycleAfter=[];state.priorClosures=[{bootId:'boot',valid:false,interruptions:[]}];}
  if(cause==='before_after_stop')state.lifecycleBefore[0].at='2026-12-03T12:00:04Z';
  if(cause==='after_without_before')state.lifecycleAfter.push({...state.lifecycleAfter[0],bindingSha256:'f'.repeat(64)});
  state.errors=prokV9ClosureErrors(state);state.valid=false;assert.deepEqual(state.errors,[cause]);
  assert.doesNotThrow(()=>assertProkV9Lifecycle(state,policy,true,true));
  assert.throws(()=>assertProkV9Lifecycle(state,policy,true),/LIFECYCLE_DIFFERS/);
  state.errors=['invented_failure'];assert.throws(()=>assertProkV9Lifecycle(state,policy,true,true),/LIFECYCLE_DIFFERS/);
 }
});
