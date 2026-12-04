import { prokV9Condition, prokV8Condition as inheritedV8Condition } from "./prok-zero-reasoning.ts";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat, sha } from "../io.ts";
import { bound } from "./files.ts";
import { parseSseOutcome } from "../pi/broker.ts";
import { eventTexts } from "./questions.ts";
import { archivedProkV5Turn, parseProkV5Json, ProkV5TurnLedger, type ProkV5Call } from "./prok-v5-turns.ts";
import { isProkReceiptCondition, prokV7Condition } from "./prok-zero-reasoning.ts";
import { prokFeedbackSummary, type ProkV7FeedbackSummary } from "./prok-v5-evidence.ts";
import { classifyProkFeedback, feedbackModeForCondition, type ProkFeedbackMode } from "./prok-v8-feedback.ts";
import { checkProkGroup } from "./prok-v5-policy.ts";
import { prokV9SseDeltaMode, prokV9SseResponseIdMode } from "./prok-v9-shell.ts";
import { checkProkObserverReady, isProkMaintenanceSuccess, prokV6MaintenanceError, prokV6RestartQuiescence, sameProkHost, sameProkObserverBoot,
  type verifyProkV5Evidence } from "./prok-v5-evidence.ts";

type Context = {phase: string; sequence: number; agent: string; incomingAddress?: string};
type Hooks = {
  scope(calls: ProkV5Call[], context: Context, condition: unknown): void | string;
  address(messages: any[], eventText: string): string | undefined;
  native: typeof verifyProkV5Evidence;
  outcomes(rows: any[], feedback?: boolean | ProkFeedbackMode, condition?: unknown): unknown[];
};

