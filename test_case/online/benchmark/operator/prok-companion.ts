import { prokV9Condition } from "./prok-zero-reasoning.ts";
import policy from "./prok-v9-shell.json" with { type:"json" };
import { parseProkV9Shell, assertProkV9ExecutionReceipt, collectProkV9ShellResults, classifyProkV9ShellResult, assertProkV9Lifecycle } from "./prok-v9-shell.ts";
import { normalizeProkFeedbackMode, type ProkFeedbackMode } from "./prok-v8-feedback.ts";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { prokZeroSettings } from "./prok-zero-reasoning.ts";
import { requireThat, sha } from "../io.ts";
import { ProkBotRuntimeSession, cleanupProkBotProject, inspectProkBotResources, type ProkBotStartReceipt } from "../prokbot/runtime.ts";
import { resolveProkBotExecutor } from "../prokbot/guest.ts";
import type { ProkBotRuntimeVerification } from "../prokbot/install.ts";
import { assertNativeMemoryObservation } from "../prokbot/maintenance-receipt.ts";
import { PROKBOT_NATIVE_MEMORY_TIMERS } from "../prokbot/pin.ts";
import { openSeal, seal } from "./files.ts";
import { isolatedLima, reverseBroker } from "./prok-tunnel.ts";
import type { deepSeekGateway } from "./deepseek.ts";
import type { Observation, TargetEvent, TargetIdentity } from "./comparison.ts";
import { checkProkObserverReady, prokV5DrainDisposition, prokV5DrainTerminal, prokV5ProbeOutcomes, prokV6MaintenanceError, prokV6RestartQuiescence,
  sameProkHost, sameProkObserverBoot, verifyProkV5Evidence, type ProkV5EvidenceRow, type ProkV5ProbeInput } from "./prok-v5-evidence.ts";
import type { ProkObserverPin } from "./native-runtime.ts";

const stamp = () => new Date().toISOString();
type Broker = Awaited<ReturnType<typeof deepSeekGateway>>;
const cursor = (sse: Record<string, any>) => sse.lastEventId ? `id-${sha(sse.lastEventId)}` : "server-id-unobserved";
function identify(start: ProkBotStartReceipt, host: Record<string, any>, sse: Record<string, any>): TargetIdentity {
  requireThat(host.pid > 0 && host.startedAt && start.bot.agentId && start.device.deviceId, "ProkBot identity fields missing");
  return { process: `host-${sha(JSON.stringify([host.containerId, host.pid, host.startedAt]))}`, session: start.device.deviceId,
    store: `store-${start.project}`, conversation: start.bot.agentId, cursor: cursor(sse) };
}
const noResources = (cleanup: any) => cleanup && ["remainingContainers", "remainingNetworks", "remainingVolumes"]
  .every((k) => Array.isArray(cleanup[k]) && cleanup[k].length === 0);
const ownershipFile = (root: string) => path.join(root, "native", "guest-ownership.json");
const stopFile = (root: string) => path.join(root, "native", "guest-stop.json");

// The restart occupies one capture slot from before its RPC through readiness
// sealing. A request from the new Host joins behind that slot, not ahead of it.
export function prokNativeSampleQueue() {
  let tail = Promise.resolve();
  return <T>(capture: () => Promise<T>) => {
    const work = tail.then(capture);
    tail = work.then(() => undefined);
    void tail.catch(() => {});
    return work;
  };
}

export function recoverProkCompanion(root: string) {
  if (!fs.existsSync(ownershipFile(root)) || fs.existsSync(stopFile(root))) return;
  const owner = openSeal(ownershipFile(root));
  const executor = resolveProkBotExecutor();
  const vm = isolatedLima(executor);
  requireThat(owner.vm === vm.name && owner.project === "prokb-d-" + path.basename(root).replaceAll("-", ""), "ProkBot recovery identity mismatch");
  const result = cleanupProkBotProject(executor, { project: owner.project, ownerToken: owner.owner });
  requireThat([result.failed, result.skippedActive, result.skippedRetained, result.skippedForeign]
    .every((g) => Object.values(g).every((entries) => entries.length === 0)),
    "ProkBot recovery could not verify owned guest stopped");
  seal(stopFile(root), { recovered: true, at: stamp(), result });
}

