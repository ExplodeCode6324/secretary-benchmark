import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { repository, sha } from "../../online/benchmark/io.ts";
import { prokBotMemoryObserverSourceDigests } from "../../online/benchmark/prokbot/runtime.ts";
import {
  NATIVE_MEMORY_OBSERVER_CONTAINER_PATH,
  NATIVE_MEMORY_OBSERVER_SCHEMA,
  NATIVE_MEMORY_WRAPPER_CONTAINER_PATH,
  type NativeMemoryObservation,
  type NativeMemoryReceipt,
} from "../../online/benchmark/prokbot/maintenance-receipt.ts";
import { historicalProkV6B602, isHistoricalProkV6PolicyManifest, pack, verifyBundle, verifyProkFeedbackArchive, verifyProkMaintenanceArchive } from "../../online/benchmark/operator/bundle.ts";
import { meter, operatorCommand, verifySmoke, writeReport } from "../../online/benchmark/operator/cli.ts";
import { goWorkRoute, isProkGoReview, smokeMechanism, validateComparison, workLimits } from "../../online/benchmark/operator/comparison.ts";
import { describeCompatibility } from "../../online/benchmark/operator/experiment-policy.ts";
import type { ExperimentEvidence } from "../../online/benchmark/operator/experiment-types.ts";
import { bound, openSeal, rootFor, seal, save } from "../../online/benchmark/operator/files.ts";
import { gradeExecution } from "../../online/benchmark/operator/grading.ts";
import { comparisonProfile } from "../../online/benchmark/operator/native-profile.ts";
import { nativeSourceDigests, prokObserverSource, prokReceiptSource } from "../../online/benchmark/operator/native-runtime.ts";
import { isProkRouted, prokGoRoutingBinding, prokGoRoutingCondition, prokGoRoutingPolicy, prokMultitaskOffCondition } from "../../online/benchmark/operator/prok-go-routing.ts";
import { prokGoOutputPolicy } from "../../online/benchmark/operator/prok-go-review.ts";
import { prokV5Names } from "../../online/benchmark/operator/prok-v5-policy.ts";
import { readProkV7FeedbackSummary } from "../../online/benchmark/operator/prok-v5-archive.ts";
import { prokV5ProbeOutcomes, verifyProkV5Evidence, type ProkV5EvidenceRow, type ProkV5Snapshot } from "../../online/benchmark/operator/prok-v5-evidence.ts";
import { prokMissingTypeError } from "../../online/benchmark/operator/prok-v7-feedback.ts";
import {
  isProkReceiptCondition,
  isProkV5Family,
  prokV5Condition,
  prokV5System,
  prokV6Condition,
  prokV6System,
  prokV7Condition,
  prokV7System,
  prokZeroCondition,
  prokZeroHighCondition,
  prokZeroSettings,
} from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import { questions } from "../../online/benchmark/operator/questions.ts";
import { qualificationSummary } from "../../online/benchmark/operator/series.ts";
import { atomicPolicy, atomicRules } from "../../online/benchmark/operator/atomic.ts";
import v6Policy from "../../online/benchmark/operator/prok-v6-memory.json" with { type: "json" };
import v7Policy from "../../online/benchmark/operator/prok-v7-feedback.json" with { type: "json" };

const boot = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const bot = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const sourceId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const baseMs = Date.UTC(2026, 0, 1);
const timeAt = (ms: number) => new Date(baseMs + ms).toISOString();
const host = { containerId: "host", pid: 202, startedAt: timeAt(-1000) };
const pin = prokBotMemoryObserverSourceDigests();
const emptyProposal = '{"changes":[]}';
const wrappedMissingType = '<cursor_untrusted_data_1337 source="SendToUser">\n' + prokMissingTypeError + "\n</cursor_untrusted_data_1337>";
const wrappedSent = '<cursor_untrusted_data_1337 source="SendToUser">\nMessage sent to user. (id: t0s0)\n</cursor_untrusted_data_1337>';
const model = goWorkRoute.model;

function makeReceipt(overrides: Partial<NativeMemoryReceipt> = {}): NativeMemoryReceipt {
  return {
    kind: "report",
    ordinal: 1,
    bootId: boot,
    generation: 1,
    binding: "invocation",
    invocation: 1,
    bot,
    evidenceIds: [sourceId],
    finishObserved: true,
    finishCount: 1,
    outcome: "no-work",
    evidenceCount: 1,
    inputMemoryCount: 1,
    changeCount: 0,
    durationMs: 15,
    reportedAt: timeAt(95),
    forwarded: true,
    ...overrides,
  };
}

function makeSnapshot(ms: number, eventText: string, factContent: string, records: NativeMemoryReceipt[] = []): ProkV5Snapshot {
  const factId = createHash("sha1").update(factContent.toLowerCase()).digest("hex").slice(0, 16);
  const file = (text: string) => ({ sha256: sha(text), bytes: Buffer.byteLength(text), base64: Buffer.from(text).toString("base64"), dev: 1, ino: 1 });
  const o: NativeMemoryObservation = {
    schema: NATIVE_MEMORY_OBSERVER_SCHEMA,
    bootId: boot,
    pid: 7,
    processStartedAt: timeAt(-900),
    pidAlive: true,
    readiness: { attached: true, attachedAt: timeAt(-800), currentService: "observed", serviceGeneration: 1 },
    digests: {
      wrapper: { path: NATIVE_MEMORY_WRAPPER_CONTAINER_PATH, sha256: pin.overlaySha256 },
      observer: { path: NATIVE_MEMORY_OBSERVER_CONTAINER_PATH, sha256: pin.observerSha256 },
      library: { path: "/data/runtime/host-library.cjs", sha256: pin.librarySha256 },
      loadedWrapperSha256: pin.overlaySha256,
      loadedObserverSha256: pin.observerSha256,
    },
    records,
    writeErrors: 0,
  };
  return {
    agent: bot,
    device: "device",
    protectedDigest: "protected",
    host: { ...host },
    at: timeAt(ms),
    memoryObserver: o,
    users: ms > 0 ? [{ id: "t0u", textHash: sha(eventText), reactions: [] }] : [],
    api: [{ id: factId, content: factContent, kind: "profile" }],
    own: {
      "profile.md": file(`- (2026-01-01) ${factContent}\n`),
      [`.dreaming/explicit/${factId}.memory`]: file(""),
    },
  };
}

function makeToolSse(call: { id: string; name: string; argumentsJson: string }) {
  const id = "chatcmpl-" + randomUUID();
  const usage = {
    prompt_tokens: 100,
    completion_tokens: 20,
    total_tokens: 120,
    cost: 0,
    completion_tokens_details: { reasoning_tokens: 0 },
    opencode: { billing_source: "go", list_cost: 0, tokens: { reasoning: 0 } },
  };
  const frame = (choices: unknown[], extra: Record<string, unknown> = {}) =>
    "data: " + JSON.stringify({ id, model, object: "chat.completion.chunk", choices, ...extra }) + "\n\n";
  return (
    frame([{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: call.id, type: "function", function: { name: call.name, arguments: call.argumentsJson } }] }, finish_reason: null }]) +
    frame([{ index: 0, delta: {}, finish_reason: "tool_calls" }]) +
    frame([], { usage }) +
    "data: [DONE]\n\n"
  );
}

function makeTextSse(content: string) {
  const id = "chatcmpl-" + randomUUID();
  const usage = {
    prompt_tokens: 100,
    completion_tokens: 10,
    total_tokens: 110,
    cost: 0,
    completion_tokens_details: { reasoning_tokens: 0 },
    opencode: { billing_source: "go", list_cost: 0, tokens: { reasoning: 0 } },
  };
  const frame = (choices: unknown[], extra: Record<string, unknown> = {}) =>
    "data: " + JSON.stringify({ id, model, object: "chat.completion.chunk", choices, ...extra }) + "\n\n";
  return (
    frame([{ index: 0, delta: { role: "assistant", content }, finish_reason: null }]) +
    frame([{ index: 0, delta: {}, finish_reason: "stop" }]) +
    frame([], { usage }) +
    "data: [DONE]\n\n"
  );
}

