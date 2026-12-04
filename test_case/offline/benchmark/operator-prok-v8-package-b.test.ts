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
import {
  historicalProkV6B602,
  isHistoricalProkV6PolicyManifest,
  pack,
  verifyBundle,
  verifyProkFeedbackArchive,
  verifyProkMaintenanceArchive,
} from "../../online/benchmark/operator/bundle.ts";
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
import { readProkFeedbackSummary, readProkV7FeedbackSummary } from "../../online/benchmark/operator/prok-v5-archive.ts";
import { checkProkGroup, prokV5Names } from "../../online/benchmark/operator/prok-v5-policy.ts";
import { archivedProkV5Turn } from "../../online/benchmark/operator/prok-v5-turns.ts";
import { prokV5ProbeOutcomes, verifyProkV5Evidence, type ProkV5EvidenceRow, type ProkV5Snapshot } from "../../online/benchmark/operator/prok-v5-evidence.ts";
import { prokMissingTypeError } from "../../online/benchmark/operator/prok-v7-feedback.ts";
import {
  classifyProkFeedback,
  feedbackModeForCondition,
  prokV8StripTokens,
  prokV8TextErrors,
  type ProkFeedbackAdmission,
} from "../../online/benchmark/operator/prok-v8-feedback.ts";
import {
  isProkFeedbackCondition,
  isProkReceiptCondition,
  isProkV5Family,
  prokV5Condition,
  prokV6Condition,
  prokV6System,
  prokV7Condition,
  prokV7System,
  prokV8Condition,
  prokV8System,
  prokZeroCondition,
  prokZeroHighCondition,
  prokZeroSettings,
} from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import { questions } from "../../online/benchmark/operator/questions.ts";
import { qualificationSummary } from "../../online/benchmark/operator/series.ts";
import { atomicPolicy, atomicRules } from "../../online/benchmark/operator/atomic.ts";
import v6Policy from "../../online/benchmark/operator/prok-v6-memory.json" with { type: "json" };
import v7Policy from "../../online/benchmark/operator/prok-v7-feedback.json" with { type: "json" };
import v8Policy from "../../online/benchmark/operator/prok-v8-feedback.json" with { type: "json" };

const boot = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const bot = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const sourceId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const baseMs = Date.UTC(2026, 0, 1);
const timeAt = (ms: number) => new Date(baseMs + ms).toISOString();
const host = { containerId: "host", pid: 202, startedAt: timeAt(-1000) };
const pin = prokBotMemoryObserverSourceDigests();
const emptyProposal = '{"changes":[]}';
const wrapSendToUser = (body: string) => '<cursor_untrusted_data_1337 source="SendToUser">\n' + body + "\n</cursor_untrusted_data_1337>";
const wrappedSent = wrapSendToUser("Message sent to user. (id: t0s0)");
const model = goWorkRoute.model;

const feedbackFixtures: Record<ProkFeedbackAdmission, { id: string; argumentsJson: string; expectedWrapped: string }> = {
  NATIVE_INVALID_SEND_MISSING_TYPE: {
    id: "call-v8-missing-type",
    argumentsJson: '{"content":"Preparing fixture reply."}',
    expectedWrapped: wrapSendToUser(prokMissingTypeError),
  },
  NATIVE_INVALID_SEND_TEXT_CONTENT: {
    id: "call-v8-text-content",
    argumentsJson: '{"type":"text","content":"   "}',
    expectedWrapped: wrapSendToUser(prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_CONTENT),
  },
  NATIVE_INVALID_SEND_TEXT_URL: {
    id: "call-v8-text-url",
    argumentsJson: '{"type":"text","content":"Ready","url":"https://example.invalid/doc"}',
    expectedWrapped: wrapSendToUser(prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_URL),
  },
  NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT: {
    id: "call-v8-text-both",
    argumentsJson: '{"type":"text","url":"https://example.invalid/doc"}',
    expectedWrapped: wrapSendToUser(prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT),
  },
};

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

type SupportedCondition = typeof prokV6Condition | typeof prokV7Condition | typeof prokV8Condition;