export function verifyProkV5Archive(root: string, members: Record<string, string>, execution: any, agent: string | undefined, hooks: Hooks) {
  const names = Object.keys(members);
  const read = (name: string) => {
    requireThat(Object.hasOwn(members, name), "PROKBOT_V5_ARCHIVE_MISSING_MEMBER");
    const raw = fs.readFileSync(path.join(root, name));
    requireThat(sha(raw) === members[name], "PROKBOT_V5_ARCHIVE_DIGEST");
    return raw;
  };
  const json = (name: string) => parseProkV5Json(read(name));
  const sealed = (name: string) => {
    const envelope = json(name);
    requireThat(envelope.schema === 1 && envelope.digest === bound(envelope.data), "PROKBOT_V5_ENVELOPE_DIGEST");
    return envelope.data;
  };
  const has = (name: string) => Object.hasOwn(members, name);
  const phase = execution.manifest.config.comparison.phase;
  const condition = execution.manifest.config.comparison.nativeCondition;
  const observed = isProkReceiptCondition(condition);
  const feedback = feedbackModeForCondition(condition === prokV9Condition ? inheritedV8Condition : condition);
  const pin = observed ? execution.manifest.nativeRuntime?.memoryObserver : undefined;
  if (observed) requireThat(pin, "PROKBOT_V6_OBSERVER_PIN_MISSING");
  const texts = eventTexts(execution.manifest.suite);
  const reservationNames = names.filter(n => /^transport\/[a-f0-9-]+\.request\.json$/.test(n));
  const sends = reservationNames.map(name => ({stem: name.slice(0,-".request.json".length), req: json(name)}))
    .filter(({req}) => req.kind === "workload").sort((a,b) => a.req.reservationOrdinal - b.req.reservationOrdinal);
  const byRequest = new Map(sends.map(send => [path.basename(send.stem), send]));
  const turns = new ProkV5TurnLedger(feedback);
  const groups = new Map<string, {calls: ProkV5Call[]; before: any; sequence: number; incomingAddress?: string}>();
  const closed = new Set<number>();
  const openExtraction = new Set<number>();
  const rows = names.filter(n => /^native\/v5-observation-\d+\.json$/.test(n))
    .map(name => {
      const row = sealed(name);
      requireThat(Number(name.match(/(\d+)\.json$/)![1]) === row.ordinal && row.run === execution.id &&
        row.agent === agent && Number.isSafeInteger(row.sequence) && row.eventText === texts[row.sequence-1],
        "PROKBOT_V5_NATIVE_ROW_OWNER");
      return row;
    }).sort((a,b) => a.ordinal - b.ordinal);
  const failures = names.filter(n => /^failures\/\d+\.json$/.test(n)).sort();
  let facts: ReturnType<typeof verifyProkV5Evidence>, validRows = rows;
  try {
    facts = hooks.native(rows, pin, feedback, condition);
  } catch (error) {
    // The original failing sample is sealed before the live check. A stopped
    // export must reproduce that exact last failure and the valid prefix.
    const last = rows.at(-1);
    requireThat(execution.partial && last && !has("epochs/"+last.sequence+".json") && failures.length &&
      error instanceof Error && json(failures[0]).error === error.message, "PROKBOT_V5_NATIVE_STOP_DIFFERS");
    validRows = rows.slice(0,-1);
    facts = hooks.native(validRows, pin, feedback, condition);
  }
  const witness = (row: any) => ({ordinal:row.ordinal, outcomes:hooks.outcomes(rows.slice(0,row.ordinal),feedback,condition)});
  const counts = new Map<number, Record<string,number>>();
  const reacts = new Set<number>();
  for (const [i,{req,stem}] of sends.entries()) {
    const request = path.basename(stem);
    const sequence = req.sequence;
    const owner = {run:execution.id, agent:agent!, role:req.role, sequence};
    requireThat(agent && Number.isSafeInteger(sequence) && texts[sequence-1] !== undefined &&
      req.reservationOrdinal === i+1 && req.role !== "dreaming_consolidation",
      "PROKBOT_V5_RESERVATION_OR_SCOPE");
    const tally = counts.get(sequence) ?? {};
    const allocation = execution.manifest.config.comparison.roles[req.role]?.allocations?.[sequence-1];
    tally[req.role] = (tally[req.role] ?? 0)+1;
    requireThat(Number.isSafeInteger(allocation) && tally[req.role] <= allocation, "PROKBOT_V5_ROLE_BUDGET");
    counts.set(sequence,tally);
    const body = json(stem+".wire");
    requireThat(equal(body,req.body) && equal(turns.verify(owner,body.messages),req.nativeTurnReceipts),
      "PROKBOT_V5_ARCHIVED_REQUEST_DIFFERS");
    if (req.role === "main_chat" || req.role === "memory_extraction" || req.role === "auto_review") {
      requireThat(has(stem+".native-wire") && members[stem+".wire"] === members[stem+".native-wire"],
        "PROKBOT_V5_NATIVE_REQUEST_DIFFERS");
    }
    if (!has(stem+".response.json")) {
      requireThat(execution.partial && !has(stem+".release.json"),"PROKBOT_V5_MISSING_SETTLEMENT");
      continue;
    }
    const reply = json(stem+".response.json");
    requireThat(reply.id === request && reply.sequence === sequence && reply.role === req.role,
      "PROKBOT_V5_RESPONSE_OWNER");
    const classifier = req.role === "auto_review";
    if (classifier) {
      const parent = groups.get(req.reviewInput?.mainRequest);
      const shell = parent?.calls.find(c => c.name === "Shell");
      requireThat(parent?.sequence === sequence && shell && shell.id === req.reviewInput.callId,
        "PROKBOT_V5_CLASSIFIER_GROUP_OWNER");
    }
    if (req.role === "memory_extraction" || classifier) {
      const inputs = rows.filter(r => r.probe?.request === request && r.probe.stage === "request");
      requireThat(inputs.length === 1 && equal(classifier ? req.v5ReviewInput : req.v5ExtractionInput,witness(inputs[0])),
        "PROKBOT_V5_EXTRACTION_INPUT_WITNESS");
      if (!reply.hold) {
        const applications = rows.filter(r => r.probe?.request === request && r.probe.stage === "before-release");
        const originalText = classifier ? new TextDecoder("utf-8",{fatal:true}).decode(read(stem+".json-body")) :
          parseSseOutcome(read(stem+".sse").toString("utf8"), "main").assistantText;
        if (classifier) parseProkV5Json(originalText);
        requireThat(applications.length === 1 && equal(classifier ? reply.v5ReviewRelease : reply.v5ExtractionRelease,witness(applications[0])) &&
          applications[0].probe.modelText === originalText, "PROKBOT_V5_EXTRACTION_OUTPUT_WITNESS");
        if (!classifier) {
          const delivered = rows.filter(r => r.probe?.stage === "settled" && r.probe.request === request);
          if (has(stem+".settled.json")) {
            requireThat(delivered.length === 1 && delivered[0].ordinal > applications[0].ordinal &&
              delivered[0].probe.modelText === originalText && equal(json(stem+".settled.json"),{
                request,rawDigest:members[stem+".sse"],role:req.role,sequence,witness:witness(delivered[0]),
              }), "PROKBOT_V5_EXTRACTION_DELIVERY_DIFFERS");
          } else {
            // A crash can occur after a native sample and before its marker is durable.
            requireThat(execution.partial && delivered.length <= 1, "PROKBOT_V5_EXTRACTION_DELIVERY_UNKNOWN");
            openExtraction.add(sequence);
          }
        }
      }
    }
    if (reply.hold || req.role !== "main_chat") {
      requireThat(!reply.v5Group && !has(stem+".release.json"), "PROKBOT_V5_FALSE_RELEASE");
      continue;
    }
    const bytes = read(stem+".sse");
    const parsed = archivedProkV5Turn(bytes, execution.manifest.config.comparison.release.returnedModel,
      prokV9SseDeltaMode(execution.manifest), prokV9SseResponseIdMode(execution.manifest));
    if (!parsed) {
      requireThat(!reply.v5Group && !has(stem+".release.json") && !reply.reasoningEvidence &&
        !reply.reviewProposal, "PROKBOT_V5_FALSE_GROUP");
      continue;
    }
    const incomingAddress = hooks.address(body.messages,texts[sequence-1]);
    const admission = hooks.scope(parsed.calls,{phase,sequence,agent:agent!,incomingAddress},condition);
    if (feedback !== "none") requireThat(reply.v5Group?.admission === admission, "PROKBOT_V7_ADMISSION_DIFFERS");
    requireThat(reply.disposition === "SETTLED" && reply.finishReason === "tool_calls" && reply.rawDigest === sha(bytes) &&
      equal(reply.usage,parsed.usage) && reply.reasoningEvidence === (parsed.reasoning === null ? "VERIFIED_ABSENT" : "PRESENT") &&
      reply.v5Group?.request === request && equal(reply.v5Group.calls,parsed.calls) && reply.v5Group.incomingAddress === incomingAddress &&
      reply.v5Group.before, "PROKBOT_V5_GROUP_SOURCE_DIFFERS");
    const shell = parsed.calls.find(c => c.name === "Shell");
    requireThat(equal(reply.reviewProposal, shell ? {callId:shell.id,agent,argumentsJson:shell.argumentsJson} : undefined),
      "PROKBOT_V5_SHELL_PARENT_DIFFERS");
    groups.set(request,{calls:parsed.calls,before:reply.v5Group.before,sequence,incomingAddress});
    if (has(stem+".release.json")) {
      requireThat(equal(json(stem+".release.json"),{request,rawDigest:sha(bytes),sequence,agent,outcome:"DELIVERED"}),
        "PROKBOT_V5_DELIVERY_MARKER_DIFFERS");
      if (parsed.calls.some(c => c.name === "ReactToMessage")) {
        requireThat(!reacts.has(sequence), "PROKBOT_V5_REPEATED_EVENT_REACTION");
        reacts.add(sequence);
      }
      turns.recordTurn(owner,request,parsed.calls,parsed.reasoning,parsed.content);
    } else {
      requireThat(execution.partial && !has(stem+".effects.json"), "PROKBOT_V5_DELIVERY_UNKNOWN");
    }
  }
  for (const name of names) {
    if (/^transport\/[^/]+\.(?:release|effects)\.json$/.test(name)) {
      requireThat(groups.has(path.basename(name).split(".")[0]), "PROKBOT_V5_ORPHAN_GROUP_RECEIPT");
    }
    if (/^transport\/[^/]+\.settled\.json$/.test(name)) {
      const id = path.basename(name).split(".")[0], original = byRequest.get(id);
      requireThat(original?.req.role === "memory_extraction" && has(original.stem+".response.json") &&
        !json(original.stem+".response.json").hold, "PROKBOT_V5_ORPHAN_EXTRACTION_SETTLEMENT");
    }
    const match = /^epochs\/(\d+)\.json$/.exec(name);
    if (match) {
      const sequence = Number(match[1]);
      const epoch = json(name);
      requireThat(Number.isSafeInteger(sequence) && texts[sequence-1] !== undefined && epoch.sequence === sequence && has("epochs/"+sequence+".opened.json") &&
        equal(epoch.sends,counts.get(sequence) ?? {}), "PROKBOT_V5_EPOCH_RESERVATIONS_DIFFER");
      requireThat(!openExtraction.has(sequence), "PROKBOT_V5_CLOSED_WITH_OPEN_EXTRACTION");
      const settlements = rows.filter(r => r.probe?.stage === "settled" && r.probe.role === "main_chat" && r.sequence === sequence);
      const settlement = json("epochs/"+sequence+".v5-settlement.json");
      requireThat(settlements.length === 1 && equal(settlement,{sequence,witness:witness(settlements[0])}),
        "PROKBOT_V5_NATIVE_SETTLEMENT_MISSING");
      turns.verifyClosed(sequence);
      closed.add(sequence);
    }
  }
  if (!execution.partial) for (let seq=1; seq<=texts.length; seq++)
    requireThat(closed.has(seq), "PROKBOT_V5_MISSING_EPOCH_CLOSE");
  for (const row of rows) {
    if (row.kind !== "probe") continue;
    const p = row.probe;
    requireThat(p && p.run === row.run && p.agent === agent && p.sequence === row.sequence &&
      p.eventText === row.eventText && p.phase === phase && typeof p.request === "string" && Array.isArray(p.calls),
      "PROKBOT_V5_NATIVE_PROBE_OWNER");
    if (p.stage === "settled" && p.role === "main_chat") {
      requireThat(p.role === "main_chat" && p.request === "" && !p.messages?.length && !p.calls.length,
        "PROKBOT_V5_SETTLEMENT_ROW_DIFFERS");
      continue;
    }
    const receiving = p.stage === "after-result" ? p.observedRequest : p.request;
    requireThat(typeof receiving === "string" && /^[a-f0-9-]{36}$/.test(receiving), "PROKBOT_V5_NATIVE_PROBE_REQUEST");
    const original = byRequest.get(p.request);
    const wire = "transport/"+receiving+".native-wire";
    requireThat(equal(p.messages,json(wire).messages), "PROKBOT_V5_NATIVE_MESSAGES_DIFFER");
    if (p.stage === "after-result") {
      const resultOwner = byRequest.get(receiving);
      requireThat(!resultOwner || (resultOwner.req.sequence === p.sequence && resultOwner.req.role === p.role),
        "PROKBOT_V5_RESULT_RECEIVER_DIFFERS");
    }
    if (original) requireThat(original.req.role === p.role && original.req.sequence === p.sequence, "PROKBOT_V5_NATIVE_PROBE_ROLE");
    if (p.role === "main_chat" && groups.has(p.request)) {
      const source = groups.get(p.request)!;
      requireThat(equal(p.calls,source.calls) && p.incomingAddress === source.incomingAddress,
        "PROKBOT_V5_NATIVE_GROUP_DIFFERS");
    }
  }
  for (const [request,group] of groups) {
    const probes = rows.filter(r => r.kind === "probe" && r.probe.request === request && r.probe.role === "main_chat");
    const before = probes.filter(r => r.probe.stage === "before-release");
    const after = probes.filter(r => r.probe.stage === "after-result");
    requireThat(before.length === 1 && equal(group.before,witness(before[0])) && after.length <= 1, "PROKBOT_V5_GROUP_WITNESS_COUNT");
    const stem = "transport/"+request;
    requireThat(!after.length || has(stem+".release.json"), "PROKBOT_V5_NATIVE_RESULT_BEFORE_DELIVERY");
    if (has(stem+".effects.json")) {
      const effects = json(stem+".effects.json");
      requireThat(after.length === 1 && effects.request === request && effects.sequence === group.sequence &&
        effects.agent === agent && effects.observedRequest === after[0].probe.observedRequest && equal(effects.witness,witness(after[0])),
        "PROKBOT_V5_EFFECT_LINK_DIFFERS");
    }
    if (after.length) {
      const probe = after[0].probe, receiver = byRequest.get(probe.observedRequest);
      requireThat(receiver || execution.partial, "PROKBOT_V5_UNRESERVED_RESULT_RECEIVER");
      const observed = receiver ? receiver.req.nativeTurnReceipts : turns.prepare({
        run:execution.id,agent:agent!,role:"main_chat",sequence:group.sequence,
      },probe.messages).receipts;
      const ours = observed.filter((receipt:any) => receipt.request === request);
      const toolPositions = probe.messages.flatMap((m:any,i:number) => m.role === "tool" ? [i] : []);
      const start = toolPositions[observed.findIndex((r:any) => r.request === request)]-1;
      requireThat(ours.length === group.calls.length && ours.every((receipt:any,i:number) =>
        receipt.index === i && receipt.callId === group.calls[i].id) &&
        probe.messages[start]?.role === "assistant", "PROKBOT_V5_OBSERVED_GROUP_WRONG_PARENT");
      requireThat(probe.resultStart === start, "PROKBOT_V5_NATIVE_RESULT_OFFSET");
    }
    if (closed.has(group.sequence)) requireThat(has(stem+".release.json") && has(stem+".effects.json"),
      "PROKBOT_V5_CLOSED_GROUP_EVIDENCE_MISSING");
  }
  for (const name of names) {
    const match = /^native\/drain-(\d+)\.json$/.exec(name);
    if (!match) continue;
    const seq = Number(match[1]), drain = sealed(name);
    requireThat(facts[seq] && equal(drain.evidence?.nativeMemory,facts[seq]), "PROKBOT_V5_DRAIN_EFFECT_DIFFERS");
    if (observed) requireThat(drain.quiescent === true && drain.sequence === seq && isProkMaintenanceSuccess(facts[seq].maintenance),
      "PROKBOT_V6_DRAIN_NOT_SUCCESSFUL");
  }
  if (observed) {
    const start = has("native/start-1.json") ? sealed("native/start-1.json") : undefined;
    const guest = start?.isolation?.evidence?.guest;
    const first = validRows.find(r => r.kind === "begin");
    const processId = (host: any) => "host-" + sha(JSON.stringify([host.containerId, host.pid, host.startedAt]));
    const latency = (ms: unknown) => typeof ms === "number" && Number.isFinite(ms) && ms >= 0;
    if (start || first) {
      checkProkObserverReady(guest?.memoryObserver, guest?.hostContainer, pin);
      requireThat(latency(guest.memoryObserverReadyLatencyMs) && start.identity?.process === processId(guest.hostContainer) &&
        start.identity.conversation === agent && guest.bot?.agentId === agent && guest.device?.deviceId === start.identity.session &&
        (!first || (first.device === start.identity.session && sameProkHost(first.snapshot.host, guest.hostContainer) &&
          sameProkObserverBoot(first.snapshot.memoryObserver, guest.memoryObserver))), "PROKBOT_V6_START_OBSERVER_DIFFERS");
    }
    const restartRow = validRows.find(r => r.kind === "restart");
    if (has("native/boundary.json")) {
      const boundary = sealed("native/boundary.json"), { restart, restartMemory } = boundary.evidence;
      checkProkObserverReady(restart?.memoryObserver, restart?.afterHost, pin);
      requireThat(restartRow && restartRow.sequence === boundary.sequence && latency(restart.memoryObserverReadyLatencyMs) &&
        sameProkHost(restartRow.snapshot.host, restart.afterHost) && sameProkObserverBoot(restartRow.snapshot.memoryObserver, restart.memoryObserver),
        "PROKBOT_V6_RESTART_OBSERVER_DIFFERS");
      const seq = boundary.sequence, ordinal = restartMemory?.ordinal ?? restartRow.ordinal;
      const proof = Number.isSafeInteger(ordinal) && ordinal <= validRows.length &&
        prokV6RestartQuiescence(validRows.slice(0, ordinal), seq, pin);
      const next = validRows.find(r => r.kind === "begin" && r.sequence === seq + 1);
      // A pre-fix export has no explicit boundary witness. Its restart snapshot
      // can prove the no-due case only, never retroactively close a clock request.
      const noLaterBoundaryRequest = !validRows.some(r => r.ordinal > ordinal && r.sequence === seq &&
        r.probe?.role === "memory_extraction" && r.probe.stage === "request");
      requireThat(proof && (restartMemory ? equal(proof, restartMemory) : proof.clockReview === null) &&
        (!next || ordinal < next.ordinal) && noLaterBoundaryRequest &&
        (!proof.clockReview || (byRequest.get(proof.clockReview.request)?.req.sequence === seq &&
          has("transport/" + proof.clockReview.request + ".settled.json"))), "PROKBOT_V6_RESTART_MEMORY_DIFFERS");
    } else requireThat(!restartRow || !rows.some(r => r.kind === "begin" && r.ordinal > restartRow.ordinal),
      "PROKBOT_V6_INPUT_WITHOUT_RESTART_WITNESS");
    for (const seq of new Set<number>([...closed, ...execution.events.map((event: any) => event.sequence)]))
      requireThat(has("native/drain-" + seq + ".json"), "PROKBOT_V6_COMPLETED_WITHOUT_DRAIN");

    const terminal = Object.values(facts).filter(f => "nativeReport" in f);
    const firstError = failures.length ? json(failures[0]).error : undefined;
    const dispatchStop = has("dispatch-closed.json") ? json("dispatch-closed.json") : undefined;
    const stop = ["NATIVE_FAILED", "AMBIGUOUS", "UNKNOWN"].find(state =>
      [firstError, dispatchStop?.reason].includes(prokV6MaintenanceError(state)));
    const failed = terminal.filter(f => f.maintenance === "NATIVE_FAILED");
    if (stop || failed.length) {
      const seq = execution.events.length + 1, reason = prokV6MaintenanceError(stop ?? "NATIVE_FAILED");
      const rederived = facts[seq]?.maintenance ?? "UNKNOWN";
      requireThat(execution.partial && rederived === stop && (stop === "NATIVE_FAILED" ? failed.length === 1 : !failed.length) &&
        firstError === reason && dispatchStop?.reason === reason && dispatchStop.sequence === seq &&
        !has("native/drain-" + seq + ".json") && !closed.has(seq) &&
        !rows.some(r => r.sequence > seq) && !sends.some(s => s.req.sequence > seq) &&
        !names.some(n => {
          const event = /^events\/(\d+)\.(input|ack)\.json$/.exec(n);
          const opened = /^epochs\/(\d+)\.opened\.json$/.exec(n);
          return (event && (event[2] === "ack" ? Number(event[1]) >= seq - 1 : Number(event[1]) >= seq)) ||
            (opened && Number(opened[1]) > seq);
        }), stop === "NATIVE_FAILED" || failed.length ? "PROKBOT_V6_NATIVE_FAILURE_STOP_DIFFERS" : "PROKBOT_V6_MAINTENANCE_STOP_DIFFERS");
    }
    for (const f of terminal) {
      const report = f.nativeReport;
      const attempts = "attemptRequests" in report && Array.isArray(report.attemptRequests) ? report.attemptRequests : [report.request];
      for (const id of attempts) {
        const request = byRequest.get(id);
        const input = rows.filter(r => r.probe?.request === id && r.probe.stage === "request");
        requireThat(request?.req.role === "memory_extraction" && request.req.sequence === f.sequence &&
          input.length === 1 && equal(request.req.v5ExtractionInput, witness(input[0])) &&
          (f.maintenance !== "EMPTY_PROPOSAL_COMPLETED" || has(request.stem + ".settled.json")),
          "PROKBOT_V6_TERMINAL_SOURCE_OR_DELIVERY_DIFFERS");
      }
    }
  }
  if (!execution.partial) requireThat(has("native/boundary.json"), "PROKBOT_V5_COMPLETE_WITHOUT_BOUNDARY");
  if (has("native/boundary.json")) {
    const boundary = sealed("native/boundary.json"), sequence = phase === "smoke" ? 1 : 4;
    const { compact, compaction, restart } = boundary.evidence;
    const startup = sealed("native/start-1.json");
    const settledSummary = sends.filter(({req,stem}) => req.sequence === sequence && req.role === "compaction_summary" &&
      has(stem+".response.json") && !json(stem+".response.json").hold).map(({stem}) => path.basename(stem));
    requireThat(boundary.sequence === sequence && compact.ok && compact.status === "completed" &&
      compact.agentId === agent && restart.agentId === agent && restart.restarted && restart.sameBotId &&
      restart.sameDeviceId && restart.distinctHostStartTime && restart.transcriptPrefixRetained && restart.memoryRetained &&
      restart.transcriptEntriesBefore > 0 && restart.transcriptEntriesAfter >= restart.transcriptEntriesBefore &&
      restart.memoryDigestBefore === restart.memoryDigestAfter && startup.identity?.conversation === agent &&
      boundary.before.conversation === agent && boundary.after.conversation === agent &&
      boundary.before.process !== boundary.after.process && boundary.before.session === restart.deviceId &&
      boundary.after.session === restart.deviceId && boundary.before.store === boundary.after.store &&
      settledSummary.length && equal(compaction.map((r:any) => r.id).sort(),settledSummary.sort()),
      "PROKBOT_V5_COMPACTION_RECONNECT_DIFFERS");
    const processId = (host: any) => "host-"+sha(JSON.stringify([host.containerId,host.pid,host.startedAt]));
    requireThat(boundary.before.process === processId(restart.beforeHost) && boundary.after.process === processId(restart.afterHost) &&
      startup.identity.session === restart.deviceId && startup.identity.store === boundary.before.store,
      "PROKBOT_V5_HOST_INCARNATION_DIFFERS");
    if (phase === "smoke") {
      const smoke = boundary.evidence.smoke, review = smoke?.autoReview, tool = smoke?.executorRoundTrip;
      requireThat(facts[1] && equal(smoke?.nativeMemory,facts[1]), "PROKBOT_V5_SMOKE_PERSISTENCE_DIFFERS");
      const classification = byRequest.get(review?.request);
      const classified = classification && json(classification.stem+".response.json");
      const {request: reviewRequest,...reviewFields} = review ?? {};
      requireThat(classification?.req.role === "auto_review" && classification.req.sequence === 1 && !classified?.hold &&
        equal(classified?.review,reviewFields) && reviewFields.verdict === "ALLOW" &&
        reviewFields.agent === agent && tool?.reviewRequest === reviewRequest && tool.id === reviewFields.callId &&
        tool.executorArchitecture === "x86_64", "PROKBOT_V5_SMOKE_CLASSIFIER_DIFFERS");
      const results = sends.filter(({req}) => req.sequence === 1 && req.role === "main_chat").flatMap(({req}) => {
        const nativeTools = req.body.messages.filter((message:any) => message.role === "tool");
        return req.nativeTurnReceipts.flatMap((r:any,i:number) => r.request === reviewFields.mainRequest &&
          r.callId === tool.id && r.tool === "Shell" && r.resultSha256 === tool.sha256 ? [nativeTools[i]] : []);
      });
      requireThat(results.length && results.every(message =>
        /^<cursor_untrusted_data_1337 source="Shell">\nExit code: 0\n\nCommand output:\n\n```\nx86_64\n+```\n/.test(message.content)),
        "PROKBOT_V5_SMOKE_EXECUTOR_RESULT_DIFFERS");
    }
  }
  return facts;
}