function makeRunDir(root: string, options: {
  condition: typeof prokV6Condition | typeof prokV7Condition;
  phase: "smoke" | "formal";
  includeFeedback?: "observed" | "unobserved" | "none";
  incomplete?: boolean;
}) {
  const runId = randomUUID();
  const cohort = "offline-prok-v7-b";
  const nativeRuntime = { kind: "prokbot", memoryObserver: pin };
  const runtimeDigest = bound(nativeRuntime);
  const profile = comparisonProfile({
    system: options.condition === prokV7Condition ? prokV7System : prokV6System,
    phase: options.phase,
    cohort,
    endpoint: "http://127.0.0.1:49152/chat/completions",
    runtimeDigest,
    rehearsalWorkProfile: goWorkRoute.profile,
  });
  const controlBytes = fs.readFileSync(profile.controlSuite.path, "utf8");
  const controlSuite = { ...JSON.parse(controlBytes), sha256: profile.controlSuite.sha256, sourceBytes: controlBytes };
  const cfg = { ...profile, controlSuite, maxWorkloadCalls: options.phase === "smoke" ? 12 : 48 };
  const eventText = cfg.timeline[0].text;
  const factContent = "Cedar delivery uses Harbor station and pickup code KITE-814";
  const routing = prokGoRoutingBinding(runId, cohort, bot, options.condition);
  const goRoutingWire = {
    bindingDigest: bound(routing),
    inbound: { "x-opencode-session": null, "user-agent": "undici" },
    outbound: routing.headers,
  };
  const opDir = path.join(repository, "test_case/online/benchmark/operator");
  const implementation = Object.fromEntries(
    fs.readdirSync(opDir)
      .filter((f) => /\.(?:ts|py|mjs|txt|json)$/.test(f))
      .sort()
      .map((f) => [f, sha(fs.readFileSync(path.join(opDir, f)))]),
  );
  const m: any = {
    version: 1,
    config: cfg,
    source: "0".repeat(40),
    sut: { commit: "0".repeat(40) },
    suite: { id: cfg.case, timeline: cfg.timeline },
    implementation,
    nativeRuntime,
    nativeSources: nativeSourceDigests("prokbot", options.condition),
    judgePolicy: atomicPolicy,
    atomicRules,
    temperature: { requested: "NOT_SENT", effective: "UNKNOWN" },
    referenceDigest: bound(cfg.timeline.filter((e: any) => e.type === "question").map((e: any) => e.reference)),
    readerRelease: null,
    provider: goWorkRoute.provider,
    workRoute: goWorkRoute,
    workEffort: "low",
    publishedModel: cfg.comparison.release.model,
    workModel: goWorkRoute.model,
    judgeModel: "scripted-judge",
    effort: null,
    protocol: 1,
    tariff: null,
    maxWireBytes: 524288,
    maxOutput: 49152,
    rubricSource: sha(fs.readFileSync(path.join(repository, "test_case/online/benchmark/stage-c-visibility-rubric.ts"))),
    attempts: 1,
    workLimits: { ...workLimits, contextTokens: 65_536 },
    targetContract: 2,
    judgeAllowances: options.phase === "formal" ? { original: 20, diagnostic: 20 } : { original: 0, diagnostic: 0 },
    nativeOutputPolicy: prokGoOutputPolicy,
    nativeV5Policy: { executableTools: prokV5Names },
    nativeV6MemoryPolicy: v6Policy,
    ...(options.condition === prokV7Condition ? { nativeV7FeedbackPolicy: v7Policy } : {}),
    goRoutingPolicy: prokGoRoutingPolicy,
  };

  const feedbackMode = options.includeFeedback ?? "none";
  const rows: ProkV5EvidenceRow[] = [];
  const pushRow = (kind: ProkV5EvidenceRow["kind"], ms: number, records: NativeMemoryReceipt[] = [], probe?: ProkV5EvidenceRow["probe"] & { observedRequest?: string }) => {
    const row: ProkV5EvidenceRow = {
      ordinal: rows.length + 1,
      run: runId,
      agent: bot,
      device: "device",
      sequence: 1,
      eventText,
      kind,
      snapshot: makeSnapshot(ms, eventText, factContent, records),
      ...(probe ? { probe } : {}),
    };
    rows.push(row);
    return row;
  };

  fs.mkdirSync(root, { recursive: true });
  const writeRaw = (rel: string, data: string | object) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
    return sha(fs.readFileSync(file));
  };

  seal(path.join(root, "manifest.json"), m);
  seal(path.join(root, "references.json"), { canary: randomUUID(), references: questions(m.suite, []).map((q) => q.item) });
  seal(path.join(root, "native/go-routing.json"), routing);

  const processId = "host-" + sha(JSON.stringify([host.containerId, host.pid, host.startedAt]));
  const beginRow = pushRow("begin", 0);
  const startup = {
    ready: true,
    denied: 0,
    isolation: {
      positive: true,
      denied: true,
      evidence: {
        guest: {
          hostContainer: host,
          bot: { agentId: bot },
          device: { deviceId: "device" },
          operatorSettings: { sandMultitask: "0", contextWindowTokens: 65_536, summaryThresholdTokens: 56_000 },
          memoryObserver: beginRow.snapshot.memoryObserver,
          memoryObserverReadyLatencyMs: 20,
        },
      },
    },
    identity: { process: processId, session: "device", store: "store-fixture", conversation: bot, cursor: "server-id-unobserved" },
  };
  seal(path.join(root, "native/start-1.json"), startup);

  let reservationOrdinal = 0;
  const userMessage = { role: "user", content: `<user_query>\n[t0u]\n${eventText}\n</user_query>` };
  const feedback = options.condition === prokV7Condition;
  const witnessAt = (ordinal: number) => ({ ordinal, outcomes: prokV5ProbeOutcomes(rows.slice(0, ordinal), feedback) });

  let invalidReqId: string | undefined;
  let invalidCall: { id: string; name: string; argumentsJson: string } | undefined;
  if (feedbackMode !== "none") {
    invalidReqId = randomUUID();
    invalidCall = { id: "call-missing-type-1", name: "SendToUser", argumentsJson: '{"content":"Preparing fixture reply."}' };
    const req1Body = { model, stream: true, messages: [userMessage] };
    const req1WireHash = writeRaw(`transport/${invalidReqId}.wire`, req1Body);
    writeRaw(`transport/${invalidReqId}.native-wire`, req1Body);
    writeRaw(`transport/${invalidReqId}.request.json`, {
      kind: "workload",
      role: "main_chat",
      sequence: 1,
      mode: "REHEARSAL",
      at: timeAt(10),
      bytes: Buffer.byteLength(JSON.stringify(req1Body)),
      digest: req1WireHash,
      ceiling: 0,
      reservationOrdinal: ++reservationOrdinal,
      nativeCondition: options.condition,
      responseFormat: "sse",
      workRoute: goWorkRoute,
      goRouting: goRoutingWire,
      nativeTurnReceipts: [],
      body: req1Body,
    });
    const sse1 = makeToolSse(invalidCall);
    const sse1Hash = writeRaw(`transport/${invalidReqId}.sse`, sse1);
    const before1 = pushRow("probe", 15, [], {
      stage: "before-release",
      role: "main_chat",
      run: runId,
      agent: bot,
      phase: options.phase,
      sequence: 1,
      request: invalidReqId,
      incomingAddress: "t0u",
      calls: [invalidCall],
      messages: req1Body.messages,
      eventText,
    });
    const parsedUsage = {
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
      cost: 0,
      completion_tokens_details: { reasoning_tokens: 0 },
      opencode: { billing_source: "go", list_cost: 0, tokens: { reasoning: 0 } },
    };
    writeRaw(`transport/${invalidReqId}.response.json`, {
      id: invalidReqId,
      role: "main_chat",
      sequence: 1,
      hold: null,
      disposition: "SETTLED",
      finishReason: "tool_calls",
      contentType: "text/event-stream",
      rawComplete: true,
      rawDigest: sse1Hash,
      workRoute: goWorkRoute,
      models: [model],
      usage: parsedUsage,
      reasoningEvidence: "VERIFIED_ABSENT",
      v5Group: {
        request: invalidReqId,
        calls: [invalidCall],
        incomingAddress: "t0u",
        admission: "NATIVE_INVALID_SEND_MISSING_TYPE",
        before: witnessAt(before1.ordinal),
      },
    });
    writeRaw(`transport/${invalidReqId}.release.json`, {
      request: invalidReqId,
      rawDigest: sse1Hash,
      sequence: 1,
      agent: bot,
      outcome: "DELIVERED",
    });

    if (feedbackMode === "observed") {
      const req2Id = randomUUID();
      const req2Messages = [
        userMessage,
        { role: "assistant", content: "", tool_calls: [{ id: invalidCall.id, type: "function", function: { name: invalidCall.name, arguments: invalidCall.argumentsJson } }] },
        { role: "tool", tool_call_id: invalidCall.id, content: wrappedMissingType },
      ];
      const req2Body = { model, stream: true, messages: req2Messages };
      const req2WireHash = writeRaw(`transport/${req2Id}.wire`, req2Body);
      writeRaw(`transport/${req2Id}.native-wire`, req2Body);
      const after1 = pushRow("probe", 25, [], {
        stage: "after-result",
        role: "main_chat",
        run: runId,
        agent: bot,
        phase: options.phase,
        sequence: 1,
        request: invalidReqId,
        observedRequest: req2Id,
        incomingAddress: "t0u",
        resultStart: 1,
        calls: [invalidCall],
        messages: req2Messages,
        eventText,
      });
      writeRaw(`transport/${invalidReqId}.effects.json`, {
        request: invalidReqId,
        sequence: 1,
        agent: bot,
        observedRequest: req2Id,
        witness: witnessAt(after1.ordinal),
      });
      const receipt1 = {
        request: invalidReqId,
        callId: invalidCall.id,
        index: 0,
        originSequence: 1,
        role: "main_chat",
        tool: "SendToUser",
        reasoning: "VERIFIED_ABSENT",
        resultSha256: sha(wrappedMissingType),
      };
      writeRaw(`transport/${req2Id}.request.json`, {
        kind: "workload",
        role: "main_chat",
        sequence: 1,
        mode: "REHEARSAL",
        at: timeAt(26),
        bytes: Buffer.byteLength(JSON.stringify(req2Body)),
        digest: req2WireHash,
        ceiling: 0,
        reservationOrdinal: ++reservationOrdinal,
        nativeCondition: options.condition,
        responseFormat: "sse",
        workRoute: goWorkRoute,
        goRouting: goRoutingWire,
        nativeTurnReceipts: [receipt1],
        body: req2Body,
      });
      const validCall = { id: "call-valid-send-1", name: "SendToUser", argumentsJson: '{"type":"text","content":"Harbor station and KITE-814 noted."}' };
      const sse2 = makeToolSse(validCall);
      const sse2Hash = writeRaw(`transport/${req2Id}.sse`, sse2);
      const before2 = pushRow("probe", 30, [], {
        stage: "before-release",
        role: "main_chat",
        run: runId,
        agent: bot,
        phase: options.phase,
        sequence: 1,
        request: req2Id,
        incomingAddress: "t0u",
        calls: [validCall],
        messages: req2Messages,
        eventText,
      });
      writeRaw(`transport/${req2Id}.response.json`, {
        id: req2Id,
        role: "main_chat",
        sequence: 1,
        hold: null,
        disposition: "SETTLED",
        finishReason: "tool_calls",
        contentType: "text/event-stream",
        rawComplete: true,
        rawDigest: sse2Hash,
        workRoute: goWorkRoute,
        models: [model],
        usage: parsedUsage,
        reasoningEvidence: "VERIFIED_ABSENT",
        v5Group: {
          request: req2Id,
          calls: [validCall],
          incomingAddress: "t0u",
          admission: "SCOPED_EXECUTABLE",
          before: witnessAt(before2.ordinal),
        },
      });
      writeRaw(`transport/${req2Id}.release.json`, {
        request: req2Id,
        rawDigest: sse2Hash,
        sequence: 1,
        agent: bot,
        outcome: "DELIVERED",
      });

      const req3Id = randomUUID();
      const req3Messages = [
        ...req2Messages,
        { role: "assistant", content: "", tool_calls: [{ id: validCall.id, type: "function", function: { name: validCall.name, arguments: validCall.argumentsJson } }] },
        { role: "tool", tool_call_id: validCall.id, content: wrappedSent },
      ];
      const req3Body = { model, stream: true, messages: req3Messages };
      const req3WireHash = writeRaw(`transport/${req3Id}.wire`, req3Body);
      writeRaw(`transport/${req3Id}.native-wire`, req3Body);
      const after2 = pushRow("probe", 35, [], {
        stage: "after-result",
        role: "main_chat",
        run: runId,
        agent: bot,
        phase: options.phase,
        sequence: 1,
        request: req2Id,
        observedRequest: req3Id,
        incomingAddress: "t0u",
        resultStart: 3,
        calls: [validCall],
        messages: req3Messages,
        eventText,
      });
      writeRaw(`transport/${req2Id}.effects.json`, {
        request: req2Id,
        sequence: 1,
        agent: bot,
        observedRequest: req3Id,
        witness: witnessAt(after2.ordinal),
      });
      const receipt2 = {
        request: req2Id,
        callId: validCall.id,
        index: 0,
        originSequence: 1,
        role: "main_chat",
        tool: "SendToUser",
        reasoning: "VERIFIED_ABSENT",
        resultSha256: sha(wrappedSent),
      };
      writeRaw(`transport/${req3Id}.request.json`, {
        kind: "workload",
        role: "main_chat",
        sequence: 1,
        mode: "REHEARSAL",
        at: timeAt(36),
        bytes: Buffer.byteLength(JSON.stringify(req3Body)),
        digest: req3WireHash,
        ceiling: 0,
        reservationOrdinal: ++reservationOrdinal,
        nativeCondition: options.condition,
        responseFormat: "sse",
        workRoute: goWorkRoute,
        goRouting: goRoutingWire,
        nativeTurnReceipts: [receipt1, receipt2],
        body: req3Body,
      });
      const sse3 = makeTextSse("Done.");
      const sse3Hash = writeRaw(`transport/${req3Id}.sse`, sse3);
      writeRaw(`transport/${req3Id}.response.json`, {
        id: req3Id,
        role: "main_chat",
        sequence: 1,
        hold: null,
        disposition: "SETTLED",
        finishReason: "stop",
        contentType: "text/event-stream",
        rawComplete: true,
        rawDigest: sse3Hash,
        workRoute: goWorkRoute,
        models: [model],
      });
    }
  }

  let settledEvent = false;
  if (feedbackMode !== "unobserved") {
    pushRow("delivered", 50);
    pushRow("drain-open", 60);
    const extractReqId = randomUUID();
    const factId = createHash("sha1").update(factContent.toLowerCase()).digest("hex").slice(0, 16);
    const extractMessages = [
      {
        role: "user",
        content: JSON.stringify({
          newEvidence: [{ id: sourceId, user: eventText, occurredAt: baseMs + 50 }],
          currentMemories: [{ id: factId, content: factContent, kind: "profile" }],
        }),
      },
    ];
    const extractBody = {
      messages: extractMessages,
      model,
      reasoning_effort: "low",
      stream: true,
      stream_options: { include_usage: true },
      thinking: { type: "enabled" },
    };
    const extractWireHash = writeRaw(`transport/${extractReqId}.wire`, extractBody);
    writeRaw(`transport/${extractReqId}.native-wire`, extractBody);
    const extInput = pushRow("probe", 70, [], {
      stage: "request",
      role: "memory_extraction",
      run: runId,
      agent: bot,
      phase: options.phase,
      sequence: 1,
      request: extractReqId,
      calls: [],
      messages: extractMessages,
      eventText,
    });
    writeRaw(`transport/${extractReqId}.request.json`, {
      kind: "workload",
      role: "memory_extraction",
      sequence: 1,
      mode: "REHEARSAL",
      at: timeAt(71),
      bytes: Buffer.byteLength(JSON.stringify(extractBody)),
      digest: extractWireHash,
      ceiling: 0,
      reservationOrdinal: ++reservationOrdinal,
      nativeCondition: options.condition,
      responseFormat: "sse",
      workRoute: goWorkRoute,
      goRouting: goRoutingWire,
      nativeTurnReceipts: [],
      v5ExtractionInput: witnessAt(extInput.ordinal),
      body: extractBody,
    });
    const extSse = makeTextSse(emptyProposal);
    const extSseHash = writeRaw(`transport/${extractReqId}.sse`, extSse);
    const extBefore = pushRow("probe", 80, [], {
      stage: "before-release",
      role: "memory_extraction",
      run: runId,
      agent: bot,
      phase: options.phase,
      sequence: 1,
      request: extractReqId,
      calls: [],
      messages: extractMessages,
      modelText: emptyProposal,
      eventText,
    });
    writeRaw(`transport/${extractReqId}.response.json`, {
      id: extractReqId,
      role: "memory_extraction",
      sequence: 1,
      hold: null,
      disposition: "SETTLED",
      finishReason: "stop",
      contentType: "text/event-stream",
      rawComplete: true,
      rawDigest: extSseHash,
      workRoute: goWorkRoute,
      models: [model],
      v5ExtractionRelease: witnessAt(extBefore.ordinal),
    });
    const extSettled = pushRow("probe", 90, [], {
      stage: "settled",
      role: "memory_extraction",
      run: runId,
      agent: bot,
      phase: options.phase,
      sequence: 1,
      request: extractReqId,
      calls: [],
      messages: extractMessages,
      modelText: emptyProposal,
      eventText,
    });
    writeRaw(`transport/${extractReqId}.settled.json`, {
      request: extractReqId,
      rawDigest: extSseHash,
      role: "memory_extraction",
      sequence: 1,
      witness: witnessAt(extSettled.ordinal),
    });
    pushRow("drain", 100, [makeReceipt()]);
    const mainSettled = pushRow("probe", 105, [makeReceipt()], {
      stage: "settled",
      role: "main_chat",
      run: runId,
      agent: bot,
      phase: options.phase,
      sequence: 1,
      request: "",
      calls: [],
      messages: [],
      eventText,
    });
    const verifiedFacts = verifyProkV5Evidence(rows, pin, feedback);
    seal(path.join(root, "native/drain-1.json"), {
      sequence: 1,
      quiescent: true,
      evidence: { nativeMemory: verifiedFacts[1] },
    });
    seal(path.join(root, "epochs/1.opened.json"), { sequence: 1, at: timeAt(0) });
    const sends: Record<string, number> = { memory_extraction: 1, ...(feedbackMode === "observed" ? { main_chat: 3 } : {}) };
    writeRaw("epochs/1.json", { sequence: 1, sends });
    writeRaw("epochs/1.v5-settlement.json", { sequence: 1, witness: witnessAt(mainSettled.ordinal) });
    settledEvent = true;
  }

  for (const row of rows) {
    seal(path.join(root, `native/v5-observation-${row.ordinal}.json`), row);
  }

  const events: any[] = [];
  if (settledEvent) {
    const eventId = randomUUID();
    const input = { id: eventId, sequence: 1, text: eventText };
    const obs = { id: eventId, sequence: 1, inputId: "inp-1", messages: [{ text: "Noted Harbor station and KITE-814." }], calls: [], effects: [] };
    save(path.join(root, "events/0.input.json"), input);
    save(path.join(root, "events/0.observation.json"), obs);
    seal(path.join(root, "events/0.ack.json"), { sequence: 1, input: bound(input), observation: bound(obs), inputId: obs.inputId });
    events.push(obs);
  }

  const execution = { schema: 2, id: runId, manifest: m, events, partial: true, durationMs: 120 };
  seal(path.join(root, "execution.json"), execution);
  return { root, runId, execution, manifest: m, invalidReqId, invalidCall, routing };
}