function makeRunDir(root: string, options: {
  condition: SupportedCondition;
  phase: "smoke" | "formal";
  includeFeedback?: "observed" | "unobserved" | "none";
  variant?: ProkFeedbackAdmission;
  overrideResult?: string;
  heldCall?: { id: string; name: string; argumentsJson: string; holdReason: string };
}) {
  const runId = randomUUID();
  const cohort = "offline-prok-v8-b";
  const nativeRuntime = { kind: "prokbot", memoryObserver: pin };
  const runtimeDigest = bound(nativeRuntime);
  const system = options.condition === prokV8Condition
    ? prokV8System
    : options.condition === prokV7Condition
      ? prokV7System
      : prokV6System;
  const profile = comparisonProfile({
    system,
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
    ...(options.condition === prokV8Condition ? { nativeV8FeedbackPolicy: v8Policy } : {}),
    goRoutingPolicy: prokGoRoutingPolicy,
  };

  const feedbackMode = options.includeFeedback ?? "none";
  const mode = feedbackModeForCondition(options.condition);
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
  const witnessAt = (ordinal: number) => ({ ordinal, outcomes: prokV5ProbeOutcomes(rows.slice(0, ordinal), mode) });

  let invalidReqId: string | undefined;
  let invalidCall: { id: string; name: string; argumentsJson: string } | undefined;
  const admission = options.variant ?? "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT";
  const fixture = feedbackFixtures[admission];

  if (options.heldCall) {
    const heldReqId = randomUUID();
    const reqBody = { model, stream: true, messages: [userMessage] };
    const reqWireHash = writeRaw(`transport/${heldReqId}.wire`, reqBody);
    writeRaw(`transport/${heldReqId}.native-wire`, reqBody);
    writeRaw(`transport/${heldReqId}.request.json`, {
      kind: "workload",
      role: "main_chat",
      sequence: 1,
      mode: "REHEARSAL",
      at: timeAt(10),
      bytes: Buffer.byteLength(JSON.stringify(reqBody)),
      digest: reqWireHash,
      ceiling: 0,
      reservationOrdinal: ++reservationOrdinal,
      nativeCondition: options.condition,
      responseFormat: "sse",
      workRoute: goWorkRoute,
      goRouting: goRoutingWire,
      nativeTurnReceipts: [],
      body: reqBody,
    });
    const sse = makeToolSse(options.heldCall);
    const sseHash = writeRaw(`transport/${heldReqId}.sse`, sse);
    writeRaw(`transport/${heldReqId}.response.json`, {
      id: heldReqId,
      role: "main_chat",
      sequence: 1,
      hold: options.heldCall.holdReason,
      disposition: "UNCERTAIN_OR_UNUSABLE",
      finishReason: "tool_calls",
      contentType: "text/event-stream",
      rawComplete: true,
      rawDigest: sseHash,
      workRoute: goWorkRoute,
      models: [model],
    });
    pushRow("delivered", 20);
    writeRaw("dispatch-closed.json", { at: timeAt(25), sequence: 1, reason: options.heldCall.holdReason });
    writeRaw("failures/1.json", { at: timeAt(25), error: options.heldCall.holdReason });
    for (const row of rows) seal(path.join(root, `native/v5-observation-${row.ordinal}.json`), row);
    const execution = { schema: 2, id: runId, manifest: m, events: [], partial: true, durationMs: 40 };
    seal(path.join(root, "execution.json"), execution);
    return { root, runId, execution, manifest: m, invalidReqId, invalidCall, routing };
  }

  if (feedbackMode !== "none") {
    invalidReqId = randomUUID();
    invalidCall = { id: fixture.id, name: "SendToUser", argumentsJson: fixture.argumentsJson };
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
        admission,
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
      const resultContent = options.overrideResult ?? fixture.expectedWrapped;
      const req2Id = randomUUID();
      const req2Messages = [
        userMessage,
        { role: "assistant", content: "", tool_calls: [{ id: invalidCall.id, type: "function", function: { name: invalidCall.name, arguments: invalidCall.argumentsJson } }] },
        { role: "tool", tool_call_id: invalidCall.id, content: resultContent },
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
        witness: options.overrideResult ? { ordinal: after1.ordinal, outcomes: [] } : witnessAt(after1.ordinal),
      });
      const receipt1 = {
        request: invalidReqId,
        callId: invalidCall.id,
        index: 0,
        originSequence: 1,
        role: "main_chat",
        tool: "SendToUser",
        reasoning: "VERIFIED_ABSENT",
        resultSha256: sha(resultContent),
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
  if (feedbackMode !== "unobserved" && !options.overrideResult) {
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
    const verifiedFacts = verifyProkV5Evidence(rows, pin, mode);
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
  const archive = isProkFeedbackCondition(condition)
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
    limitation: condition === prokV8Condition
      ? "One ordered trajectory; retained history and native retrieval are not interchangeable. Unreported costs or mechanism observations are unknown. v8 native validation feedback covers only singleton missing-type and bounded flat type:text refinement-invalid SendToUser calls (with dual-branch preparse raw invariance, unchanged [3,3] smoke main_chat headroom and unchanged role/deadline budgets); Secretary's pinned pi agent loop turns any argument-validation failure into a model-visible tool error."
      : condition === prokV7Condition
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

test("v8 exports, shared feedback/receipt predicates, routing, sources, profile parity and smokeMechanism", () => {
  assert.equal(prokV8System, "prokbot-go-native-batch-56000-text-feedback");
  assert.equal(prokV8Condition, "prokbot-go-native-batch-56000-text-feedback-v8");

  assert.equal(isProkFeedbackCondition(prokV7Condition), true);
  assert.equal(isProkFeedbackCondition(prokV8Condition), true);
  for (const nonFeedback of [prokV6Condition, prokV5Condition, prokZeroCondition, prokZeroHighCondition, prokMultitaskOffCondition, prokGoRoutingCondition, "prokbot-native-wire-v1", "", undefined, null]) {
    assert.equal(isProkFeedbackCondition(nonFeedback), false, String(nonFeedback));
  }

  assert.equal(isProkReceiptCondition(prokV6Condition), true);
  assert.equal(isProkReceiptCondition(prokV7Condition), true);
  assert.equal(isProkReceiptCondition(prokV8Condition), true);
  assert.equal(isProkReceiptCondition(prokV5Condition), false);

  assert.equal(isProkV5Family(prokV8Condition), true);
  assert.equal(isProkRouted(prokV8Condition), true);
  assert.equal(isProkGoReview(prokV8Condition), true);
  assert.deepEqual(prokZeroSettings(prokV8Condition), { contextWindowTokens: 65_536, summaryThresholdTokens: 56_000 });

  assert.equal(feedbackModeForCondition(prokV8Condition), "v8");
  assert.equal(feedbackModeForCondition(prokV7Condition), "v7");
  assert.equal(feedbackModeForCondition(prokV6Condition), "none");
  assert.equal(feedbackModeForCondition(prokV5Condition), "none");

  const run = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  for (const prior of [prokV5Condition, prokV6Condition, prokV7Condition] as const) {
    assert.deepEqual(
      prokGoRoutingBinding(run, "v8-parity", bot, prokV8Condition),
      prokGoRoutingBinding(run, "v8-parity", bot, prior),
    );
  }

  const v6Sources = nativeSourceDigests("prokbot", prokV6Condition);
  const v7Sources = nativeSourceDigests("prokbot", prokV7Condition);
  const v8Sources = nativeSourceDigests("prokbot", prokV8Condition);
  assert.deepEqual(v8Sources, v6Sources);
  assert.deepEqual(v8Sources, v7Sources);
  assert.ok(Object.hasOwn(v8Sources, prokObserverSource) && Object.hasOwn(v8Sources, prokReceiptSource));

  for (const phase of ["smoke", "formal"] as const) {
    const opts = {
      phase,
      cohort: "v8-profile-parity",
      endpoint: "http://127.0.0.1:49152/chat/completions",
      runtimeDigest: "a".repeat(64),
      rehearsalWorkProfile: goWorkRoute.profile,
    };
    const p7 = comparisonProfile({ ...opts, system: prokV7System });
    const p8 = comparisonProfile({ ...opts, system: prokV8System });
    validateComparison(p8);
    assert.equal(p8.comparison.nativeCondition, prokV8Condition);
    assert.deepEqual(p8.comparison.roles, p7.comparison.roles);
    assert.equal(p8.workloadCallsPerEvent, p7.workloadCallsPerEvent);
    assert.equal(p8.maxJudgeCalls, p7.maxJudgeCalls);
    assert.equal(p8.timeoutSeconds, p7.timeoutSeconds);
    if (phase === "smoke") {
      assert.deepEqual(p8.comparison.roles.main_chat.allocations, [3, 3]);
      assert.deepEqual(p8.comparison.roles.auto_review.allocations, [1, 0]);
    }
  }

  // Validation feedback never satisfies smokeMechanism without genuine maintenance and recall.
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
  assert.equal(smokeMechanism("same-conversation-reconnect", events, boundary, prokV8Condition, token).kind, "same-conversation-reconnect");
  const badBoundary = structuredClone(boundary);
  badBoundary.evidence.smoke.nativeMemory.maintenance = "NATIVE_VALIDATION_ERROR_OBSERVED";
  assert.throws(() => smokeMechanism("same-conversation-reconnect", events, badBoundary, prokV8Condition, token), /PROKBOT_V5_SMOKE_MAINTENANCE_UNPROVEN/);
});

test("v5/v6/v7 policy and source files remain byte-immutable, v8 policy binds exact R2 proof/tokens, and experiment-policy classifies v8 cleanly", () => {
  const opDir = path.join(repository, "test_case/online/benchmark/operator");
  assert.equal(sha(fs.readFileSync(path.join(opDir, "prok-v5-arguments.json"))), "8eb89c3631a4e14434d74eb03216eded7d067e9cc9f87f0f2df98c73ada1fe47");
  assert.equal(sha(fs.readFileSync(path.join(opDir, "prok-v5-memory.json"))), "481957aa42898a2df66834d1039355c14a30d4892da2d2a233b4037ea71f0fdc");
  assert.equal(sha(fs.readFileSync(path.join(opDir, "prok-v5-tools.json"))), "67d2a58da88c7dce3c897cc7886c42e81fab9366293a762ce3d7eb4e6f1e2a14");
  const v6Hash = sha(fs.readFileSync(path.join(opDir, "prok-v6-memory.json")));
  assert.equal(v6Hash, "afa28d4e5ef057acdbef2110f99ec71a244eafcd565c0ea2f25388ff946b278d");
  const v7PolicyHash = sha(fs.readFileSync(path.join(opDir, "prok-v7-feedback.json")));
  assert.equal(v7PolicyHash, "66854e15257203e145863eaed5c20a987534105937cf750f59f282dedff6eb16");
  const v7SourceHash = sha(fs.readFileSync(path.join(opDir, "prok-v7-feedback.ts")));
  assert.equal(v7SourceHash, "9c23cc1f96d4990035b56e8fddda33bf4f9765326bd719d91b16efa2b55e79d3");

  const v8PolicyRaw = fs.readFileSync(path.join(opDir, "prok-v8-feedback.json"));
  assert.equal(sha(v8PolicyRaw), bound(v8Policy), "prok-v8-feedback.json must match canonical bound() formatting");
  assert.equal(v8Policy.condition, prokV8Condition);
  assert.equal(v8Policy.inheritsCondition, prokV6Condition);
  assert.equal(v8Policy.inheritsV6MemoryPolicySha256, v6Hash);
  assert.equal(v8Policy.inheritsV7FeedbackPolicySha256, v7PolicyHash);
  assert.equal(v8Policy.inheritsV7FeedbackSourceSha256, v7SourceHash);
  assert.equal(v8Policy.nativeValidationFeedback, true);
  assert.equal(v8Policy.feedbackMode, "v8");
  assert.equal(v8Policy.admittedShapes.inheritedMissingType.expectedNativeError, prokMissingTypeError);
  assert.deepEqual(v8Policy.admittedShapes.textRefinementFamily.allowedOwnKeys, ["type", "content", "url"]);
  assert.equal(v8Policy.admittedShapes.textRefinementFamily.variants.NATIVE_INVALID_SEND_TEXT_CONTENT.expectedNativeError, prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_CONTENT);
  assert.equal(v8Policy.admittedShapes.textRefinementFamily.variants.NATIVE_INVALID_SEND_TEXT_URL.expectedNativeError, prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_URL);
  assert.equal(v8Policy.admittedShapes.textRefinementFamily.variants.NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT.expectedNativeError, prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT);
  assert.equal(
    sha(prokV8TextErrors.NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT),
    v8Policy.admittedShapes.textRefinementFamily.variants.NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT.expectedNativeErrorSha256,
  );
  assert.deepEqual(v8Policy.nativeProof.dsv3ToolTokensToStrip, [...prokV8StripTokens]);
  assert.equal(v8Policy.nativeProof.dsv3ToolTokensToStrip.length, 18);
  assert.doesNotMatch(v8PolicyRaw.toString("utf8"), /\bignore\b/i, "v8 policy must not hardcode url=ignore");

  const baseSlot = (condition: string, opts: { includeV7Files?: boolean; includeV8Files?: boolean } = {}): ExperimentEvidence => {
    const includeV7 = opts.includeV7Files ?? true;
    const includeV8 = opts.includeV8Files ?? true;
    return {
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
          ...(includeV7 ? { "prok-v7-feedback.json": "h7j", "prok-v7-feedback.ts": "h7t" } : {}),
          ...(includeV8 ? { "prok-v8-feedback.json": "h8j", "prok-v8-feedback.ts": "h8t" } : {}),
        },
        nativeV5Policy: {},
        ...(isProkReceiptCondition(condition) ? { nativeV6MemoryPolicy: v6Policy } : {}),
        ...(condition === prokV7Condition ? { nativeV7FeedbackPolicy: v7Policy } : {}),
        ...(condition === prokV8Condition ? { nativeV8FeedbackPolicy: v8Policy } : {}),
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
    };
  };

  const s8a = baseSlot(prokV8Condition);
  const s8b = structuredClone(s8a);
  assert.equal(describeCompatibility(s8a, s8b).action, "COMPATIBLE");

  for (const [label, mutate] of [
    ["manifest.nativeV6MemoryPolicy", (s: any) => { s.manifest.nativeV6MemoryPolicy = { ...v6Policy, retest: "changed" }; }],
    ["implementation.prok-v6-memory.json", (s: any) => { s.manifest.implementation["prok-v6-memory.json"] = "changed"; }],
    ["manifest.nativeV8FeedbackPolicy", (s: any) => { s.manifest.nativeV8FeedbackPolicy = { ...v8Policy, retest: "changed" }; }],
    ["implementation.prok-v8-feedback.json", (s: any) => { s.manifest.implementation["prok-v8-feedback.json"] = "changed"; }],
    ["implementation.prok-v8-feedback.ts", (s: any) => { s.manifest.implementation["prok-v8-feedback.ts"] = "changed"; }],
    ["implementation.prok-v7-feedback.ts", (s: any) => { s.manifest.implementation["prok-v7-feedback.ts"] = "changed"; }],
  ] as const) {
    const edited = structuredClone(s8a);
    mutate(edited);
    const compat = describeCompatibility(s8a, edited);
    assert.equal(compat.fields.find((f) => f.field === label)?.action, "NEW_GROUP", label);
    assert.equal(compat.action, "NEW_GROUP", label);
  }

  for (const key of ["prok-v6-memory.json", "prok-v7-feedback.ts", "prok-v8-feedback.json", "prok-v8-feedback.ts"]) {
    const missing = structuredClone(s8a);
    delete missing.manifest.implementation[key];
    assert.equal(describeCompatibility(s8a, missing).action, "REFERENCE_ONLY", "missing " + key);
  }
  const missingV8Rule = structuredClone(s8a);
  delete missingV8Rule.manifest.nativeV8FeedbackPolicy;
  assert.equal(describeCompatibility(s8a, missingV8Rule).action, "REFERENCE_ONLY");

  // Alien nativeV7FeedbackPolicy on a v8 slot fails closed to REFERENCE_ONLY.
  const forgedV8 = structuredClone(s8a);
  forgedV8.manifest.nativeV7FeedbackPolicy = v7Policy;
  assert.equal(describeCompatibility(s8a, forgedV8).action, "REFERENCE_ONLY");

  // Historical 2553318-shaped v7 slot (without v8 files) compares COMPATIBLE with itself and NEW_GROUP with v8.
  const histV7a = baseSlot(prokV7Condition, { includeV7Files: true, includeV8Files: false });
  const histV7b = structuredClone(histV7a);
  assert.equal(describeCompatibility(histV7a, histV7b).action, "COMPATIBLE");
  assert.equal(describeCompatibility(histV7a, s8a).action, "NEW_GROUP");

  // Alien nativeV8FeedbackPolicy on v5/v6/v7 fails closed to REFERENCE_ONLY.
  for (const legacy of [prokV5Condition, prokV6Condition, prokV7Condition]) {
    const clean = baseSlot(legacy);
    const forged = structuredClone(clean);
    forged.manifest.nativeV8FeedbackPolicy = v8Policy;
    assert.equal(describeCompatibility(clean, forged).action, "REFERENCE_ONLY", "alien v8 policy on " + legacy);
  }

  // Secretary runs are unaffected by v8 files under native-batch edition, and fail closed under earlier editions.
  const secA = baseSlot(prokV5Condition);
  secA.manifest.config.target = "secretary";
  delete secA.manifest.config.comparison.nativeCondition;
  delete secA.manifest.nativeV5Policy;
  const secB = structuredClone(secA);
  secB.manifest.implementation["prok-v8-feedback.ts"] = "other-t";
  secB.manifest.implementation["prok-v8-feedback.json"] = "other-j";
  assert.equal(describeCompatibility(secA, secB).action, "COMPATIBLE");
  assert.equal(describeCompatibility(secA, secB, "counterexample").action, "REFERENCE_ONLY");
});

test("verifyProkFeedbackArchive validates all four v8 feedback variants, policy boundaries, cross-variant tampering, and R2 SSE/JSON escape parity", (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v8-wrapper-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  for (const variant of [
    "NATIVE_INVALID_SEND_MISSING_TYPE",
    "NATIVE_INVALID_SEND_TEXT_CONTENT",
    "NATIVE_INVALID_SEND_TEXT_URL",
    "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT",
  ] as const) {
    const obsDir = path.join(root, "obs-" + variant);
    const obs = makeRunDir(obsDir, { condition: prokV8Condition, phase: "formal", includeFeedback: "observed", variant });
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
        admission: variant,
        outcome: "NATIVE_VALIDATION_ERROR_OBSERVED",
        argumentsSha256: sha(obs.invalidCall!.argumentsJson),
        resultSha256: sha(feedbackFixtures[variant].expectedWrapped),
      }],
    });
    // Public summary carries only hashes and variant labels, never raw argument values.
    assert.equal(JSON.stringify(derived.nativeValidationFeedback).includes("example.invalid"), false);
    assert.equal(JSON.stringify(derived.nativeValidationFeedback).includes("Preparing fixture reply"), false);

    // Legacy v7-only reader MUST refuse v8 archives; generic reader accepts v8.
    assert.throws(() => readProkV7FeedbackSummary(obsDir, obs.execution), /PROKBOT_V7_FEEDBACK_CONDITION_REQUIRED/);
    assert.deepEqual(readProkFeedbackSummary(obsDir, obs.execution), derived.nativeValidationFeedback);
  }

  // Stopped-prefix unobserved v8 feedback keeps exact pending provenance without delivery/maintenance credit.
  const unobsDir = path.join(root, "unobs-v8");
  const unobs = makeRunDir(unobsDir, {
    condition: prokV8Condition,
    phase: "smoke",
    includeFeedback: "unobserved",
    variant: "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT",
  });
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
      admission: "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT",
      outcome: "NATIVE_VALIDATION_PENDING",
      argumentsSha256: sha(unobs.invalidCall!.argumentsJson),
      resultSha256: null,
    }],
  });

  // Frozen v8 policy tamper and cross-version policy confusion fail closed.
  const baseDir = path.join(root, "obs-NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT");
  const baseExec = openSeal(path.join(baseDir, "execution.json"));
  const badV8Policy = structuredClone(baseExec);
  badV8Policy.manifest.nativeV8FeedbackPolicy = { ...v8Policy, nativeValidationFeedback: false };
  assert.throws(() => verifyProkFeedbackArchive(baseDir, badV8Policy, bot), /PROKBOT_V8_FROZEN_FEEDBACK_POLICY_DIFFERS/);

  const alienV7OnV8 = structuredClone(baseExec);
  alienV7OnV8.manifest.nativeV7FeedbackPolicy = v7Policy;
  assert.throws(() => verifyProkFeedbackArchive(baseDir, alienV7OnV8, bot), /PROKBOT_V7_FROZEN_FEEDBACK_POLICY_DIFFERS/);

  const badV6Policy = structuredClone(baseExec);
  badV6Policy.manifest.nativeV6MemoryPolicy = { ...v6Policy, observeMemoryCompletion: false };
  assert.throws(() => verifyProkFeedbackArchive(baseDir, badV6Policy, bot), /PROKBOT_V6_FROZEN_MEMORY_POLICY_DIFFERS/);

  const badObserver = structuredClone(baseExec);
  badObserver.manifest.nativeRuntime.memoryObserver.observerSha256 = "0".repeat(64);
  assert.throws(() => verifyProkFeedbackArchive(baseDir, badObserver, bot), /PROKBOT_V6_FROZEN_OBSERVER_DIFFERS/);

  // Cross-variant error mismatch (URL+content call paired with content-only error) fails closed.
  const wrongVariantDir = path.join(root, "wrong-variant-result");
  const wrongVariant = makeRunDir(wrongVariantDir, {
    condition: prokV8Condition,
    phase: "formal",
    includeFeedback: "observed",
    variant: "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT",
    overrideResult: feedbackFixtures.NATIVE_INVALID_SEND_TEXT_CONTENT.expectedWrapped,
  });
  assert.throws(() => verifyProkFeedbackArchive(wrongVariantDir, wrongVariant.execution, bot), /NATIVE_VALIDATION_RESULT_DIFFERS|PROKBOT_V5_NATIVE_STOP_DIFFERS|PAIRED_DELIVERY/);

  // Non-feedback condition (v6) refuses verifyProkFeedbackArchive with PROKBOT_FEEDBACK_CONDITION_REQUIRED;
  // alien nativeV8FeedbackPolicy on v6 or v7 refuses verifyProkMaintenanceArchive with PROKBOT_V8_FROZEN_FEEDBACK_POLICY_DIFFERS.
  const v6Dir = path.join(root, "v6-clean");
  const v6 = makeRunDir(v6Dir, { condition: prokV6Condition, phase: "formal", includeFeedback: "none" });
  assert.throws(() => verifyProkFeedbackArchive(v6Dir, v6.execution, bot), /PROKBOT_FEEDBACK_CONDITION_REQUIRED/);
  const alienV8OnV6 = structuredClone(v6.execution);
  alienV8OnV6.manifest.nativeV8FeedbackPolicy = v8Policy;
  assert.throws(() => verifyProkMaintenanceArchive(v6Dir, alienV8OnV6, bot), /PROKBOT_V8_FROZEN_FEEDBACK_POLICY_DIFFERS/);

  const v7Dir = path.join(root, "v7-clean");
  const v7 = makeRunDir(v7Dir, { condition: prokV7Condition, phase: "formal", includeFeedback: "none" });
  const alienV8OnV7 = structuredClone(v7.execution);
  alienV8OnV7.manifest.nativeV8FeedbackPolicy = v8Policy;
  assert.throws(() => verifyProkMaintenanceArchive(v7Dir, alienV8OnV7, bot), /PROKBOT_V8_FROZEN_FEEDBACK_POLICY_DIFFERS/);

  // Prerequisite enforcement: removing extraction settlement rejects before returning feedback summary.
  const extSettled = fs.readdirSync(path.join(baseDir, "transport")).find((f) => f.endsWith(".settled.json"))!;
  fs.rmSync(path.join(baseDir, "transport", extSettled));
  assert.throws(() => verifyProkFeedbackArchive(baseDir, baseExec, bot), /PROKBOT_V5_CLOSED_WITH_OPEN_EXTRACTION/);

  // R2 controlling interpretation: preprocessing guard operates on production-decoded concatenated argumentsJson,
  // never raw SSE envelope bytes; chunk splitting cannot evade it.
  const usage = {
    prompt_tokens: 100,
    completion_tokens: 20,
    total_tokens: 120,
    cost: 0,
    completion_tokens_details: { reasoning_tokens: 0 },
    opencode: { billing_source: "go", list_cost: 0, tokens: { reasoning: 0 } },
  };
  const makeChunkedSse = (argFragments: string[]) => {
    const id = "chatcmpl-" + randomUUID();
    const parts = argFragments.map((frag, idx) =>
      `data: {"id":"${id}","model":"${model}","object":"chat.completion.chunk","choices":[{"index":0,"delta":${
        idx === 0
          ? `{"role":"assistant","tool_calls":[{"index":0,"id":"call-r2","type":"function","function":{"name":"SendToUser","arguments":"${frag}"}}]}`
          : `{"tool_calls":[{"index":0,"function":{"arguments":"${frag}"}}]}`
      },"finish_reason":null}]}\n\n`,
    );
    return Buffer.from(
      parts.join("") +
        `data: {"id":"${id}","model":"${model}","object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n` +
        `data: {"id":"${id}","model":"${model}","object":"chat.completion.chunk","choices":[],"usage":${JSON.stringify(usage)}}\n\n` +
        "data: [DONE]\n\n",
    );
  };
  const ctx = { phase: "smoke", sequence: 1, agent: bot, incomingAddress: "t0u" };

  // Case A: Unicode token escaped ONLY in SSE envelope JSON (split across chunks) -> decodes into literal token in argumentsJson -> MUST refuse!
  const sseEscapedSplit = makeChunkedSse([
    '{\\"type\\":\\"text\\",\\"content\\":\\"ok\\",\\"url\\":\\"<\\uff5ctool\\u2581sep',
    '\\uff5c>\\"}',
  ]);
  const turnEscapedInSse = archivedProkV5Turn(sseEscapedSplit, model)!;
  assert.equal(turnEscapedInSse.calls[0].argumentsJson.includes("<\uFF5Ctool\u2581sep\uFF5C>"), true);
  assert.equal(classifyProkFeedback(turnEscapedInSse.calls[0], "v8"), undefined);
  assert.throws(() => checkProkGroup(turnEscapedInSse.calls, ctx, prokV8Condition), /PROKBOT_V5_UNSCOPED_DELIVERY/);

  // Case B: Unicode token escaped INSIDE arguments JSON (double-escaped in SSE envelope) -> stays raw-invariant in argumentsJson -> eligible for URL error!
  const argEscapedSplit = makeChunkedSse([
    '{\\"type\\":\\"text\\",\\"content\\":\\"ok\\",\\"url\\":\\"<\\\\uFF5Ctool\\\\u2581sep',
    '\\\\uFF5C>\\"}',
  ]);
  const turnEscapedInArgs = archivedProkV5Turn(argEscapedSplit, model)!;
  assert.equal(turnEscapedInArgs.calls[0].argumentsJson.includes("<\uFF5Ctool\u2581sep\uFF5C>"), false);
  assert.equal(classifyProkFeedback(turnEscapedInArgs.calls[0], "v8"), "NATIVE_INVALID_SEND_TEXT_URL");
  assert.equal(checkProkGroup(turnEscapedInArgs.calls, ctx, prokV8Condition), "NATIVE_INVALID_SEND_TEXT_URL");
  assert.throws(() => checkProkGroup(turnEscapedInArgs.calls, ctx, prokV7Condition), /PROKBOT_V5_UNSCOPED_DELIVERY/);
});

