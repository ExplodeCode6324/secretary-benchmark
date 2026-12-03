// Opt-in v9 guard. No module-import I/O; native Host/daemon source stays immutable.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { AsyncLocalStorage } from "node:async_hooks";
export const schema = "prok-native-shell-guard-v1";
export const directory = "/data/prok-shell-guard";
const source = fileURLToPath(import.meta.url);
const hash = value => createHash("sha256").update(value).digest("hex");
const jsonHash = value => hash(JSON.stringify(value));
const libraryPin = "a859b8720fe655cb7fa5b493b974a577b7ff248792f1dce20136a96895818062";
let installed;
const navigationScope = new AsyncLocalStorage();
const navigationComputers = new WeakSet();
export function navigationProvenanceFor(accessor,windowIndex) {
  const scope=navigationScope.getStore();
  return scope?.targets.some(t=>t.accessor===accessor&&t.windowIndex===windowIndex)?scope.method:undefined;
}
export function installNavigationProvenance(computer) {
  if(navigationComputers.has(computer))return;
  const original=computer.getOrCreateNavigationProbe,probes=new WeakMap();
  must(typeof original==="function","NAVIGATION_SEAM");
  computer.getOrCreateNavigationProbe=function(...args){
    const probe=Reflect.apply(original,this,args);if(!probe)return probe;
    if(probes.has(probe))return probes.get(probe);
    const targets=new Map();
    const wrapped=new Proxy(probe,{get(target,key){
      if(["captureBaseline","probe","flush"].includes(key))return function(...args){
        if(key!=="flush")targets.set(args[2],{accessor:args[1],windowIndex:args[2]});
        const selected=key==="flush"?[...targets.values()]:[{accessor:args[1],windowIndex:args[2]}];
        return navigationScope.run({probe,method:key,targets:selected},()=>Reflect.apply(target[key],target,args));
      };
      const value=Reflect.get(target,key);return typeof value==="function"?value.bind(target):value;
    }});probes.set(probe,wrapped);return wrapped;
  };navigationComputers.add(computer);
}
function must(value, code) { if (!value) throw Error("PROKBOT_V9_GUARD_" + code); }
function read(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function durable(file, value, exclusive = false) {
  const tmp = file + "." + randomUUID() + ".tmp";
  const fd = fs.openSync(tmp, "wx", 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + "\n"); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try {
    if (exclusive) { fs.linkSync(tmp, file); fs.unlinkSync(tmp); } else fs.renameSync(tmp, file);
    const dirfd = fs.openSync(path.dirname(file), "r"); try { fs.fsyncSync(dirfd); } finally { fs.closeSync(dirfd); }
  } finally { try { fs.unlinkSync(tmp); } catch {} }
}
function ticks(pid) { const s = fs.readFileSync(`/proc/${pid}/stat`, "utf8"); return s.slice(s.lastIndexOf(")") + 2).split(" ")[19]; }
export function assertNativeModelArguments(value,admission,policy) {
  const shape=policy.guard.modelShellArguments,raw=JSON.parse(admission.argumentsJson),b=admission.binding;
  must(value&&shape&&Object.keys(value).length===Object.keys(shape.constantFields).length+shape.dynamicFields.length,"MODEL_ARGUMENT_FIELDS");
  for(const [key,expected]of Object.entries(shape.constantFields))must(jsonHash(value[key])===jsonHash(expected),"MODEL_ARGUMENT_"+key.toUpperCase());
  must(value.command===raw.command&&value.description===raw.description&&value.toolCallId===b.callId&&value.conversationId===b.agent&&
    /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value.requestId),"MODEL_ARGUMENT_BINDING");
  must(Object.keys(value).every(k=>Object.hasOwn(shape.constantFields,k)||shape.dynamicFields.includes(k)),"MODEL_ARGUMENT_FIELDS");
  // Parsing metadata cannot inject core options: the pinned daemon analyzes the
  // original command again. Retain its entire native JSON under the receipt hash.
  const p=value.parsingResult;
  must(p&&Object.keys(p).sort().join(',')==='executableCommands,hasCommandSubstitution,hasRedirects,parsingFailed,redirects'&&
    p.parsingFailed===false&&p.hasRedirects===false&&p.hasCommandSubstitution===false&&Array.isArray(p.redirects)&&p.redirects.length===0&&
    Array.isArray(p.executableCommands)&&p.executableCommands.length===(admission.parsed.ignoreFailure?2:1)&&
    Array.isArray(value.simpleCommands)&&value.simpleCommands.length===p.executableCommands.length,"MODEL_PARSING");
  for(const [i,c]of p.executableCommands.entries())must(c&&Object.keys(c).sort().join(',')==='args,fullText,name'&&
    typeof c.name==='string'&&c.name===value.simpleCommands[i]&&typeof c.fullText==='string'&&Array.isArray(c.args)&&
    c.args.every(a=>Object.keys(a).sort().join(',')==='type,value'&&['word','string','number'].includes(a.type)&&typeof a.value==='string'),"MODEL_PARSING");
  return jsonHash(value);
}
export function attestNativeModelArguments(args,admission,policy) {
  must(typeof args.toJson==='function'&&Object.getOwnPropertySymbols(args).length===0&&
    Object.keys(args).every(k=>policy.guard.modelShellArguments.protobufFields.includes(k)),"MODEL_ARGUMENT_FIELDS");
  const nativeArguments=args.toJson({emitDefaultValues:true});
  return {nativeArguments,nativeArgumentsSha256:assertNativeModelArguments(nativeArguments,admission,policy)};
}
/** Source-proved native writers only mkdir, regular temp/write/rename and unlink. No lstat/check/use security claim alone. */
export function attestMemoryTree(agent, operands, type, base = "/data/runtime/host-data/agents") {
  must(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(agent), "AGENT");
  const root = path.join(base, agent, "memory"), rows = [];
  function entry(p, recurse) {
    let st; try { st = fs.lstatSync(p); } catch (e) { if (e.code === "ENOENT") { rows.push({path:p, absent:true}); return; } throw e; }
    must(!st.isSymbolicLink() && (st.isDirectory() || st.isFile() && st.nlink === 1), "PATH_TYPE");
    let real;try{real=fs.realpathSync(p);}catch(error){if(error.code==="ENOENT"){rows.push({path:p,absent:true});return;}throw error;}
    must(real===p,"PATH_TYPE");
    rows.push({path:p, type:st.isDirectory()?"directory":"file", dev:st.dev, ino:st.ino, nlink:st.nlink});
    if (recurse && st.isDirectory()) for (const name of fs.readdirSync(p).sort()) entry(path.join(p,name), true);
  }
  let prefix = "";
  for (const segment of root.split("/").filter(Boolean)) { prefix += "/" + segment; entry(prefix, false); }
  entry(root, true);
  for (const operand of operands) {
    const p = operand.endsWith("/") ? operand.slice(0,-1) : operand;
    must((p === root || p.startsWith(root + "/")) && !p.includes("//") && !p.split("/").some(x=>x==="."||x===".."), "OPERAND");
    let existing = root;
    for (const segment of p.slice(root.length).split("/").filter(Boolean)) { existing += "/" + segment; entry(existing, false); }
    // A trusted directory is a valid read-only operand. cat/head/tail/wc return
    // their genuine native EISDIR result; only unsafe node types violate isolation.
  }
  return { root, rows, sha256: jsonHash(rows) };
}
function current(dir) {
  const c=read(path.join(dir,"current.json")),state=read(path.join(dir,`state-${c.bootId}.json`)),file=path.join(dir,`violation-${c.bootId}.json`);
  if(fs.existsSync(file)){state.sealed=true;state.violation=read(file).code;}
  return state;
}
export function pendingForCurrentBoot(state,pending,contexts,closures,states) {
  return pending.filter(row=>{
    if(row.binding.bootId!==state.bootId){
      const prior=states.find(s=>s.bootId===row.binding.bootId),closure=closures.find(c=>c.bootId===row.binding.bootId);
      must(prior&&!prior.sealed&&closure?.valid===true&&/^[a-f0-9]{64}$/.test(closure.snapshotSha256)&&
        ["stop","restart"].includes(closure.reason)&&Date.parse(closure.stoppedAt)>=Date.parse(row.at),"PRIOR_PENDING_UNCLOSED");
      return false;
    }
    return !contexts.some(c=>c.bindingSha256===row.bindingSha256);
  });
}
function save(h) {
  const file=path.join(h.dir,`state-${h.state.bootId}.json`);
  if(fs.existsSync(file)){const prior=read(file);if(prior.sealed){h.state.sealed=true;h.state.violation=prior.violation;}}
  durable(file,h.state);
}
function fail(h, code, admission) {
  if(h.state.sealed) throw Error("PROKBOT_V9_GUARD_VIOLATION");
  h.state.sealed = true; h.state.violation = code; save(h);
  if (admission) durable(path.join(h.dir,"receipts",admission.bindingSha256+".json"), {schema, verdict:"VIOLATION", code, binding:admission.binding, bootId:h.state.bootId},true);
  throw Error("PROKBOT_V9_GUARD_VIOLATION");
}
async function contextFor(h,identity,binding,bindingSha256,options,kind="model") {
  const selected=identity.selection();
  durable(path.join(h.dir,"pending",bindingSha256+".json"),{schema,kind,bindingSha256,binding,selected,at:new Date().toISOString()},true);
  const contextFile=path.join(h.dir,"contexts",bindingSha256+".json"),deadline=Date.now()+20000;
  while(!fs.existsSync(contextFile)&&Date.now()<deadline){
    if(options?.signal?.aborted)throw Error("PROKBOT_V9_GUARD_CANCELLED");
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  const attestation=read(contextFile);
  must(!current(h.dir).sealed,"SEALED");
  must(attestation.bootId===h.state.bootId&&attestation.agent===identity.agent&&attestation.ready===true&&attestation.bindingSha256===bindingSha256&&
    jsonHash(attestation.selected)===jsonHash(selected)&&attestation.contextAttestationSha256===jsonHash(attestation.evidence),"CONTEXT_ATTESTATION");
  must(jsonHash(identity.selection())===jsonHash(selected),"CONTEXT_CONNECTION_CHANGED");
  return {selected,attestation};
}
async function navigationGuard(h,identity,args,options) {
  const scope=navigationScope.getStore();
  const target=scope?.targets.find(t=>t.accessor===identity.accessor||t.accessor===identity.originalAccessor);
  must(identity.resource==="shellExecutorResource"&&target,"NAVIGATION_PROVENANCE");
  const selected=identity.selection(),command=`curl -sf --max-time 2 "http://127.0.0.1:${9222+selected.windowIndex}/json/list"`;
  must(target.windowIndex===selected.windowIndex&&args.command===command&&args.toolCallId==="sand-navigation-probe"&&args.skipApproval===true&&
    args.workingDirectory==="/workspace"&&!args.conversationId&&!args.requestId&&!options,"NAVIGATION_IDENTITY");
  const parsing=args.parsingResult,executable=parsing?.executableCommands?.[0];
  must(parsing&&executable&&typeof args.toJson==="function","NAVIGATION_ARGUMENTS");
  const expected=new args.constructor({command,workingDirectory:"/workspace",toolCallId:"sand-navigation-probe",skipApproval:true,
    parsingResult:new parsing.constructor({parsingFailed:false,executableCommands:[new executable.constructor({name:"curl",args:[],fullText:command})],hasRedirects:false,hasCommandSubstitution:false})});
  must(jsonHash(args.toJson({emitDefaultValues:true}))===jsonHash(expected.toJson({emitDefaultValues:true})),"NAVIGATION_ARGUMENTS");
  const binding={bootId:h.state.bootId,agent:identity.agent,id:randomUUID(),kind:"native-navigation",method:scope.method,commandSha256:hash(command),argumentsSha256:jsonHash(args.toJson({emitDefaultValues:true}))};
  const bindingSha256=jsonHash(binding),{attestation}=await contextFor(h,identity,binding,bindingSha256,options,"native-navigation");
  const before={schema,binding,bindingSha256,selected,contextAttestationSha256:attestation.contextAttestationSha256,at:new Date().toISOString()};
  durable(path.join(h.dir,"lifecycle-before",bindingSha256+".json"),before,true);
  h.state.activeNavigation.push(bindingSha256);save(h);
  return {after(result,error){
    try{durable(path.join(h.dir,"lifecycle-after",bindingSha256+".json"),{schema,bindingSha256,bootId:h.state.bootId,
      resultSha256:jsonHash(error?{error:String(error)}:result),outcome:error?"native-error":result?.result?.case??"native-result",
      exitCode:result?.result?.value?.exitCode??null,at:new Date().toISOString()},true);
      h.state.activeNavigation=h.state.activeNavigation.filter(id=>id!==bindingSha256);save(h);}
    catch(error){fail(h,"NAVIGATION_AFTER_WRITE");}
  }};
}
async function delegateGuard(h, identity, args, options) {
  let admission;
  try {
    const durableState=current(h.dir);if(durableState.sealed){h.state.sealed=true;h.state.violation=durableState.violation;}
    if(!h.state.sealed){h.state.lastAttempt={agent:identity.agent,boxId:identity.boxId,toolCallId:args.toolCallId,conversationId:args.conversationId,
      requestIdPresent:typeof args.requestId==="string"&&args.requestId.length>0,commandSha256:hash(String(args.command)),skipApproval:args.skipApproval,
      hasInputRedirect:args.hasInputRedirect,hasOutputRedirect:args.hasOutputRedirect,isBackground:args.isBackground,optionKeys:Object.keys(options??{}),
      nativeArguments:typeof args.toJson==="function"?args.toJson({emitDefaultValues:true}):null};save(h);}
    must(!h.state.sealed && h.state.ready, "SEALED");
    must(hash(fs.readFileSync(h.libraryPath)) === libraryPin && hash(fs.readFileSync(source)) === h.state.guardSourceSha256 &&
      hash(fs.readFileSync(h.wrapperPath)) === h.state.wrapperSha256, "LOADED_PIN");
    if(navigationScope.getStore())return await navigationGuard(h,identity,args,options);
    const candidates = fs.readdirSync(path.join(h.dir,"admissions")).filter(n=>/^[a-f0-9]{64}\.json$/.test(n))
      .map(n=>read(path.join(h.dir,"admissions",n))).filter(a=>a.binding.bootId===h.state.bootId && a.binding.agent===identity.agent &&
        a.binding.callId===args.toolCallId && a.command===args.command && !fs.existsSync(path.join(h.dir,"receipts",a.bindingSha256+".json")));
    must(candidates.length===1,"UNBOUND_OR_REPEATED_CALL"); admission=candidates[0];
    const b=admission.binding;
    must(jsonHash(b)===admission.bindingSha256 && b.guardSourceSha256===h.state.guardSourceSha256 && b.processStartTicks===h.state.processStartTicks &&
      b.commandSha256===hash(args.command) && b.argumentsSha256===hash(admission.argumentsJson) &&
      args.conversationId===identity.agent && typeof args.requestId==="string" && args.requestId.length>0 &&
      args.skipApproval===true && !args.hasInputRedirect && !args.hasOutputRedirect && !args.isBackground &&
      (!options || Object.keys(options).every(k=>["execId","hookContextCollector","deliverAgentStoreConflictNotices"].includes(k))&&
        typeof options.execId==="string"&&options.execId.length>0&&
        (options.hookContextCollector===undefined||Array.isArray(options.hookContextCollector)&&options.hookContextCollector.length===0)&&
        options.deliverAgentStoreConflictNotices===(options.hookContextCollector!==undefined)),"CALL_BINDING");
    const raw=JSON.parse(admission.argumentsJson);
    must(raw.command===args.command && raw.description===args.description,"ORIGINAL_ARGUMENTS");
    const {nativeArguments,nativeArgumentsSha256}=attestNativeModelArguments(args,admission,h.policy);
    const approval=read(path.join(h.dir,"approvals",admission.bindingSha256+".json"));
    must(approval.bindingSha256===admission.bindingSha256 && approval.verdict==="ALLOW","NATIVE_ALLOW");
    const {selected,attestation}=await contextFor(h,identity,b,admission.bindingSha256,options);
    must(!current(h.dir).sealed,"SEALED");
    const paths=attestMemoryTree(identity.agent,admission.parsed.operands,admission.parsed.operandType,h.memoryBase);
    const receipt={schema, verdict:"ALLOW", binding:b, bindingSha256:admission.bindingSha256, bootId:h.state.bootId,
      nativeArguments,nativeArgumentsSha256,
      nativeRequestIdSha256:hash(args.requestId), boxId:identity.boxId, resource:identity.resource,
      pathAttestation:paths, pathAttestationSha256:paths.sha256, contextAttestationSha256:attestation.contextAttestationSha256, selected, at:new Date().toISOString()};
    // Consume first. Crash between consumption and receipt is a missing-positive stop, never a retry.
    fs.renameSync(path.join(h.dir,"admissions",admission.bindingSha256+".json"),path.join(h.dir,"consumed",admission.bindingSha256+".json"));
    durable(path.join(h.dir,"receipts",admission.bindingSha256+".json"),receipt,true);
    return receipt;
  } catch (error) { if(error?.selectionDiagnostic){h.state.selectionDiagnostic=error.selectionDiagnostic;save(h);}return fail(h, /^PROKBOT_V9_GUARD_[A-Z_]+$/.test(error?.message)?error.message:"PROKBOT_V9_GUARD_CHECK_FAILED_"+(/^[A-Z_]+$/.test(error?.code)?error.code:"UNKNOWN"),admission); }
}
export function installNativeShellGuard({ dir=directory, wrapperPath="/opt/grokbot/runtime/host-capabilities.mjs", library, libraryPath, memoryBase }={}) {
  if (installed) return installed.state;
  if (!library) {
    const cache=createRequire(import.meta.url).cache;
    const paths=Object.keys(cache).filter(p=>/^host-library(?:-reliable)?\.cjs$/.test(path.basename(p)));
    must(paths.length===1,"LIBRARY_IDENTITY");libraryPath=paths[0];library=cache[libraryPath].exports;
  }
  must(hash(fs.readFileSync(libraryPath))===libraryPin,"LIBRARY_PIN");
  const resources={...library.getHarnessRecoveryBindings(),shellExecutorResource:library.getComputerRecoveryBindings().shellExecutorResource}, proto=resources.SandAgentRunner.prototype, original=proto.remoteBoxResourceHost;
  const resourceNames=["shellStreamExecutorResource","backgroundShellExecutorResource","shellExecutorResource"];
  must(typeof original==="function","SEAM_RUNNER");
  for(const name of resourceNames)must(resources[name],"SEAM_"+name);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});for(const name of ["admissions","approvals","consumed","receipts","pending","contexts","lifecycle-before","lifecycle-after","closures"])fs.mkdirSync(path.join(dir,name),{recursive:true,mode:0o700});
  for(const name of fs.readdirSync(dir).filter(n=>/^state-.*\.json$/.test(n))){const old=read(path.join(dir,name)),file=path.join(dir,"closures",old.bootId+".json");must(!old.sealed&&fs.existsSync(file)&&read(file).valid===true,"PRIOR_BOOT_UNCLOSED");}
  const h={dir,wrapperPath,libraryPath,memoryBase,policy:read(path.join(path.dirname(source),'prok-v9-shell.json')),state:{schema,bootId:randomUUID(),pid:process.pid,
    processStartTicks:process.platform==="linux"?ticks(process.pid):"fixture",guardSourceSha256:hash(fs.readFileSync(source)),
    wrapperSha256:hash(fs.readFileSync(wrapperPath)),librarySha256:libraryPin,ready:false,sealed:false,activeNavigation:[]}};
  proto.remoteBoxResourceHost=function(...args){const host=Reflect.apply(original,this,args);installNavigationProvenance(host.computerUse);return wrapNativeShellHost(host,resources,(identity,args,options)=>delegateGuard(h,identity,args,options));};
  h.state.ready=true;save(h);durable(path.join(dir,"current.json"),{bootId:h.state.bootId});installed=h;return h.state;
}
export function admin(action, data, dir=directory) {
  const state=current(dir);must(action==="read" || state.ready&&!state.sealed,"NOT_READY");must(process.platform!=="linux"||ticks(state.pid)===state.processStartTicks,"HOST_INCARNATION");
  if(action==="attest") {
    must(data.bootId===state.bootId&&data.ready===true&&/^[a-f0-9]{64}$/.test(data.bindingSha256),"ATTESTATION");
    durable(path.join(dir,"contexts",data.bindingSha256+".json"),data,true);
  }
  else if(action==="admit") {
    const b=data.binding;must(b.bootId===state.bootId&&b.guardSourceSha256===state.guardSourceSha256&&jsonHash(b)===data.bindingSha256,"ADMISSION");
    durable(path.join(dir,"admissions",data.bindingSha256+".json"),data,true);
  } else if(action==="violate") {
    must(data.code==="PROKBOT_V9_GUARD_OBSERVER_FAILED","VIOLATION_CODE");
    durable(path.join(dir,`violation-${state.bootId}.json`),{bootId:state.bootId,code:data.code,at:new Date().toISOString()},true);
    state.sealed=true;state.violation=data.code;
  } else if(action==="approve") {must(/^[a-f0-9]{64}$/.test(data.bindingSha256)&&data.verdict==="ALLOW","APPROVAL");durable(path.join(dir,"approvals",data.bindingSha256+".json"),data,true);}
  else must(action==="read","ADMIN_ACTION");
  const rows=name=>fs.readdirSync(path.join(dir,name)).filter(n=>n.endsWith(".json")).map(n=>read(path.join(dir,name,n)));
  const states=fs.readdirSync(dir).filter(n=>/^state-.*\.json$/.test(n)).map(n=>{const s=read(path.join(dir,n)),v=path.join(dir,`violation-${s.bootId}.json`);return fs.existsSync(v)?{...s,sealed:true,violation:read(v).code}:s;}),contexts=rows("contexts"),closures=rows("closures"),pendingRecords=rows("pending");
  return {...state,states,contexts,closures,pendingRecords,pending:pendingForCurrentBoot(state,pendingRecords,contexts,closures,states),
    lifecycleBefore:rows("lifecycle-before"),lifecycleAfter:rows("lifecycle-after"),receipts:rows("receipts")};
}
export function readCli() {process.stdout.write(JSON.stringify(admin("read",{}))+"\n");}
export function adminCli(action, encoded) {process.stdout.write(JSON.stringify(admin(action,JSON.parse(Buffer.from(encoded,"base64").toString("utf8"))))+"\n");}

