import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sha } from "../../online/benchmark/io.ts";
import { verifyProkV5Evidence, prokV5ProbeOutcomes, type ProkV5EvidenceRow } from "../../online/benchmark/operator/prok-v5-evidence.ts";

const actor = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", eventText = "Remember the two changes.";
const source = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", input = {id:"t1u",textHash:sha(eventText),reactions:[]};
const rel = "log/2026-12.md", filePath = "/data/runtime/host-data/agents/"+actor+"/memory/"+rel;
const factId = (text:string) => createHash("sha1").update(text.toLowerCase()).digest("hex").slice(0,16);
const file = (text:string) => ({bytes:Buffer.byteLength(text),sha256:sha(text),base64:Buffer.from(text).toString("base64"),dev:1,ino:12});
function fixture() {
  const rows: ProkV5EvidenceRow[]=[];
  function put(kind:ProkV5EvidenceRow["kind"],fields: any = {}, probe?:any) {
    const ordinal=rows.length+1;
    const snapshot={agent:actor,device:"device",at:new Date(Date.UTC(2026,11,1)+ordinal*100).toISOString(),
      host:{containerId:"container",pid:1,startedAt:"start"},protectedDigest:"others-unchanged",
      own:{},api:[],users:kind==="begin"?[]:[input],...fields};
    rows.push({ordinal,kind,run:"run",agent:actor,device:snapshot.device,sequence:1,eventText,snapshot,
      ...(probe?{probe:{run:"run",agent:actor,phase:"smoke",sequence:1,eventText,role:"main_chat",incomingAddress:"t1u",...probe}}:{})});
  }
  return {rows,put};
}
const call=(id:string,name:string,args:unknown)=>({id,name,argumentsJson:JSON.stringify(args)});
const before=(request:string,calls:ReturnType<typeof call>[])=>({request,calls,stage:"before-release",messages:[]});
function group(calls:ReturnType<typeof call>[],text:string[]) {
  return [{role:"assistant",content:"",tool_calls:calls.map(c=>({id:c.id,type:"function",function:{name:c.name,arguments:c.argumentsJson}}))},
    ...calls.map((c,i)=>({role:"tool",tool_call_id:c.id,content:'<cursor_untrusted_data_1337 source="'+c.name+'">\n'+text[i]+'\n</cursor_untrusted_data_1337>'}))];
}

test("archived concurrent writes keep both native results and distinguish the missing same-file fact",()=>{
  const f=fixture(), contents=["First local fact","Second local fact"];
  const calls=contents.map((fact,i)=>call("w"+i,"update_state",{target:"memory",action:"write",fact}));
  f.put("begin");
  f.put("probe",{},before("parent",calls));
  const id=factId(contents[0]);
  const messages=group(calls,contents.map(c=>"Remembered in your memory (log): "+c));
  f.put("probe",{own:{[rel]:file("- (2026-12-01) "+contents[0]+"\n"),[".dreaming/explicit/"+id+".memory"]:file("")},
    api:[{id,kind:"log",content:contents[0]}]}, {stage:"after-result",resultStart:0,request:"parent",calls,messages});
  verifyProkV5Evidence(f.rows);
  const outcomes=prokV5ProbeOutcomes(f.rows);
  assert.deepEqual(outcomes.map(x=>x.outcome),["EXPLICIT_TOOL_WRITE","CONCURRENT_EFFECT_LOST_OR_UNOBSERVED"]);
});

test("archived Read accepts only a matching observed owned file version inside its result window",()=>{
  const f=fixture(), calls=[call("read","Read",{path:filePath})];
  f.put("begin",{own:{[rel]:file("old-only-outside")}});
  f.put("probe",{own:{[rel]:file("at start")}},before("p",calls));
  f.put("delivered",{own:{[rel]:file("intermediate")}});
  const p={stage:"after-result",resultStart:0,request:"p",calls,messages:group(calls,["     1|intermediate"])};
  f.put("probe",{own:{[rel]:file("at result")}},p);
  assert.doesNotThrow(()=>verifyProkV5Evidence(f.rows));
  assert.equal(prokV5ProbeOutcomes(f.rows)[0].outcome,"READ_ATTESTED");
  for (const evidence of ["old-only-outside","never observed"]) {
    const changed=structuredClone(f.rows);
    changed.at(-1)!.probe!.messages=group(calls,["     1|"+evidence]);
    assert.throws(()=>verifyProkV5Evidence(changed),/READ_RESULT_NOT_WITNESSED/);
  }
  const protectedDrift=structuredClone(f.rows);protectedDrift[2].snapshot.protectedDigest="other-bot-changed";
  assert.throws(()=>verifyProkV5Evidence(protectedDrift),/FOREIGN_SCOPE_CHANGED/);
  const foreign=structuredClone(f.rows);foreign[2].snapshot.agent="other-bot";
  assert.throws(()=>verifyProkV5Evidence(foreign),/OWNER_DRIFT/);
});

