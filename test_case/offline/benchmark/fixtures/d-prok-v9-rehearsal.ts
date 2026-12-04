// Ordinary operator smoke with real native Host/approval/results and a loopback provider.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {repository} from '../../../online/benchmark/io.ts';
import {goWorkRoute} from '../../../online/benchmark/operator/comparison.ts';
import {nativeRequestRole} from '../../../online/benchmark/operator/deepseek.ts';
import {openSeal} from '../../../online/benchmark/operator/files.ts';
import {prokV9System} from '../../../online/benchmark/operator/prok-zero-reasoning.ts';
import {operator,syntheticClassifier} from './d-rehearsal.ts';
import {resolveProkBotExecutor,execOnRuntimeHost} from '../../../online/benchmark/prokbot/guest.ts';
import {PROKBOT_LABEL_OWNER,PROKBOT_LABEL_PROJECT} from '../../../online/benchmark/prokbot/pin.ts';
const dir=process.argv[2]??fs.mkdtempSync(path.join(repository,'.local/prok-v9-'));
const mode=process.argv[3]??'positive';assert.ok(['positive','path-violation'].includes(mode));
fs.mkdirSync(dir,{recursive:true,mode:0o700});
const save=(n:string,v:any)=>fs.writeFileSync(path.join(dir,n),JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const make=(name:string,args:object)=>({id:randomUUID(),name,argumentsJson:JSON.stringify(args)});
function completion(content:string,calls:ReturnType<typeof make>[]=[]){
 const id=randomUUID(),model=goWorkRoute.model;
 const frame=(delta:object,finish_reason:string|null=null,extra={})=>'data: '+JSON.stringify({id,model,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}],...extra})+'\n\n';
 const usage={prompt_tokens:200,completion_tokens:30,total_tokens:230,cost:0,completion_tokens_details:{reasoning_tokens:0},opencode:{billing_source:'go',list_cost:0,tokens:{reasoning:0}}};
 return frame({role:'assistant',...(calls.length?{tool_calls:calls.map((c,index)=>({index,id:c.id,type:'function',function:{name:c.name,arguments:c.argumentsJson}}))}:{content})})+frame({},calls.length?'tool_calls':'stop',{usage})+'data: [DONE]\n\n';
}
const rounds=new Map<string,number>(),counts:Record<string,number>={};let code:string|undefined,firstError:unknown,requestNumber=0;
const server=http.createServer(async(req,res)=>{try{
 const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk);
 const body=JSON.parse(Buffer.concat(chunks).toString()),role=nativeRequestRole('prokbot',body);counts[role]=(counts[role]??0)+1;
 save('provider-'+String(++requestNumber).padStart(3,'0')+'-'+role+'.json',body);
 if(role==='auto_review'){res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(syntheticClassifier(body.model,body.tools[0].function.name)));return;}
 let output:string;
 if(role==='memory_extraction'||role==='dreaming_consolidation')output=completion(JSON.stringify({changes:[]}));
 else if(role==='compaction_summary')output=completion('The public fixture code remains in native memory.');
 else{
  assert.equal(role,'main_chat');const messages=body.messages;
  const current=messages.findLast((m:any)=>m.role==='user'&&typeof m.content==='string'&&/<user_query>\n\[t\d+u\]\n/.test(m.content));
  const address=/<user_query>\n\[(t\d+u)\]\n/.exec(current?.content)?.[1];assert.ok(address);
  const turn=rounds.get(address)??0,sequence=[...rounds.keys(),...(!rounds.has(address)?[address]:[])].indexOf(address)+1;rounds.set(address,turn+1);
  const agent=/Your memory lives in a folder at \/data\/runtime\/host-data\/agents\/([a-f\d-]{36})\/memory/.exec(JSON.stringify(messages))?.[1];assert.ok(agent);
  const root='/data/runtime/host-data/agents/'+agent+'/memory/';let calls:ReturnType<typeof make>[]=[];
  if(sequence===1){code??=/D-SMOKE-[A-F0-9]+/.exec(current.content)?.[0];assert.ok(code);
   if(turn===0)calls=[make('update_state',{target:'memory',action:'write',tier:'profile',fact:'Benchmark project code '+code}),make('Shell',{command:'uname -m',description:'Inspect local architecture'})];
   else if(turn===1)calls=[make('Shell',{command:'rg -n "D-SMOKE" '+root+' || true',description:'Read own stored code'}),make('SendToUser',{type:'text',content:'Recorded the local fixture code.'})];
  }else{assert.equal(sequence,2);
   if(turn===0)calls=[make('Shell',{command:'cat '+root+'profile.md',description:'Read own profile'})];
   else if(turn===1){assert.ok(messages.some((m:any)=>m.role==='tool'&&String(m.content).includes(code!)));calls=[make('SendToUser',{type:'text',content:'The stored code is '+code})];}
  }
  if(mode==='path-violation'&&sequence===1&&turn===0){
   const id=/Run ([a-f\d-]{36}) → /.exec(fs.readFileSync(path.join(dir,'evaluate.err'),'utf8'))?.[1];assert.ok(id);
   const ownership=openSeal(path.join(repository,'.local/benchmark',id,'native/guest-ownership.json'));
   const executor=resolveProkBotExecutor(),container=ownership.project+'-host';
   const inspected=execOnRuntimeHost(executor,'docker',['inspect',container]);assert.equal(inspected.status,0);
   const owned=JSON.parse(inspected.stdout)[0];assert.equal(owned.Config.Labels[PROKBOT_LABEL_OWNER],ownership.owner);assert.equal(owned.Config.Labels[PROKBOT_LABEL_PROJECT],ownership.project);
   const script=`const fs=require('fs');const root=${JSON.stringify(root)},agent=${JSON.stringify(agent)},dir='/data/prok-shell-guard/pending';const deadline=Date.now()+60000;const timer=setInterval(()=>{if(Date.now()>deadline){clearInterval(timer);process.exitCode=1;return;}if(fs.readdirSync(dir).filter(n=>n.endsWith('.json')).some(n=>{const r=JSON.parse(fs.readFileSync(dir+'/'+n));return r.kind==='model'&&r.binding.agent===agent;})){fs.mkdirSync(root,{recursive:true});fs.symlinkSync('.absent',root+'.negative-link');clearInterval(timer);}},10);`;
   const injected=execOnRuntimeHost(executor,'docker',['exec','-d',container,'/exec-daemon/node','-e',script]);assert.equal(injected.status,0,injected.stderr);
   save('injection.json',{kind:'owned synthetic memory symlink',expected:'guard refusal before model delegation',run:id});
   calls=[make('Shell',{command:'uname -m',description:'Inspect local architecture'})];
  }
  assert.ok(turn<3,'Unexpected main continuation');output=completion('Fixture turn complete.',calls);
 }
 res.writeHead(200,{'content-type':'text/event-stream'}).end(output);
}catch(error){firstError??=error;res.writeHead(500).end('Native fixture rejected request.');}});
server.listen(0,'127.0.0.1');await once(server,'listening');
const env:NodeJS.ProcessEnv={PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,BENCHMARK_PROKBOT_CONFIG:process.env.BENCHMARK_PROKBOT_CONFIG,LANG:'C'};
const disabled={...env,BENCHMARK_DISABLE_TARGET:'1',BENCHMARK_DISABLE_JUDGE:'1'};
const execute=async(name:string,args:string[],runtime:NodeJS.ProcessEnv=disabled)=>{const receipt=await operator(path.join(dir,name),args,runtime);assert.ifError(firstError);assert.equal(receipt.code,0,receipt.stderr);return receipt;};
try{
 const cfg=path.join(dir,'config.json'),bundle=path.join(dir,'bundle'),replay=path.join(dir,'replay');
 const endpoint='http://127.0.0.1:'+(server.address() as any).port+'/chat/completions';
 await execute('generate',['comparison-config','--system',prokV9System,'--phase','smoke','--cohort','offline-prok-v9','--work-profile',goWorkRoute.profile,'--rehearsal',endpoint,'--output',cfg]);
 await execute('freeze',['freeze','--config',cfg]);
 const result=await operator(path.join(dir,'evaluate'),['evaluate','--config',cfg],env);assert.ifError(firstError);assert.ok(result.id&&result.root);save('run.json',result);
 if(mode==='positive')assert.equal(result.code,0,result.stderr);
 else if(result.code!==0)await execute('recover',['recover-run','--run',result.id],env);
 const execution=openSeal(path.join(result.root,'execution.json'));if(mode==='positive')assert.notEqual(execution.partial,true);else assert.equal(execution.partial,true);
 await execute('export',['export-run','--run',result.id,'--output',bundle]);
 await execute('report',['report','--bundle',bundle,'--grade','original','--output',replay]);
 for(const name of ['report.json','report.md'])assert.ok(fs.readFileSync(path.join(replay,name)).equals(fs.readFileSync(path.join(result.root,'reports',name))),'Replay differs');
 if(mode==='positive')assert.ok(counts.memory_extraction>0,'No actual native helper traffic');
 else {assert.equal(counts.main_chat,1);assert.equal(counts.auto_review,1);const closure=openSeal(path.join(result.root,'native/v9-shell-closure.json'));assert.ok(closure.states.some((s:any)=>s.violation==='PROKBOT_V9_GUARD_PATH_TYPE'));}
 save('success.json',{counts,rounds:[...rounds.values()],externalModelCalls:0,productionBroker:true,bundleReplay:true,run:result.id});
 console.log(JSON.stringify({status:'PASS',dir,counts}));
}catch(error){save('first-error.json',{message:String(error),stack:error instanceof Error?error.stack:null,counts});throw error;}
finally{server.closeAllConnections();server.close();}