test("exported v8 formal bundle rejects altered nativeMaintenance, nativeValidationFeedback, and cross-version downgrade in BOTH report and target-disabled regrade BEFORE judge dispatch", async (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v8-formal-tamper-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const runDir = path.join(root, "run");
  const run = makeRunDir(runDir, {
    condition: prokV8Condition,
    phase: "formal",
    includeFeedback: "none",
  });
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

  // Untampered dual-disabled report succeeds and replays byte-identically with v8 provenance & limitation notes.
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
  assert.equal(repJson.comparison.nativeCondition, prokV8Condition);
  assert.equal(repJson.comparison.nativeMaintenance[0].maintenance, "EMPTY_PROPOSAL_COMPLETED");
  assert.deepEqual(repJson.comparison.nativeValidationFeedback, { admitted: 0, observed: 0, unobserved: 0, calls: [] });
  assert.match(repJson.comparison.limitation, /dual-branch preparse raw invariance/);
  assert.match(repJson.comparison.limitation, /\[3,3\] smoke main_chat headroom/);
  assert.match(repMd, /Native maintenance event 1: EMPTY_PROPOSAL_COMPLETED/);
  assert.match(repMd, /Native validation feedback: 0 admitted · 0 observed · 0 unobserved \(singleton SendToUser missing-type or bounded flat type:text refinement invalid only/);

  // Tamper 1: altered nativeMaintenance.
  const maintTamper = path.join(root, "tamper-maintenance");
  fs.cpSync(bundleDir, maintTamper, { recursive: true });
  resealBundleMember(maintTamper, "grades/original/accounting.json", (acc) => {
    acc.comparison.nativeMaintenance[0].maintenance = "AUTONOMOUS_INSERTED";
  });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(operatorCommand("report", ["--bundle", maintTamper, "--grade", "original", "--output", path.join(root, "out-tm")]), /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/);
    await assert.rejects(operatorCommand("regrade", ["--bundle", maintTamper]), /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/);
  });
  assert.deepEqual(fs.readdirSync(path.join(maintTamper, "grades")), ["original"]);

  // Direct writeReport (without bundle.json) rejects tampered nativeMaintenance.
  const maintNoBundle = path.join(root, "tamper-maintenance-nobundle");
  fs.cpSync(maintTamper, maintNoBundle, { recursive: true });
  fs.rmSync(path.join(maintNoBundle, "bundle.json"));
  assert.throws(() => writeReport(maintNoBundle, "original", path.join(root, "out-tm-nb")), /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/);

  // Tamper 2: altered nativeValidationFeedback counts.
  const fbTamper = path.join(root, "tamper-feedback");
  fs.cpSync(bundleDir, fbTamper, { recursive: true });
  resealBundleMember(fbTamper, "grades/original/accounting.json", (acc) => {
    acc.comparison.nativeValidationFeedback.admitted = 1;
    acc.comparison.nativeValidationFeedback.observed = 1;
  });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(operatorCommand("report", ["--bundle", fbTamper, "--grade", "original", "--output", path.join(root, "out-tf")]), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);
    await assert.rejects(operatorCommand("regrade", ["--bundle", fbTamper]), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);
  });
  assert.deepEqual(fs.readdirSync(path.join(fbTamper, "grades")), ["original"]);

  const fbNoBundle = path.join(root, "tamper-feedback-nobundle");
  fs.cpSync(fbTamper, fbNoBundle, { recursive: true });
  fs.rmSync(path.join(fbNoBundle, "bundle.json"));
  assert.throws(() => writeReport(fbNoBundle, "original", path.join(root, "out-tf-nb")), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);

  // Observed per-call feedback report renders exact v8 variant provenance (hashes/labels only, zero raw argument leak)
  // and rejects per-call admission label or result-hash tampering via writeReport.
  const obsRunDir = path.join(root, "v8-obs-run");
  const obsRun = makeRunDir(obsRunDir, {
    condition: prokV8Condition,
    phase: "formal",
    includeFeedback: "observed",
    variant: "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT",
  });
  await gradeExecution(obsRunDir, false);
  const obsGradeDir = path.join(obsRunDir, "grades/original");
  const obsGrade = openSeal(path.join(obsGradeDir, "grade.json"));
  seal(path.join(obsGradeDir, "accounting.json"), {
    grade: bound(obsGrade),
    claimHistory: null,
    publisher: "0".repeat(40),
    publisherTrackedDirty: false,
    atomicReportVersion: 2,
    qualification: qualificationSummary(obsRunDir, obsGradeDir),
    at: timeAt(200),
    requests: meter(obsRunDir),
    failures: [],
    comparison: buildComparisonSnapshot(obsRunDir, obsRun.manifest, obsRun.execution),
  });
  const obsOut = path.join(root, "v8-obs-out");
  writeReport(obsRunDir, "original", obsOut);
  const obsJson = JSON.parse(fs.readFileSync(path.join(obsOut, "report.json"), "utf8"));
  const obsMd = fs.readFileSync(path.join(obsOut, "report.md"), "utf8");
  assert.equal(obsJson.comparison.nativeValidationFeedback.admitted, 1);
  assert.equal(obsJson.comparison.nativeValidationFeedback.observed, 1);
  assert.equal(obsJson.comparison.nativeValidationFeedback.calls[0].admission, "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT");
  assert.match(obsMd, /Native validation feedback: 1 admitted · 1 observed · 0 unobserved \(singleton SendToUser missing-type or bounded flat type:text refinement invalid only/);
  assert.match(
    obsMd,
    new RegExp(`Native validation feedback call event 1: ${obsRun.invalidReqId} · call-v8-text-both · NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT · NATIVE_VALIDATION_ERROR_OBSERVED · args ${sha(obsRun.invalidCall!.argumentsJson)} · result ${sha(feedbackFixtures.NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT.expectedWrapped)}`),
  );
  assert.equal(obsMd.includes("example.invalid"), false);
  const obsAccPath = path.join(obsGradeDir, "accounting.json");
  const obsTamperedAdmission = openSeal(obsAccPath);
  obsTamperedAdmission.comparison.nativeValidationFeedback.calls[0].admission = "NATIVE_INVALID_SEND_TEXT_CONTENT";
  fs.rmSync(obsAccPath);
  seal(obsAccPath, obsTamperedAdmission);
  assert.throws(() => writeReport(obsRunDir, "original", path.join(root, "v8-obs-bad-adm")), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);
  const obsTamperedHash = openSeal(obsAccPath);
  obsTamperedHash.comparison.nativeValidationFeedback.calls[0].admission = "NATIVE_INVALID_SEND_TEXT_URL_AND_CONTENT";
  obsTamperedHash.comparison.nativeValidationFeedback.calls[0].resultSha256 = "0".repeat(64);
  fs.rmSync(obsAccPath);
  seal(obsAccPath, obsTamperedHash);
  assert.throws(() => writeReport(obsRunDir, "original", path.join(root, "v8-obs-bad-hash")), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);

  // Tamper 3: cross-version downgrade v8 -> v7 and v8 -> v6.
  for (const [label, targetCond, deleteFeedback] of [
    ["v8-to-v7", prokV7Condition, false],
    ["v8-to-v6", prokV6Condition, true],
  ] as const) {
    const dgCopy = path.join(root, "tamper-" + label);
    fs.cpSync(bundleDir, dgCopy, { recursive: true });
    resealBundleMember(dgCopy, "grades/original/accounting.json", (acc) => {
      acc.comparison.nativeCondition = targetCond;
      if (deleteFeedback) delete acc.comparison.nativeValidationFeedback;
    });
    await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
      await assert.rejects(operatorCommand("report", ["--bundle", dgCopy, "--grade", "original", "--output", path.join(root, "out-" + label)]), /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/);
      await assert.rejects(operatorCommand("regrade", ["--bundle", dgCopy]), /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/);
    });
    assert.deepEqual(fs.readdirSync(path.join(dgCopy, "grades")), ["original"]);
  }

  // Tamper 4: alien nativeValidationFeedback injected into a v6 smoke/formal bundle fails closed.
  const v6RunDir = path.join(root, "v6-alien-fb-run");
  const v6Run = makeRunDir(v6RunDir, { condition: prokV6Condition, phase: "smoke", includeFeedback: "none" });
  seal(path.join(v6RunDir, "smoke.json"), {
    run: v6Run.runId,
    execution: bound(v6Run.execution),
    status: "INCOMPLETE",
    coverage: { planned: 2, observed: 1, graded: 0 },
    comparison: buildComparisonSnapshot(v6RunDir, v6Run.manifest, v6Run.execution),
    requests: meter(v6RunDir),
  });
  const v6Bundle = path.join(root, "v6-alien-fb-bundle");
  pack(v6RunDir, v6Bundle);
  resealBundleMember(v6Bundle, "smoke.json", (s) => {
    s.comparison.nativeValidationFeedback = { admitted: 0, observed: 0, unobserved: 0, calls: [] };
  });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(operatorCommand("report", ["--bundle", v6Bundle, "--output", path.join(root, "v6-alien-out")]), /PROKBOT_V7_SMOKE_FEEDBACK_DIFFERS/);
  });
});

