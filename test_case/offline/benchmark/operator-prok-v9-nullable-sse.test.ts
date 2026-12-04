import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { archivedProkV5Turn } from "../../online/benchmark/operator/prok-v5-turns.ts";
import { prokV9SseDeltaMode, prokV9SseResponseIdMode } from "../../online/benchmark/operator/prok-v9-shell.ts";
import { prokV9Condition, prokV8Condition, prokV7Condition, prokV6Condition, prokV5Condition } from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import { streamDeepSeek } from "../../online/benchmark/operator/deepseek.ts";
import { verifyProkV5Archive, readProkFeedbackSummary } from "../../online/benchmark/operator/prok-v5-archive.ts";
import { checkProkGroup, prokV5IncomingAddress } from "../../online/benchmark/operator/prok-v5-policy.ts";
import { sha } from "../../online/benchmark/io.ts";
import { seal } from "../../online/benchmark/operator/files.ts";
import { bound } from "../../online/benchmark/operator/files.ts";
import { historicalProkV9_342, isHistoricalProkV9PolicyManifest, isFrozenProkV9PolicyManifest } from "../../online/benchmark/operator/bundle.ts";
import historical342 from "./fixtures/prok-v9-342-policy-manifest.json" with { type:"json" };
import currentPolicy from "../../online/benchmark/operator/prok-v9-shell.json" with { type:"json" };

const model="fixture", request="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", agent="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const usage={prompt_tokens:20,completion_tokens:3,total_tokens:23,completion_tokens_details:{reasoning_tokens:0},opencode:{tokens:{reasoning:0},billing_source:"go",list_cost:0.01},cost:0};
const call={id:"call",name:"SendToUser",argumentsJson:JSON.stringify({type:"text",content:"fixture"})};
const manifest=(condition:unknown=prokV9Condition, mode:unknown="nullable-placeholders-v1")=>({config:{comparison:{nativeCondition:condition}},nativeV9ShellPolicy:{sseDeltaMode:mode,sseResponseIdMode:"empty-outer-stable-inner-v1"}});
function frames(delta:any={role:null,reasoning_content:null,tool_calls:null}, tool=call) {
  const frame=(delta:any,finish_reason:string|null=null)=>({id:"response",object:"chat.completion.chunk",model,choices:[{index:0,delta,finish_reason}]});
  return [frame(delta),frame({tool_calls:[{index:0,id:tool.id,type:"function",function:{name:tool.name,arguments:tool.argumentsJson}}]},"tool_calls"),
    {id:"response",object:"chat.completion.chunk",model,choices:[],usage}];
}
const sse=(rows:any[])=>Buffer.from(rows.map(x=>"data: "+JSON.stringify(x)+"\n\n").join("")+"data: [DONE]\n\n");
const decode=(raw:Buffer,m:any=manifest())=>archivedProkV5Turn(raw,model,prokV9SseDeltaMode(m),prokV9SseResponseIdMode(m));
function envelope(tool=call):any[] {
  const original=frames(undefined,tool);
  return [{...original[0],id:"outer",created:123,choices:[{index:0,delta:{role:"assistant",content:"",reasoning_content:null,tool_calls:null},finish_reason:null}]},
    ...original.slice(0,-1).map(x=>({...x,id:"inner",created:123})),{...original.at(-1),id:"outer",created:123}];
}

