import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { handlePiTarget } from "../pi/target.ts";
import type { Observation, TargetIdentity, TargetStart } from "../operator/comparison.ts";
import { need, serveNative } from "./protocol.ts";

const runStore = "pi-store-" + createHash("sha256").update(process.cwd()).digest("hex");
const identity = (s: any): TargetIdentity => {
  need(s?.pid && s.sessionId && s.sessionFile, "PI_NATIVE_IDENTITY_MISSING");
  return { process: `pid-${s.pid}`, session: s.sessionId, store: runStore,
    conversation: s.sessionId, cursor: `messages-${s.messageCountAtStart}` };
};
const events: Observation[] = [];
let last: any, drain: any, write: object | undefined, smokeToken: string | undefined;
let fresh = false, initialized = false, stopped = false;
const stamp = () => new Date().toISOString();
function linkedStore(files: string[], token: string) {
  return files.flatMap((file) => {
    const raw = fs.readFileSync(path.join(process.cwd(), "pi-agent", file));
    return raw.includes(token) ? [{ file, sha256: createHash("sha256").update(raw).digest("hex") }] : [];
  });
}

serveNative("pi-hermes-memory", async (command, data) => {
  if (command === "start") {
    const start = data as TargetStart;
    const p = start.nativeRun;
    need(start.target === "native" && start.dsn === null && !start.resume && p?.runtimeDir && p.projectDir && start.roles.native,
      "PI_COMPARISON_START_CONTRACT");
    initialized = true;
    const ready = await handlePiTarget("start", {
      control: start.control, denied: start.denied, runtimeDir: p.runtimeDir, projectDir: p.projectDir,
      gateway: start.roles.native.baseUrl, capability: start.roles.native.token, turnTimeoutMs: 885_000,
      ...(start.workModel ? { provider: start.workModel.provider, modelId: start.workModel.id } : {}),
      shutdownTimeoutMs: 20_000,
    });
    smokeToken = p.smokeToken;
    return { ready: true, denied: ready.denied, identity: identity(ready.session),
      isolation: { positive: true, denied: true, evidence: { runtime: ready.runtime, session: ready.session, at: stamp() } } };
  }
  if (command === "deliver") {
    const ack = await handlePiTarget("deliver", data);
    last = await handlePiTarget("observe");
    const { messages, calls, effects, id, inputId, sequence, ...native } = last;
    const successful = (name: string) => last.toolExecutions.filter((t: any) => t.toolName === name && !t.isError);
    const reads = fresh ? successful("memory_search").filter((t: any) => smokeToken && JSON.stringify(t.result).includes(smokeToken)) : [];
    if (smokeToken && sequence === 1 && native.storeBefore.digest !== native.storeAfter.digest) {
      const files = linkedStore(native.storeAfter.files, smokeToken);
      const tools = successful("memory_add");
      if (files.length && tools.length) write = { files, tools: tools.map((t: any) => t.toolCallId), at: stamp() };
    }
    events.push({ id, sequence, inputId,
      messages: messages.filter((r: any) => r.stopReason === "stop" && !r.errorMessage).map((r: any) => ({ text: r.text })),
      otherMessages: messages.filter((r: any) => r.stopReason !== "stop" || r.errorMessage), calls, effects,
      native: { ...native, observedAt: stamp(), ...(reads.length ? { smokeRead: { tools: reads.map((t: any) => t.toolCallId), at: stamp() } } : {}) } });
    need(!messages.some((m: any) => m.errorMessage || ["error", "aborted"].includes(m.stopReason)), "PI_NATIVE_TURN_FAILED");
    return ack;
  }
  if (command === "observe") return events.at(-1);
  if (command === "drain") {
    need(data.sequence === last?.sequence && data.broker && data.broker.pending === 0, "PI_BROKER_DRAIN_UNAVAILABLE");
    drain = await handlePiTarget("wait_drain", { helperRequests: data.broker.helpers, timeoutMs: 60_000,
      reviewThresholdCrossed: last.reviewThresholdCrossed, brokerInFlight: data.broker.pending });
    if (!drain.settled || !drain.admissionOk) process.stderr.write(JSON.stringify(drain) + "\n");
    need(drain.settled && drain.admissionOk, `PI_DRAIN: ${drain.outcome}: ${drain.reason}`);
    return { sequence: data.sequence, quiescent: true, evidence: { ...drain, broker: data.broker, at: stamp() } };
  }
  if (command === "boundary") {
    need(!fresh && drain?.admissionOk && data.sequence === last?.sequence, "PI_BOUNDARY_NOT_DRAINED");
    const reopened = await handlePiTarget("reopen");
    need(reopened.distinctProcess && reopened.distinctSessionId && reopened.distinctSessionFile && reopened.after.messageCountAtStart === 0,
      "PI_REOPEN_NOT_DISTINCT_AND_EMPTY");
    fresh = true;
    return { kind: "fresh-session", sequence: data.sequence, before: identity(reopened.before), after: identity(reopened.after),
      evidence: { ...reopened, at: stamp(), ...(write ? { smoke: { write } } : {}) } };
  }
  if (command === "export") return events;
  if (command === "stop") {
    const s = await handlePiTarget("stop");
    stopped = true;
    return { stopped: s.shutdown.clean && !s.terminalFailure, evidence: { ...s, at: stamp() } };
  }
  throw Error("PI_UNSUPPORTED_COMMAND");
}, async () => { if (initialized && !stopped) await handlePiTarget("stop"); });
