import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { sha } from "../../online/benchmark/io.ts";
import { prokV5DrainDisposition, verifyProkV5Evidence, type ProkV5EvidenceRow, type ProkV5Snapshot } from "../../online/benchmark/operator/prok-v5-evidence.ts";

const base=Date.UTC(2026,0,1);
const sourceId="c83dc9a0-e140-4977-9702-a78f69fa37bf";
const old="Existing public fact", fresh="New public sample", eventText="Record the public sample.";
const id=(text:string)=>createHash("sha1").update(text.toLowerCase()).digest("hex").slice(0,16);
const fact=(text:string)=>({id:id(text),content:text,kind:"profile"});
const file=(text:string)=>({base64:Buffer.from(text).toString("base64"),bytes:Buffer.byteLength(text),sha256:sha(text),dev:1,ino:1});
function snapshot(texts:string[],ms:number,refreshed=false):ProkV5Snapshot {
  const own:ProkV5Snapshot["own"]={};
  if(texts.length) own["profile.md"]=file(texts.map(t=>"- (2026-01-01) "+t).join("\n")+"\n");
  for(const text of texts)own[".dreaming/synthesized/"+id(text)+".memory"]=file("");
  if(refreshed)own[".dreaming/next-refresh-at"]=file(String(base+200+86400000)+"\n");
  return {agent:"actor",device:"device",at:new Date(base+ms).toISOString(),protectedDigest:"protected",
    host:{containerId:"container",pid:2,startedAt:"start"},own,users:[],api:texts.map(fact)};
}
const create=(content:string)=>({action:"create",content,kind:"profile",sourceEvidenceIds:[sourceId]});
const remove={action:"remove",id:id(old),sourceEvidenceIds:[sourceId]};
const update={action:"update",id:id(old),content:old,kind:"profile",sourceEvidenceIds:[sourceId]};

function disposition(changes:object[],final:string[],verification={approved:true},
  setup?:(rows:ProkV5EvidenceRow[])=>void){
  const source=[{id:sourceId,user:eventText,assistant:"",occurredAt:base+100}];
  const currentMemories=[fact(old)];
  const initial={newEvidence:source,currentMemories}, verify={evidence:source,currentMemories,proposedChanges:changes};
  const rows:ProkV5EvidenceRow[]=[];
  function put(kind:ProkV5EvidenceRow["kind"],ms:number,body?:object,request?:string,modelText?:string){
    const s=snapshot(kind==="drain"?final:[old],ms,kind==="drain");
    const row:ProkV5EvidenceRow={ordinal:rows.length+1,kind,run:"run",agent:s.agent,device:s.device,sequence:1,eventText,snapshot:s,smokeToken:fresh};
    if(body)row.probe={role:"memory_extraction",stage:modelText?"before-release":"request",request:request!,run:row.run,
      agent:s.agent,sequence:1,phase:"smoke",calls:[],messages:[{role:"user",content:JSON.stringify(body)}],eventText,modelText};
    rows.push(row);
  }
  put("begin",0);put("delivered",150);put("drain-open",180);put("probe",205,initial,"proposal");
  put("probe",240,initial,"proposal",JSON.stringify({changes}));
  if(changes.length){put("probe",260,verify,"verification");put("probe",300,verify,"verification",JSON.stringify(verification));}
  put("drain",500);
  setup?.(rows);
  return verifyProkV5Evidence(rows)[1];
}
test("a corroborated removal is substantive maintenance without new persistence",()=>{
  const value=disposition([remove],[]);assert.equal(value.maintenance,"AUTONOMOUS_INSERTED");assert.equal(value.persistence,null);
  assert.deepEqual(value.effects,[{action:"remove",id:id(old)}]);
});
test("a claimed same-label update with no observable item change stays unknown",()=>{
  const value=disposition([update],[old]);assert.equal(value.maintenance,"UNKNOWN");assert.equal(value.persistence,null);
  assert.deepEqual(value.effects,[]);
});
test("only an actually new CREATE in a mixed verified batch can establish persistence",()=>{
  const value=disposition([remove,create(fresh)],[fresh]);assert.equal(value.maintenance,"AUTONOMOUS_INSERTED");
  assert.equal(value.persistence,"AUTONOMOUS_INSERTED");assert.deepEqual(value.effects,[{action:"remove",id:id(old)},{action:"insert",id:id(fresh)}]);
});
test("a verified existing CREATE does not earn autonomous persistence",()=>{
  const value=disposition([create(old)],[old]);assert.equal(value.maintenance,"VERIFIED_DEDUP");assert.equal(value.persistence,null);
  assert.deepEqual(value.effects,[{action:"dedup",id:id(old)}]);
});
test("an empty model proposal and an out-of-schema verification remain unknown",()=>{
  assert.equal(disposition([], [old]).maintenance,"UNKNOWN");
  assert.equal(disposition([create(fresh)],[old,fresh],{approved:true,...{reason:"extra"}}).maintenance,"UNKNOWN");
});
test("a successful reaction on the current item cannot hide a simultaneous change to a prior user item", () => {
  const agent = "actor", current = "t2u", previous = "t0u", emoji = "👍";
  const tool = { id: "r1", name: "ReactToMessage", argumentsJson: JSON.stringify({ message_address: current, emoji }) };
  const common = { run: "run", agent, device: "device", sequence: 1, eventText };
  const beforeIncoming = snapshot([], 0);
  beforeIncoming.users = [{ id: previous, textHash: sha("previous"), reactions: [] }];
  const beforeRelease = structuredClone(beforeIncoming);
  beforeRelease.users.push({ id: current, textHash: sha(eventText), reactions: [] });
  const afterResult = structuredClone(beforeRelease);
  afterResult.users[1].reactions.push({ by: agent, emoji });
  const probe = { ...common, role: "main_chat", phase: "formal", request: "origin", incomingAddress: current, calls: [tool] };
  const messages = [
    { role: "assistant", tool_calls: [{ id: tool.id, function: { name: tool.name, arguments: tool.argumentsJson } }] },
    { role: "tool", tool_call_id: tool.id, content: `Reacted ${emoji} on ${current}. (Reactions toggle: react the same emoji again to take it back.)` },
  ];
  const rows: ProkV5EvidenceRow[] = [
    { ...common, ordinal: 1, kind: "begin", snapshot: beforeIncoming },
    { ...common, ordinal: 2, kind: "probe", snapshot: beforeRelease, probe: { ...probe, stage: "before-release", messages: [] } },
    { ...common, ordinal: 3, kind: "probe", snapshot: afterResult, probe: { ...probe, stage: "after-result", messages, resultStart: 0 } },
  ];
  assert.doesNotThrow(() => verifyProkV5Evidence(rows));
  afterResult.users[0].reactions.push({ by: agent, emoji: "🎉" });
  assert.throws(() => verifyProkV5Evidence(rows), /REACTION_CHANGED_OUTSIDE_CURRENT_ENTRY/);
  afterResult.users[0].reactions.pop();
  const receipt=rows[2].probe!;
  receipt.messages=[...messages,messages[0],{...messages[1],content:"Different result from another parent request"}];
  assert.doesNotThrow(() => verifyProkV5Evidence(rows));
  receipt.resultStart=2;
  assert.throws(() => verifyProkV5Evidence(rows),/REACTION_UNOBSERVED/);
  delete receipt.resultStart;
  assert.throws(() => verifyProkV5Evidence(rows),/RESULT_GROUP_OFFSET_MISSING/);
});

