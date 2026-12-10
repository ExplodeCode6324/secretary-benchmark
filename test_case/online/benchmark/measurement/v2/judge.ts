import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {digest,save} from './store.ts';
import type {Judge,JudgeRequest,JudgeReply} from './scoring.ts';
import {formatBackoffMs} from './scoring.ts';
import type {ModelRoute} from './contract.ts';
export const pinnedJudgeRevision='97a9ae8ee55d31bebce49f1fb6b5ef775323976a';
/** Bounded transport attempts: the first try plus at most three retries. */
export const transportAttemptLimit=4;
export const transportBackoffMs=[2000,5000,15000];
/** The scoring layer's light format-contract pause, re-exported for operator wiring and tests. */
export {formatBackoffMs};
const transportCodes=['ECONNRESET','ETIMEDOUT','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','UND_ERR_','EPIPE'];
// Deterministic and semantic refusals are terminal evidence, never a transport transient.
const neverRetry=/JUDGE_IDENTITY_DRIFT|JUDGE_REVISION_DRIFT|READER_ISOLATION_DRIFT|JUDGE_DISABLED|QUALIFICATION_LABEL_MISMATCH|C2_ATOMIC_DISAGREEMENT|JUDGE_HTTP_(400|401|403|404|422)\b/;
/**
 * Only pure transport transients are retryable: network errors, upstream 429/502/503/504 and an
 * incomplete reader that was not caused by a drift or an abort. A valid verdict, a semantic
 * mismatch, a drift and a user abort are never retried.
 */
export function transportTransient(error:unknown):boolean{
  const message=String(error);
  if(!message||neverRetry.test(message))return false;
  if(/AbortError|This operation was aborted/i.test(message))return false;
  if(/JUDGE_HTTP_(429|502|503|504)\b/.test(message))return true;
  if(/READER_INCOMPLETE/.test(message))return true;
  if(/fetch failed|terminated|socket hang up/i.test(message))return true;
  return transportCodes.some(code=>message.includes(code));
}
type AttemptRecord={attempt:number;directory:string;error:string;at:string};
export type TransportRetryOptions={attempts?:number;backoffMs?:number[];signal?:AbortSignal;canDispatch?:()=>boolean};
function recordTransportAttempts(directory:string,attempts:AttemptRecord[]){
  // This is our own evolving summary, not a judge audit file: it must be updatable between
  // attempts while the per-attempt `wx` files below it stay immutable.
  fs.writeFileSync(path.join(directory,'transport-attempts.json'),JSON.stringify({schema:'measurement-transport-attempts-v2',attempts},null,2)+'\n',{mode:0o600});
}
/**
 * Backoff that stops immediately on an abort or a tripped drift breaker. It never keeps waiting
 * once the grade has decided that no further request may be dispatched.
 */
async function pause(ms:number,options:TransportRetryOptions,stop:()=>never){
  const end=Date.now()+Math.max(0,ms);
  while(Date.now()<end){
    if(options.signal?.aborted||(options.canDispatch&&!options.canDispatch()))stop();
    await new Promise(resolve=>setTimeout(resolve,Math.min(100,Math.max(1,end-Date.now()))));
  }
  if(options.signal?.aborted||(options.canDispatch&&!options.canDispatch()))stop();
}
/**
 * Retry one judge transport attempt only on whitelisted transients. The first attempt writes into
 * `directory`; later transports use `transport-retry-<n>` so a `wx` audit file (native wire,
 * response SSE, reader stderr, reader result) is never overwritten. Every transport error is
 * recorded in `transport-attempts.json`, which is sealed together with the rest of the grade.
 */
