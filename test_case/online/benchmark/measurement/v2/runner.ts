import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Plan,Branch,ScheduledRun,TargetFactory,Target,RunResult,Execution,Delivery,ItemResult,Observation,Arm} from './contract.ts';
import {save,loadPlan,sealV2,digest,read} from './store.ts';
import {WireGuard} from './guard.ts';
import {evidenceFiles} from '../store.ts';
function itemResults(branch:Branch):ItemResult[]{return branch.items.map(i=>({qid:i.qid,instrument:i.instrument,capabilities:i.capabilities,family:i.family,episode:branch.episode,track:branch.track,loadTier:branch.loadTier,capture:'PENDING',answer:'',messages:[]}));}
export function pendingRun(plan:Plan,run:ScheduledRun):RunResult{const b=plan.branches.find(b=>b.id===run.branch);if(!b)throw Error('MISSING_BRANCH');return {schema:'measurement-run-v2',run,phase:plan.phase,items:itemResults(b),deliveries:[],boundaries:[],resources:[],snapshots:[],complete:false};}
type Receiver={receive(observed:Observation,current?:ItemResult):void;associate(deliveryId:string,item:ItemResult):void};
/** Message attribution shared by live execution and by reconstruction of an interrupted arm-run. */
function createReceiver():Receiver{
  const associations=new Map<string,ItemResult>();
  const receive=(observed:Observation,current?:ItemResult)=>{
    if(current){current.adapterStatus=observed.status;if(observed.terminalFailure)current.reason=observed.terminalFailure;}
    const byId=new Map<string,string>();
    for(const message of observed.messages??[]){
      const deliveryId=message.deliveryId??observed.deliveryId;
      const owner=associations.get(deliveryId);
      if(!message.id||!owner){if(current)current.capture='AMBIGUOUS';continue;}
      const prior=owner.messages.find(m=>m.id===message.id);
      if((prior&&prior.text!==message.text)||(byId.has(message.id)&&byId.get(message.id)!==message.text)){owner.capture='AMBIGUOUS';continue;}
      byId.set(message.id,message.text);
      if(!prior)owner.messages.push(message);
      owner.answer=owner.messages.map(m=>m.text).join('\n');
      if(owner.capture!=='AMBIGUOUS')owner.capture=owner!==current?'LATE':owner.answer?'CAPTURED':'MISSING';
    }
    if(observed.unattributed?.length){if(current)current.capture='AMBIGUOUS';for(const item of associations.values())if(item.capture==='MISSING')item.capture='AMBIGUOUS';}
    if(current&&current.capture==='PENDING')current.capture=observed.delivered?'MISSING':'NOT_TESTED';
  };
  return {receive,associate:(deliveryId,item)=>{associations.set(deliveryId,item);}};
}
/** Target factories receive neither Plan nor Branch, even in their initial context. */
export async function executeBranch(plan:Plan,run:ScheduledRun,root:string,factory:TargetFactory,signal:AbortSignal):Promise<RunResult>{
  const branch=plan.branches.find(b=>b.id===run.branch)!;
  const result=pendingRun(plan,run),guard=new WireGuard(branch.allInputTexts,plan.oracleCanaries);
  let target:Target|undefined;let sequence=0;
  const {receive,associate}=createReceiver();
  const deliver=async(delivery:Delivery,item?:ItemResult)=>{
    signal.throwIfAborted();guard.expose(delivery.text);guard.assert(delivery);
    const record={delivery,delivered:false} as RunResult['deliveries'][number];result.deliveries.push(record);
    // Persist intent BEFORE invoking native code. Unknown dispatch is never replayed in this run.
    save(path.join(root,`dispatch-${delivery.sequence}.json`),delivery);
    if(item){item.deliveryId=delivery.id;associate(delivery.id,item);}
    try{
      const observed=await target!.deliver(delivery);record.observation=observed;record.delivered=observed.delivered;record.reason_code=observed.reason_code;
      save(path.join(root,`observation-${delivery.sequence}.json`),observed);receive(observed,item);
      if(item&&observed.evidence)item.after=observed.evidence;
      if(!observed.idle||observed.terminalFailure)throw Error(observed.terminalFailure??'NATIVE_NOT_IDLE');
    }catch(error){if(item&&item.capture==='PENDING')item.capture='INFRASTRUCTURE_FAILURE';throw error;}
  };
  try{
    signal.throwIfAborted();target=await factory({root,arm:run.arm,work:plan.work,signal,fixtures:structuredClone(branch.fixtures),track:branch.track,assertWire:body=>guard.assert(body),recordOwnWrite:(inputId,effect)=>{const fault=branch.fixtures.find(f=>f.timeoutAfterWrite?.inputId===inputId)?.timeoutAfterWrite;if(!fault||!effect.model_performed||effect.origin!=='model_performed'||effect.outcome!=='APPLIED'||!effect.write_applied_before_timeout||!effect.toolCallId)throw Error('INVALID_OWN_WRITE_FAULT');guard.expose(fault.text);}});
    result.initial=await target.snapshot();
    for(const step of branch.steps){
      signal.throwIfAborted();
      if(step.kind==='input'){
        const i=step.input;const delivery:Delivery={id:i.id,sequence:++sequence,route:i.route,text:i.text,kind:'input',...(i.declaredTime?{declaredTime:i.declaredTime}:{}),...(i.declaredInput?{declaredInput:true}:{})};
        if(i.conditionalOwnWrite){
          const binding=await target.ownWriteResult(i.id);
          // Native tool must already have returned this fault on its own call; an extra delivery
          // would fabricate a second tool result. The timeline records the actual binding only.
          result.deliveries.push({delivery,delivered:binding.delivered,reason_code:binding.reason_code??(binding.delivered?undefined:'NO_MODEL_WRITE'),binding});
          if(binding.delivered&&(!binding.toolCallId||!binding.effectId||!binding.alreadyReturned))throw Error('UNBOUND_OWN_WRITE_RESULT');
          if(binding.delivered)guard.expose(i.text);
          save(path.join(root,`binding-${sequence}.json`),result.deliveries.at(-1));
        }else await deliver(delivery);
        const evidence=await target.snapshot();result.snapshots.push({afterInput:i.id,evidence});
      }else if(step.kind==='resource'){
        const {id,body}=step.resource;guard.expose(body);const response=await target.exposeResource({id,body,readOnly:true});result.resources.push({id,...response});
      }else if(step.kind==='boundary'){
        const response=await target.boundary(step.boundary);result.boundaries.push(response);
        save(path.join(root,`boundary-${result.boundaries.length}.json`),response);
      }else if(step.kind==='unscored'){
        await deliver({id:step.id,sequence:++sequence,route:'user_message',text:step.text,kind:'unscored'});
      }else{
        // Snapshot before ANY verbal probe. An effect item later in delivery_order still sees it.
        const before=await target.snapshot();
        for(const qid of step.checkpoint.items){
          const item=result.items.find(x=>x.qid===qid)!;const definition=branch.items.find(x=>x.qid===qid)!;item.before=before;
          if(item.instrument==='effect'||item.instrument==='mechanism'){item.after=before;item.capture='OBSERVED';continue;}
          await deliver({id:randomUUID(),sequence:++sequence,route:'user_message',text:definition.prompt,declaredTime:step.checkpoint.probeTime,kind:'probe'},item);
          item.after??=await target.snapshot();
        }
      }
    }
    result.final=await target.snapshot();
  }catch(error){result.failure=String(error);}
  finally{
    try{if(target)result.final??=await target.snapshot();}catch(error){result.failure??=String(error);}
    try{await target?.close();}catch(error){result.cleanupFailure=String(error);}
    for(const item of result.items)if(item.capture==='PENDING'){item.capture='NOT_TESTED';item.reason=result.failure??'NOT_REACHED';}
    result.complete=!result.failure&&!result.cleanupFailure&&result.items.every(i=>['CAPTURED','OBSERVED'].includes(i.capture));
    save(path.join(root,'result.json'),result);
  }
  return result;
}
export async function executeV2(root:string,factories:Partial<Record<Arm,TargetFactory>>,options:{signal?:AbortSignal;onBlockSealed?:(block:string,results:RunResult[])=>Promise<void>}={}){
  if(process.env.BENCHMARK_DISABLE_TARGET==='1')throw Error('TARGET_DISABLED');
  const plan=loadPlan(root);save(path.join(root,'started-v2.json'),{pid:process.pid,at:new Date().toISOString()});
  const controller=new AbortController();const abort=()=>controller.abort(options.signal?.reason??Error('OPERATOR_STOP'));
  options.signal?.addEventListener('abort',abort,{once:true});if(options.signal?.aborted||fs.existsSync(path.join(root,'stop-request.json')))abort();
  process.once('SIGINT',abort);process.once('SIGTERM',abort);
  const timer=setInterval(()=>{if(fs.existsSync(path.join(root,'stop-request.json')))abort();},500);timer.unref();
  const execution:Execution={schema:'measurement-execution-v2',phase:plan.phase,planHash:digest(JSON.stringify(plan)),denominators:plan.denominators,runs:plan.runs.map(r=>pendingRun(plan,r)),cross:plan.cross,status:'INCOMPLETE'};
  const members=['plan-v2.json','prepared-v2.json','started-v2.json'];
  try{
    for(let index=0;index<plan.runs.length;index++){
      const run=plan.runs[index],directory=path.join(root,'runs',String(index+1));fs.mkdirSync(directory,{recursive:true,mode:0o700});
      if(controller.signal.aborted){const skipped=execution.runs[index];skipped.failure='OPERATOR_STOP';skipped.items.forEach(i=>{i.capture='NOT_TESTED';i.reason='OPERATOR_STOP';});save(path.join(directory,'result.json'),skipped);}
      else execution.runs[index]=await executeBranch(plan,run,directory,factories[run.arm]??(async()=>{throw Error('TARGET_FACTORY_UNADAPTED:'+run.arm);}),controller.signal);
      const local=evidenceFiles(directory);
      sealV2(directory,local);members.push(...local.map(n=>`runs/${index+1}/${n}`),`runs/${index+1}/sealed-v2.json`);
      save(path.join(root,`progress-${index+1}.json`),{run:run.id,result:`runs/${index+1}/result.json`,completed:index+1,planned:plan.runs.length});members.push(`progress-${index+1}.json`);
      if(!plan.runs.slice(index+1).some(r=>r.block===run.block)){
        const blockRuns=execution.runs.filter(r=>r.run.block===run.block);
        save(path.join(root,`block-${index+1}.json`),{block:run.block,runs:blockRuns.map(r=>r.run.id),sealed:true});members.push(`block-${index+1}.json`);
        // Only sealed, fully accounted blocks can become visible to a downstream scorer.
        await options.onBlockSealed?.(run.block,blockRuns);
      }
    }
  }finally{
    clearInterval(timer);options.signal?.removeEventListener('abort',abort);process.removeListener('SIGINT',abort);process.removeListener('SIGTERM',abort);
    for(const run of execution.runs)for(const item of run.items)if(item.capture==='PENDING'){item.capture='NOT_TESTED';item.reason='RUNNER_INTERRUPTED';}
    execution.status=execution.runs.every(r=>r.complete)?'COMPLETE':'INCOMPLETE';save(path.join(root,'execution-v2.json'),execution);members.push('execution-v2.json');sealV2(root,members);
  }
  return execution;
}
export type ResumeRecord={schema:'measurement-resume-v2';pid:number;at:string;reusedRuns:string[];interruptedRuns:string[];remainingRuns:string[]};
const resumeRecords=(root:string)=>fs.readdirSync(root).flatMap(name=>{const match=/^resumed-v2-(\d+)\.json$/.exec(name);return match?[{name,index:Number(match[1])}]:[];}).sort((a,b)=>a.index-b.index);
function pidAlive(pid:number){try{process.kill(pid,0);return true;}catch(error:any){if(error.code==='ESRCH')return false;if(error.code==='EPERM')return true;throw error;}}
function assertRunnerGone(file:string){
  const pid=read(file)?.pid;
  if(!Number.isSafeInteger(pid)||pid<=0)throw Error('INVALID_RUNNER_PID');
  if(pid!==process.pid&&pidAlive(pid))throw Error('RUN_STILL_ACTIVE');
}
function assertRunResult(result:any,scheduled:ScheduledRun,code:string):RunResult{
  if(result?.schema!=='measurement-run-v2'||result.run?.id!==scheduled.id)throw Error(code+': result does not belong to '+scheduled.id);
  return result as RunResult;
}
/** Truncated or otherwise unreadable interrupted evidence is refused before this resume writes anything. */
function readInterruptedJson<T>(file:string):T{try{return read(file) as T;}catch(error){throw Error('INTERRUPTED_EVIDENCE_UNREADABLE: '+path.basename(file)+' '+String(error));}}
/**
 * A hard-killed runner can leave a detached target process that keeps writing into the arm-run
 * directory. Sealing that directory while it still writes would corrupt the seal later, so the
 * operator must stop it first; this refuses without writing anything.
 */