test("historical v9 archive policy compatibility binds the exact producer, implementation, policy and runtime digest",()=>{
  assert.equal(bound(historical342.implementation),historicalProkV9_342.implementationBound);
  assert.equal(bound(historical342.nativeV9ShellPolicy),historicalProkV9_342.shellPolicySha256);
  assert.equal(isHistoricalProkV9PolicyManifest(historical342),true);assert.equal(isFrozenProkV9PolicyManifest(historical342),true);
  assert.equal(prokV9SseDeltaMode(historical342),"strict-v1");assert.equal(prokV9SseResponseIdMode(historical342),"single-id-v1");
  assert.throws(()=>decode(sse(envelope()),historical342),/REASONING_TYPE/);
  for(const mutate of [
    (m:any)=>{m.source="a".repeat(40);},(m:any)=>{m.config.comparison.nativeCondition=prokV8Condition;},
    (m:any)=>{m.implementation["bundle.ts"]="0".repeat(64);},(m:any)=>{m.implementation.extra="0".repeat(64);},
    (m:any)=>{delete m.implementation["deepseek.ts"];},(m:any)=>{m.nativeV9ShellPolicy.grammar.paths="any path";},
    (m:any)=>{m.nativeV9ShellPolicy.sseDeltaMode="nullable-placeholders-v1";},
    (m:any)=>{m.nativeV9ShellPolicy.sseResponseIdMode="empty-outer-stable-inner-v1";},
    (m:any)=>{m.nativeV9ShellPolicy=currentPolicy;},
    (m:any)=>{m.nativeV9ShellPolicy=currentPolicy;m.implementation["prok-v9-shell.json"]=bound(currentPolicy);m.nativeRuntime.shellGuard.policySha256=bound(currentPolicy);},
    (m:any)=>{m.nativeRuntime.shellGuard.policySha256="0".repeat(64);},
    (m:any)=>{m.nativeV9ShellPolicy.grammar.paths="tamper";m.implementation["prok-v9-shell.json"]=bound(m.nativeV9ShellPolicy);m.nativeRuntime.shellGuard.policySha256=bound(m.nativeV9ShellPolicy);},
  ]){const m=structuredClone(historical342);mutate(m);assert.equal(isFrozenProkV9PolicyManifest(m),false);}
  const current={...manifest(),nativeV9ShellPolicy:currentPolicy,implementation:{"prok-v9-shell.json":bound(currentPolicy)},nativeRuntime:{shellGuard:{policySha256:bound(currentPolicy)}}};
  assert.equal(isFrozenProkV9PolicyManifest(current),true);
  current.implementation["prok-v9-shell.json"]="0".repeat(64);assert.equal(isFrozenProkV9PolicyManifest(current),false);
});

test("nullable SSE mode is explicit frozen v9 policy; historical v9 and every legacy condition remain strict",()=>{
  const raw=sse(frames());assert.deepEqual(decode(raw),{calls:[call],reasoning:null,content:"",usage});
  for(const condition of [undefined,prokV5Condition,prokV6Condition,prokV7Condition,prokV8Condition]) {
    const m={...manifest(),config:{comparison:{nativeCondition:condition}}};assert.equal(prokV9SseDeltaMode(m),"strict-v1");assert.throws(()=>decode(raw,m));
  }
  for(const policy of [{},{sseDeltaMode:"strict-v1"}])assert.throws(()=>decode(raw,{...manifest(),nativeV9ShellPolicy:policy}));
  assert.throws(()=>decode(raw,manifest(prokV9Condition,"unknown")),/SSE_DELTA_MODE/);
  assert.throws(()=>decode(raw,manifest(prokV9Condition,null)),/SSE_DELTA_MODE/);
  assert.throws(()=>archivedProkV5Turn(raw,model));
});

