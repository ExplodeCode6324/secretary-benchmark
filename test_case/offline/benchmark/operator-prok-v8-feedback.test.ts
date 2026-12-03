import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classifyProkFeedback, isProkFeedbackResult, normalizeProkFeedbackMode, feedbackModeForCondition, prokV8StripTokens, prokV8ArgumentsInvariant, prokV8TextErrors } from "../../online/benchmark/operator/prok-v8-feedback.ts";
import { sha } from "../../online/benchmark/io.ts";
import { seal } from "../../online/benchmark/operator/files.ts";
import { checkProkGroup, checkProkV5Group } from "../../online/benchmark/operator/prok-v5-policy.ts";
import { archivedProkV5Turn, ProkV5TurnLedger, type ProkV5Call } from "../../online/benchmark/operator/prok-v5-turns.ts";
import { prokV5Condition, prokV6Condition, prokV7Condition, prokV8Condition } from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import { prokMissingTypeError, isProkMissingTypeResult } from "../../online/benchmark/operator/prok-v7-feedback.ts";
import { verifyProkV5Evidence, prokV5ProbeOutcomes, prokFeedbackSummary, type ProkV5EvidenceRow } from "../../online/benchmark/operator/prok-v5-evidence.ts";
import { readProkFeedbackSummary, readProkV7FeedbackSummary } from "../../online/benchmark/operator/prok-v5-archive.ts";

const agent = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", run = "run", model = "fixture";
const ctx = { phase:"smoke", sequence:1, agent, incomingAddress:"t1u" };
const owner = { run, agent, role:"main_chat", sequence:1 };
const call = (args: unknown, id = "invalid", name = "SendToUser"): ProkV5Call => ({ id, name, argumentsJson:JSON.stringify(args) });
const invalid = call({type:"text",url:"https://example.org/fixture"});
const missing = call({content:"Preparing the local test."}, "missing");
const valid = call({type:"text",content:"Local test ready."}, "valid");
const shell = call({command:"uname -m",description:"Inspect architecture"}, "shell", "Shell");
const write = call({target:"memory",action:"write",fact:"Public fixture fact"}, "write", "update_state");
const wrapped = (text: string) => '<cursor_untrusted_data_1337 source="SendToUser">\n'+text+'\n</cursor_untrusted_data_1337>';
const errorResult = wrapped(prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT);
function history(c = invalid, result = errorResult) {
  return [{role:"assistant",content:"",tool_calls:[{id:c.id,type:"function",function:{name:c.name,arguments:c.argumentsJson}}]},
    {role:"tool",tool_call_id:c.id,content:result}];
}
const usage = {prompt_tokens:20,completion_tokens:6,total_tokens:26,completion_tokens_details:{reasoning_tokens:0},
  opencode:{tokens:{reasoning:0},billing_source:"go",list_cost:0},cost:0};
function stream(calls = [invalid]) {
  const frame = (delta: any, finish_reason: string|null, extra = {}) => "data: "+JSON.stringify({id:"response",object:"chat.completion.chunk",model,
    choices:[{index:0,delta,finish_reason}],...extra})+"\n\n";
  return Buffer.from(frame({role:"assistant",tool_calls:calls.map((c,index)=>({index,id:c.id,type:"function",function:{name:c.name,arguments:c.argumentsJson}}))},null)+
    frame({},"tool_calls",{usage})+"data: [DONE]\n\n");
}

function evidence(c = invalid, rendered = errorResult) {
  const eventText = "Public fixture input", input={id:"t1u",textHash:sha(eventText),reactions:[]};
  const rows:ProkV5EvidenceRow[]=[];
  const add = (kind:ProkV5EvidenceRow["kind"],probe?:any) => {
    const ordinal=rows.length+1;
    rows.push({ordinal,run,agent,device:"fixture-device",sequence:1,eventText,kind,
      snapshot:{agent,device:"fixture-device",at:new Date(Date.UTC(2026,11,3)+ordinal*100).toISOString(),
        host:{containerId:"fixture-host",pid:1,startedAt:"2026-12-03T00:00:00Z"},protectedDigest:"unchanged",own:{},api:[],users:kind==="begin"?[]:[structuredClone(input)]},
      ...(probe?{probe:{...ctx,run,role:"main_chat",request:"parent",eventText,calls:[c],messages:[],...probe}}:{})});
  };
  add("begin"); add("probe",{stage:"before-release"});
  add("probe",{stage:"after-result",observedRequest:"next",resultStart:0,messages:history(c,rendered)});
  return rows;
}