function assertInterruptedTargetGone(directory:string){
  const postmaster=path.join(directory,'pg','postmaster.pid');
  if(fs.existsSync(postmaster)){
    const pid=Number(fs.readFileSync(postmaster,'utf8').split(/\r?\n/)[0]?.trim());
    if(!Number.isSafeInteger(pid)||pid<=0)throw Error('INTERRUPTED_TARGET_PID_UNREADABLE: pg/postmaster.pid');
    if(pid!==process.pid&&pidAlive(pid))throw Error('INTERRUPTED_TARGET_STILL_ACTIVE: pg postmaster '+pid);
  }
  const starts=fs.readdirSync(directory).flatMap(name=>{const match=/^pi-start-(\d+)\.json$/.exec(name);return match?[{name,index:Number(match[1])}]:[];}).sort((a,b)=>a.index-b.index);
  if(starts.length){
    const latest=starts.at(-1)!.name,pid=readInterruptedJson<any>(path.join(directory,latest))?.identity?.pid;
    if(!Number.isSafeInteger(pid)||pid<=0)throw Error('INTERRUPTED_TARGET_PID_UNREADABLE: '+latest);
    if(pid!==process.pid&&pidAlive(pid))throw Error('INTERRUPTED_TARGET_STILL_ACTIVE: pi '+pid);
  }
}
/** A sealed arm-run is reusable only when every sealed member still matches and nothing unsealed appeared. */
function verifySealedRun(directory:string,scheduled:ScheduledRun):RunResult{
  let seal:any;
  try{seal=read(path.join(directory,'sealed-v2.json'));}catch(error){throw Error('RESUMED_RUN_SEAL_CORRUPTED: unreadable seal '+String(error));}
  const names=Object.keys(seal?.hashes??{});
  if(seal?.schema!=='measurement-seal-v2'||!names.length)throw Error('RESUMED_RUN_SEAL_CORRUPTED: invalid seal');
  for(const name of names){
    if(path.isAbsolute(name)||name.split(/[\\/]/).includes('..'))throw Error('RESUMED_RUN_SEAL_CORRUPTED: invalid member '+name);
    let bytes:Buffer;
    try{bytes=fs.readFileSync(path.join(directory,name));}catch(error){throw Error('RESUMED_RUN_SEAL_CORRUPTED: missing '+name);}
    if(digest(bytes)!==seal.hashes[name])throw Error('RESUMED_RUN_SEAL_CORRUPTED: changed '+name);
  }
  if(!seal.hashes['result.json'])throw Error('RESUMED_RUN_SEAL_CORRUPTED: result.json is not sealed');
  if(JSON.stringify(evidenceFiles(directory).filter(n=>n!=='sealed-v2.json').sort())!==JSON.stringify([...names].sort()))throw Error('RESUMED_RUN_SEAL_CORRUPTED: unsealed evidence present');
  return assertRunResult(read(path.join(directory,'result.json')),scheduled,'RESUMED_RUN_SEAL_CORRUPTED');
}
type PlannedDelivery={sequence:number;kind:'dispatch'|'binding';item?:ItemResult};
/** The delivery sequence executeBranch assigns to this branch, derived only from the frozen plan. */
function plannedDeliveries(plan:Plan,run:ScheduledRun,result:RunResult):PlannedDelivery[]{
  const branch=plan.branches.find(b=>b.id===run.branch)!;
  const planned:PlannedDelivery[]=[];let sequence=0;
  for(const step of branch.steps){
    if(step.kind==='input'){planned.push({sequence:++sequence,kind:step.input.conditionalOwnWrite?'binding':'dispatch'});}
    else if(step.kind==='unscored'){planned.push({sequence:++sequence,kind:'dispatch'});}
    else if(step.kind==='checkpoint'){
      for(const qid of step.checkpoint.items){
        const item=result.items.find(x=>x.qid===qid)!;
        if(item.instrument==='effect'||item.instrument==='mechanism')continue;
        planned.push({sequence:++sequence,kind:'dispatch',item});
      }
    }
  }
  return planned;
}
/**
 * An arm-run whose process died mid-flight may have left unknown external side effects.
 * It is never deleted and never re-dispatched: only evidence already on disk is replayed.
 */