test("two-ID opt-in admits only an empty outer header, stable inner stream and terminal outer usage",()=>{
  const original=envelope(),raw=sse(original);assert.deepEqual(decode(raw)?.calls,[call]);
  const old={...manifest(),nativeV9ShellPolicy:{sseDeltaMode:"nullable-placeholders-v1"}};
  assert.throws(()=>decode(raw,old),/STREAM_IDENTITY_OR_SHAPE/);
  for(const condition of [prokV5Condition,prokV6Condition,prokV7Condition,prokV8Condition])
    assert.equal(prokV9SseResponseIdMode(manifest(condition)),"single-id-v1");
  for(const value of [null,"unknown",{},[]])assert.throws(()=>prokV9SseResponseIdMode({...manifest(),nativeV9ShellPolicy:{sseResponseIdMode:value}}),/RESPONSE_ID_MODE/);
  const reject=(change:(rows:any[])=>void)=>{const rows=structuredClone(original);change(rows);assert.throws(()=>decode(sse(rows)));};
  reject(r=>{r[1].model="wrong";});reject(r=>{r[1].created++;});reject(r=>{r[2].created++;});reject(r=>{r[3].created++;});
  reject(r=>{delete r[0].created;});reject(r=>{r[0].choices[0].delta.content="outer content";});
  reject(r=>{r[0].choices[0].delta.reasoning_content="outer thought";});
  reject(r=>{r[0].choices[0].delta.tool_calls=r[2].choices[0].delta.tool_calls;});
  reject(r=>{r[2].id="third";});reject(r=>{r[3].id="third";});reject(r=>{r[2].id="outer";});
  reject(r=>{r[3].id="inner";});reject(r=>{r.splice(1,0,structuredClone(r[0]));});
  reject(r=>{r.push(structuredClone(r[3]));});reject(r=>{r[1].usage=usage;});
  reject(r=>{r[3].choices=[{index:0,delta:{content:"outer text"},finish_reason:null}];});
  reject(r=>{r[3].usage={...usage,total_tokens:99};});
  reject(r=>{r.splice(1,0,{...r[1],id:"third"});});
});

test("only null placeholders gain compatibility; invalid types, malformed groups and zero-proof contradictions still reject",()=>{
  for(const field of ["role","reasoning_content","tool_calls"]) {
    assert.doesNotThrow(()=>decode(sse(frames({[field]:null}))));
    for(const value of [{},[],0,false])assert.throws(()=>decode(sse(frames({[field]:value}))),field+JSON.stringify(value));
  }
  assert.throws(()=>decode(sse(frames({role:"user"}))));
  assert.throws(()=>decode(sse(frames({tool_calls:"wrong"}))));
  assert.throws(()=>decode(sse(frames({reasoning_content:""}))),/ZERO_REASONING_UNPROVEN/);
  const rows=frames();rows[2]={...rows[2],usage:{...usage,completion_tokens_details:{reasoning_tokens:1}}};
  assert.throws(()=>decode(sse(rows)),/ZERO_REASONING_UNPROVEN/);
  const positive=frames({reasoning_content:"real reasoning"});assert.equal(decode(sse(positive))?.reasoning,"real reasoning");
  const raw=sse(frames());assert.throws(()=>decode(raw.subarray(0,-1)),/STREAM_TRUNCATED/);
  assert.throws(()=>decode(Buffer.from(raw.toString().replace('"role":null','"role":null,"role":null'))),/DUPLICATE/);
});

test("production held stream consumes frozen mode and preserves raw bytes without early release",async t=>{
  const raw=sse(envelope());const original=globalThis.fetch;
  globalThis.fetch=async()=>new Response(raw,{headers:{"content-type":"text/event-stream"}});
  t.after(()=>{globalThis.fetch=original;});
  for(const mode of ["strict-v1","nullable-placeholders-v1"] as const){
    const forwarded:Buffer[]=[];
    const out=await streamDeepSeek({url:"http://offline.invalid",wire:Buffer.from("{}"),signal:new AbortController().signal,
      returnModel:model,observeIdentity(){},preserveResponse:true,holdAll:true,groupedMain:true,verifiedZero:true,sseDeltaMode:mode,
      sseResponseIdMode:prokV9SseResponseIdMode(manifest()),
      async forward(raw){forwarded.push(raw);}});
    assert.deepEqual(out.raw,raw);assert.equal(out.rawComplete,true);assert.equal(forwarded.length,0);
    if(mode==="strict-v1")assert.equal(out.hold,"PROKBOT_V5_REASONING_TYPE");
    else {assert.equal(out.hold,null);assert.equal(out.confirmedZero,true);assert.deepEqual([...out.calls.values()],[call]);}
  }
});

