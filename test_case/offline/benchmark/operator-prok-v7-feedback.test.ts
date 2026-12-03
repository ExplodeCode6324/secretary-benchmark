import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sha } from "../../online/benchmark/io.ts";
import { seal } from "../../online/benchmark/operator/files.ts";
import { checkProkGroup, checkProkV5Group } from "../../online/benchmark/operator/prok-v5-policy.ts";
import { archivedProkV5Turn, ProkV5TurnLedger, type ProkV5Call } from "../../online/benchmark/operator/prok-v5-turns.ts";
import { prokV5Condition, prokV6Condition, prokV7Condition } from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import { prokMissingTypeError, isProkMissingTypeResult } from "../../online/benchmark/operator/prok-v7-feedback.ts";
import { verifyProkV5Evidence, prokV5ProbeOutcomes, prokV7FeedbackSummary, type ProkV5EvidenceRow } from "../../online/benchmark/operator/prok-v5-evidence.ts";
import { readProkV7FeedbackSummary } from "../../online/benchmark/operator/prok-v5-archive.ts";

const agent = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", run = "run", model = "fixture";
const ctx = { phase:"smoke", sequence:1, agent, incomingAddress:"t1u" };
const owner = { run, agent, role:"main_chat", sequence:1 };
const call = (args: unknown, id = "invalid", name = "SendToUser"): ProkV5Call => ({ id, name, argumentsJson:JSON.stringify(args) });
const invalid = call({content:"Preparing the local test."});
const valid = call({type:"text",content:"Local test ready."}, "valid");
const shell = call({command:"uname -m",description:"Inspect architecture"}, "shell", "Shell");
const write = call({target:"memory",action:"write",fact:"Public fixture fact"}, "write", "update_state");
const wrapped = (text: string) => '<cursor_untrusted_data_1337 source="SendToUser">\n'+text+'\n</cursor_untrusted_data_1337>';
const errorResult = wrapped(prokMissingTypeError);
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

test("v7 alone admits the exact missing-type singleton; legacy admission and valid groups retain behavior",()=>{
  const raw = stream(), parsed = archivedProkV5Turn(raw,model)!;
  assert.equal(checkProkGroup(parsed.calls,ctx,prokV7Condition),"NATIVE_INVALID_SEND_MISSING_TYPE");
  assert.deepEqual(parsed.calls,[invalid]);
  for (const condition of [undefined,"unknown",prokV5Condition,prokV6Condition])
    assert.throws(()=>checkProkGroup(parsed.calls,ctx,condition),/PROKBOT_V5_UNSCOPED_DELIVERY/);
  assert.throws(()=>checkProkV5Group(parsed.calls,ctx),/PROKBOT_V5_UNSCOPED_DELIVERY/);
  for (const condition of [prokV5Condition,prokV6Condition,prokV7Condition])
    assert.equal(checkProkGroup([shell,write,valid],ctx,condition),"SCOPED_EXECUTABLE");
  for (const changed of [{...ctx,agent:"foreign"},{...ctx,phase:"other"},{...ctx,sequence:0},{...ctx,sequence:3}])
    assert.throws(()=>checkProkGroup([invalid],changed,prokV7Condition),/OWNED_EVENT/);
  assert.throws(()=>checkProkGroup([{...invalid,id:""}],ctx,prokV7Condition),/INVALID_GROUP/);
});