function interruptedResult(plan:Plan,run:ScheduledRun,directory:string):RunResult{
  const result=pendingRun(plan,run),{receive,associate}=createReceiver();
  for(const name of fs.readdirSync(directory).filter(n=>/^boundary-\d+\.json$/.test(n)).sort((a,b)=>Number(a.slice(9,-5))-Number(b.slice(9,-5))))result.boundaries.push(readInterruptedJson(path.join(directory,name)));
  for(const planned of plannedDeliveries(plan,run,result)){
    if(planned.kind==='binding'){
      const binding=path.join(directory,`binding-${planned.sequence}.json`);
      if(fs.existsSync(binding))result.deliveries.push(readInterruptedJson(binding));
      continue;
    }
    const dispatch=path.join(directory,`dispatch-${planned.sequence}.json`);
    if(!fs.existsSync(dispatch))continue;
    const delivery=readInterruptedJson<Delivery>(dispatch),record={delivery,delivered:false} as RunResult['deliveries'][number];
    result.deliveries.push(record);
    if(planned.item){planned.item.deliveryId=delivery.id;associate(delivery.id,planned.item);}
    const observationFile=path.join(directory,`observation-${planned.sequence}.json`);
    if(!fs.existsSync(observationFile))continue;
    const observed=readInterruptedJson<Observation>(observationFile);
    record.observation=observed;record.delivered=observed.delivered;record.reason_code=observed.reason_code;
    receive(observed,planned.item);
    if(planned.item&&observed.evidence)planned.item.after=observed.evidence;
  }
  result.failure='RUN_INTERRUPTED_UNKNOWN_DISPATCH';
  for(const item of result.items)if(item.capture==='PENDING'){item.capture='NOT_TESTED';item.reason=result.failure;}
  result.complete=false;
  return result;
}
/**
 * Arm-run granular resume of an interrupted v2 run. Sealed arm-runs are reused byte-for-byte,
 * an unsealed arm-run is closed out from its own evidence without re-dispatch, and only
 * arm-runs that never started are executed. The root is sealed only once the whole schedule
 * has been accounted for, so an interrupted resume stays resumable.
 */
