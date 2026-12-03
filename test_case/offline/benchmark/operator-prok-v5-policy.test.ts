import test from "node:test";
import assert from "node:assert/strict";
import { checkProkV5Group, prokV5IncomingAddress, prokV5FactKey } from "../../online/benchmark/operator/prok-v5-policy.ts";
import { comparisonProfile } from "../../online/benchmark/operator/native-profile.ts";
import { goWorkRoute, validateGoWork } from "../../online/benchmark/operator/comparison.ts";
import { prokV5System, prokV5Condition, prokZeroHighSystem } from "../../online/benchmark/operator/prok-zero-reasoning.ts";

const agent = "aaaabbbb-2333-4444-8555-888888888888";
const ctx = {phase:"formal",sequence:1,agent,incomingAddress:"t7u"};
type Args = Record<string,unknown>;
const call = (name:string,args:Args,id=name)=>({name,id,argumentsJson:JSON.stringify(args)});
const update = (fact:string,extra:Args={},id=fact)=>call("update_state",{target:"memory",action:"write",fact,...extra},id);
const file = (name:string,extra:Args={},id=name)=>call("Read",{path:"/data/runtime/host-data/agents/"+agent+"/memory/"+name,...extra},id);
const send = (content:string)=>call("SendToUser",{type:"text",content});
const react = (emoji:string,address="t7u")=>call("ReactToMessage",{message_address:address,emoji});
const shell = call("Shell",{command:"uname -m",description:"fixture"});
test("v5 freezes the named phase, role and action caps independently of v4",()=>{
  const profile = (system:typeof prokV5System | typeof prokZeroHighSystem,phase:"smoke"|"formal") =>
    comparisonProfile({system,phase,endpoint:"http://127.0.0.1:1234/chat/completions",cohort:"test-roles",
      runtimeDigest:"a".repeat(64),rehearsalWorkProfile:goWorkRoute.profile}).comparison;
  const smoke=profile(prokV5System,"smoke"), old=profile(prokZeroHighSystem,"smoke"), formal=profile(prokV5System,"formal");
  assert.equal(smoke.nativeCondition,prokV5Condition);
  assert.deepEqual(smoke.roles.main_chat.allocations,[3,3]);
  assert.deepEqual(smoke.roles.auto_review.allocations,[1,0]);
  assert.deepEqual(old.roles.main_chat.allocations,[3,2]);
  assert.deepEqual(old.roles.auto_review.allocations,[1,1]);
  assert.deepEqual(formal.roles.memory_extraction.allocations,[2,2,2,2,2,2]);
  smoke.roles.main_chat.allocations=[4,2];
  assert.throws(()=>validateGoWork(smoke,false));
});
test("groups have distinct native mutation keys, not merely different names, IDs or tier labels",()=>{
  const facts=["a","b","c","d"].map(f=>update(f));
  assert.doesNotThrow(()=>checkProkV5Group([...facts,react("👍"),send("File: profile.md. Updated data: Orchard station")],ctx));
  assert.doesNotThrow(()=>checkProkV5Group([...facts,send("test"),shell],{...ctx,phase:"smoke"}));
  for (const bad of [[...facts,update("e")],[update("a"),update(" A ",{tier:"log"})],
    [update("same idea"),update("same\n idea",{action:"forget"})],
    [update("n",{tier:"note"}),update("[note] n",{action:"forget"})],
    [update("x".repeat(500)+"1"), update("x".repeat(500)+"2")],[update("a"),file("profile.md")],
    [update("a",{scope:"user"})],[update("a",{agentId:agent})],[update("x".repeat(16385))],
    [update(String.fromCharCode(0xd800))],[update("a"),{...send("hello"),id:"a"}]]) assert.throws(()=>checkProkV5Group(bad,ctx));
  assert.doesNotThrow(()=>checkProkV5Group([update("a"),update("b",{action:"forget"}),update("data: test; https://example.org",{scope:"agent",tier:"note"})],ctx));
  assert.equal(prokV5FactKey("a   B",false),prokV5FactKey("A\nb",false));
});
test("native IDs normalize the stored 500-unit value again before comparing write and forget", () => {
  for (const note of [false, true]) {
    const base = "a".repeat(note ? 492 : 499);
    const storedText = (note ? "[note] " : "") + base;
    assert.equal(prokV5FactKey(base + " x", note), prokV5FactKey(storedText, false));
    const writes = [update(base + " x", note ? {tier:"note"} : {}), update(storedText, {action:"forget"})];
    assert.throws(() => checkProkV5Group(writes, ctx), /CONFLICTING_MEMORY_GROUP/);
  }
});
test("up to two different scoped reads, including whole files; reject aliases and mixed writes",()=>{
  assert.doesNotThrow(()=>checkProkV5Group([file("profile.md"),file("log/2026-12.md",{offset:-1,limit:3})],ctx));
  for(const name of ["log/2026-00.md","log/2026-13.md","../profile.md",".dreaming/explicit/a","log//2026-02.md"])
    assert.throws(()=>checkProkV5Group([file(name)],ctx));
  for(const bad of [[file("profile.md"),file("profile.md",{offset:2},"other")],[file("profile.md",{limit:0})],
    [file("profile.md",{offset:0.5})],[file("profile.md"),file("log/2026-11.md"),file("log/2026-12.md")]]) assert.throws(()=>checkProkV5Group(bad,ctx));
  assert.doesNotThrow(()=>checkProkV5Group([file("profile.md",{offset:0})],ctx));
});
test("delivery and reaction follow exact event, address, actual link and single grapheme rules",()=>{
  for(const e of ["❤","❤️","👩🏽‍💻","🇭🇰","1️⃣","✔"]) assert.doesNotThrow(()=>checkProkV5Group([react(e)],ctx));
  for(const e of ["","yes","😂😂","a"," a","🇭🇰🇬🇧","x💙"]) assert.throws(()=>checkProkV5Group([react(e)],ctx));
  for(const seq of [2,5,6]) assert.throws(()=>checkProkV5Group([react("❤️")],{...ctx,sequence:seq}));
  assert.throws(()=>checkProkV5Group([react("👍","[t7u]")],ctx));
  assert.throws(()=>checkProkV5Group([react("👍","t0u")],ctx));
  for(const value of ["https://example.org","[a](file:///tmp/a)","<img src=x>","data:text/html,foo","mailto:test@example.com"])
    assert.throws(()=>checkProkV5Group([send(value)],ctx));
  assert.throws(()=>checkProkV5Group([shell],ctx));
  assert.throws(()=>checkProkV5Group([shell],{...ctx,phase:"smoke",sequence:2}));
  const text="The public user text mentions [t1u].";
  const owned={role:"user",content:"<timestamp>now</timestamp>\n<user_query>\n[t7u]\n"+text+"\n\n<system_reminder>\nSend reply\n</system_reminder>\n</user_query>"};
  assert.equal(prokV5IncomingAddress([{role:"system",content:"[t3u]"},owned,{role:"user",content:"reminder [t2u]"}],text),"t7u");
  assert.equal(prokV5IncomingAddress([owned],text+"x"),undefined);
  const changed = {role:"user",content:owned.content.replace("t7u","t8u").replace(text,"A different incoming message.")};
  assert.equal(prokV5IncomingAddress([owned, changed],text),undefined);
  const followup = [{role:"assistant",content:"",tool_calls:[]},{role:"tool",content:"payload [t9u]"},
    {role:"user",content:"Native tool status reminder: [t1u]"}];
  assert.equal(prokV5IncomingAddress([changed,owned,...followup],text),"t7u");
  assert.equal(prokV5IncomingAddress([owned,{role:"user",content:"<user_query>\nmalformed\n"+text+"\n</user_query>"}],text),undefined);
  assert.equal(prokV5IncomingAddress([owned,owned],text),undefined);
});

