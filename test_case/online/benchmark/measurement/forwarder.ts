import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { randomUUID } from 'node:crypto';
import { save } from './store.ts';
export type Route={endpoint:string;model:string;key:string};
// Transport only. It never parses SSE, changes model payloads, or authorizes tools.
export async function forwarder(root:string, route:Route, signal:AbortSignal) {
  const token=randomUUID(),session=randomUUID(); let inFlight=0,completed=0;const failures:any[]=[];const writes=new Set<Promise<void>>();const pending=new Set<http.ClientRequest>();
  fs.mkdirSync(root,{recursive:true,mode:0o700});
  const server=http.createServer(async(req,res)=>{
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization!==`Bearer ${token}`){res.writeHead(403).end();return;}
    if(signal.aborted){res.writeHead(503).end();return;}
    const id=randomUUID(), chunks:Buffer[]=[];
    try {for await(const c of req)chunks.push(Buffer.from(c));}catch{res.destroy();return;}
    const body=Buffer.concat(chunks);fs.writeFileSync(path.join(root,id+'.request.json'),body,{flag:'wx',mode:0o600});
    const target=new URL(route.endpoint); inFlight++;
    const output=fs.createWriteStream(path.join(root,id+'.response'),{flags:'wx',mode:0o600});
    let settled=false;const receipt:any={id,startedAt:new Date().toISOString(),http:null,complete:false,cost:'UNKNOWN'};
    const finish=(error?:unknown)=>{if(settled)return;settled=true;pending.delete(up);clearTimeout(timer);receipt.finishedAt=new Date().toISOString();if(error)receipt.error=String(error);if(error||!receipt.complete||receipt.http<200||receipt.http>=300)failures.push({...receipt});const written=new Promise<void>((resolve,reject)=>{output.once('error',reject);output.end(()=>{save(path.join(root,id+'.receipt.json'),receipt);inFlight--;completed++;resolve();});});writes.add(written);void written.then(()=>writes.delete(written),()=>{});};
    const up=(target.protocol==='https:'?https:http).request(target,{method:'POST',headers:{'authorization':`Bearer ${route.key}`,'content-type':'application/json','content-length':body.length,'user-agent':String(req.headers['user-agent']??'secretary-measurement/1'),'x-opencode-session':String(req.headers['x-opencode-session']??session)}},reply=>{
      receipt.http=reply.statusCode;
      res.writeHead(reply.statusCode??502,{'content-type':reply.headers['content-type']??'application/octet-stream'});
      reply.on('data',(chunk:Buffer)=>{reset();output.write(chunk);if(!res.destroyed)res.write(chunk);});
      reply.on('end',()=>{receipt.complete=reply.complete;finish();res.end();});
      reply.on('error',e=>{finish(e);res.destroy();});
      reply.on('aborted',()=>{finish('UPSTREAM_ABORTED');res.destroy();});
    });
    pending.add(up);
    let timer:NodeJS.Timeout;const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>up.destroy(Error('TRANSPORT_STALLED')),240_000);};reset();
    up.on('error',e=>{finish(e);if(!res.headersSent)res.writeHead(502);res.end();});
    res.on('close',()=>{if(!res.writableEnded)up.destroy(Error('TARGET_DISCONNECTED'));});up.end(body);
  });
  server.requestTimeout=0; server.timeout=0;
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=(server.address() as any).port;
  const close=async()=>{for(const p of pending)p.destroy(Error('OWNED_STOP'));server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await Promise.all(writes);};
  const abort=()=>{for(const p of pending)p.destroy(Error('OWNED_STOP'));};signal.addEventListener('abort',abort,{once:true});
  return {token,port,baseUrl:`http://127.0.0.1:${port}/v1`,state:()=>({inFlight,completed,failures:[...failures]}),close:async()=>{signal.removeEventListener('abort',abort);await close();}};
}
