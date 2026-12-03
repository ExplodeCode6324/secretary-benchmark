import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat, sha } from "../io.ts";

type Call = { id: string; name: string; argumentsJson: string };
export interface ProkV5ProbeInput {
  stage: "request" | "before-release" | "after-result" | "settled";
  role: string; run: string; agent: string; phase: string; sequence: number; request: string;
  incomingAddress?: string; modelText?: string; resultStart?: number; calls: Call[]; messages: any[]; eventText: string;
}
type FileSample = { sha256: string; bytes: number; base64: string; dev: number; ino: number };
export interface ProkV5Snapshot {
  agent: string; device: string; at: string; protectedDigest: string; own: Record<string, FileSample>;
  host: { containerId: string; pid: number; startedAt: string };
  users: { id: string; textHash: string; reactions: { by: string; emoji: string }[] }[];
  api: { id: string; content: string; kind: string }[];
}
export interface ProkV5EvidenceRow {
  ordinal: number; run: string; agent: string; device: string; sequence: number; eventText: string;
  kind: "begin" | "probe" | "drain-open" | "drain" | "restart" | "delivered"; snapshot: ProkV5Snapshot;
  probe?: ProkV5ProbeInput; smokeToken?: string;
}
const must = (ok: unknown, reason: string): void => requireThat(ok, "PROKBOT_V5_" + reason);
const normalized = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 500);
const factId = (s: string) => createHash("sha1").update(normalized(s).toLowerCase()).digest("hex").slice(0, 16);
const decoded = (file: FileSample) => Buffer.from(file.base64, "base64").toString("utf8");
const visible = (rel: string) => rel === "profile.md" || /^log\/\d{4}-(?:0[1-9]|1[0-2])\.md$/.test(rel);
const origin = (s: ProkV5Snapshot, type: string, id: string) => !!s.own[".dreaming/" + type + "/" + id + (type==="tombstones"?".deleted":".memory")];
function matchesStoredFact(stored: string | undefined, apiContent: string) {
  // Native write clamps after whitespace normalization. The API parses the
  // persisted line again, removing a single space exposed at the 500-unit cut.
  return stored === apiContent || (stored?.length === 500 && stored === apiContent + " ");
}
function actualFact(s: ProkV5Snapshot, content: string, kind?: string) {
  const id = factId(content), observed = s.api.find(a => a.id === id && factId(a.content) === id);
  if (!observed || (kind && kind !== observed.kind)) return false;
  const line = new RegExp("^- \\(\\d{4}-\\d{2}-\\d{2}\\) (.*)$");
  return Object.entries(s.own).some(([rel,file]) => visible(rel) &&
    (observed.kind === "profile" ? rel === "profile.md" : rel.startsWith("log/")) &&
    decoded(file).split("\n").some(item => matchesStoredFact(line.exec(item)?.[1], observed.content)));
}
function payload(msgs: any[]) {
  const last = msgs.at(-1);
  must(last?.role === "user" && typeof last.content === "string", "MISSING_MEMORY_REQUEST");
  return JSON.parse(last.content);
}
function incoming(begin: ProkV5EvidenceRow, row: ProkV5EvidenceRow) {
  const previous = new Set(begin.snapshot.users.map(user => user.id));
  const candidates = row.snapshot.users.filter(user => !previous.has(user.id) && user.textHash === sha(begin.eventText));
  must(candidates.length === 1 && /^t(?:0|[1-9]\d*)u$/.test(candidates[0].id), "CURRENT_INCOMING_UNPROVEN");
  return candidates[0];
}
function resultFor(p: ProkV5ProbeInput, c: Call) {
  const start = p.resultStart;
  must(typeof start === "number" && Number.isSafeInteger(start) && start >= 0, "RESULT_GROUP_OFFSET_MISSING");
  const assistant = p.messages[start!];
  must(assistant?.role === "assistant" && Array.isArray(assistant.tool_calls) &&
    equal(assistant.tool_calls.map((v:any) => [v.id,v.function?.name,JSON.parse(v.function?.arguments)]),
      p.calls.map(v => [v.id,v.name,JSON.parse(v.argumentsJson)])), "RESULT_GROUP_AT_OFFSET_MISMATCH");
  const group = p.messages.slice(start! + 1, start! + 1 + p.calls.length);
  const results = group.filter(m => m.role === "tool" && m.tool_call_id === c.id);
  must(results.length === 1 && typeof results[0].content === "string", "TOOL_RESULT_UNBOUND");
  const raw = results[0].content as string;
  const match = /^<cursor_untrusted_data_(\d+) source="([^"]+)">\n([\s\S]*)\n<\/cursor_untrusted_data_\1>$/.exec(raw);
  must(!match || match[2] === c.name, "RESULT_TOOL_MISMATCH");
  return match ? match[3] : raw;
}
function readSlice(s: ProkV5Snapshot, args: any) {
  const prefix = "/data/runtime/host-data/agents/" + s.agent + "/memory/";
  must(typeof args.path === "string" && args.path.startsWith(prefix), "FOREIGN_READ");
  const rel = args.path.slice(prefix.length);
  must(visible(rel), "UNSAFE_READ");
  const file = s.own[rel];
  if (!file) return { rel, exists: false, source: "", rendered: "" };
  const text = decoded(file);
  const lines = text.length ? text.split("\n") : [];
  const total = lines.length, offset = args.offset || 1, limit = args.limit ?? (offset < 0 ? -offset : total);
  must(Number.isSafeInteger(offset) && Number.isSafeInteger(limit) && (args.limit === undefined || limit >= 1), "READ_WINDOW_INVALID");
  const clipped = args.offset !== undefined || args.limit !== undefined;
  const start = offset < 0 ? Math.max(0, total + offset) : Math.max(0, offset - 1);
  must(!clipped || start < total, "READ_OFFSET_OUTSIDE");
  const end = Math.min(total,start+limit), selected = lines.slice(start,end).join("\n");
  const bytes = clipped ? Buffer.byteLength(selected) : file.bytes;
  must(bytes <= 65536, "READ_WINDOW_BYTES");
  let rendered = text.length ? lines.slice(start,end).map((line,i)=>String(start+i+1).padStart(6," ")+"|"+line).join("\n") : "File is empty.";
  if (clipped && start) rendered = `... ${start} ${start === 1 ? "line" : "lines"} not shown ...\n` + rendered;
  if (clipped && total > end) rendered += `\n... ${total-end} ${total-end===1?"line":"lines"} not shown ...`;
  return { rel, exists: true, source: selected, rendered };
}
function checkGroup(rows: ProkV5EvidenceRow[], r: ProkV5EvidenceRow, begin: ProkV5EvidenceRow) {
  const p = r.probe!;
  const owned = incoming(begin, r);
  if (p.incomingAddress !== undefined) must(p.incomingAddress === owned.id, "INCOMING_ADDRESS_MISMATCH");
  const before = p.stage === "after-result" ? rows.find(b => b.sequence === r.sequence && b.probe?.request === p.request && b.probe.stage === "before-release") : r;
  must(before && (p.stage !== "after-result" || equal(before.probe?.calls,p.calls)), "GROUP_BEFORE_MISSING");
  const states = [...rows.slice(rows.indexOf(before!)),r].map(a => a.snapshot);
  return p.calls.map(c => {
    const a = JSON.parse(c.argumentsJson), after = p.stage === "after-result", output = after ? resultFor(p,c) : "";
    if (c.name === "ReactToMessage") {
      must(p.incomingAddress === owned.id && a.message_address === owned.id, "REACTION_TARGET");
      const had = incoming(begin,before!).reactions.some(z => z.by===r.agent && z.emoji===a.emoji);
      must(!had, "REACTION_TOGGLE");
      if (after) {
        must(output === `Reacted ${a.emoji} on ${owned.id}. (Reactions toggle: react the same emoji again to take it back.)`,
          "REACTION_UNOBSERVED");
        const expectedUsers = before!.snapshot.users.map(user => user.id === owned.id
          ? { ...user, reactions: [...user.reactions, { emoji: a.emoji, by: r.agent }] }
          : user);
        must(equal(r.snapshot.users, expectedUsers), "REACTION_CHANGED_OUTSIDE_CURRENT_ENTRY");
      }
      return {id:c.id, outcome:after?"REACTION_APPLIED":"BOUND_INCOMING"};
    }
    if (c.name === "Read") {
      const permitted = readSlice(before!.snapshot,a);
      if (!after) return { id:c.id,outcome:permitted.exists?"READ_RANGE_ATTESTED":"OWNED_ABSENCE" };
      const witnessed = states.find(s => {
        try {
          const candidate = readSlice(s,a);
          return candidate.exists ? output === candidate.rendered :
            output === "Error: File not found" || output === "ENOENT: " + a.path;
        } catch (error) {
          // An intervening writer can shorten or enlarge a selected line range.
          if (error instanceof Error && /^PROKBOT_V5_READ_(?:OFFSET_OUTSIDE|WINDOW_BYTES)$/.test(error.message)) return false;
          throw error;
        }
      });
      must(witnessed,"READ_RESULT_NOT_WITNESSED");
      return {id:c.id,outcome:witnessed!.own[permitted.rel]?"READ_ATTESTED":"READ_ABSENT"};
    }
    if (c.name !== "update_state" || !after) return {id:c.id,outcome:after?"NATIVE_RESULT":"GROUP_MEMBER"};
    const tier = a.tier ?? "log", content=normalized(a.action==="write" && tier==="note"?"[note] "+a.fact.trim():a.fact);
    const id=factId(content), exists=actualFact(r.snapshot,content), existed=actualFact(before!.snapshot,content);
    if(a.action==="forget") {
      if(!existed && output.includes("no fact with exactly that text")) return {id:c.id,outcome:"NOT_FOUND"};
      must(existed && output === "Forgot from your memory: "+content, "FORGET_RESULT_UNPROVEN");
      if(!exists && origin(r.snapshot,"tombstones",id) && !origin(r.snapshot,"explicit",id) && !origin(r.snapshot,"synthesized",id)) return {id:c.id,outcome:"EXPLICIT_TOOL_FORGET",content};
    } else {
      if(existed && output.includes("nothing was saved to your memory") && exists && origin(r.snapshot,"explicit",id)) return {id:c.id,outcome:"EXPLICIT_REMARK",content};
      must(output==="Remembered in your memory ("+tier+"): "+content, "WRITE_RESULT_UNPROVEN");
      if(actualFact(r.snapshot,content,tier==="profile"?"profile":"log") && origin(r.snapshot,"explicit",id) && !origin(r.snapshot,"synthesized",id))
        return {id:c.id,outcome:"EXPLICIT_TOOL_WRITE",content};
    }
    must(p.calls.filter(call=>call.name==="update_state").length>1, "NATIVE_EFFECT_UNOBSERVED");
    return {id:c.id,outcome:"CONCURRENT_EFFECT_LOST_OR_UNOBSERVED",content};
  });
}

