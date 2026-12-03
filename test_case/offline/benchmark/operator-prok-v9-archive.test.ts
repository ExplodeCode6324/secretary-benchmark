import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {sha} from "../../online/benchmark/io.ts";
import {bound} from "../../online/benchmark/operator/files.ts";
import {parseProkV9Shell,prokV9RequestHasShellResult,reconcileProkV9ShellResults} from "../../online/benchmark/operator/prok-v9-shell.ts";
import {verifyProkV9GuardArchive} from "../../online/benchmark/operator/prok-v9-archive.ts";
import {v9ArgumentPolicy,nativeArguments,observedSelection} from './fixtures/v9-shell-receipt.ts';
const agent="aaaabbbb-2333-4444-8555-888888888888";
function fixture(role:string,positive:boolean,carries=true,restarted=false,pending:false|"admitted"|"approved"=false) {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"v9-archive-")),members:Record<string,string>={};
 const put=(name:string,value:any,sealed=false)=>{fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});const raw=Buffer.from(JSON.stringify(sealed?{schema:1,digest:bound(value),data:value}:value));fs.writeFileSync(path.join(root,name),raw);members[name]=sha(raw);};
 const pin={schema:"prok-native-shell-guard-v1",guardSourceSha256:"g",attestationSourceSha256:"a",policySha256:"p",overlaySha256:"w"};
 const execution={id:"run",manifest:{nativeV9ShellPolicy:{guard:{runtimeFiles:{},restore:"restore",boxImageId:"image",daemonProcessExecutable:{link:"exe",sha256:"d".repeat(64)}}},nativeRuntime:{shellGuard:pin,memoryObserver:{overlaySha256:"w"}},nativeSources:{"prokbot/native-shell-guard.mjs":"g","prokbot/native-shell-attestation.mjs":"a"},implementation:{"prok-v9-shell.json":"p"}}};
 const state={...pin,ready:true,sealed:false,bootId:"boot",processStartTicks:"1",wrapperSha256:"w",receipts:[] as any[],contexts:[] as any[]};
 Object.assign(execution.manifest.nativeV9ShellPolicy.guard,v9ArgumentPolicy);
 put("native/v9-shell-readiness.json",state,true);
 const command=`cat /data/runtime/host-data/agents/${agent}/memory/profile.md`,argumentsJson=JSON.stringify({command,description:"read"});
 const binding={run:"run",agent,bootId:"boot",processStartTicks:"1",guardSourceSha256:"g",parentRequest:"parent",callId:"reused",callIndex:0,sequence:1,commandSha256:sha(command),argumentsSha256:sha(argumentsJson)};
 const digest=sha(JSON.stringify(binding)),admission={binding,bindingSha256:digest,command,argumentsJson,parsed:parseProkV9Shell(command,agent)};
 const observation=(ordinal:number,action:string,payload:any)=>put(`native/v9-shell-observation-${ordinal}.json`,{ordinal,action,payload,observation:state},true);
 observation(1,"read",{request:"parent",role:"main_chat",resultBindings:{parents:[],ambiguous:false}});observation(2,"admit",admission);
 put("transport/parent.request.json",{kind:"workload"});put("transport/parent.response.json",{hold:false,sequence:1,reviewProposal:{callId:"reused",argumentsJson}});
 observation(3,"read",{request:"review",role:"auto_review",resultBindings:{parents:[],ambiguous:false}});observation(4,"approve",{bindingSha256:digest,verdict:"ALLOW",reviewRequest:"review"});
 put("transport/review.request.json",{kind:"workload"});put("transport/review.response.json",{hold:false,review:{verdict:"ALLOW",mainRequest:"parent",callId:"reused"}});
 if(positive){
  const selected={windowIndex:2,daemonPort:14002,routerPort:1339,ownerTokenSha256:"a".repeat(64)};
  const evidence={selected,files:[],processes:[{port:14002,pid:2,processStartTicks:"2",cwd:"/workspace",restore:"restore",executableLink:"exe",executableSha256:"d".repeat(64)}],agentsMountSha256:"a".repeat(64),image:"image",boxContainerId:"b".repeat(64),hostDataVolume:"prokb-d-run_host-data"};
  observedSelection(evidence,selected);
  const rows=[{path:`/data/runtime/host-data/agents/${agent}/memory`,absent:true},{path:`/data/runtime/host-data/agents/${agent}/memory/profile.md`,absent:true}],contextAttestationSha256=sha(JSON.stringify(evidence));
  state.contexts.push({ready:true,bootId:"boot",agent,bindingSha256:digest,selected,evidence,contextAttestationSha256});
  state.receipts.push({verdict:"ALLOW",bootId:"boot",bindingSha256:digest,binding,selected,contextAttestationSha256,nativeRequestIdSha256:"c".repeat(64),boxId:agent,resource:"shellStreamExecutorResource",pathAttestationSha256:sha(JSON.stringify(rows)),pathAttestation:{root:`/data/runtime/host-data/agents/${agent}/memory`,rows,sha256:sha(JSON.stringify(rows))}});
  Object.assign(state.receipts.at(-1),{nativeArguments:nativeArguments(admission),nativeArgumentsSha256:sha(JSON.stringify(nativeArguments(admission))),nativeRequestIdSha256:sha(nativeArguments(admission).requestId)});
 }
 if(restarted)state.bootId="newboot";
 let ordinal=5;
 if(pending){
  observation(ordinal++,"read",{request:"pending",role:"main_chat",resultBindings:{parents:[],ambiguous:false}});
  put("transport/pending.request.json",{kind:"workload",body:{messages:[]}});
  const newCommand=`ls /data/runtime/host-data/agents/${agent}/memory/`,newArguments=JSON.stringify({command:newCommand,description:"read"});
  const newBinding={...binding,parentRequest:"pending",commandSha256:sha(newCommand),argumentsSha256:sha(newArguments)},newDigest=sha(JSON.stringify(newBinding));
  observation(ordinal++,"admit",{binding:newBinding,bindingSha256:newDigest,command:newCommand,argumentsJson:newArguments,parsed:parseProkV9Shell(newCommand,agent)});
  put("transport/pending.response.json",{hold:false,sequence:1,reviewProposal:{callId:"reused",argumentsJson:newArguments}});
  if(pending==="approved"){
   observation(ordinal++,"read",{request:"pending-review",role:"auto_review",resultBindings:{parents:[],ambiguous:false}});
   put("transport/pending-review.request.json",{kind:"workload",body:{messages:[]}});
   observation(ordinal++,"approve",{bindingSha256:newDigest,verdict:"ALLOW",reviewRequest:"pending-review"});
   put("transport/pending-review.response.json",{hold:false,review:{verdict:"ALLOW",mainRequest:"pending",callId:"reused"}});
  }
 }
 const oldHistory=[{role:"assistant",tool_calls:[{id:"reused",type:"function",function:{name:"Shell",arguments:argumentsJson}}]},
  {role:"tool",tool_call_id:"reused",content:'<cursor_untrusted_data_1337 source="Shell">\nExit code: 0\n\noutput\n</cursor_untrusted_data_1337>'}];
 const messages=pending||carries?[{role:"user",content:JSON.stringify({history:oldHistory})}]:[{role:"user",content:"Concurrent native memory extraction before the Shell result."}];
 observation(ordinal,"read",{request:"next",role,resultBindings:{parents:pending||carries?["parent"]:[],ambiguous:false}});put("transport/next.request.json",{kind:"workload",role,body:{messages}});
 put("native/v9-shell-closure.json",{schema:"prok-native-shell-closure-v1",valid:true,hostStopped:true,stoppedAt:"2026-12-03T00:00:00Z",errors:[],states:[],lifecycleBefore:[],lifecycleAfter:[],interruptions:[]},true);
 return {root,members,execution,put,state,cleanup:()=>fs.rmSync(root,{recursive:true})};
}
test("every provider role needs a matching durable positive before forwarding Shell history",()=>{
 for(const role of ["main_chat","auto_review","memory_extraction","compaction_summary","dreaming_consolidation"]){
  for(const positive of [false,true]){const f=fixture(role,positive);try{
   const verify=()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent);
   if(positive)assert.deepEqual(verify(),{admissions:1,approvals:1,guardedRequests:3});else assert.throws(verify,/GUARD_ARCHIVE_DIFFERS/);
  }finally{f.cleanup();}}
 }
});

