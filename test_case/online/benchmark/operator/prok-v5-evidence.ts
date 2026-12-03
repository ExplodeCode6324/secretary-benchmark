import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat, sha } from "../io.ts";
import { assertNativeMemoryObservation, NATIVE_MEMORY_OBSERVER_CONTAINER_PATH, NATIVE_MEMORY_OBSERVER_SCHEMA,
  NATIVE_MEMORY_WRAPPER_CONTAINER_PATH, type NativeMemoryObservation } from "../prokbot/maintenance-receipt.ts";
import type { ProkObserverPin } from "./native-runtime.ts";
import { parseProkV5Json } from "./prok-v5-turns.ts";
import { checkProkGroup } from "./prok-v5-policy.ts";
import { prokV7Condition, prokV8Condition, prokV9Condition } from "./prok-zero-reasoning.ts";
import { classifyProkFeedback, isProkFeedbackResult, normalizeProkFeedbackMode, type ProkFeedbackMode, type ProkFeedbackAdmission } from "./prok-v8-feedback.ts";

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
  memoryObserver?: NativeMemoryObservation;
}
export interface ProkV5EvidenceRow {
  ordinal: number; run: string; agent: string; device: string; sequence: number; eventText: string;
  kind: "begin" | "probe" | "drain-open" | "drain" | "restart" | "restart-drain" | "delivered"; snapshot: ProkV5Snapshot;
  probe?: ProkV5ProbeInput; smokeToken?: string;
}
const must = (ok: unknown, reason: string): void => requireThat(ok, "PROKBOT_V5_" + reason);
type ObserverIdentity = Pick<NativeMemoryObservation, "bootId" | "pid" | "processStartedAt">;
type ObserverHeader = Pick<NativeMemoryObservation, "schema" | "readiness" | "digests"> & ObserverIdentity;
export const sameProkObserverBoot = (a: ObserverIdentity, b: ObserverIdentity) =>
  a.bootId === b.bootId && a.pid === b.pid && a.processStartedAt === b.processStartedAt;
export const sameProkHost = (a: ProkV5Snapshot["host"], b: ProkV5Snapshot["host"]) =>
  a.containerId === b.containerId && a.pid === b.pid && a.startedAt === b.startedAt;

function observerReady(value: ObserverHeader | undefined, host: ProkV5Snapshot["host"], pin: ProkObserverPin): value is ObserverHeader {
  if (!value || value.schema !== NATIVE_MEMORY_OBSERVER_SCHEMA || typeof value.bootId !== "string" || !value.bootId ||
      !Number.isSafeInteger(value.pid) || value.pid <= 0 || !host?.containerId || !Number.isSafeInteger(host.pid) || host.pid <= 0) return false;
  const started = Date.parse(value.processStartedAt), attached = Date.parse(value.readiness?.attachedAt ?? "");
  const d = value.digests;
  // The reader's pid is in the container namespace; host.pid is Docker's guest pid.
  return Number.isFinite(started) && started >= Date.parse(host.startedAt) - 2_000 && attached >= started &&
    value.readiness.attached === true && value.readiness.currentService === "observed" && !value.readiness.attachError &&
    Number.isSafeInteger(value.readiness.serviceGeneration) && value.readiness.serviceGeneration > 0 &&
    d?.wrapper?.path === NATIVE_MEMORY_WRAPPER_CONTAINER_PATH && d.wrapper.sha256 === pin.overlaySha256 && !d.wrapper.error &&
    d.observer?.path === NATIVE_MEMORY_OBSERVER_CONTAINER_PATH && d.observer.sha256 === pin.observerSha256 && !d.observer.error &&
    !!d.library?.path && d.library.sha256 === pin.librarySha256 && !d.library.error &&
    d.loadedWrapperSha256 === pin.overlaySha256 && d.loadedObserverSha256 === pin.observerSha256;
}

export function checkProkObserverReady(value: ObserverHeader | undefined, host: ProkV5Snapshot["host"], pin: ProkObserverPin): asserts value is ObserverHeader {
  requireThat(observerReady(value, host, pin), "PROKBOT_V6_MEMORY_OBSERVER_NOT_READY");
}