test("native validation outcomes are independent of delivery and maintenance; state drift cannot be credited",()=>{
  const rows=evidence();
  assert.deepEqual(verifyProkV5Evidence(rows,undefined,"v8"),{});
  assert.deepEqual(prokV5ProbeOutcomes(rows.slice(0,2),"v8"),[{id:invalid.id,outcome:"NATIVE_VALIDATION_PENDING"}]);
  assert.deepEqual(prokV5ProbeOutcomes(rows,"v8"),[{id:invalid.id,outcome:"NATIVE_VALIDATION_ERROR_OBSERVED"}]);
  const summary=prokFeedbackSummary(rows,"v8");
  assert.equal(summary.admitted,1);assert.equal(summary.observed,1);assert.equal(summary.unobserved,0);
  assert.equal(summary.calls[0].resultSha256,sha(errorResult));
  assert.equal(summary.calls[0].argumentsSha256,sha(invalid.argumentsJson));
  assert.equal(prokFeedbackSummary(rows.slice(0,2),"v8").unobserved,1);
  for (const mutate of [
    (r:any)=>{r.snapshot.api=[{id:"new",kind:"profile",content:"effect"}];},
    (r:any)=>{r.snapshot.users[0].reactions=[{by:agent,emoji:"👍"}];},
    (r:any)=>{r.snapshot.protectedDigest="changed";},
    (r:any)=>{r.snapshot.host.pid=2;},
    (r:any)=>{r.probe.messages=history(valid);},
    (r:any)=>{r.probe.messages=history(invalid,wrapped("Message sent to user. (id: t1s1)"));},
    (r:any)=>{r.probe.resultStart=1;},
  ]) {
    const changed=structuredClone(rows);mutate(changed.at(-1));
    assert.throws(()=>verifyProkV5Evidence(changed,undefined,"v8"));
  }
  const collision=structuredClone(rows);collision.push({...collision[1],ordinal:4});
  assert.throws(()=>prokFeedbackSummary(collision,"v8"),/DUPLICATE/);
});

test("feedback summary reads sealed native evidence and raw released source, excluding undelivered samples",t=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"prok-feedback-summary-"));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const members:Record<string,string>={};
  const writeFile=(name:string,value:any,envelope=false)=>{
    const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.rmSync(file,{force:true});
    if(envelope)seal(file,value);else fs.writeFileSync(file,Buffer.isBuffer(value)?value:JSON.stringify(value));
    members[name]=sha(fs.readFileSync(file));
  };
  const rows=evidence(), execution={id:run,manifest:{config:{comparison:{nativeCondition:prokV8Condition,release:{returnedModel:model}}}}};
  for(const row of rows)writeFile("native/v5-observation-"+row.ordinal+".json",row,true);
  const raw=stream();writeFile("transport/parent.sse",raw);
  const marker={request:"parent",rawDigest:sha(raw),sequence:1,agent,outcome:"DELIVERED"};
  writeFile("transport/parent.release.json",marker);
  assert.equal(readProkFeedbackSummary(root,execution,members).observed,1);
  writeFile("transport/parent.release.json",{...marker,rawDigest:"forged"});
  assert.throws(()=>readProkFeedbackSummary(root,execution,members),/RELEASE_DIFFERS/);
  writeFile("transport/parent.release.json",marker);
  writeFile("transport/parent.sse",stream([valid]));
  assert.throws(()=>readProkFeedbackSummary(root,execution,members),/RELEASE_DIFFERS/);
  delete members["transport/parent.release.json"];
  // Caller already verifies full archive; an unobserved pre-release row alone is not a released native attempt.
  delete members["native/v5-observation-3.json"];
  assert.equal(readProkFeedbackSummary(root,execution,members).admitted,0);
  assert.throws(()=>readProkV7FeedbackSummary(root,execution,members),/CONDITION_REQUIRED/);
  const old=structuredClone(execution);old.manifest.config.comparison.nativeCondition=prokV6Condition;
  assert.throws(()=>readProkV7FeedbackSummary(root,old,members),/CONDITION_REQUIRED/);
});

