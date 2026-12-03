import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { deepSeekGateway } from "../../../online/benchmark/operator/deepseek.ts";
import { comparisonProfile } from "../../../online/benchmark/operator/native-profile.ts";
import { goWorkRoute } from "../../../online/benchmark/operator/comparison.ts";
import { prokV8System } from "../../../online/benchmark/operator/prok-zero-reasoning.ts";
import { archivedProkV5Turn } from "../../../online/benchmark/operator/prok-v5-turns.ts";
import { prokFeedbackSummary, prokV5ProbeOutcomes, verifyProkV5Evidence, type ProkV5EvidenceRow } from "../../../online/benchmark/operator/prok-v5-evidence.ts";
import { prokV8TextErrors } from "../../../online/benchmark/operator/prok-v8-feedback.ts";
import { sha } from "../../../online/benchmark/io.ts";

// Private actual native declarations are supplied by the executor; never publish raw dialogue.
const declarationSource=process.env.PROK_V8_NATIVE_WIRE;
assert.ok(declarationSource,"Set PROK_V8_NATIVE_WIRE to the preserved native request; tools only are consumed");
const declarations=JSON.parse(fs.readFileSync(declarationSource,"utf8")).tools;

const cases = [
  [{type:"text"}, "NATIVE_INVALID_SEND_TEXT_CONTENT"],
  [{type:"text",content:"Bounded valid content",url:"https://example.org"}, "NATIVE_INVALID_SEND_TEXT_URL"],
  [{type:"text",url:"inert"}, "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT"],
] as const;

test("v8 gateway observes third native error on fourth inbound before refusing another reservation or provider call",async()=>{
  let received=0;
  const upstream=http.createServer(async(req,res)=>{
    for await(const _ of req){}
    const [args]=cases[received++];
    const id=randomUUID(), call={id:randomUUID(),type:"function",index:0,function:{name:"SendToUser",arguments:JSON.stringify(args)}};
    const frame=(delta:object,finish_reason:string|null,extra={})=>"data: "+JSON.stringify({id,model:goWorkRoute.model,object:"chat.completion.chunk",choices:[{index:0,delta,finish_reason}],...extra})+"\n\n";
    const usage={prompt_tokens:20,completion_tokens:3,total_tokens:23,cost:0,completion_tokens_details:{reasoning_tokens:0},opencode:{billing_source:"go",list_cost:0,tokens:{reasoning:0}}};
    res.writeHead(200,{"content-type":"text/event-stream"}).end(frame({role:"assistant",tool_calls:[call]},null)+frame({},"tool_calls",{usage})+"data: [DONE]\n\n");
  });
  upstream.listen(0,"127.0.0.1");await once(upstream,"listening");
  const qa=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"prok-v8-broker-"));
  const root=path.join(qa,randomUUID());fs.mkdirSync(root);
  const config=comparisonProfile({system:prokV8System,phase:"smoke",cohort:"v8-broker",runtimeDigest:"a".repeat(64),
    endpoint:"http://127.0.0.1:"+(upstream.address() as import("node:net").AddressInfo).port+"/chat/completions",rehearsalWorkProfile:goWorkRoute.profile});
  const gate=await deepSeekGateway(root,{config,maxWireBytes:524288},new AbortController().signal);
  const agent=randomUUID(),eventText=config.timeline[0].text,rows:ProkV5EvidenceRow[]=[];
  const add=(probe?:any)=>{
    const ordinal=rows.length+1;
    rows.push({ordinal,run:path.basename(root),agent,device:"fixture-device",sequence:1,eventText,kind:probe?"probe":"begin",
      snapshot:{agent,device:"fixture-device",at:new Date(Date.UTC(2026,11,3)+ordinal*100).toISOString(),host:{containerId:"fixture-host",pid:1,startedAt:"2026-12-03T00:00:00Z"},
        protectedDigest:"unchanged",own:{},api:[],users:probe?[{id:"t1u",textHash:sha(eventText),reactions:[]}]:[]},...(probe?{probe}:{})});
  };
  try{
    gate.bindProkAgent(agent);add();
    gate.bindProkV5Witness(async probe=>{add(probe);verifyProkV5Evidence(rows,undefined,"v8");return {ordinal:rows.length,outcomes:prokV5ProbeOutcomes(rows,"v8")};});
    gate.begin(1,[]);
    const messages:any[]=[{role:"user",content:"<user_query>\n[t1u]\n"+eventText+"\n</user_query>"}];
    const body=()=>({model:goWorkRoute.model,stream:true,reasoning_effort:"low",thinking:{type:"enabled"},stream_options:{include_usage:true},
      tools:declarations,messages});
    const cap=gate.roles.native;
    const send=()=>fetch(cap.baseUrl+"/chat/completions",{method:"POST",headers:{authorization:"Bearer "+cap.token,"content-type":"application/json"},body:JSON.stringify(body())});
    for(let i=0;i<3;i++){
      const response=await send();const raw=Buffer.from(await response.arrayBuffer());assert.equal(response.status,200,raw.toString()+" / "+gate.firstFailure);
      const parsed=archivedProkV5Turn(raw,goWorkRoute.model)!;
      const call=parsed.calls[0];
      messages.push({role:"assistant",content:parsed.content,tool_calls:[{id:call.id,type:"function",function:{name:call.name,arguments:call.argumentsJson}}]},
        {role:"tool",tool_call_id:call.id,content:'<cursor_untrusted_data_1337 source="SendToUser">\n'+prokV8TextErrors[cases[i][1]]+'\n</cursor_untrusted_data_1337>'});
    }
    assert.equal(prokFeedbackSummary(rows,"v8").observed,2);
    const fourth=await send();await fourth.arrayBuffer();assert.equal(fourth.status,409);
    assert.equal(received,3);assert.match(gate.firstFailure!,/allowance exhausted/);
    const summary=prokFeedbackSummary(rows,"v8");assert.equal(summary.admitted,3);assert.equal(summary.observed,3);assert.equal(summary.unobserved,0);
    assert.deepEqual(summary.calls.map(c=>c.admission),cases.map(c=>c[1]));
    const names=fs.readdirSync(path.join(root,"transport"));
    assert.equal(names.filter(n=>n.endsWith(".request.json")).length,3);
    assert.equal(names.filter(n=>n.endsWith(".effects.json")).length,3);
    assert.equal(names.filter(n=>n.endsWith(".native-wire")).length,4);
    for(const name of names.filter(n=>n.endsWith(".response.json"))){const response=JSON.parse(fs.readFileSync(path.join(root,"transport",name),"utf8"));assert.ok(cases.some(c=>c[1]===response.v5Group.admission));}
  }finally{
    await gate.close();upstream.closeAllConnections();await new Promise<void>(done=>upstream.close(()=>done()));fs.rmSync(qa,{recursive:true,force:true});
  }
});