test("a source-bound correction becomes verified maintenance with the precise update effect",()=>{
  const fix={...update,content:fresh};
  const value=disposition([fix],[fresh]);
  assert.equal(value.maintenance,"AUTONOMOUS_INSERTED");
  assert.deepEqual(value.effects,[{action:"update",id:id(fresh),previousId:id(old)}]);
  assert.equal(value.persistence,"AUTONOMOUS_INSERTED");
  assert.equal(disposition([fix],[old,fresh]).maintenance,"UNKNOWN");
  const missingOrigin=disposition([fix],[fresh],{approved:true},rows=>{
    delete rows.at(-1)!.snapshot.own[".dreaming/synthesized/"+id(fresh)+".memory"];
  });
  assert.equal(missingOrigin.maintenance,"UNKNOWN");
  const missingFile=disposition([remove],[],{approved:true},rows=>{
    rows.at(-1)!.snapshot.own["profile.md"]=file("- (2026-01-01) "+old+"\n");
  });
  assert.equal(missingFile.maintenance,"UNKNOWN");
});

test("CREATE deduplication verifies the same normalized fact across native tiers",()=>{
  const duplicate={...create(old.toUpperCase()),kind:"profile"};
  const value=disposition([duplicate],[old],{approved:true},rows=>{
    for(const row of rows){
      const s=row.snapshot;
      s.own["log/2026-01.md"]=s.own["profile.md"];delete s.own["profile.md"];
      s.api[0].kind="log";
      if(row.probe){
        const msg=row.probe.messages[0], body=JSON.parse(msg.content);
        body.currentMemories[0].kind="log"; msg.content=JSON.stringify(body);
      }
    }
  });
  assert.equal(value.maintenance,"VERIFIED_DEDUP");assert.equal(value.persistence,null);
  assert.deepEqual(value.effects,[{action:"dedup",id:id(old)}]);
});

