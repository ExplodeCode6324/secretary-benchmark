import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {ProgressClock,attempts,save,seal,verify} from '../../online/benchmark/measurement/store.ts';
import {forwarder} from '../../online/benchmark/measurement/forwarder.ts';

test('progress survives old delivery/run deadlines; waiting approvals pause stalls',()=>{
  let now=0;const clock=new ProgressClock(900000,()=>now);
  for(let i=0;i<120;i++){now+=60000;clock.observe('native-turn-'+i);clock.check();}
  now+=900001;assert.throws(()=>clock.check(),/STALLED/);
  clock.observe('approval',true);now+=10000000;clock.check();clock.observe('resolved');clock.check();
});
test('bounded fault attempts preserve failures; valid low result is never retried',async()=>{
  const errors:number[]=[];let count=0;
  const r=await attempts(async()=>{if(++count<3)throw Error('fetch failed');return {verdict:'FAIL'};},i=>errors.push(i));
  assert.equal(r.verdict,'FAIL');assert.deepEqual(errors,[1,2]);assert.equal(count,3);
  count=0;await assert.rejects(attempts(async()=>{count++;throw Error('invalid');},()=>{}));assert.equal(count,3);
});
test('sealed prefix is offline readable and changed evidence rejected',()=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'measure-'));
  try{save(path.join(root,'execution.json'),{status:'INCOMPLETE'});seal(root,['execution.json']);assert.equal(verify(root).status,'INCOMPLETE');fs.appendFileSync(path.join(root,'execution.json'),' ');assert.throws(()=>verify(root),/SEALED_BYTES_CHANGED/);}finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('transparent forwarding preserves nullable SSE and >4096 output without accounting or call ceilings',async()=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'measure-'));let received:Buffer[]=[];const sessions:unknown[]=[];
  const bytes='data: '+JSON.stringify({id:'outer',model:'test',choices:[{delta:{reasoning_content:null,content:'x'.repeat(20000)}}]})+'\n\ndata: [DONE]\n\n';
  const upstream=http.createServer(async(req,res)=>{const chunks=[];for await(const c of req)chunks.push(c);received.push(Buffer.concat(chunks));sessions.push(req.headers["x-opencode-session"]);res.writeHead(200,{'content-type':'text/event-stream'});res.end(bytes);});
  await new Promise<void>(r=>upstream.listen(0,'127.0.0.1',r));const controller=new AbortController();
  const gateway=await forwarder(root,{endpoint:`http://127.0.0.1:${(upstream.address() as any).port}/`,model:'test',key:'test-only'},controller.signal);
  const body='{"model":"test","max_tokens":100000,"messages":[]}';
  try{
    const denied=await fetch(gateway.baseUrl+'/chat/completions',{method:'POST',body});assert.equal(denied.status,403);
    for(let i=0;i<70;i++){
      const response=await fetch(gateway.baseUrl+'/chat/completions',{method:'POST',headers:{authorization:'Bearer '+gateway.token},body});assert.equal(await response.text(),bytes);
    }
    assert.equal(received.length,70);assert.equal(new Set(sessions).size,1);assert.ok(sessions[0]);assert.ok(received.every(b=>b.toString()===body));await gateway.close();assert.equal(gateway.state().inFlight,0);
  }finally{await gateway.close();await new Promise<void>(r=>upstream.close(()=>r()));fs.rmSync(root,{recursive:true,force:true});}
});

