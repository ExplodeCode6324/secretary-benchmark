import policy from '../../../online/benchmark/operator/prok-v9-shell.json' with {type:'json'};
import {sha} from '../../../online/benchmark/io.ts';
export const v9ArgumentPolicy={modelShellArguments:policy.guard.modelShellArguments,daemonArgv:policy.guard.daemonArgv};
export function nativeArguments(admission:any) {
  const raw=JSON.parse(admission.argumentsJson),command=raw.command;
  return {...policy.guard.modelShellArguments.constantFields,command,description:raw.description,toolCallId:admission.binding.callId,
    conversationId:admission.binding.agent,requestId:'11111111-2222-4333-8444-555555555555',simpleCommands:[admission.parsed.utility],
    parsingResult:{parsingFailed:false,hasRedirects:false,hasCommandSubstitution:false,redirects:[],
      executableCommands:[{name:admission.parsed.utility,args:admission.parsed.argv.map((value:string)=>({type:'word',value})),fullText:command}]}};
}
export function observedSelection(e:any,s:any) {
  s.endpointHostSha256=sha('box');s.bootstrapCommandSha256??='e'.repeat(64);
  const d=e.processes.find((p:any)=>p.port===s.daemonPort);d.pid??=2;d.processStartTicks??='2';
  d.argvSha256=sha(JSON.stringify(policy.guard.daemonArgv.map(a=>a==='<daemonPort>'?String(s.daemonPort):a==='<ptyPort>'?String(13600+s.windowIndex):a)));
  e.windowOwner={path:`/tmp/sand-window-tokens.d/${s.windowIndex}`,ownerTokenSha256:s.ownerTokenSha256,bootstrapCommandSha256:s.bootstrapCommandSha256,
    daemonPort:d.port,daemonPid:d.pid,daemonProcessStartTicks:d.processStartTicks};
  e.agentsMountSha256??='a'.repeat(64);e.agentsMount={mountPoint:'/data/runtime/host-data/agents',options:['ro'],mountSha256:e.agentsMountSha256,overlappingMountPoints:['/data/runtime/host-data/agents']};
  return e;
}