function buildComparisonSnapshot(root: string, m: any, execution: any) {
  const condition = m.config.comparison.nativeCondition;
  const route = openSeal(path.join(root, "native/go-routing.json"));
  const archive = condition === prokV7Condition
    ? verifyProkFeedbackArchive(root, execution, route.conversation)
    : { nativeMaintenance: verifyProkMaintenanceArchive(root, execution, route.conversation) };
  return {
    mode: "REHEARSAL",
    phase: m.config.comparison.phase,
    target: m.config.target,
    limits: { ...m.workLimits, outputTokens: null },
    judgeAllowances: m.judgeAllowances,
    release: m.config.comparison.release,
    workRoute: m.workRoute,
    catalogueCheck: null,
    identityBasis: "RETURNED_ALIAS_OR_DIFFERENT_ID; RELEASE_NOT_ATTESTED_BY_RESPONSE",
    tariff: null,
    rolePolicy: m.config.comparison.roles,
    prokNativeContext: prokZeroSettings(condition),
    nativeCondition: condition,
    nativeWirePolicy: null,
    nativeV5Policy: m.nativeV5Policy,
    nativeRefusals: [],
    nativeOutputPolicy: m.nativeOutputPolicy,
    outputLimit: "Go main chat and synthesis omit the output cap; the effective default is unknown. Published capacity is a ceiling, not a default. Summary and automatic review send native caps of 32000 and 16000. Not matched 4096.",
    runtime: m.nativeRuntime,
    ...archive,
    events: [],
    isolation: openSeal(path.join(root, "native/start-1.json")),
    boundary: null,
    mechanism: null,
    autoReview: null,
    goRouting: { policy: m.goRoutingPolicy, binding: route },
    stop: null,
    firstDispatchFailure: null,
    roles: [],
    limitation: condition === prokV7Condition
      ? "One ordered trajectory; retained history and native retrieval are not interchangeable. Unreported costs or mechanism observations are unknown. v7 native validation feedback covers only singleton missing-type SendToUser calls with unchanged [3,3] smoke main_chat headroom and unchanged role/deadline budgets; Secretary's pinned pi agent loop turns any argument-validation failure into a model-visible tool error."
      : "One ordered trajectory; retained history and native retrieval are not interchangeable. Unreported costs or mechanism observations are unknown.",
  };
}