test("untampered exported v8 formal bundle reaches judge gate through full CLI target-disabled regrade", async (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v8-regrade-positive-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const runDir = path.join(root, "run");
  const run = makeRunDir(runDir, { condition: prokV8Condition, phase: "formal", includeFeedback: "none" });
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

test("v8 smoke/incomplete tamper, verifySmoke cross-version rejection, and historical v7/b602 replay preservation", async (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v8-smoke-hist-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  // Exported v8 smoke bundle rejects tampered nativeMaintenance and nativeValidationFeedback.
  const smokeRunDir = path.join(root, "v8-smoke-run");
  const smokeRun = makeRunDir(smokeRunDir, { condition: prokV8Condition, phase: "smoke", includeFeedback: "none" });
  seal(path.join(smokeRunDir, "smoke.json"), {
    run: smokeRun.runId,
    execution: bound(smokeRun.execution),
    status: "INCOMPLETE",
    coverage: { planned: 2, observed: 1, graded: 0 },
    comparison: buildComparisonSnapshot(smokeRunDir, smokeRun.manifest, smokeRun.execution),
    requests: meter(smokeRunDir),
  });
  const smokeBundle = path.join(root, "v8-smoke-bundle");
  pack(smokeRunDir, smokeBundle);
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await operatorCommand("report", ["--bundle", smokeBundle, "--grade", "original", "--output", path.join(root, "v8-smoke-out")]);
  });
  const smokeBadFb = path.join(root, "v8-smoke-bad-fb");
  fs.cpSync(smokeBundle, smokeBadFb, { recursive: true });
  resealBundleMember(smokeBadFb, "smoke.json", (s) => { s.comparison.nativeValidationFeedback.unobserved = 1; });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(operatorCommand("report", ["--bundle", smokeBadFb, "--output", path.join(root, "v8-smoke-bf")]), /PROKBOT_V7_SMOKE_FEEDBACK_DIFFERS/);
  });

  // Unobserved stopped-prefix v8 smoke renders pending provenance via CLI --run report and rejects tampering.
  const pendingSmokeId = randomUUID();
  const pendingSmokeRoot = rootFor(pendingSmokeId);
  t.after(() => fs.rmSync(pendingSmokeRoot, { recursive: true, force: true }));
  const pendingSmoke = makeRunDir(pendingSmokeRoot, {
    condition: prokV8Condition,
    phase: "smoke",
    includeFeedback: "unobserved",
    variant: "NATIVE_INVALID_SEND_TEXT_CONTENT",
  });
  seal(path.join(pendingSmokeRoot, "smoke.json"), {
    run: pendingSmokeId,
    execution: bound(pendingSmoke.execution),
    status: "INCOMPLETE",
    coverage: { planned: 2, observed: 0, graded: 0 },
    comparison: buildComparisonSnapshot(pendingSmokeRoot, pendingSmoke.manifest, pendingSmoke.execution),
    requests: meter(pendingSmokeRoot),
  });
  const pendingOut = path.join(root, "v8-pending-smoke-out");
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await operatorCommand("report", ["--run", pendingSmokeId, "--output", pendingOut]);
  });
  const pendingMd = fs.readFileSync(path.join(pendingOut, "report.md"), "utf8");
  assert.match(pendingMd, /Native validation feedback: 1 admitted · 0 observed · 1 unobserved \(singleton SendToUser missing-type or bounded flat type:text refinement invalid only/);
  assert.match(pendingMd, /NATIVE_INVALID_SEND_TEXT_CONTENT · NATIVE_VALIDATION_PENDING/);
  const pendingSmokePath = path.join(pendingSmokeRoot, "smoke.json");
  const badPending = openSeal(pendingSmokePath);
  badPending.comparison.nativeValidationFeedback.observed = 1;
  fs.rmSync(pendingSmokePath);
  seal(pendingSmokePath, badPending);
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(operatorCommand("report", ["--run", pendingSmokeId, "--output", path.join(root, "v8-pending-smoke-bad")]), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);
  });

  const incRunDir = path.join(root, "v8-inc-run");
  const incRun = makeRunDir(incRunDir, { condition: prokV8Condition, phase: "formal", includeFeedback: "none" });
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
  const incBundle = path.join(root, "v8-inc-bundle");
  pack(incRunDir, incBundle);
  const incBadFb = path.join(root, "v8-inc-bad-fb");
  fs.cpSync(incBundle, incBadFb, { recursive: true });
  resealBundleMember(incBadFb, "incomplete.json", (inc) => { inc.comparison.nativeValidationFeedback = null; });
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await assert.rejects(operatorCommand("report", ["--bundle", incBadFb, "--output", path.join(root, "v8-inc-bf")]), /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/);
  });

  // Historical v7 failed smoke (0/2 held type:text+url call) replays directly from v8 code with ZERO new exceptions
  // and exact v7 JSON/Markdown text (no v8 labels), both on --run (with held main_chat) and exported --bundle.
  const v7HeldId = randomUUID();
  const v7HeldRoot = rootFor(v7HeldId);
  t.after(() => fs.rmSync(v7HeldRoot, { recursive: true, force: true }));
  const v7Held = makeRunDir(v7HeldRoot, {
    condition: prokV7Condition,
    phase: "smoke",
    heldCall: { id: "call-v7-held", name: "SendToUser", argumentsJson: '{"type": "text", "url": "https://example.invalid/held"}', holdReason: "PROKBOT_V5_UNSCOPED_DELIVERY" },
  });
  seal(path.join(v7HeldRoot, "smoke.json"), {
    run: v7HeldId,
    execution: bound(v7Held.execution),
    status: "INCOMPLETE",
    coverage: { planned: 2, observed: 0, graded: 0 },
    comparison: buildComparisonSnapshot(v7HeldRoot, v7Held.manifest, v7Held.execution),
    requests: meter(v7HeldRoot),
  });
  const v7Out1 = path.join(root, "v7-held-out-1");
  const v7Out2 = path.join(root, "v7-held-out-2");
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await operatorCommand("report", ["--run", v7HeldId, "--output", v7Out1]);
    await operatorCommand("report", ["--run", v7HeldId, "--output", v7Out2]);
  });
  for (const name of ["report.json", "report.md"]) {
    assert.ok(fs.readFileSync(path.join(v7Out1, name)).equals(fs.readFileSync(path.join(v7Out2, name))), name);
  }
  const v7Rep = JSON.parse(fs.readFileSync(path.join(v7Out1, "report.json"), "utf8"));
  const v7Md = fs.readFileSync(path.join(v7Out1, "report.md"), "utf8");
  assert.equal(v7Rep.comparison.nativeCondition, prokV7Condition);
  assert.deepEqual(v7Rep.comparison.nativeValidationFeedback, { admitted: 0, observed: 0, unobserved: 0, calls: [] });
  assert.match(v7Md, /Native validation feedback: 0 admitted · 0 observed · 0 unobserved \(singleton SendToUser missing-type only;/);
  assert.doesNotMatch(v7Md, /refinement invalid/);
  assert.doesNotMatch(v7Rep.comparison.limitation, /\bv8\b/);

  // Exported v7 smoke bundle also replays byte-identically from v8 code with exact v7 wording.
  const v7BundleRunDir = path.join(root, "v7-bundle-smoke");
  const v7BundleRun = makeRunDir(v7BundleRunDir, { condition: prokV7Condition, phase: "smoke", includeFeedback: "none" });
  seal(path.join(v7BundleRunDir, "smoke.json"), {
    run: v7BundleRun.runId,
    execution: bound(v7BundleRun.execution),
    status: "INCOMPLETE",
    coverage: { planned: 2, observed: 1, graded: 0 },
    comparison: buildComparisonSnapshot(v7BundleRunDir, v7BundleRun.manifest, v7BundleRun.execution),
    requests: meter(v7BundleRunDir),
  });
  const v7BundleDir = path.join(root, "v7-bundle-exported");
  pack(v7BundleRunDir, v7BundleDir);
  const v7BundleOut = path.join(root, "v7-bundle-out");
  await withEnv({ BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" }, async () => {
    await operatorCommand("report", ["--bundle", v7BundleDir, "--output", v7BundleOut]);
  });
  const v7BundleMd = fs.readFileSync(path.join(v7BundleOut, "report.md"), "utf8");
  assert.match(v7BundleMd, /Native validation feedback: 0 admitted · 0 observed · 0 unobserved \(singleton SendToUser missing-type only;/);
  assert.doesNotMatch(v7BundleMd, /refinement invalid/);

  // Historical b6022a3 v6 manifest helper rejects injected nativeV8FeedbackPolicy.
  assert.equal(
    isHistoricalProkV6PolicyManifest({
      config: { comparison: { nativeCondition: prokV6Condition } },
      source: historicalProkV6B602.source,
      implementation: {},
      nativeV6MemoryPolicy: {},
      nativeV8FeedbackPolicy: v8Policy,
    }),
    false,
  );

  // verifySmoke rejects v7 smoke for v8 formal, alien nativeV7FeedbackPolicy on v8, and forged v8 policy.
  const smokeId = randomUUID();
  const smokeRoot = rootFor(smokeId);
  t.after(() => fs.rmSync(smokeRoot, { recursive: true, force: true }));
  fs.mkdirSync(smokeRoot, { recursive: true });
  const liveV7SmokeRun = makeRunDir(path.join(root, "live-v7-smoke-template"), { condition: prokV7Condition, phase: "smoke", includeFeedback: "none" });
  const liveV7SmokeManifest = { ...liveV7SmokeRun.manifest, config: { ...liveV7SmokeRun.manifest.config, workload: "deepseek" } };
  const liveV7SmokeExec = { ...liveV7SmokeRun.execution, id: smokeId, partial: false, manifest: liveV7SmokeManifest };
  seal(path.join(smokeRoot, "execution.json"), liveV7SmokeExec);
  seal(path.join(smokeRoot, "stopped.json"), { id: smokeId, at: timeAt(250), systemID: null });
  seal(path.join(smokeRoot, "smoke.json"), {
    run: smokeId,
    execution: bound(liveV7SmokeExec),
    status: "SMOKE_ONLY",
    coverage: { planned: 2, observed: 2, graded: 0 },
    comparison: { nativeCondition: prokV7Condition, nativeMaintenance: [], nativeValidationFeedback: { admitted: 0, observed: 0, unobserved: 0, calls: [] } },
    requests: [],
  });
  const smokeSha = sha(fs.readFileSync(path.join(smokeRoot, "smoke.json")));
  const v8FormalCfg = comparisonProfile({
    system: prokV8System,
    phase: "formal",
    cohort: "v8-live-strict",
    endpoint: "http://127.0.0.1:49152/chat/completions",
    runtimeDigest: liveV7SmokeManifest.config.comparison.nativeRuntime,
    rehearsalWorkProfile: goWorkRoute.profile,
  });
  const v8FormalManifest = {
    ...liveV7SmokeManifest,
    suite: { id: v8FormalCfg.case, timeline: v8FormalCfg.timeline },
    config: { ...v8FormalCfg, workload: "deepseek", comparison: { ...v8FormalCfg.comparison, smoke: { run: smokeId, sha256: smokeSha } } },
    nativeV8FeedbackPolicy: v8Policy,
  };
  delete v8FormalManifest.nativeV7FeedbackPolicy;
  assert.throws(() => verifySmoke(v8FormalManifest), /Live formal admission needs a stopped, matching smoke/);

  // Even a matching-condition v8 smoke carrying alien nativeV7FeedbackPolicy or tampered nativeV8FeedbackPolicy is refused by verifySmoke.
  const v8SmokeId = randomUUID();
  const v8SmokeRoot = rootFor(v8SmokeId);
  t.after(() => fs.rmSync(v8SmokeRoot, { recursive: true, force: true }));
  fs.mkdirSync(v8SmokeRoot, { recursive: true });
  const liveV8SmokeRun = makeRunDir(path.join(root, "live-v8-smoke-template"), { condition: prokV8Condition, phase: "smoke", includeFeedback: "none" });
  const liveV8SmokeManifest = { ...liveV8SmokeRun.manifest, config: { ...liveV8SmokeRun.manifest.config, workload: "deepseek" } };
  const liveV8SmokeExec = { ...liveV8SmokeRun.execution, id: v8SmokeId, partial: false, manifest: liveV8SmokeManifest };
  seal(path.join(v8SmokeRoot, "execution.json"), liveV8SmokeExec);
  seal(path.join(v8SmokeRoot, "stopped.json"), { id: v8SmokeId, at: timeAt(250), systemID: null });
  seal(path.join(v8SmokeRoot, "smoke.json"), {
    run: v8SmokeId,
    execution: bound(liveV8SmokeExec),
    status: "SMOKE_ONLY",
    coverage: { planned: 2, observed: 2, graded: 0 },
    comparison: { nativeCondition: prokV8Condition, nativeMaintenance: [], nativeValidationFeedback: { admitted: 0, observed: 0, unobserved: 0, calls: [] } },
    requests: [],
  });
  const v8SmokeSha = sha(fs.readFileSync(path.join(v8SmokeRoot, "smoke.json")));
  const v8FormalOnV8Smoke = {
    ...liveV8SmokeManifest,
    suite: { id: v8FormalCfg.case, timeline: v8FormalCfg.timeline },
    config: { ...v8FormalCfg, workload: "deepseek", comparison: { ...v8FormalCfg.comparison, smoke: { run: v8SmokeId, sha256: v8SmokeSha } } },
  };
  assert.throws(() => verifySmoke({ ...v8FormalOnV8Smoke, nativeV7FeedbackPolicy: v7Policy }), /Live formal admission needs a stopped, matching smoke/);
  assert.throws(() => verifySmoke({ ...v8FormalOnV8Smoke, nativeV8FeedbackPolicy: { ...v8Policy, retest: "forged" } }), /Live formal admission needs a stopped, matching smoke/);
});