// Verify only results correlated by the shared collector; never infer an outcome from unrelated history.
export function assertProkV9CompanionResults(state: any, admissions: any[], matches: ReturnType<typeof collectProkV9ShellResults>, policy: any, project: string) {
  requireThat(!matches.ambiguous,"PROKBOT_V9_RESULT_PARENT_AMBIGUOUS");
  for(const admission of admissions) {
    const referenced=matches.parents.includes(admission.binding.parentRequest);
    if(!referenced)continue;
    const rows=matches.results.filter(r=>r.parentRequest===admission.binding.parentRequest);
    requireThat(rows.length>0&&rows.every(r=>r.callId===admission.binding.callId),"PROKBOT_V9_RESULT_PARENT_BINDING");
    const executed=rows.map(r=>classifyProkV9ShellResult(r.content).executed);
    requireThat(executed.every(value=>value===executed[0]),"PROKBOT_V9_RESULT_EXECUTION_CONFLICT");
    const receipt=state.receipts.find((r:any)=>r.bindingSha256===admission.bindingSha256);
    const context=state.contexts.find((c:any)=>c.bindingSha256===admission.bindingSha256);
    if(!executed[0]) {
      requireThat(!receipt&&!context,"PROKBOT_V9_UNEXECUTED_RESULT_EVIDENCE");
      continue;
    }
    requireThat(admission.approved,"PROKBOT_V9_UNAPPROVED_RESULT");
    requireThat(receipt?.verdict==="ALLOW" && JSON.stringify(receipt.binding)===JSON.stringify(admission.binding),"PROKBOT_V9_POSITIVE_RECEIPT_MISSING");
    assertProkV9ExecutionReceipt(receipt,context,admission,policy);
    requireThat(context.evidence.hostDataVolume===project+"_host-data","PROKBOT_V9_VOLUME_BINDING");
  }
}