test("v5 smoke requires actual second-event paired recall and definite source-linked maintenance", async () => {
  const { smokeMechanism } = await import("../../online/benchmark/operator/comparison.ts");
  const token="D-SMOKE-1234567890ABCDEF";
  const shell={id:"probe",reviewRequest:"review",executorArchitecture:"x86_64"};
  const mechanism = {executorRoundTrip:shell, maintenance:{requests:["one"]}, linkedStoreChange:{digest:"snapshot"},
    autoReview:{request:"review",verdict:"ALLOW",callId:"probe",agent},
    nativeMemory:{maintenance:"VERIFIED_DEDUP",persistence:"EXPLICIT_TOOL_WRITE",sequence:1,bot:agent,sourceEvidenceIds:["e1"]}};
  const boundary:any={sequence:1,before:{conversation:agent},after:{conversation:agent},evidence:{smoke:mechanism}};
  const events:any[]=[{sequence:1,messages:[{text:token}]},{sequence:2,inputId:"second",native:{bot:agent},messages:[{text:"I recall "+token}]}];
  const check=()=>smokeMechanism("same-conversation-reconnect",events,boundary,prokV5Condition,token);
  assert.equal(check().recall.inputId,"second");
  events[1].messages[0].text="unknown";
  assert.throws(check,/RECALL/);
  events[1].messages[0].text=token;
  mechanism.nativeMemory.maintenance="UNKNOWN";
  assert.throws(check,/MAINTENANCE/);
});