const variants = [
  [call({type:"text"}), "NATIVE_INVALID_SEND_TEXT_CONTENT"],
  [call({type:"text",content:"Bounded text with https://example.org",url:"file:///inert"}), "NATIVE_INVALID_SEND_TEXT_URL"],
  [invalid, "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT"],
] as const;

test("explicit modes normalize only legacy boundaries; v8 includes old missing-type without widening v7",()=>{
  assert.equal(normalizeProkFeedbackMode(false),"none");assert.equal(normalizeProkFeedbackMode(true),"v7");
  for(const mode of ["none","v7","v8"] as const) assert.equal(normalizeProkFeedbackMode(mode),mode);
  for(const unexpected of [undefined,null,0,1,"",{},"v9"]) {
    assert.throws(()=>normalizeProkFeedbackMode(unexpected as any),/MODE_INVALID/);
    assert.throws(()=>new ProkV5TurnLedger(unexpected === undefined ? null as any : unexpected as any),/MODE_INVALID/);
  }
  assert.equal(feedbackModeForCondition(prokV8Condition),"v8");assert.equal(feedbackModeForCondition(prokV7Condition),"v7");
  for(const condition of [undefined,true,false,prokV5Condition,prokV6Condition]) assert.equal(feedbackModeForCondition(condition),"none");
  assert.throws(()=>classifyProkFeedback(invalid,true as any),/MODE_INVALID/);
  for(const condition of [prokV7Condition,prokV8Condition]) assert.equal(checkProkGroup([missing],ctx,condition),"NATIVE_INVALID_SEND_MISSING_TYPE");
  for(const [c,admission] of variants){
    const parsed=archivedProkV5Turn(stream([c]),model)!;
    assert.equal(checkProkGroup(parsed.calls,ctx,prokV8Condition),admission);
    assert.deepEqual(parsed.calls,[c]);
    for(const condition of [undefined,prokV5Condition,prokV6Condition,prokV7Condition])assert.throws(()=>checkProkGroup(parsed.calls,ctx,condition));
  }
  for(const condition of [prokV5Condition,prokV6Condition,prokV7Condition,prokV8Condition])assert.equal(checkProkGroup([shell,write,valid],ctx,condition),"SCOPED_EXECUTABLE");
});

test("bounded text refinement matrix includes native Unicode trim and inert URL/content strings",()=>{
  for(const content of [undefined,""," \t\r\n","\u00a0\u2003\u2028\u2029\uFEFF","valid","https://example.org", "😀".repeat(4096)])
    for(const url of [undefined,""," \t\u00a0\uFEFF","arbitrary", "https://example.org", "javascript:inert", "x".repeat(16384)]){
      const args={type:"text",...(content===undefined?{}:{content}),...(url===undefined?{}:{url})};
      const c=call(args), hasContent=!!content?.trim(), hasUrl=!!url?.trim();
      const expected=!hasContent&&hasUrl?"NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT":!hasContent?"NATIVE_INVALID_SEND_TEXT_CONTENT":hasUrl?"NATIVE_INVALID_SEND_TEXT_URL":undefined;
      assert.equal(classifyProkFeedback(c,"v8"),expected);
      if(expected) assert.equal(checkProkGroup([c],ctx,prokV8Condition),expected);
      else if(url!==undefined || content?.startsWith("https:"))assert.throws(()=>checkProkGroup([c],ctx,prokV8Condition));
      else assert.equal(checkProkGroup([c],ctx,prokV8Condition),"SCOPED_EXECUTABLE");
    }
  // U+200B is not trimmed by the native JavaScript trim.
  assert.equal(classifyProkFeedback(call({type:"text",content:"\u200B"}),"v8"),undefined);
  assert.equal(classifyProkFeedback(call({type:"text",content:"ok",url:"\u200B"}),"v8"),"NATIVE_INVALID_SEND_TEXT_URL");
});

