import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sha } from "../../online/benchmark/io.ts";
import { seal } from "../../online/benchmark/operator/files.ts";
import { verifyProkV5Archive } from "../../online/benchmark/operator/prok-v5-archive.ts";
import { checkProkV5Group, prokV5IncomingAddress } from "../../online/benchmark/operator/prok-v5-policy.ts";

const a="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", b="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const bot="dddddddd-dddd-dddd-dddd-dddddddddddd";
function fixture(root:string) {
  const members: Record<string,string> = {};
  function write(name:string, value:any, sealed=false) {
    const file=path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    if (sealed) seal(file,value);
    else fs.writeFileSync(file,typeof value === "string" ? value : JSON.stringify(value));
    members[name]=sha(fs.readFileSync(file));
  }
  const phase="smoke", sequence=1, run="run", model="test", role="main_chat", eventText="fixture";
  const calls=[{id:"same",name:"Shell",argumentsJson:JSON.stringify({command:"uname -m",description:"architecture"})}];
  const body={model,messages:[{role:"user",content:eventText}]};
  const billing={prompt_tokens:20,completion_tokens:3,total_tokens:23,completion_tokens_details:{reasoning_tokens:0},
    opencode:{tokens:{reasoning:0},billing_source:"go",list_cost:0.01},cost:0};
  const chunk=(id:string,delta:any,finish_reason:string|null,usage?:any)=>JSON.stringify({id,model,object:"chat.completion.chunk",
    choices:[{index:0,delta,finish_reason}],...(usage?{usage}:{})});
  const stream=(frames:string[])=>frames.map(f=>"data: "+f+"\n\n").join("")+"data: [DONE]\n\n";
  const raw=stream([chunk("r",{tool_calls:[{index:0,type:"function",id:"same",function:{name:"Shell",arguments:calls[0].argumentsJson}}]},null),
    chunk("r",{},"tool_calls",billing)]);
  const result='<cursor_untrusted_data_1337 source="Shell">\nx86_64\n</cursor_untrusted_data_1337>\n';
  const received={...body,messages:[...body.messages,{role:"assistant",content:null,tool_calls:[{id:"same",type:"function",
    function:{name:"Shell",arguments:calls[0].argumentsJson}}]},{role:"tool",tool_call_id:"same",content:result}]};
  const req=(ordinal:number,messageBody:any,receipts:any[])=>({kind:"workload",role,sequence,
    reservationOrdinal:ordinal,nativeTurnReceipts:receipts,body:messageBody});
  for (const [id,wire] of [[a,body],[b,received]] as const) {
    write("transport/"+id+".wire",wire); write("transport/"+id+".native-wire",wire);
  }
  const source="transport/"+a, recv="transport/"+b;
  write(source+".request.json",req(1,body,[]));
  const group={request:a,calls,before:{ordinal:2}};
  const response={id:a,role,sequence,disposition:"SETTLED",hold:null,finishReason:"tool_calls",rawDigest:sha(raw),
    usage:billing,reasoningEvidence:"VERIFIED_ABSENT",v5Group:group,reviewProposal:{callId:"same",agent:bot,argumentsJson:calls[0].argumentsJson}};
  write(source+".response.json",response); write(source+".sse",raw);
  write(source+".release.json",{request:a,rawDigest:sha(raw),sequence,agent:bot,outcome:"DELIVERED"});
  write(recv+".request.json",req(2,received,[{request:a,index:0,callId:"same",originSequence:1,role,tool:"Shell",
    reasoning:"VERIFIED_ABSENT",resultSha256:sha(result)}]));
  write(recv+".sse",stream([chunk("r2",{content:"ok"},"stop",billing)]));
  write(recv+".response.json",{id:b,role,sequence,hold:null});
  write(source+".effects.json",{request:a,agent:bot,sequence,observedRequest:b,witness:{ordinal:3}});
  const probe={role,request:a,phase,run,agent:bot,sequence,eventText,calls,messages:body.messages};
  function observation(ordinal:number,kind:string,fields:any={}) {
    write("native/v5-observation-"+ordinal+".json",{ordinal,sequence,kind,run,agent:bot,eventText,...fields},true);
  }
  observation(1,"begin"); observation(2,"probe",{probe:{...probe,stage:"before-release"}});
  observation(3,"probe",{probe:{...probe,stage:"after-result",observedRequest:b,messages:received.messages}});
  observation(4,"probe",{probe:{...probe,stage:"settled",request:"",messages:[],calls:[]}});
  write("epochs/1.opened.json",{sequence},true); write("epochs/1.json",{sequence,sends:{main_chat:2}});
  write("epochs/1.v5-settlement.json",{sequence,witness:{ordinal:4}});
  const execution={id:run,partial:false,manifest:{config:{comparison:{phase,roles:{main_chat:{allocations:[3]}},release:{returnedModel:model}}},
    suite:{timeline:[{text:eventText}]}}};
  const audit=()=>verifyProkV5Archive(root,members,execution,bot,{
    scope:checkProkV5Group,address:prokV5IncomingAddress,native:()=>({}),
  });
  return {audit,write,members,source,recv,received,group,response,execution,probe,observation};
}

test("v5 archive re-derives release, request, native history, exact group and close after all outer hashes are updated",t=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"prok-archive-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const original=fixture(root);
  original.audit();
  const {source,recv,response,group,write,members}=original;
  const tamper=(name:string,change:(value:any)=>void)=>{
    const original=fs.readFileSync(path.join(root,name),"utf8");
    const value=JSON.parse(original);
    change(value);write(name,value);
    assert.throws(()=>fixtureAudit());
    write(name,original);
  };
  const fixtureAudit=original.audit;
  tamper(source+".release.json",r=>r.request=b);
  tamper(source+".response.json",r=>r.v5Group.calls[0].name="Read");
  tamper(source+".response.json",r=>r.reviewProposal.argumentsJson="{}");
  tamper(source+".response.json",r=>r.v5Group.before.ordinal=3);
  tamper(source+".effects.json",r=>r.observedRequest=a);
  tamper(recv+".request.json",r=>r.nativeTurnReceipts[0].request=b);
  tamper(recv+".native-wire",r=>r.messages.at(-1).content="changed");
  tamper("epochs/1.json",r=>r.sends.main_chat=1);
  tamper("epochs/1.v5-settlement.json",r=>r.witness.ordinal=3);
  const delivery=members[source+".release.json"];
  delete members[source+".release.json"]; assert.throws(fixtureAudit); members[source+".release.json"]=delivery;
  write(source+".response.json",{...response,v5Group:{...group,calls:[]}});
  assert.throws(fixtureAudit);
});

test("v5 archive distinguishes unknown delivery from a clean epoch close",t=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"prok-prefix-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const f=fixture(root);
  f.execution.partial=true;
  for (const key of Object.keys(f.members))
    if (key.startsWith(f.recv) || key.endsWith(".release.json") || key.endsWith(".effects.json") ||
      key==="epochs/1.json" || key.endsWith(".v5-settlement.json") || /observation-[34]/.test(key)) delete f.members[key];
  f.audit();
  f.write("epochs/1.json",{sequence:1,sends:{main_chat:1}});
  assert.throws(f.audit);
});