export const prokV6MaintenanceError = (state: string) => "PROKBOT_V6_MAINTENANCE_" + state;
export const isProkMaintenanceSuccess = (state: string) =>
  state === "AUTONOMOUS_INSERTED" || state === "VERIFIED_DEDUP" || state === "EMPTY_PROPOSAL_COMPLETED";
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
function checkGroup(rows: ProkV5EvidenceRow[], r: ProkV5EvidenceRow, begin: ProkV5EvidenceRow, feedback: ProkFeedbackMode, condition?: unknown) {
  const p = r.probe!;
  const owned = incoming(begin, r);
  if (p.incomingAddress !== undefined) must(p.incomingAddress === owned.id, "INCOMING_ADDRESS_MISMATCH");
  const before = p.stage === "after-result" ? rows.find(b => b.sequence === r.sequence && b.probe?.request === p.request && b.probe.stage === "before-release") : r;
  must(before && (p.stage !== "after-result" || equal(before.probe?.calls,p.calls)), "GROUP_BEFORE_MISSING");
  const states = [...rows.slice(rows.indexOf(before!)),r].map(a => a.snapshot);
  const invalid = feedback !== "none" && checkProkGroup(p.calls, p, condition === prokV9Condition ? condition : feedback === "v8" ? prokV8Condition : prokV7Condition) !== "SCOPED_EXECUTABLE";
  return p.calls.map(c => {
    const a = JSON.parse(c.argumentsJson), after = p.stage === "after-result", output = after ? resultFor(p,c) : "";
    if (invalid) {
      if (after) {
        must(isProkFeedbackResult(c, p.messages[p.resultStart! + 1]?.content, feedback), "NATIVE_VALIDATION_RESULT_DIFFERS");
        must(states.every(s => sameProkHost(before!.snapshot.host, s.host) && s.agent === before!.snapshot.agent &&
          s.protectedDigest === before!.snapshot.protectedDigest && equal(s.users, before!.snapshot.users) &&
          sameFacts(before!.snapshot, s)), "NATIVE_VALIDATION_EFFECT_CHANGED");
      }
      return { id:c.id, outcome:after?"NATIVE_VALIDATION_ERROR_OBSERVED":"NATIVE_VALIDATION_PENDING" };
    }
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
function strictMemoryJSON(text: string | undefined) {
  try { return text === undefined ? undefined : parseProkV5Json(text); } catch { return undefined; }
}
const refresh = (s: ProkV5Snapshot) => s.own[".dreaming/next-refresh-at"] ? Number(decoded(s.own[".dreaming/next-refresh-at"]).trim()) : undefined;
const offWindowGraceMs = 15_000;
const isEmptyProposal = (text: string | undefined) => {
  const parsed = strictMemoryJSON(text);
  return parsed && Object.hasOwn(parsed, "changes") && Array.isArray(parsed.changes) && parsed.changes.length === 0;
};

/** Startup can queue a clock-only review before the restart RPC returns. It has
 * no current evidence ID and is never credited to the event that owns the epoch. */
export function prokV6RestartQuiescence(rows: ProkV5EvidenceRow[], sequence: number, pin: ProkObserverPin) {
  const end = rows.at(-1), restart = rows.find(r => r.kind === "restart" && r.sequence === sequence);
  if (!end || !restart || end.sequence !== sequence || !["restart", "restart-drain"].includes(end.kind)) return;
  const before = restart.snapshot, after = end.snapshot, o = after.memoryObserver;
  if (!o?.pidAlive || o.readError || o.writeErrors !== 0 || !orderedReports(o) || !observerReady(o, after.host, pin) ||
      !before.memoryObserver || !sameProkObserverBoot(before.memoryObserver, o) || !sameProkHost(before.host, after.host)) return;
  const latestDrain = rows.findLast(r => r.kind === "drain" && r.sequence === sequence && r.ordinal < restart.ordinal);
  if (!latestDrain || Object.keys(after.own).some(rel => rel.startsWith(".dreaming/evidence/"))) return;
  const requests = rows.filter(r => r.ordinal > latestDrain.ordinal && r.probe?.role === "memory_extraction" && r.probe.stage === "request");
  const next = refresh(before), now = Date.parse(after.at);
  if (!requests.length && (!before.api.length || Number.isSafeInteger(next) && next! > now))
    return { ordinal: end.ordinal, clockReview: null };
  if (requests.length !== 1 || requests[0].ordinal <= restart.ordinal) return;
  const req = requests[0], p = req.probe!, q = payload(p.messages);
  if (!Array.isArray(q.newEvidence) || q.newEvidence.length !== 0 || !Array.isArray(q.currentMemories) || !q.currentMemories.length ||
      typeof q.today !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(q.today)) return;
  const release = rows.filter(r => r.probe?.request === p.request && r.probe.stage === "before-release");
  const settled = rows.filter(r => r.probe?.request === p.request && r.probe.stage === "settled");
  if (release.length !== 1 || settled.length !== 1 || req.ordinal >= release[0].ordinal || release[0].ordinal >= settled[0].ordinal ||
      release[0].probe!.modelText !== settled[0].probe!.modelText || !isEmptyProposal(settled[0].probe!.modelText) ||
      Date.parse(settled[0].snapshot.at) + offWindowGraceMs >= now || !sameFacts(before, after)) return;
  const afterRefresh = refresh(after), prior = req.snapshot.memoryObserver;
  if (!prior || !sameProkObserverBoot(prior, o) || prior.readError || !orderedReports(prior) ||
      !Number.isSafeInteger(afterRefresh) || afterRefresh! <= now || afterRefresh === next) return;
  const reports = o.records.filter(r => r.ordinal > (prior.records.at(-1)?.ordinal ?? 0) &&
    r.binding === "invocation" && (r.invocation ?? 0) > 0 && r.bot === restart.agent && r.generation === o.readiness.serviceGeneration &&
    r.finishObserved && r.finishCount === 1 && r.forwarded && r.outcome === "no-work" && r.evidenceIds.length === 0 &&
    r.evidenceCount === 0 && r.inputMemoryCount === q.currentMemories.length && r.changeCount === 0);
  if (reports.length === 1) return { ordinal: end.ordinal, clockReview: { request: p.request, bootId: o.bootId, ordinal: reports[0].ordinal } };
}

function hasCurrentApply(begin:ProkV5EvidenceRow, extraction:ProkV5EvidenceRow, post:ProkV5Snapshot) {
  const nextRefresh=refresh(post);
  if(nextRefresh===undefined || !Number.isSafeInteger(nextRefresh) || refresh(extraction.snapshot)===nextRefresh) return false;
  const started=nextRefresh-86_400_000;
  return started>=Date.parse(begin.snapshot.at) && started<=Date.parse(extraction.snapshot.at);
}

// Stock Host can still be applying an approved verifier after its HTTP response finishes.
export function prokV5DrainTerminal(rows:ProkV5EvidenceRow[],sequence:number, observed = false) {
  let approved=false, awaitingReport=false;
  for(const row of rows){
    const p=row.probe;
    if(row.sequence!==sequence || p?.role!=="memory_extraction" || p.stage!=="settled") continue;
    const input=payload(p.messages), output=p.modelText && prokV5MemoryJSON(p.modelText);
    if(Array.isArray(input.proposedChanges)){
      if(equal(output,{approved:true})) approved=true;
      else if(!observed || strictMemoryJSON(p.modelText)?.approved === false) return "NO_APPLY";
      else awaitingReport=true;
    } else if(Array.isArray(input.newEvidence)) {
      if(observed) awaitingReport=true;
      else if(!Array.isArray(output?.changes) || !output.changes.length) return "NO_APPLY";
    }
  }
  return approved ? "APPROVED" : awaitingReport ? "AWAITING_REPORT" : "PENDING";
}

export async function prokV5DrainDisposition<T extends {maintenance:string}>(
  rows:ProkV5EvidenceRow[], sequence:number, sample:()=>Promise<T|undefined>, hostIdle:boolean, observed = false,
):Promise<T|undefined> {
  const terminal=prokV5DrainTerminal(rows,sequence,observed);
  if(terminal==="PENDING" || !observed && terminal==="APPROVED" && !hostIdle) return;
  const mechanism=await sample();
  if(observed && mechanism?.maintenance === "NATIVE_FAILED") throw Error(prokV6MaintenanceError("NATIVE_FAILED"));
  if(mechanism && isProkMaintenanceSuccess(mechanism.maintenance))
    return terminal === "APPROVED" && !hostIdle ? undefined : mechanism;
  const begin=rows.find(r=>r.sequence===sequence && r.kind==="begin");
  const post=rows.findLast(r=>r.sequence===sequence && r.kind==="drain");
  const applied=begin && post && rows.some(r=>r.sequence===sequence && r.probe?.role==="memory_extraction" &&
    r.probe.stage==="request" && Array.isArray(payload(r.probe.messages).newEvidence) &&
    hasCurrentApply(begin,r,post.snapshot));
  if(terminal==="NO_APPLY" || mechanism?.maintenance==="AMBIGUOUS" || applied && (!observed || terminal === "APPROVED" && hostIdle)) {
    const outcome = mechanism?.maintenance ?? "UNKNOWN";
    throw Error(observed ? prokV6MaintenanceError(outcome) : "PROKBOT_V5_MAINTENANCE_" + outcome);
  }
  // The HTTP verifier has settled, but the owned store has not yet acknowledged
  // this application. The caller keeps its existing deadline and reports UNKNOWN on expiry.
}
const nativeFailure = (outcome: string) => ["failed", "invalid-output", "rejected"].includes(outcome);
function orderedReports(o: NativeMemoryObservation) {
  return o.records.every((r, i) => r.bootId === o.bootId && r.ordinal > (o.records[i - 1]?.ordinal ?? 0));
}

function boundEventReports(begin: ProkV5EvidenceRow, request: ProkV5EvidenceRow, drain: ProkV5EvidenceRow, id: string, pin: ProkObserverPin) {
  const post = drain.snapshot, current = post.memoryObserver, first = begin.snapshot.memoryObserver, atRequest = request.snapshot.memoryObserver;
  const lastBefore = atRequest && !atRequest.readError && orderedReports(atRequest) ? atRequest : first;
  if (!current || !first || !lastBefore || current.readError || !current.pidAlive || !orderedReports(current) ||
      !observerReady(current, post.host, pin) || !sameProkObserverBoot(first, current) || !sameProkObserverBoot(lastBefore, current) ||
      !sameProkHost(begin.snapshot.host, post.host) || !sameProkHost(request.snapshot.host, post.host)) return [];
  return current.records.filter(r => r.ordinal > (lastBefore.records.at(-1)?.ordinal ?? 0) &&
    r.binding === "invocation" && (r.invocation ?? 0) > 0 && r.generation === current.readiness.serviceGeneration &&
    r.bot === drain.agent && r.finishObserved && r.finishCount > 0 && equal(r.evidenceIds, [id]) &&
    (nativeFailure(r.outcome) || r.forwarded && ["no-work", "committed"].includes(r.outcome)));
}

function maintenance(all: ProkV5EvidenceRow[], drain: ProkV5EvidenceRow, pin: ProkObserverPin | undefined, feedback: ProkFeedbackMode, condition?: unknown) {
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
    const end=terminal?Date.parse(terminal.snapshot.at)+offWindowGraceMs:Infinity;
    if(Date.parse(off.snapshot.at)<=Date.parse(drain.snapshot.at) && end>=Date.parse(begin.snapshot.at)) return unknown("AMBIGUOUS");
  }
  const sourceFor = (extract: ProkV5EvidenceRow) => {
    const model = payload(extract.probe!.messages), source = model.newEvidence;
    const id = source[0]?.id;
    if (source.length !== 1 || !Array.isArray(model.currentMemories) || !Number.isSafeInteger(source[0]?.occurredAt) ||
        source[0].user !== begin.eventText || !/^[0-9a-f-]{36}$/.test(id) ||
        source[0].occurredAt < Date.parse(begin.snapshot.at) || source[0].occurredAt > Date.parse(extract.snapshot.at) ||
        (pin && (typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)))) return;
    return { model, source, id: id as string };
  };
  const factIn = (model: any) => !drain.smokeToken ? "UNKNOWN" : model.currentMemories.some((m: any) =>
    typeof m?.content === "string" && m.content.includes(drain.smokeToken)) ? "YES" : "NO";
  const explicit = () => rows.filter(r=>r.probe?.stage==="after-result").flatMap(r=>checkGroup(all.slice(0,all.indexOf(r)),r,begin,feedback,condition))
    .some(e=>e.outcome==="EXPLICIT_TOOL_WRITE" && e.content && (!drain.smokeToken||e.content.includes(drain.smokeToken)) && actualFact(drain.snapshot,e.content));
  const rejected = (source: any[]) => verification.some(v => equal(payload(v.probe!.messages).evidence, source) &&
    rows.some(r => r.probe?.request === v.probe!.request && r.probe.stage === "settled" && strictMemoryJSON(r.probe.modelText)?.approved === false));
  if (pin) {
    // The Host can retry the same native source within one invocation. The
    // terminal report does not name an HTTP attempt: retain all matching wires.
    const bound = extraction.flatMap(r => {
      const input = sourceFor(r);
      return input ? boundEventReports(begin, r, drain, input.id, pin).map(receipt => ({ receipt, input, request: r.probe!.request })) : [];
    });
    const terminal = new Set(bound.map(b => b.receipt.ordinal));
    if (terminal.size > 1) return unknown("AMBIGUOUS");
    const match = bound[0];
    if (match && nativeFailure(match.receipt.outcome) && !(match.receipt.outcome === "rejected" && rejected(match.input.source))) {
      const { receipt, input, request } = match;
      const inputFacts = new Set(bound.map(b => factIn(b.input.model)));
      return {...unknown("NATIVE_FAILED"), persistence:explicit()?"EXPLICIT_TOOL_WRITE":null, sourceEvidenceIds:[input.id],
        existingFactInExtractionInput:inputFacts.size === 1 ? factIn(input.model) : "UNKNOWN",
        nativeReport:{bootId:receipt.bootId, ordinal:receipt.ordinal, outcome:receipt.outcome, request,
          ...(bound.length > 1 ? {attemptRequests:bound.map(b => b.request)} : {})}};
    }
  }
  if(extraction.length!==1) return unknown();
  const extract=extraction[0], input=sourceFor(extract);
  if(!input) return unknown();
  const { model, source, id } = input;
  const proposals=rows.filter(r=>r.probe?.request===extract.probe!.request && r.probe.stage==="before-release");
  const pre=extract.snapshot, post=drain.snapshot, token=drain.smokeToken;
  if (pin) {
    if (rejected(source)) return unknown();
    const current = post.memoryObserver;
    const receipt = boundEventReports(begin, extract, drain, id, pin)[0];
    if (current && receipt) {
      const nativeReport = { bootId: receipt.bootId, ordinal: receipt.ordinal, outcome: receipt.outcome, request: extract.probe!.request };
      const settled = rows.filter(r => r.probe?.request === extract.probe!.request && r.probe.stage === "settled");
      const proposal = proposals.length === 1 ? proposals[0].probe!.modelText : undefined;
      const delivered = settled.length === 1 && proposals.length === 1 && extract.ordinal < proposals[0].ordinal &&
        proposals[0].ordinal < settled[0].ordinal && settled[0].probe!.modelText === proposal;
      if (receipt.outcome === "no-work" && receipt.forwarded && receipt.finishCount === 1 && current.writeErrors === 0 &&
          receipt.evidenceCount === 1 && receipt.inputMemoryCount === model.currentMemories.length && receipt.changeCount === 0 &&
          requests.length === 1 && !verification.length && delivered && isEmptyProposal(proposal) && sameFacts(pre, post)) {
        const fact = factIn(model);
        return {...unknown("EMPTY_PROPOSAL_COMPLETED"), persistence: explicit()?"EXPLICIT_TOOL_WRITE":null,
          sourceEvidenceIds:[id], existingFactInExtractionInput:fact, missedExtraction:fact === "NO", nativeReport};
      }
    }
  }
  if(proposals.length!==1 || !proposals[0].probe?.modelText) return unknown();
  const changes=prokV5MemoryJSON(proposals[0].probe.modelText)?.changes;
  if(!Array.isArray(changes)||!changes.length || verification.length!==1) return unknown();
  const v=verification[0], vinput=payload(v.probe!.messages);
  const expectedChanges=changes.map((c:any)=>c && typeof c.content==="string"?{...c,content:normalized(c.content)}:c);
  if(!equal(vinput.evidence,source)||!equal(vinput.currentMemories,model.currentMemories)||!equal(vinput.proposedChanges,expectedChanges)) return unknown();
  const releases=rows.filter(r=>r.probe?.request===v.probe!.request && r.probe.stage==="before-release");
  if(releases.length!==1 || !releases[0].probe?.modelText || !equal(prokV5MemoryJSON(releases[0].probe.modelText),{approved:true})) return unknown();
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
  return {maintenance:mutated?"AUTONOMOUS_INSERTED":"VERIFIED_DEDUP",persistence:explicit()?"EXPLICIT_TOOL_WRITE":
    written.some(c=>(!token||c.includes(token))&&actualFact(post,c))?"AUTONOMOUS_INSERTED":null,effects,
    sourceEvidenceIds:[source[0].id],bot:drain.agent,sequence:drain.sequence,
    existingFactInExtractionInput:factIn(model),
    missedExtraction:false,receipt:"native/v5-observation-"+drain.ordinal+".json"};
}

/** Re-evaluate scoped witnesses from immutable native samples, without consulting a model. */
export function verifyProkV5Evidence(rows: ProkV5EvidenceRow[], pin?: ProkObserverPin, feedbackInput: boolean | ProkFeedbackMode = false, condition?: unknown) {
  const feedback = normalizeProkFeedbackMode(feedbackInput);
  const facts: Record<number,ReturnType<typeof maintenance>>={};
  const history:ProkV5EvidenceRow[]=[];
  const boots = new Set<string>();
  let boot: ObserverIdentity | undefined, lastReadable: NativeMemoryObservation | undefined;
  for(const r of rows){
    const s=r.snapshot, first=rows[0], prev=history.at(-1);
    must(r.ordinal===history.length+1 && r.agent===s.agent && r.device===s.device && first.run===r.run &&
      first.agent===r.agent && first.device===r.device && r.sequence>0 && r.sequence<=6, "OWNER_DRIFT");
    must(Number.isFinite(Date.parse(s.at)) && (!prev||Date.parse(prev.snapshot.at)<=Date.parse(s.at)), "SAMPLE_TIME");
    must(s.protectedDigest===first.snapshot.protectedDigest,"FOREIGN_SCOPE_CHANGED");
    must(s.host.containerId===first.snapshot.host.containerId && s.host.pid>0 && (!prev||r.kind==="restart" ||
      s.host.startedAt===prev.snapshot.host.startedAt && s.host.pid===prev.snapshot.host.pid),"HOST_CHANGED");
    if (pin) {
      const o = s.memoryObserver;
      if (o !== undefined) assertNativeMemoryObservation(o);
      if (r.kind === "begin" || r.kind === "restart") {
        checkProkObserverReady(o, s.host, pin);
        requireThat(o?.pidAlive && Date.parse(o.processStartedAt) <= Date.parse(s.at) + 2_000,
          "PROKBOT_V6_MEMORY_OBSERVER_NOT_READY");
        if (r.kind === "restart")
          requireThat(prev && prev.snapshot.host.startedAt !== s.host.startedAt && !boots.has(o.bootId), "PROKBOT_V6_OBSERVER_RESTART");
        if (!boot || r.kind === "restart") {
          boot = o;
          boots.add(o.bootId);
          lastReadable = undefined;
        }
      }
      if (o) {
        requireThat(boot && sameProkObserverBoot(boot, o), "PROKBOT_V6_OBSERVER_BOOT_CHANGED");
        if (!o.readError && orderedReports(o)) {
          requireThat(!lastReadable || (o.readiness.serviceGeneration >= lastReadable.readiness.serviceGeneration &&
            o.writeErrors >= lastReadable.writeErrors && equal(lastReadable.records, o.records.slice(0, lastReadable.records.length))),
            "PROKBOT_V6_OBSERVER_HISTORY_CHANGED");
          lastReadable = o;
        }
      }
    }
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
      if(p.role==="main_chat" && ["after-result","before-release"].includes(p.stage)) checkGroup(history,r,begin!,feedback,condition);
    }
    if(r.kind==="drain") facts[r.sequence]=maintenance(history,r,pin,feedback,condition);
    history.push(r);
  }
  return facts;
}