test("v7 does not infer arbitrary native-invalid cases, defaults, stripping, coercion, or scoped-valid effects",()=>{
  for (const args of [{},{type:null,content:"local"},{type:"",content:"local"},{type:"noop",content:"local"},
    {content:1},{content:null},{content:[]},{content:" "},{content:"x",dry_run:true},{content:"x",channel:""},
    {content:"x",to:"local"},{content:"x",images:[]},{content:"x",type:"text",dry_run:true},
    {type:"attachment",url:"file:///tmp/x"},["local"],"local",null])
    assert.throws(()=>checkProkGroup([call(args)],ctx,prokV7Condition));
  for (const content of ["https://example.org","[x](file:///tmp/x)","<img src=x>","x".repeat(16385),"\u0001",String.fromCharCode(0xd800)])
    assert.throws(()=>checkProkGroup([call({content})],ctx,prokV7Condition));
  for (const name of ["SendMessage","Task","unknown","Shell","Read","update_state"])
    assert.throws(()=>checkProkGroup([call({content:"local"},"id",name)],ctx,prokV7Condition));
  for (const argumentsJson of ['{"content":"x","content":"y"}','{"content":"x","\\u0063ontent":"y"}',
    '{"content":"x","__proto__":{}}','{"content":"x"', '{"content":"x","type":1e999}'])
    assert.throws(()=>checkProkGroup([{...invalid,argumentsJson}],ctx,prokV7Condition));
  // No reserialization or repaired type: even legal escaped spelling is retained in the source call.
  const escaped = {...invalid,argumentsJson:'{ "content" : "caf\\u00e9" }'};
  assert.equal(checkProkGroup([escaped],ctx,prokV7Condition),"NATIVE_INVALID_SEND_MISSING_TYPE");
  assert.equal(escaped.argumentsJson,'{ "content" : "caf\\u00e9" }');
});

test("every invalid/valid or invalid/unsafe mixed response is refused whole in either order",()=>{
  const siblings = [valid,shell,write,call({path:"/data/runtime/host-data/agents/"+agent+"/memory/profile.md"},"read","Read"),
    call({content:"second"},"second"),call({command:"rm -rf /",description:"unsafe"},"unsafe","Shell"),call({},"unknown","Task")];
  for (const sibling of siblings) for (const group of [[invalid,sibling],[sibling,invalid]]) {
    const parsed = archivedProkV5Turn(stream(group),model)!;
    assert.throws(()=>checkProkGroup(parsed.calls,ctx,prokV7Condition));
  }
});

test("transport completeness, source model, usage and duplicate-ID checks still precede v7 admission",()=>{
  const raw = stream();
  for (const bytes of [raw.subarray(0,-2),Buffer.from(raw.toString().replace('"usage":', '"unusedUsage":')),
    Buffer.from(raw.toString().replace('"total_tokens":26','"total_tokens":27')),
    stream([invalid,invalid])]) assert.throws(()=>archivedProkV5Turn(bytes,model));
  assert.throws(()=>archivedProkV5Turn(raw,"different-model"));
});

test("only a native missing-type call can pair its exact error, with parent, owner and immutable-result proof",()=>{
  const ledger = new ProkV5TurnLedger(true);
  ledger.recordTurn(owner,"parent",[invalid],null);
  assert.throws(()=>ledger.verifyClosed(1));
  assert.equal(ledger.verify(owner,history())[0].resultSha256,sha(errorResult));
  ledger.verifyClosed(1);
  for (const change of [{agent:"other"},{run:"other"},{role:"memory_extraction"},{sequence:0}])
    assert.throws(()=>ledger.verify({...owner,...change},history()),/ORIGIN/);
  for (const text of [wrapped("Message sent to user. (id: t1s1)"),wrapped(prokMissingTypeError+" altered"),
    wrapped("Failed to send the message to the user: other failure"),prokMissingTypeError])
    assert.throws(()=>ledger.verify(owner,history(invalid,text)));
  for (const changed of [history({...invalid,id:"foreign"}),history(valid),history().slice(0,1),history().slice(1)])
    assert.throws(()=>ledger.verify(owner,changed));
  const old = new ProkV5TurnLedger(); old.recordTurn(owner,"parent",[invalid],null);
  assert.throws(()=>old.verify(owner,history()),/PAIRED_DELIVERY/);
  const good = new ProkV5TurnLedger(true); good.recordTurn(owner,"valid-parent",[valid],null);
  assert.throws(()=>good.verify(owner,history(valid)),/PAIRED_DELIVERY/);
  assert.doesNotThrow(()=>good.verify(owner,history(valid,wrapped("Message sent to user. (id: t1s1)"))));
  assert.ok(isProkMissingTypeResult(errorResult));
  assert.ok(isProkMissingTypeResult(errorResult+"\n"));
  assert.equal(isProkMissingTypeResult(errorResult+"\n\n"),false);
});

