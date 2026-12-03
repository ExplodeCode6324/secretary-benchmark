import { isDeepStrictEqual } from "node:util";
import { prokV8ArgumentsInvariant } from "./prok-v8-feedback.ts";
import { parseProkV5Json } from "./prok-zero-reasoning.ts";
import { prokDeliveryText } from "./prok-v7-feedback.ts";
import { requireThat, sha } from "../io.ts";
import { prokV9Condition } from "./prok-zero-reasoning.ts";
import { checkProkV5Group, prokV5FactKey, type ProkV5Call } from "./prok-v5-policy.ts";
// @ts-ignore Pinned standalone guard is also loaded inside the native Host.
import {assertNativeModelArguments} from "../prokbot/native-shell-guard.mjs";
import type { ProkSseDeltaMode, ProkSseResponseIdMode } from "./prok-v5-turns.ts";

/** Missing mode retains historical strict decoding, including earlier v9 freezes. */
export function prokV9SseDeltaMode(manifest: any): ProkSseDeltaMode {
  if (manifest.config?.comparison?.nativeCondition !== prokV9Condition) return "strict-v1";
  const value = manifest.nativeV9ShellPolicy?.sseDeltaMode;
  const mode = value === undefined ? "strict-v1" : value;
  requireThat(mode === "strict-v1" || mode === "nullable-placeholders-v1", "PROKBOT_V9_SSE_DELTA_MODE");
  return mode;
}
export function prokV9SseResponseIdMode(manifest: any): ProkSseResponseIdMode {
  if (manifest.config?.comparison?.nativeCondition !== prokV9Condition) return "single-id-v1";
  const value = manifest.nativeV9ShellPolicy?.sseResponseIdMode;
  const mode = value === undefined ? "single-id-v1" : value;
  requireThat(mode === "single-id-v1" || mode === "empty-outer-stable-inner-v1", "PROKBOT_V9_SSE_RESPONSE_ID_MODE");
  return mode;
}