export function prokV5ProbeOutcomes(rows:ProkV5EvidenceRow[], feedbackInput: boolean | ProkFeedbackMode = false, condition?: unknown) {
  const feedback = normalizeProkFeedbackMode(feedbackInput);
  const row=rows.at(-1), p=row?.probe;
  if(!row||!p) return [];
  if(p.role==="main_chat" && ["before-release","after-result"].includes(p.stage)){
    const begin=rows.find(r=>r.kind==="begin"&&r.sequence===row.sequence)!;
    return checkGroup(rows.slice(0,-1),row,begin,feedback,condition);
  }
  if(p.role==="memory_extraction" && p.stage==="request"){
    const q=payload(p.messages), e=q.newEvidence??q.evidence;
    const delivered=rows.some(r=>r.kind==="drain-open"&&r.sequence===row.sequence);
    const matched=Array.isArray(e) && e.some((item:any)=>item.user===row.eventText);
    return [{outcome:delivered&&matched?"CURRENT_EVENT_SYNTHESIS":"OFF_WINDOW_SYNTHESIS",sourceEvidenceIds:Array.isArray(e)?e.map((a:any)=>a.id):[]}];
  }
  return [];
}

export type ProkFeedbackSummary = {
  admitted: number; observed: number; unobserved: number;
  calls: Array<{
    request: string; callId: string; sequence: number; role: string;
    admission: ProkFeedbackAdmission;
    outcome: "NATIVE_VALIDATION_PENDING" | "NATIVE_VALIDATION_ERROR_OBSERVED";
    argumentsSha256: string; resultSha256: string | null;
  }>;
};