test("genuine pre-result helper traffic does not require a future positive and retained receipts survive Host restart",()=>{
 for(const [positive,carries,restarted] of [[false,false,false],[true,true,true]]){
  const f=fixture("memory_extraction",positive,carries,restarted);try{assert.doesNotThrow(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent));}finally{f.cleanup();}
 }
});
test("result detection traverses actual string values, JSON-in-content and all native history containers",()=>{
 const wrapped='<cursor_untrusted_data_1337 source="Shell">\nExit code: 1\n\noutput\n</cursor_untrusted_data_1337>';
 for(const value of [wrapped,{messages:[{role:"tool",content:wrapped}]},{untrusted_agent_narration_and_prior_actions:[wrapped]},
  {content:JSON.stringify({newEvidence:[{assistant:wrapped}]})},{content:JSON.stringify(JSON.stringify({summary:wrapped}))},
  {tool:"Shell",result:"Aborted"},{content:"Summary\nExit code: 1\noutput"}])assert.equal(prokV9RequestHasShellResult(value),true);
 for(const value of [{proposed_tool_call:{action:"shell",arguments:{command:"uname -m"}}},
  {content:JSON.stringify({newEvidence:[{user:"A fresh fact"}]})},"A background task rejected a suggestion",[]])assert.equal(prokV9RequestHasShellResult(value),false);
});