function evidence() {
  const eventText = "Public fixture input", input={id:"t1u",textHash:sha(eventText),reactions:[]};
  const rows:ProkV5EvidenceRow[]=[];
  const add = (kind:ProkV5EvidenceRow["kind"],probe?:any) => {
    const ordinal=rows.length+1;
    rows.push({ordinal,run,agent,device:"fixture-device",sequence:1,eventText,kind,
      snapshot:{agent,device:"fixture-device",at:new Date(Date.UTC(2026,11,3)+ordinal*100).toISOString(),
        host:{containerId:"fixture-host",pid:1,startedAt:"2026-12-03T00:00:00Z"},protectedDigest:"unchanged",own:{},api:[],users:kind==="begin"?[]:[structuredClone(input)]},
      ...(probe?{probe:{...ctx,run,role:"main_chat",request:"parent",eventText,calls:[invalid],messages:[],...probe}}:{})});
  };
  add("begin"); add("probe",{stage:"before-release"});
  add("probe",{stage:"after-result",observedRequest:"next",resultStart:0,messages:history()});
  return rows;
}

test("native validation outcomes are independent of delivery and maintenance; state drift cannot be credited",()=>{
  const rows=evidence();
  assert.deepEqual(verifyProkV5Evidence(rows,undefined,true),{});
  assert.deepEqual(prokV5ProbeOutcomes(rows.slice(0,2),true),[{id:invalid.id,outcome:"NATIVE_VALIDATION_PENDING"}]);
  assert.deepEqual(prokV5ProbeOutcomes(rows,true),[{id:invalid.id,outcome:"NATIVE_VALIDATION_ERROR_OBSERVED"}]);
  const summary=prokV7FeedbackSummary(rows);
  assert.equal(summary.admitted,1);assert.equal(summary.observed,1);assert.equal(summary.unobserved,0);
  assert.equal(summary.calls[0].resultSha256,sha(errorResult));
  assert.equal(summary.calls[0].argumentsSha256,sha(invalid.argumentsJson));
  assert.equal(prokV7FeedbackSummary(rows.slice(0,2)).unobserved,1);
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
    assert.throws(()=>verifyProkV5Evidence(changed,undefined,true));
  }
  const collision=structuredClone(rows);collision.push({...collision[1],ordinal:4});
  assert.throws(()=>prokV7FeedbackSummary(collision),/DUPLICATE/);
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
  const rows=evidence(), execution={id:run,manifest:{config:{comparison:{nativeCondition:prokV7Condition,release:{returnedModel:model}}}}};
  for(const row of rows)writeFile("native/v5-observation-"+row.ordinal+".json",row,true);
  const raw=stream();writeFile("transport/parent.sse",raw);
  const marker={request:"parent",rawDigest:sha(raw),sequence:1,agent,outcome:"DELIVERED"};
  writeFile("transport/parent.release.json",marker);
  assert.equal(readProkV7FeedbackSummary(root,execution,members).observed,1);
  writeFile("transport/parent.release.json",{...marker,rawDigest:"forged"});
  assert.throws(()=>readProkV7FeedbackSummary(root,execution,members),/RELEASE_DIFFERS/);
  writeFile("transport/parent.release.json",marker);
  writeFile("transport/parent.sse",stream([valid]));
  assert.throws(()=>readProkV7FeedbackSummary(root,execution,members),/RELEASE_DIFFERS/);
  delete members["transport/parent.release.json"];
  // Caller already verifies full archive; an unobserved pre-release row alone is not a released native attempt.
  delete members["native/v5-observation-3.json"];
  assert.equal(readProkV7FeedbackSummary(root,execution,members).admitted,0);
  const old=structuredClone(execution);old.manifest.config.comparison.nativeCondition=prokV6Condition;
  assert.throws(()=>readProkV7FeedbackSummary(root,old,members),/CONDITION_REQUIRED/);
});