export function wrapNativeShellHost(host,resources,beforeDelegate) {
  const resourceNames=["shellStreamExecutorResource","backgroundShellExecutorResource","shellExecutorResource"];
    const agent=host.getConversationId(),boxId=host.resolveBoxId();
    const decorated=new WeakMap();
    function connection(c) {
      function selection() {
        const manager=host.remoteBox.constructor?.name==="HostBox"?host.remoteBox.inner:host.remoteBox;
        const windowIndex=manager.agentWindows?.get(boxId), token=manager.agentWindowTokens?.get(boxId);
        const cached=[...(manager.inner?.windowConnections?.values()??[])].find(v=>v.window?.windowIndex===windowIndex && v.window?.computerUse===c.remoteAccessor);
        if(!(Number.isInteger(windowIndex)&&windowIndex>1&&typeof token==="string"&&cached?.ownerToken===token)){
          const error=Error("PROKBOT_V9_GUARD_SELECTED_CONNECTION");error.selectionDiagnostic={windowIndex,tokenPresent:typeof token==="string",manager:host.remoteBox.constructor?.name,managerKeys:Object.keys(host.remoteBox),inner:host.remoteBox.inner?.constructor?.name,cache:[...(manager.inner?.windowConnections?.values()??[])].map(v=>({index:v.window?.windowIndex,sameAccessor:v.window?.computerUse===c.remoteAccessor,ownerMatches:v.ownerToken===token}))};throw error;
        }
        must(cached.endpoint?.port===1339 && cached.endpoint.host==="box" && cached.endpoint.headers?.["x-sand-display"]===String(windowIndex) && cached.endpoint.headers?.["x-sand-window-owner"]===token,"WINDOW_ROUTER");
        return {windowIndex,ownerTokenSha256:hash(token),daemonPort:14000+windowIndex,routerPort:cached.endpoint.port,
          endpointHostSha256:hash(cached.endpoint.host),bootstrapCommandSha256:hash(`/usr/local/bin/start-window ${windowIndex} ${token}`)};
      }
      if(decorated.has(c))return decorated.get(c);
      const accessor=c.remoteAccessor, proxy=new Proxy(accessor,{get(target,key){
        if(key==="get")return resource=>{
          const inner=target.get(resource), index=resourceNames.findIndex(n=>resources[n]===resource);
          if(index<0)return inner;
          return new Proxy(inner,{get(t,k){
            if(k==="execute")return function(ctx,shellArgs,options){
              const invoke=async()=>{
                const permit=await beforeDelegate({agent,boxId,selection,accessor:proxy,originalAccessor:accessor,resource:resourceNames[index]},shellArgs,options);
                let result;try{result=await Reflect.apply(t.execute,t,[ctx,shellArgs,options]);}catch(error){permit?.after?.(undefined,error);throw error;}
                permit?.after?.(result);return result;
              };
              return index===0?(async function*(){yield* await invoke();})():invoke();
            };
            const v=Reflect.get(t,k);return typeof v==="function"?v.bind(t):v;
          }});
        };
        const v=Reflect.get(target,key);return typeof v==="function"?v.bind(target):v;
      }});
      const out=new Proxy(c,{get(t,k){if(k==="remoteAccessor")return proxy;const value=Reflect.get(t,k,t);return typeof value==="function"?value.bind(t):value;}});decorated.set(c,out);return out;
    }
    const remoteBox=new Proxy(host.remoteBox,{get(target,key){
      if(key==="ensureReady")return async(...args)=>connection(await Reflect.apply(target.ensureReady,target,args));
      const value=Reflect.get(target,key);return typeof value==="function"?value.bind(target):value;
    }});
    const prepared=host.preparedRemoteBoxConnection?.then(connection);
    // A consumer may select ensureReady instead. Observe rejection now while
    // preserving the original rejection for any later prepared-path consumer.
    prepared?.catch(()=>{});
    return new Proxy(host,{get(target,key){
      if(key==="remoteBox")return remoteBox;
      if(key==="preparedRemoteBoxConnection")return prepared;
      const value=Reflect.get(target,key,target);return typeof value==="function"?value.bind(target):value;
    }});
}