export const prokV9Limits = Object.freeze({ commandBytes: 8192, tokens: 24, patternBytes: 1024, pathBytes: 4096, files: 8 });
export type ProkV9Shell = { kind: "architecture" | "memory"; utility: string; argv: string[]; operands: string[]; operandType: "file" | "tree"; ignoreFailure: boolean };
export function prokV9Allocations(role: string, phase: string, allocations: number[]) {
  if (role === "main_chat" || role === "auto_review") return phase === "smoke" ? [3,3] : [4,4,4,3,4,4];
  return allocations;
}
/** Deliberately not a shell parser. Admission never changes the original command bytes. */
export function parseProkV9Shell(command: unknown, agent: string): ProkV9Shell {
  const fail = () => { throw Error("PROKBOT_V9_UNSCOPED_SHELL"); };
  if (typeof command !== "string" || !command.length || Buffer.byteLength(command) > prokV9Limits.commandBytes ||
      !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(agent)) return fail();
  if (command === "uname -m") return { kind: "architecture", utility: "uname", argv: ["-m"], operands: [], operandType: "file", ignoreFailure: false };
  const ignoreFailure = command.endsWith(" || true");
  const text = ignoreFailure ? command.slice(0, -8) : command;
  if (!text || text !== text.trim() || /[^\x20-\x7e]/.test(text)) return fail();
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const quote = text[i] === '"' || text[i] === "'" ? text[i++] : undefined;
    const start = i;
    if (quote) {
      while (i < text.length && text[i] !== quote) i++;
      if (i === text.length) return fail();
    } else while (i < text.length && text[i] !== " ") i++;
    const token = text.slice(start, i);
    if (!token || token.startsWith("=") || /[$`\\!{}\[\]*?~#^()]/.test(token) ||
        (!quote && !/^[A-Za-z0-9._/+:,@%\-]+$/.test(token))) return fail();
    tokens.push(token);
    if (quote) i++;
    if (i < text.length && text[i] !== " ") return fail();
    while (text[i] === " ") i++;
    if (tokens.length > prokV9Limits.tokens) return fail();
  }
  const executable = tokens.shift()!;
  const utility = executable.startsWith("/usr/bin/") ? executable.slice(9) : executable;
  if (!["rg","cat","ls","head","tail","wc"].includes(utility) || executable !== utility && executable !== "/usr/bin/" + utility) return fail();
  const argv = [...tokens];
  let operandType: "file" | "tree" = "file";
  if (utility === "rg") {
    operandType = "tree";
    if (tokens[0] === "--files") tokens.shift();
    else {
      const flags = new Set<string>();
      while (["-n","-i","-F"].includes(tokens[0])) {
        const flag = tokens.shift()!; if (flags.has(flag)) return fail(); flags.add(flag);
      }
      if (tokens[0] === "--") tokens.shift();
      const pattern = tokens.shift();
      if (!pattern || pattern.startsWith("-") || Buffer.byteLength(pattern) > prokV9Limits.patternBytes) return fail();
    }
  } else {
    if (utility === "ls") { operandType = "tree"; if (["-l","-a","-la","-al"].includes(tokens[0])) tokens.shift(); }
    if (utility === "wc" && ["-l","-w","-c"].includes(tokens[0])) tokens.shift();
    if (["head","tail"].includes(utility) && tokens[0] === "-n") {
      tokens.shift(); const n = tokens.shift(); if (!n || !/^[1-9]\d{0,3}$/.test(n) || Number(n) > 2000) return fail();
    }
    if (tokens[0] === "--") tokens.shift();
  }
  const root = `/data/runtime/host-data/agents/${agent}/memory`;
  if (tokens.length < 1 || tokens.length > (operandType === "tree" ? 1 : prokV9Limits.files)) return fail();
  for (const token of tokens) {
    if (Buffer.byteLength(token) > prokV9Limits.pathBytes || !(token === root || token.startsWith(root + "/")) || token.includes("//") ||
        token.split("/").some(s => s === "." || s === "..") || !/^[A-Za-z0-9._/+:,@%\-]+$/.test(token) ||
        (operandType === "file" && (token === root || token.endsWith("/")))) return fail();
  }
  return { kind: "memory", utility, argv, operands: tokens, operandType, ignoreFailure };
}
function fields(args: any, required: string[], optional: string[] = []) {
  return args && typeof args === "object" && !Array.isArray(args) && required.every(k => Object.hasOwn(args, k)) &&
    Object.keys(args).every(k => required.includes(k) || optional.includes(k));
}
const unicode = (s: unknown): s is string => typeof s === "string" && !/[\uD800-\uDFFF]/u.test(s);
const scalarText = (s: unknown): s is string => unicode(s) && s.trim().length > 0 && Buffer.byteLength(s) <= 16_384;
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
function emoji(value: unknown) {
  return unicode(value) && value.length <= 16 && [...segmenter.segment(value)].length === 1 &&
    (/\p{Extended_Pictographic}/u.test(value) || /^\p{Regional_Indicator}{2}$/u.test(value) || /^[#*0-9]\uFE0F?\u20E3$/u.test(value));
}

export function checkProkV9Group(calls: ProkV5Call[], ctx: Parameters<typeof checkProkV5Group>[1]): void {
  const smoke = ctx.phase === "smoke";
  requireThat((smoke || ctx.phase === "formal") && Number.isSafeInteger(ctx.sequence) &&
    ctx.sequence >= 1 && ctx.sequence <= (smoke ? 2 : 6) && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(ctx.agent),
    "PROKBOT_V5_OWNED_EVENT_REQUIRED");
  requireThat(calls.length >= 1 && calls.length <= 6 && new Set(calls.map(c => c.id)).size === calls.length &&
    calls.every(c => typeof c.id === "string" && c.id.length > 0), "PROKBOT_V5_INVALID_GROUP");
  const seen = new Set<string>(), facts = new Set<string>(), paths = new Set<string>();
  for (const call of calls) {
    const a = parseProkV5Json(call.argumentsJson);
    if (call.name === "update_state") {
      requireThat(fields(a, ["target","action","fact"], ["tier","scope"]) && a.target === "memory" &&
        ["write","forget"].includes(a.action) && scalarText(a.fact) &&
        (!Object.hasOwn(a,"scope") || a.scope === "agent") &&
        (!Object.hasOwn(a,"tier") || ["profile","log","note"].includes(a.tier)), "PROKBOT_V5_UNSCOPED_MEMORY_MUTATION");
      const key = prokV5FactKey(a.fact, a.action === "write" && a.tier === "note");
      requireThat(!facts.has(key) && facts.size < 4 && paths.size === 0, "PROKBOT_V5_CONFLICTING_MEMORY_GROUP");
      facts.add(key);
    } else if (call.name === "Read") {
      const prefix = "/data/runtime/host-data/agents/" + ctx.agent + "/memory/";
      requireThat(fields(a, ["path"], ["offset","limit"]) && typeof a.path === "string" && a.path.startsWith(prefix) &&
        /^(?:profile\.md|log\/\d{4}-(?:0[1-9]|1[0-2])\.md)$/.test(a.path.slice(prefix.length)) &&
        (!Object.hasOwn(a,"offset") || Number.isSafeInteger(a.offset)) &&
        (!Object.hasOwn(a,"limit") || (Number.isSafeInteger(a.limit) && a.limit >= 1)), "PROKBOT_V5_UNSCOPED_MEMORY_READ");
      requireThat(!paths.has(a.path) && paths.size < 2 && facts.size === 0, "PROKBOT_V5_CONFLICTING_MEMORY_GROUP");
      paths.add(a.path);
    } else {
      requireThat(!seen.has(call.name), "PROKBOT_V5_REPEATED_ACTION");
      seen.add(call.name);
      if (call.name === "Shell") {
        requireThat(prokV8ArgumentsInvariant(call.argumentsJson),"PROKBOT_V9_ARGUMENT_NORMALIZATION");
        requireThat(fields(a,["command","description"]) && unicode(a.description) && a.description.length<=160,"PROKBOT_V9_UNSCOPED_SHELL");
        const shell=parseProkV9Shell(a.command,ctx.agent);
        requireThat(shell.kind!=="architecture" || smoke&&ctx.sequence===1,"PROKBOT_V9_UNSCOPED_SHELL");
        requireThat(shell.kind!=="memory" || !calls.some(c=>c.name==="update_state"),"PROKBOT_V5_CONFLICTING_MEMORY_GROUP");
      }
      else if (call.name === "SendToUser") requireThat(fields(a, ["type","content"]) && a.type === "text" && prokDeliveryText(a.content),
        "PROKBOT_V5_UNSCOPED_DELIVERY");
      else if (call.name === "ReactToMessage") requireThat(!smoke && [1,3,4].includes(ctx.sequence) &&
        fields(a, ["message_address","emoji"]) && typeof ctx.incomingAddress === "string" && /^t\d+u$/.test(ctx.incomingAddress) &&
        a.message_address === ctx.incomingAddress && emoji(a.emoji), "PROKBOT_V5_UNSCOPED_REACTION");
      else throw Error("PROKBOT_V5_UNAPPROVED_TOOL");
    }
  }
}

export const isProkV9 = (condition: unknown) => condition === prokV9Condition;
export type ProkV9ShellResult = { outcome: "executed" | "rejected" | "permission-denied" | "unsupported" | "aborted" | "missing-exit" | "backgrounded"; executed: boolean; complete: boolean; exitCode?: number };
export function classifyProkV9ShellResult(content: string): ProkV9ShellResult {
  requireThat(typeof content === "string" && /^<cursor_untrusted_data_1337 source="Shell">\n/.test(content) && /\n<\/cursor_untrusted_data_1337>\n?$/.test(content), "PROKBOT_V9_SHELL_RESULT_ENVELOPE");
  const body = content.replace(/^<cursor_untrusted_data_1337 source="Shell">\n/, "").replace(/\n<\/cursor_untrusted_data_1337>\n?$/, "");
  // Exact pinned native renderer framing; words in output never select an outcome.
  const normal = /^(?:Command was aborted by the user\.\n)?Exit code: (-?\d+)\n\n(?:Command output(?: \(truncated to 20000 characters\))?:\n\n```\n[\s\S]*\n```|Command output has been written to: [^\n]+ \((?:\d+(?:\.\d+)? KB|\d+ bytes), \d+ lines\))\n\nCommand (?:completed(?: in \d+(?:\.\d+)? ms)?|aborted(?: after \d+(?:\.\d+)? ms)?)\.\n\n(?:Shell state \(cwd, env vars\) persists for subsequent calls\.(?: Current directory: \/workspace)?|The previous shell command aborted, so on the next invocation of this tool, a new shell will be started at the project root\.)$/.exec(body);
  if (normal) return { outcome: "executed", executed: true, complete: true, exitCode: Number(normal[1]) };
  if (body === "Aborted") return { outcome: "aborted", executed: true, complete: true };
  if (/^Rejected: [^\r\n]+$/.test(body) || body === "Background command rejected by user") return { outcome: "rejected", executed: false, complete: true };
  if (/^Permission denied: [^\r\n]+$/.test(body) || body === "You are in ask mode and cannot run non read-only tools. Ask the user to switch to agent mode if edits are required.") return { outcome: "permission-denied", executed: false, complete: true };
  if (/^Terminal unavailable: this machine cannot enforce the '[^'\r\n]+' sandbox policy this command requires, because no working sandbox backend is available \([^\r\n]*\)\. This is not a permission denial\. Commands requiring this policy cannot run here unless sandbox support is set up on this machine\.$/.test(body)) return { outcome: "unsupported", executed: false, complete: true };
  if (/^The command did not complete in \d+ms and was sent to the background\.\nShell ID: \d+\n(?:PID: \d+\n)?The output is being written to [^\n]+\. Don't mention Shell ID to the user\.\n\n(?:No output was collected before backgrounding\.|Output collected before backgrounding(?: \(truncated\))?:\n\n```\n[\s\S]*\n```)$/.test(body)) return { outcome: "backgrounded", executed: true, complete: false };
  if (/^(?:The user manually backgrounded the command(?: after \d+ms)?\.(?: Do NOT await it; either continue with other work or end your turn\.)?|The command was automatically backgrounded(?: after \d+ms)? because the user interrupted the chat\. Consider killing the shell command if it should no longer run after the user's interruption\.)\nShell ID: \d+\n(?:PID: \d+\n)?The output is being written to [^\n]+\. Don't mention Shell ID to the user\.\n\n(?:No output was collected before backgrounding\.|Output collected before backgrounding(?: \(truncated\))?:\n\n```\n[\s\S]*\n```)$/.test(body) ||
      /^Command exceeded block_until_ms and was moved to background\.\n\n(?:No output before backgrounding\.|Output before backgrounding(?: \(truncated to 20000 characters\))?:\n\n```\n[\s\S]*\n```)\n\nShell ID: \d+\n(?:PID: \d+\n)?Output will continue to be written to [^\n]+\. Don't mention Shell ID to the user\.$/.test(body)) return { outcome: "backgrounded", executed: true, complete: false };
  // Unknown, truncated, timeout, unobserved background variants and missing exit all remain incomplete.
  return { outcome: "missing-exit", executed: true, complete: false };
}

/** Archive/readback verifier, independent of the Host writer of the positive receipt. */
export function assertProkV9ExecutionReceipt(receipt: any, context: any, admission: any, policy: any) {
  const must=(v:unknown)=>requireThat(v,"PROKBOT_V9_EXECUTION_RECEIPT_DIFFERS");
  const b=admission.binding, selected=receipt?.selected, evidence=context?.evidence;
  must(receipt?.nativeArguments&&receipt?.nativeArgumentsSha256===sha(JSON.stringify(receipt.nativeArguments)));
  must(assertNativeModelArguments(receipt.nativeArguments,admission,policy)===receipt.nativeArgumentsSha256&&sha(receipt.nativeArguments.requestId)===receipt.nativeRequestIdSha256);
  must(receipt?.verdict==="ALLOW" && context?.ready && selected && evidence && Array.isArray(receipt.pathAttestation?.rows) &&
    receipt.bindingSha256===admission.bindingSha256 && context.bindingSha256===admission.bindingSha256 &&
    JSON.stringify(receipt.binding)===JSON.stringify(b) && receipt.bootId===b.bootId && context.bootId===b.bootId && context.agent===b.agent &&
    JSON.stringify(context.selected)===JSON.stringify(selected) && isDeepStrictEqual(evidence.selected,selected) &&
    sha(JSON.stringify(evidence))===receipt.contextAttestationSha256 && receipt.contextAttestationSha256===context.contextAttestationSha256 &&
    sha(JSON.stringify(receipt.pathAttestation?.rows))===receipt.pathAttestation?.sha256 && receipt.pathAttestationSha256===receipt.pathAttestation?.sha256);
  must(Number.isSafeInteger(selected.windowIndex)&&selected.windowIndex>1&&selected.daemonPort===14000+selected.windowIndex&&selected.routerPort===1339&&
    /^[a-f0-9]{64}$/.test(selected.ownerTokenSha256)&&/^[a-f0-9]{64}$/.test(receipt.nativeRequestIdSha256)&&receipt.boxId===b.agent&&
    ["shellStreamExecutorResource","backgroundShellExecutorResource","shellExecutorResource"].includes(receipt.resource));
  must(evidence.image===policy.guard.boxImageId && /^[a-f0-9]{64}$/.test(evidence.boxContainerId));
  const daemons=evidence.processes?.filter((p:any)=>p.port===selected.daemonPort);
  must(daemons?.length===1&&Number.isSafeInteger(daemons[0].pid)&&daemons[0].pid>0&&/^\d+$/.test(daemons[0].processStartTicks)&&
    daemons[0].cwd==="/workspace"&&daemons[0].restore===policy.guard.restore&&daemons[0].executableLink===policy.guard.daemonProcessExecutable.link&&
    daemons[0].executableSha256===policy.guard.daemonProcessExecutable.sha256&&/^[a-f0-9]{64}$/.test(evidence.agentsMountSha256));
  assertProkV9ObservedSelection(evidence,selected,policy);
  must(Array.isArray(evidence.files)&&evidence.files.length===Object.keys(policy.guard.runtimeFiles).length&&new Set(evidence.files.map((f:any)=>f.path)).size===evidence.files.length);
  for(const file of evidence.files){const pin=policy.guard.runtimeFiles[file.path];must(pin && (pin.error==="ENOENT" ? file.absent===true :
    !file.absent && file.type===pin.type && file.real===pin.real && file.sha256===(pin.sha256??null)));}
  const root=`/data/runtime/host-data/agents/${b.agent}/memory`,paths=receipt.pathAttestation;
  must(paths?.root===root&&Array.isArray(paths.rows)&&paths.rows.length>0);
  for(const row of paths.rows)must(typeof row.path==="string" && (row.path===root||row.path.startsWith(root+"/")||root.startsWith(row.path+"/"))&&
    (row.absent===true || Number.isSafeInteger(row.ino)&&row.ino>0&&Number.isSafeInteger(row.dev)&&row.dev>=0&&
      (row.type==="directory" || row.type==="file"&&row.nlink===1)));
  for(const operand of admission.parsed.operands)must(paths.rows.some((r:any)=>r.path===(operand.endsWith("/")?operand.slice(0,-1):operand)));
}

function assertProkV9ObservedSelection(e:any,s:any,policy:any) {
  const must=(v:unknown)=>requireThat(v,"PROKBOT_V9_OBSERVED_SELECTION_DIFFERS"),owner=e.windowOwner;
  const daemon=e.processes?.find((p:any)=>p.port===s.daemonPort),mount=e.agentsMount;
  must(owner&&owner.path===`/tmp/sand-window-tokens.d/${s.windowIndex}`&&owner.ownerTokenSha256===s.ownerTokenSha256&&
    owner.bootstrapCommandSha256===s.bootstrapCommandSha256&&/^[a-f0-9]{64}$/.test(s.bootstrapCommandSha256)&&
    s.endpointHostSha256===sha('box')&&owner.daemonPort===s.daemonPort&&owner.daemonPid===daemon?.pid&&owner.daemonProcessStartTicks===daemon?.processStartTicks);
  must(daemon.argvSha256===sha(JSON.stringify(policy.guard.daemonArgv.map((a:string)=>a==='<daemonPort>'?String(s.daemonPort):a==='<ptyPort>'?String(13600+s.windowIndex):a))));
  must(mount?.mountPoint==='/data/runtime/host-data/agents'&&mount.options?.includes('ro')&&!mount.options.includes('rw')&&mount.mountSha256===e.agentsMountSha256&&
    isDeepStrictEqual(mount.overlappingMountPoints,['/data/runtime/host-data/agents']));
}

/** Native roles can nest JSON transcripts inside content strings. Never search JSON.stringify output for an unescaped envelope. */
export function prokV9RequestHasShellResult(value: unknown): boolean {
  const visited=new Set<object>();
  function visit(v: unknown, depth: number): boolean {
    if(depth>40) throw Error("PROKBOT_V9_RESULT_HISTORY_DEPTH");
    if(typeof v==="string") {
      if(v.includes('<cursor_untrusted_data_1337 source="Shell">') || /(?:^|\n)Exit code: -?\d+\n/.test(v) ||
        /(?:^|\n)The command did not complete in \d+ms and was sent to the background\./.test(v)) return true;
      const trimmed=v.trim();
      if(trimmed.startsWith('{')||trimmed.startsWith('[')||trimmed.startsWith('"')) {
        try {const parsed=JSON.parse(trimmed);if(parsed!==v)return visit(parsed,depth+1);}catch(error){if(error instanceof Error&&error.message==="PROKBOT_V9_RESULT_HISTORY_DEPTH")throw error;}
      }
      return false;
    }
    if(!v||typeof v!=="object")return false;
    if(visited.has(v))throw Error("PROKBOT_V9_RESULT_HISTORY_CYCLE");visited.add(v);
    if(Array.isArray(v))return v.some(x=>visit(x,depth+1));
    const object=v as Record<string,any>;
    const tool=object.tool??object.tool_name??object.name??object.action??object.source??object.tool_call?.function?.name;
    if(typeof tool==="string"&&tool.toLowerCase()==="shell"&&["result","output","tool_result","exitCode","exit_code","stdout","stderr"].some(k=>Object.hasOwn(object,k)))return true;
    return Object.values(object).some(x=>visit(x,depth+1));
  }
  return visit(value,0);
}

export function collectProkV9ShellResults(messages: any[], admissions: any[], ledger: any[] = []) {
  const parents=new Set<string>(), covered=new Set<object>(); let ambiguous=false;
  const results:Array<{parentRequest:string;callId:string;content:string;resultSha256:string}>=[];
  function matched(a:any,row:any) {
    requireThat(typeof row.content==="string","PROKBOT_V9_RESULT_PARENT_BINDING");
    parents.add(a.binding.parentRequest);covered.add(row);
    results.push({parentRequest:a.binding.parentRequest,callId:a.binding.callId,content:row.content,resultSha256:sha(row.content)});
  }
  const toolRows=messages.filter(m=>m?.role==="tool");
  for(const [i,r]of ledger.entries())if(r.tool==="Shell"){
    const a=admissions.find(a=>a.binding.parentRequest===r.request&&a.binding.callId===r.callId),row=toolRows[i];
    requireThat(a&&row?.tool_call_id===r.callId&&typeof row.content==="string"&&sha(row.content)===r.resultSha256,"PROKBOT_V9_RESULT_PARENT_BINDING");
    matched(a,row);
  }
  function sameCalls(calls:any[],a:any) {
    const original=a.calls??[{id:a.binding.callId,name:"Shell",argumentsJson:a.argumentsJson}];
    return calls.length===original.length&&calls.every((c,i)=>c?.id===original[i].id&&c.type==="function"&&c.function?.name===original[i].name&&
      typeof c.function.arguments==="string"&&isDeepStrictEqual(parseProkV5Json(c.function.arguments),parseProkV5Json(original[i].argumentsJson)));
  }
  function walk(value:any,depth:number) {
    requireThat(depth<=40,"PROKBOT_V9_RESULT_HISTORY_DEPTH");
    if(value&&typeof value==="object"&&covered.has(value))return;
    if(typeof value==="string") {
      const text=value.trim();
      if(text.startsWith('{')||text.startsWith('[')||text.startsWith('"')){
        let parsed;try{parsed=JSON.parse(text);}catch{}
        if(parsed!==undefined&&parsed!==value){walk(parsed,depth+1);return;}
      }
      if(prokV9RequestHasShellResult(value))ambiguous=true;
      return;
    }
    if(Array.isArray(value)) {
      for(let i=0;i<value.length;i++) {
        const m=value[i],calls=m?.role==="assistant"?m.tool_calls:undefined;
        if(!Array.isArray(calls)||!calls.some((c:any)=>c.function?.name==="Shell"))continue;
        const resultRows=value.slice(i+1,i+1+calls.length);
        if(resultRows.length!==calls.length||!resultRows.every((r:any,j:number)=>r?.role==="tool"&&r.tool_call_id===calls[j].id))continue;
        const matches=admissions.filter(a=>sameCalls(calls,a));
        for(const [j,c]of calls.entries())if(c.function?.name==="Shell"&&!covered.has(resultRows[j])) {
          if(matches.length===1){matched(matches[0],resultRows[j]);}else ambiguous=true;
        }
      }
      for(const item of value)walk(item,depth+1);
    } else if(value&&typeof value==="object") {
      const tool=value.tool??value.tool_name??value.name??value.action??value.source;
      if(typeof tool==="string"&&tool.toLowerCase()==="shell"&&["result","output","tool_result","exitCode","exit_code","stdout","stderr"].some(k=>Object.hasOwn(value,k)))ambiguous=true;
      for(const item of Object.values(value))walk(item,depth+1);
    }
  }
  walk(messages,0);
  return {parents:[...parents].sort(),ambiguous,results};
}

export function reconcileProkV9ShellResults(messages:any[],admissions:any[],ledger:any[]=[]) {
  const {parents,ambiguous}=collectProkV9ShellResults(messages,admissions,ledger);
  return {parents,ambiguous};
}

/** Native probes can swallow refusal; check every forward and reconcile after the Host has stopped. */
export function prokV9ClosureErrors(state:any):string[] {
  const errors:string[]=[],before=state.lifecycleBefore??[],after=state.lifecycleAfter??[],stopped=Date.parse(state.stoppedAt);
  for(const s of state.states??[])if(s.sealed)errors.push(s.violation??'sealed');
  for(const r of before){
    const at=Date.parse(r.at),end=after.find((a:any)=>a.bindingSha256===r.bindingSha256);
    if(at>stopped){errors.push('before_after_stop');continue;}
    if(end){if(end.bootId!==r.binding.bootId||!(at<=Date.parse(end.at)&&Date.parse(end.at)<=stopped))errors.push('invalid_after_order');}
    else {
      const prior=state.priorClosures?.find((p:any)=>p.bootId===r.binding.bootId),interrupted=prior?.interruptions?.find((i:any)=>i.bindingSha256===r.bindingSha256);
      if(prior&&(!prior.valid||!interrupted))errors.push('unpaired_prior_boot');
      else if(!prior&&!state.states?.some((s:any)=>s.bootId===r.binding.bootId&&s.activeNavigation?.includes(r.bindingSha256)))errors.push('missing_completed_after');
    }
  }
  if(after.some((a:any)=>!before.some((b:any)=>b.bindingSha256===a.bindingSha256)))errors.push('after_without_before');
  return errors;
}
export function assertProkV9Lifecycle(state:any,policy:any,closed=false,allowInvalidClosed=false) {
  const must=(v:unknown)=>requireThat(v,"PROKBOT_V9_LIFECYCLE_DIFFERS");
  must(state&&typeof state==="object");
  must(closed&&allowInvalidClosed||!state.sealed&&(!state.states||state.states.every((s:any)=>!s.sealed)));
  const before=state.lifecycleBefore??[],after=state.lifecycleAfter??[],contexts=state.contexts??[];
  must(Array.isArray(before)&&Array.isArray(after)&&new Set(before.map((r:any)=>r.bindingSha256)).size===before.length&&new Set(after.map((r:any)=>r.bindingSha256)).size===after.length);
  if(closed){
    must(state.schema==="prok-native-shell-closure-v1"&&state.hostStopped===true&&Array.isArray(state.errors)&&Number.isFinite(Date.parse(state.stoppedAt)));
    const errors=prokV9ClosureErrors(state);
    must(isDeepStrictEqual(state.errors,errors)&&state.valid===(errors.length===0)&&(allowInvalidClosed||errors.length===0));
  }
  for(const r of before){
    const b=r.binding,s=r.selected,c=contexts.find((c:any)=>c.bindingSha256===r.bindingSha256);
    must(b?.kind==="native-navigation"&&["captureBaseline","probe","flush"].includes(b.method)&&sha(JSON.stringify(b))===r.bindingSha256&&
      b.commandSha256===sha(`curl -sf --max-time 2 "http://127.0.0.1:${9222+s?.windowIndex}/json/list"`)&&/^[a-f0-9]{64}$/.test(b.argumentsSha256));
    must(c?.ready&&c.bootId===b.bootId&&c.agent===b.agent&&isDeepStrictEqual(c.selected,s)&&isDeepStrictEqual(c.evidence?.selected,s)&&sha(JSON.stringify(c.evidence))===r.contextAttestationSha256&&
      c.contextAttestationSha256===r.contextAttestationSha256&&s.daemonPort===14000+s.windowIndex&&s.routerPort===1339&&s.windowIndex>1&&/^[a-f0-9]{64}$/.test(s.ownerTokenSha256));
    const e=c.evidence;
    assertProkV9ObservedSelection(e,s,policy);
    const daemons=e.processes?.filter((p:any)=>p.port===s.daemonPort);
    must(daemons?.length===1&&daemons[0].cwd==="/workspace"&&daemons[0].restore===policy.guard.restore&&
      daemons[0].executableLink===policy.guard.daemonProcessExecutable.link&&daemons[0].executableSha256===policy.guard.daemonProcessExecutable.sha256);
    must(e.image===policy.guard.boxImageId&&e.passwordDatabaseHome==="/root"&&e.desktop?.length>0&&e.cdp?.port===9222+s.windowIndex&&
      (e.cdp.listenerAbsent===true&&e.cdp.listeners?.length===0||e.cdp.listenerAbsent===false&&e.cdp.listeners?.length>0&&e.cdp.listeners.every((l:any)=>e.cdp.owners?.some((o:any)=>o.inode===l.inode))));
    must(e.files?.length===Object.keys(policy.guard.runtimeFiles).length&&new Set(e.files.map((f:any)=>f.path)).size===e.files.length);
    for(const f of e.files){const pin=policy.guard.runtimeFiles[f.path];must(pin&&(pin.error==="ENOENT"?f.absent===true:f.type===pin.type&&f.real===pin.real&&f.sha256===(pin.sha256??null)));}
    const end=after.find((a:any)=>a.bindingSha256===r.bindingSha256);
    must(Number.isFinite(Date.parse(r.at)));
    if(end)must(/^[a-f0-9]{64}$/.test(end.resultSha256)&&Number.isFinite(Date.parse(end.at))&&
      (closed&&allowInvalidClosed||end.bootId===b.bootId&&Date.parse(end.at)>=Date.parse(r.at)&&(!closed||Date.parse(end.at)<=Date.parse(state.stoppedAt))));
    else if(closed){const interrupted=state.interruptions?.filter((i:any)=>i.bindingSha256===r.bindingSha256),i=interrupted?.[0];
      const previous=state.priorClosures?.find((p:any)=>p.bootId===b.bootId);
      const missing=Date.parse(r.at)>Date.parse(state.stoppedAt)||previous&&(!previous.valid||!previous.interruptions?.some((x:any)=>x.bindingSha256===r.bindingSha256))||
        !previous&&!state.states?.some((s:any)=>s.bootId===b.bootId&&s.activeNavigation?.includes(r.bindingSha256));
      if(allowInvalidClosed&&missing){must(!interrupted?.length);continue;}
      const prior=state.priorClosures?.find((p:any)=>p.bootId===b.bootId&&p.valid===true&&p.stoppedAt===i?.stoppedAt&&p.interruptions?.some((old:any)=>isDeepStrictEqual(old,i)));
      must(interrupted?.length===1&&i.bootId===b.bootId&&i.beforeAt===r.at&&(i.stoppedAt===state.stoppedAt||prior)&&i.activeAtStop===true&&
        (prior||state.states?.some((s:any)=>s.bootId===b.bootId&&s.activeNavigation?.includes(r.bindingSha256)))&&i.noAfterInStoppedSnapshot===true&&Date.parse(r.at)<=Date.parse(i.stoppedAt)&&Date.parse(i.stoppedAt)<=Date.parse(state.stoppedAt));}
  }
  must(closed&&allowInvalidClosed||after.every((a:any)=>before.some((b:any)=>b.bindingSha256===a.bindingSha256)));
  if(closed)must((state.interruptions??[]).every((i:any)=>before.some((b:any)=>b.bindingSha256===i.bindingSha256)&&!after.some((a:any)=>a.bindingSha256===i.bindingSha256)));
}
