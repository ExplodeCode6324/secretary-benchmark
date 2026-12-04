import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {repository} from '../io.ts';
import {validateTimeline} from '../operator/questions.ts';
import {createRun,save,read,seal,cleanSource,source,digest,evidenceFiles} from './store.ts';
import {secretary,prok,type Target} from './targets.ts';
import {getModel} from '@earendil-works/pi-ai/compat';
import {approximateCost} from './cost.ts';
import type {Route} from './forwarder.ts';
export function prepare(config:any) {
  if(Object.keys(config).some(k=>!['schema','timeline','model','endpoint'].includes(k))||config.schema!=='measurement-v1')throw Error('INVALID_MEASUREMENT_CONFIG');
  validateTimeline(config.timeline,true);
  if(config.timeline.length!==6||config.timeline.filter((e:any)=>e.type==='question').length!==3)throw Error('EXPECTED_SIX_EVENTS_THREE_QUESTIONS');
  if(config.model!=='deepseek-v4.1-flash'||config.endpoint!=='https://opencode.ai/inference/go/openai/v1/chat/completions')throw Error('UNREVIEWED_ROUTE');
  const sources=cleanSource(),{id,root}=createRun(),native=getModel('opencode-go',config.model);
  const capacity={contextWindow:native?.contextWindow??'UNKNOWN',maxTokens:native?.maxTokens??'UNKNOWN',source:'pinned SDK catalogue; not provider guarantee'};
  save(path.join(root,'config.json'),config);save(path.join(root,'prepared.json'),{schema:'measurement-v1',id,sources,capacity,config:digest(JSON.stringify(config))});return {id,root};
}
export async function runPair(root:string,key:string) {
  if(process.env.BENCHMARK_DISABLE_TARGET==='1')throw Error('TARGET_DISABLED');
  const prepared=read(path.join(root,'prepared.json')),config=read(path.join(root,'config.json'));
  if(JSON.stringify(cleanSource())!==JSON.stringify(prepared.sources)||digest(JSON.stringify(config))!==prepared.config)throw Error('PREPARED_SOURCE_OR_CONFIG_CHANGED');
  return executePair(root,key,{prok,secretary});
}
export async function executePair(root:string,key:string,factories:{prok:typeof prok;secretary:typeof secretary}) {
  if(process.env.BENCHMARK_DISABLE_TARGET==='1')throw Error('TARGET_DISABLED');
  const prepared=read(path.join(root,'prepared.json')),config=read(path.join(root,'config.json'));
  save(path.join(root,'started.json'),{at:new Date().toISOString(),pid:process.pid}); // exclusive: no repeat delivery after uncertain failure
  const controller=new AbortController();const route:Route={endpoint:config.endpoint,model:config.model,key};
  const stop=()=>controller.abort(Error('OPERATOR_STOP'));process.once('SIGTERM',stop);process.once('SIGINT',stop);
  const check=setInterval(()=>{if(fs.existsSync(path.join(root,'stop-request.json')))controller.abort(Error(read(path.join(root,'stop-request.json')).reason??'OPERATOR_STOP'));},500);check.unref();
  const execution:any={schema:'measurement-execution-v1',id:prepared.id,sources:source(),timeline:config.timeline,arms:[],startedAt:new Date().toISOString(),cost:'UNKNOWN'};
  try {
    for(const name of ['prok','secretary']){
      const arm:any={name,events:[],failure:null,boundary:null};execution.arms.push(arm);
      const directory=path.join(root,name);fs.mkdirSync(directory,{mode:0o700});let target:Target|undefined;
      try{
        controller.signal.throwIfAborted();target=await factories[name as keyof typeof factories](directory,route,controller.signal);
        for(const [index,event] of config.timeline.entries()){
          controller.signal.throwIfAborted();const id=randomUUID();
          save(path.join(directory,`delivery-${index+1}.json`),{id,sequence:index+1,text:event.text,at:new Date().toISOString()});
          const record:any={sequence:index+1,eventId:id,questionId:event.type==='question'?event.id:null,messages:[],answer:'',status:'MISSING'};
          arm.events.push(record); // persisted delivery remains delivered even when observation fails
          const observed=await target.deliver({id,sequence:index+1,text:event.text});
          save(path.join(directory,`observation-${index+1}.json`),observed);
          const unique=new Map<string,any>();let ambiguous=false;
          for(const m of observed.messages??[]){if(!m.id){ambiguous=true;continue;}const prior=unique.get(m.id);if(prior&&prior.text!==m.text)ambiguous=true;unique.set(m.id,m);}
          if(observed.unattributed?.length){
            record.unattributed=observed.unattributed;
            const previous=arm.events.at(-2);if(previous?.questionId&&index-1!==3)previous.status='AMBIGUOUS';
          }
          record.transportFailures=observed.transportFailures??[];
          record.inputId=observed.inputId;record.messages=[...unique.values()];record.answer=record.messages.map((m:any)=>m.text).join('\n');
          record.status=ambiguous?'AMBIGUOUS':record.answer?'UNGRADED':'MISSING';
          if(observed.terminalFailure||observed.idle===false){record.status='MISSING';record.reason=observed.terminalFailure??'STALLED';throw Error(JSON.stringify(record.reason));}
          if(!record.answer&&record.transportFailures.length)record.reason='TRANSPORT_FAILURE_WITHOUT_ANSWER';
          if(index===3){arm.boundary=await target.boundary();save(path.join(directory,'boundary.json'),arm.boundary);}
        }
      }catch(error){arm.failure=String(error);save(path.join(directory,'failure.json'),{error:String(error),at:new Date().toISOString()});}
      finally{try{await target?.close();}catch(error){arm.cleanupFailure=String(error);}save(path.join(directory,'arm.json'),arm);seal(directory,evidenceFiles(directory));}
      if(name==='prok'){save(path.join(root,'partial-execution.json'),{...execution,status:'INCOMPLETE',arms:[arm,{name:'secretary',events:[],failure:'NOT_COMPLETED'}]});seal(root,evidenceFiles(root),'partial-sealed.json');}
      // No answers or scores are emitted before both arms have been sealed.
    }
  }finally{
    clearInterval(check);process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);
    execution.cost=approximateCost(root,getModel('opencode-go',config.model)?.cost);execution.status=execution.arms.every((a:any)=>!a.failure&&!a.cleanupFailure&&a.events.filter((e:any)=>e.questionId&&e.answer&&e.status!=='AMBIGUOUS').length===3)?'COMPLETE':'INCOMPLETE';execution.finishedAt=new Date().toISOString();save(path.join(root,'execution.json'),execution);
    seal(root,evidenceFiles(root));
  }
  return {id:execution.id,arms:execution.arms.map((a:any)=>({name:a.name,events:a.events.length,failure:a.failure,answered:a.events.filter((e:any)=>e.questionId&&e.answer).length}))};
}
