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
import { PROKBOT_NATIVE_MEMORY_TIMERS } from "../prokbot/pin.ts";
import { openSeal, seal } from "./files.ts";
import { isolatedLima, reverseBroker } from "./prok-tunnel.ts";
import type { deepSeekGateway } from "./deepseek.ts";
import type { Observation, TargetEvent, TargetIdentity } from "./comparison.ts";
import { prokV5MemoryJSON, prokV5ProbeOutcomes, verifyProkV5Evidence, type ProkV5EvidenceRow, type ProkV5ProbeInput } from "./prok-v5-evidence.ts";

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

export async function prokCompanion({ root, broker, runtime, smokeToken, multitaskOff = false, verifiedContext, v5 = false, signal }: {
  root: string; broker: Broker; runtime: ProkBotRuntimeVerification; smokeToken?: string; multitaskOff?: boolean; verifiedContext?: ReturnType<typeof prokZeroSettings>; v5?: boolean; signal: AbortSignal;
}) {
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
  let activeEvent:TargetEvent|undefined, samples=Promise.resolve();
  async function sample(kind:ProkV5EvidenceRow["kind"], probe?:ProkV5ProbeInput){
    const run=path.basename(root), event=activeEvent, receipt=start;
    requireThat(receipt && event,"PROKBOT_V5_EVENT_NOT_BOUND");
    const work=samples.then(async()=>{
      const snapshot=await session.operatorEvidence();
      const row:ProkV5EvidenceRow={ordinal:nativeRows.length+1,run,agent:receipt.bot.agentId,device:receipt.device.deviceId,
        sequence:event.sequence,eventText:event.text,kind,snapshot,...(probe?{probe}:{}),...(smokeToken?{smokeToken}:{})};
      seal(path.join(root,"native","v5-observation-"+row.ordinal+".json"),row);
      nativeRows.push(row);
      return verifyProkV5Evidence(nativeRows)[row.sequence];
    });
    samples=work.then(()=>undefined);
    // The caller receives rejection synchronously through its awaited probe.
    void samples.catch(()=>{});
    return work;
  }
  const shutdown = () => cleanup ??= (async () => {
    try {
      if (!started) return { stopped: true, evidence: { resourcesAllocated: false } };
      if (!start) {
        recoverProkCompanion(root);
        return { stopped: true, evidence: openSeal(stopFile(root)) };
      }
      const s = await session.stop();
      const inventory = inspectProkBotResources(executor, { project });
      requireThat(noResources(s.cleanup) && s.runDirRemoved && !inventory.containers.length && !inventory.networks.length && !inventory.volumes.length,
        "ProkBot stop lacks verified owned resource removal");
      const result = { stopped: true, evidence: { stop: s, inventory, at: stamp(), project } };
      seal(stopFile(root), result);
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
      broker.bindProkAgent(start.bot.agentId);
      if(v5) broker.bindProkV5Witness(async (p:ProkV5ProbeInput)=>{
        await sample("probe",p);
        return {ordinal:nativeRows.length,outcomes:prokV5ProbeOutcomes(nativeRows)};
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
            const atom=nativeRows.filter(r=>r.sequence===sequence && r.probe?.role==="memory_extraction");
            const verified=atom.some(r=>r.probe?.stage==="before-release" && r.probe.modelText &&
              prokV5MemoryJSON(r.probe.modelText)?.approved===true);
            const empty=atom.some(r=>r.probe?.stage==="before-release" && r.probe.modelText &&
              (()=>{const c=prokV5MemoryJSON(r.probe!.modelText!)?.changes;return Array.isArray(c)&&c.length===0})());
            if(!state.idle || !verified && !empty) {await sleep(350,undefined,{signal});continue;}
            const mechanism=await sample("drain");
            if(!mechanism || ["UNKNOWN","AMBIGUOUS"].includes(mechanism.maintenance)){
              if(empty||mechanism?.maintenance==="AMBIGUOUS") throw Error("PROKBOT_V5_MAINTENANCE_"+(mechanism?.maintenance??"UNKNOWN"));
              await sleep(350,undefined,{signal});continue;
            }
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
      const seconds = Math.floor((deadline - performance.now() - 55_000) / 1000);
      requireThat(seconds > 0, "ProkBot Host restart deadline");
      const restart = await session.restartHost({ startupTimeoutSec: Math.min(90, seconds), ...(verifiedContext ? { inspectOperatorContext: true } : {}) });
      if (verifiedContext) requireThat(restart.operatorContext?.sandMultitask === "0" &&
        restart.operatorContext.contextWindowTokens === verifiedContext.contextWindowTokens &&
        restart.operatorContext.summaryThresholdTokens === verifiedContext.summaryThresholdTokens, "ProkBot restarted native context readback mismatch");
      requireThat(restart.sameBotId && restart.sameDeviceId && restart.memoryRetained && restart.distinctHostStartTime &&
        restart.transcriptPrefixRetained &&
        restart.sseAfterReconnect.connectedCount > 0 && (restart.sseCursorBefore === "" ||
          restart.sseAfterReconnect.sentLastEventIds?.includes(restart.sseCursorBefore)), "ProkBot continuity not witnessed");
      reopened = true;
      if(v5) await sample("restart");
      const before = identify(start, restart.beforeHost, { lastEventId: restart.sseCursorBefore });
      const after = identify(start, restart.afterHost, restart.sseAfterReconnect);
      const routing = broker.confirmProkConversation(restart.agentId);
      const roundTrip = work.calls.flatMap((r) => r.effect.toolResults).find((t) => t.tool === "Shell" && t.executorArchitecture === "x86_64");
      const review = broker.goReview && work.calls.find((r) => r.role === "auto_review" && r.id === roundTrip?.reviewRequest &&
        r.effect.review?.verdict === "ALLOW" && r.effect.review?.callId === roundTrip.id && r.effect.review?.agent === before.conversation);
      const evidence = { compact, compaction, restart, ...(routing ? { goRouting: routing } : {}),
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
    if (busy) {
      await session.interrupt();
      await busy;
      throw Error("ProkBot companion interrupted; verify the owned guest with recover-run");
    }
    await shutdown();
  } };
}
