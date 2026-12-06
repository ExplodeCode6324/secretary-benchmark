// Waiting/parked work is evidence, not an in-flight call.
export function parkedApprovalActivities(activity:any) {
  return (activity?.activities??[]).filter((a:any)=>a.status==='waiting'&&(a.kind==='authorization'||(a.actions??[]).some((x:string)=>x==='authorization'||x==='decisions'))).map((a:any)=>({id:a.id,kind:a.kind,phase:a.phase,status:a.status,actions:[...(a.actions??[])],scope:a.scope,started_at:a.started_at,last_progress_at:a.last_progress_at}));
}
export function waitingApproval(activity:any) {
  return parkedApprovalActivities(activity).length>0;
}
/** Delivery/boundary quiescence: only in-flight work blocks; parked approval stays recorded evidence. */
export function deliveryQuiescent(activity:any) {
  return !nativeActive(activity);
}
export function nativeActive(activity:any) {
  return !!(activity.truncated||activity.queue.accepted||activity.queue.claimed||activity.queue.feedback||activity.activities.some((a:any)=>a.status==='running'));
}
export const blockedNetworkErrors=['EHOSTUNREACH','ENETUNREACH','EACCES','EPERM','ENOTFOUND'];
export function networkCanaryScript(hosts:string[],port=22) {
  return `const fs=require('fs'),net=require('net');const paths=['/Users','/Volumes','/var/run/docker.sock'];if(paths.some(p=>fs.existsSync(p)))process.exit(2);Promise.all(${JSON.stringify(hosts)}.map(host=>new Promise((resolve,reject)=>{const s=net.connect(${port},host);s.on('connect',()=>{s.destroy();reject(Error('LAN_ALLOWED:'+host))});s.on('error',e=>${JSON.stringify(blockedNetworkErrors)}.includes(e.code)?resolve(true):reject(e));s.setTimeout(1500,()=>{s.destroy();resolve(true)});}))).then(()=>console.log('ISOLATED')).catch(e=>{console.error(e.message);process.exit(3)});`;
}
