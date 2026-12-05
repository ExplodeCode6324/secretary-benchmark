import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {fixture,put} from './fixtures/measurement-v2-package.ts';
import {digest} from '../../online/benchmark/measurement/store.ts';
import {gradeJSONBytes} from '../../online/benchmark/grading-transaction.ts';
async function command(args:string[],env:Record<string,string>={}){return new Promise<any>((resolve,reject)=>{const p=spawn('npm',['run','--silent','benchmark','--','measure-v2',...args],{cwd:process.cwd(),env:{...process.env,...env},stdio:['ignore','pipe','pipe']});let stdout='',stderr='';p.stdout.on('data',x=>stdout+=x);p.stderr.on('data',x=>stderr+=x);p.once('error',reject);p.once('exit',code=>{if(code!==0)return reject(Error(stderr+'\n'+stdout));try{resolve(JSON.parse(stdout));}catch(e){reject(e);}});});}
test('normal CLI uses all three real pinned runtimes and pinned judge through local scripted endpoints',{skip:process.env.BENCHMARK_RUN_SCRIPTED_RUNTIMES!=='1'||!process.env.BENCHMARK_HERMES_ROOT},async()=>{
 const helper='./fixtures/measurement-v2-scripted-server.ts';const {startLocalScriptedModelServer}=await import(helper);
 const target=await startLocalScriptedModelServer();let judgeCalls=0;
 const judge=http.createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;const wire=JSON.parse(body),query=wire.messages[0].content;const packet=JSON.parse(query.split('\nPACKET=')[1]);const answer={packet_sha256:digest(gradeJSONBytes(packet)),c2_status:'FAIL',reason:'scripted nonanswer',results:packet.items.map((i:any)=>({question_id:i.question_id,abstained:false,facts:i.reference_facts.map((f:any)=>({id:f.id,verdict:'ABSENT',quote:'',reason:'scripted nonanswer'})),assertions:[]}))};judgeCalls++;
  res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:'judge',object:'chat.completion.chunk',model:wire.model,choices:[{index:0,delta:{role:'assistant',content:JSON.stringify(answer)},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({id:'judge',object:'chat.completion.chunk',model:wire.model,choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 });await new Promise<void>(r=>judge.listen(0,'127.0.0.1',r));
 const folder=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'d4-native-cli-'))),config:any=fixture(folder);
 config.mode='native';config.validation='scripted-native';config.measurement.work={provider:'opencode-go',model:'deepseek-v4.1-flash',endpoint:target.endpoint};config.measurement.judge={provider:'opencode-go',model:'deepseek-v4.1-flash',endpoint:`http://127.0.0.1:${(judge.address() as any).port}/v1/chat/completions`};config.reader={hermes:process.env.BENCHMARK_HERMES_ROOT,python:process.env.BENCHMARK_HERMES_PYTHON};put(folder,'operator.json',config);
 try{const result=await command(['all','--config',path.join(folder,'operator.json')]);const execution=JSON.parse(fs.readFileSync(path.join(result.root,'execution-v2.json'),'utf8'));
  fs.mkdirSync('.local/issue122-stage-d/d4',{recursive:true});put(path.resolve('.local/issue122-stage-d/d4'),'native-cli-receipt-'+result.id+'.json',{run:result.id,root:result.root,mode:result.mode,executionStatus:execution.status,denominators:execution.denominators,judgeCalls,targetCalls:target.calls.length,grade:result.grade,rows:result.report.rows.map((r:any)=>({arm:r.arm,qid:r.qid,status:r.status,reason:r.reason})),arms:execution.runs.map((r:any)=>({arm:r.run.arm,failure:r.failure,cleanupFailure:r.cleanupFailure,boundaries:r.boundaries,capacity:r.final?.capacity}))});
  assert.equal(execution.status,'COMPLETE');assert.equal(result.report.planned,12);assert.equal(judgeCalls,12);assert.equal(result.report.dispositions.FAIL,12);
  for(const run of execution.runs){assert.equal(run.failure,undefined);assert.equal(run.cleanupFailure,undefined);assert.equal(run.final.capacity.contextWindow,run.run.arm==='prokbot'?32768:1000000);const restart=run.boundaries.find((b:any)=>b.kind==='process_restart');assert.equal(restart.status,'PASS');assert.equal(restart.before.dataDomain,restart.after.dataDomain);assert.notDeepEqual(restart.before,restart.after);}
  const offline=await command(['report','--run',result.id,'--grade',result.grade],{BENCHMARK_DISABLE_TARGET:'1',BENCHMARK_DISABLE_JUDGE:'1'});assert.deepEqual(offline.report,result.report);
 }finally{await target.close();judge.closeAllConnections();await new Promise<void>(r=>judge.close(()=>r()));}
});