import {executePair} from '../../online/benchmark/measurement/runner.ts';
import {report,measurementCommand} from '../../online/benchmark/measurement/cli.ts';
import {digest} from '../../online/benchmark/measurement/store.ts';
test('paired execution keeps delivered failures, continues Secretary, seals first arm, and replays offline',async()=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'measure-'));
  const timeline=Array.from({length:6},(_,i)=>({type:[2,4,5].includes(i)?'question':'input',id:'q'+i,text:'event'+i}));
  save(path.join(root,'prepared.json'),{id:'fixture'});save(path.join(root,'config.json'),{timeline,endpoint:'unused',model:'deepseek-v4.1-flash'});
  let deliveries=0;
  const factory=(name:string)=>async()=>({
    async deliver(e:any){deliveries++;return {messages:[{id:'m'+e.sequence,text:'answer'},{id:'m'+e.sequence,text:'answer'}],...(name==='prok'&&e.sequence===3?{idle:false,terminalFailure:'STALLED'}:{})};},
    async boundary(){return {quiescent:true}},async close(){}
  });
  try{
    await executePair(root,'unused',{prok:factory('prok'),secretary:async()=>{assert.ok(fs.existsSync(path.join(root,'prok','sealed.json')));return factory('secretary')();}});
    assert.equal(deliveries,9);const executed=verify(root);assert.equal(executed.arms[0].events[2].reason,'STALLED');assert.equal(executed.arms[0].events[2].messages.length,1);
    const r=report(root);assert.equal(r.arms[0].delivered,1);assert.equal(r.arms[0].questions[0].status,'MISSING');assert.equal(r.arms[0].questions[1].status,'NOT_EXECUTED');assert.equal(r.arms[1].answered,3);
    const exported=root+'-bundle';await measurementCommand(['export','--bundle',root,'--out',exported]);
    try{process.env.BENCHMARK_DISABLE_TARGET='1';process.env.BENCHMARK_DISABLE_JUDGE='1';assert.deepEqual(report(exported),r);await assert.rejects(measurementCommand(['run','--bundle',exported]),/READ_ONLY/);}finally{delete process.env.BENCHMARK_DISABLE_TARGET;delete process.env.BENCHMARK_DISABLE_JUDGE;fs.rmSync(exported,{recursive:true,force:true});}
    fs.unlinkSync(path.join(root,'sealed.json'));assert.throws(()=>verify(root),/RUN_IN_PROGRESS/);fs.writeFileSync(path.join(root,'started.json'),JSON.stringify({pid:2147483647}));const partial=JSON.parse(fs.readFileSync(path.join(root,'partial-sealed.json'),'utf8'));partial.hashes['started.json']=digest(fs.readFileSync(path.join(root,'started.json')));fs.writeFileSync(path.join(root,'partial-sealed.json'),JSON.stringify(partial));assert.equal(verify(root).status,'INCOMPLETE');assert.equal(report(root).arms[1].delivered,0);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('original grade stays default; regrades report atomic denominators and agreement',()=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'measure-'));
  try{
    save(path.join(root,'execution.json'),{id:'fixture',arms:[{name:'secretary',events:[{questionId:'q',answer:'a'}]}],timeline:[{type:'question',id:'q'}],cost:'UNKNOWN'});seal(root,['execution.json']);
    for(const [id,status] of [['a','PASS'],['b','FAIL']]){const file=path.join(root,'grades',id,'grade.json');save(file,{id,createdAt:id,execution:digest(fs.readFileSync(path.join(root,'execution.json'))),questions:[{arm:'secretary',id:'q',status,facts:[{id:'f',verdict:status}],metrics:{requiredHit:{numerator:id==='a'?1:0,denominator:1}}}]});fs.writeFileSync(file+'.sha256',digest(fs.readFileSync(file)));}
    const r=report(root);assert.equal(r.grade,'a');assert.equal(r.arms[0].metrics.requiredHit.denominator,1);assert.equal(r.arms[0].quality.rate,1);assert.equal(r.agreement[0].facts.rate,0);assert.equal(report(root,'b').arms[0].quality.rate,0);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

import {nativeActive,waitingApproval,blockedNetworkErrors} from '../../online/benchmark/measurement/native-state.ts';
test('parked work is quiescent; running work is active; task authorization pauses stall',()=>{
  const activity={truncated:false,queue:{accepted:0,claimed:0,feedback:0},activities:[{kind:'task',status:'waiting',actions:[] as string[]}]};
  assert.equal(nativeActive(activity),false);assert.equal(waitingApproval(activity),false);
  activity.activities[0].actions=['decisions'];assert.equal(waitingApproval(activity),true);
  activity.activities[0].status='running';assert.equal(nativeActive(activity),true);
  assert.ok(!blockedNetworkErrors.includes('ECONNREFUSED'));assert.ok(blockedNetworkErrors.includes('ENETUNREACH'));
});
test('native recovery keeps answers; orphan entries never contaminate current turn',async()=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'measure-'));
  save(path.join(root,'prepared.json'),{id:'fixture'});save(path.join(root,'config.json'),{model:'deepseek-v4.1-flash',timeline:Array.from({length:6},(_,i)=>({type:'question',id:'q'+i,text:'text'}))});
  const factory=async()=>({async deliver(e:any){return {idle:true,messages:[{id:'m'+e.sequence,text:'answer'}],transportFailures:[{http:429}],...(e.sequence===5?{unattributed:[{id:'orphan'}]}:{})};},async boundary(){return {}},async close(){}});
  try{await executePair(root,'unused',{prok:factory,secretary:factory});const arm=verify(root).arms[0];assert.equal(arm.events.length,6);assert.equal(arm.failure,null);assert.equal(arm.events[4].status,'UNGRADED');assert.equal(arm.events[3].status,'UNGRADED');assert.equal(arm.events[4].transportFailures[0].http,429);}finally{fs.rmSync(root,{recursive:true,force:true});}
});
