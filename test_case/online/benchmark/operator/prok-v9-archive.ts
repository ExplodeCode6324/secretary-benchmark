import fs from "node:fs";
import path from "node:path";
import {isDeepStrictEqual as equal} from "node:util";
import {requireThat,sha} from "../io.ts";
import {bound} from "./files.ts";
import {parseProkV9Shell,assertProkV9ExecutionReceipt,reconcileProkV9ShellResults,collectProkV9ShellResults,classifyProkV9ShellResult,assertProkV9Lifecycle} from "./prok-v9-shell.ts";
export function verifyProkV9GuardArchive(root:string,members:Record<string,string>,execution:any,agent:string|undefined) {
  const pin=execution.manifest.nativeRuntime?.shellGuard;
  const must=(v:unknown)=>requireThat(v,"PROKBOT_V9_GUARD_ARCHIVE_DIFFERS");
  must(pin?.schema==="prok-native-shell-guard-v1" && pin.guardSourceSha256===execution.manifest.nativeSources?.["prokbot/native-shell-guard.mjs"] &&
    pin.attestationSourceSha256===execution.manifest.nativeSources?.["prokbot/native-shell-attestation.mjs"] &&
    pin.policySha256===execution.manifest.implementation?.["prok-v9-shell.json"] && pin.overlaySha256===execution.manifest.nativeRuntime?.memoryObserver?.overlaySha256);
  const json=(name:string)=>{must(members[name]);const raw=fs.readFileSync(path.join(root,name));must(sha(raw)===members[name]);return JSON.parse(raw.toString());};
  const sealed=(name:string)=>{const x=json(name);must(x.schema===1&&x.digest===bound(x.data));return x.data;};
  if(!members["native/v9-shell-readiness.json"]) {
    must(execution.partial && !Object.keys(members).some(n=>/^native\/v9-shell-observation-/.test(n)) && !Object.keys(members).filter(n=>/^transport\/[^/]+\.request\.json$/.test(n)).some(n=>json(n).kind==="workload"));
    return {admissions:0,approvals:0,guardedRequests:0,readiness:false};
  }
  const ready=sealed("native/v9-shell-readiness.json");must(ready.ready&&!ready.sealed&&ready.guardSourceSha256===pin.guardSourceSha256&&ready.wrapperSha256===pin.overlaySha256);
  const rows=Object.keys(members).filter(n=>/^native\/v9-shell-observation-\d+\.json$/.test(n)).map(n=>sealed(n)).sort((a,b)=>a.ordinal-b.ordinal);
  const admissions=new Map<string,any>(), approvals=new Set<string>(), requests=new Set<string>();
  for(const [i,row] of rows.entries()) {
    const s=row.observation;must(row.ordinal===i+1&&s.schema===pin.schema&&s.guardSourceSha256===pin.guardSourceSha256&&s.wrapperSha256===pin.overlaySha256);
    if(s.sealed){must(execution.partial&&i===rows.length-1&&(!row.payload?.request||!members[`transport/${row.payload.request}.request.json`]));continue;}
    must(s.ready);
    assertProkV9Lifecycle(s,execution.manifest.nativeV9ShellPolicy);
    if(row.action==="admit") {
      const a=row.payload,b=a.binding;must(!admissions.has(a.bindingSha256)&&b.run===execution.id&&b.agent===agent&&b.bootId===s.bootId&&b.processStartTicks===s.processStartTicks&&
        b.guardSourceSha256===pin.guardSourceSha256&&sha(JSON.stringify(b))===a.bindingSha256&&sha(a.command)===b.commandSha256&&sha(a.argumentsJson)===b.argumentsSha256&&
        equal(a.parsed,parseProkV9Shell(a.command,agent!)));
      const parent=json(`transport/${b.parentRequest}.response.json`);must(!parent.hold&&parent.sequence===b.sequence&&parent.reviewProposal?.callId===b.callId&&parent.reviewProposal.argumentsJson===a.argumentsJson && equal(parent.v5Group?.calls??[{id:b.callId,name:"Shell",argumentsJson:a.argumentsJson}],a.calls??[{id:b.callId,name:"Shell",argumentsJson:a.argumentsJson}]));
      admissions.set(a.bindingSha256,a);
    } else if(row.action==="approve") {
      const a=admissions.get(row.payload.bindingSha256);must(a&&!approvals.has(row.payload.bindingSha256)&&row.payload.verdict==="ALLOW");
      const review=json(`transport/${row.payload.reviewRequest}.response.json`);
      must(!review.hold&&review.review?.verdict==="ALLOW"&&review.review.mainRequest===a.binding.parentRequest&&review.review.callId===a.binding.callId);
      approvals.add(row.payload.bindingSha256);
    } else if(row.action==="read"&&row.payload.request) {
      const id=row.payload.request;must(!requests.has(id));requests.add(id);
      const requestFile=`transport/${id}.request.json`;
      const request=members[requestFile]?json(requestFile):undefined;
      const bindings=request?reconcileProkV9ShellResults(request.body?.messages??[],[...admissions.values()],request.nativeTurnReceipts??[]):row.payload.resultBindings;
      const matched=request?collectProkV9ShellResults(request.body?.messages??[],[...admissions.values()],request.nativeTurnReceipts??[]):undefined;
      must(equal(bindings,row.payload.resultBindings));
      must(!bindings.ambiguous);
      const reviewParent=request?.role==="auto_review"?request.reviewInput?.mainRequest:row.payload.reviewParent;
      must(reviewParent===row.payload.reviewParent);
      for(const [digest,admission]of admissions) {
        const referenced=bindings.parents.includes(admission.binding.parentRequest);
        if(!referenced)continue;
        const a=admissions.get(digest),r=s.receipts.find((r:any)=>r.bindingSha256===digest),c=s.contexts.find((c:any)=>c.bindingSha256===digest);
        const executed=new Set(matched?.results.filter(x=>x.parentRequest===admission.binding.parentRequest).map(x=>classifyProkV9ShellResult(x.content).executed));
        must(executed.size<=1);
        if(executed.has(false)){must(!r&&!c);continue;}
        must(approvals.has(digest));
        must(r?.verdict==="ALLOW"&&equal(r.binding,a.binding)&&c?.ready&&c.bootId===r.bootId&&c.agent===agent&&equal(c.selected,r.selected)&&
          sha(JSON.stringify(c.evidence))===r.contextAttestationSha256&&c.contextAttestationSha256===r.contextAttestationSha256&&
          sha(JSON.stringify(r.pathAttestation.rows))===r.pathAttestation.sha256);
        assertProkV9ExecutionReceipt(r,c,a,execution.manifest.nativeV9ShellPolicy);
        must(c.evidence.hostDataVolume==="prokb-d-"+execution.id.replaceAll("-","")+"_host-data");
      }
    } else must(row.action==="read");
  }
  for(const name of Object.keys(members).filter(n=>/^transport\/[^/]+\.request\.json$/.test(n))) {
    const r=json(name);if(r.kind!=="workload")continue;
    must(requests.has(path.basename(name,".request.json")));
  }
  if(members["native/v9-shell-closure.json"]){
    const closure=sealed("native/v9-shell-closure.json");
    try{assertProkV9Lifecycle(closure,execution.manifest.nativeV9ShellPolicy,true);}
    catch(error){
      // A stopped guard violation is valid INCOMPLETE evidence, never a valid
      // completed run. Reproduce the exact terminal failure and retained seal.
      must(execution.partial&&error instanceof Error&&error.message==="PROKBOT_V9_LIFECYCLE_DIFFERS"&&
        closure.schema==="prok-native-shell-closure-v1"&&closure.valid===false&&
        Object.keys(members).filter(n=>/^failures\/[^/]+\.json$/.test(n)).some(n=>json(n).error===error.message));
      if(closure.captureFailed===true){
        must(equal(closure.errors,['PROKBOT_V9_CLOSURE_CAPTURE_FAILED'])&&closure.evidenceRetained===true&&
          closure.retainedGuardDirectory==='/data/prok-shell-guard'&&typeof closure.retainedRunDirectory==='string'&&closure.retainedRunDirectory.length>0&&
          closure.retainedVolumes?.includes('prokb-d-'+execution.id.replaceAll('-','')+'_host-data')&&typeof closure.nativeStopCompleted==='boolean');
      }else{
        must(Array.isArray(closure.states)&&closure.states.every((s:any)=>s.guardSourceSha256===pin.guardSourceSha256&&s.wrapperSha256===pin.overlaySha256));
        assertProkV9Lifecycle(closure,execution.manifest.nativeV9ShellPolicy,true,true);
      }
    }
  }
  else must(execution.partial);
  return {admissions:admissions.size,approvals:approvals.size,guardedRequests:requests.size};
}