/** Derive separately from maintenance/delivery credit; callers validate the full archive first. */
export function prokFeedbackSummary(rows: ProkV5EvidenceRow[], mode: "v7" | "v8"): ProkFeedbackSummary {
  requireThat(mode === "v7" || mode === "v8", "PROKBOT_FEEDBACK_MODE_INVALID");
  const calls: ProkFeedbackSummary["calls"] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const p = row.probe;
    if (p?.role !== "main_chat" || p.stage !== "before-release" || p.calls.length !== 1) continue;
    const admission = classifyProkFeedback(p.calls[0], mode);
    if (!admission) continue;
    must(!seen.has(p.request), "NATIVE_VALIDATION_DUPLICATE_ADMISSION");
    seen.add(p.request);
    checkProkGroup(p.calls, p, mode === "v8" ? prokV8Condition : prokV7Condition);
    const observed = rows.filter(r => r.probe?.stage === "after-result" && r.probe.request === p.request);
    must(observed.length <= 1, "NATIVE_VALIDATION_DUPLICATE_RESULT");
    const after = observed[0], result = after?.probe;
    if (after) {
      must(after.ordinal > row.ordinal && after.sequence === row.sequence && after.run === row.run &&
        after.agent === row.agent && result?.role === p.role, "NATIVE_VALIDATION_RESULT_OWNER");
      const begin = rows.find(r => r.kind === "begin" && r.sequence === row.sequence);
      must(begin, "NATIVE_VALIDATION_BEGIN_MISSING");
      checkGroup(rows.filter(r => r.ordinal < after.ordinal), after, begin!, mode);
    }
    calls.push({ request:p.request, callId:p.calls[0].id, sequence:p.sequence, role:p.role,
      admission, outcome:after?"NATIVE_VALIDATION_ERROR_OBSERVED":"NATIVE_VALIDATION_PENDING",
      argumentsSha256:sha(p.calls[0].argumentsJson), resultSha256:result ? sha(result.messages[result.resultStart! + 1].content) : null });
  }
  const observed = calls.filter(c => c.outcome === "NATIVE_VALIDATION_ERROR_OBSERVED").length;
  return { admitted:calls.length, observed, unobserved:calls.length-observed, calls };
}

/** Historical wrapper retains its original shape and missing-type-only classification. */
export type ProkV7FeedbackSummary = Omit<ProkFeedbackSummary, "calls"> & { calls: Array<
  Omit<ProkFeedbackSummary["calls"][number], "admission"> & { admission: "NATIVE_INVALID_SEND_MISSING_TYPE" }
> };
export function prokV7FeedbackSummary(rows: ProkV5EvidenceRow[]): ProkV7FeedbackSummary {
  return prokFeedbackSummary(rows, "v7") as ProkV7FeedbackSummary;
}