export async function prokCompanion({ root, broker, runtime, smokeToken, multitaskOff = false, verifiedContext, v5 = false, memoryObserver, shellGuard, feedback: feedbackInput = false, signal }: {
  root: string; broker: Broker; runtime: ProkBotRuntimeVerification; smokeToken?: string; multitaskOff?: boolean; verifiedContext?: ReturnType<typeof prokZeroSettings>; v5?: boolean; memoryObserver?: ProkObserverPin; shellGuard?: any; feedback?: boolean | ProkFeedbackMode; signal: AbortSignal;
}) {
  const feedback = normalizeProkFeedbackMode(feedbackInput);
  requireThat(!memoryObserver || v5, "ProkBot observer requires a native batch condition");
  requireThat(feedback === "none" || (v5 && memoryObserver), "ProkBot feedback requires observed native batch condition");
  const executor = resolveProkBotExecutor();
  const vm = isolatedLima(executor);
  const token = randomUUID();
  const cap = broker.roles.native;
  const events: Observation[] = [];
  const project = "prokb-d-" + path.basename(root).replaceAll("-", "");
  const owner = randomUUID().replaceAll("-", "");
  const session = new ProkBotRuntimeSession(executor);
  let tunnel: Awaited<ReturnType<typeof reverseBroker>> | undefined;
  let start: ProkBotStartReceipt | undefined, started = false, reopened = false;
  let last: Awaited<ReturnType<typeof session.deliver>> | undefined;
  let drained: { sequence: number; evidence: any } | undefined;
  let cleanup: Promise<any> | undefined, busy: Promise<any> | undefined, failed = false;
  const nativeRows:ProkV5EvidenceRow[]=[];
  let activeEvent:TargetEvent|undefined;
  const enqueueSample = prokNativeSampleQueue();
  type Snapshot = ProkV5EvidenceRow["snapshot"];
  let activeObserver: { host: Snapshot["host"]; header: NonNullable<ProkBotStartReceipt["memoryObserver"]> } | undefined;
  function checkObservedSnapshot(snapshot: Snapshot, host: Snapshot["host"], header: ProkBotStartReceipt["memoryObserver"]) {
    if (!memoryObserver) return;
    const o = snapshot.memoryObserver;
    checkProkObserverReady(header, host, memoryObserver);
    assertNativeMemoryObservation(o);
    checkProkObserverReady(o, snapshot.host, memoryObserver);
    requireThat(o.pidAlive && sameProkHost(host, snapshot.host) && sameProkObserverBoot(header, o) &&
      Date.parse(o.processStartedAt) <= Date.parse(snapshot.at) + 2_000,
      "PROKBOT_V6_MEMORY_OBSERVER_NOT_READY");
    activeObserver = { host, header };
  }
  async function sample(kind:ProkV5EvidenceRow["kind"], probe?:ProkV5ProbeInput,
    transition?: () => Promise<(snapshot: Snapshot) => void>){
    const run=path.basename(root), event=activeEvent, receipt=start;
    requireThat(receipt && event,"PROKBOT_V5_EVENT_NOT_BOUND");
    return enqueueSample(async()=>{
      const checkTransition = await transition?.();
      const snapshot=await session.operatorEvidence();
      const row:ProkV5EvidenceRow={ordinal:nativeRows.length+1,run,agent:receipt.bot.agentId,device:receipt.device.deviceId,
        sequence:event.sequence,eventText:event.text,kind,snapshot,...(probe?{probe}:{}),...(smokeToken?{smokeToken}:{})};
      seal(path.join(root,"native","v5-observation-"+row.ordinal+".json"),row);
      nativeRows.push(row);
      checkTransition?.(snapshot);
      if (activeObserver && kind === "begin") checkObservedSnapshot(snapshot, activeObserver.host, activeObserver.header);
      return { row, mechanism: verifyProkV5Evidence(nativeRows,memoryObserver,feedback,shellGuard?prokV9Condition:undefined)[row.sequence] };
    });
  }
  const shutdown = () => cleanup ??= (async () => {
    try {
      if (!started) return { stopped: true, evidence: { resourcesAllocated: false } };
      if (!start) {
        recoverProkCompanion(root);
        return { stopped: true, evidence: openSeal(stopFile(root)) };
      }
      const s = await session.stop(shellGuard?{guarded:true}:{});
      if(shellGuard)seal(path.join(root,"native","v9-shell-closure.json"),(s as any).shellGuardClosure);
      const inventory = inspectProkBotResources(executor, { project });
      requireThat(noResources(s.cleanup) && s.runDirRemoved && !inventory.containers.length && !inventory.networks.length && !inventory.volumes.length,
        "ProkBot stop lacks verified owned resource removal");
      const result = { stopped: true, evidence: { stop: s, inventory, at: stamp(), project } };
      seal(stopFile(root), result);
      if(shellGuard)assertProkV9Lifecycle((s as any).shellGuardClosure,policy,true);
      return result;
    } finally { await tunnel?.close(); }
  })();
  async function handle(command: string, data: any) {
    if (command === "stop") return shutdown();
    requireThat(!failed && !cleanup, "ProkBot companion failed closed");
    signal.throwIfAborted();
    if (command === "start") {
      requireThat(!started, "ProkBot companion already used");
      const base = new URL(cap.baseUrl);
      tunnel = await reverseBroker(vm, Number(base.port), signal);
      seal(ownershipFile(root), { vm: vm.name, project, owner, at: stamp() });
      started = true;
      start = await session.start({ project, operatorOwner: owner, ...(multitaskOff ? { disableMultitask: true } : {}), preVerifiedRuntime: runtime,
        ...(memoryObserver ? { observeMemoryCompletion: true } : {}),
        ...(shellGuard ? {guardMemoryShell:true} : {}),
        ...verifiedContext,
        brokerMode: "external", externalBrokerCapability: cap.token,
        ...(broker.workModel ? { model: broker.workModel.id } : {}),
        externalBrokerUrl: `http://127.0.0.1:${tunnel.guestPort}${base.pathname}`, startupTimeoutSec: 90 });
      requireThat(start.project === project && start.ownerToken === owner && start.device.connected && tunnel.alive() &&
        start.routeMetadata.externalForwardedViaInternalGateway && start.isolation.boxReadOnlyMemoryEnforced &&
        start.isolation.boxNoHostSecretsOrDockerSocket && start.isolation.boxInternetBlocked && start.isolation.boxBrokerBlocked &&
        start.isolation.hostInternetBlocked && start.isolation.verifiedSubpaths.length === 5, "ProkBot native isolation proof failed");
      if (multitaskOff) requireThat(start.operatorSettings?.sandMultitask === "0", "ProkBot native multitask gate was not disabled");
      if (verifiedContext) requireThat(start.operatorSettings?.contextWindowTokens === verifiedContext.contextWindowTokens &&
        start.operatorSettings.summaryThresholdTokens === verifiedContext.summaryThresholdTokens, "ProkBot native context/summary readback mismatch");
      if (memoryObserver) checkObservedSnapshot(await session.operatorEvidence(), start.hostContainer, start.memoryObserver);
      if(shellGuard) {
        const readiness=await session.shellGuard();
        requireThat(readiness.ready && !readiness.sealed && readiness.guardSourceSha256===shellGuard.guardSourceSha256 && readiness.wrapperSha256===shellGuard.overlaySha256,"PROKBOT_V9_GUARD_READINESS");
        seal(path.join(root,"native","v9-shell-readiness.json"),readiness);
        let ordinal=0;
        const admissions=new Map<string,any>();
        const record=async(action:string,payload:any={})=>{
          const observation=await session.shellGuard(action,payload);
          seal(path.join(root,"native",`v9-shell-observation-${++ordinal}.json`),{ordinal,action,payload,observation});
          requireThat(observation.ready&&!observation.sealed && observation.guardSourceSha256===shellGuard.guardSourceSha256,"PROKBOT_V9_GUARD_SEALED");
          assertProkV9Lifecycle(observation,policy);
          return observation;
        };
        broker.bindProkV9Guard(async(stage,data)=>{
          if(stage==="admit") {
            const callIndex=data.calls.findIndex((c:any)=>c.name==="Shell"),call=data.calls[callIndex],args=JSON.parse(call.argumentsJson);
            const state=await record("read");
            const binding={run:path.basename(root),bootId:state.bootId,processStartTicks:state.processStartTicks,agent:start!.bot.agentId,
              sequence:data.sequence,parentRequest:data.request,callId:call.id,callIndex,argumentsSha256:sha(call.argumentsJson),commandSha256:sha(args.command),guardSourceSha256:state.guardSourceSha256};
            const admission={calls:data.calls,binding,bindingSha256:sha(JSON.stringify(binding)),argumentsJson:call.argumentsJson,command:args.command,parsed:parseProkV9Shell(args.command,start!.bot.agentId)};
            await record("admit",admission);admissions.set(data.request,admission);return admission.bindingSha256;
          }
          if(stage==="approve") {
            const admission=admissions.get(data.action.request);requireThat(admission && admission.binding.callId===data.action.callId,"PROKBOT_V9_APPROVAL_BINDING");
            await record("approve",{bindingSha256:admission.bindingSha256,verdict:"ALLOW",reviewRequest:data.reviewRequest});admission.approved=true;return;
          }
          const matchedResults=collectProkV9ShellResults(data.messages,[...admissions.values()],data.turnReceipts??[]);
          const resultBindings={parents:matchedResults.parents,ambiguous:matchedResults.ambiguous};
          const reviewParent=data.review?data.action?.request:undefined;
          const state=await record("read",{request:data.request,role:data.role,sequence:data.sequence,resultBindings,...(reviewParent?{reviewParent}:{})});
          requireThat(!resultBindings.ambiguous,"PROKBOT_V9_RESULT_PARENT_AMBIGUOUS");
          assertProkV9CompanionResults(state,[...admissions.values()],matchedResults,policy,project);
          return state;
        });
      }
      broker.bindProkAgent(start.bot.agentId);
      if(v5) broker.bindProkV5Witness(async (p:ProkV5ProbeInput)=>{
        const { row } = await sample("probe",p);
        return {ordinal:row.ordinal,outcomes:prokV5ProbeOutcomes(nativeRows.slice(0,row.ordinal),feedback,shellGuard?prokV9Condition:undefined)};
      });
      return { identity: identify(start, start.hostContainer, start.sse), evidence: { ...start, runtime: { images: runtime.images,
        upstream: runtime.upstream, emulation: runtime.emulation }, tunnel: { guestLoopback: true, hostLoopback: true, vmImageDigests: vm.imageDigests }, at: stamp() } };
    }
    requireThat(start && tunnel?.alive(), "ProkBot runtime or reverse tunnel unavailable");
    if (command === "deliver") {
      const { id, sequence, text } = data as TargetEvent;
      requireThat(typeof id === "string" && typeof text === "string" && sequence === events.length + 1 &&
        (sequence === 1 || drained?.sequence === sequence - 1), "ProkBot event sequence is not open");
      activeEvent={id,sequence,text};
      if(v5) await sample("begin");
      last = await session.deliver({ id, sequence, text, timeoutSec: 850, ...(v5?{observeWhileRunning:true}:{}) });
      if(v5) await sample("delivered");
      broker.healthy();
      const work = broker.inspect(sequence);
      if (broker.goReview && smokeToken && sequence === 1) {
        const shell = work.calls.flatMap((r) => r.effect.toolResults).find((t) => t.reviewRequest === work.review?.request && t.tool === "Shell" && t.executorArchitecture === "x86_64");
        seal(path.join(root, "native", "auto-review.json"), { sequence, bot: start.bot.agentId, review: work.review ?? null,
          idle: last.idle, shell: shell ?? null, nativeTerminalFailure: last.terminalFailure, at: stamp() });
        requireThat(work.review?.verdict !== "BLOCK", "PROKBOT_NATIVE_AUTO_REVIEW_BLOCKED: no manual confirmation supplied");
        requireThat(work.review?.verdict === "ALLOW" && shell, "PROKBOT_NATIVE_EXECUTOR_RESULT_UNOBSERVED_AFTER_REVIEW");
      }
      requireThat(last.idle && !last.terminalFailure && last.agentId === start.bot.agentId, "ProkBot native turn not settled");
      const { messages, inputId, memoryDelta, sse, newTranscriptEntriesCount } = last;
      const wires = work.calls;
      events.push({ id, sequence, inputId, messages: messages.map((m) => ({ text: m.text })), calls: wires,
        effects: [{ kind: "native_memory_snapshot", changed: memoryDelta.changed }],
        native: { sse, newTranscriptEntriesCount, memoryDelta, observedAt: stamp(), bot: start.bot.agentId } });
      return { id, sequence, inputId };
    }
    if (command === "observe") return events.at(-1);
    if (command === "export") return events;
    const sequence = data.sequence;
    requireThat(last?.sequence === sequence, "ProkBot drain/boundary sequence mismatch");
    if (command === "drain") {
      if(v5) await sample("drain-open");
      const deadline = performance.now() + PROKBOT_NATIVE_MEMORY_TIMERS.memorySynthesisDeadlineMs + PROKBOT_NATIVE_MEMORY_TIMERS.memorySynthesisDebounceMs;
      while (performance.now() < deadline) {
        broker.healthy();
        const work = broker.inspect(sequence);
        if (!work.pending && work.calls.some((r) => r.role === "memory_extraction")) {
          const state = await session.operatorState();
          const memory = state.memory;
          const newStore = memory.digest !== last!.memoryDelta.beforeDigest;
          const linked = !!smokeToken && [memory.agentMemoryFiles, memory.apiMemories].some((v) => JSON.stringify(v).includes(smokeToken));
          const proof = work.calls.filter((r) => r.role === "memory_extraction");
          if(v5) {
            // The provider can settle before stock Host has applied its verified change.
            // Never upgrade an empty response based on idle or a disappearing evidence file.
            const mechanism=await prokV5DrainDisposition(nativeRows,sequence,async () => (await sample("drain")).mechanism,state.idle,!!memoryObserver);
            if(!mechanism) {await sleep(350,undefined,{signal});continue;}
            requireThat(!smokeToken || sequence!==1 || mechanism.persistence,"PROKBOT_V5_LINKED_PERSISTENCE_UNPROVEN");
            const evidence={idle:true,nativePendingEvidence:state.pendingEvidence,calls:work.calls,memory,newStore,linked,nativeMemory:mechanism,at:stamp()};
            drained={sequence,evidence};
            return {sequence,quiescent:true,evidence};
          }
          const verifiedChange = newStore && proof.some((r) => r.effect.memoryVerification);
          // Idle is only the Bot's turn status. A no-op model response alone
          // does not establish that Host acknowledged/consumed its evidence.
          const noWrites = state.pendingEvidence === 0 && proof.some((r) => r.effect.memoryNoChanges);
          if (state.idle && (verifiedChange || noWrites) && (!(smokeToken && sequence === 1) || (verifiedChange && linked))) {
            const evidence = { idle: true, nativePendingEvidence: state.pendingEvidence, calls: work.calls, memory, newStore, linked,
              outcome: verifiedChange ? "VERIFIED_CALL_AND_STORE_DELTA" : "NATIVE_SYNTHESIS_NO_CHANGE_RESPONSE", at: stamp() };
            drained = { sequence, evidence };
            return { sequence, quiescent: true, evidence };
          }
        }
        await sleep(350, undefined, { signal });
      }
      if(memoryObserver) throw Error(prokV6MaintenanceError("UNKNOWN"));
      if(v5 && prokV5DrainTerminal(nativeRows,sequence)!=="PENDING")
        throw Error("PROKBOT_V5_MAINTENANCE_UNKNOWN");
      throw Error("PROKBOT_NATIVE_DRAIN_UNOBSERVED: no definitive synthesis and store disposition");
    }
    if (command === "boundary") {
      requireThat(!reopened && drained && drained.sequence === sequence && data.limitMs > 65_000, "ProkBot boundary not drained or insufficient time");
      const deadline = performance.now() + data.limitMs;
      if(v5) broker.setProkV5Compaction(sequence,true);
      let compact;
      try {
        compact = await session.compact({ epoch: sequence, timeoutSec: Math.min(90, Math.floor((data.limitMs - 60_000) / 1000)), ...(v5?{observeWhileRunning:true}:{}) });
      } finally { if(v5) broker.setProkV5Compaction(sequence,false); }
      const work = broker.inspect(sequence);
      const compaction = work.calls.filter((r) => r.role === "compaction_summary");
      requireThat(compact.ok && compact.status === "completed" && compact.agentId === start.bot.agentId && compaction.length > 0,
        "ProkBot native idle compaction not witnessed");
      async function restartHost() {
        const seconds = Math.floor((deadline - performance.now() - 55_000) / 1000);
        requireThat(seconds > 0, "ProkBot Host restart deadline");
        const receipt = await session.restartHost({ startupTimeoutSec: Math.min(90, seconds), ...(verifiedContext ? { inspectOperatorContext: true } : {}) });
        if (verifiedContext) requireThat(receipt.operatorContext?.sandMultitask === "0" &&
          receipt.operatorContext.contextWindowTokens === verifiedContext.contextWindowTokens &&
          receipt.operatorContext.summaryThresholdTokens === verifiedContext.summaryThresholdTokens, "ProkBot restarted native context readback mismatch");
        requireThat(receipt.sameBotId && receipt.sameDeviceId && receipt.memoryRetained && receipt.distinctHostStartTime &&
          receipt.transcriptPrefixRetained && receipt.sseAfterReconnect.connectedCount > 0 && (receipt.sseCursorBefore === "" ||
            receipt.sseAfterReconnect.sentLastEventIds?.includes(receipt.sseCursorBefore)), "ProkBot continuity not witnessed");
        return receipt;
      }
      let restart: Awaited<ReturnType<typeof restartHost>> | undefined;
      let restartMemory: ReturnType<typeof prokV6RestartQuiescence>;
      if (memoryObserver) {
        await sample("restart", undefined, async () => {
          const receipt = restart = await restartHost();
          return snapshot => checkObservedSnapshot(snapshot, receipt.afterHost as Snapshot["host"], receipt.memoryObserver);
        });
        while (performance.now() < deadline) {
          if (!broker.inspect(sequence).pending) {
            const proof = prokV6RestartQuiescence(nativeRows, sequence, memoryObserver);
            if (proof) { restartMemory = proof; break; }
            await sample("restart-drain");
            if (performance.now() < deadline && !broker.inspect(sequence).pending &&
                (restartMemory = prokV6RestartQuiescence(nativeRows, sequence, memoryObserver))) break;
          }
          const remaining = deadline - performance.now();
          if (remaining > 0) await sleep(Math.min(350, remaining), undefined, { signal });
        }
        requireThat(restartMemory, "PROKBOT_V6_RESTART_MEMORY_UNOBSERVED");
      } else {
        restart = await restartHost();
        if(v5) await sample("restart");
      }
      requireThat(restart, "ProkBot restart receipt missing");
      reopened = true;
      const before = identify(start, restart.beforeHost, { lastEventId: restart.sseCursorBefore });
      const after = identify(start, restart.afterHost, restart.sseAfterReconnect);
      const routing = broker.confirmProkConversation(restart.agentId);
      const roundTrip = work.calls.flatMap((r) => r.effect.toolResults).find((t) => t.tool === "Shell" && t.executorArchitecture === "x86_64");
      const review = broker.goReview && work.calls.find((r) => r.role === "auto_review" && r.id === roundTrip?.reviewRequest &&
        r.effect.review?.verdict === "ALLOW" && r.effect.review?.callId === roundTrip.id && r.effect.review?.agent === before.conversation);
      const evidence = { compact, compaction, restart, ...(restartMemory ? { restartMemory } : {}), ...(routing ? { goRouting: routing } : {}),
        cursorStatus: restart.sseCursorBefore ? "SERVER_ID_OBSERVED" : "NO_SSE_ID_EMITTED; RESUME_UNOBSERVABLE",
        at: stamp(), ...(smokeToken && roundTrip && drained.evidence.linked && drained.evidence.newStore ? { smoke: {
          executorRoundTrip: roundTrip, ...(review ? { autoReview: { request: review.id, ...review.effect.review } } : {}),
          maintenance: { requests: work.calls.filter((r) => r.role === "memory_extraction").map((r) => r.id) },
          ...(v5?{nativeMemory:drained.evidence.nativeMemory}:{}),
          linkedStoreChange: { digest: drained.evidence.memory.digest, files: drained.evidence.memory.boxVisibleAgentMemoryFiles } } } : {}) };
      return { kind: "same-conversation-reconnect", sequence, before, after, evidence };
    }
    throw Error("PROKBOT_COMPANION_UNSUPPORTED_COMMAND");
  }
  const server = http.createServer({ requestTimeout: 5000, headersTimeout: 3000 }, (req, res) => {
    const command = /^\/(start|deliver|observe|drain|boundary|export|stop)$/.exec(req.url ?? "")?.[1];
    if (req.method !== "POST" || !command || req.headers.authorization !== "Bearer " + token || busy) { res.writeHead(403).end(); return; }
    const task = (async () => {
      try {
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of req) {
          length += chunk.length;
          requireThat(length < 524288, "ProkBot companion request too large");
          chunks.push(chunk);
        }
        const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const result = await handle(command, data);
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
      } catch (e) {
        failed = true;
        res.writeHead(409, { "Content-Type": "application/json" }).end(JSON.stringify({ error: (e as Error).message }));
      }
    })();
    busy = task;
    void task.finally(() => { busy = undefined; });
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return { token, port: (server.address() as import("node:net").AddressInfo).port, async close() {
    const closed = new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    await tunnel?.close();
    // Broker abort prevents new inference and unblocks pending native requests.
    await closed;
    if (busy) await Promise.race([busy, sleep(5000)]);
    if(busy&&shellGuard){try{await shutdown();}finally{await Promise.race([busy,sleep(5000)]);}return;}
    if (busy) {
      await session.interrupt();
      await busy;
      throw Error("ProkBot companion interrupted; verify the owned guest with recover-run");
    }
    await shutdown();
  } };
}
