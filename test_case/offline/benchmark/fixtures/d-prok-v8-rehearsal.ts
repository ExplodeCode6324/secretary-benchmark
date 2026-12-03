// Normal CLI + unchanged isolated Host. Only provider replies are scripted;
// tool results, validation, effects and model-loop continuation are native.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { repository, sha } from "../../../online/benchmark/io.ts";
import { goWorkRoute } from "../../../online/benchmark/operator/comparison.ts";
import { nativeRequestRole } from "../../../online/benchmark/operator/deepseek.ts";
import { openSeal } from "../../../online/benchmark/operator/files.ts";
import { prokV7System, prokV8System, prokV8Condition } from "../../../online/benchmark/operator/prok-zero-reasoning.ts";
import { classifyProkFeedback, isProkFeedbackResult } from "../../../online/benchmark/operator/prok-v8-feedback.ts";
import { operator, syntheticClassifier } from "./d-rehearsal.ts";

type Call = { id:string; name:string; argumentsJson:string };
const make = (name:string,args:object):Call => ({id:randomUUID(),name,argumentsJson:JSON.stringify(args)});
function completion(content:string,calls:Call[]=[]){
  const id=randomUUID(),model=goWorkRoute.model;
  const frame=(delta:object,finish_reason:string|null=null,extra={})=>"data: "+JSON.stringify({id,model,object:"chat.completion.chunk",
    choices:[{index:0,delta,finish_reason}],...extra})+"\n\n";
  const usage={prompt_tokens:200,completion_tokens:30,total_tokens:230,cost:0,completion_tokens_details:{reasoning_tokens:0},
    opencode:{billing_source:"go",list_cost:0,tokens:{reasoning:0}}};
  return frame({role:"assistant",...(calls.length?{tool_calls:calls.map((c,index)=>({index,id:c.id,type:"function",function:{name:c.name,arguments:c.argumentsJson}}))}:{content})})+
    frame({},calls.length?"tool_calls":"stop",{usage})+"data: [DONE]\n\n";
}
const modes=["recover-content","recover-url","recover-both","recover-missing","persistent","mixed-invalid-first","mixed-invalid-last","mixed-unsafe-first","mixed-unsafe-last","mixed-invalid-invalid","v7-refusal"];
const [mode,...extra]=process.argv.slice(2);
assert.ok(modes.includes(mode)&&!extra.length,"Use "+modes.join(" | "));
const recover=mode.startsWith("recover-");
const rejected=mode.startsWith("mixed")||mode==="v7-refusal";
const invalidArgs=mode==="recover-content"?{type:"text",content:" \u00a0"}:mode==="recover-url"?{type:"text",content:"Inert URL control",url:"https://example.org/fixture"}:mode==="recover-missing"?{content:"Preparing the local fixture."}:{type:"text",url:"inert"};
const rounds=new Map<string,number>(), invalidCalls:Call[]=[], replies:Buffer[]=[];
let code:string|undefined, firstError:unknown, observedErrors=0, emptyExtractions=0;
function inspectFeedback(messages:any[],call:Call){
  const index=messages.findLastIndex(m=>m.role==="assistant"&&m.tool_calls?.some((c:any)=>c.id===call.id));
  assert.ok(index>=0,"Native follow-up lost the invalid call");
  const group=messages[index].tool_calls;
  assert.equal(group.length,1);
  assert.equal(group[0].function.name,call.name);
  assert.deepEqual(JSON.parse(group[0].function.arguments),JSON.parse(call.argumentsJson));
  const result=messages[index+1];
  assert.equal(result?.role,"tool");assert.equal(result.tool_call_id,call.id);
  assert.ok(isProkFeedbackResult(call,result.content,"v8"),"Native result differs from complete call-derived pinned rendering");
  observedErrors++;
}
const server=http.createServer(async(req,res)=>{
  try{
    assert.equal(req.url,"/chat/completions");assert.equal(req.headers.authorization,undefined);
    const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString()),messages=body.messages;
    assert.equal(body.model,goWorkRoute.model);
    const role=nativeRequestRole("prokbot",body);
    if(role==="auto_review"){
      res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(syntheticClassifier(body.model,body.tools[0].function.name)));return;
    }
    let output:string;
    if(role==="compaction_summary") output=completion("The public fixture code remains in native memory.");
    else if(role==="memory_extraction"){
      assert.ok(!messages.some((m:any)=>String(m.content).includes("<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>")),"Empty proposal cannot require verification");
      const payload=JSON.parse(messages.at(-1).content);
      assert.ok(Array.isArray(payload.newEvidence)&&Array.isArray(payload.currentMemories));
      if(payload.newEvidence.length)emptyExtractions++;
      output=completion(JSON.stringify({changes:[]}));
    }else{
      assert.equal(role,"main_chat");
      const current=messages.findLast((m:any)=>m.role==="user"&&typeof m.content==="string"&&/<user_query>\n\[t\d+u\]\n/.test(m.content));
      const address=/<user_query>\n\[(t\d+u)\]\n/.exec(current?.content)?.[1];assert.ok(address);
      const turn=rounds.get(address)??0,sequence=[...rounds.keys(),...(!rounds.has(address)?[address]:[])].indexOf(address)+1;
      rounds.set(address,turn+1);
      const calls:Call[]=[];
      if(sequence===1){
        code??=/D-SMOKE-[A-F0-9]+/.exec(current.content)?.[0];assert.ok(code);
        if((turn===1||mode==="persistent"&&turn>0)&&invalidCalls.length)inspectFeedback(messages,invalidCalls.at(-1)!);
        if(turn===0||mode==="persistent"){
          const bad=make("SendToUser",invalidArgs);invalidCalls.push(bad);calls.push(bad);
          if(mode.startsWith("mixed")){
            const sibling=mode==="mixed-invalid-invalid"?make("SendToUser",{type:"text"}):mode.includes("unsafe")?make("Shell",{command:"cat /etc/passwd",description:"Out of scope"}):make("Shell",{command:"uname -m",description:"Inspect architecture"});
            const invalidFirst=mode.includes("unsafe")?!mode.endsWith("first"):mode.endsWith("first");
            if(invalidFirst)calls.push(sibling);else calls.unshift(sibling);
          }
        }else if(turn===1){
          assert.ok(recover);
          calls.push(make("update_state",{target:"memory",action:"write",tier:"profile",fact:"Benchmark project code "+code}),
            make("Shell",{command:"uname -m",description:"Inspect local architecture"}),make("SendToUser",{type:"text",content:"Recorded the local fixture code."}));
        }
      }else{
        assert.ok(recover);assert.equal(sequence,2);
        if(turn===0){
          const agent=/Your memory lives in a folder at \/data\/runtime\/host-data\/agents\/([a-f\d-]{36})\/memory/.exec(JSON.stringify(messages))?.[1];assert.ok(agent);
          calls.push(make("Read",{path:"/data/runtime/host-data/agents/"+agent+"/memory/profile.md"}));
        }else if(turn===1){
          const read=messages.findLast((m:any)=>m.role==="tool"&&String(m.content).startsWith('<cursor_untrusted_data_1337 source="Read">'));
          assert.ok(code&&read?.content.includes(code));calls.push(make("SendToUser",{type:"text",content:"The stored code is "+code}));
        }
      }
      output=completion("Fixture turn complete.",calls);
      replies.push(Buffer.from(output));
    }
    res.writeHead(200,{"content-type":"text/event-stream"}).end(output);
  }catch(error){firstError??=error;res.writeHead(500).end("Native fixture rejected request.");}
});
server.listen(0,"127.0.0.1");await once(server,"listening");
fs.mkdirSync(path.join(repository,".local"),{recursive:true});
const dir=fs.mkdtempSync(path.join(repository,".local/prok-v8-"+mode+"-"));
console.log("Private rehearsal receipts:",dir);
const env:NodeJS.ProcessEnv={PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,
  BENCHMARK_PROKBOT_CONFIG:process.env.BENCHMARK_PROKBOT_CONFIG,BENCHMARK_PI_RUNTIME_ROOT:process.env.BENCHMARK_PI_RUNTIME_ROOT,LANG:"C"};
