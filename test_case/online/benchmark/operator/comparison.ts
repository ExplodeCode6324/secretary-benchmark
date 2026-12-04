import { prokV9Condition } from "./prok-zero-reasoning.ts";
import { prokV9Allocations } from "./prok-v9-shell.ts";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { prokV5Allocations, prokV5Names } from "./prok-v5-policy.ts";
import { isProkV5Family, prokZeroCondition, prokZeroHighCondition, type ProkV5FamilyCondition } from "./prok-zero-reasoning.ts";
import { isProkRouted, prokGoRoutingCondition, prokMultitaskOffCondition } from "./prok-go-routing.ts";
import {
  checkCapacityWitness,
  isSecretaryCapacityCondition,
  type SecretaryCapacityCondition,
  type SecretaryCapacityPolicy,
  type SecretaryCapacityWitness,
} from "./secretary-capacity.ts";
import type { ParkedWorld } from "./secretary-drain.ts";
import {
  validateDiagnosticAdmissionComparison,
  type DiagnosticAdmissionCondition,
  type HistoricalProvenanceInput,
  type SealedHistoricalProvenanceRef,
} from "./diagnostic-admission.ts";
import { noLinks, repository, requireThat, sha } from "../io.ts";
import { goAPI, goBaseRates, goCanonicalModel, goCatalogue, goModel, goVersion } from "../stage-c-go-provider.ts";

export const directModel = "deepseek-flash";
export const directEndpoint = "https://api.deepseek.com/chat/completions";
export const prokGoReviewCondition = "prokbot-go-auto-review-v1";
export const isProkGoReview = (condition: unknown) => condition === prokGoReviewCondition || isProkRouted(condition);
export const goWorkRoute = Object.freeze({
  profile: "opencode-go-deepseek-v4.1-flash-1017",
  provider: "opencode-go",
  endpoint: `${goAPI}/chat/completions`,
  model: goModel,
  canonicalModel: goCanonicalModel,
} as const);
export const workLimits = {
  firstByteMs: 240_000,
  interFrameMs: 240_000,
  sendMs: 900_000,
  trajectoryMs: 5_400_000,
  boundaryMs: 900_000,
  contextTokens: 32_768,
  outputTokens: 4096,
} as const;

export type WorkCapability = { baseUrl: string; token: string };
export type TargetEvent = { id: string; sequence: number; text: string };
export type TargetIdentity = {
  process: string;
  session: string;
  store: string;
  conversation: string;
  cursor: string;
};
export type TargetDrain = {
  sequence: number;
  quiescent: true;
  evidence: unknown;
};
export type TargetBoundary = {
  kind: "fresh-session" | "same-conversation-reconnect" | "secretary-reopen";
  sequence: number;
  before: TargetIdentity;
  after: TargetIdentity;
  evidence: unknown;
};
export type Observation = {
  id: string;
  sequence: number;
  inputId: string;
  messages: { text: string }[];
  otherMessages?: { text: string }[];
  calls: unknown[];
  effects: unknown[];
  native?: unknown;
};
export type TargetStart = {
  target: "native" | "secretary";
  questionSeries: true;
  workload: "deepseek" | "deepseek-rehearsal";
  control: string;
  denied: string[];
  dsn: string | null;
  roles: Record<string, WorkCapability>;
  workModel?: { provider: typeof goWorkRoute.provider; id: typeof goModel };
  capacityPolicy?: SecretaryCapacityPolicy;
  ingress?: string;
  nativeRun?: { runtimeDir?: string; projectDir?: string; smokeToken?: string; ingressToken?: string };
  resume?: { nextSequence: number; identity: TargetIdentity };
};
export type TargetReady = {
  ready: true;
  denied: number;
  isolation: { positive: true; denied: true; evidence: unknown };
  identity: TargetIdentity;
  capacity?: SecretaryCapacityWitness;
  parkedWorld?: ParkedWorld;
};
export type WorkRole = {
  effort: "low" | "medium" | "high" | "max";
  temperature: number | null;
  tools: string[];
  allocations: number[];
};
export type Comparison = {
  phase: "smoke" | "formal";
  workProfile?: typeof goWorkRoute.profile;
  boundary: TargetBoundary["kind"];
  roles: Record<string, WorkRole>;
  release: {
    model: string;
    returnedModel: string;
    checkedAt: string;
    source: string;
    catalogueSha256?: string;
  };
  tariff: null | {
    checkedAt: string;
    source: string;
    cacheHit: number;
    cacheMiss: number;
    output: number;
  };
  adapter?: { entry: string; sha256: string; ingressPort?: number };
  rehearsalEndpoint?: string;
  smoke?: { run: string; sha256: string };
  admissionCondition?: DiagnosticAdmissionCondition;
  historicalProvenance?: HistoricalProvenanceInput | SealedHistoricalProvenanceRef;
  nativeRuntime?: string;
  nativeCondition?: "prokbot-native-wire-v1" | typeof prokGoReviewCondition | typeof prokGoRoutingCondition | typeof prokMultitaskOffCondition | typeof prokZeroCondition | typeof prokZeroHighCondition | ProkV5FamilyCondition;
  capacityCondition?: SecretaryCapacityCondition;
};

