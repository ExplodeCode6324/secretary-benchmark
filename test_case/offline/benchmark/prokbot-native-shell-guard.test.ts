import test from "node:test";
import assert from "node:assert/strict";
// @ts-ignore Standalone native module is also mounted in the pinned Host.
import {wrapNativeShellHost,installNavigationProvenance,navigationProvenanceFor,pendingForCurrentBoot} from "../../online/benchmark/prokbot/native-shell-guard.mjs";
// @ts-ignore Standalone outside-session native observer.
import {attestAgentsMounts} from '../../online/benchmark/prokbot/native-shell-attestation.mjs';
const names=["shellStreamExecutorResource","backgroundShellExecutorResource","shellExecutorResource"];
test('Host wrapper retains class methods/getters and handles an unused prepared rejection',async()=>{
 class Host {private value=7;get answer(){return this.value;}getConversationId(){return 'a';}resolveBoxId(){return 'a';}method(){return this.value;}
  remoteBox={ensureReady:async()=>({remoteAccessor:{get(){return {};}}})};preparedRemoteBoxConnection=Promise.reject(Error('native prepared failure'));}
 const host=new Host(),wrapped=wrapNativeShellHost(host,{},async()=>{});
 assert.equal(Object.getPrototypeOf(wrapped),Host.prototype);assert.equal(wrapped.answer,7);assert.equal(wrapped.method(),7);
 await new Promise(r=>setImmediate(r));await assert.rejects(wrapped.preparedRemoteBoxConnection,/native prepared failure/);
 assert.ok((await wrapped.remoteBox.ensureReady()).remoteAccessor);
});
test('mount attestation rejects shadow mounts under or above the agents subtree',()=>{
 const row=(point:string,flags='ro')=>`1 0 0:1 / ${point} ${flags} - ext4 /dev/test ${flags}`;
 const root='/data/runtime/host-data/agents',base=row('/')+'\n'+row(root);
 assert.doesNotThrow(()=>attestAgentsMounts(base));
 for(const extra of [row(root+'/agent/memory'),row('/data'),row('/data/runtime'),row(root),row(root+'/agent\\040name')])
  assert.throws(()=>attestAgentsMounts(base+'\n'+extra),/READONLY_AGENTS_MOUNT/);
 assert.throws(()=>attestAgentsMounts(row(root,'rw')),/READONLY_AGENTS_MOUNT/);
});
test("post-approval delegate covers prepared, ensureReady and reconnect without changing native args or results",async()=>{
 const resources=Object.fromEntries(names.map(n=>[n,Symbol(n)])),log:string[]=[];
 const command={command:'rg -n "D-SMOKE" /own/memory/ || true',toolCallId:'reused'},options={signal:new AbortController().signal},ctx={};
 const inner={execute(...args:any[]){assert.deepEqual(args,[ctx,command,options]);log.push('execute');return Promise.resolve('native');}};
 const stream={async *execute(...args:any[]){assert.deepEqual(args,[ctx,command,options]);log.push('stream');yield 'native-stream';}};
 const other=Symbol('other');let serial=0;
 const make=()=>({remoteAccessor:{get(resource:symbol){return resource===resources[names[0]]?stream:inner;}},serial:++serial});
 const initial=make();const host={getConversationId:()=>"agent",resolveBoxId:()=>"agent",preparedRemoteBoxConnection:Promise.resolve(initial),remoteBox:{ensureReady:async()=>make()}};
 const wrapped=wrapNativeShellHost(host,resources,async()=>{log.push('positive');});
 const prepared=await wrapped.preparedRemoteBoxConnection;
 for(const [i,name]of names.entries()){
  log.length=0;const out=prepared.remoteAccessor.get(resources[name]).execute(ctx,command,options);
  if(i===0){const values=[];for await(const value of out)values.push(value);assert.deepEqual(values,['native-stream']);}
  else assert.equal(await out,'native');
  assert.equal(log[0],'positive');assert.equal(log.length,2);
 }
 assert.equal(prepared.remoteAccessor.get(other),inner);
 const fresh=await wrapped.remoteBox.ensureReady();assert.notEqual(fresh.serial,prepared.serial);
 log.length=0;await fresh.remoteAccessor.get(resources[names[2]]).execute(ctx,command,options);assert.deepEqual(log,['positive','execute']);
});
test("failed post-approval guard refuses every resource before native delegate",async()=>{
 const resources=Object.fromEntries(names.map(n=>[n,Symbol(n)]));let executed=0;
 const inner={execute(){executed++;return [];}};
 const host={getConversationId:()=>"a",resolveBoxId:()=>"a",preparedRemoteBoxConnection:Promise.resolve({remoteAccessor:{get:()=>inner}}),remoteBox:{ensureReady:async()=>({remoteAccessor:{get:()=>inner}})}};
 const wrapped=wrapNativeShellHost(host,resources,async()=>{throw Error('guard violation');});
 const c=await wrapped.preparedRemoteBoxConnection;
 for(const [i,n]of names.entries())await assert.rejects(async()=>{
  const result=c.remoteAccessor.get(resources[n]).execute({},{});
  if(i===0)for await(const _ of result){}else await result;
 },/guard violation/);
 assert.equal(executed,0);
});
test("selected connection binds exact router port, owner token and accessor across reconnect",async()=>{
 for(const defect of [undefined,"port","token","accessor","window"]){
  const resources=Object.fromEntries(names.map(n=>[n,Symbol(n)]));let executed=0;
  const inner={async execute(){executed++;return "native";}},accessor={get:()=>inner};
  const cached={ownerToken:defect==="token"?"different":"owner",window:{windowIndex:2,computerUse:defect==="accessor"?{}:accessor},endpoint:{port:defect==="port"?1337:1339,host:"box",headers:{"x-sand-display":"2","x-sand-window-owner":"owner"}}};
  const remoteBox={agentWindows:new Map([["agent",defect==="window"?3:2]]),agentWindowTokens:new Map([["agent","owner"]]),inner:{windowConnections:new Map([["connection",cached]])},ensureReady:async()=>({remoteAccessor:accessor})};
  const host={getConversationId:()=>"agent",resolveBoxId:()=>"agent",remoteBox};
  const wrapped=wrapNativeShellHost(host,resources,async(identity:any)=>{const selected=identity.selection();assert.equal(selected.daemonPort,14002);assert.equal(selected.routerPort,1339);assert.match(selected.ownerTokenSha256,/^[a-f0-9]{64}$/);assert.equal(JSON.stringify(selected).includes('"owner"'),false);});
  const c=await wrapped.remoteBox.ensureReady();
  const invoke=()=>c.remoteAccessor.get(resources.shellExecutorResource).execute({},{});
  if(defect){await assert.rejects(invoke,/PROKBOT_V9_GUARD_(SELECTED_CONNECTION|WINDOW_ROUTER)/);assert.equal(executed,0);}else{assert.equal(await invoke(),"native");assert.equal(executed,1);}
 }
});
test("navigation provenance follows original detached callbacks and flush, never sentinel equality",async()=>{
 const accessor={},seen:any[]=[];let trailing:Promise<void>|undefined,stored:any;
 const original={async captureBaseline(_ctx:any,a:any,n:number){seen.push(navigationProvenanceFor(a,n));},
  probe(_ctx:any,a:any,n:number){stored={a,n};trailing=new Promise(resolve=>setTimeout(()=>{seen.push(navigationProvenanceFor(a,n));resolve();},5));},
  async flush(){seen.push(navigationProvenanceFor(stored.a,stored.n));}};
 const computer={getOrCreateNavigationProbe:()=>original};installNavigationProvenance(computer);
 const probe=computer.getOrCreateNavigationProbe();await probe.captureBaseline({},accessor,2);probe.probe({},accessor,2);await trailing;await probe.flush();
 assert.deepEqual(seen,["captureBaseline","probe","flush"]);assert.equal(navigationProvenanceFor(accessor,2),undefined);
 seen.length=0;await original.captureBaseline({},accessor,2);assert.deepEqual(seen,[undefined]);
 // A new baseline accessor cannot authorize the old target retained by stock flush.
 await probe.captureBaseline({}, {},2);seen.length=0;await probe.flush();assert.deepEqual(seen,[undefined]);
});
test("pending at stop survives archive but cannot enter a new boot's live queue without prior closure",()=>{
 const old={binding:{bootId:"old"},bindingSha256:"old-pending",at:"2026-12-03T00:00:00Z"},fresh={binding:{bootId:"new"},bindingSha256:"new-pending",at:"2026-12-03T00:00:02Z"};
 const states=[{bootId:"old",sealed:false}],closure={bootId:"old",valid:true,reason:"restart",stoppedAt:"2026-12-03T00:00:01Z",snapshotSha256:"a".repeat(64)};
 const records=[old,fresh];assert.deepEqual(pendingForCurrentBoot({bootId:"new"},records,[],[closure],states),[fresh]);assert.deepEqual(records,[old,fresh]);
 assert.deepEqual(pendingForCurrentBoot({bootId:"new"},records,[{bindingSha256:"new-pending"}],[closure],states),[]);
 for(const bad of [[],[{...closure,valid:false}],[{...closure,stoppedAt:"2026-12-02T23:59:59Z"}],[{...closure,snapshotSha256:"unknown"}]])assert.throws(()=>pendingForCurrentBoot({bootId:"new"},records,[],bad,states),/PRIOR_PENDING_UNCLOSED/);
 assert.throws(()=>pendingForCurrentBoot({bootId:"new"},records,[],[closure],[{bootId:"old",sealed:true}]),/PRIOR_PENDING_UNCLOSED/);
});