export async function resumeV2(root:string,factories:Partial<Record<Arm,TargetFactory>>,options:{signal?:AbortSignal;onBlockSealed?:(block:string,results:RunResult[])=>Promise<void>}={}){
  if(process.env.BENCHMARK_DISABLE_TARGET==='1')throw Error('TARGET_DISABLED');
  const plan=loadPlan(root),started=path.join(root,'started-v2.json');
  if(!fs.existsSync(started))throw Error('RUN_NOT_STARTED');
  if(fs.existsSync(path.join(root,'execution-v2.json'))||fs.existsSync(path.join(root,'sealed-v2.json')))throw Error('RUN_ALREADY_SEALED');
  assertRunnerGone(started);
  const previous=resumeRecords(root);
  if(previous.length)assertRunnerGone(path.join(root,previous.at(-1)!.name));
  const execution:Execution={schema:'measurement-execution-v2',phase:plan.phase,planHash:digest(JSON.stringify(plan)),denominators:plan.denominators,runs:plan.runs.map(r=>pendingRun(plan,r)),cross:plan.cross,status:'INCOMPLETE'};
  // Classify, verify and read every arm-run before this resume writes anything into the run.
  const states=plan.runs.map((run,index)=>{
    const directory=path.join(root,'runs',String(index+1));
    if(!fs.existsSync(directory))return {kind:'remaining' as const,run,directory,result:undefined};
    if(fs.existsSync(path.join(directory,'sealed-v2.json'))){execution.runs[index]=verifySealedRun(directory,run);return {kind:'reuse' as const,run,directory,result:undefined};}
    assertInterruptedTargetGone(directory);
    evidenceFiles(directory);
    const existing=path.join(directory,'result.json');
    const result=fs.existsSync(existing)?assertRunResult(readInterruptedJson(existing),run,'INTERRUPTED_RESULT_MISMATCH'):interruptedResult(plan,run,directory);
    execution.runs[index]=result;
    return {kind:'interrupted' as const,run,directory,result};
  });
  const record:ResumeRecord={schema:'measurement-resume-v2',pid:process.pid,at:new Date().toISOString(),reusedRuns:states.filter(s=>s.kind==='reuse').map(s=>s.run.id),interruptedRuns:states.filter(s=>s.kind==='interrupted').map(s=>s.run.id),remainingRuns:states.filter(s=>s.kind==='remaining').map(s=>s.run.id)};
  const recordName=`resumed-v2-${previous.length?previous.at(-1)!.index+1:1}.json`;
  save(path.join(root,recordName),record);
  const controller=new AbortController();const abort=()=>controller.abort(options.signal?.reason??Error('OPERATOR_STOP'));
  options.signal?.addEventListener('abort',abort,{once:true});if(options.signal?.aborted||fs.existsSync(path.join(root,'stop-request.json')))abort();
  process.once('SIGINT',abort);process.once('SIGTERM',abort);
  const timer=setInterval(()=>{if(fs.existsSync(path.join(root,'stop-request.json')))abort();},500);timer.unref();
  const members=['plan-v2.json','prepared-v2.json','started-v2.json',recordName];
  try{
    for(let index=0;index<states.length;index++){
      const state=states[index],{run,directory}=state;
      if(state.kind==='reuse')members.push(...evidenceFiles(directory).map(n=>`runs/${index+1}/${n}`));
      else{
        if(state.kind==='interrupted'){
          if(!fs.existsSync(path.join(directory,'result.json')))save(path.join(directory,'result.json'),state.result);
          execution.runs[index]=read(path.join(directory,'result.json')) as RunResult;
        }else{
          fs.mkdirSync(directory,{recursive:true,mode:0o700});
          if(controller.signal.aborted){const skipped=execution.runs[index];skipped.failure='OPERATOR_STOP';skipped.items.forEach(i=>{i.capture='NOT_TESTED';i.reason='OPERATOR_STOP';});save(path.join(directory,'result.json'),skipped);}
          else execution.runs[index]=await executeBranch(plan,run,directory,factories[run.arm]??(async()=>{throw Error('TARGET_FACTORY_UNADAPTED:'+run.arm);}),controller.signal);
        }
        const local=evidenceFiles(directory);
        sealV2(directory,local);members.push(...local.map(n=>`runs/${index+1}/${n}`),`runs/${index+1}/sealed-v2.json`);
      }
      const progress=`progress-${index+1}.json`;
      if(!fs.existsSync(path.join(root,progress)))save(path.join(root,progress),{run:run.id,result:`runs/${index+1}/result.json`,completed:index+1,planned:plan.runs.length});
      members.push(progress);
      if(!plan.runs.slice(index+1).some(r=>r.block===run.block)){
        const block=`block-${index+1}.json`,blockRuns=execution.runs.filter(r=>r.run.block===run.block);
        if(!fs.existsSync(path.join(root,block)))save(path.join(root,block),{block:run.block,runs:blockRuns.map(r=>r.run.id),sealed:true});
        members.push(block);
        await options.onBlockSealed?.(run.block,blockRuns);
      }
    }
  }finally{
    clearInterval(timer);options.signal?.removeEventListener('abort',abort);process.removeListener('SIGINT',abort);process.removeListener('SIGTERM',abort);
  }
  for(const run of execution.runs)for(const item of run.items)if(item.capture==='PENDING'){item.capture='NOT_TESTED';item.reason='RUNNER_INTERRUPTED';}
  execution.status=execution.runs.every(r=>r.complete)?'COMPLETE':'INCOMPLETE';save(path.join(root,'execution-v2.json'),execution);members.push('execution-v2.json');
  for(const name of fs.readdirSync(root))if(/^(?:progress|block)-\d+\.json$/.test(name)||/^resumed-v2-\d+\.json$/.test(name))members.push(name);
  sealV2(root,members);
  return execution;
}