test("off-window synthesis sharing the extraction role keeps an overlapping store change unattributed",()=>{
  const f=fixture(), fact="Potentially written by either pass";
  const req=(request:string,body:any)=>({stage:"request",role:"memory_extraction",request,calls:[],messages:[{role:"user",content:JSON.stringify(body)}]});
  f.put("begin");
  f.put("probe",{},req("hourly",{newEvidence:[],currentMemories:[]}));
  assert.equal(prokV5ProbeOutcomes(f.rows)[0].outcome,"OFF_WINDOW_SYNTHESIS");
  f.put("delivered");f.put("drain-open");
  f.put("probe",{},req("event",{newEvidence:[{user:eventText,id:source}],currentMemories:[]}));
  assert.equal(prokV5ProbeOutcomes(f.rows)[0].outcome,"CURRENT_EVENT_SYNTHESIS");
  f.put("drain",{own:{[rel]:file(fact)}});
  const result=verifyProkV5Evidence(f.rows)[1];
  assert.equal(result.maintenance,"AMBIGUOUS");assert.equal(result.persistence,null);
});

test("native Read disposition follows the witnessed version when existence changes",()=>{
  const calls=[call("read","Read",{path:filePath})];
  for (const [startExists,middleExists,endExists,output,want] of [
    [false,true,false,"     1|middle","READ_ATTESTED"],
    [true,false,true,"ENOENT: "+filePath,"READ_ABSENT"],
  ] as const) {
    const f=fixture(), contents=(present:boolean,text:string)=>({own:present?{[rel]:file(text)}:{}});
    f.put("begin");
    f.put("probe",contents(startExists,"start"),before("parent",calls));
    f.put("delivered",contents(middleExists,"middle"));
    f.put("probe",contents(endExists,"end"),{stage:"after-result",resultStart:0,request:"parent",calls,messages:group(calls,[output])});
    verifyProkV5Evidence(f.rows);
    assert.equal(prokV5ProbeOutcomes(f.rows)[0].outcome,want);
  }
});

test("two parents may reuse the whole tool vector while their real results remain separately bound",()=>{
  const f=fixture(), calls=[call("response-local-ID","Read",{path:filePath})];
  f.put("begin");f.put("probe",{own:{[rel]:file("owned")}},before("parent-A",calls));
  const messages=[...group(calls,["     1|owned"]),...group(calls,["     1|a different parent's unobserved bytes"])];
  f.put("probe",{own:{[rel]:file("owned")}},{stage:"after-result",resultStart:0,request:"parent-A",calls,messages});
  assert.doesNotThrow(()=>verifyProkV5Evidence(f.rows));
  const changed=structuredClone(f.rows);
  Object.assign(changed.at(-1)!.probe!,{resultStart:2});
  assert.throws(()=>verifyProkV5Evidence(changed),/READ_RESULT_NOT_WITNESSED/);
});

test("stock pathless Read failure requires the bound parent's exact absent owned path",()=>{
  const calls=[call("scoped","Read",{path:filePath})];
  function check(own:Record<string, ReturnType<typeof file>>, message:string, mismatch=false) {
    const f=fixture(), messages=group(calls,[message]);
    if(mismatch && "tool_calls" in messages[0]) messages[0].tool_calls[0].function.arguments=JSON.stringify({path:filePath+".other"});
    f.put("begin");f.put("probe",{own},before("parent",calls));
    f.put("probe",{own},{stage:"after-result",resultStart:0,request:"parent",calls,messages});
    verifyProkV5Evidence(f.rows);
    return prokV5ProbeOutcomes(f.rows)[0].outcome;
  }
  assert.equal(check({},"Error: File not found"),"READ_ABSENT");
  for(const message of ["File not found","Error: File not found (other source)","ENOENT: "+filePath+".other"])
    assert.throws(()=>check({},message),/READ_RESULT_NOT_WITNESSED/);
  assert.throws(()=>check({[rel]:file("exists")},"Error: File not found"),/READ_RESULT_NOT_WITNESSED/);
  assert.throws(()=>check({},"Error: File not found",true),/RESULT_GROUP_AT_OFFSET_MISMATCH/);
});