test("historical-only helper binds its exact old group despite a new pending action and recurring bare IDs",()=>{
 const make=(parentRequest:string,command:string)=>{const argumentsJson=JSON.stringify({command,description:"read"});return {binding:{parentRequest,callId:"reused"},argumentsJson,calls:[{id:"reused",name:"Shell",argumentsJson}]};};
 const old=make("old-parent",`cat /data/runtime/host-data/agents/${agent}/memory/profile.md`),next=make("new-parent",`ls /data/runtime/host-data/agents/${agent}/memory/`);
 const content='<cursor_untrusted_data_1337 source="Shell">\nExit code: 0\nresult\n</cursor_untrusted_data_1337>';
 const history=[{role:"assistant",tool_calls:[{id:"reused",type:"function",function:{name:"Shell",arguments:old.argumentsJson}}]}, {role:"tool",tool_call_id:"reused",content}];
 for(const messages of [history,[{role:"user",content:JSON.stringify({newEvidence:[{history}]})}],[{role:"user",content:JSON.stringify({untrusted_agent_narration_and_prior_actions:history})}]]){
  assert.deepEqual(reconcileProkV9ShellResults(messages,[old,next]),{parents:["old-parent"],ambiguous:false});
 }
 const same=make("new-parent",JSON.parse(old.argumentsJson).command);
 assert.equal(reconcileProkV9ShellResults(history,[old,same]).ambiguous,true);
 assert.deepEqual(reconcileProkV9ShellResults(history,[old,same],[{tool:"Shell",request:"old-parent",callId:"reused",resultSha256:sha(content)}]),{parents:["old-parent"],ambiguous:false});
});
test("all-role archive forwards known old history while a different reused-ID admission awaits review or execution",()=>{
 for(const pending of ["admitted","approved"] as const)for(const role of ["auto_review","memory_extraction","compaction_summary"]){
  const f=fixture(role,true,true,false,pending);try{assert.deepEqual(verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),{admissions:2,approvals:pending==="approved"?2:1,guardedRequests:pending==="approved"?5:4});}finally{f.cleanup();}
 }
});
test("unbound result is refused even with no admissions or with every old admission positively witnessed",()=>{
 const unknown=[{role:"user",content:JSON.stringify({history:[{result:'<cursor_untrusted_data_1337 source="Shell">\nAborted\n</cursor_untrusted_data_1337>'}]})}];
 assert.deepEqual(reconcileProkV9ShellResults(unknown,[]),{parents:[],ambiguous:true});
 for(const empty of [false,true]){
  const f=fixture("memory_extraction",true);try{
   if(empty){for(const name of Object.keys(f.members))if(name.startsWith("native/v9-shell-observation-")||name.startsWith("transport/"))delete f.members[name];}
   f.put("transport/next.request.json",{kind:"workload",role:"memory_extraction",body:{messages:unknown}});
   const ordinal=empty?1:5;f.put(`native/v9-shell-observation-${ordinal}.json`,{ordinal,action:"read",payload:{request:"next",resultBindings:{parents:[],ambiguous:true}},observation:f.state},true);
   assert.throws(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),/GUARD_ARCHIVE_DIFFERS/);
  }finally{f.cleanup();}
 }
});
test("stopped terminal seal preserves INCOMPLETE prefix but cannot justify a forwarded request or complete run",()=>{
 const f=fixture("memory_extraction",true);try{
  (f.execution as any).partial=true;
  const state={...f.state,sealed:true,violation:"PROKBOT_V9_GUARD_PATH_TYPE"};
  f.put("native/v9-shell-observation-6.json",{ordinal:6,action:"read",payload:{request:"blocked",role:"compaction_summary"},observation:state},true);
  f.put("native/v9-shell-closure.json",{schema:"prok-native-shell-closure-v1",valid:false,hostStopped:true,stoppedAt:"2026-12-03T00:00:00Z",errors:[state.violation],states:[state]},true);
  f.put("failures/terminal.json",{error:"PROKBOT_V9_LIFECYCLE_DIFFERS"});
  assert.deepEqual(verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),{admissions:1,approvals:1,guardedRequests:3});
  f.put("transport/blocked.request.json",{kind:"workload"});assert.throws(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),/GUARD_ARCHIVE_DIFFERS/);
  delete f.members["transport/blocked.request.json"];(f.execution as any).partial=false;assert.throws(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),/GUARD_ARCHIVE_DIFFERS/);
 }finally{f.cleanup();}
});
test("failed-start archive prefix cannot contain workload dispatch or guard admission",()=>{
 const f=fixture("main_chat",false,false);try{
  (f.execution as any).partial=true;for(const name of Object.keys(f.members))delete f.members[name];
  assert.deepEqual(verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),{admissions:0,approvals:0,guardedRequests:0,readiness:false});
  f.put("transport/blocked.request.json",{kind:"workload"});assert.throws(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),/GUARD_ARCHIVE_DIFFERS/);
  delete f.members["transport/blocked.request.json"];f.put("native/v9-shell-observation-1.json",{},true);assert.throws(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),/GUARD_ARCHIVE_DIFFERS/);
 }finally{f.cleanup();}
});
test("outer execution selection cannot diverge from the actual outside observer selection",()=>{
 for(const key of ["ownerTokenSha256","daemonPort"]){
  const f=fixture("memory_extraction",true);try{
   const state=JSON.parse(JSON.stringify(f.state)),value=key==="daemonPort"?14003:"f".repeat(64);
   state.receipts[0].selected[key]=value;state.contexts[0].selected[key]=value;
   f.put("native/v9-shell-observation-5.json",{ordinal:5,action:"read",payload:{request:"next",role:"memory_extraction",resultBindings:{parents:["parent"],ambiguous:false}},observation:state},true);
   assert.throws(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),/EXECUTION_RECEIPT_DIFFERS/);
  }finally{f.cleanup();}
 }
});
test('invalid unsealed closure and retained capture failure export only as genuine INCOMPLETE evidence',()=>{
 for(const kind of ['unpaired','capture']){
  const f=fixture('main_chat',true);try{
   (f.execution as any).partial=true;
   const closure=kind==='unpaired'?{schema:'prok-native-shell-closure-v1',valid:false,hostStopped:true,stoppedAt:'2026-12-03T00:00:02Z',
    states:[f.state],errors:['after_without_before'],lifecycleBefore:[],lifecycleAfter:[{bootId:'boot',bindingSha256:'f'.repeat(64),resultSha256:'e'.repeat(64),at:'2026-12-03T00:00:01Z'}],interruptions:[]}:
    {schema:'prok-native-shell-closure-v1',valid:false,captureFailed:true,errors:['PROKBOT_V9_CLOSURE_CAPTURE_FAILED'],evidenceRetained:true,
      nativeStopCompleted:true,retainedGuardDirectory:'/data/prok-shell-guard',retainedRunDirectory:'/owned/private/run',retainedVolumes:['prokb-d-run_host-data']};
   f.put('native/v9-shell-closure.json',closure,true);f.put('failures/terminal.json',{error:'PROKBOT_V9_LIFECYCLE_DIFFERS'});
   assert.doesNotThrow(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent));
   (f.execution as any).partial=false;assert.throws(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),/GUARD_ARCHIVE_DIFFERS/);
   (f.execution as any).partial=true;closure.errors=['invented'];f.put('native/v9-shell-closure.json',closure,true);
   assert.throws(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),/GUARD_ARCHIVE_DIFFERS|LIFECYCLE_DIFFERS/);
  }finally{f.cleanup();}
 }
});
test('bound nonexecuted native rejection requires no execution receipt or context in any role',()=>{
 for(const role of ['main_chat','auto_review','memory_extraction','compaction_summary'])for(const positive of [false,true]){
  const f=fixture(role,positive);try{
   const original=JSON.parse(fs.readFileSync(path.join(f.root,'transport/next.request.json'),'utf8'));
   const history=JSON.parse(original.body.messages[0].content);history.history[1].content='<cursor_untrusted_data_1337 source="Shell">\nRejected: native user declined\n</cursor_untrusted_data_1337>';
   original.body.messages[0].content=JSON.stringify(history);f.put('transport/next.request.json',original);
   if(positive)assert.throws(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent),/GUARD_ARCHIVE_DIFFERS/);
   else assert.doesNotThrow(()=>verifyProkV9GuardArchive(f.root,f.members,f.execution,agent));
  }finally{f.cleanup();}
 }
});
