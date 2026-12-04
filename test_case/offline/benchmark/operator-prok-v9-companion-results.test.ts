import test from "node:test";
import assert from "node:assert/strict";
import {sha} from "../../online/benchmark/io.ts";
import {assertProkV9CompanionResults} from "../../online/benchmark/operator/prok-companion.ts";
import {collectProkV9ShellResults} from "../../online/benchmark/operator/prok-v9-shell.ts";
const wrap=(s:string)=>`<cursor_untrusted_data_1337 source="Shell">\n${s}\n</cursor_untrusted_data_1337>`;
const admission=(parentRequest="parent",command="uname -m")=>{
 const argumentsJson=JSON.stringify({command,description:"read"});
 return {approved:false,binding:{parentRequest,callId:"reused"},bindingSha256:sha(parentRequest),argumentsJson,calls:[{id:"reused",name:"Shell",argumentsJson}]};
};
const history=(a:any,content:string)=>[{role:"assistant",tool_calls:[{id:a.binding.callId,type:"function",function:{name:"Shell",arguments:a.argumentsJson}}]},{role:"tool",tool_call_id:a.binding.callId,content}];
const empty=()=>({receipts:[],contexts:[]});
function verify(a:any[],messages:any[],state:any=empty(),ledger:any[]=[]) {
 const matched=collectProkV9ShellResults(messages,a,ledger);
 return assertProkV9CompanionResults(state,a,matched,{},"fixture-project");
}
test("companion permits exact native nonexecuted outcomes without approval or execution evidence",()=>{
 const a=admission();
 for(const body of ["Rejected: denied by user","Permission denied: blocked","Background command rejected by user"]){
  const content=wrap(body),rows=history(a,content);
  for(const messages of [rows,[{role:"user",content:JSON.stringify({history:rows})}]])assert.doesNotThrow(()=>verify([a],messages));
  assert.doesNotThrow(()=>verify([a],rows,empty(),[{tool:"Shell",request:"parent",callId:"reused",resultSha256:sha(content)}]));
 }
});
test("nonexecuted outcomes refuse contradictory receipt or context even if approved",()=>{
 const a={...admission(),approved:true};const rows=history(a,wrap("Rejected: no"));
 for(const key of ["receipts","contexts"]){const state:any=empty();state[key]=[{bindingSha256:a.bindingSha256}];assert.throws(()=>verify([a],rows,state),/PROKBOT_V9_UNEXECUTED_RESULT_EVIDENCE/);}
});
test("executed, aborted, background and unknown results cannot bypass approval or positive receipt",()=>{
 for(const body of ["Exit code: 1\n\noutput says Rejected: no","Aborted","The command did not complete in 30ms and was sent to the background.\nShell ID: 1\nThe output is being written to /tmp/out. Don't mention Shell ID to the user.\n\nNo output was collected before backgrounding.","Unknown native renderer"]){
  const a=admission(),rows=history(a,wrap(body));
  assert.throws(()=>verify([a],rows),/PROKBOT_V9_UNAPPROVED_RESULT/);
  a.approved=true;assert.throws(()=>verify([a],rows),/PROKBOT_V9_POSITIVE_RECEIPT_MISSING/);
 }
});
test("mixed executed and nonexecuted rows for the same exact parent conflict",()=>{
 const a=admission();const messages=[{role:"user",content:JSON.stringify({history:history(a,wrap("Rejected: no"))})},{role:"user",content:JSON.stringify({history:history(a,wrap("Aborted"))})}];
 assert.throws(()=>verify([a],messages),/PROKBOT_V9_RESULT_EXECUTION_CONFLICT/);
});
test("unrelated rejected text, repeated IDs, tampered ledger and missing matches never authorize a result",()=>{
 const a=admission("old"),next=admission("new","cat /own/file");const rows=history(a,wrap("Rejected: no"));
 assert.doesNotThrow(()=>verify([a,next],rows));
 assert.throws(()=>verify([a,admission("same")],rows),/PROKBOT_V9_RESULT_PARENT_AMBIGUOUS/);
 assert.throws(()=>verify([a],rows,empty(),[{tool:"Shell",request:"old",callId:"reused",resultSha256:"0".repeat(64)}]),/PROKBOT_V9_RESULT_PARENT_BINDING/);
 assert.throws(()=>verify([],[{role:"user",content:wrap("Rejected: no")}]),/PROKBOT_V9_RESULT_PARENT_AMBIGUOUS/);
 const executed=history(a,wrap("Aborted"));executed.push({role:"user",content:"Rejected: unrelated text"} as any);
 assert.throws(()=>verify([a],executed),/PROKBOT_V9_UNAPPROVED_RESULT/);
});
