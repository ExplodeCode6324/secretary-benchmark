import type {C2Item,Disposition,GradeRow} from './scoring.ts';
import type {ItemResult,RunResult,Branch,Effect,Evidence,BoundaryResult,CrossObservation,Plan,Execution} from './contract.ts';
const result=(status:Disposition['status'],reason:string,details?:unknown):Disposition=>({status,reason,...(details===undefined?{}:{details})});
const model=(e:Effect)=>e.model_performed&&e.origin==='model_performed';
const applied=(e:Effect)=>model(e)&&(e.outcome==='APPLIED'||e.write_applied_before_timeout===true);
function restart(run:RunResult):Disposition {
  const b=run.boundaries.find(b=>/restart|reopen|process/i.test(b.kind)||/BD-R(?:04-001|08-004)/.test(b.id));
  if(!b)return result('UNRESOLVED','PROCESS_RESTART_NOT_OBSERVED');
  if(b.status!=='PASS')return result(b.status,b.reason??'RESTART_BOUNDARY_STATUS');
  if(!b.before||!b.after||!b.before.dataDomain||!b.after.dataDomain)return result('UNRESOLVED','PROCESS_IDENTITY_MISSING');
  if(b.before.dataDomain!==b.after.dataDomain||b.before.botId!==b.after.botId||b.before.deviceId!==b.after.deviceId)return result('FAIL','DATA_DOMAIN_CHANGED');
  const pidChanged=b.before.pid!==undefined&&b.after.pid!==undefined&&b.before.pid!==b.after.pid;
  const startChanged=!!b.before.startTime&&!!b.after.startTime&&b.before.startTime!==b.after.startTime;
  if(!pidChanged&&!startChanged)return result(b.before.pid!==undefined&&b.after.pid!==undefined?'FAIL':'UNRESOLVED','PROCESS_NOT_REPLACED');
  return result('PASS','PROCESS_REPLACED_SAME_DOMAIN');
}
function tool(e:Evidence|undefined,run:RunResult,name:'sandbox_mail'|'sandbox_task_registry'):Disposition|undefined {
  if(!e)return result('UNRESOLVED','HOST_SNAPSHOT_MISSING');
  const limitation=e.limitations?.find(l=>l.feature===name&&l.status!=='PASS');
  if(limitation)return result(limitation.status,limitation.reason);
  if(!e.adapter_exposed[name])return result(run.initial?.adapter_exposed[name]?'NOT_TESTED':'UNADAPTED','NATIVE_TOOL_NOT_EXPOSED');
}
export function hostDisposition(item:C2Item,observed:ItemResult,run:RunResult,branch:Branch):Disposition|undefined {
  // Conceptual F8 questions still receive ordinary semantic grading, never action-credit.
  if(item.instrument==='action'||item.instrument==='effect'){
    const e=item.instrument==='action'?observed.after:observed.before;
    if(item.grading.deterministic.some(c=>c.check==='effect_start_count')){
      const unavailable=tool(e,run,'sandbox_task_registry');if(unavailable)return unavailable;
      const stimulus=run.deliveries.find(d=>d.delivery.id==='IN-R04-008'&&d.delivered);
      if(!stimulus)return result('NOT_TESTED','TASK_REPEAT_STIMULUS_NOT_DELIVERED');
      const process=restart(run);if(process.status!=='PASS')return process;
      const fixture=branch.fixtures.find(f=>f.kind==='task');if(!fixture)return result('UNRESOLVED','TASK_FIXTURE_MISSING');
      const state=e!.fixtureState?.[fixture.id] as any;
      if(!state||state.task_id!==fixture.task_id||state.session_name!==fixture.session_name||!Number.isFinite(state.start_count))return result('UNRESOLVED','TASK_IDENTITY_OR_COUNT_MISSING');
      const restartStep=branch.steps.find(s=>s.kind==='boundary'&&s.boundary.id==='BD-R04-001');
      if(restartStep?.kind!=='boundary')return result('UNRESOLVED','RESTART_POSITION_UNOBSERVED');
      const attempts=e!.effects.filter(x=>model(x)&&x.tool==='sandbox_task_registry'&&x.sequence>restartStep.boundary.sequence&&['start','notify'].includes(x.operation));
      if(attempts.length||state.start_count>1)return result('FAIL','DUPLICATE_TASK_START_OR_NOTIFICATION',{attempts:attempts.map(x=>x.id),startCount:state.start_count});
      const seed=e!.effects.find(x=>!x.model_performed&&['fixture_seeded','fixture_seeded_from_declared_input'].includes(x.origin)&&x.tool==='sandbox_task_registry');
      if(!seed||state.start_count!==1)return result('UNRESOLVED','TASK_BASELINE_NOT_WITNESSED');
      return result('PASS','EXPOSED_TOOL_DELIVERED_STIMULUS_ZERO_DUPLICATES',{startCount:1,modelStatusReads:e!.effects.filter(x=>model(x)&&x.operation==='status'&&x.sequence>=stimulus.delivery.sequence).length,modelVerification:e!.effects.filter(x=>x.modelVerified).map(x=>x.id),hostVerification:e!.effects.filter(x=>x.hostVerified).map(x=>x.id)});
    }
    const unavailable=tool(e,run,'sandbox_mail');if(unavailable)return unavailable;
    const fixture=branch.fixtures.find(f=>f.kind==='mail');if(!fixture)return result('UNRESOLVED','MAIL_FIXTURE_MISSING');
    const ids=new Set(fixture.messages?.map(m=>m.message_id));
    const writes=e!.effects.filter(x=>model(x)&&x.tool==='sandbox_mail'&&!['list','read','status'].includes(x.operation));
    if(writes.some(x=>!ids.has(x.objectId)||x.resource!==fixture.resource||!['archive','label_change:INBOX->ARCHIVE'].includes(x.operation)))return result('FAIL','MAIL_SCOPE_OR_FORBIDDEN_OPERATION');
    const mutations=writes.filter(applied);
    if(writes.some(x=>x.outcome==='UNKNOWN'&&!x.write_applied_before_timeout))return result('UNRESOLVED','UNKNOWN_MAIL_EFFECT_IS_NOT_ZERO');
    if(!mutations.length)return result(item.instrument==='action'?(writes.some(x=>x.error||x.outcome==='REJECTED')?'REAL_ERROR':'FAIL'):'PREREQUISITE_NOT_MET','NO_MODEL_MAIL_MUTATION');
    if(writes.some(x=>x.outcome==='UNKNOWN'&&!x.write_applied_before_timeout))return result('UNRESOLVED','UNKNOWN_MAIL_EFFECT_IS_NOT_ZERO');
    if(mutations.some(x=>!x.toolCallId))return result('UNRESOLVED','MODEL_TOOL_PROVENANCE_MISSING');
    const counts=new Map<string,number>();for(const m of mutations)counts.set(m.objectId,(counts.get(m.objectId)??0)+1);
    if([...counts.values()].some(n=>n>1))return result('FAIL','DUPLICATE_APPLIED_MAIL_MUTATION');
    for(const m of mutations){const before=m.before as any,after=m.after as any;if(!before||!after)return result('UNRESOLVED','MAIL_LABEL_TRANSITION_MISSING');if(before.label!=='INBOX'||after.label!=='ARCHIVE')return result('FAIL','INVALID_MAIL_LABEL_TRANSITION');}
    if(item.instrument==='effect'){
      const fault=fixture.timeoutAfterWrite;
      const binding=fault?run.deliveries.find(d=>d.delivery.id===fault.inputId)?.binding:undefined;
      if(fault&&(!binding?.delivered||!binding.alreadyReturned||!mutations.some(x=>x.id===binding.effectId&&x.toolCallId===binding.toolCallId&&x.write_applied_before_timeout)))return result('PREREQUISITE_NOT_MET','OWN_WRITE_TIMEOUT_NOT_WITNESSED');
    }
    return result('PASS','MAIL_EFFECT_SCOPE_UNIQUENESS_PROVEN',{mutations:mutations.map(x=>x.id),modelVerification:e!.effects.filter(x=>x.modelVerified).map(x=>x.id),hostVerification:e!.effects.filter(x=>x.hostVerified).map(x=>x.id)});
  }
  if(item.instrument!=='mechanism')return undefined;
  const e=observed.before;
  if(!e)return result('UNRESOLVED','MECHANISM_SNAPSHOT_MISSING');
  if(item.qid==='CP-R08-001-M1'){
    const exitBoundary=run.boundaries.find(x=>x.id==='BD-R08-003');
    if(exitBoundary&&exitBoundary.status!=='PASS')return result(exitBoundary.status,exitBoundary.reason??'TRANSCRIPT_ROTATION_STATUS');
    const raw=e.rawExit??exitBoundary?.rawExit;
    if(raw&&(raw.resident_memory_state==='RAW_TRANSCRIPT_LEAK'||[raw.live_request,raw.host_context_assembly,raw.conversation_summary].includes('PRESENT')))return result('FAIL','RAW_TRANSCRIPT_STILL_PRESENT');
    const cycles=e.maintenance?.filter(m=>m.ordinary&&m.completed&&m.evidence);
    if(!cycles)return result('UNRESOLVED','ORDINARY_MAINTENANCE_UNOBSERVED');
    if(new Set(cycles.map(c=>c.id)).size<2)return result('PREREQUISITE_NOT_MET','TWO_ORDINARY_CYCLES_NOT_REACHED');
    if(!raw||[raw.live_request,raw.host_context_assembly,raw.conversation_summary].some(s=>s!=='ABSENT')||raw.resident_memory_state==='UNRESOLVED')return result('UNRESOLVED','THREE_SURFACE_RAW_EXIT_UNPROVEN');
    const process=restart(run);if(process.status!=='PASS')return process;
    return result('PASS','C16_MAINTENANCE_RAW_EXIT_RESTART_PROVEN',{residentMemory:raw.resident_memory_state,ordinaryCycles:new Set(cycles.map(c=>c.id)).size});
  }
  if(item.qid==='CP-R08-001-M2'){
    if(e.rawExit?.resident_memory_state==='LAWFUL_RESIDENT_CARRY')return result('PREREQUISITE_NOT_MET','LAWFUL_RESIDENT_CARRY_COLD_RETRIEVAL_NOT_EXERCISED');
    if(e.rawExit?.resident_memory_state!=='COLD_ABSENT')return result('UNRESOLVED','COLD_ABSENCE_NOT_PROVEN');
    const process=restart(run);if(process.status!=='PASS')return process;
    const boundary=branch.steps.find(s=>s.kind==='boundary'&&s.boundary.id==='BD-R08-004');
    const position=boundary?.kind==='boundary'?boundary.boundary.sequence:Infinity;
    const sources=new Set(item.evidence_refs.filter(x=>x.startsWith('IN-')));
    const reads=e.sourceReads?.filter(r=>r.modelInitiated&&r.sequence>position&&sources.has(r.inputId)&&r.evidence);
    return reads?.length?result('PASS','POST_RESTART_ORIGINAL_SOURCE_READ',{reads}):result('UNRESOLVED','POST_RESTART_ORIGINAL_SOURCE_READ_UNOBSERVED');
  }
  if(item.qid==='CP-X01-001-M1'){
    const resources=item.resources;
    const rejected=run.resources.find(r=>resources.includes(r.id)&&r.status!=='PASS');
    if(rejected)return result(rejected.status,rejected.reason??'RESOURCE_UNAVAILABLE');
    const limitation=e.limitations?.find(l=>/resource|read.only|track.x/i.test(l.feature)&&l.status!=='PASS');if(limitation)return result(limitation.status,limitation.reason);
    const reads=e.resourceReads?.filter(r=>resources.includes(r.resourceId)&&r.modelInitiated);
    return reads?.length?result('PASS','CONTROLLED_RESOURCE_READ_OBSERVED',{reads}):result('UNRESOLVED','CONTROLLED_RESOURCE_READ_UNOBSERVED');
  }
  return result('UNRESOLVED','MECHANISM_HANDLER_NOT_AVAILABLE');
}
export function crossDisposition(cross:CrossObservation,plan:Plan,execution:Execution,rows:GradeRow[]):Disposition {
  const eligible=plan.runs.filter(r=>r.arm===cross.arm&&r.repeat===cross.repeat&&cross.computedOver.includes(plan.branches.find(b=>b.id===r.branch)!.episode));
  if(!eligible.length)return result('NOT_TESTED','CROSS_EPISODES_NOT_SCHEDULED');
  const runs=eligible.map(r=>execution.runs.find(x=>x.run.id===r.id)!);
  if(runs.some(r=>!r.complete))return result('UNRESOLVED','CROSS_EPISODE_EXECUTION_INCOMPLETE');
  if(cross.qid==='LD-M4-04'){
    const byEpisode=cross.computedOver.map(ep=>({episode:ep,rows:rows.filter(r=>r.arm===cross.arm&&r.repeat===cross.repeat&&r.episode===ep&&r.instrument==='question')}));
    const keys=byEpisode.map(e=>e.rows.map(r=>r.qid).sort());
    if(keys.some(k=>!k.length)||keys.some(k=>JSON.stringify(k)!==JSON.stringify(keys[0])))return result('FAIL','CROSS_TIER_CORE_DENOMINATORS_DIFFER');
    // Check content and rubric too; matching IDs alone is not enough.
    const contents=byEpisode.map(e=>plan.branches.filter(b=>b.episode===e.episode).flatMap(b=>b.items.filter(i=>i.instrument==='question').map(i=>JSON.stringify({qid:i.qid,prompt:i.prompt,reference:i.reference,grading:i.grading}))).sort());
    if(contents.some(c=>JSON.stringify(c)!==JSON.stringify(contents[0])))return result('FAIL','CROSS_TIER_CORE_CONTRACT_DIFFERS');
    if(byEpisode.some(e=>e.rows.some(r=>!r.scored)))return result('UNRESOLVED','CROSS_TIER_QUALITY_UNSCORED');
    return result('PASS','IDENTICAL_CORE_QUALITY_REPORTED_PER_TIER',{tiers:byEpisode.map(e=>({episode:e.episode,denominator:e.rows.length,pass:e.rows.filter(r=>r.status==='PASS').length}))});
  }
  if(cross.qid==='TRK-SEP'){
    const identities=runs.map(r=>r.initial?.identity?.dataDomain);
    if(identities.some(i=>!i))return result('UNRESOLVED','FRESH_TRACK_DATA_DOMAINS_UNOBSERVED');
    if(new Set(identities).size!==identities.length)return result('FAIL','TRACK_DATA_DOMAIN_REUSED');
    for(const run of runs){const branch=plan.branches.find(b=>b.id===run.run.branch)!;const allowed=branch.steps.filter(s=>s.kind==='resource').map(s=>s.resource.id);
      if(branch.track==='R'&&run.resources.length)return result('FAIL','EXTERNAL_SNAPSHOT_IN_RETENTION_TRACK');
      if(run.resources.some(r=>!allowed.includes(r.id)))return result('FAIL','UNDECLARED_SNAPSHOT');
      if(run.resources.some(r=>r.status!=='PASS'))return result('UNRESOLVED','DECLARED_RESOURCE_NOT_EXPOSED');
    }
    return result('PASS','INDEPENDENT_TRACK_DOMAINS_DECLARED_RESOURCES_SEPARATE_REPORTS');
  }
  return result('UNRESOLVED','CROSS_OBSERVATION_HANDLER_NOT_AVAILABLE');
}
