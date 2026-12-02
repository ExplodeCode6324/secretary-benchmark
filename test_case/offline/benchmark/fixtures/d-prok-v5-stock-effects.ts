// Ungraded fixed-Host diagnostic. The only inference endpoint is the loopback fixture.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { buildDeepSeekToolCallSse, buildDeepSeekTextSse } from "../../../online/benchmark/pi/broker.ts";
import { resolveProkBotExecutor, execOnRuntimeHost } from "../../../online/benchmark/prokbot/guest.ts";
import { ProkBotRuntimeSession, inspectProkBotResources } from "../../../online/benchmark/prokbot/runtime.ts";
import { isolatedLima, reverseBroker } from "../../../online/benchmark/operator/prok-tunnel.ts";
import { checkProkV5Group, prokV5IncomingAddress, type ProkV5Call } from "../../../online/benchmark/operator/prok-v5-policy.ts";
import { prokV5ProbeOutcomes, verifyProkV5Evidence, type ProkV5Snapshot, type ProkV5EvidenceRow } from "../../../online/benchmark/operator/prok-v5-evidence.ts";

const [output] = process.argv.slice(2);
assert.ok(output, "Supply a fresh private evidence directory");
fs.mkdirSync(output, {mode:0o700});
const save = (name:string, value:unknown) => fs.writeFileSync(path.join(output,name), JSON.stringify(value), {flag:"wx",mode:0o600});
const executor = resolveProkBotExecutor(), runtime = new ProkBotRuntimeSession(executor);
const project = "prokb-effects-"+randomUUID().slice(0,8), capability = randomUUID(), run = randomUUID();
const eventText = "Public stock tool exercise. Record the fixture notes and check their pages.";
const logFact = "The stock fixture has an ordinary log entry.", noteFact = "The stock fixture has a note.";
const longFact = "u".repeat(497)+"🙂X"+"discarded suffix";
const trailingBoundary="b".repeat(499)+" more";
const stableFact = "The stock fixture retained another entry.";
let bot="", turn=0, firstError:unknown;
let pending: {request:string;calls:ProkV5Call[]}|undefined;
const rows:ProkV5EvidenceRow[]=[], outcomes:string[][]=[];
const update = (id:string, action:string, fact:string, tier?:string) => ({id,name:"update_state",argumentsJson:JSON.stringify({target:"memory",scope:"agent",action,fact,...(tier?{tier}:{})})});
const read = (id:string, file:string, window:Record<string,number>={}) => ({id,name:"Read",
  argumentsJson:JSON.stringify({path:"/data/runtime/host-data/agents/"+bot+"/memory/"+file,...window})});
