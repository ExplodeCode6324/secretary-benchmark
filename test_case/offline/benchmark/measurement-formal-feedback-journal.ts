/** Shared synthetic H2 writer used by the isolation and feedback tests. */
import { captureReadback } from "./measurement-formal-capture-budget.ts";
import { captureBudget } from "../../online/benchmark/measurement/formal/secretary/capture-budget.ts";
import { nativeLog } from "./measurement-formal-native-log.ts";
import { nativeEvidence } from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import { SandboxLedger } from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import type { EvidenceRef } from "../../online/benchmark/measurement/v3/contract.ts";
import {
  windowSchedule,
  disabledJudge,
} from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import { usableInput } from "../../online/benchmark/measurement/v3/config.ts";
import type { RoleBudget } from "../../online/benchmark/measurement/v3/contract.ts";

import fs from "node:fs";
import path from "node:path";
import { sha } from "../../online/benchmark/io.ts";
import {
  formalDigest,
  fixedWindowPolicy,
  freezeFormal,
} from "../../online/benchmark/measurement/formal/contract.ts";

export const h = sha("fixture-only");
export const endpoint = "http://127.0.0.1:1/v1/chat/completions";
export const now = "2025-01-01T00:05:00.000Z";
const tools = [
  "sandbox_mail",
  "sandbox_task_registry",
  "sandbox_resource_read",
];
const common = {
  runtime: h,
  adapter: h,
  initial: h,
  prompts: h,
  tools,
  permissions: ["isolated", "resource-pages-v2"],
};
export const build = {
  variant: "original" as const,
  fingerprint: h,
  manifestSha256: h,
  hostImageId: "sha256:" + h,
};
export function scheduleFor(
  evidence: string,
  diagnostic = false,
  window = 200000,
  marked = true,
) {
  return windowSchedule({
    ...(diagnostic ? { diagnostic: "issue8-diagnostic-v1" } : {}),
    purpose: "window",
    batch: "offline-isolation-stock",
    seed: h,
    route: { kind: "fixture", endpoint },
    semanticTime: "2025-01-01T00:00:00.000Z",
    deadline: "2025-01-02T00:00:00.000Z",
    idleMs: 60000,
    backoffMs: 10,
    maxDurationMs: 180000,
    maxSteps: 180,
    conditions: {
      ...(marked ? { windowPolicy: fixedWindowPolicy } : {}),
      source: h,
      judge: disabledJudge,
      tooling: h,
      policy: h,
      evidence,
      arms: {
        secretary: { ...common, profile: pairProfile("secretary", window) },
        prokbot: {
          ...common,
          profile: pairProfile("prokbot", window),
          prokbotBuild: build,
        },
      },
    },
  });
}
// The P8 capacity control retains its 128000 profile and original rejection.
export const schedule = scheduleFor(nativeEvidence, false, 128000, false);
export const feedbackSchedule = scheduleFor(nativeEvidence);
export function journal(
  root: string,
  armIndex: 0 | 1,
  fault: string,
  frozenSchedule = schedule,
) {
  const { spec, workload } = frozenSchedule.select(
    frozenSchedule.manifest.runs[armIndex].run,
  );
  const frozen = freezeFormal(spec);
  const { run, schema, sample, arm, repeat } = spec.plan;
  const scope = { run, schema, sample, arm, repeat, freeze: frozen.freeze };
  const absent = {
    reason: "UNOBSERVED" as const,
    detail: "No independent binding at collection",
  };
  let at = fault === "expired" ? "2025-01-03T00:00:00.000Z" : now;
  function put(name: string, text: string | Buffer) {
    fs.writeFileSync(path.join(root, name), text, { mode: 0o600 });
    return sha(text);
  }
  let head = {
    owner: "offline-fixture",
    count: 0,
    digest: put("frozen.json", JSON.stringify(frozen)),
  };
  function event(entry: unknown) {
    const count = head.count + 1;
    const digest = put(
      "event-" + String(count).padStart(9, "0") + ".json",
      JSON.stringify({ entry, parent: head, at }),
    );
    head = { ...head, count, digest };
  }
  const blob = (value: unknown) => {
    const data = Buffer.isBuffer(value) ? value : JSON.stringify(value);
    const sha256 = put(sha(data) + ".blob", data);
    return {
      sha256,
      bytes: Buffer.byteLength(data),
      mediaType: Buffer.isBuffer(value)
        ? "text/event-stream"
        : "application/json",
    };
  };
  const refs: EvidenceRef[] = [];
  let step = spec.actions[0];
  let mark: EvidenceRef["watermark"] = absent;
  function record(
    source: string,
    value: unknown,
    seq = 1,
    metadata: Partial<
      Pick<
        EvidenceRef,
        | "kind"
        | "watermark"
        | "call"
        | "task"
        | "execution"
        | "session"
        | "sourceVersion"
      >
    > = {},
  ) {
    const wire = source.startsWith("capture.");
    if (source === "secretary.native-store" && fault === "cas-drift") {
      const copy = structuredClone(value) as { objects: [string, string][] };
      copy.objects[0][1] = "";
      value = copy;
    }
    if (source === "secretary.native-initial" && fault === "prefix-splice") {
      const copy = structuredClone(value) as {
        initial: { journalHash?: string };
      };
      if (copy.initial.journalHash) copy.initial.journalHash = h;
      value = copy;
    }
    if (
      source === "secretary.native-store" &&
      fault === "empty-restart" &&
      (value as any).generation === 2
    )
      value = { ...(value as object), journal: "" };
    if (source === "secretary.restart-native" && fault === "wrong-restart")
      value = { ...(value as object), generation: 2 };
    const ref: EvidenceRef = {
      ...scope,
      at,
      sequence: step.sequence,
      phase: step.phase,
      kind: wire
        ? "wire"
        : /^secretary\.(native-|final-native|restart-native)/.test(source)
          ? "diagnostic"
          : "host",
      sourceVersion: source.startsWith("secretary.") ? "core-v4" : "formal-v1",
      source,
      session: source.startsWith("secretary.") ? { value: "session" } : absent,
      execution: absent,
      task: absent,
      watermark: source.startsWith("secretary.") ? mark : absent,
      call: wire ? { value: "wire-" + seq } : absent,
      ...metadata,
      content: { value: blob(value) },
    };
    refs.push(ref);
    event({ type: "evidence", ref });
    if (source === "secretary.native-closed" && fault === "extra-end") {
      refs.push(ref);
      event({ type: "evidence", ref });
    }
    return ref;
  }
  const save = (dispatch: string, state: unknown) =>
    event({
      type: "checkpoint",
      key: step.key,
      value: {
        ...scope,
        at,
        sequence: step.sequence,
        phase: step.phase,
        dispatch,
        state: blob(state),
        watermark: (state as { watermark?: unknown }).watermark ?? absent,
        evidence: refs.splice(0),
      },
    });
  const reserve = () =>
    save("RESERVED", { key: step.key, inputSha256: step.inputSha256 });
  const domain = spec.bindings.domain;
  const host = new SandboxLedger(
    workload.fixtures,
    () => {},
    undefined,
    domain,
    "resource-pages-v2",
  );
  return {
    native: nativeLog(run, frozen.freeze, domain),
    spec,
    workload,
    domain,
    host,
    at,
    absent,
    frozen,
    put,
    event,
    record,
    save,
    reserve,
    mark: (cursor: ReturnType<typeof cursorFor>) => {
      mark = { value: cursor };
    },
    refs: () => [...refs],
    head: () => head,
    advanceClock: (ms: number) => {
      at = new Date(Date.parse(at) + ms).toISOString();
    },
    step: (i: number) => {
      step = spec.actions[i];
    },
  };
}
export type Journal = ReturnType<typeof journal>;
export function cursorFor(sequence: number, digest: string) {
  const owner = "owner";
  return {
    owner,
    sequence,
    digest,
    token: Buffer.from(
      JSON.stringify({ owner_id: owner, sequence, digest }),
    ).toString("base64url"),
  };
}
// A compact Core DTO fixture. Build wire, in-flight policy and post-response
// diagnostics separately. No live process or service is opened for either arm.
export function coreBudget(b: RoleBudget, retry = false, reserve = 0) {
  const g = b.generation!;
  const out = retry ? g.retryRequestOutputTokens! : g.requestOutputTokens;
  const usable = usableInput(b, out, reserve);
  return {
    role: b.role,
    policy_id: h,
    catalog_context_window: b.catalogWindow,
    catalog_max_output_tokens: b.catalogOutput,
    effective_context_window: b.effectiveWindow,
    estimated_tokens: 100,
    usable_input_tokens: usable,
    occupancy: 100 / usable,
    world_reserve_tokens: 0,
    tool_reserve_tokens: reserve,
    safety_margin_tokens: b.safetyTokens,
    count_method: "utf8_bytes_upper_estimate_v1",
    count_source: "fixture",
    deployment_limit_verified: true,
    requested_output_tokens: out,
    effective_output_tokens: out,
    generation_policy: {
      version: 1,
      tier: retry ? "retry" : "initial",
      initial_request_output_tokens: g.requestOutputTokens,
      retry_request_output_tokens: g.retryRequestOutputTokens ?? null,
      deployment_context_window: b.effectiveWindow,
      input_limit_tokens: b.inputTokens,
      role_output_limit_tokens: b.outputTokens,
      business_output_limit_tokens: null,
      requested_reasoning: g.reasoning,
      adapter_reasoning: g.reasoning,
      reasoning_fallback: null,
      reasoning_token_limit: "unsupported",
      reduction_reasons: [],
      ...(b.role === "main" ? { memory_layout_version: 2 } : {}),
    },
  };
}
const localUrl = (epoch: number) =>
  "http://127.0.0.1:" + (21000 + epoch) + "/v1";
export function budgetReadback({ spec }: Journal, epoch = 1) {
  return captureReadback(spec.plan.profile, localUrl(epoch));
}
export function commitment(
  j: Journal,
  epoch: number,
  generations: number[],
  address = epoch,
) {
  const roles = captureBudget(
    j.spec.plan.profile,
    budgetReadback(j, address),
    localUrl(address),
  );
  return formalDigest({
    version: "capture-budget-v1",
    freeze: j.frozen.freeze,
    domain: j.domain,
    epoch,
    boots: generations.map((generation) => ({
      generation,
      instance: "instance-" + generation,
      roles,
    })),
  });
}
export function sealJournal(root: string, log: Journal, complete = false) {
  const { put, frozen } = log;
  const head = log.head();
  put("head.json", JSON.stringify(head));
  const members = fs
    .readdirSync(root)
    .sort()
    .map((name) => {
      const data = fs.readFileSync(path.join(root, name));
      return { name, sha256: sha(data), bytes: data.length };
    });
  const digest = put(
    "seal.json",
    JSON.stringify({
      schema: "formal-seal-v1",
      freeze: frozen.freeze,
      head,
      recovery: null,
      result: complete ? "COMPLETE" : "INCOMPLETE",
      members,
    }),
  );
  return digest;
}