/** Read/derive only: callers MUST first verifyProkV5Archive (normally via
 * verifyProkMaintenanceArchive), including raw wire, snapshots and stopped prefix.
 * A before-release sample without delivery is not an admitted native attempt. */
export function readProkFeedbackSummary(root: string, execution: any, members?: Record<string,string>) {
  const comparison = execution.manifest.config.comparison;
  const mode = feedbackModeForCondition(comparison.nativeCondition === prokV9Condition ? inheritedV8Condition : comparison.nativeCondition);
  requireThat(mode !== "none", "PROKBOT_FEEDBACK_CONDITION_REQUIRED");
  const has = (name: string) => members ? Object.hasOwn(members,name) : fs.existsSync(path.join(root,name));
  const read = (name: string) => {
    requireThat(has(name), "PROKBOT_V7_FEEDBACK_MEMBER_MISSING");
    const raw = fs.readFileSync(path.join(root,name));
    requireThat(!members || sha(raw) === members[name], "PROKBOT_V7_FEEDBACK_MEMBER_DIGEST");
    return raw;
  };
  const names = members ? Object.keys(members) : fs.existsSync(path.join(root,"native"))
    ? fs.readdirSync(path.join(root,"native")).map(name => "native/"+name) : [];
  const rows = names.filter(n => /^native\/v5-observation-\d+\.json$/.test(n)).map(name => {
    const e = parseProkV5Json(read(name)), r = e.data;
    requireThat(e.schema === 1 && e.digest === bound(r) && r.run === execution.id &&
      r.ordinal === Number(name.match(/(\d+)\.json$/)![1]), "PROKBOT_V7_FEEDBACK_ROW_OWNER");
    return r;
  }).sort((a,b) => a.ordinal-b.ordinal);
  const admittedRows = rows.filter(r => {
    const p = r.probe;
    if (p?.stage !== "before-release" || p.role !== "main_chat" || p.calls.length !== 1 || !classifyProkFeedback(p.calls[0], mode)) return true;
    const stem = "transport/"+p.request;
    if (!has(stem+".release.json")) return false;
    const raw = read(stem+".sse"), turn = archivedProkV5Turn(raw,comparison.release.returnedModel,
      prokV9SseDeltaMode(execution.manifest),prokV9SseResponseIdMode(execution.manifest));
    const release = parseProkV5Json(read(stem+".release.json"));
    requireThat(turn && equal(turn.calls,p.calls) &&
      checkProkGroup(turn.calls,p,comparison.nativeCondition) === classifyProkFeedback(p.calls[0], mode) &&
      release.request === p.request && release.sequence === p.sequence && release.agent === p.agent &&
      release.outcome === "DELIVERED" && release.rawDigest === sha(raw), "PROKBOT_V7_FEEDBACK_RELEASE_DIFFERS");
    return true;
  });
  return prokFeedbackSummary(admittedRows, mode as "v7" | "v8");
}

/** Legacy reader remains restricted to the v7 sealed condition. Full verification is still required first. */
export function readProkV7FeedbackSummary(root: string, execution: any, members?: Record<string,string>): ProkV7FeedbackSummary {
  requireThat(execution.manifest.config.comparison.nativeCondition === prokV7Condition, "PROKBOT_V7_FEEDBACK_CONDITION_REQUIRED");
  return readProkFeedbackSummary(root, execution, members) as ProkV7FeedbackSummary;
}