export async function withTransportRetry<T>(attempt:(directory:string)=>Promise<T>,directory:string,options:TransportRetryOptions={}):Promise<T>{
  const attempts=Math.max(1,Math.floor(options.attempts??transportAttemptLimit));
  const backoff=options.backoffMs??transportBackoffMs;
  const log:AttemptRecord[]=[];let last:unknown;
  for(let n=1;n<=attempts;n++){
    const target=n===1?directory:path.join(directory,`transport-retry-${n}`);
    if(n>1)fs.mkdirSync(target,{recursive:true,mode:0o700});
    try{return await attempt(target);}
    catch(error){
      last=error;
      log.push({attempt:n,directory:path.relative(directory,target)||'.',error:String(error),at:new Date().toISOString()});
      const retry=transportTransient(error)&&!options.signal?.aborted&&!(options.canDispatch&&!options.canDispatch())&&n<attempts;
      if(retry||n>1)recordTransportAttempts(directory,log);
      if(!retry)throw error;
      await pause(backoff[n-1]??backoff.at(-1)??0,options,()=>{throw error;});
    }
  }
  throw last;
}
/** Reuses the isolated native Hermes reader protocol; credentials never enter its process. */
export function nativeJudge(route:ModelRoute,options:{key:string;hermes:string;python?:string;revision?:string;signal?:AbortSignal;transport?:{attempts?:number;backoffMs?:number[]}}):Judge{
  const revision=options.revision??pinnedJudgeRevision;
  if(!path.isAbsolute(options.hermes)||revision!==pinnedJudgeRevision)throw Error('PINNED_HERMES_REQUIRED');
  if(!route.endpoint.endsWith('/chat/completions'))throw Error('JUDGE_CHAT_COMPLETIONS_ENDPOINT_REQUIRED');
  const transport={attempts:options.transport?.attempts??transportAttemptLimit,backoffMs:options.transport?.backoffMs??transportBackoffMs};
  // One complete transport attempt: spawn the reader, forward exactly its wire body, read the SSE.
  const attempt=async(request:JudgeRequest,directory:string):Promise<JudgeReply>=>{
    const home=path.join(directory,'home');fs.mkdirSync(home,{recursive:true,mode:0o700});
    const log=fs.openSync(path.join(directory,'reader.stderr'),'wx',0o600);
    const proc=spawn(options.python??path.join(options.hermes,'venv/bin/python'),['-I','-B',fileURLToPath(new URL('./reader.py',import.meta.url))],{cwd:home,env:{PYTHONDONTWRITEBYTECODE:'1',HOME:home,HERMES_HOME:home,HERMES_SAFE_MODE:'1',HERMES_IGNORE_RULES:'1',HERMES_IGNORE_USER_CONFIG:'1',HERMES_DISABLE_PLUGINS:'1',HERMES_DISABLE_MCP:'1',HERMES_STREAM_RETRIES:'0',HERMES_DISABLE_LAZY_INSTALLS:'1',PATH:'/usr/bin:/bin:/opt/homebrew/bin',LANG:'en_US.UTF-8'},stdio:['pipe','pipe',log]});fs.closeSync(log);
    const closed=new Promise<number|null>((resolve,reject)=>{proc.once('error',reject);proc.once('close',resolve);});void closed.catch(()=>{});
    const abort=()=>proc.kill('SIGTERM');options.signal?.addEventListener('abort',abort,{once:true});
    let timer:NodeJS.Timeout|undefined=setTimeout(()=>proc.kill('SIGKILL'),60000);let wire:any,result:any;const models=new Set<string>();
    try{
      options.signal?.throwIfAborted();
      proc.stdin!.write(JSON.stringify({hermes:options.hermes,revision,query:request.query,provider:route.provider,model:route.model,endpoint:route.endpoint,base_url:route.endpoint.slice(0,-'/chat/completions'.length)})+'\n');
      for await(const line of readline.createInterface({input:proc.stdout!})){
        const event=JSON.parse(line);
        if(event.type==='wire'){
          if(wire||event.sha256!==digest(event.body))throw Error('READER_WIRE_INVALID');
          wire=event;clearTimeout(timer);save(path.join(directory,'native-wire.json'),event);
          const body=JSON.parse(event.body);
          if(body.model!==route.model||body.messages.length!==1||body.messages[0].role!=='user'||body.messages[0].content!==request.query||body.tools?.length)throw Error('READER_ISOLATION_DRIFT');
          const response=await fetch(route.endpoint,{method:'POST',headers:{authorization:'Bearer '+options.key,'content-type':'application/json','user-agent':event.userAgent,'x-opencode-session':event.session},body:event.body,signal:options.signal,redirect:'error'});
          const sse=await response.text();fs.writeFileSync(path.join(directory,'response.sse'),sse,{flag:'wx',mode:0o600});
          if(!response.ok)throw Error('JUDGE_HTTP_'+response.status);
          for(const line of sse.split(/\r?\n/)){if(!line.startsWith('data:'))continue;try{const chunk=JSON.parse(line.slice(5));if(typeof chunk.model==='string')models.add(chunk.model);}catch{}}
          if(models.size!==1||!models.has(route.model))throw Error('JUDGE_IDENTITY_DRIFT');
          timer=setTimeout(()=>proc.kill('SIGKILL'),60000);proc.stdin!.end(JSON.stringify({sse})+'\n');
        }else if(event.type==='result'){
          if(result||!wire||event.wire!==wire.sha256||event.release!==revision)throw Error('READER_RESULT_INVALID');result=event;
        }else throw Error('UNKNOWN_READER_EVENT');
      }
      if(await closed!==0||!result)throw Error('READER_INCOMPLETE');save(path.join(directory,'reader-result.json'),result);return {raw:result.raw,model:[...models][0],revision};
    }finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort);proc.kill();await closed.catch(()=>{});}
  };
  return {route,revision,policy:{transport,formatBackoffMs},async evaluate(request,directory,context):Promise<JudgeReply>{
    if(process.env.BENCHMARK_DISABLE_JUDGE==='1')throw Error('JUDGE_DISABLED');
    return withTransportRetry(dir=>attempt(request,dir),directory,{attempts:transport.attempts,backoffMs:transport.backoffMs,signal:options.signal,canDispatch:context?.canDispatch});
  }};
}