test("a confirmed tier-changing update is distinct from a cross-tier duplicate",()=>{
  const value=disposition([{...update,kind:"log"}],[old],{approved:true},rows=>{
    for(const r of rows) r.smokeToken=old;
    const s=rows.at(-1)!.snapshot;
    s.own["log/2026-01.md"]=s.own["profile.md"];delete s.own["profile.md"];s.api[0].kind="log";
  });
  assert.equal(value.maintenance,"AUTONOMOUS_INSERTED");assert.equal(value.persistence,null);
  assert.deepEqual(value.effects,[{action:"update",id:id(old),previousId:id(old)}]);
});

test("v5 drain waits for terminal delivery and immediately reports definite UNKNOWN or AMBIGUOUS",async()=>{
  let rows:ProkV5EvidenceRow[]=[];
  disposition([create(fresh)],[old,fresh],{approved:true},r=>{rows=structuredClone(r)});
  let calls=0;
  async function sample(){calls++;return {maintenance:"UNKNOWN"}}
  assert.equal(await prokV5DrainDisposition(rows,1,sample,true),undefined);
  const release=rows.find(r=>r.probe?.request==="verification" && r.probe.stage==="before-release")!;
  rows.push({...release,probe:{...release.probe!,stage:"settled"}});
  await assert.rejects(prokV5DrainDisposition(rows,1,sample,true),/PROKBOT_V5_MAINTENANCE_UNKNOWN/);
  assert.equal(calls,1);
  await assert.rejects(prokV5DrainDisposition(rows,1,async()=>({maintenance:"AMBIGUOUS"}),true),/PROKBOT_V5_MAINTENANCE_AMBIGUOUS/);
  assert.deepEqual(await prokV5DrainDisposition(rows,1,async()=>({maintenance:"VERIFIED_DEDUP"}),true),{maintenance:"VERIFIED_DEDUP"});
  const empty:ProkV5EvidenceRow[]=[];
  disposition([],[old],{approved:true},r=>empty.push(...r));
  const end=empty.find(r=>r.probe?.stage==="before-release")!;
  empty.push({...end,probe:{...end.probe!,stage:"settled"}});
  await assert.rejects(prokV5DrainDisposition(empty,1,sample,false),/PROKBOT_V5_MAINTENANCE_UNKNOWN/);
  assert.equal(calls,2);
});

test("a delivered verifier waits through the gap before the stock store applies its change",async()=>{
  let rows:ProkV5EvidenceRow[]=[];
  disposition([create(fresh)],[old,fresh],{approved:true},r=>{rows=structuredClone(r)});
  const applied=rows.pop()!;
  const verifier=rows.find(r=>r.probe?.request==="verification" && r.probe.stage==="before-release")!;
  rows.push({...verifier,ordinal:rows.length+1,probe:{...verifier.probe!,stage:"settled"}});
  const sample=async(snapshot:ProkV5Snapshot)=>{
    rows.push({...applied,ordinal:rows.length+1,snapshot});
    return verifyProkV5Evidence(rows)[1];
  };
  assert.equal(await prokV5DrainDisposition(rows,1,()=>sample(snapshot([old],450)),true),undefined);
  const completed=await prokV5DrainDisposition(rows,1,()=>sample(applied.snapshot),true);
  assert.equal(completed?.maintenance,"AUTONOMOUS_INSERTED");
  assert.equal(completed?.persistence,"AUTONOMOUS_INSERTED");
});

test("verified dedup keeps the exact 500-unit stored line and its native API rendering",()=>{
  const materialized=(apiText:string, suffix:string)=>disposition([create(apiText)],[apiText],{approved:true},rows=>{
    for(const row of rows){
      const state=row.snapshot;
      state.api=[fact(apiText)];
      delete state.own[".dreaming/synthesized/"+id(old)+".memory"];
      state.own[".dreaming/explicit/"+id(apiText)+".memory"]=file("");
      state.own["profile.md"]=file("- (2026-01-01) "+apiText+suffix+"\n");
      if(row.probe){
        const msg=row.probe.messages[0], body=JSON.parse(msg.content);
        body.currentMemories=[fact(apiText)];msg.content=JSON.stringify(body);
      }
    }
  });
  const apiText="b".repeat(499);
  const dedup=materialized(apiText," ");
  assert.equal(dedup.maintenance,"VERIFIED_DEDUP");
  assert.deepEqual(dedup.effects,[{action:"dedup",id:id(apiText)}]);
  assert.equal(dedup.persistence,null);
  for(const [text,suffix] of [[apiText,"  "],[apiText,"\t"],["short"," "],[apiText,"x"]])
    assert.equal(materialized(text,suffix).maintenance,"UNKNOWN");
});