function resealBundleMember(bundleDir: string, memberName: string, mutate: (data: any) => void) {
  const file = path.join(bundleDir, memberName);
  const data = openSeal(file);
  mutate(data);
  fs.rmSync(file);
  seal(file, data);
  const indexFile = path.join(bundleDir, "bundle.json");
  const index = openSeal(indexFile);
  index.members[memberName] = sha(fs.readFileSync(file));
  fs.rmSync(indexFile);
  seal(indexFile, index);
}

async function withEnv<T>(overrides: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(overrides)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("v7 exports, shared receipt predicate, family membership, routing, sources and profile parity", () => {
  assert.equal(prokV7System, "prokbot-go-native-batch-56000-feedback");
  assert.equal(prokV7Condition, "prokbot-go-native-batch-56000-feedback-v7");
  assert.equal(isProkReceiptCondition(prokV6Condition), true);
  assert.equal(isProkReceiptCondition(prokV7Condition), true);
  for (const nonReceipt of [prokV5Condition, prokZeroCondition, prokZeroHighCondition, prokMultitaskOffCondition, prokGoRoutingCondition, "prokbot-native-wire-v1", "", undefined, null]) {
    assert.equal(isProkReceiptCondition(nonReceipt), false, String(nonReceipt));
  }
  assert.equal(isProkV5Family(prokV5Condition), true);
  assert.equal(isProkV5Family(prokV6Condition), true);
  assert.equal(isProkV5Family(prokV7Condition), true);
  assert.equal(isProkV5Family(prokZeroHighCondition), false);
  assert.equal(isProkRouted(prokV7Condition), true);
  assert.equal(isProkGoReview(prokV7Condition), true);
  assert.deepEqual(prokZeroSettings(prokV7Condition), { contextWindowTokens: 65_536, summaryThresholdTokens: 56_000 });

  const run = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  assert.deepEqual(
    prokGoRoutingBinding(run, "v7-parity", bot, prokV7Condition),
    prokGoRoutingBinding(run, "v7-parity", bot, prokV6Condition),
  );
  assert.deepEqual(
    prokGoRoutingBinding(run, "v7-parity", bot, prokV7Condition),
    prokGoRoutingBinding(run, "v7-parity", bot, prokV5Condition),
  );

  const v5Sources = nativeSourceDigests("prokbot", prokV5Condition);
  const v6Sources = nativeSourceDigests("prokbot", prokV6Condition);
  const v7Sources = nativeSourceDigests("prokbot", prokV7Condition);
  assert.deepEqual(v7Sources, v6Sources);
  assert.ok(Object.hasOwn(v7Sources, prokObserverSource) && Object.hasOwn(v7Sources, prokReceiptSource));
  assert.ok(!Object.hasOwn(v5Sources, prokObserverSource) && !Object.hasOwn(v5Sources, prokReceiptSource));

  for (const phase of ["smoke", "formal"] as const) {
    const opts = {
      phase,
      cohort: "v7-profile-parity",
      endpoint: "http://127.0.0.1:49152/chat/completions",
      runtimeDigest: "a".repeat(64),
      rehearsalWorkProfile: goWorkRoute.profile,
    };
    const p6 = comparisonProfile({ ...opts, system: prokV6System });
    const p7 = comparisonProfile({ ...opts, system: prokV7System });
    validateComparison(p7);
    assert.equal(p7.comparison.nativeCondition, prokV7Condition);
    assert.equal(p6.comparison.nativeCondition, prokV6Condition);
    assert.deepEqual(p7.comparison.roles, p6.comparison.roles);
    assert.equal(p7.workloadCallsPerEvent, p6.workloadCallsPerEvent);
    assert.equal(p7.maxJudgeCalls, p6.maxJudgeCalls);
    assert.equal(p7.timeoutSeconds, p6.timeoutSeconds);
    if (phase === "smoke") {
      assert.deepEqual(p7.comparison.roles.main_chat.allocations, [3, 3]);
      assert.deepEqual(p7.comparison.roles.auto_review.allocations, [1, 0]);
    }
  }

  // Validation feedback never satisfies smokeMechanism without real maintenance and recall.
  const token = "D-SMOKE-0123456789ABCDEF";
  const boundary: any = {
    kind: "same-conversation-reconnect",
    sequence: 1,
    before: { process: "p1", session: "d", store: "s", conversation: bot, cursor: "c" },
    after: { process: "p2", session: "d", store: "s", conversation: bot, cursor: "c" },
    evidence: {
      smoke: {
        executorRoundTrip: { id: "sh1", reviewRequest: "rev1", executorArchitecture: "x86_64" },
        maintenance: { requests: ["m1"] },
        linkedStoreChange: { digest: "abc" },
        autoReview: { verdict: "ALLOW", agent: bot, callId: "sh1", request: "rev1" },
        nativeMemory: { maintenance: "EMPTY_PROPOSAL_COMPLETED", persistence: "EXPLICIT_TOOL_WRITE", sequence: 1, bot, sourceEvidenceIds: [sourceId] },
      },
    },
  };
  const events: any[] = [
    { id: "e1", sequence: 1, inputId: "i1", messages: [{ text: "ok" }], calls: [], effects: [], native: { bot } },
    { id: "e2", sequence: 2, inputId: "i2", messages: [{ text: `Code is ${token}` }], calls: [], effects: [], native: { bot } },
  ];
  assert.equal(smokeMechanism("same-conversation-reconnect", events, boundary, prokV7Condition, token).kind, "same-conversation-reconnect");
  const badBoundary = structuredClone(boundary);
  badBoundary.evidence.smoke.nativeMemory.maintenance = "NATIVE_VALIDATION_ERROR_OBSERVED";
  assert.throws(() => smokeMechanism("same-conversation-reconnect", events, badBoundary, prokV7Condition, token), /PROKBOT_V5_SMOKE_MAINTENANCE_UNPROVEN/);
});

test("old v5/v6 JSON policies remain byte-immutable and v7 policy/files classify as NEW_GROUP without breaking v5/v6/Secretary", () => {
  const opDir = path.join(repository, "test_case/online/benchmark/operator");
  assert.equal(sha(fs.readFileSync(path.join(opDir, "prok-v5-arguments.json"))), "8eb89c3631a4e14434d74eb03216eded7d067e9cc9f87f0f2df98c73ada1fe47");
  assert.equal(sha(fs.readFileSync(path.join(opDir, "prok-v5-memory.json"))), "481957aa42898a2df66834d1039355c14a30d4892da2d2a233b4037ea71f0fdc");
  assert.equal(sha(fs.readFileSync(path.join(opDir, "prok-v5-tools.json"))), "67d2a58da88c7dce3c897cc7886c42e81fab9366293a762ce3d7eb4e6f1e2a14");
  const v6Hash = sha(fs.readFileSync(path.join(opDir, "prok-v6-memory.json")));
  assert.equal(v6Hash, "afa28d4e5ef057acdbef2110f99ec71a244eafcd565c0ea2f25388ff946b278d");

  assert.equal(v7Policy.condition, prokV7Condition);
  assert.equal(v7Policy.inheritsCondition, prokV6Condition);
  assert.equal(v7Policy.inheritsV6MemoryPolicySha256, v6Hash);
  assert.equal(v7Policy.nativeValidationFeedback, true);
  assert.equal(v7Policy.admittedShape.singletonOnly, true);
  assert.equal(v7Policy.admittedShape.tool, "SendToUser");
  assert.equal(v7Policy.admittedShape.expectedNativeError, prokMissingTypeError);
  assert.match(v7Policy.resultAndAccounting, /\[3,3\] smoke main_chat headroom/);
  assert.match(v7Policy.limitations.secretaryAsymmetry, /pi agent loop/i);

  const baseSlot = (condition: string, includeV7Files = true): ExperimentEvidence => ({
    repeat: 1,
    parent: null,
    durationMs: 1,
    expectedQuestionIds: [],
    canonicalIndexSha256: null,
    manifest: {
      version: 1,
      source: "s",
      sut: { commit: "sut" },
      suite: "q",
      workModel: "m",
      judgeModel: "j",
      judgePolicy: "p",
      provider: "opencode-go",
      config: { target: "native", workload: "deepseek", comparison: { nativeCondition: condition } },
      implementation: {
        "prok-v5-archive.ts": "h",
        "prok-v5-arguments.json": "h",
        "prok-v5-evidence.ts": "h",
        "prok-v5-memory.json": "h",
        "prok-v5-policy.ts": "h",
        "prok-v5-tools.json": "h",
        "prok-v5-turns.ts": "h",
        ...(isProkReceiptCondition(condition) ? { "prok-v6-memory.json": "h6" } : {}),
        ...(includeV7Files ? { "prok-v7-feedback.json": "h7j", "prok-v7-feedback.ts": "h7t" } : {}),
      },
      nativeV5Policy: {},
      ...(isProkReceiptCondition(condition) ? { nativeV6MemoryPolicy: v6Policy } : {}),
      ...(condition === prokV7Condition ? { nativeV7FeedbackPolicy: v7Policy } : {}),
    },
    report: {
      schema: 2,
      questions: [],
      promptSha256: "p",
      requests: [
        { kind: "workload", role: "main_chat", models: ["m"], servedIdentity: { fingerprint: "fp" } },
        { kind: "judge", models: ["j"], servedIdentity: { fingerprint: "fp" } },
      ],
    },
  });

  const s7a = baseSlot(prokV7Condition);
  const s7b = structuredClone(s7a);
  assert.equal(describeCompatibility(s7a, s7b).action, "COMPATIBLE");

  for (const [label, mutate] of [
    ["manifest.nativeV6MemoryPolicy", (s: any) => { s.manifest.nativeV6MemoryPolicy = { ...v6Policy, retest: "changed" }; }],
    ["implementation.prok-v6-memory.json", (s: any) => { s.manifest.implementation["prok-v6-memory.json"] = "changed"; }],
    ["manifest.nativeV7FeedbackPolicy", (s: any) => { s.manifest.nativeV7FeedbackPolicy = { ...v7Policy, retest: "changed" }; }],
    ["implementation.prok-v7-feedback.json", (s: any) => { s.manifest.implementation["prok-v7-feedback.json"] = "changed"; }],
    ["implementation.prok-v7-feedback.ts", (s: any) => { s.manifest.implementation["prok-v7-feedback.ts"] = "changed"; }],
  ] as const) {
    const edited = structuredClone(s7a);
    mutate(edited);
    const compat = describeCompatibility(s7a, edited);
    assert.equal(compat.fields.find((f) => f.field === label)?.action, "NEW_GROUP", label);
    assert.equal(compat.action, "NEW_GROUP", label);
  }

  for (const key of ["prok-v6-memory.json", "prok-v7-feedback.json", "prok-v7-feedback.ts"]) {
    const missing = structuredClone(s7a);
    delete missing.manifest.implementation[key];
    assert.equal(describeCompatibility(s7a, missing).action, "REFERENCE_ONLY", "missing " + key);
  }
  const missingV7Rule = structuredClone(s7a);
  delete missingV7Rule.manifest.nativeV7FeedbackPolicy;
  assert.equal(describeCompatibility(s7a, missingV7Rule).action, "REFERENCE_ONLY");

  const s6 = baseSlot(prokV6Condition);
  assert.equal(describeCompatibility(s6, s7a).action, "NEW_GROUP");

  // Unexpected v7 policy on a v6 slot fails closed to REFERENCE_ONLY.
  const forgedV6 = structuredClone(s6);
  forgedV6.manifest.nativeV7FeedbackPolicy = v7Policy;
  assert.equal(describeCompatibility(s6, forgedV6).action, "REFERENCE_ONLY");

  // Secretary runs are unaffected by v7 files under native-batch edition, and fail closed under earlier editions.
  const secA = baseSlot(prokV5Condition);
  secA.manifest.config.target = "secretary";
  delete secA.manifest.config.comparison.nativeCondition;
  delete secA.manifest.nativeV5Policy;
  const secB = structuredClone(secA);
  secB.manifest.implementation["prok-v7-feedback.ts"] = "other-t";
  secB.manifest.implementation["prok-v7-feedback.json"] = "other-j";
  assert.equal(describeCompatibility(secA, secB).action, "COMPATIBLE");
  assert.equal(describeCompatibility(secA, secB, "counterexample").action, "REFERENCE_ONLY");
});

test("verifyProkFeedbackArchive runs full maintenance/archive checks before deriving observed and unobserved summaries", (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v7-wrapper-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const obsDir = path.join(root, "observed");
  const obs = makeRunDir(obsDir, { condition: prokV7Condition, phase: "formal", includeFeedback: "observed" });
  const derived = verifyProkFeedbackArchive(obsDir, obs.execution, bot);
  assert.equal(derived.nativeMaintenance.length, 1);
  assert.equal(derived.nativeMaintenance[0].maintenance, "EMPTY_PROPOSAL_COMPLETED");
  assert.deepEqual(derived.nativeValidationFeedback, {
    admitted: 1,
    observed: 1,
    unobserved: 0,
    calls: [{
      request: obs.invalidReqId!,
      callId: obs.invalidCall!.id,
      sequence: 1,
      role: "main_chat",
      admission: "NATIVE_INVALID_SEND_MISSING_TYPE",
      outcome: "NATIVE_VALIDATION_ERROR_OBSERVED",
      argumentsSha256: sha(obs.invalidCall!.argumentsJson),
      resultSha256: sha(wrappedMissingType),
    }],
  });

  // Frozen v7 policy tamper fails closed.
  const badV7Policy = structuredClone(obs.execution);
  badV7Policy.manifest.nativeV7FeedbackPolicy = { ...v7Policy, nativeValidationFeedback: false };
  assert.throws(() => verifyProkFeedbackArchive(obsDir, badV7Policy, bot), /PROKBOT_V7_FROZEN_FEEDBACK_POLICY_DIFFERS/);

  // Inherited v6 policy and observer pin checks stay active on v7.
  const badV6Policy = structuredClone(obs.execution);
  badV6Policy.manifest.nativeV6MemoryPolicy = { ...v6Policy, observeMemoryCompletion: false };
  assert.throws(() => verifyProkFeedbackArchive(obsDir, badV6Policy, bot), /PROKBOT_V6_FROZEN_MEMORY_POLICY_DIFFERS/);

  const badObserver = structuredClone(obs.execution);
  badObserver.manifest.nativeRuntime.memoryObserver.observerSha256 = "0".repeat(64);
  assert.throws(() => verifyProkFeedbackArchive(obsDir, badObserver, bot), /PROKBOT_V6_FROZEN_OBSERVER_DIFFERS/);

  // Non-feedback condition (v6) refuses shared verifyProkFeedbackArchive and legacy v7-only reader.
  const v6Dir = path.join(root, "v6");
  const v6 = makeRunDir(v6Dir, { condition: prokV6Condition, phase: "formal", includeFeedback: "none" });
  assert.throws(() => verifyProkFeedbackArchive(v6Dir, v6.execution, bot), /PROKBOT_FEEDBACK_CONDITION_REQUIRED/);
  assert.throws(() => readProkV7FeedbackSummary(v6Dir, v6.execution), /PROKBOT_V7_FEEDBACK_CONDITION_REQUIRED/);

  // Stopped-prefix unobserved feedback keeps exact pending provenance without delivery/maintenance credit.
  const unobsDir = path.join(root, "unobserved");
  const unobs = makeRunDir(unobsDir, { condition: prokV7Condition, phase: "smoke", includeFeedback: "unobserved" });
  const partialDerived = verifyProkFeedbackArchive(unobsDir, unobs.execution, bot);
  assert.deepEqual(partialDerived.nativeMaintenance, []);
  assert.deepEqual(partialDerived.nativeValidationFeedback, {
    admitted: 1,
    observed: 0,
    unobserved: 1,
    calls: [{
      request: unobs.invalidReqId!,
      callId: unobs.invalidCall!.id,
      sequence: 1,
      role: "main_chat",
      admission: "NATIVE_INVALID_SEND_MISSING_TYPE",
      outcome: "NATIVE_VALIDATION_PENDING",
      argumentsSha256: sha(unobs.invalidCall!.argumentsJson),
      resultSha256: null,
    }],
  });

  // Prerequisite enforcement: breaking extraction settlement rejects before returning feedback summary.
  const extSettled = fs.readdirSync(path.join(obsDir, "transport")).find((f) => f.endsWith(".settled.json"))!;
  fs.rmSync(path.join(obsDir, "transport", extSettled));
  assert.throws(() => verifyProkFeedbackArchive(obsDir, obs.execution, bot), /PROKBOT_V5_CLOSED_WITH_OPEN_EXTRACTION/);
});

test("exported v7 formal bundle rejects altered nativeMaintenance and nativeValidationFeedback in BOTH report and target-disabled regrade BEFORE judge dispatch", async (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v7-formal-tamper-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const runDir = path.join(root, "run");
  const run = makeRunDir(runDir, { condition: prokV7Condition, phase: "formal", includeFeedback: "none" });
  await gradeExecution(runDir, false);
  const gradeFolder = path.join(runDir, "grades/original");
  const grade = openSeal(path.join(gradeFolder, "grade.json"));
  seal(path.join(gradeFolder, "accounting.json"), {
    grade: bound(grade),
    claimHistory: null,
    publisher: "0".repeat(40),
    publisherTrackedDirty: false,
    atomicReportVersion: 2,
    qualification: qualificationSummary(runDir, gradeFolder),
    at: timeAt(200),
    requests: meter(runDir),
    failures: [],
    comparison: buildComparisonSnapshot(runDir, run.manifest, run.execution),
  });

  const bundleDir = path.join(root, "bundle");
  pack(runDir, bundleDir);
  verifyBundle(bundleDir);

  // Untampered dual-disabled report succeeds and replays byte-identically with v7 provenance & limitation notes.
  const replay1 = path.join(root, "replay-1");
  const replay2 = path.join(root, "replay-2");
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await operatorCommand("report", ["--bundle", bundleDir, "--grade", "original", "--output", replay1]);
    await operatorCommand("report", ["--bundle", bundleDir, "--grade", "original", "--output", replay2]);
  });
  for (const file of ["report.json", "report.md"]) {
    assert.ok(fs.readFileSync(path.join(replay1, file)).equals(fs.readFileSync(path.join(replay2, file))), file);
  }
  const repJson = JSON.parse(fs.readFileSync(path.join(replay1, "report.json"), "utf8"));
  const repMd = fs.readFileSync(path.join(replay1, "report.md"), "utf8");
  assert.equal(repJson.comparison.nativeCondition, prokV7Condition);
  assert.equal(repJson.comparison.nativeMaintenance[0].maintenance, "EMPTY_PROPOSAL_COMPLETED");
  assert.deepEqual(repJson.comparison.nativeValidationFeedback, { admitted: 0, observed: 0, unobserved: 0, calls: [] });
  assert.match(repJson.comparison.limitation, /\[3,3\] smoke main_chat headroom/);
  assert.match(repJson.comparison.limitation, /pi agent loop/);
  assert.match(repMd, /Native maintenance event 1: EMPTY_PROPOSAL_COMPLETED/);
  assert.match(repMd, /Native validation feedback: 0 admitted · 0 observed · 0 unobserved/);

  // Direct judge-gate check on the untampered exported bundle confirms judge dispatch is reachable when valid.
  const untamperedCopy = path.join(root, "untampered-regrade");
  fs.cpSync(bundleDir, untamperedCopy, { recursive: true });
  verifyBundle(untamperedCopy);
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(
      gradeExecution(untamperedCopy, true),
      /Judge disabled by operator/,
    );
  });

  // Tamper 1: altered nativeMaintenance (with re-sealed accounting.json AND bundle.json).
  const maintTamper = path.join(root, "tamper-maintenance");
  fs.cpSync(bundleDir, maintTamper, { recursive: true });
  resealBundleMember(maintTamper, "grades/original/accounting.json", (acc) => {
    acc.comparison.nativeMaintenance[0].maintenance = "AUTONOMOUS_INSERTED";
  });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(
      operatorCommand("report", ["--bundle", maintTamper, "--grade", "original", "--output", path.join(root, "out-tm")]),
      /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/,
    );
    await assert.rejects(
      operatorCommand("regrade", ["--bundle", maintTamper]),
      /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/,
    );
  });
  assert.deepEqual(fs.readdirSync(path.join(maintTamper, "grades")), ["original"], "regrade must reject before creating any grade directory or dispatching judge");

  // Direct CLI writeReport (without bundle.json) must also reject tampered nativeMaintenance.
  const maintNoBundle = path.join(root, "tamper-maintenance-nobundle");
  fs.cpSync(maintTamper, maintNoBundle, { recursive: true });
  fs.rmSync(path.join(maintNoBundle, "bundle.json"));
  assert.throws(() => writeReport(maintNoBundle, "original", path.join(root, "out-tm-nb")), /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/);

  // Tamper 2: altered nativeValidationFeedback (with re-sealed accounting.json AND bundle.json).
  const fbTamper = path.join(root, "tamper-feedback");
  fs.cpSync(bundleDir, fbTamper, { recursive: true });
  resealBundleMember(fbTamper, "grades/original/accounting.json", (acc) => {
    acc.comparison.nativeValidationFeedback.admitted = 1;
    acc.comparison.nativeValidationFeedback.observed = 1;
  });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(
      operatorCommand("report", ["--bundle", fbTamper, "--grade", "original", "--output", path.join(root, "out-tf")]),
      /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/,
    );
    await assert.rejects(
      operatorCommand("regrade", ["--bundle", fbTamper]),
      /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/,
    );
  });
  assert.deepEqual(fs.readdirSync(path.join(fbTamper, "grades")), ["original"]);

  const fbNoBundle = path.join(root, "tamper-feedback-nobundle");
  fs.cpSync(fbTamper, fbNoBundle, { recursive: true });
  fs.rmSync(path.join(fbNoBundle, "bundle.json"));
  assert.throws(() => writeReport(fbNoBundle, "original", path.join(root, "out-tf-nb")), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);

  // Tamper 3: downgraded comparison.nativeCondition from v7 to v6 (stripping nativeValidationFeedback).
  const downgradeTamper = path.join(root, "tamper-downgrade");
  fs.cpSync(bundleDir, downgradeTamper, { recursive: true });
  resealBundleMember(downgradeTamper, "grades/original/accounting.json", (acc) => {
    acc.comparison.nativeCondition = prokV6Condition;
    delete acc.comparison.nativeValidationFeedback;
  });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(
      operatorCommand("report", ["--bundle", downgradeTamper, "--grade", "original", "--output", path.join(root, "out-td")]),
      /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/,
    );
    await assert.rejects(
      operatorCommand("regrade", ["--bundle", downgradeTamper]),
      /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/,
    );
  });
  assert.deepEqual(fs.readdirSync(path.join(downgradeTamper, "grades")), ["original"]);
});

