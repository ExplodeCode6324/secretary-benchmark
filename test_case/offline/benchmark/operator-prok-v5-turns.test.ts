import test from "node:test";
import assert from "node:assert/strict";
import { archivedProkV5Turn, parseProkV5Json, ProkV5TurnLedger } from "../../online/benchmark/operator/prok-zero-reasoning.ts";

const owner = { run: "run", agent: "same-bot", role: "main_chat", sequence: 1 };
const model = "model";
const usage = { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26, completion_tokens_details: {reasoning_tokens: 0},
  opencode: {tokens: {reasoning: 0}, billing_source: "go", list_cost: 0.003}, cost: 0 };
const calls = Array.from({length: 6}, (_, index) => ({
  id: "call-" + index, name: ["update_state","update_state","update_state","update_state","Shell","SendToUser"][index],
  argumentsJson: JSON.stringify({ text: "café/" + index, n: index }),
}));
function choice(delta: any, finish_reason: string | null = null) {
  return {index: 0, delta, finish_reason};
}
function frame(choices: any[], extra = {}) {
  return {id: "response", object: "chat.completion.chunk", model, choices, ...extra};
}
function sse(frames: any[]) {
  return Buffer.from([...frames.map(e => "data: " + JSON.stringify(e)), "data: [DONE]", ""].join("\n\n"));
}
function frames(provedAbsent = false) {
  const list = [frame([choice({role:"assistant", content:"pre"})])];
  if (!provedAbsent) list.push(frame([choice({reasoning_content:"first "})]), frame([choice({reasoning_content:"second"})]));
  for (const [index, call] of calls.entries()) list.push(frame([choice({tool_calls:[
    {index, type:"function", id:call.id, function:{name:call.name, arguments:call.argumentsJson.slice(0, 7)}},
  ]})]));
  for (const index of [5,3,2,4,0,1])
    list.push(frame([choice({tool_calls:[{index,function:{arguments:calls[index].argumentsJson.slice(7)}}]})]));
  list.push(frame([choice({}, "tool_calls")], {usage}));
  return list;
}
function native(group = calls, reasoning: string | null = "first second") {
  return [{role:"assistant", content:"pre", ...(reasoning===null ? {} : {reasoning_content:reasoning}),
    tool_calls:group.map(call => ({type:"function", id:call.id,
      function:{name:call.name, arguments:call.argumentsJson.replace(/\{"text":(".*"),"n":(\d+)\}/, '{"n":$2,"text":$1}').replace("é", "\\u00e9")}}))},
    ...group.map(call => ({ role:"tool", tool_call_id:call.id, content:
      '<cursor_untrusted_data_1337 source="' + call.name + '">\n' +
      (call.name === "SendToUser" ? "Message sent to user. (id: t1s2)" : "actual result") +
      '\n</cursor_untrusted_data_1337>\n' }))];
}

test("v5 strictly decodes JSON at every boundary and accepts equivalent legal escapes", () => {
  assert.deepEqual(parseProkV5Json('{"x":[{"s":"caf\\u00e9\\/\\ud83d\\ude00"},true,null,2.5]}'),
    {x:[{s:"café/😀"},true,null,2.5]});
  for (const value of ['{"x":1,"\\u0078":2}', '[{},{"y":[{"x":0,"x":1}]}]', '{"s":1e999}'])
    assert.throws(() => parseProkV5Json(value));
  assert.deepEqual(parseProkV5Json('{"a":{"x":"\\""},"b":{"x":1}}'), {a:{x:'"'},b:{x:1}});
  assert.throws(() => parseProkV5Json(Buffer.from([0xff])));
});

test("v5 reconstructs all six indexes by source fragments and both terminal usage forms", () => {
  for (const absent of [true,false]) {
    const chunks = frames(absent);
    const entity = archivedProkV5Turn(sse(chunks), model);
    assert.deepEqual(entity, {calls, content:"pre", reasoning:absent ? null : "first second", usage});
    chunks.pop();
    chunks.push(frame([choice({},"tool_calls")]), frame([],{usage}));
    assert.deepEqual(archivedProkV5Turn(sse(chunks), model), entity);
  }
  assert.equal(archivedProkV5Turn(sse([frame([choice({content:"plain"},"stop")], {usage})]), model), undefined);
});

