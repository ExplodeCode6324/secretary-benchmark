import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {deepSeekGateway} from "../../online/benchmark/operator/deepseek.ts";
import {comparisonProfile} from "../../online/benchmark/operator/native-profile.ts";
import {goWorkRoute} from "../../online/benchmark/operator/comparison.ts";
import {prokV5System} from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import {buildDeepSeekTextSse} from "../../online/benchmark/pi/broker.ts";

test("v5 role caps deny an unpinned dreaming wire and automatic compaction before dispatch",async()=>{
  let received=0;
  const upstream=http.createServer(async(req,res)=>{
    for await(const _ of req) {}
    received++;
    res.writeHead(200,{"content-type":"text/event-stream"}).end(buildDeepSeekTextSse({model:goWorkRoute.model,content:"{}",reasoningContent:"fixture"}));
  });
  upstream.listen(0,"127.0.0.1");
  await once(upstream,"listening");
  const qa=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"prok-v5-role-"));
  try {
    for(const variant of ["dream","automatic","forced","extraction-cap"]){
      const root=path.join(qa,randomUUID());fs.mkdirSync(root);
      const phase=variant==="dream"?"formal":"smoke";
      const config=comparisonProfile({system:prokV5System,phase,cohort:"v5-role-qa",runtimeDigest:"a".repeat(64),
        endpoint:"http://127.0.0.1:"+(upstream.address() as import("node:net").AddressInfo).port+"/chat/completions",rehearsalWorkProfile:goWorkRoute.profile});
      const gate=await deepSeekGateway(root,{config,maxWireBytes:524288},new AbortController().signal);
      const before=received, stages:string[]=[];
      try{
        gate.bindProkAgent(randomUUID());gate.bindProkV5Witness(async p=>{stages.push(p.role+"/"+p.stage);return {synthetic:true};});
        gate.begin(1,[]);
        if(variant==="forced")gate.setProkV5Compaction(1,true);
        const cap=gate.roles.native;
        const send=async(attempt:number)=>{
          const summary=variant==="automatic"||variant==="forced";
          const sys=variant==="dream"?"Dreaming memory consolidation":summary?"Conversation summary":"<<SAND_MEMORY_SYNTHESIS_V1>>";
          const req={model:goWorkRoute.model, stream:true,reasoning_effort:"low",thinking:{type:"enabled"},
            stream_options:{include_usage:true},...(summary?{max_tokens:32000}:{}),messages:[{role:"system",content:sys},{role:"user",content:"fixture "+attempt}]};
          const response=await fetch(cap.baseUrl+"/chat/completions",{method:"POST",headers:{authorization:"Bearer "+cap.token,"content-type":"application/json"},body:JSON.stringify(req)});
          await response.arrayBuffer();return response.status;
        };
        if(variant==="extraction-cap"){
          assert.equal(await send(1),200);assert.equal(await send(2),200);assert.equal(await send(3),409);
          assert.equal(received-before,2);
          assert.equal(stages.filter(s=>s==="memory_extraction/request").length,2);
          assert.equal(stages.filter(s=>s==="memory_extraction/before-release").length,2);
          assert.match(gate.firstFailure!,/allowance exhausted/);
        } else if(variant==="forced"){
          assert.equal(await send(1),200);assert.equal(received-before,1);gate.setProkV5Compaction(1,false);
        } else {
          assert.equal(await send(1),409);
          assert.equal(received,before);
          assert.match(gate.firstFailure!,variant==="dream"?/ROLE_NOT_ADMITTED/:/UNALLOCATED_AUTOMATIC_SUMMARY/);
        }
      }finally{await gate.close();}
    }
  }finally{
    upstream.closeAllConnections();await new Promise<void>(ok=>upstream.close(()=>ok()));
    fs.rmSync(qa,{recursive:true,force:true});
  }
});