test("archive group reconstruction and inherited feedback reader use the frozen v9 nullable mode",t=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"v9-nullable-"));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const members:Record<string,string>={};
  const put=(name:string,value:any,sealed=false)=>{const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});
    if(sealed)seal(file,value);else fs.writeFileSync(file,Buffer.isBuffer(value)?value:JSON.stringify(value));members[name]=sha(fs.readFileSync(file));};
  const raw=sse(envelope()),stem="transport/"+request,body={model,messages:[{role:"user",content:"fixture"}]};
  const probe={role:"main_chat",request,phase:"smoke",run:"run",agent,sequence:1,eventText:"fixture",calls:[call],messages:body.messages,stage:"before-release"};
  put(stem+".wire",body);put(stem+".native-wire",body);put(stem+".sse",raw);
  put(stem+".request.json",{kind:"workload",role:"main_chat",sequence:1,reservationOrdinal:1,nativeTurnReceipts:[],body});
  put(stem+".response.json",{id:request,role:"main_chat",sequence:1,hold:null,disposition:"SETTLED",finishReason:"tool_calls",rawDigest:sha(raw),usage,
    reasoningEvidence:"VERIFIED_ABSENT",v5Group:{request,calls:[call],admission:checkProkGroup([call],{phase:"smoke",sequence:1,agent},prokV9Condition),before:{ordinal:1,outcomes:[]}}});
  put("native/v5-observation-1.json",{ordinal:1,sequence:1,kind:"probe",run:"run",agent,eventText:"fixture",probe},true);
  const execution:any={id:"run",partial:true,events:[],manifest:{...manifest(),nativeRuntime:{memoryObserver:{}},suite:{timeline:[{text:"fixture"}]},
    config:{comparison:{nativeCondition:prokV9Condition,phase:"smoke",roles:{main_chat:{allocations:[3]}},release:{returnedModel:model}}}}};
  const audit=()=>verifyProkV5Archive(root,members,execution,agent,{scope:checkProkGroup,address:prokV5IncomingAddress,native:()=>({}),outcomes:()=>[]});
  assert.doesNotThrow(audit);delete execution.manifest.nativeV9ShellPolicy.sseDeltaMode;assert.throws(audit,/REASONING_TYPE/);
  execution.manifest.nativeV9ShellPolicy.sseDeltaMode="nullable-placeholders-v1";
  delete execution.manifest.nativeV9ShellPolicy.sseResponseIdMode;assert.throws(audit,/STREAM_IDENTITY_OR_SHAPE/);
  execution.manifest.nativeV9ShellPolicy.sseResponseIdMode="empty-outer-stable-inner-v1";
  // Exercise the second raw decoder with an actual inherited feedback admission.
  const invalid={...call,argumentsJson:JSON.stringify({type:"text"})},feedbackRaw=sse(envelope(invalid));
  put(stem+".sse",feedbackRaw);put(stem+".release.json",{request,sequence:1,agent,outcome:"DELIVERED",rawDigest:sha(feedbackRaw)});
  fs.rmSync(path.join(root,"native/v5-observation-1.json"));
  put("native/v5-observation-1.json",{ordinal:1,sequence:1,kind:"probe",run:"run",agent,eventText:"fixture",probe:{...probe,calls:[invalid]}},true);
  assert.doesNotThrow(()=>readProkFeedbackSummary(root,execution,members));
  delete execution.manifest.nativeV9ShellPolicy.sseResponseIdMode;assert.throws(()=>readProkFeedbackSummary(root,execution,members),/STREAM_IDENTITY_OR_SHAPE/);
  execution.manifest.nativeV9ShellPolicy.sseResponseIdMode="empty-outer-stable-inner-v1";
  delete execution.manifest.nativeV9ShellPolicy.sseDeltaMode;assert.throws(()=>readProkFeedbackSummary(root,execution,members),/REASONING_TYPE/);
});
