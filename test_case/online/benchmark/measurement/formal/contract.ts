import {
  pairPolicy,
  windowVersion,
  workPolicy,
  prokbotThreshold,
} from "../v3/pair.ts";
import { isDeepStrictEqual } from "node:util";
import { Type as T, type Static, type TProperties } from "typebox";
import { Check } from "typebox/value";
import { requireThat, sha } from "../../io.ts";
import {
  assertInstant,
  assertPlanShape,
  candidates,
  type Plan,
} from "../v3/contract.ts";
import { validateProfile } from "../v3/config.ts";

// W4 is the workload version, not the admission rule. The frozen marker
// distinguishes historical two-source evidence at the very same size.
export const fixedWindowPolicy = "issue8-fixed-200000-v2" as const;
export const fixedWindow = 200000;
export const go = Object.freeze({
  provider: "opencode-go",
  model: "deepseek-v4.1-flash",
  announced: "deepseek/deepseek-v4.1-flash-1214",
  served: "deepseek-v4.1-flash",
  endpoint: "https://opencode.ai/inference/go/openai/v1/chat/completions",
});
const object = <P extends TProperties>(fields: P) =>
  T.Object(fields, { additionalProperties: false });
const text = T.String({ pattern: "\\S" });
const digest = T.String({ pattern: "^[a-f0-9]{64}$" });
const name = T.String({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$" });
const ms = T.Integer({ minimum: 1, maximum: 2147483647 });
const action = object({
  key: text,
  phase: text,
  sequence: T.Integer({ minimum: 1 }),
  inputSha256: digest,
});
const bindings = object({
  batch: digest,
  domain: digest,
  initial: digest,
  prompts: digest,
  materials: digest,
  schedule: digest,
  controls: digest,
  evidence: digest,
  policy: digest,
});
const descriptor = object({
  schema: T.Literal("formal-v1"),
  purpose: T.Enum([
    "probe",
    "window",
    "preflight",
    "formal",
    "calibration",
    "grade",
    "regrade",
  ]),
  track: T.Enum(["private", "longmem", "diagnostic"]),
  plan: T.Unknown(),
  windowPolicy: T.Optional(T.Literal(fixedWindowPolicy)),
  actions: T.Array(action, { minItems: 1 }),
  bindings,
  // No private filenames enter the frozen record. Only the calling host resolves them.
  route: T.Union([
    object({ kind: T.Literal("go") }),
    object({ kind: T.Literal("fixture"), endpoint: text }),
  ]),
  // Per-operation inactivity and proven-unsent backoff, never a run budget.
  idleMs: ms,
  backoffMs: ms,
});
export type FormalAction = Static<typeof action>;
export type FormalSpec = Omit<Static<typeof descriptor>, "plan"> & {
  plan: Plan;
};
export type CredentialRef = { key: string; billing: string };
export type Authentication = {
  account: string;
  identity: string;
  receipt: string;
  reference: string;
  keyReference: string;
  at: string;
};
export type FrozenFormal = {
  spec: FormalSpec;
  model: typeof go;
  auth: Authentication | null;
  freeze: string;
};
export function isJudge(spec: FormalSpec) {
  return ["calibration", "grade", "regrade"].includes(spec.purpose);
}
export function enabled(spec: FormalSpec) {
  requireThat(
    isJudge(spec)
      ? process.env.BENCHMARK_DISABLE_TARGET === "1" &&
          !process.env.BENCHMARK_DISABLE_JUDGE
      : !process.env.BENCHMARK_DISABLE_TARGET,
    "FORMAL_DISABLED",
  );
}
export function validRef(ref: CredentialRef) {
  requireThat(
    Check(object({ key: name, billing: name }), ref) && ref.key !== ref.billing,
    "FORMAL_CREDENTIAL_REFERENCE",
  );
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  return value;
}
export function formalDigest(value: unknown) {
  const json = JSON.stringify(canonical(value));
  requireThat(
    json && isDeepStrictEqual(value, JSON.parse(json)),
    "FORMAL_LOSSY_JSON",
  );
  return sha(json);
}
export function immutable<T>(v: T): T {
  if (v && typeof v === "object") {
    for (const item of Object.values(v)) immutable(item);
    Object.freeze(v);
  }
  return v;
}

// Validate the common v3 scope, with live-only profile and build rules here.
// v3's scripted-only lifecycle, credential and experiment gates stay intact.
function assertLivePlan(p: unknown, fixture: boolean): asserts p is Plan {
  assertPlanShape(p);
  const { arm, profile, reset, prokbotBuild: build } = p;
  requireThat(
    p.transport === "live" &&
      profile.arm === arm &&
      profile.mode === "experimental" &&
      (p.taskMode === "strict") === !!p.restrictionCase &&
      (reset.maxCount
        ? reset.trigger !== "never"
        : reset.trigger === "never" && !reset.carry.length),
    "FORMAL_LIVE_PLAN",
  );
  assertInstant(p.semanticTime);
  for (const op of p.opportunities) {
    assertInstant(op.deadline);
    requireThat(
      (op.maxSteps === 0) === (op.maxDurationMs === 0),
      "FORMAL_OPPORTUNITY",
    );
  }
  requireThat(
    new Set(p.opportunities.map((op) => op.phase)).size ===
      p.opportunities.length,
    "FORMAL_DUPLICATE_PHASE",
  );
  const roles = validateProfile(profile).roles;
  const window = roles[0].effectiveWindow;
  const p4 = profile.workPolicy === workPolicy;
  requireThat(
    p4 === (p.lifecyclePolicy === pairPolicy) &&
      (!p.windowVersion || (p.windowVersion === windowVersion && p4)),
    "FORMAL_CAMPAIGN_DRIFT",
  );
  if (p4)
    requireThat(
      p.opportunities.every(
        (o) =>
          o.deadline === p.opportunities[0].deadline &&
          (o.phase === "none"
            ? !o.maxSteps && !o.maxDurationMs
            : fixture || (o.maxSteps === 180 && o.maxDurationMs === 180000)),
      ),
      "FORMAL_OPPORTUNITY",
    );
  const tier = candidates.findIndex((w) => w === window);
  requireThat(
    (p4 || tier >= 0) &&
      roles.every(
        (r) =>
          r.provider === go.provider &&
          r.model === go.model &&
          r.servedModel === go.served &&
          r.inputTokens === window &&
          r.catalogWindow === 1000000 &&
          r.catalogOutput === 384000,
      ),
    "FORMAL_ROUTE",
  );
  requireThat(
    arm === "prokbot"
      ? build &&
          build.variant === (profile.prokbotVariant ?? "original") &&
          build.fingerprint === p.hashes.runtime
      : !build,
    "FORMAL_BUILD",
  );
  if (arm === "secretary") {
    for (const b of roles) {
      const g = b.generation!;
      const first = ["main", "summary"].includes(b.role) ? 8192 : 4096;
      const last =
        b.role === "summary"
          ? tier === 2
            ? 15360
            : 16384
          : b.role === "alignment"
            ? 8192
            : undefined;
      requireThat(
        b.safetyTokens === Math.max(2048, Math.ceil(window / 20)) &&
          b.toolReserve === 4096 &&
          g.requestOutputTokens === first &&
          g.retryRequestOutputTokens === last &&
          b.outputTokens === (last ?? first) &&
          g.reasoning === (p4 || b.role === "alignment" ? "off" : "low"),
        "FORMAL_CORE_POLICY",
      );
    }
  } else {
    const prok = arm === "prokbot";
    const expected = prok
      ? ["main", "summary", "extraction", "helper"]
      : ["main", "summary", "helper"];
    requireThat(
      profile.summaryThreshold ===
        (p4
          ? prokbotThreshold(window)
          : [68000, prok ? 51000 : 43520, 24000][tier]) &&
        roles.length === expected.length &&
        roles.every(
          (b) =>
            expected.includes(b.role) &&
            b.safetyTokens === (prok ? 0 : 4096) &&
            !b.toolReserve &&
            b.outputTokens === (prok && b.role === "helper" ? 16000 : 4096),
        ),
      "FORMAL_NATIVE_POLICY",
    );
  }
}
/** Unmarked seals retain their historical verdict. A caller cannot
 * upgrade them by changing a size, a digest or the workload version. */
export function singleExitPolicy(spec: FormalSpec) {
  if (!("windowPolicy" in spec)) return false;
  requireThat(
    spec.windowPolicy === fixedWindowPolicy &&
      spec.purpose === "window" &&
      spec.plan.windowVersion === windowVersion &&
      spec.plan.profile.roles.length > 0 &&
      spec.plan.profile.roles.every((r) => r.effectiveWindow === fixedWindow),
    "FORMAL_W_EXIT_SCOPE",
  );
  return true;
}

export function assertFormalSpec(spec: unknown): asserts spec is FormalSpec {
  requireThat(Check(descriptor, spec), "FORMAL_SPEC");
  assertLivePlan(spec.plan, spec.route.kind === "fixture");
  singleExitPolicy({ ...spec, plan: spec.plan });
  const { route, actions } = spec;
  if (spec.plan.profile.workPolicy === workPolicy) {
    const p = spec.plan;
    requireThat(
      (spec.track === "private" || spec.track === "diagnostic") &&
        (spec.purpose === "window") === (p.windowVersion === windowVersion),
      "FORMAL_CAMPAIGN_DRIFT",
    );
    if (spec.purpose === "window")
      requireThat(
        p.opportunities.map((o) => o.phase).join(",") ===
          "maintenance-1,maintenance-2",
        "FORMAL_OPPORTUNITY",
      );
  }
  if (route.kind === "fixture") {
    const endpoint = new URL(route.endpoint);
    requireThat(
      endpoint.port &&
        route.endpoint ===
          "http://127.0.0.1:" + endpoint.port + "/v1/chat/completions",
      "FORMAL_LOCAL_ONLY",
    );
  }
  requireThat(
    new Set(actions.map((a) => a.key)).size === actions.length &&
      actions.every((a, i) => a.sequence === i + 1),
    "FORMAL_ACTION_LIST",
  );
  requireThat(spec.backoffMs < spec.idleMs, "FORMAL_BACKOFF");
}
export function freezeFormal(
  spec: FormalSpec,
  auth: Authentication | null = null,
): FrozenFormal {
  assertFormalSpec(spec);
  requireThat(
    spec.route.kind === "fixture"
      ? !auth
      : auth &&
          Check(
            object({
              account: digest,
              identity: digest,
              receipt: digest,
              reference: digest,
              keyReference: digest,
              at: text,
            }),
            auth,
          ),
    "FORMAL_AUTH",
  );
  const payload = { spec, model: go, auth };
  return immutable({
    ...structuredClone(payload),
    freeze: formalDigest(payload),
  });
}
export function verifyFrozen(value: FrozenFormal) {
  const checked = freezeFormal(value.spec, value.auth);
  requireThat(isDeepStrictEqual(checked, value), "FORMAL_FREEZE_DRIFT");
  return checked;
}
/** Check the two host routes before starting a grade batch. The judge may
 * use a separate test key for the same confirmed Hermes Go account. */
export function assertJudgePair(work: FrozenFormal, judge: FrozenFormal) {
  verifyFrozen(work);
  verifyFrozen(judge);
  requireThat(
    !isJudge(work.spec) &&
      isJudge(judge.spec) &&
      work.spec.plan.run !== judge.spec.plan.run &&
      work.spec.bindings.batch === judge.spec.bindings.batch &&
      work.spec.track === judge.spec.track &&
      work.spec.route.kind === judge.spec.route.kind &&
      work.spec.plan.hashes.source === judge.spec.plan.hashes.source &&
      work.spec.plan.hashes.scorer === judge.spec.plan.hashes.scorer &&
      (work.spec.route.kind === "fixture" ||
        (work.auth &&
          judge.auth &&
          work.auth.account === judge.auth.account &&
          work.auth.keyReference !== judge.auth.keyReference)),
    "FORMAL_JUDGE_PAIR",
  );
}
