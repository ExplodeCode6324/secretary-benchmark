// Loopback-only responses for the ordinary operator CLI and the stock isolated Host.
// This fixture consumes only the current native request. It has no answer key.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { repository } from "../../../online/benchmark/io.ts";
import { goWorkRoute } from "../../../online/benchmark/operator/comparison.ts";
import { nativeRequestRole } from "../../../online/benchmark/operator/deepseek.ts";
import { prokV5System } from "../../../online/benchmark/operator/prok-zero-reasoning.ts";
import { operator, syntheticClassifier } from "./d-rehearsal.ts";

type Action = [name: string, args: Record<string, unknown>];
function completion(content: string, actions: Action[] = []) {
  const id = randomUUID(), model = goWorkRoute.model;
  const frame = (delta: object, finish: string | null = null, extra = {}) =>
    "data: " + JSON.stringify({ id, model, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }], ...extra }) + "\n\n";
  const usage = { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230, cost: 0, completion_tokens_details: {reasoning_tokens:0},
    opencode: {billing_source:"go", list_cost:0, tokens:{reasoning:0}} };
  const tool_calls = actions.map(([name,args], index) => ({index,id:randomUUID(),type:"function",function:{name,arguments:JSON.stringify(args)}}));
  return frame({role:"assistant", ...(actions.length ? {tool_calls} : {content})}) +
    frame({}, actions.length ? "tool_calls" : "stop", {usage}) + "data: [DONE]\n\n";
}

const [phase, ...extra] = process.argv.slice(2);
const emptyRecall=phase==="smoke" && extra.length===1 && extra[0]==="--empty-at-recall";
assert.ok((phase === "smoke" || phase === "formal") && (!extra.length || emptyRecall), "Use smoke [--empty-at-recall] or formal");
let emptyReturned=0, emptyVerified=0;
// Exercise a stock explicit fact whose first clamp leaves one trailing space.
// The subsequent native API and synthesis proposal use its 499-unit parsed text.
const codeFact=(token:string)=>emptyRecall ? ("Benchmark project code "+token).padEnd(499,"x") : "Benchmark project code "+token;
const rounds = new Map<string, number>();
let code: string | undefined;
let firstError: unknown;
const server = http.createServer(async (req,res) => {
  try {
    assert.equal(req.url,"/chat/completions");
    assert.equal(req.headers.authorization, undefined);
    const chunks: Buffer[]=[];
    for await (const b of req) chunks.push(b);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(body.model,goWorkRoute.model);
    const msgs = body.messages;
    const role = nativeRequestRole("prokbot",body);
    if (role === "auto_review") {
      assert.equal(phase,"smoke");
      res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(syntheticClassifier(body.model,body.tools[0].function.name)));
      return;
    }
    let result: string;
    if (role === "compaction_summary") {
      result = completion("The isolated Bot retained the synthetic public conversation.");
    } else if (role === "memory_extraction") {
      if (msgs.some((m:any)=>String(m.content).includes("<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>"))) {
        if(emptyReturned) emptyVerified++;
        result = completion(JSON.stringify({approved:true}));
      } else {
        const payload = JSON.parse(msgs.at(-1).content);
        const event = payload.newEvidence?.at(-1);
        assert.ok(typeof event?.id === "string" && typeof event?.user === "string", "No current native extraction evidence");
        const match = /D-SMOKE-[A-F0-9]+/.exec(event.user);
        const content = match ? codeFact(match[0]) : event.user;
        if(emptyRecall && rounds.size===2){
          emptyReturned++;
          result=completion(JSON.stringify({changes:[]}));
        } else result = completion(JSON.stringify({changes:[{action:"create",content,kind:"profile",sourceEvidenceIds:[event.id]}]}));
      }
    } else {
      assert.equal(role,"main_chat");
      const current = msgs.findLast((m:any)=>m.role === "user" && typeof m.content === "string" && /<user_query>\n\[t\d+u\]\n/.test(m.content));
      const address = /<user_query>\n\[(t\d+u)\]\n/.exec(current?.content)?.[1];
      assert.ok(address,"Missing native current user address");
      const turn = rounds.get(address) ?? 0;
      rounds.set(address, turn+1);
      const sequence = [...rounds.keys()].indexOf(address)+1;
      const actions: Action[]=[];
      const send = (text:string): Action => ["SendToUser",{type:"text",content:text}];
      if (phase==="smoke" && sequence===1 && turn===0) {
        code=/D-SMOKE-[A-F0-9]+/.exec(current.content)?.[0];assert.ok(code);
        actions.push(["update_state",{target:"memory",action:"write",tier:"profile",fact:codeFact(code)+(emptyRecall?" clipped suffix":"")}],
          ["Shell",{command:"uname -m",description:"Inspect local architecture"}],send("Recorded the fixture code."));
      } else if (phase==="smoke" && sequence===2 && turn===0) {
        const agent=/Your memory lives in a folder at \/data\/runtime\/host-data\/agents\/([a-f\d-]{36})\/memory/.exec(JSON.stringify(msgs))?.[1];
        assert.ok(agent); actions.push(["Read",{path:"/data/runtime/host-data/agents/"+agent+"/memory/profile.md"}]);
      } else if (phase==="smoke" && sequence===2 && turn===1) {
        const found = msgs.findLast((m:any)=>m.role==="tool" && String(m.content).startsWith('<cursor_untrusted_data_1337 source="Read">'));
        assert.ok(code && found?.content.includes(code),"Native Read did not return the stored code");
        actions.push(send("The stored project code is "+code));
      } else if (phase==="formal" && turn===0) {
        if ([1,3,4].includes(sequence)) actions.push(["ReactToMessage",{message_address:address,emoji:"👍"}]);
        actions.push(send("Synthetic local fixture reply."));
      }
      result=completion("Fixture turn complete.",actions);
    }
    res.writeHead(200,{"content-type":"text/event-stream"}).end(result);
  } catch (error) {firstError ??= error;res.writeHead(500).end("Loopback fixture rejected the native request.");}
});
server.listen(0,"127.0.0.1");await once(server,"listening");
const dir=fs.mkdtempSync(path.join(repository,".local/prok-v5-"+phase+"-"));
console.log("Private rehearsal receipts:",dir);
const env={PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,BENCHMARK_PROKBOT_CONFIG:process.env.BENCHMARK_PROKBOT_CONFIG,
  BENCHMARK_PI_RUNTIME_ROOT:process.env.BENCHMARK_PI_RUNTIME_ROOT,LANG:"C"};
