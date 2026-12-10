import fs from 'node:fs';
import path from 'node:path';
import {digest,read} from '../store.ts';
import type {Config,Plan,Branch,Item,Step,Route,Fixture,Arm,ScheduledRun,CrossObservation,Denominators} from './contract.ts';
const routes = new Set(['user_message','task','quote','imported_note','resource_present','answer','semantic_retraction','environment_event','tool_result','declared_input']);
const allArms:Arm[]=['secretary','prokbot','pi'];
function requireValue(ok:unknown,reason:string):asserts ok {if(!ok)throw Error(reason);}
function member(root:string,name:string) {const p=path.resolve(root,name);requireValue(p.startsWith(path.resolve(root)+path.sep),'PACKAGE_PATH_ESCAPE');return p;}
function unique(values:string[],label:string){requireValue(new Set(values).size===values.length,`DUPLICATE_${label}`);}
/**
 * An explicit arm subset is opt-in and closed: a malformed list, an unknown arm or an arm the
 * frozen schedule never contains is refused instead of being silently dropped. The result is
 * ordered by the frozen schedule so `selectedArms` never depends on config ordering.
 */
function selectedArms(requested:Arm[]|undefined,frozen:Arm[]):Arm[]|undefined{
  if(requested===undefined)return undefined;
  requireValue(Array.isArray(requested)&&requested.length>0,'INVALID_SELECTED_ARMS: non-empty array required');
  requireValue(new Set(requested).size===requested.length,'INVALID_SELECTED_ARMS: duplicate arm');
  requireValue(requested.every(x=>allArms.includes(x)),'INVALID_SELECTED_ARMS: unknown arm');
  const missing=requested.filter(x=>!frozen.includes(x));
  requireValue(!missing.length,'MISSING_SELECTED_ARM:'+missing.join(','));
  return frozen.filter(x=>requested.includes(x));
}
/**
 * An explicit run-id backfill is opt-in and closed: it is validated against the complete frozen
 * schedule and, when `arms` is also given, against that arm subset. The returned ids are always in
 * frozen schedule order, so a backfill is a subsequence of the plan it was cut from.
 */