test("source audit: shared feedback/receipt predicates and explicit feedbackModeForCondition wiring stay intact", () => {
  const opDir = path.join(repository, "test_case/online/benchmark/operator");
  for (const file of ["cli.ts", "experiment-policy.ts", "native-runtime.ts", "prok-v5-archive.ts"]) {
    const text = fs.readFileSync(path.join(opDir, file), "utf8");
    assert.doesNotMatch(text, /\bprokV6Condition\b/, `${file} must not compare prokV6Condition directly`);
  }
  const bundleText = fs.readFileSync(path.join(opDir, "bundle.ts"), "utf8");
  assert.equal((bundleText.match(/\bprokV6Condition\b/g) ?? []).length, 2);
  assert.doesNotMatch(bundleText, /\breadProkV7FeedbackSummary\b/, "bundle.ts must consume generic readProkFeedbackSummary");
  assert.match(bundleText, /\breadProkFeedbackSummary\b/);

  const cliText = fs.readFileSync(path.join(opDir, "cli.ts"), "utf8");
  // v9 explicitly inherits v8 at the caller; the historical mode helper stays unchanged.
  assert.match(cliText, /prokV8Condition as inheritedV8Condition/, "cli.ts must bind the actual v8 condition for inherited feedback");
  assert.match(cliText, /feedback:\s*feedbackModeForCondition\(comparison\?\.nativeCondition === prokV9Condition \? inheritedV8Condition : comparison\?\.nativeCondition\)/, "cli.ts must pass the shared ProkFeedbackMode enum, mapping only v9 to inherited v8");
  assert.doesNotMatch(cliText, /feedback:\s*comparison\?\.nativeCondition\s*===/);
});
