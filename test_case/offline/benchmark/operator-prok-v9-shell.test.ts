import { execFileSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseProkV9Shell,checkProkV9Group,classifyProkV9ShellResult } from "../../online/benchmark/operator/prok-v9-shell.ts";
import { checkProkGroup } from "../../online/benchmark/operator/prok-v5-policy.ts";
import { prokV9Condition,prokV8Condition,prokV9System,prokV8System } from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import { comparisonProfile } from "../../online/benchmark/operator/native-profile.ts";
import { comparisonCeiling,goWorkRoute,validateGoWork } from "../../online/benchmark/operator/comparison.ts";
// @ts-ignore JavaScript guard deliberately has no import-time side effects.
import { attestMemoryTree,assertNativeModelArguments,attestNativeModelArguments } from "../../online/benchmark/prokbot/native-shell-guard.mjs";
import {nativeArguments,v9ArgumentPolicy} from './fixtures/v9-shell-receipt.ts';
const agent="aaaabbbb-2333-4444-8555-888888888888",root=`/data/runtime/host-data/agents/${agent}/memory/`;
const ctx={phase:"formal",sequence:1,agent,incomingAddress:"t7u"};
const call=(name:string,args:unknown,id=name)=>({name,id,argumentsJson:JSON.stringify(args)});
const shell=(command:string)=>call("Shell",{command,description:"fixture"});
test('full native model argument shape binds defaults and refuses transport-only environment or stdin options',()=>{
 const command=`cat ${root}profile.md`,admission={argumentsJson:JSON.stringify({command,description:'fixture'}),binding:{agent,callId:'call'},parsed:parseProkV9Shell(command,agent)},policy={guard:v9ArgumentPolicy};
 const original=nativeArguments(admission);assert.doesNotThrow(()=>assertNativeModelArguments(original,admission,policy));
 for(const [key,value]of Object.entries({workingDirectory:'/tmp',timeout:1,hardTimeout:1,timeoutBehavior:'TIMEOUT_BEHAVIOR_UNSPECIFIED',closeStdin:true,
  requestedSandboxPolicy:{type:'TYPE_WORKSPACE_READWRITE'},requestScopedEnv:{BASH_ENV:'/tmp/hook'},askpassConfig:{helperPath:'/tmp/helper'},pipeStdin:true,
  smartModeApproval:{reason:'other'},classifierResult:{commands:[]},outputNotification:{enabled:true},adminCommandDenylist:['cat'],extraEnvProvider:'injected'})){
  assert.throws(()=>assertNativeModelArguments({...original,[key]:value},admission,policy),/MODEL_ARGUMENT/);
 }
 class Native {toJson(){return structuredClone(original);}}
 assert.doesNotThrow(()=>attestNativeModelArguments(new Native(),admission,policy));
 for(const key of ['requestScopedEnv','askpassConfig','pipeStdin','extraEnvProvider']){
  const args:any=new Native();args[key]={};assert.throws(()=>attestNativeModelArguments(args,admission,policy),/MODEL_ARGUMENT_FIELDS/);
 }
 const symbolArgs:any=new Native();symbolArgs[Symbol('unknown protobuf')]=[];assert.throws(()=>attestNativeModelArguments(symbolArgs,admission,policy),/MODEL_ARGUMENT_FIELDS/);
});
test("v9 admits the unchanged held rg shape and finite literal utilities",()=>{
 for(const command of [`rg -n "D-SMOKE" ${root} || true`,`rg -i -F -n -- 'literal phrase' ${root}profile.md`,
  `rg --files ${root}`,`cat -- ${root}profile.md ${root}log/2026-12.md`,`ls -la -- ${root}`,
  `head -n 2000 -- ${root}profile.md`,`tail ${root}profile.md`,`wc -l ${root}profile.md`,`/usr/bin/rg x ${root}`]) {
  assert.equal(parseProkV9Shell(command,agent).kind,"memory");assert.doesNotThrow(()=>checkProkGroup([shell(command)],ctx,prokV9Condition));
  assert.throws(()=>checkProkGroup([shell(command)],ctx,prokV8Condition),/UNSCOPED_SHELL/);
 }
});
test("finite grammar rejects shell expansion, redirection, option injection and foreign paths atomically",()=>{
 const bad=[`rg -n -n x ${root}`,`rg -e x ${root}`,`rg -- -x ${root}`,`ls -l -a ${root}`,`head -n 2001 ${root}profile.md`,
  `cat ${root}../profile.md`,`cat ${root}log//a`,`ls ${root.replace(agent,agent+'0')}`,`cat ${root}profile.md > /tmp/x`,
  `rg x ${root} || false`,`rg x ${root}; true`,`cat\t${root}profile.md`,`cat ${root}profile.md\n`,
  ...['$(id)','`id`','a\\b','!x','[x]','{x}','*','?','~','a#b','a^b','(x)','=x'].map(p=>`rg "${p}" ${root}`),
  `rg 'a'"b" ${root}`,`rg 'é' ${root}`,`rg x ${root} && true`,`env rg x ${root}`,`/bin/cat ${root}profile.md`,
  `cat ${Array(9).fill(root+'profile.md').join(' ')}`];
 for(const command of bad)assert.throws(()=>parseProkV9Shell(command,agent),/PROKBOT_V9_UNSCOPED_SHELL/,command);
});
test("memory Shell is a Read sibling; architecture retains legacy write grouping",()=>{
 const write=call("update_state",{target:"memory",action:"write",fact:"fact"});
 assert.throws(()=>checkProkV9Group([shell(`cat ${root}profile.md`),write],ctx),/CONFLICTING_MEMORY_GROUP/);
 assert.throws(()=>checkProkV9Group([write,shell(`cat ${root}profile.md`)],ctx),/CONFLICTING_MEMORY_GROUP/);
 assert.doesNotThrow(()=>checkProkV9Group([shell("uname -m"),write],{...ctx,phase:"smoke"}));
 assert.doesNotThrow(()=>checkProkV9Group([shell(`cat ${root}profile.md`),call("Read",{path:root+'profile.md'}),call("ReactToMessage",{message_address:"t7u",emoji:"👍"})],ctx));
 assert.throws(()=>checkProkV9Group([shell(`cat ${root}profile.md`),call("Shell",{command:`ls ${root}`,description:"x"},"other")],ctx),/REPEATED_ACTION/);
});
test("v9 budgets are explicit and old profiles unchanged",()=>{
 for(const phase of ["smoke","formal"] as const){
  const profile=(system:typeof prokV9System|typeof prokV8System)=>comparisonProfile({system,phase,endpoint:"http://127.0.0.1:1234/chat/completions",cohort:"v9-test",runtimeDigest:"a".repeat(64),rehearsalWorkProfile:goWorkRoute.profile});
  const v9=profile(prokV9System),old=profile(prokV8System);
  assert.equal(comparisonCeiling(v9),phase==="smoke"?17:65);assert.equal(comparisonCeiling(old),phase==="smoke"?12:48);
  assert.equal(v9.workloadCallsPerEvent,phase==="smoke"?12:11);assert.equal(old.workloadCallsPerEvent,phase==="smoke"?12:8);
  assert.deepEqual(v9.comparison.roles.auto_review.allocations,phase==="smoke"?[3,3]:[4,4,4,3,4,4]);
  assert.doesNotThrow(()=>validateGoWork(v9.comparison,false));
 }
});
test("regular-tree attestation permits absent suffix and rejects symlinks, hardlinks and special entries",()=>{
 const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'prok-v9-tree-'));const base=path.join(tmp,'agents'),memory=path.join(base,agent,'memory');fs.mkdirSync(memory,{recursive:true});
 try{
  fs.writeFileSync(path.join(memory,'profile.md'),'fixture');assert.doesNotThrow(()=>attestMemoryTree(agent,[path.join(memory,'missing','note.md')],'file',base));
  fs.mkdirSync(path.join(memory,'log'));assert.doesNotThrow(()=>attestMemoryTree(agent,[path.join(memory,'log')],'file',base));
  fs.symlinkSync('/etc/passwd',path.join(memory,'escape'));assert.throws(()=>attestMemoryTree(agent,[memory],'tree',base),/PATH_TYPE/);fs.unlinkSync(path.join(memory,'escape'));
  fs.linkSync(path.join(memory,'profile.md'),path.join(memory,'hard'));assert.throws(()=>attestMemoryTree(agent,[memory],'tree',base),/PATH_TYPE/);fs.unlinkSync(path.join(memory,'hard'));
  execFileSync("mkfifo",[path.join(memory,"pipe")]);assert.throws(()=>attestMemoryTree(agent,[memory],"tree",base),/PATH_TYPE/);
 }finally{fs.rmSync(tmp,{recursive:true});}
});
test("general native results retain nonzero codes and background is not completion",()=>{
 const wrap=(s:string)=>`<cursor_untrusted_data_1337 source="Shell">\n${s}\n</cursor_untrusted_data_1337>`;
 assert.deepEqual(classifyProkV9ShellResult(wrap('Exit code: 1\n\nCommand output:\n\n```\nENOENT\n```\n\nCommand completed in 1 ms.\n\nShell state (cwd, env vars) persists for subsequent calls.')),{outcome:"executed",executed:true,complete:true,exitCode:1});
 assert.equal(classifyProkV9ShellResult(wrap('Backgrounded')).complete,false);
 assert.equal(classifyProkV9ShellResult(wrap('unknown')).complete,false);
 for(const text of ["some output says rejected", "cancel a task", "background", "Exit code: 0\ntruncated header"]){const result=classifyProkV9ShellResult(wrap(text));assert.equal(result.outcome,"missing-exit");assert.equal(result.complete,false);}
 const normal=(output:string)=>wrap(`Exit code: 0\n\nCommand output:\n\n\`\`\`\n${output}\n\`\`\`\n\nCommand completed.\n\nShell state (cwd, env vars) persists for subsequent calls.`);
 for(const output of ["Rejected: no", "Permission denied: no", "Aborted", "background", "cancelled"]){assert.equal(classifyProkV9ShellResult(normal(output)).outcome,"executed");}
 for(const intro of ["The command did not complete in 30000ms and was sent to the background.","The user manually backgrounded the command after 50ms.","The command was automatically backgrounded after 50ms because the user interrupted the chat. Consider killing the shell command if it should no longer run after the user's interruption."]){
  assert.deepEqual(classifyProkV9ShellResult(wrap(`${intro}\nShell ID: 7\nPID: 8\nThe output is being written to /tmp/7.txt. Don't mention Shell ID to the user.\n\nNo output was collected before backgrounding.`)),{outcome:"backgrounded",executed:true,complete:false});
 }
 assert.deepEqual(classifyProkV9ShellResult(wrap("Command exceeded block_until_ms and was moved to background.\n\nNo output before backgrounding.\n\nShell ID: 7\nOutput will continue to be written to /tmp/7.txt. Don't mention Shell ID to the user.")),{outcome:"backgrounded",executed:true,complete:false});
});
