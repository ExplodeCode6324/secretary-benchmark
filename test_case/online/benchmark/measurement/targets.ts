import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {repository} from '../io.ts';
import {newDatabase, initializeDatabase, startDatabase, createDatabase, coreDSN, stopDatabase, dumpDatabase} from '../postgres.ts';
import {startTarget} from '../operator/sandbox.ts';
import {ProkBotRuntimeSession} from '../prokbot/runtime.ts';
import {resolveProkBotExecutor,execOnRuntimeHost} from '../prokbot/guest.ts';
import {isolatedLima,reverseBroker} from '../operator/prok-tunnel.ts';
import {forwarder,type Route} from './forwarder.ts';
import {save,ProgressClock} from './store.ts';
export type Event={id:string;sequence:number;text:string};
export type Target={deliver(e:Event):Promise<any>;boundary():Promise<any>;close():Promise<void>};
export async function secretary(root:string,route:Route,signal:AbortSignal):Promise<Target> {
  if(process.env.BENCHMARK_DISABLE_TARGET==='1')throw Error('TARGET_DISABLED');
  const work=path.join(root,'target');fs.mkdirSync(work,{mode:0o700});
  const db=await newDatabase(path.join(root,'pg'));
  initializeDatabase(db);startDatabase(db);await createDatabase(db);
  save(path.join(root,'database-private.json'),db);
  const gateway=await forwarder(path.join(root,'transport'),route,signal);
  const control=randomUUID();fs.writeFileSync(path.join(work,'control'),control,{mode:0o600});
  const forbidden=path.join(root,'oracle-canary');fs.writeFileSync(forbidden,randomUUID(),{mode:0o600});
  const deniedServer=net.createServer(socket=>socket.destroy());
  await new Promise<void>(resolve=>deniedServer.listen(0,'127.0.0.1',resolve));
  const deniedPort=(deniedServer.address() as net.AddressInfo).port;
  let generation=0,child:ReturnType<typeof startTarget>|undefined,last:any;
  const boot=async(resume?:any)=>{
    child=startTarget(work,[db.port,gateway.port],150000,{generation:++generation,signal,progressManaged:true,
      program:path.join(repository,'test_case/online/benchmark/measurement/secretary-target.ts'),
      readOnly:[fs.realpathSync(path.join(repository,'node_modules')),path.join(repository,'test_case/online/benchmark/operator/answer.ts'),path.join(repository,'test_case/online/benchmark/operator/secretary-capacity.ts'),path.join(repository,'test_case/online/benchmark/operator/secretary-drain.ts'),
        path.join(repository,'sut/secretary/src/pi_secretary/src'),path.join(repository,'sut/secretary/src/pi_resource/packages'),path.join(repository,'sut/secretary/package.json'),path.join(repository,'sut/secretary/docs/api/v1/schema.json'),path.join(repository,'sut/secretary/src/schema'),path.join(repository,'sut/secretary/src/contracts'),path.join(repository,'sut/secretary/src/state_machine')]});
    const ack=await child.call('start',{target:'secretary',workload:'deepseek',questionSeries:true,control,denied:[forbidden],deniedPort,dsn:coreDSN(db),workModel:{provider:'opencode-go',id:route.model},roles:{main:{baseUrl:gateway.baseUrl,token:gateway.token},task:{baseUrl:gateway.baseUrl,token:gateway.token}},...(resume?{resume}:{})});
    save(path.join(root,`start-${generation}.json`),ack);for(const role of Object.values((ack as any).capacity.roles) as any[]){if(role.contextWindow!==1000000||role.maxTokens!==384000)throw Error('NATIVE_CAPACITY_CHANGED');}return ack;
  };
  try {await boot();}catch(e){await child?.close();await gateway.close();deniedServer.close();await stopDatabase(db);throw e;}
  return {
    async deliver(e){const before=gateway.state().failures.length;await child!.call('deliver',e);last=await child!.call('observe');const failures=gateway.state().failures.slice(before);return {...last,...(failures.length?{failure:{reason:'TRANSPORT_FAILED',receipts:failures}}:{})};},
    async boundary(){
      const drained=await child!.call('drain',{sequence:4});
      if(!drained.quiescent)throw Error('SECRETARY_NOT_QUIESCENT');
      const clock=new ProgressClock();let stable=0;for(;;){signal.throwIfAborted();const state=gateway.state();clock.observe(String(state.completed));clock.check();if(state.inFlight===0){if(++stable===2)break;}else stable=0;await sleep(1000);}
      const before=await child!.call('stop');await child!.close();
      const after=await boot({identity:before.identity,nextSequence:5});
      if(before.identity.process===after.identity.process||before.identity.store!==after.identity.store)throw Error('SECRETARY_BOUNDARY_IDENTITY');
      return {kind:'secretary-reopen',drained,before,after};
    },
    async close(){try {if(child){await child.call('stop').catch(()=>{});await child.close();}await dumpDatabase(db,path.join(root,'database.dump'));}finally{await gateway.close();deniedServer.close();await stopDatabase(db);}}
  };
}
export async function prok(root:string,route:Route,signal:AbortSignal):Promise<Target> {
  if(process.env.BENCHMARK_DISABLE_TARGET==='1')throw Error('TARGET_DISABLED');
  const executor=resolveProkBotExecutor(),vm=isolatedLima(executor);
  const gateway=await forwarder(path.join(root,'transport'),route,signal);
  const tunnel=await reverseBroker(vm,gateway.port,signal,true);
  const session=new ProkBotRuntimeSession(executor);
  const project='prokb-m-'+randomUUID().replaceAll('-','').slice(0,20),owner=randomUUID().replaceAll('-','');
  save(path.join(root,'owner.json'),{project,owner,vm:vm.name});
  const monitor=async<T>(task:Promise<T>):Promise<T>=>{
    let done=false;void task.then(()=>{done=true},()=>{done=true});const clock=new ProgressClock();
    while(!done){await sleep(1000);signal.throwIfAborted();if(done)break;
      const s=await session.measurementState();
      if(s.waitingApproval)process.stderr.write("WAITING_APPROVAL: Prok native authorization\n");
      clock.observe(JSON.stringify([s.transcriptDigest,s.observer.completedInvocations,s.observer.activeInvocations]),s.waitingApproval);clock.check();
    }return task;
  };
  const quiescent=async()=>{
    const clock=new ProgressClock();let stable=0;
    for(;;){signal.throwIfAborted();const s=await session.measurementState();
      if(!s.observer.pidAlive||s.observer.writeErrors||!Array.isArray(s.observer.activeInvocations))throw Error('MAINTENANCE_STATE_UNOBSERVABLE');
      clock.observe(JSON.stringify([s.transcriptDigest,s.observer.completedInvocations,s.observer.activeInvocations,gateway.state().completed]),s.waitingApproval);clock.check();
      if(s.idle&&s.observer.activeInvocations.length===0&&gateway.state().inFlight===0){if(++stable>=2)return s;}else stable=0;
      await sleep(1000);
    }
  };
  try {
    const start=await session.start({project,operatorOwner:owner,measurement:true,observeMemoryCompletion:true,disableMultitask:true,
      model:route.model,effort:'low',contextWindowTokens:0,summaryThresholdTokens:0,
      brokerMode:'external',externalBrokerCapability:gateway.token,externalBrokerUrl:`http://127.0.0.1:${tunnel.guestPort}/v1`});
    const i=start.isolation;
    if(!i.boxInternetBlocked||!i.boxBrokerBlocked||!i.hostInternetBlocked||!i.boxNoHostSecretsOrDockerSocket||!i.boxReadOnlyMemoryEnforced||start.operatorSettings?.contextWindowTokens!==0||start.operatorSettings.summaryThresholdTokens!==0)throw Error('NATIVE_ISOLATION_OR_DEFAULTS_FAILED');
    save(path.join(root,'start.json'),start);
    // Probe from both actual containers. VM host home has no Mac mounts (isolatedLima).
    const canaries=[];
    for(const suffix of ['host','box']){
      const script="const fs=require('fs'),net=require('net');const paths=['/Users','/Volumes','/var/run/docker.sock'];if(paths.some(p=>fs.existsSync(p)))process.exit(2);Promise.all(['192.168.31.158','192.168.31.198','192.168.5.2','host.lima.internal'].map(host=>new Promise((resolve,reject)=>{const s=net.connect(22,host);s.on('connect',()=>{s.destroy();reject(Error('LAN_ALLOWED:'+host))});s.on('error',()=>resolve(true));s.setTimeout(1500,()=>{s.destroy();resolve(true)});}))).then(()=>console.log('ISOLATED')).catch(e=>{console.error(e.message);process.exit(3)});";
      const r=execOnRuntimeHost(executor,'docker',['exec',project+'-'+suffix,'/exec-daemon/node','-e',script],{timeoutMs:15000});
      if(r.status!==0||!r.stdout.includes('ISOLATED'))throw Error('NATIVE_CANARY_FAILED');canaries.push({container:suffix,result:r.stdout.trim()});
    }save(path.join(root,'canaries.json'),{vm,canaries});
  }catch(error){await session.stop().catch(()=>{});await tunnel.close();await gateway.close();throw error;}
  return {
    async deliver(e){const before=gateway.state().failures.length;const r=await monitor(session.deliver({...e,observeWhileRunning:true}));const failures=gateway.state().failures.slice(before);return {...r,maintenance:'OBSERVED_SEPARATELY',...(failures.length?{failure:{reason:'TRANSPORT_FAILED',receipts:failures}}:{})};},
    async boundary(){const before=await quiescent();const compact=await monitor(session.compact({epoch:4,observeWhileRunning:true}));if(!compact.ok)throw Error('PROK_COMPACTION_FAILED');await quiescent();const restart=await session.restartHost({inspectOperatorContext:true});if(!restart.sameBotId||!restart.sameDeviceId||!restart.distinctHostStartTime)throw Error('PROK_RESTART_IDENTITY');const after=await quiescent();return {kind:'native-compaction-host-restart-reconnect',before,compact,restart,after};},
    async close(){try{try{save(path.join(root,'native-export.json'),await session.exportRun());}catch(error){save(path.join(root,'native-export-failure.json'),{error:String(error)});}const stopped=await session.stop();save(path.join(root,'stop.json'),stopped);if(['remainingContainers','remainingNetworks','remainingVolumes'].some(k=>(stopped as any).cleanup?.[k]?.length))throw Error('OWNED_RESOURCES_REMAIN');}finally{await tunnel.close();await gateway.close();}}
  };
}