test("untampered exported v7 formal bundle reaches judge gate through full CLI target-disabled regrade", async (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v7-regrade-positive-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const runDir = path.join(root, "run");
  const run = makeRunDir(runDir, { condition: prokV7Condition, phase: "formal", includeFeedback: "none" });
  await gradeExecution(runDir, false);
  const gradeFolder = path.join(runDir, "grades/original");
  const grade = openSeal(path.join(gradeFolder, "grade.json"));
  seal(path.join(gradeFolder, "accounting.json"), {
    grade: bound(grade),
    claimHistory: null,
    publisher: "0".repeat(40),
    publisherTrackedDirty: false,
    atomicReportVersion: 2,
    qualification: qualificationSummary(runDir, gradeFolder),
    at: timeAt(200),
    requests: meter(runDir),
    failures: [],
    comparison: buildComparisonSnapshot(runDir, run.manifest, run.execution),
  });
  const bundleDir = path.join(root, "bundle");
  pack(runDir, bundleDir);

  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(
      operatorCommand("regrade", ["--bundle", bundleDir]),
      /Judge disabled by operator/,
    );
  });
});

test("v7 report renders per-call feedback provenance and rejects per-call tampering; v6 replay stays clean without v7 fields or lines", async (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v7-v6-replay-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  // v7 formal with observed missing-type feedback renders exact per-call provenance and rejects per-call hash tampering.
  const v7RunDir = path.join(root, "v7-obs-run");
  const v7Run = makeRunDir(v7RunDir, { condition: prokV7Condition, phase: "formal", includeFeedback: "observed" });
  await gradeExecution(v7RunDir, false);
  const v7GradeDir = path.join(v7RunDir, "grades/original");
  const v7Grade = openSeal(path.join(v7GradeDir, "grade.json"));
  seal(path.join(v7GradeDir, "accounting.json"), {
    grade: bound(v7Grade),
    claimHistory: null,
    publisher: "0".repeat(40),
    publisherTrackedDirty: false,
    atomicReportVersion: 2,
    qualification: qualificationSummary(v7RunDir, v7GradeDir),
    at: timeAt(200),
    requests: meter(v7RunDir),
    failures: [],
    comparison: buildComparisonSnapshot(v7RunDir, v7Run.manifest, v7Run.execution),
  });
  const v7Out = path.join(root, "v7-obs-out");
  writeReport(v7RunDir, "original", v7Out);
  const v7Md = fs.readFileSync(path.join(v7Out, "report.md"), "utf8");
  const v7Json = JSON.parse(fs.readFileSync(path.join(v7Out, "report.json"), "utf8"));
  assert.equal(v7Json.comparison.nativeValidationFeedback.admitted, 1);
  assert.equal(v7Json.comparison.nativeValidationFeedback.observed, 1);
  assert.equal(v7Json.comparison.nativeValidationFeedback.unobserved, 0);
  assert.match(v7Md, /Native validation feedback: 1 admitted · 1 observed · 0 unobserved/);
  assert.match(v7Md, new RegExp(`Native validation feedback call event 1: ${v7Run.invalidReqId} · call-missing-type-1 · NATIVE_INVALID_SEND_MISSING_TYPE · NATIVE_VALIDATION_ERROR_OBSERVED · args ${sha(v7Run.invalidCall!.argumentsJson)} · result ${sha(wrappedMissingType)}`));

  const accPath = path.join(v7GradeDir, "accounting.json");
  const tamperedAcc = openSeal(accPath);
  tamperedAcc.comparison.nativeValidationFeedback.calls[0].resultSha256 = "0".repeat(64);
  fs.rmSync(accPath);
  seal(accPath, tamperedAcc);
  assert.throws(() => writeReport(v7RunDir, "original", path.join(root, "v7-obs-bad")), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);

  // Exported v7 smoke and incomplete bundles verify and reject tampered nativeMaintenance and nativeValidationFeedback.
  const smokeRunDir = path.join(root, "v7-smoke-run");
  const smokeRun = makeRunDir(smokeRunDir, { condition: prokV7Condition, phase: "smoke", includeFeedback: "none" });
  seal(path.join(smokeRunDir, "smoke.json"), {
    run: smokeRun.runId,
    execution: bound(smokeRun.execution),
    status: "INCOMPLETE",
    coverage: { planned: 2, observed: 1, graded: 0 },
    comparison: buildComparisonSnapshot(smokeRunDir, smokeRun.manifest, smokeRun.execution),
    requests: meter(smokeRunDir),
  });
  const smokeBundle = path.join(root, "v7-smoke-bundle");
  pack(smokeRunDir, smokeBundle);
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await operatorCommand("report", ["--bundle", smokeBundle, "--grade", "original", "--output", path.join(root, "v7-smoke-out")]);
  });
  const smokeBadMaint = path.join(root, "v7-smoke-bad-maint");
  fs.cpSync(smokeBundle, smokeBadMaint, { recursive: true });
  resealBundleMember(smokeBadMaint, "smoke.json", (s) => { s.comparison.nativeMaintenance = []; });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(operatorCommand("report", ["--bundle", smokeBadMaint, "--output", path.join(root, "v7-smoke-bm")]), /PROKBOT_V6_SMOKE_MAINTENANCE_DIFFERS/);
  });
  const smokeBadFb = path.join(root, "v7-smoke-bad-fb");
  fs.cpSync(smokeBundle, smokeBadFb, { recursive: true });
  resealBundleMember(smokeBadFb, "smoke.json", (s) => { s.comparison.nativeValidationFeedback.unobserved = 1; });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(operatorCommand("report", ["--bundle", smokeBadFb, "--output", path.join(root, "v7-smoke-bf")]), /PROKBOT_V7_SMOKE_FEEDBACK_DIFFERS/);
  });

  // Incomplete formal v7 bundle rejects tampering too.
  const incRunDir = path.join(root, "v7-inc-run");
  const incRun = makeRunDir(incRunDir, { condition: prokV7Condition, phase: "formal", includeFeedback: "none" });
  seal(path.join(incRunDir, "incomplete.json"), {
    run: incRun.runId,
    case: incRun.manifest.config.case,
    status: "INCOMPLETE",
    coverage: { planned: 3, executed: 0, graded: 0 },
    recoveryFormat: 2,
    questions: [],
    firstFailures: [],
    requests: meter(incRunDir),
    comparison: buildComparisonSnapshot(incRunDir, incRun.manifest, incRun.execution),
  });
  const incBundle = path.join(root, "v7-inc-bundle");
  pack(incRunDir, incBundle);
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await operatorCommand("report", ["--bundle", incBundle, "--output", path.join(root, "v7-inc-out")]);
  });
  const incBadFb = path.join(root, "v7-inc-bad-fb");
  fs.cpSync(incBundle, incBadFb, { recursive: true });
  resealBundleMember(incBadFb, "incomplete.json", (inc) => { inc.comparison.nativeValidationFeedback = null; });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(operatorCommand("report", ["--bundle", incBadFb, "--output", path.join(root, "v7-inc-bf")]), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);
  });

  // Historical v6 smoke bundle replay has ZERO v7 fields and ZERO v7 lines.
  const v6RunDir = path.join(root, "v6-smoke-run");
  const v6Run = makeRunDir(v6RunDir, { condition: prokV6Condition, phase: "smoke", includeFeedback: "none" });
  seal(path.join(v6RunDir, "smoke.json"), {
    run: v6Run.runId,
    execution: bound(v6Run.execution),
    status: "INCOMPLETE",
    coverage: { planned: 2, observed: 1, graded: 0 },
    comparison: buildComparisonSnapshot(v6RunDir, v6Run.manifest, v6Run.execution),
    requests: meter(v6RunDir),
  });
  const v6Bundle = path.join(root, "v6-smoke-bundle");
  pack(v6RunDir, v6Bundle);
  const v6Out = path.join(root, "v6-smoke-out");
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await operatorCommand("report", ["--bundle", v6Bundle, "--output", v6Out]);
  });
  const v6Rep = JSON.parse(fs.readFileSync(path.join(v6Out, "report.json"), "utf8"));
  const v6Md = fs.readFileSync(path.join(v6Out, "report.md"), "utf8");
  assert.equal(Object.hasOwn(v6Rep.comparison, "nativeValidationFeedback"), false);
  assert.equal(v6Rep.comparison.limitation, "One ordered trajectory; retained history and native retrieval are not interchangeable. Unreported costs or mechanism observations are unknown.");
  assert.match(v6Md, /Native maintenance event 1: EMPTY_PROPOSAL_COMPLETED/);
  assert.doesNotMatch(v6Md, /Native validation feedback/);
});

