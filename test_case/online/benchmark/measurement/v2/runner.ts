import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Plan,Branch,ScheduledRun,TargetFactory,Target,RunResult,Execution,Delivery,ItemResult,Observation,Arm} from './contract.ts';
import {save,loadPlan,sealV2,digest} from './store.ts';
import {WireGuard} from './guard.ts';
import {evidenceFiles} from '../store.ts';
function itemResults(branch:Branch):ItemResult[]{return branch.items.map(i=>({qid:i.qid,instrument:i.instrument,capabilities:i.capabilities,family:i.family,episode:branch.episode,track:branch.track,loadTier:branch.loadTier,capture:'PENDING',answer:'',messages:[]}));}
export function pendingRun(plan:Plan,run:ScheduledRun):RunResult{const b=plan.branches.find(b=>b.id===run.branch);if(!b)throw Error('MISSING_BRANCH');return {schema:'measurement-run-v2',run,phase:plan.phase,items:itemResults(b),deliveries:[],boundaries:[],resources:[],snapshots:[],complete:false};}
/** Target factories receive neither Plan nor Branch, even in their initial context. */
export async function executeBranch(plan:Plan,run:ScheduledRun,root:string,factory:TargetFactory,signal:AbortSignal):Promise<RunResult>{
  const branch=plan.branches.find(b=>b.id===run.branch)!;
  const result=pendingRun(plan,run),guard=new WireGuard(branch.allInputTexts,plan.oracleCanaries);
  let target:Target|undefined;let sequence=0;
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
  const deliver=async(delivery:Delivery,item?:ItemResult)=>{
    signal.throwIfAborted();guard.expose(delivery.text);guard.assert(delivery);
    const record={delivery,delivered:false} as RunResult['deliveries'][number];result.deliveries.push(record);
    // Persist intent BEFORE invoking native code. Unknown dispatch is never replayed in this run.
    save(path.join(root,`dispatch-${delivery.sequence}.json`),delivery);
    if(item){item.deliveryId=delivery.id;associations.set(delivery.id,item);}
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