export function nativeIntegration(entry?: string) {
  if (entry === "test_case/online/benchmark/operator-adapters/pi.ts") return "pi";
  if (entry === "test_case/online/benchmark/operator-adapters/prokbot.ts") return "prokbot";
  return undefined;
}

const safe = (v: unknown) =>
  typeof v === "string" && /^[\w.:/-]{1,200}$/.test(v);
const object = (v: any) => v && typeof v === "object" && !Array.isArray(v);
const exact = (v: any, keys: string[]) =>
  object(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
const nonnegative = (v: any) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
const timestamp = (v: any) =>
  typeof v === "string" &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v;
const official = (v: any) =>
  typeof v === "string" &&
  /^https:\/\/api-docs\.deepseek\.com\/[A-Za-z0-9/_-]+$/.test(v);
const loopback = (v: any) => typeof v === "string" &&
  /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/chat\/completions$/.test(v) && Number(new URL(v).port) > 0;

export function validateGoWork(x: Comparison, live: boolean) {
  requireThat(x.workProfile === goWorkRoute.profile, "Unknown comparison work profile");
  requireThat(!Object.hasOwn(x, "nativeCondition") ||
    (isProkGoReview(x.nativeCondition) && nativeIntegration(x.adapter?.entry) === "prokbot" &&
      x.boundary === "same-conversation-reconnect"), "The ProkBot native wire exception is approved only for direct DeepSeek");
  if (isProkGoReview(x.nativeCondition)) {
    const v5 = isProkV5Family(x.nativeCondition);
    const template = JSON.parse(fs.readFileSync(path.join(repository, "examples/issue122-native-profiles.json"), "utf8")).profiles.prokbot.roles;
    requireThat(exact(x.roles, Object.keys(template)) && Object.entries(template).every(([role, p]: [string, any]) => {
      const r = x.roles[role];
      return exact(r, ["effort", "temperature", "tools", "allocations"]) && r.effort === p.effort && r.temperature === p.temperature &&
        JSON.stringify(r.allocations) === JSON.stringify(x.nativeCondition === prokV9Condition ? prokV9Allocations(role, x.phase, p[x.phase]) : v5 ? prokV5Allocations(role, x.phase, p[x.phase]) : p[x.phase]) &&
        JSON.stringify(r.tools) === JSON.stringify(role === "auto_review" ? ["classify_auto_review_action"] : v5 && role === "main_chat" ? prokV5Names : p.tools);
    }), "ProkBot Go role settings and allocations must match the pinned plan");
  }
  requireThat(live ? !Object.hasOwn(x, "rehearsalEndpoint") : x.tariff === null && loopback(x.rehearsalEndpoint),
    "Go work requires the fixed live endpoint or an unbilled rehearsal");
  requireThat(exact(x.release, ["model", "returnedModel", "checkedAt", "source", ...(live ? ["catalogueSha256"] : [])]) &&
    x.release.model === (live ? goVersion : "synthetic-rehearsal") &&
    [goModel, goCanonicalModel].some((model) => model === x.release.returnedModel) &&
    timestamp(x.release.checkedAt) && x.release.source === goCatalogue &&
    (!live || (typeof x.release.catalogueSha256 === "string" && /^[a-f0-9]{64}$/.test(x.release.catalogueSha256))),
    "Freeze the OpenCode Go catalogue release, digest and exact returned identity (alias or canonical)");
  const tariff = x.tariff;
  requireThat(tariff === null || (exact(tariff, ["checkedAt", "source", "cacheHit", "cacheMiss", "output"]) &&
    tariff.checkedAt === x.release.checkedAt && tariff.source === goCatalogue &&
    tariff.cacheHit === goBaseRates.cacheHit && tariff.cacheMiss === goBaseRates.cacheMiss && tariff.output === goBaseRates.output),
    "Invalid frozen OpenCode Go base tariff or catalogue provenance");
}

const witness = (v: unknown) =>
  object(v) && Object.keys(v as object).length > 0;
export function smokeMechanism(
  kind: Comparison["boundary"],
  events: Observation[],
  boundary: TargetBoundary,
  nativeCondition?: Comparison["nativeCondition"],
  smokeToken?: string,
) {
  if (kind === "secretary-reopen") {
    const after = events
      .slice(boundary.sequence)
      .find((e) => e.messages.some((m) => m.text.trim()));
    requireThat(after, "Smoke has no eligible Secretary reply after restart");
    return { kind, afterInput: after.inputId };
  }
  const prior = (boundary.evidence as any)?.smoke;
  const after = events
    .slice(boundary.sequence)
    .find((e) => witness((e.native as any)?.smokeRead));
  const proof =
    kind === "fresh-session"
      ? { write: prior?.write, read: (after?.native as any)?.smokeRead }
      : prior;
  const keys =
    kind === "fresh-session"
      ? ["write", "read"]
      : ["executorRoundTrip", "maintenance", "linkedStoreChange", ...(isProkGoReview(nativeCondition) ? ["autoReview"] : []),
          ...(isProkV5Family(nativeCondition) ? ["nativeMemory"] : [])];
  requireThat(
    exact(proof, keys) && keys.every((k) => witness(proof[k])),
    "Native smoke did not attest the selected mechanism",
  );
  if (isProkGoReview(nativeCondition)) requireThat(proof.autoReview.verdict === "ALLOW" &&
    proof.autoReview.agent === boundary.before.conversation && proof.autoReview.callId === proof.executorRoundTrip.id &&
    proof.autoReview.request === proof.executorRoundTrip.reviewRequest && proof.executorRoundTrip.executorArchitecture === "x86_64",
    "Native Go smoke lacks an action-bound automatic review and executor result");
  if (isProkV5Family(nativeCondition)) {
    const maintenance = proof.nativeMemory;
    requireThat(["AUTONOMOUS_INSERTED","VERIFIED_DEDUP","EMPTY_PROPOSAL_COMPLETED"].includes(maintenance.maintenance) &&
      ["AUTONOMOUS_INSERTED","EXPLICIT_TOOL_WRITE"].includes(maintenance.persistence) &&
      maintenance.sequence === 1 && maintenance.bot === boundary.before.conversation &&
      Array.isArray(maintenance.sourceEvidenceIds) && maintenance.sourceEvidenceIds.length > 0,
      "PROKBOT_V5_SMOKE_MAINTENANCE_UNPROVEN");
    const recall = events.find(e => e.sequence === 2 && (e.native as any)?.bot === boundary.after.conversation &&
      smokeToken && e.messages.some(m => m.text.includes(smokeToken)));
    requireThat(recall && smokeToken && /^D-SMOKE-[0-9A-F]{16}$/.test(smokeToken), "PROKBOT_V5_SMOKE_RECALL_UNOBSERVED");
    return { kind, ...proof, recall: {sequence: 2, inputId: recall.inputId, bot: boundary.after.conversation} };
  }
  return { kind, ...proof };
}
export function checkIdentity(value: any): asserts value is TargetIdentity {
  requireThat(
    exact(value, ["process", "session", "store", "conversation", "cursor"]) &&
      Object.values(value).every(safe),
    "Missing target identity witness",
  );
}
export function checkReady(
  value: any,
  denied: number,
  capacity?: SecretaryCapacityPolicy,
): asserts value is TargetReady {
  requireThat(
    value?.ready === true &&
      value.denied === denied &&
      value.isolation?.positive === true &&
      value.isolation?.denied === true &&
      witness(value.isolation.evidence),
    "Missing target isolation witness",
  );
  checkIdentity(value.identity);
  if (capacity) checkCapacityWitness(value.capacity, capacity);
  else requireThat(!Object.hasOwn(value, "capacity"), "Unexpected target capacity witness");
}
export function checkDrain(
  value: any,
  sequence: number,
): asserts value is TargetDrain {
  requireThat(
    value?.sequence === sequence &&
      value.quiescent === true &&
      witness(value.evidence),
    "Missing native quiescence witness",
  );
}
export function checkBoundary(
  value: any,
  kind: Comparison["boundary"],
  sequence: number,
): asserts value is TargetBoundary {
  requireThat(
    value?.kind === kind &&
      value.sequence === sequence &&
      witness(value.evidence),
    "Missing boundary witness",
  );
  checkIdentity(value.before);
  checkIdentity(value.after);
  const { before, after } = value;
  requireThat(
    before.process !== after.process && before.store === after.store,
    "Boundary must replace the native process in the same store",
  );
  requireThat(
    kind === "fresh-session"
      ? before.session !== after.session
      : before.conversation === after.conversation &&
          before.cursor === after.cursor,
    "Boundary did not preserve the selected continuity policy",
  );
}
export function checkObservation(
  value: any,
  event: TargetEvent,
  ack: any,
): asserts value is Observation {
  requireThat(
    ack?.id === event.id &&
      ack.sequence === event.sequence &&
      safe(ack.inputId) &&
      value?.id === event.id &&
      value.sequence === event.sequence &&
      value.inputId === ack.inputId &&
      Array.isArray(value.messages) &&
      value.messages.every((r: any) => typeof r?.text === "string") &&
      Array.isArray(value.calls) &&
      Array.isArray(value.effects),
    "Missing normal-entry observation or acknowledgement",
  );
}

export function adapterProgram(
  spec: NonNullable<Comparison["adapter"]>,
  live: boolean,
) {
  requireThat(
    exact(spec, [
      "entry",
      "sha256",
      ...(Object.hasOwn(spec ?? {}, "ingressPort") ? ["ingressPort"] : []),
    ]) &&
      (!Object.hasOwn(spec, "ingressPort") ||
        (Number.isSafeInteger(spec.ingressPort) &&
          spec.ingressPort! >= 1024 &&
          spec.ingressPort! <= 65535)) &&
      /^test_case\/(?:online\/benchmark\/operator-adapters|offline\/benchmark\/fixtures)\/[a-zA-Z0-9_-]+\.ts$/.test(
        spec.entry,
      ) &&
      (!live || spec.entry.startsWith("test_case/online/")) &&
      /^[a-f0-9]{64}$/.test(spec.sha256),
    "Native adapter requires a pinned benchmark entry (offline fixtures only for rehearsal)",
  );
  const entry = path.join(repository, spec.entry);
  noLinks(entry);
  requireThat(
    sha(fs.readFileSync(entry)) === spec.sha256,
    "Native adapter entry digest mismatch",
  );
  if (live)
    requireThat(
      execFileSync("git", ["-C", repository, "ls-files", "--", spec.entry], {
        encoding: "utf8",
      }).trim() === spec.entry,
      "Live native adapter must be tracked",
    );
  return entry;
}

export function validateComparison(c: any) {
  const x = c.comparison;
  const live = c.workload === "deepseek";
  const smoke = x?.phase === "smoke";
  const diagnosticAdmission = Object.hasOwn(x ?? {}, "admissionCondition");
  const native = nativeIntegration(x?.adapter?.entry);
  requireThat(
    exact(x, [
      "phase",
      "boundary",
      "roles",
      "release",
      "tariff",
      ...(Object.hasOwn(x ?? {}, "workProfile") ? ["workProfile"] : []),
      ...(c.target === "native" ? ["adapter"] : []),
      ...(native ? ["nativeRuntime"] : []),
      ...(Object.hasOwn(x ?? {}, "nativeCondition") ? ["nativeCondition"] : []),
      ...(Object.hasOwn(x ?? {}, "capacityCondition") ? ["capacityCondition"] : []),
      ...(diagnosticAdmission ? ["admissionCondition"] : []),
      ...(Object.hasOwn(x ?? {}, "historicalProvenance") ? ["historicalProvenance"] : []),
      ...(!live ? ["rehearsalEndpoint"] : smoke || diagnosticAdmission ? [] : ["smoke"]),
    ]) &&
      (smoke || x.phase === "formal") &&
      c.suite === "question-series-v2" &&
      c.billingPolicy === "record-only" &&
      typeof c.cohort === "string" &&
      c.timeoutSeconds === 900 &&
      c.maxJudgeCalls === (smoke ? 0 : 40) &&
      c.judge === (!live || smoke ? "fixture" : "hermes-go") &&
      (smoke
        ? c.timeline.length >= 2 &&
          c.timeline.length <= 6 &&
          c.workloadCallsPerEvent === 12
        : c.timeline.length === 6 &&
          c.workloadCallsPerEvent === (c.comparison.nativeCondition === prokV9Condition ? 11 : 8) &&
          c.timeline.filter((e: any) => e.type === "question").length === 3) &&
      (c.target === "secretary"
        ? x.boundary === "secretary-reopen"
        : c.target === "native" &&
          ["fresh-session", "same-conversation-reconnect"].includes(
            x.boundary,
          )),
    "Invalid comparison profile or limits",
  );
  if (live && !smoke && !diagnosticAdmission)
    requireThat(
      exact(x.smoke, ["run", "sha256"]) &&
        /^[0-9a-f-]{36}$/.test(x.smoke.run) &&
        /^[0-9a-f]{64}$/.test(x.smoke.sha256),
      "Live formal profile needs the completed live smoke digest",
    );
  validateDiagnosticAdmissionComparison(c);
  if (Object.hasOwn(x, "workProfile")) {
    requireThat(c.target === "secretary" || native, "Go work needs a built-in native comparison target");
    validateGoWork(x, live);
  } else {
    requireThat(
      exact(x.release, ["model", "returnedModel", "checkedAt", "source"]) &&
        safe(x.release.model) &&
        safe(x.release.returnedModel) &&
        timestamp(x.release.checkedAt) &&
        official(x.release.source),
      "Freeze the release and expected returned identity",
    );
    if (x.tariff !== null)
      requireThat(
        exact(x.tariff, ["checkedAt", "source", "cacheHit", "cacheMiss", "output"]) &&
          timestamp(x.tariff.checkedAt) &&
          official(x.tariff.source) &&
          [x.tariff.cacheHit, x.tariff.cacheMiss, x.tariff.output].every(nonnegative),
        "Invalid frozen DeepSeek tariff",
      );
  }
  if (!live)
    requireThat(
      loopback(x.rehearsalEndpoint),
      "Rehearsal provider must be an explicit loopback endpoint",
    );
  if (c.target === "native") adapterProgram(x.adapter, live);
  if (native)
    requireThat(/^[a-f0-9]{64}$/.test(x.nativeRuntime) && !x.adapter.ingressPort &&
      !Object.hasOwn(x.roles ?? {}, "native"), "Pinned native runtime and controller-owned ingress required");
  if (Object.hasOwn(x, "nativeCondition")) requireThat(native === "prokbot" &&
    x.boundary === "same-conversation-reconnect" && (x.workProfile === goWorkRoute.profile
      ? isProkGoReview(x.nativeCondition) : x.nativeCondition === "prokbot-native-wire-v1"),
    "Invalid distinct ProkBot native wire condition");
  if (Object.hasOwn(x, "capacityCondition"))
    requireThat(
      c.target === "secretary" &&
        x.boundary === "secretary-reopen" &&
        !Object.hasOwn(x, "adapter") &&
        !Object.hasOwn(x, "nativeRuntime") &&
        !Object.hasOwn(x, "nativeCondition") &&
        isSecretaryCapacityCondition(x.capacityCondition),
      "Invalid Secretary capacity condition",
    );
  if (!live && x.adapter?.ingressPort)
    requireThat(
      x.adapter.ingressPort !== Number(new URL(x.rehearsalEndpoint).port),
      "Native ingress must not bypass the work broker",
    );
  requireThat(object(x.roles), "Missing work roles");
  const names = Object.keys(x.roles);
  requireThat(
    names.length >= 1 &&
      names.length <= 16 &&
      (c.target !== "secretary" || names.sort().join(",") === "main,task"),
    "Missing target work roles",
  );
  const totals = new Array(c.timeline.length).fill(0);
  for (const role of names) {
    const r = x.roles[role];
    requireThat(
      /^[a-z][a-z0-9_-]{0,31}$/.test(role) &&
        exact(r, ["effort", "temperature", "tools", "allocations"]) &&
        ["low", "medium", "high", "max"].includes(r.effort) &&
        (r.temperature === null ||
          (nonnegative(r.temperature) && r.temperature <= 2)) &&
        Array.isArray(r.tools) &&
        r.tools.every(
          (t: any) => typeof t === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(t),
        ) &&
        new Set(r.tools).size === r.tools.length &&
        Array.isArray(r.allocations) &&
        r.allocations.length === totals.length &&
        r.allocations.every(
          (n: any) =>
            Number.isSafeInteger(n) && n >= 0 && n <= c.workloadCallsPerEvent,
        ),
      "Invalid role wire settings or allocation: " + role,
    );
    r.allocations.forEach((n: number, i: number) => {
      totals[i] += n;
    });
  }
  requireThat(
    totals.every((n) => n > 0 && n <= c.workloadCallsPerEvent) &&
      (!smoke || totals.reduce((a, b) => a + b, 0) <= (c.comparison.nativeCondition === prokV9Condition ? 17 : 12)),
    "Role allocations exceed event or smoke ceiling",
  );
}

export function comparisonCeiling(c: any) {
  return c.comparison.nativeCondition === prokV9Condition ? (c.comparison.phase === "smoke" ? 17 : 65) : c.comparison.phase === "smoke" ? 12 : 48;
}