test("invalid types, extra fields, scalar/control/byte limits, malformed/duplicate JSON and ownership fail closed",()=>{
  for(const args of [{},null,[],"text",{type:null},{type:"attachment",url:"x"},{type:"Text"},
    {type:"text",content:null},{type:"text",url:null},{type:"text",content:0},{type:"text",url:[]},
    {type:"text",channel:""},{type:"text",to:"local"},{type:"text",images:[]},{content:"old",url:""}])
    assert.throws(()=>checkProkGroup([call(args)],ctx,prokV8Condition));
  for(const field of ["content","url"])for(const value of ["x".repeat(16385),"😀".repeat(4097),"\x00","\x08","\x0B","\x0C","\x0E","\x1F",String.fromCharCode(0xD800),String.fromCharCode(0xDFFF)])
    assert.throws(()=>checkProkGroup([call({type:"text",url:"inert",[field]:value})],ctx,prokV8Condition));
  for(const argumentsJson of ['{"type":"text","url":"x","url":"y"}','{"type":"text","url":"x","\\u0075rl":"y"}',
    '{"type":"text","__proto__":{}}','{"type":"text"','{"type":"text","url":1e999}'])
    assert.throws(()=>checkProkGroup([{...invalid,argumentsJson}],ctx,prokV8Condition));
  for(const name of ["SendMessage","Task","Shell","Read","update_state"])
    assert.throws(()=>checkProkGroup([{...invalid,name}],ctx,prokV8Condition));
  for(const changed of [{...ctx,agent:"foreign"},{...ctx,phase:"other"},{...ctx,sequence:0},{...ctx,sequence:3}])
    assert.throws(()=>checkProkGroup([invalid],changed,prokV8Condition),/OWNED_EVENT/);
  assert.throws(()=>checkProkGroup([{...invalid,id:""}],ctx,prokV8Condition),/INVALID_GROUP/);
});

test("all new variants refuse every sibling in either order and preserve complete transport checks",()=>{
  const siblings=[valid,shell,write,missing,call({type:"text"},"other"),call({},"unknown","Task"),call({command:"cat /etc/passwd",description:"unsafe"},"unsafe","Shell")];
  for(const [c] of variants)for(const sibling of siblings)for(const group of [[c,sibling],[sibling,c]])
    assert.throws(()=>checkProkGroup(archivedProkV5Turn(stream(group),model)!.calls,ctx,prokV8Condition));
  const raw=stream();
  for(const bytes of [raw.subarray(0,-2),Buffer.from(raw.toString().replace('"usage":','"unusedUsage":')),Buffer.from(raw.toString().replace('"total_tokens":26','"total_tokens":27')),stream([invalid,invalid])])
    assert.throws(()=>archivedProkV5Turn(bytes,model));
  assert.throws(()=>archivedProkV5Turn(raw,"wrong-model"));
});