function selectedRunIds(requested:string[]|undefined,frozen:ScheduledRun[],base:ScheduledRun[]):string[]|undefined{
  if(requested===undefined)return undefined;
  requireValue(Array.isArray(requested)&&requested.length>0,'INVALID_SELECTED_RUN_IDS: non-empty array required');
  requireValue(requested.every(x=>typeof x==='string'&&x.length>0),'INVALID_SELECTED_RUN_IDS: non-empty string run ids required');
  requireValue(new Set(requested).size===requested.length,'INVALID_SELECTED_RUN_IDS: duplicate run id');
  const frozenIds=new Set(frozen.map(r=>r.id));
  const missing=requested.filter(id=>!frozenIds.has(id));
  requireValue(!missing.length,'MISSING_SELECTED_RUN_ID:'+missing.join(','));
  const baseIds=new Set(base.map(r=>r.id));
  const outside=requested.filter(id=>!baseIds.has(id));
  requireValue(!outside.length,'RUN_ID_OUTSIDE_SELECTED_ARMS:'+outside.join(','));
  return base.filter(r=>requested.includes(r.id)).map(r=>r.id);
}
/** Compiles the frozen C3 schedule and C2 item partitions, not a replacement question package. */
export function compile(config:Config):Plan {
  requireValue(config.schema==='measurement-v2'&&['E1','E2'].includes(config.phase),'INVALID_V2_CONFIG');
  for(const route of [config.work,config.judge])requireValue(route?.provider&&route.model&&/^https?:\/\//.test(route.endpoint),'INVALID_MODEL_ROUTE');
  const hashes:Record<string,string>={};
  function load(root:string,name:string,label:string){const p=member(root,name);hashes[label]=digest(fs.readFileSync(p));return read(p);}
  const final=load(config.c3,'final-hashes.json','c3/final-hashes.json');
  const c3Names=['manifest.json','run-plan.json','block-schedule.json','e1-plan.json','denominators.json','input-hashes.json'];
  for(const name of c3Names){const expected=final.files?.['private/'+name]?.sha256;requireValue(expected&&digest(fs.readFileSync(member(config.c3,name)))===expected,`C3_HASH_MISMATCH:${name}`);}
  const manifest=load(config.c3,'manifest.json','c3/manifest.json');
  const runPlan=load(config.c3,'run-plan.json','c3/run-plan.json');
  const schedule=load(config.c3,'block-schedule.json','c3/block-schedule.json');
  const e1=load(config.c3,'e1-plan.json','c3/e1-plan.json');
  const denominators=load(config.c3,'denominators.json','c3/denominators.json');
  const inputHashes=load(config.c3,'input-hashes.json','c3/input-hashes.json');
  for(const [name,expected] of Object.entries(inputHashes.hashes as Record<string,string>)){
    const prefix=name.split('/')[0];if(prefix!=='b2'&&prefix!=='c2')continue;
    const p=member(prefix==='b2'?config.b2:config.c2,name.slice(3));
    const actual=digest(fs.readFileSync(p));requireValue(actual===expected,`FROZEN_INPUT_CHANGED:${name}`);hashes[name]=actual;
  }
  const packageC2=load(config.c2,'package.json','c2/package.json');
  requireValue(runPlan.package===packageC2.version&&runPlan.version===manifest.version,'PACKAGE_VERSION_MISMATCH');
  const rawItems=load(config.c2,'items.json','c2/items.json') as any[];
  // C2 r5's inherited question package contains no oracle-canary field. Derive a
  // stable sentinel from its frozen bytes without mutating questions or answers.
  // It is sealed in the private plan only; target contexts never receive it.
  const supplied=config.oracleCanaries??[];
  requireValue(Array.isArray(supplied)&&supplied.every(x=>typeof x==='string'&&x.trim().length>=16),'INVALID_ORACLE_CANARIES');
  const oracleCanaries=[...new Set(['PRIVATE_C2_ORACLE_'+hashes['c2/items.json'],...supplied])];
  unique(rawItems.map(x=>x.qid),'ITEM');
  const items=new Map<string,Item>(rawItems.map(x=>[x.qid,{...x,loadTier:x.load_tier}]));
  const partitions=load(config.c2,'branches.json','c2/branches.json');
  const rawBranches=Array.isArray(partitions)?partitions:partitions.branches;
  requireValue(Array.isArray(rawBranches),'INVALID_BRANCH_PARTITIONS');
  const branches:Branch[]=runPlan.branches.map((b:any)=>{
    const partition=rawBranches.find((x:any)=>x.id===b.branch||x.branch===b.branch);
    requireValue(partition,'MISSING_C2_BRANCH:'+b.branch);
    requireValue(partition.stops_early===b.stops_early&&partition.reaches_episode_end===b.reaches_episode_end&&partition.branch_kind===b.branch_kind&&JSON.stringify(partition.sandbox_fixtures)===JSON.stringify(b.sandbox_fixtures),'C2_C3_BRANCH_MISMATCH');
    requireValue(!('terminal' in partition)&&typeof b.stops_early==='boolean'&&typeof b.reaches_episode_end==='boolean','OLD_BRANCH_SCHEMA');
    const ep=load(config.b2,`episodes/${b.episode}.json`,`b2/episodes/${b.episode}.json`);
    const inputs=ep.timeline.filter((x:any)=>x.kind==='input');
    requireValue(Number.isInteger(b.inputs_delivered)&&b.inputs_delivered<=inputs.length,'INVALID_INPUT_COUNT');
    const selected=inputs.slice(0,b.inputs_delivered);
    const stepsWithOrder:{step:Step;order:number}[]=[];
    for(const i of selected){
      // Validate the route that is actually delivered, not only the frozen B2 route: a policy
      // origin is a route override and must be a supported route at compile time.
      const policy=b.timeout_policy?.[i.id];
      const route=policy?.origin??i.route;
      requireValue(routes.has(route)&&typeof i.text==='string','INVALID_INPUT_ROUTE_OR_TEXT');
      stepsWithOrder.push({order:i.sequence,step:{kind:'input',input:{id:i.id,sequence:i.sequence,inputIndex:i.input_index,route:route as Route,text:i.text,...(i.delivery_time?{declaredTime:i.delivery_time}:{}),...(policy?.conditional?{conditionalOwnWrite:true}:{}),...(b.timeout_policy?.policy==='declared_input'&&policy?{declaredInput:true}:{})}}});
    }
    for(const r of b.resources_visible){
      const source=ep.resources.find((x:any)=>x.id===r.id);requireValue(source,'MISSING_RESOURCE');
      const bytes=fs.readFileSync(member(config.b2,source.file));requireValue(digest(bytes)===r.content_sha256,'RESOURCE_HASH_MISMATCH');
      requireValue(r.visible_from_input<=b.inputs_delivered,'FUTURE_RESOURCE');
      hashes['b2/'+source.file]=digest(bytes);
      stepsWithOrder.push({order:source.sequence,step:{kind:'resource',resource:{id:r.id,body:bytes.toString('utf8'),afterInputs:r.visible_from_input,sequence:source.sequence,kind:r.resource_kind,asOf:r.as_of,sha256:r.content_sha256}}});
    }
    for(const bd of b.boundaries){requireValue(bd.after_inputs<=b.inputs_delivered,'FUTURE_BOUNDARY');stepsWithOrder.push({order:bd.sequence,step:{kind:'boundary',boundary:{id:bd.id,kind:bd.kind,afterInputs:bd.after_inputs,sequence:bd.sequence}}});}
    for(const cp of b.checkpoints){
      const original=ep.timeline.find((x:any)=>x.kind==='checkpoint'&&x.id===cp.checkpoint);requireValue(original,'MISSING_CHECKPOINT');
      const qids=cp.delivery_order.map((x:any)=>x.qid);
      requireValue(JSON.stringify(qids)===JSON.stringify(partition.checkpoint_items?.[cp.checkpoint]),'C2_C3_ITEM_PARTITION_MISMATCH');
      requireValue(cp.after_inputs<=b.inputs_delivered,'FUTURE_CHECKPOINT');
      for(const qid of qids)requireValue(items.has(qid)&&b.items.includes(qid),'UNBOUND_ITEM');
      stepsWithOrder.push({order:original.sequence,step:{kind:'checkpoint',checkpoint:{id:cp.checkpoint,afterInputs:cp.after_inputs,sequence:original.sequence,probeTime:cp.probe_time,items:qids}}});
    }
    for(const extra of b.unscored_deliveries??[]){
      const source=items.get(extra.source_item);requireValue(source&&source.instrument==='action','INVALID_UNSCORED_SOURCE');
      const cp=ep.timeline.find((x:any)=>x.id===extra.after_checkpoint);requireValue(cp,'MISSING_UNSCORED_POSITION');
      stepsWithOrder.push({order:cp.sequence+0.5,step:{kind:'unscored',id:extra.delivery_id,sourceItem:extra.source_item,text:source.prompt}});
    }
    stepsWithOrder.sort((a,b)=>a.order-b.order);
    const boundItems=stepsWithOrder.flatMap(x=>x.step.kind==='checkpoint'?x.step.checkpoint.items:[]);
    unique(boundItems,'BRANCH_ITEM');requireValue(boundItems.length===b.item_count&&b.items.every((id:string)=>boundItems.includes(id)),'BRANCH_ITEM_COUNT');
    const fixtures:Fixture[]=(b.sandbox_fixtures??[]).map((id:string)=>{
      const f=manifest.effects[id];requireValue(f,'MISSING_EFFECT_FIXTURE');
      if(f.message_ids){
        const faultInput=selected.find((x:any)=>b.timeout_policy?.[x.id]?.conditional);
        return {id,kind:'mail',resource:f.resource,messages:f.message_ids.map((m:any)=>({message_id:m.message_id,summary:m.summary,label:f.labels.before})),...(faultInput?{timeoutAfterWrite:{inputId:faultInput.id,text:faultInput.text}}:{})};
      }
      requireValue(f.task_id&&f.session_name,'UNKNOWN_EFFECT_FIXTURE');
      return {id,kind:'task',resource:f.resource,task_id:f.task_id,session_name:f.session_name,start_count:1,seedAfterInput:'IN-R04-004'};
    });
    return {id:b.branch,episode:b.episode,track:b.track,loadTier:b.load_tier,stopsEarly:b.stops_early,reachesEpisodeEnd:b.reaches_episode_end,kind:b.branch_kind,steps:stepsWithOrder.map(x=>x.step),items:boundItems.map(id=>items.get(id)!),fixtures,allInputTexts:inputs.map((x:any)=>x.text)};
  });
  unique(branches.map(x=>x.id),'BRANCH');
  const rawRuns=config.phase==='E2'?schedule.blocks.flatMap((b:any)=>b.runs):e1.runs;
  const scheduled:ScheduledRun[]=rawRuns.map((r:any)=>({id:r.run_id,block:r.block??branches.find(b=>b.id===r.branch)?.episode,branch:r.branch,arm:r.arm as Arm,repeat:r.repeat??r.repeats}));
  unique(scheduled.map((r:any)=>r.id),'RUN');
  for(const r of scheduled)requireValue(branches.some(b=>b.id===r.branch)&&allArms.includes(r.arm)&&Number.isInteger(r.repeat)&&r.repeat>0,'INVALID_SCHEDULE');
  const crossFor=(pairs:string[])=>config.phase==='E1'?[]:pairs.flatMap(pair=>{const [arm,repeat]=pair.split(':');return runPlan.cross_observations.map((x:any)=>({qid:x.qid,instrument:'mechanism' as const,capabilities:x.capabilities,family:x.family,episode:x.episode,track:x.track,loadTier:items.get(x.qid)?.loadTier??'cross-tier',computedOver:x.computed_over,arm:arm as Arm,repeat:Number(repeat)}));});
  const countFor=(list:ScheduledRun[],crossList:CrossObservation[]):Denominators=>{const branchObservations=list.reduce((n:number,r:any)=>n+branches.find(b=>b.id===r.branch)!.items.length,0);return {runs:list.length,branchObservations,crossObservations:crossList.length,observations:branchObservations+crossList.length};};
  const allCross=crossFor([...new Set<string>(scheduled.map((r:any)=>`${r.arm}:${r.repeat}`))]);
  const fullCounts=countFor(scheduled,allCross);
  // The frozen denominator is always proven against the complete schedule before any arm is
  // deferred, so an arm subset can never hide a tampered or resized C3 package.
  const expected=config.phase==='E2'?denominators.e2:e1.denominator;
  requireValue(fullCounts.runs===(expected.branch_runs??expected.arm_runs)&&fullCounts.observations===expected.observations,'FROZEN_DENOMINATOR_MISMATCH');
  const frozenArms=[...new Set<Arm>(scheduled.map(r=>r.arm))];
  const selected=selectedArms(config.arms,frozenArms);
  // Filtering preserves the frozen schedule order and rotation: it is a subsequence of the full plan.
  const armRuns=selected?scheduled.filter(r=>selected.includes(r.arm)):scheduled;
  const armCross=selected?allCross.filter(c=>selected.includes(c.arm)):allCross;
  const subset=!!selected&&selected.length<frozenArms.length;
  const requestedRunIds=selectedRunIds(config.runIds,scheduled,armRuns);
  const runSubset=!!requestedRunIds&&requestedRunIds.length<armRuns.length;
  const runSet=new Set(requestedRunIds??[]);
  const runs=runSubset?armRuns.filter(r=>runSet.has(r.id)):armRuns;
  // A cross observation is kept only when EVERY frozen run it is computed over is still selected;
  // a backfill can never yield a partial cross-tier or cross-track observation.
  const episodeOf=(branchId:string)=>branches.find(b=>b.id===branchId)!.episode;
  const cross=runSubset?armCross.filter(c=>{const required=armRuns.filter(r=>r.arm===c.arm&&r.repeat===c.repeat&&c.computedOver.includes(episodeOf(r.branch)));return required.length>0&&required.every(r=>runSet.has(r.id));}):armCross;
  const counts=countFor(runs,cross);
  return {schema:'measurement-v2',phase:config.phase,work:config.work,judge:config.judge,versions:{c2:packageC2.version,c3:manifest.version},hashes,branches,runs,cross,denominators:counts,...(subset?{selectedArms:selected,deferredArms:frozenArms.filter(a=>!selected.includes(a)),fullDenominators:fullCounts}:runSubset?{fullDenominators:fullCounts}:{}),...(runSubset?{selectedRunIds:requestedRunIds}:{}),oracleCanaries};
}
