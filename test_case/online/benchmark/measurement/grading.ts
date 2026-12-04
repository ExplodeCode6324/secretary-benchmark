import fs from 'node:fs';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import readline from 'node:readline';
import {randomUUID} from 'node:crypto';
import {repository} from '../io.ts';
import {atomicItem,atomicPacket,parseAtomic,probeChecks,validateControlSuite} from '../operator/atomic.ts';
import {wireQuery} from '../operator/questions.ts';
import {save,read,verify,digest,attempts,executionFile} from './store.ts';
import {forwarder,type Route} from './forwarder.ts';

async function nativeReader(directory:string,query:string,gateway:Awaited<ReturnType<typeof forwarder>>) {
  const hermes=process.env.BENCHMARK_HERMES_ROOT;
  if(!hermes||!path.isAbsolute(hermes))throw Error('HERMES_ROOT_REQUIRED');
  const py=process.env.BENCHMARK_HERMES_PYTHON??path.join(hermes,'venv/bin/python');
  const home=path.join(directory,'home');fs.mkdirSync(home,{recursive:true,mode:0o700});
  const log=fs.openSync(path.join(directory,'reader.stderr'),'wx',0o600);
  const proc=spawn(py,['-I',path.join(repository,'test_case/online/benchmark/measurement/reader.py')],{cwd:home,env:{HOME:home,HERMES_HOME:home,HERMES_SAFE_MODE:'1',HERMES_IGNORE_RULES:'1',HERMES_IGNORE_USER_CONFIG:'1',HERMES_DISABLE_PLUGINS:'1',HERMES_DISABLE_MCP:'1',HERMES_STREAM_RETRIES:'0',HERMES_DISABLE_LAZY_INSTALLS:'1',PATH:'/usr/bin:/bin:/opt/homebrew/bin',LANG:'en_US.UTF-8'},stdio:['pipe','pipe',log]});fs.closeSync(log);
  const closed=new Promise<number|null>((resolve,reject)=>{proc.once('error',reject);proc.once('close',resolve)});void closed.catch(()=>{});
  let result:any,wire:any,models:string[]=[];let timer:NodeJS.Timeout|undefined=setTimeout(()=>proc.kill('SIGKILL'),60000);
  try {
    proc.stdin!.write(JSON.stringify({hermes,query})+'\n');
    for await(const line of readline.createInterface({input:proc.stdout!})){
      const event=JSON.parse(line);
      if(event.type==='wire'){
        if(wire||event.sha256!==digest(event.body))throw Error('READER_WIRE_INVALID');wire=event;clearTimeout(timer);
        save(path.join(directory,'wire.json'),event);
        const response=await fetch(gateway.baseUrl+'/chat/completions',{method:'POST',headers:{authorization:`Bearer ${gateway.token}`,'content-type':'application/json','user-agent':event.userAgent,'x-opencode-session':event.session},body:event.body});
        const sse=await response.text();fs.writeFileSync(path.join(directory,'response.sse'),sse,{flag:'wx',mode:0o600});
        if(!response.ok)throw Error('JUDGE_HTTP_'+response.status);
        // Identity observation only; Hermes parses the actual completion.
        for(const line of sse.split(/\r?\n/)){if(!line.startsWith('data:'))continue;try{const x=JSON.parse(line.slice(5));if(typeof x.model==='string')models.push(x.model);}catch{}}
        models=[...new Set(models)];if(models.length!==1||models[0]!=='deepseek-v4.1-flash')throw Error('JUDGE_IDENTITY_DRIFT');
        timer=setTimeout(()=>proc.kill('SIGKILL'),60000);
        proc.stdin!.end(JSON.stringify({sse})+'\n');
      }else if(event.type==='result'){if(result||!wire||event.wire!==wire.sha256)throw Error('READER_RESULT_INVALID');result=event;}
      else throw Error('UNKNOWN_READER_EVENT');
    }
    if(await closed!==0||!result)throw Error('READER_INCOMPLETE');
    save(path.join(directory,'reader-result.json'),result);return {raw:result.raw,models};
  }finally{clearTimeout(timer);proc.kill();await closed.catch(()=>{});}
}
export async function gradePair(root:string,controls:any,route:Route) {
  if(process.env.BENCHMARK_DISABLE_JUDGE==='1')throw Error('JUDGE_DISABLED');
  const execution=verify(root);validateControlSuite(controls);
  if(controls.visibility!=='WITHHELD'||controls.items.length!==16)throw Error('QUALIFICATION_SUITE_REQUIRED');
  const id=randomUUID(),directory=path.join(root,'grades',id);fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const controller=new AbortController(),gateway=await forwarder(path.join(directory,'transport'),route,controller.signal);
  const qualificationKey=digest(JSON.stringify({day:new Date().toISOString().slice(0,10),controls:digest(JSON.stringify(controls)),model:route.model,endpoint:route.endpoint,reader:digest(fs.readFileSync(path.join(repository,'test_case/online/benchmark/measurement/reader.py'))),rules:digest(fs.readFileSync(path.join(repository,'test_case/online/benchmark/operator/atomic.ts'))),prompt:digest(fs.readFileSync(path.join(repository,'test_case/online/benchmark/operator/fact-grading-v2.txt'))),hermes:execFileSync('git',['rev-parse','HEAD'],{cwd:process.env.BENCHMARK_HERMES_ROOT!,encoding:'utf8'}).trim()}));
  const result:any={schema:'measurement-grade-v1',id,createdAt:new Date().toISOString(),qualificationKey,execution:digest(fs.readFileSync(executionFile(root))),qualification:{admitted:false,checked:0},questions:[],failures:[]};
  save(path.join(directory,'controls.json'),controls);
  const request=async(item:any,label:string)=>attempts(async(attempt)=>{
    const p=path.join(directory,label,`${attempt}-${randomUUID()}`);fs.mkdirSync(p,{recursive:true,mode:0o700});
    const query=wireQuery(atomicPacket([item]));save(path.join(p,'input.json'),{item,query});
    const response=await nativeReader(p,query,gateway);return parseAtomic(response.raw,[item])[0];
  },(attempt,error)=>{result.failures.push({label,attempt,error:String(error)});if(String(error).includes('IDENTITY_DRIFT'))throw error;});
  try {
    const prior=fs.readdirSync(path.join(root,'grades')).filter(x=>x!==id).map(x=>path.join(root,'grades',x,'grade.json')).filter(p=>fs.existsSync(p)).map(p=>{const b=fs.readFileSync(p);if(fs.readFileSync(p+'.sha256','utf8').trim()!==digest(b))throw Error('GRADE_CHANGED');return JSON.parse(b.toString());}).find(g=>g.qualificationKey===qualificationKey&&g.qualification.admitted);
    if(prior)result.qualification={...prior.qualification,reusedFrom:prior.id};
    for(const c of prior?[]:controls.items){
      const item=atomicItem(c.id,c.question,c.reference,c.answer),row=await request(item,'qualification-'+c.id);
      const pass=JSON.stringify(row.facts.map((f:any)=>f.verdict))===JSON.stringify(c.expected.labels)&&row.abstained===c.expected.abstained&&probeChecks(c.expected,row).every(x=>x.pass);
      result.qualification.checked++;if(!pass)throw Error('QUALIFICATION_LABEL_MISMATCH:'+c.id);
    }
    result.qualification.admitted=true;
    for(const arm of execution.arms)for(const question of execution.timeline.filter((e:any)=>e.type==='question')){
      const event=arm.events.find((e:any)=>e.questionId===question.id);
      if(event?.status==='AMBIGUOUS'){result.questions.push({arm:arm.name,id:question.id,status:'AMBIGUOUS'});continue;}
      if(!event||!event.answer||event.status==='MISSING'){result.questions.push({arm:arm.name,id:question.id,status:event?'MISSING':'NOT_EXECUTED',reason:event?.reason??arm.failure});continue;}
      try{const row=await request(atomicItem(question.id,question.text,question.reference,event.answer),arm.name+'-'+question.id);result.questions.push({arm:arm.name,id:question.id,status:row.verdict,...row});}
      catch(error){if(String(error).includes('IDENTITY_DRIFT'))throw error;result.questions.push({arm:arm.name,id:question.id,status:'JUDGE_FAILED',error:String(error)});}
    }
  }catch(error){result.qualification.admitted=false;result.questions=[];result.failures.push({stage:'qualification',error:String(error)});for(const arm of execution.arms)for(const q of execution.timeline.filter((e:any)=>e.type==='question'))result.questions.push({arm:arm.name,id:q.id,status:(()=>{const event=arm.events.find((e:any)=>e.questionId===q.id);return !event?'NOT_EXECUTED':event.status==='AMBIGUOUS'?'AMBIGUOUS':(!event.answer||event.status==='MISSING')?'MISSING':'JUDGE_FAILED';})()});}
  finally{await gateway.close();save(path.join(directory,'grade.json'),result);fs.writeFileSync(path.join(directory,'grade.json.sha256'),digest(fs.readFileSync(path.join(directory,'grade.json')))+'\n',{flag:'wx',mode:0o600});}
  return result;
}