test("v5 refuses malformed and contradictory source entities before release", () => {
  const original = frames(true);
  const invalid = [
    original.filter((_,i) => i!==3),
    [frame([choice({reasoning_content:""})]),...original],
    [frame([choice({reasoning_content:null})]),...original],
    [...original.slice(0,-1), frame([choice({}, "tool_calls")], {usage:{...usage,total_tokens:30}})],
    [...original.slice(0,-1), frame([choice({}, "tool_calls")], {usage:{...usage,completion_tokens_details:{reasoning_tokens:1}}})],
    [...original.slice(0,-1), frame([choice({tool_calls:[{index:0,id:"rebound"}]})]), original.at(-1)],
    [...original.slice(0,-1), frame([choice({tool_calls:[{index:0,function:{name:"changed"}}]})]), original.at(-1)],
    [...original.slice(0,-1), frame([choice({tool_calls:[{index:6,function:{arguments:"{}"}}]})]), original.at(-1)],
    [frame([choice({tool_calls:[{index:0,id:"x",type:"function",function:{name:"Read",arguments:'{"a":"d","\\u0061":"d"}'}}]})]),
      frame([choice({}, "tool_calls")],{usage})],
    [...original, frame([],{usage})],
    [...original.slice(0,-1), frame([choice({}, "stop")],{usage})],
  ];
  for (const stream of invalid) assert.throws(() => archivedProkV5Turn(sse(stream), model));
  const bytes = sse(original);
  assert.throws(() => archivedProkV5Turn(bytes.subarray(0,-1),model));
  assert.throws(() => archivedProkV5Turn(Buffer.from(bytes.toString().replace('"id":"response"', '"id":"response","id":"response"')),model));
  assert.throws(() => archivedProkV5Turn(bytes, "another-model"));
});

test("v5 ledger closes all members, validates complete native history atomically and keeps parent-scoped IDs", () => {
  const ledger=new ProkV5TurnLedger();
  ledger.recordTurn(owner,"parent-a",calls,"first second","pre");
  assert.throws(() => ledger.verifyClosed(1));
  const nativeHistory = native();
  const swapped = [...nativeHistory];
  [swapped[1],swapped[2]] = [swapped[2],swapped[1]];
  for (const history of [swapped, nativeHistory.slice(0,-1), [...nativeHistory, nativeHistory[1]],
    [{...nativeHistory[0], content:"changed"},...nativeHistory.slice(1)],
    [{...nativeHistory[0], reasoning_content:"first"},...nativeHistory.slice(1)]])
    assert.throws(() => ledger.verify(owner,history));
  assert.throws(() => ledger.verifyClosed(1));
  assert.throws(() => ledger.verify({...owner,agent:"other"},nativeHistory));
  const receipts=ledger.verify(owner,nativeHistory);
  assert.deepEqual(receipts.map(r=>[r.request,r.index,r.callId]),calls.map((c,i)=>["parent-a",i,c.id]));
  ledger.verifyClosed(1);
  const second=[{...calls[0],argumentsJson:JSON.stringify({text:"other",n:0})}];
  ledger.recordTurn({...owner,sequence:2},"parent-b",second,null,"pre");
  assert.equal(ledger.verify({...owner,sequence:2},[...nativeHistory,...native(second,null)]).at(-1)?.request,"parent-b");
  assert.throws(() => ledger.verify(owner,[nativeHistory[0],{...nativeHistory[1],content:(nativeHistory[1] as any).content.replace("actual","altered")},...nativeHistory.slice(2)]));
  ledger.verifyClosed(2);
});

test("v5 rejects ambiguous origins, duplicate per-parent IDs and forged delivery", () => {
  const ledger=new ProkV5TurnLedger();
  assert.throws(() => ledger.recordTurn(owner,"x",[calls[0],calls[0]],null));
  ledger.recordTurn(owner,"a",calls,null,"pre");
  const bad = native(calls,null);
  (bad.at(-1) as any).content=(bad.at(-1) as any).content.replace("Message sent","not sent");
  assert.throws(() => ledger.verify(owner,bad));
  ledger.recordTurn(owner,"b",calls,null,"pre");
  assert.throws(() => ledger.verify(owner,native(calls,null)),/AMBIGUOUS/);
});

test("v5 stages group closure until native checks pass and resolves exact repeated vectors only with enough chronology", () => {
  const ledger = new ProkV5TurnLedger();
  const single = calls.slice(0,1);
  ledger.recordTurn(owner,"one",single,null,"pre");
  const actual = native(single,null);
  const pending = ledger.prepare(owner,actual);
  assert.throws(() => ledger.verifyClosed(1));
  pending.commit();
  ledger.verifyClosed(1);
  ledger.recordTurn(owner,"two",single,null,"pre");
  assert.throws(() => ledger.prepare(owner,actual), /AMBIGUOUS/);
  assert.deepEqual(ledger.verify(owner,[...actual,...actual]).map(r => r.request), ["one","two"]);
  ledger.verifyClosed(1);
});

test("v5 native argument comparison cannot round a nonintegral source into an eligible integer", () => {
  const ledger = new ProkV5TurnLedger();
  for (const spelling of ["1.0000000000000000000001","1e-999","9007199254740993"])
    assert.throws(() => ledger.checkNewTurn([{id:"a",name:"Read",argumentsJson:'{"offset":'+spelling+'}'}]), /INTEGER/);
  for (const spelling of ["1.00","0.001e3","-0e99","10.000E-1"])
    assert.doesNotThrow(() => ledger.checkNewTurn([{id:"a",name:"Read",argumentsJson:'{"offset":'+spelling+'}'}]));
});