function record(snapshot:ProkV5Snapshot, probe?:ProkV5EvidenceRow["probe"]) {
  const row:ProkV5EvidenceRow={ordinal:rows.length+1,run,agent:bot,device:snapshot.device,sequence:1,eventText,kind:probe?"probe":"begin",snapshot,probe};
  const candidate=[...rows,row];
  verifyProkV5Evidence(candidate);
  const result=prokV5ProbeOutcomes(candidate).map(o=>o.outcome);
  rows.push(row);
  return result;
}
const rounds=()=>[
  [update("profile","write",longFact,"profile"),update("log","write",logFact,"log"),update("note","write",noteFact,"note"),update("clamped-space","write",trailingBoundary,"profile")],
  [update("remark","write",longFact,"profile"),update("other","write",stableFact,"profile")],
  [update("forget","forget",longFact),update("absent-fact","forget","This fixture fact was never added.")],
  [read("positive-page","profile.md",{offset:1,limit:2}),read("negative-page","log/2000-01.md",{offset:-2})],
  [read("missing","log/1999-12.md"),{id:"done",name:"SendToUser",argumentsJson:JSON.stringify({type:"text",content:"Completed the public tool exercise."})}],
];
const server=http.createServer(async(req,res)=>{
  try {
    assert.equal(req.headers.authorization,"Bearer "+capability);
    if(firstError){res.writeHead(409,{"x-should-retry":"false"}).end();return;}
    const chunks:Buffer[]=[];for await(const b of req)chunks.push(b);
    const bytes=Buffer.concat(chunks), wire=JSON.parse(bytes.toString());
    if (!wire.tools?.some((t:any)=>t.function?.name==="update_state")) {res.writeHead(409).end();return;}
    const n=turn++;
    fs.writeFileSync(path.join(output,"main-"+n+".wire"),bytes,{flag:"wx",mode:0o600});
    assert.ok(n<=rounds().length,"Unexpected main retry");
    const snapshot=await runtime.operatorEvidence();save("sample-"+n+".json",snapshot);
    const incomingAddress=prokV5IncomingAddress(wire.messages,eventText);
    assert.ok(incomingAddress);
    const common={role:"main_chat",phase:"formal",sequence:1,agent:bot,run,eventText,incomingAddress,messages:wire.messages};
    if (pending) {
      const owner=pending;
      const resultStart=wire.messages.findIndex((m:any)=>m.role==="assistant"&&m.tool_calls?.[0]?.id===owner.calls[0].id);
      assert.ok(resultStart>=0);
      outcomes.push(record(snapshot,{...common,...owner,stage:"after-result",resultStart}));
    }
    if (!n) {
      for (const args of [{},{offset:1,limit:600}] as Record<string,number>[]) {
        const calls=[read("over","log/2000-01.md",args)];
        checkProkV5Group(calls,common);
        assert.throws(()=>record(snapshot,{...common,stage:"before-release",request:"oversize",calls}),/READ_WINDOW_BYTES/);
      }
    }
    const calls=rounds()[n];pending=undefined;
    let sse:string;
    if(calls){
      const request=String(n);
      checkProkV5Group(calls,common);
      record(snapshot,{...common,stage:"before-release",request,calls});
      pending={request,calls};
      sse=buildDeepSeekToolCallSse({model:wire.model,toolCalls:calls.map(c=>({id:c.id,name:c.name,arguments:JSON.parse(c.argumentsJson)}))});
    } else sse=buildDeepSeekTextSse({model:wire.model,content:"Fixture turn complete."});
    res.writeHead(200,{"content-type":"text/event-stream"}).end(sse);
  }catch(err){
    firstError??=err;
    res.writeHead(409,{"x-should-retry":"false"}).end();
  }
});
server.listen(0,"127.0.0.1");await once(server,"listening");
const tunnel=await reverseBroker(isolatedLima(executor),(server.address() as import("node:net").AddressInfo).port,AbortSignal.timeout(180_000));
let started=false;
try {
  const start=await runtime.start({project,operatorOwner:randomUUID().replaceAll("-",""),disableMultitask:true,contextWindowTokens:65536,
    summaryThresholdTokens:56000,model:"deepseek-v4.1-flash",brokerMode:"external",externalBrokerCapability:capability,
    externalBrokerUrl:"http://127.0.0.1:"+tunnel.guestPort+"/role/native/v1",startupTimeoutSec:60});
  started=true;bot=start.bot.agentId;assert.ok(start.isolation.boxInternetBlocked&&start.isolation.hostInternetBlocked);
  // Prepare a fresh, owned read corpus before the first native event. No memory fact or origin is seeded.
  const seed='const fs=require("node:fs"),path=require("node:path"),root=path.join("/data/runtime/host-data/agents",process.argv[1],"memory/log");fs.mkdirSync(root,{recursive:true});fs.writeFileSync(path.join(root,"2000-01.md"),("public read fixture "+"x".repeat(100)+"\\n").repeat(570),{flag:"wx"});';
  execOnRuntimeHost(executor,"docker",["exec",project+"-host","node","-e",seed,bot]);
  const initial=await runtime.operatorEvidence();assert.ok(initial.own["log/2000-01.md"].bytes>65536);
  save("initial.json",initial);record(initial);
  await runtime.deliver({sequence:1,text:eventText,timeoutSec:68,observeWhileRunning:true});
  assert.ifError(firstError);
  assert.equal(outcomes.length,5);
  assert.deepEqual(outcomes[0],["EXPLICIT_TOOL_WRITE","EXPLICIT_TOOL_WRITE","EXPLICIT_TOOL_WRITE","EXPLICIT_TOOL_WRITE"]);
  assert.deepEqual(outcomes.slice(1),[["EXPLICIT_REMARK","EXPLICIT_TOOL_WRITE"],["EXPLICIT_TOOL_FORGET","NOT_FOUND"],["READ_ATTESTED","READ_ATTESTED"],["READ_ABSENT","NATIVE_RESULT"]]);
  const storedLong=rows.find(r=>r.probe?.stage==="after-result")!.snapshot.api.find(f=>f.kind==="profile" && f.content.startsWith("u"));
  assert.equal(storedLong?.content,longFact.slice(0,500));
  assert.equal(storedLong.content.length,500);
  assert.equal([...storedLong.content].length,499);
  const first=rows.find(r=>r.probe?.stage==="after-result")!.snapshot;
  const line=Buffer.from(first.own["profile.md"].base64,"base64").toString("utf8").split("\n").find(s=>s.includes("b".repeat(499)));
  assert.ok(line?.endsWith(trailingBoundary.slice(0,500)));
  assert.ok(first.api.some(f=>f.content==="b".repeat(499)));
  assert.ok(!rows.at(-1)!.snapshot.api.some(f=>f.content.includes("discarded suffix")));
  console.log(JSON.stringify({externalCalls:0,dispatchedGroups:5,overBoundRefusals:2,selectedFileBytes:initial.own["log/2000-01.md"].bytes,outcomes}));
}finally{
  if(started){await runtime.stop();const rest=inspectProkBotResources(executor,{project});assert.ok(!rest.containers.length&&!rest.networks.length&&!rest.volumes.length);}
  await tunnel.close();server.closeAllConnections();server.close();
  save("outcomes.json",{outcomes,firstError:firstError instanceof Error?firstError.message:null});
}