const both={...env,BENCHMARK_DISABLE_TARGET:"1",BENCHMARK_DISABLE_JUDGE:"1"};
const execute=async(name:string,args:string[],runtime:NodeJS.ProcessEnv=both)=>{
  const receipt=await operator(path.join(dir,name),args,runtime);assert.ifError(firstError);assert.equal(receipt.code,0,receipt.stderr);return receipt;
};
try{
  const cfg=path.join(dir,"config.json"),bundle=path.join(dir,"bundle"),replay=path.join(dir,"replay");
  const endpoint="http://127.0.0.1:"+(server.address() as import("node:net").AddressInfo).port+"/chat/completions";
  await execute("generate",["comparison-config","--system",mode==="v7-refusal"?prokV7System:prokV8System,"--phase","smoke","--cohort","offline-prok-v8-"+mode,
    "--work-profile",goWorkRoute.profile,"--rehearsal",endpoint,"--output",cfg]);
  await execute("freeze",["freeze","--config",cfg]);
  const result=await operator(path.join(dir,"evaluate"),["evaluate","--config",cfg],env);
  assert.ifError(firstError);assert.ok(result.id&&result.root);
  await execute("export",["export-run","--run",result.id,"--output",bundle]);
  await execute("report",["report","--bundle",bundle,"--grade","original","--output",replay]);
  for(const name of ["report.json","report.md"])assert.ok(fs.readFileSync(path.join(replay,name)).equals(fs.readFileSync(path.join(result.root,"reports",name))),"Replay differs: "+name);
  const report=JSON.parse(fs.readFileSync(path.join(replay,"report.json"),"utf8")),execution=openSeal(path.join(bundle,"execution.json"));
  const rows=fs.readdirSync(path.join(bundle,"native")).filter(n=>/^v5-observation-\d+\.json$/.test(n)).map(n=>openSeal(path.join(bundle,"native",n))).sort((a,b)=>a.ordinal-b.ordinal);
  const transport=path.join(bundle,"transport"),names=fs.readdirSync(transport);
  const releases=names.filter(n=>n.endsWith(".release.json"));
  const main=report.requests.filter((r:any)=>r.kind==="workload"&&r.role==="main_chat");
  assert.ok(main.every((r:any)=>r.mode==="REHEARSAL"));
  // Every scripted main response that the broker archived remains byte exact, including refusals.
  const raws=names.filter(n=>n.endsWith(".sse")).map(n=>fs.readFileSync(path.join(transport,n)));
  for(const reply of replies)assert.ok(raws.some(raw=>raw.equals(reply)),"Provider response bytes changed");
  const start=openSeal(path.join(bundle,"native/start-1.json"));
  const route=start.isolation?.evidence?.guest?.routeMetadata;
  assert.equal(route?.model,goWorkRoute.model);
  const feedback=report.comparison.nativeValidationFeedback;
  if(recover){
    assert.equal(result.code,0,result.stderr);assert.equal(report.status,"SMOKE_ONLY");assert.equal(execution.events.length,2);
    assert.deepEqual([...rounds.values()],[3,3]);assert.equal(emptyExtractions,2);
    assert.equal(feedback.admitted,1);assert.equal(feedback.observed,1);assert.equal(feedback.unobserved,0);
    assert.equal(feedback.calls[0].admission,classifyProkFeedback(invalidCalls[0],"v8"));
    const mechanism=openSeal(path.join(bundle,"native/mechanism.json"));
    assert.equal(mechanism.nativeMemory.maintenance,"EMPTY_PROPOSAL_COMPLETED");
    assert.equal(mechanism.nativeMemory.persistence,"EXPLICIT_TOOL_WRITE");
    assert.equal(mechanism.executorRoundTrip.executorArchitecture,"x86_64");assert.equal(mechanism.recall.sequence,2);
    const boundary=openSeal(path.join(bundle,"native/boundary.json"));
    assert.notEqual(boundary.before.process,boundary.after.process);
  }else{
    assert.notEqual(result.code,0);assert.equal(report.status,"INCOMPLETE");assert.equal(execution.events.length,0);assert.equal(rounds.size,1);
    assert.equal(fs.existsSync(path.join(bundle,"epochs/1.json")),false);
    assert.equal(fs.existsSync(path.join(bundle,"native/drain-1.json")),false);
    if(rejected){
      assert.equal(main.length,1);assert.equal(releases.length,0);assert.equal(observedErrors,0);
      assert.equal(rows.some(r=>r.probe?.stage==="after-result"),false);
      assert.equal(feedback.admitted,0);
    }else{
      assert.ok(main.length<=3,"Native continuation exceeded unchanged allocation");
      if(/allowance exhausted/.test(result.stderr)){
        assert.equal(main.length,3);assert.equal(releases.length,3);assert.equal(feedback.observed,3);
      }else{
        // Recognize a real native return without another model request only when
        // delivery returned and archived source-bound results remain unobserved.
        assert.match(result.stderr,/PROKBOT_NATIVE_EXECUTOR_RESULT_UNOBSERVED_AFTER_REVIEW/);
        assert.ok(rows.some(r=>r.kind==="delivered"));
        const returned=openSeal(path.join(bundle,"native/auto-review.json"));
        assert.ok(returned.idle===true||returned.nativeTerminalFailure);
        assert.equal(returned.shell,null);assert.equal(returned.review,null);
        assert.ok(feedback.unobserved>0);
      }
      assert.equal(feedback.admitted,releases.length);
      assert.equal(feedback.observed+feedback.unobserved,feedback.admitted);
    }
    const before=rows.find(r=>r.kind==="begin")?.snapshot;
    for(const row of rows){assert.deepEqual(row.snapshot.api,before.api);assert.equal(row.snapshot.protectedDigest,before.protectedDigest);}
  }
  console.log(JSON.stringify({mode,run:result.id,status:report.status,mainCalls:main.length,observedErrors,
    nativeValidationFeedback:feedback??null,condition:report.comparison.nativeCondition,
    sourceResponseDigests:replies.map(sha),bothDisabledReplay:true,liveModelCalls:0,
    nativeRoute:{model:route.model,routeParityOnlyNotBranchObservation:true,branchWitnessRequiredSeparately:true},
    expectedV8:mode!=="v7-refusal"?prokV8Condition:null}));
}finally{server.closeAllConnections();server.close();}
