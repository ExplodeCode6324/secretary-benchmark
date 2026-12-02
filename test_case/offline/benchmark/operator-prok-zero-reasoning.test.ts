import assert from "node:assert/strict";
import test from "node:test";
import { archivedToolTurn, ProkTurnLedger, prokZeroCondition, prokZeroHighCondition, prokZeroSettings } from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import { comparisonProfile } from "../../online/benchmark/operator/native-profile.ts";
import { goWorkRoute, validateComparison } from "../../online/benchmark/operator/comparison.ts";

const owner = { run: "run", agent: "paired", role: "main_chat", sequence: 1 };
const call = { id: "call-1", name: "SendToUser", argumentsJson: '{ "type": "text", "content": "ok" }' };
const assistant = { role: "assistant", tool_calls: [{ id: call.id, type: "function",
  function: {name: call.name, arguments: '{"type":"text","content":"ok"}'} }] };
const result = { role: "tool", tool_call_id: call.id, content: '<cursor_untrusted_data_1337 source="SendToUser">\nMessage sent to user. (id: t0s0)\n</cursor_untrusted_data_1337>' };
function ledger(reasoning: string | null = null) {
  const l = new ProkTurnLedger();
  l.record(owner,"first-request",call,reasoning);
  return l;
}

test("native tool replay binds run, paired Bot, role, epoch and tool identity before accepting any missing field", () => {
  const l = ledger();
  assert.throws(() => l.record(owner,"second-request",call,null), /COLLISION/);
  assert.throws(() => l.verifyClosed(1), /UNOBSERVED/);
  for (const changed of [{run:"other"}, {agent:"other"}, {role:"auto_review"}, {sequence:2}])
    assert.throws(() => ledger().verify({...owner,...changed},[assistant,result]), /ORIGIN_MISMATCH/);
  for(const supplied of ["",null,"injected"])
    assert.throws(() => ledger().verify(owner,[{...assistant,reasoning_content:supplied},result]), /REASONING_CHANGED/);
  assert.throws(() => ledger("original").verify(owner,[assistant,result]), /REASONING_CHANGED/);
  assert.throws(() => ledger().verify(owner,[assistant,{...result,tool_call_id:"other"}]), /RESULT_ORIGIN/);
  assert.throws(() => ledger().verify(owner,[assistant,{...result,content:result.content.replace("SendToUser","Shell")}]), /RESULT_ORIGIN/);
  assert.throws(() => ledger().verify(owner,[assistant,{role:"user",content:"gap"},result]), /RESULT_ORIGIN/);
  assert.throws(() => ledger().verify(owner,[assistant,result,assistant,result]), /ORIGIN_MISMATCH/);
  assert.throws(() => ledger().record(owner,"other",{...call,id:"new",argumentsJson:'{"type":"text","type":"text","content":"ok"}'},null), /AMBIGUOUS/);
  const receipts=l.verify(owner,[assistant,result]);
  assert.equal(receipts[0].reasoning,"VERIFIED_ABSENT");
  assert.doesNotThrow(() => l.verifyClosed(1));
  assert.deepEqual(l.verify({...owner,sequence:2},[assistant,result]),receipts);
  assert.throws(() => l.verify({...owner,sequence:2},[assistant,{...result,content:result.content.replace("t0s0","t0s1")}]), /RESULT_CHANGED/);
});

const model=goWorkRoute.model;
const frame=(choices: any[], extras: Record<string, unknown> = {}) => ({id:"r",model,object:"chat.completion.chunk",choices,...extras});
const delta={tool_calls:[{index:0,id:call.id,type:"function",function:{name:call.name,arguments:call.argumentsJson}}]};
const base=[
  frame([{index:0,delta,finish_reason:null}]),
  frame([{index:0,delta:{},finish_reason:"tool_calls"}]),
  frame([],{usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15,cost:0,completion_tokens_details:{reasoning_tokens:0},
    opencode:{billing_source:"go",list_cost:0,tokens:{reasoning:0}}}}),
];
const raw=(data:any[],done=true)=>Buffer.from(data.map(d=>"data: "+JSON.stringify(d)+"\n\n").join("")+(done?"data: [DONE]\n\n":""));
test("a complete recorded Go response proves omission only with consistent identity and two explicit zero reasoning counters", () => {
  const turn=archivedToolTurn(raw(base),model)!;
  assert.equal(turn.reasoning,null);
  assert.deepEqual(turn.tool,call);
  assert.throws(()=>archivedToolTurn(raw(base,false),model), /TRUNCATED/);
  for(const change of [
    (v:any[])=>{v[0].choices[0].delta.reasoning_content="";},
    (v:any[])=>{v[0].choices[0].delta.reasoning_content=null;},
    (v:any[])=>{v[0].choices[0].delta.reasoning="unknown alternate schema";},
    (v:any[])=>{v[1].id="other";},
    (v:any[])=>{v[1].model="other";},
    (v:any[])=>{v[0].choices[0].delta.tool_calls[0].index=1;},
    (v:any[])=>{delete v[2].usage;},
    (v:any[])=>{v[2].usage.total_tokens=16;},
    (v:any[])=>{v[2].usage.opencode.tokens.reasoning=1;},
    (v:any[])=>{delete v[2].usage.completion_tokens_details;},
    (v:any[])=>{v.push(v[2]);},
  ]){
    const edited=structuredClone(base);change(edited);assert.throws(()=>archivedToolTurn(raw(edited),model));
  }
});
test("both 65536 conditions preserve allocations, shell review and native output policy", () => {
  const opts={phase:"smoke",cohort:"offline",endpoint:"http://127.0.0.1:12345/chat/completions",runtimeDigest:"a".repeat(64),rehearsalWorkProfile:goWorkRoute.profile} as const;
  const prior=comparisonProfile({...opts,system:"prokbot-go-multitask-off"});
  for(const [system,condition,threshold] of [["prokbot-go-verified-zero",prokZeroCondition,24000],["prokbot-go-verified-zero-summary-56000",prokZeroHighCondition,56000]] as const) {
    const next=comparisonProfile({...opts,system});validateComparison(next);
    assert.equal(next.comparison.nativeCondition,condition);
    assert.deepEqual(prokZeroSettings(condition),{contextWindowTokens:65536,summaryThresholdTokens:threshold});
    assert.deepEqual(next.comparison.roles,prior.comparison.roles);
    assert.equal(next.workloadCallsPerEvent,prior.workloadCallsPerEvent);
    assert.equal(next.maxJudgeCalls,prior.maxJudgeCalls);
  }
});