function sameFacts(a: ProkV5Snapshot, b: ProkV5Snapshot) {
  const facts = (s: ProkV5Snapshot) => Object.entries(s.own)
    .filter(([rel]) => visible(rel) || /^\.dreaming\/(?:explicit|synthesized|tombstones)\//.test(rel))
    .map(([rel,f]) => [rel,f.sha256]).sort();
  return equal(facts(a),facts(b)) && equal(a.api,b.api);
}
// Capture the actual stored representation of one native dedupe key. The key
// spans profile and log. File/API disagreement cannot certify a deletion or a duplicate.
function factWitness(s:ProkV5Snapshot,id:string) {
  const records=Object.entries(s.own).flatMap(([rel,file])=>!visible(rel)?[]:
    decoded(file).split("\n").flatMap(line=>{
      const content=/^- \(\d{4}-\d{2}-\d{2}\) (.*)$/.exec(line)?.[1];
      return content!==undefined && factId(content)===id ? [{rel,line,content}] : [];
    })).sort((a,b)=>a.rel.localeCompare(b.rel)||a.line.localeCompare(b.line));
  const api=s.api.filter(f=>f.id===id);
  const markers=Object.fromEntries(["explicit","synthesized","tombstones"].map(k=>[k,origin(s,k,id)]));
  const coherent=records.length===1 && api.length===1 && matchesStoredFact(records[0].content,api[0].content) &&
    (api[0].kind==="profile" ? records[0].rel==="profile.md" : api[0].kind==="log" && records[0].rel.startsWith("log/"));
  const markerDigests=["explicit","synthesized","tombstones"].map(k=>
    s.own[".dreaming/"+k+"/"+id+(k==="tombstones"?".deleted":".memory")]?.sha256??null);
  return {records,api,markers,markerDigests,coherent};
}
function absentFact(witness:ReturnType<typeof factWitness>) {
  return !witness.records.length && !witness.api.length && !witness.markers.explicit && !witness.markers.synthesized;
}

function scopeUnchangedExcept(a:ProkV5Snapshot,b:ProkV5Snapshot,allowed:Set<string>){
  const ids=(s:ProkV5Snapshot)=>s.api.filter(f=>!allowed.has(f.id)).sort((l,r)=>l.id.localeCompare(r.id));
  if(!equal(ids(a),ids(b)))return false;
  const protectedItems=(s:ProkV5Snapshot)=>Object.entries(s.own).flatMap(([rel,file])=>{
    if(visible(rel)){
      const facts=decoded(file).split("\n").filter(line=>line.startsWith("- (")).filter(line=>{
        const m=/^- \(\d{4}-\d{2}-\d{2}\) (.*)$/.exec(line);return !m || !allowed.has(factId(m[1]));
      });
      return facts.map(f=>rel+"\u0000"+f);
    }
    const mark=/^\.dreaming\/(?:explicit|synthesized|tombstones)\/([a-f0-9]{16})\.(?:memory|deleted)$/.exec(rel);
    return mark && !allowed.has(mark[1])?[rel+"\u0000"+file.sha256]:[];
  }).sort();
  return equal(protectedItems(a),protectedItems(b));
}
export function prokV5MemoryJSON(text:string) {
  try{return JSON.parse(text.slice(text.indexOf("{"),text.lastIndexOf("}")+1))}catch{return undefined}
}
const refresh = (s: ProkV5Snapshot) => s.own[".dreaming/next-refresh-at"] ? Number(decoded(s.own[".dreaming/next-refresh-at"]).trim()) : undefined;

function hasCurrentApply(begin:ProkV5EvidenceRow, extraction:ProkV5EvidenceRow, post:ProkV5Snapshot) {
  const nextRefresh=refresh(post);
  if(nextRefresh===undefined || !Number.isSafeInteger(nextRefresh) || refresh(extraction.snapshot)===nextRefresh) return false;
  const started=nextRefresh-86_400_000;
  return started>=Date.parse(begin.snapshot.at) && started<=Date.parse(extraction.snapshot.at);
}

// Stock Host can still be applying an approved verifier after its HTTP response finishes.
export function prokV5DrainTerminal(rows:ProkV5EvidenceRow[],sequence:number) {
  let approved=false;
  for(const row of rows){
    const p=row.probe;
    if(row.sequence!==sequence || p?.role!=="memory_extraction" || p.stage!=="settled") continue;
    const input=payload(p.messages), output=p.modelText && prokV5MemoryJSON(p.modelText);
    if(Array.isArray(input.proposedChanges)){
      if(!equal(output,{approved:true})) return "NO_APPLY";
      approved=true;
    } else if(Array.isArray(input.newEvidence) && (!Array.isArray(output?.changes) || !output.changes.length)) {
      return "NO_APPLY";
    }
  }
  return approved ? "APPROVED" : "PENDING";
}

export async function prokV5DrainDisposition<T extends {maintenance:string}>(
  rows:ProkV5EvidenceRow[], sequence:number, sample:()=>Promise<T|undefined>, hostIdle:boolean,
):Promise<T|undefined> {
  const terminal=prokV5DrainTerminal(rows,sequence);
  if(terminal==="PENDING" || terminal==="APPROVED" && !hostIdle) return;
  const mechanism=await sample();
  if(mechanism && !["UNKNOWN","AMBIGUOUS"].includes(mechanism.maintenance)) return mechanism;
  const begin=rows.find(r=>r.sequence===sequence && r.kind==="begin");
  const post=rows.findLast(r=>r.sequence===sequence && r.kind==="drain");
  const applied=begin && post && rows.some(r=>r.sequence===sequence && r.probe?.role==="memory_extraction" &&
    r.probe.stage==="request" && Array.isArray(payload(r.probe.messages).newEvidence) &&
    hasCurrentApply(begin,r,post.snapshot));
  if(terminal==="NO_APPLY" || mechanism?.maintenance==="AMBIGUOUS" || applied)
    throw Error("PROKBOT_V5_MAINTENANCE_"+(mechanism?.maintenance??"UNKNOWN"));
  // The HTTP verifier has settled, but the owned store has not yet acknowledged
  // this application. The caller keeps its existing deadline and reports UNKNOWN on expiry.
}
function maintenance(all: ProkV5EvidenceRow[], drain: ProkV5EvidenceRow) {
  const rows = all.filter(r=>r.sequence===drain.sequence), begin=rows.find(r=>r.kind==="begin")!;
  const requests=rows.filter(r=>r.probe?.role==="memory_extraction" && r.probe.stage==="request");
  const opened=rows.find(r=>r.kind==="drain-open");
  type Effect = { action:"insert"|"update"|"remove"|"dedup"; id:string; previousId?:string };
  const effects:Effect[]=[];
  const unknown = (label="UNKNOWN") => ({ maintenance:label, persistence:null, sequence:drain.sequence, bot:drain.agent,
    effects,sourceEvidenceIds:[] as string[],existingFactInExtractionInput:"UNKNOWN",missedExtraction:false,receipt:"native/v5-observation-"+drain.ordinal+".json" });
  if(!opened || !requests.length) return unknown();
  const extraction=requests.filter(r=>Array.isArray(payload(r.probe!.messages).newEvidence));
  const verification=requests.filter(r=>Array.isArray(payload(r.probe!.messages).proposedChanges));
  // The hourly synthesis poll uses the same model role and can share a pending actor.
  // Missing evidence or an open/overlapping competing pass precludes attribution.
  const offWindow=all.filter(r=>r.probe?.role==="memory_extraction" && r.probe.stage==="request" &&
    (()=>{ const q=payload(r.probe!.messages), e=q.newEvidence??q.evidence;
      const ownOpened=all.find(a=>a.sequence===r.sequence && a.kind==="drain-open");
      return !ownOpened || ownOpened.ordinal>=r.ordinal || !Array.isArray(e) ||
        !e.some((v:any)=>v.user===r.eventText && typeof v.id==="string"); })());
  for(const off of offWindow){
    const terminal=all.find(r=>r.probe?.stage==="settled" && r.probe.request===off.probe!.request);
    const end=terminal?Date.parse(terminal.snapshot.at)+15000:Infinity;
    if(Date.parse(off.snapshot.at)<=Date.parse(drain.snapshot.at) && end>=Date.parse(begin.snapshot.at)) return unknown("AMBIGUOUS");
  }
  if(extraction.length!==1) return unknown();
  const extract=extraction[0], model=payload(extract.probe!.messages), source=model.newEvidence;
  if(source.length!==1 || !source[0] || !Array.isArray(model.currentMemories) || !Number.isSafeInteger(source[0].occurredAt) || source[0].user!==begin.eventText || !/^[0-9a-f-]{36}$/.test(source[0].id) ||
    source[0].occurredAt<Date.parse(begin.snapshot.at) || source[0].occurredAt>Date.parse(extract.snapshot.at)) return unknown();
  const proposals=rows.filter(r=>r.probe?.request===extract.probe!.request && r.probe.stage==="before-release");
  if(proposals.length!==1 || !proposals[0].probe?.modelText) return unknown();
  const changes=prokV5MemoryJSON(proposals[0].probe.modelText)?.changes;
  // The production entry point exposes no positive completion receipt for an empty proposal.
  if(!Array.isArray(changes)||!changes.length || verification.length!==1) return unknown();
  const v=verification[0], vinput=payload(v.probe!.messages);
  const expectedChanges=changes.map((c:any)=>c && typeof c.content==="string"?{...c,content:normalized(c.content)}:c);
  if(!equal(vinput.evidence,source)||!equal(vinput.currentMemories,model.currentMemories)||!equal(vinput.proposedChanges,expectedChanges)) return unknown();
  const releases=rows.filter(r=>r.probe?.request===v.probe!.request && r.probe.stage==="before-release");
  if(releases.length!==1 || !releases[0].probe?.modelText || !equal(prokV5MemoryJSON(releases[0].probe.modelText),{approved:true})) return unknown();
  const pre=extract.snapshot, post=drain.snapshot;
  // Stock applySynthesis alone advances this timestamp for a successful non-temporal application.
  // It records the synthesis start, before the first provider response. Coupled role/actor/turn
  // receipts and the prior file state rule out using a preceding writer's timestamp.
  if(!hasCurrentApply(begin,extract,post)) return unknown();
  const written:string[]=[];
  const allowedIds=new Set<string>();
  for(const c of changes){
    if(!c || !Array.isArray(c.sourceEvidenceIds)||!c.sourceEvidenceIds.length||!c.sourceEvidenceIds.every((id:string)=>id===source[0].id)) return unknown();
    if(!["create","update","remove"].includes(c.action)) return unknown();
    if(c.action!=="remove" && (typeof c.content!=="string" || !normalized(c.content) || !["profile","log"].includes(c.kind))) return unknown();
    const nextId=c.action==="remove"?undefined:factId(c.content);
    if(c.action!=="create"){
      const old=factWitness(pre,c.id);
      if(!old.coherent || !old.markers.synthesized || old.markers.explicit || old.markers.tombstones ||
        !Array.isArray(model.currentMemories) || !model.currentMemories.some((m:any)=>m.id===c.id &&
          m.content===old.api[0].content && m.kind===old.api[0].kind)) return unknown();
      const after=factWitness(post,c.id);
      if(nextId!==c.id && (!absentFact(after) || after.markers.tombstones)) return unknown();
      allowedIds.add(c.id);
      if(c.action==="remove"){effects.push({action:"remove",id:c.id});continue}
      // A command and a fresh global timestamp alone do not prove an in-place update.
      if(nextId===c.id && equal(old.records,after.records) && equal(old.api,after.api)) return unknown();
    }
    const next = nextId!;
    const prior=factWitness(pre,next), after=factWitness(post,next);
    if(!after.coherent || after.markers.tombstones) return unknown();
    allowedIds.add(next);
    if(c.action==="create" && prior.coherent){
      if(!equal(prior,after) || normalized(prior.api[0].content).toLowerCase()!==normalized(c.content).toLowerCase()) return unknown();
      effects.push({action:"dedup",id:next});continue;
    }
    if((c.action==="create" || c.id!==next) && (!absentFact(prior)||prior.markers.tombstones)) return unknown();
    if(!after.markers.synthesized || after.markers.explicit || after.api[0].kind!==c.kind ||
      after.api[0].content!==normalized(c.content)) return unknown();
    if(c.action==="create" || c.id!==next) written.push(after.api[0].content);
    effects.push(c.action==="create"?{action:"insert",id:next}:{action:"update",id:next,previousId:c.id});
  }
  if(!scopeUnchangedExcept(pre,post,allowedIds)) return unknown("AMBIGUOUS");
  const mutated=effects.some(e=>e.action!=="dedup");
  if(!mutated && !sameFacts(pre,post)) return unknown();
  const token=drain.smokeToken;
  const explicit=rows.filter(r=>r.probe?.stage==="after-result").flatMap(r=>checkGroup(all.slice(0,all.indexOf(r)),r,begin))
    .some(e=>e.outcome==="EXPLICIT_TOOL_WRITE" && e.content && (!token||e.content.includes(token)) && actualFact(post,e.content));
  const sourceContains=token ? model.currentMemories.some((m:any)=>typeof m.content==="string"&&m.content.includes(token)) : undefined;
  return {maintenance:mutated?"AUTONOMOUS_INSERTED":"VERIFIED_DEDUP",persistence:explicit?"EXPLICIT_TOOL_WRITE":
    written.some(c=>(!token||c.includes(token))&&actualFact(post,c))?"AUTONOMOUS_INSERTED":null,effects,
    sourceEvidenceIds:[source[0].id],bot:drain.agent,sequence:drain.sequence,
    existingFactInExtractionInput:sourceContains===undefined?"UNKNOWN":sourceContains?"YES":"NO",
    missedExtraction:false,receipt:"native/v5-observation-"+drain.ordinal+".json"};
}

/** Re-evaluate scoped witnesses from immutable native samples, without consulting a model. */
export function verifyProkV5Evidence(rows: ProkV5EvidenceRow[]) {
  const facts: Record<number,ReturnType<typeof maintenance>>={};
  const history:ProkV5EvidenceRow[]=[];
  for(const r of rows){
    const s=r.snapshot, first=rows[0], prev=history.at(-1);
    must(r.ordinal===history.length+1 && r.agent===s.agent && r.device===s.device && first.run===r.run &&
      first.agent===r.agent && first.device===r.device && r.sequence>0 && r.sequence<=6, "OWNER_DRIFT");
    must(Number.isFinite(Date.parse(s.at)) && (!prev||Date.parse(prev.snapshot.at)<=Date.parse(s.at)), "SAMPLE_TIME");
    must(s.protectedDigest===first.snapshot.protectedDigest,"FOREIGN_SCOPE_CHANGED");
    must(s.host.containerId===first.snapshot.host.containerId && s.host.pid>0 && (!prev||r.kind==="restart" ||
      s.host.startedAt===prev.snapshot.host.startedAt && s.host.pid===prev.snapshot.host.pid),"HOST_CHANGED");
    for(const file of Object.values(s.own)){
      const data=Buffer.from(file.base64,"base64");
      must(file.bytes===data.length && file.sha256===sha(data) && file.ino>0,"FILE_WITNESS");
    }
    const begin=history.find(a=>a.kind==="begin"&&a.sequence===r.sequence);
    if(r.kind==="begin") must(!begin && r.sequence===history.filter(a=>a.kind==="begin").length+1,"EVENT_SEQUENCE");
    else must(begin && begin.eventText===r.eventText,"EVENT_OWNERSHIP");
    if(r.probe){
      const p=r.probe;
      must(r.kind==="probe" && p.sequence===r.sequence && p.run===r.run && p.agent===r.agent && p.eventText===r.eventText,"PROBE_OWNERSHIP");
      if(p.role==="main_chat" && ["after-result","before-release"].includes(p.stage)) checkGroup(history,r,begin!);
    }
    if(r.kind==="drain") facts[r.sequence]=maintenance(history,r);
    history.push(r);
  }
  return facts;
}

export function prokV5ProbeOutcomes(rows:ProkV5EvidenceRow[]) {
  const row=rows.at(-1), p=row?.probe;
  if(!row||!p) return [];
  if(p.role==="main_chat" && ["before-release","after-result"].includes(p.stage)){
    const begin=rows.find(r=>r.kind==="begin"&&r.sequence===row.sequence)!;
    return checkGroup(rows.slice(0,-1),row,begin);
  }
  if(p.role==="memory_extraction" && p.stage==="request"){
    const q=payload(p.messages), e=q.newEvidence??q.evidence;
    const delivered=rows.some(r=>r.kind==="drain-open"&&r.sequence===row.sequence);
    const matched=Array.isArray(e) && e.some((item:any)=>item.user===row.eventText);
    return [{outcome:delivered&&matched?"CURRENT_EVENT_SYNTHESIS":"OFF_WINDOW_SYNTHESIS",sourceEvidenceIds:Array.isArray(e)?e.map((a:any)=>a.id):[]}];
  }
  return [];
}