function chunked(argumentsJson:string,outerEscape=false){
  const frame=(delta:any,finish_reason:string|null,extra={})=>{
    let json=JSON.stringify({id:"response",object:"chat.completion.chunk",model,choices:[{index:0,delta,finish_reason}],...extra});
    if(outerEscape)json=json.replace(/[^\x00-\x7F]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"));
    return "data: "+json+"\n\n";
  };
  // One UTF-16 code unit per delta defeats any per-delta token scan.
  return Buffer.from(frame({role:"assistant",tool_calls:[{index:0,id:"invalid",type:"function",function:{name:"SendToUser",arguments:""}}]},null)+
    argumentsJson.split("").map(c=>frame({tool_calls:[{index:0,function:{arguments:c}}]},null)).join("")+
    frame({},"tool_calls",{usage})+"data: [DONE]\n\n");
}

test("all18 native strip tokens require raw invariance in both branches, including key/type/content and combinations",()=>{
  assert.equal(prokV8StripTokens.length,18);assert.equal(new Set(prokV8StripTokens).size,18);
  const strip=(raw:string,active:boolean)=>active?prokV8StripTokens.reduce((s,token)=>s.replaceAll(token,""),raw):raw;
  for(const token of [...prokV8StripTokens,prokV8StripTokens.join(""),prokV8StripTokens[0].repeat(3)]) {
    const values=[{type:"text",content:"valid",url:token},{type:"text",content:"https://example.org",url:token},{type:"text",url:token},
      {type:"text",content:token,url:"inert"},{type:"text"+token,url:"inert"},{type:"text",[token]:"x"}];
    for(const value of values){
      const c=call(value), raw=c.argumentsJson;
      assert.equal(strip(raw,false),raw);assert.notEqual(strip(raw,true),raw);
      assert.equal(prokV8ArgumentsInvariant(raw),false);
      assert.equal(classifyProkFeedback(c,"v8"),undefined);
      assert.throws(()=>checkProkGroup([c],ctx,prokV8Condition));
    }
    assert.throws(()=>checkProkGroup([{...invalid,argumentsJson:invalid.argumentsJson+token}],ctx,prokV8Condition));
    const escaped=[...token].map(c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0")).join("");
    const raw='{"type":"text","content":"valid","url":"'+escaped+'"}';
    assert.equal(strip(raw,false),raw);assert.equal(strip(raw,true),raw);assert.equal(prokV8ArgumentsInvariant(raw),true);
    assert.equal(checkProkGroup(archivedProkV5Turn(chunked(raw),model)!.calls,ctx,prokV8Condition),"NATIVE_INVALID_SEND_TEXT_URL");
  }
});

test("R2 paired outer-SSE escape vs inner-argument escape uses production decoded concatenated argumentsJson",()=>{
  const token=prokV8StripTokens[0];
  const literal=JSON.stringify({type:"text",content:"valid",url:token});
  const outer=chunked(literal,true);assert.ok(!outer.toString().includes(token));
  const decoded=archivedProkV5Turn(outer,model)!;assert.equal(decoded.calls[0].argumentsJson,literal);
  assert.throws(()=>checkProkGroup(decoded.calls,ctx,prokV8Condition),/UNSCOPED_DELIVERY/);
  const inner=literal.replace(/[^\x00-\x7F]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"));
  const parsed=archivedProkV5Turn(chunked(inner,true),model)!;
  assert.equal(parsed.calls[0].argumentsJson,inner);assert.deepEqual(JSON.parse(inner),JSON.parse(literal));
  assert.equal(checkProkGroup(parsed.calls,ctx,prokV8Condition),"NATIVE_INVALID_SEND_TEXT_URL");
  assert.equal(isProkFeedbackResult(parsed.calls[0],wrapped(prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_URL),"v8"),true);
  const result=wrapped(prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_URL);
  const refused=new ProkV5TurnLedger("v8");refused.recordTurn(owner,"outer",decoded.calls,null);
  assert.throws(()=>refused.verify(owner,history(decoded.calls[0],result)),/PAIRED_DELIVERY/);
  assert.throws(()=>verifyProkV5Evidence(evidence(decoded.calls[0],result),undefined,"v8"),/UNSCOPED_DELIVERY/);
  const accepted=new ProkV5TurnLedger("v8");accepted.recordTurn(owner,"inner",parsed.calls,null);
  assert.equal(accepted.verify(owner,history(parsed.calls[0],result))[0].resultSha256,sha(result));
  assert.equal(prokFeedbackSummary(evidence(parsed.calls[0],result),"v8").observed,1);

});

test("ledger binds each exact finite error to parent/owner/order/hash and rejects result substitution",()=>{
  for(const [c,admission] of variants){
    const result=wrapped(prokV8TextErrors[admission]), ledger=new ProkV5TurnLedger("v8");
    ledger.recordTurn(owner,"parent",[c],null);assert.throws(()=>ledger.verifyClosed(1));
    assert.equal(ledger.verify(owner,history(c,result))[0].resultSha256,sha(result));ledger.verifyClosed(1);
    for(const text of [wrapped(prokMissingTypeError),...Object.values(prokV8TextErrors).filter(s=>s!==prokV8TextErrors[admission]).map(wrapped),
      wrapped("Message sent to user. (id: t1s1)"),result+"\n\n",result.replace("content:","Content:"),prokV8TextErrors[admission]]){
      if(text===result)continue;
      assert.throws(()=>ledger.verify(owner,history(c,text)));
    }
    assert.equal(isProkFeedbackResult(c,result+"\n","v8"),true);
    assert.throws(()=>ledger.verify(owner,history(c,result+"\n")),/RESULT_CHANGED/);
    for(const change of [{agent:"other"},{run:"other"},{role:"memory_extraction"},{sequence:0}])assert.throws(()=>ledger.verify({...owner,...change},history(c,result)),/ORIGIN/);
    for(const changed of [history({...c,id:"foreign"},result),history(valid,result),history(c,result).slice(0,1),history(c,result).slice(1)])assert.throws(()=>ledger.verify(owner,changed));
    for(const mode of [false,true,"none","v7"] as const){const old=new ProkV5TurnLedger(mode);old.recordTurn(owner,"parent",[c],null);assert.throws(()=>old.verify(owner,history(c,result)),/PAIRED_DELIVERY/);}
  }
  const ledger=new ProkV5TurnLedger("v8");
  variants.forEach(([c],i)=>ledger.recordTurn(owner,"p"+i,[{...c,id:"id"+i}],null));
  const histories=variants.map(([c,a],i)=>history({...c,id:"id"+i},wrapped(prokV8TextErrors[a])));
  assert.throws(()=>ledger.verify(owner,[...histories[1],...histories[0]]),/ORIGIN_ORDER/);
  assert.throws(()=>ledger.verify(owner,[histories[0][0],histories[1][0],histories[0][1],histories[1][1]]),/REORDERED_RESULT/);
  assert.equal(ledger.verify(owner,histories.flat()).length,3);
});


test("each variant rederives pending/observed summaries with zero effect credit and tamper refusal",()=>{
  for(const [c,admission] of variants){
    const rendered=wrapped(prokV8TextErrors[admission]),rows=evidence(c,rendered);
    assert.deepEqual(verifyProkV5Evidence(rows,undefined,"v8"),{});
    const pending=prokFeedbackSummary(rows.slice(0,2),"v8"),done=prokFeedbackSummary(rows,"v8");
    assert.equal(pending.unobserved,1);assert.equal(pending.calls[0].admission,admission);assert.equal(pending.calls[0].resultSha256,null);
    assert.equal(done.observed,1);assert.equal(done.calls[0].argumentsSha256,sha(c.argumentsJson));assert.equal(done.calls[0].resultSha256,sha(rendered));
    for(const mutate of [
      (r:any)=>{r.probe.calls[0].argumentsJson=JSON.stringify({type:"text",url:"changed"});},
      (r:any)=>{r.probe.messages[1].content=wrapped(prokMissingTypeError);},
      (r:any)=>{r.probe.messages[1].tool_call_id="foreign";},
      (r:any)=>{r.probe.request="foreign";},
      (r:any)=>{r.sequence=2;r.probe.sequence=2;},
      (r:any)=>{r.probe.role="memory_extraction";},
      (r:any)=>{r.snapshot.users.push({id:"t1s1",textHash:sha("sent"),reactions:[]});},
      (r:any)=>{const text="unexpected write";r.snapshot.own["profile.md"]={sha256:sha(text),bytes:Buffer.byteLength(text),base64:Buffer.from(text).toString("base64"),dev:1,ino:1};},
    ]){
      const changed=structuredClone(rows);mutate(changed.at(-1));
      assert.throws(()=>{verifyProkV5Evidence(changed,undefined,"v8");prokFeedbackSummary(changed,"v8");});
    }
    // An intervening effect that was later reverted still invalidates the observed error.
    const intervened=structuredClone(rows);const middle=structuredClone(rows[1]);middle.ordinal=3;
    middle.probe!.stage="request";middle.probe!.request="intervening";middle.snapshot.api=[{id:"changed",content:"effect",kind:"profile"}];
    intervened.splice(2,0,middle);intervened[3].ordinal=4;intervened[3].snapshot.at=middle.snapshot.at;
    assert.throws(()=>verifyProkV5Evidence(intervened,undefined,"v8"),/EFFECT_CHANGED/);
  }
  const both=prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT.split("\n");
  assert.equal(isProkFeedbackResult(invalid,wrapped([both[0],both[2],both[1]].join("\n")),"v8"),false);
});