test("historical b6022a3 v6 policy compatibility accepts exact archived v6 snapshots and rejects mutations, v7 misuse, and live smoke admission", async (t) => {
  // Exact public b6022a3 prok-v6-memory.json and 41-file operator implementation map from Git.
  const b602V6Policy = {
    condition: "prokbot-go-native-batch-56000-receipt-v6",
    observeMemoryCompletion: true,
    readiness: "Before input and after same-Bot restart, verify the active Host synthesis service is observed and match the in-container wrapper, observer and pinned library to the frozen digests. Readiness is not completion; polling stays inside the existing startup budget.",
    emptyCompletion: "Require exactly one current-event native extraction and no verifier, strictly parsed and delivered changes:[], matching Host boot, Bot and single native source ID, successful native finish and forwarded no-work report, exact evidence/input-memory/change counts and unchanged facts. Record zero autonomous effects, separate explicit persistence and YES/NO/UNKNOWN fact presence in extraction input. Wait only within the existing drain deadline; missing evidence stays UNKNOWN and overlapping attribution stays AMBIGUOUS.",
    nativeFailure: "A bound terminal native failure is sealed as NATIVE_FAILED, with no successful drain or harness retry. A rejected non-empty verification remains UNKNOWN even when the raw native report says rejected.",
    retest: "For v6 only, this rule supersedes the v5 no-repeat wording. Preserve the first run; an authorized implementation retest requires an offline reproducer, corrective diff, re-freeze and recorded repeat decision before answers or scores. A missing receipt requires offline proof that the observer missed an actual native report; native silence and model mistakes are results, not retry reasons. Every formal attempt has its own contemporaneous Secretary reference immediately after sealing and before reviewing answers or scores.",
  };
  const b602Implementation: Record<string, string> = {
    "answer.ts": "dfa8f5f6679a8e2f90c2e8a215e9f961b91d581dad8baed53733b031df91faa9",
    "atomic.ts": "856662c3d85b8de130cbf0ecfdab9efb942fe9c2a2a33c75f52ad4ce64f6b476",
    "bundle.ts": "ccdd0c335e4533252d51e6c4b51810738b37d08a8c6a3ab8db96925b7db39d9f",
    "cli.ts": "a989e809b95c1dd56a562c0634cbffcb2da05625ee72748589ff4d8f81ddf156",
    "comparison.ts": "3b4c87bc3bbf2df2d9adc3f7adc6c40902aeab2fb51c8c9373c42523c185ecec",
    "deepseek.ts": "ad831308d79c7b320588adae8a465b8f22cb85967d5834a6e72a31b23d3bc828",
    "experiment-policy.ts": "1d5495d2627f6824283fcae20d790419a475ee0bbd06319a650c5d2efe7886f4",
    "experiment-types.ts": "76b73a286c1f2eb4a7cb6681562e65b7615b7f91a07907c023dfc8848fd37640",
    "experiment.ts": "7363bf4aa7da59cae9df662615b4e6fd6bcb66195a44486dcc795cdb41e78498",
    "fact-controls.json": "c09e4c76a895787289963f9b63ace7fffcf05b33c588b45695610d094d088176",
    "fact-grading-v1.txt": "0c2febe6fc12ceef18ad6dabd58920c96a015c8636e66189f906b749258a40c0",
    "fact-grading-v2.txt": "d26f2658295d3ef75088817624fe489146e0387256cd31a417e9a3f67a38b43d",
    "files.ts": "3953ea400a1e65bcdb6801d406c0bcc6dfdcde6c3b5403d01134e9adf3ff63b3",
    "grading.ts": "a12162081b7a17adc272db8823e3cac91e5937dfc7428e84751e3a284baf5fd4",
    "landlock.py": "22f7800ba03ae1555a5fea9c8d2523db1f24504fcbe140480a6d61f566c8646e",
    "native-profile.ts": "b994cb057f455c87e8eb9687ab0ce77b2539b5ab2059ddac21c0c56188c99daf",
    "native-runtime.ts": "09dbd5e56e31e2f894956a4e79829054fe16ce8ab37dccdb4fa1be8c04431573",
    "prok-companion.ts": "8be5f2991cf75c0a44b83fe76d8ff56fdf711bc2008c7a2fc91633365c5f632a",
    "prok-go-review.ts": "8a3251b2885f7f8f5d840d3940249986994660b44fed18852a7c7088e749f769",
    "prok-go-routing.ts": "b01e06b1b6c816a5ae0e7e1c2eb37ab7ed1a2855532cb1010667c20b1d9569d6",
    "prok-native-wire-pin.ts": "3229e7dbf1a8c0a5abe920b380fa412496ab2c2ad89ee00ca2231229100a2c73",
    "prok-native-wire.ts": "aa60b7dc5165c08b1a5912207ec26abc8d8e862a969e0d5af830b2c8b9d6f402",
    "prok-tunnel.ts": "3ce38c2ed358eaec7d49756369b8621e224e39d60b0debc983b038a3a11837b5",
    "prok-v5-archive.ts": "1bc0cd46e687fb9a70018d073c240eec5bc2fe93c944b6110cfc35e5f33c6bf4",
    "prok-v5-arguments.json": "8eb89c3631a4e14434d74eb03216eded7d067e9cc9f87f0f2df98c73ada1fe47",
    "prok-v5-evidence.ts": "8dc15cab7388d871b9cdf003cf93f423d408b9377cb1235b676a77d35e0cf8fe",
    "prok-v5-memory.json": "481957aa42898a2df66834d1039355c14a30d4892da2d2a233b4037ea71f0fdc",
    "prok-v5-policy.ts": "b2b82c13d090fe1b14beb1e9a0e85579db7eae874084f2561a41c5746abbe82b",
    "prok-v5-tools.json": "67d2a58da88c7dce3c897cc7886c42e81fab9366293a762ce3d7eb4e6f1e2a14",
    "prok-v5-turns.ts": "d167c39e60778b50685e5ad4279d9dc7380e1d2cf3fb541b08ef4ab3a5f8ee5d",
    "prok-v6-memory.json": "49e4080221334ae06f21be29b056091d182b1db64c8dcb2a0638f0bdffb98faf",
    "prok-zero-reasoning.ts": "7a2d7b9fed7f7fe18ddd296560c3ff5fd3114e8906aa5d39176f462ca27a7e8b",
    "questions.ts": "0fede27b1ce1b7a01c4e2b5f763bcac20fc537d4948dfba2f6049851ee2c9ce1",
    "reader.py": "c7ea5c4af0ba2413a895ce0fb9096bb7e47d5ea0154104627d3bb83be82d873a",
    "sandbox.ts": "9ba3b7f667711f6da2184fe8fa0ee938d877d98f928955e6d86f032f60f54fd6",
    "secretary-capacity.ts": "6c1510653367af13ec1793c0e87bbdb2c465812b15eb36a922fe26760c78c88d",
    "secretary-drain.ts": "c1c906db7446b58942a7c773bbc84badb3bfc27a3c2d74dc6986da55cd191e6a",
    "series.ts": "ecfe576a80eb509285a1fb6d818b6030ec0c74308881eeada8356481259d4aef",
    "supervisor.mjs": "75f9687194b21b835b0d06490aa4c835e538ce71c9f5ec4f6c989da667f708e6",
    "target.ts": "3d6f2d0693958435b29c83bb402c06d7cc805d2c39452d94f585df6bab9c5c2a",
    "transport.ts": "fa2e0961e11724589a8ef0ab72dafce6f6e73f79e55bbf91125a563cfe47d84c",
  };
  assert.equal(bound(b602V6Policy), historicalProkV6B602.memoryPolicySha256);
  assert.equal(bound(b602Implementation), historicalProkV6B602.implementationBound);

  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v6-b602-compat-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  // Build an exact historical b602 v6 smoke run and export/replay it through archive validation + CLI report.
  const runDir = path.join(root, "b602-v6-run");
  const run = makeRunDir(runDir, { condition: prokV6Condition, phase: "smoke", includeFeedback: "none" });
  const histManifest = {
    ...run.manifest,
    source: historicalProkV6B602.source,
    implementation: b602Implementation,
    nativeV6MemoryPolicy: b602V6Policy,
  };
  const histExec = { ...run.execution, manifest: histManifest };
  fs.rmSync(path.join(runDir, "manifest.json"));
  fs.rmSync(path.join(runDir, "execution.json"));
  seal(path.join(runDir, "manifest.json"), histManifest);
  seal(path.join(runDir, "execution.json"), histExec);

  assert.equal(isHistoricalProkV6PolicyManifest(histManifest), true);
  const derived = verifyProkMaintenanceArchive(runDir, histExec, bot);
  assert.equal(derived[0].maintenance, "EMPTY_PROPOSAL_COMPLETED");

  seal(path.join(runDir, "smoke.json"), {
    run: run.runId,
    execution: bound(histExec),
    status: "INCOMPLETE",
    coverage: { planned: 2, observed: 1, graded: 0 },
    comparison: buildComparisonSnapshot(runDir, histManifest, histExec),
    requests: meter(runDir),
  });
  const bundleDir = path.join(root, "b602-v6-bundle");
  pack(runDir, bundleDir);
  verifyBundle(bundleDir);

  const replay1 = path.join(root, "replay-1");
  const replay2 = path.join(root, "replay-2");
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await operatorCommand("report", ["--bundle", bundleDir, "--grade", "original", "--output", replay1]);
    await operatorCommand("report", ["--bundle", bundleDir, "--grade", "original", "--output", replay2]);
  });
  for (const name of ["report.json", "report.md"]) {
    assert.ok(fs.readFileSync(path.join(replay1, name)).equals(fs.readFileSync(path.join(replay2, name))), name);
  }
  const rep = JSON.parse(fs.readFileSync(path.join(replay1, "report.json"), "utf8"));
  const md = fs.readFileSync(path.join(replay1, "report.md"), "utf8");
  assert.equal(rep.comparison.nativeCondition, prokV6Condition);
  assert.equal(Object.hasOwn(rep.comparison, "nativeValidationFeedback"), false);
  assert.doesNotMatch(md, /Native validation feedback/);
  // Archived historical policy stays untouched (not rewritten to current policy).
  assert.deepEqual(openSeal(path.join(bundleDir, "manifest.json")).nativeV6MemoryPolicy, b602V6Policy);

  // Negative cases: any mutation of policy, source, full implementation map, frozen entry,
  // unexpected v7 policy, non-object fields, or old policy under v7 MUST fail closed.
  const negatives: Array<[string, (m: any) => void]> = [
    ["altered policy text", (m) => { m.nativeV6MemoryPolicy = { ...b602V6Policy, nativeFailure: "altered" }; }],
    ["missing policy", (m) => { delete m.nativeV6MemoryPolicy; }],
    ["null policy", (m) => { m.nativeV6MemoryPolicy = null; }],
    ["wrong source commit", (m) => { m.source = "c3a9a6a8866d936743d6fa4f47bb2a1ec1b1c1d5"; }],
    ["altered single implementation file", (m) => { m.implementation = { ...b602Implementation, "cli.ts": "0".repeat(64) }; }],
    ["extra implementation file", (m) => { m.implementation = { ...b602Implementation, "prok-v7-feedback.ts": "0".repeat(64) }; }],
    ["altered frozen prok-v6-memory.json entry", (m) => { m.implementation = { ...b602Implementation, "prok-v6-memory.json": sha(fs.readFileSync(path.join(repository, "test_case/online/benchmark/operator/prok-v6-memory.json"))) }; }],
    ["missing implementation map", (m) => { delete m.implementation; }],
    ["unexpected nativeV7FeedbackPolicy on v6", (m) => { m.nativeV7FeedbackPolicy = v7Policy; }],
    ["old b602 policy under v7 condition", (m) => {
      m.config = { ...m.config, comparison: { ...m.config.comparison, nativeCondition: prokV7Condition } };
      m.nativeV7FeedbackPolicy = v7Policy;
    }],
  ];
  for (const [label, mutate] of negatives) {
    const mutatedManifest = structuredClone(histManifest);
    mutate(mutatedManifest);
    assert.equal(isHistoricalProkV6PolicyManifest(mutatedManifest), false, label);
    const mutatedExec = { ...histExec, manifest: mutatedManifest };
    assert.throws(() => verifyProkMaintenanceArchive(runDir, mutatedExec, bot), /PROKBOT_V6_FROZEN_MEMORY_POLICY_DIFFERS/, label);
  }

  // Current v7 run carrying old b602 policy is rejected by archive, bundle, report, and regrade before judge dispatch.
  const v7Dir = path.join(root, "v7-old-policy");
  const v7Run = makeRunDir(v7Dir, { condition: prokV7Condition, phase: "formal", includeFeedback: "none" });
  const v7BadExec = structuredClone(v7Run.execution);
  v7BadExec.manifest.nativeV6MemoryPolicy = b602V6Policy;
  assert.throws(() => verifyProkFeedbackArchive(v7Dir, v7BadExec, bot), /PROKBOT_V6_FROZEN_MEMORY_POLICY_DIFFERS/);

  // Live formal smoke admission (verifySmoke) remains strict: never admits a historical b602 smoke.
  const liveSmokeId = randomUUID();
  const liveSmokeRoot = rootFor(liveSmokeId);
  t.after(() => fs.rmSync(liveSmokeRoot, { recursive: true, force: true }));
  fs.mkdirSync(liveSmokeRoot, { recursive: true });
  const liveB602SmokeManifest = {
    ...histManifest,
    config: { ...histManifest.config, workload: "deepseek" },
  };
  const liveB602SmokeExec = { ...histExec, id: liveSmokeId, partial: false, manifest: liveB602SmokeManifest };
  seal(path.join(liveSmokeRoot, "execution.json"), liveB602SmokeExec);
  seal(path.join(liveSmokeRoot, "stopped.json"), { id: liveSmokeId, at: timeAt(250), systemID: null });
  seal(path.join(liveSmokeRoot, "smoke.json"), {
    run: liveSmokeId,
    execution: bound(liveB602SmokeExec),
    status: "SMOKE_ONLY",
    coverage: { planned: 2, observed: 2, graded: 0 },
    comparison: { nativeCondition: prokV6Condition, nativeMaintenance: [] },
    requests: [],
  });
  const smokeSha = sha(fs.readFileSync(path.join(liveSmokeRoot, "smoke.json")));
  const formalConfig = comparisonProfile({
    system: prokV6System,
    phase: "formal",
    cohort: "v6-live-strict",
    endpoint: "http://127.0.0.1:49152/chat/completions",
    runtimeDigest: histManifest.config.comparison.nativeRuntime,
    rehearsalWorkProfile: goWorkRoute.profile,
  });
  const formalManifestBase = {
    ...liveB602SmokeManifest,
    suite: { id: formalConfig.case, timeline: formalConfig.timeline },
    config: {
      ...formalConfig,
      workload: "deepseek",
      comparison: { ...formalConfig.comparison, smoke: { run: liveSmokeId, sha256: smokeSha } },
    },
  };
  // Reject both a current-policy formal freeze AND even a forged b602-policy formal manifest.
  assert.throws(
    () => verifySmoke({ ...formalManifestBase, source: "0".repeat(40), nativeV6MemoryPolicy: v6Policy }),
    /Live formal admission needs a stopped, matching smoke/,
  );
  assert.throws(
    () => verifySmoke(formalManifestBase),
    /Live formal admission needs a stopped, matching smoke/,
  );
});

test("no unintended direct prokV6Condition equality remains in receipt-aware runtime, archive, bundle, cli or policy files", () => {
  const opDir = path.join(repository, "test_case/online/benchmark/operator");
  for (const file of ["cli.ts", "experiment-policy.ts", "native-runtime.ts", "prok-v5-archive.ts"]) {
    const text = fs.readFileSync(path.join(opDir, file), "utf8");
    assert.doesNotMatch(text, /\bprokV6Condition\b/, `${file} must use shared isProkReceiptCondition instead of direct prokV6Condition`);
  }
  // bundle.ts retains prokV6Condition exclusively for the intentional historical b6022a3 v6-only helper.
  const bundleText = fs.readFileSync(path.join(opDir, "bundle.ts"), "utf8");
  const matches = bundleText.match(/\bprokV6Condition\b/g) ?? [];
  assert.equal(matches.length, 2, "bundle.ts may reference prokV6Condition only in its import and historical b602 helper");
  assert.match(bundleText, /function isHistoricalProkV6PolicyManifest[\s\S]*?nativeCondition === prokV6Condition/);
});