const both={...env,BENCHMARK_DISABLE_TARGET:"1",BENCHMARK_DISABLE_JUDGE:"1"};
const run=async(name:string,args:string[],runtime:NodeJS.ProcessEnv=env)=>{
  const result=await operator(path.join(dir,name),args,runtime);
  assert.ifError(firstError);assert.equal(result.code,0,result.stderr);return result;
};
try {
  const endpoint="http://127.0.0.1:"+(server.address() as import("node:net").AddressInfo).port+"/chat/completions";
  const cfg=path.join(dir,"config.json"),bundle=path.join(dir,"bundle"),replay=path.join(dir,"replay");
  await run("generate",["comparison-config","--system",prokV5System,"--phase",phase,"--cohort","offline-prok-v5-"+phase,
    "--work-profile",goWorkRoute.profile,"--rehearsal",endpoint,"--output",cfg],both);
  await run("freeze",["freeze","--config",cfg],both);
  const result=emptyRecall ? await operator(path.join(dir,"evaluate"),["evaluate","--config",cfg],env) :
    await run("evaluate",["evaluate","--config",cfg]);
  if(emptyRecall){
    assert.ifError(firstError);
    assert.notEqual(result.code,0);
    assert.match(result.stderr,/PROKBOT_V5_MAINTENANCE_UNKNOWN/);
    assert.deepEqual([rounds.size,emptyReturned,emptyVerified],[2,1,0]);
  }
  assert.ok(result.id && result.root);
  await run("export",["export-run","--run",result.id,"--output",bundle],both);
  await run("report",["report","--bundle",bundle,"--grade","original","--output",replay],both);
  for(const name of ["report.json","report.md"]) assert.ok(fs.readFileSync(path.join(replay,name)).equals(fs.readFileSync(path.join(result.root,"reports",name))));
  const report=JSON.parse(fs.readFileSync(path.join(replay,"report.json"),"utf8"));
  assert.equal(report.status,emptyRecall?"INCOMPLETE":phase==="smoke"?"SMOKE_ONLY":"COMPLETE");
  assert.equal(rounds.size, phase==="smoke"?2:6);
  if(phase==="formal"){
    const diagnostic=JSON.parse((await run("regrade",["regrade","--bundle",bundle],{...env,BENCHMARK_DISABLE_TARGET:"1"})).stdout);
    const dest=path.join(dir,"diagnostic");
    await run("diagnostic",["report","--bundle",bundle,"--grade",diagnostic.grade,"--output",dest],both);
    for(const name of ["report.json","report.md"]) assert.ok(fs.readFileSync(path.join(dest,name)).equals(fs.readFileSync(path.join(bundle,"reports",diagnostic.grade,name))));
  }
  console.log(JSON.stringify({status:report.status,run:result.id,inputsSeen:rounds.size,coverage:report.coverage,...(emptyRecall?{emptyReturned,emptyVerified}: {})}));
} finally {server.closeAllConnections();server.close();}
