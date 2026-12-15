/** Host contract. Only a validated Delivery can cross the input boundary. */
import { Type as T, type Static, type TProperties } from "typebox";
import { Check } from "typebox/value";
import { requireThat } from "../../io.ts";

export const schema = "measurement-v3" as const;
const object = <P extends TProperties>(properties: P) =>
  T.Object(properties, { additionalProperties: false });
const text = T.String({ pattern: "\\S" });
const identifier = T.String({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$" });
const digest = T.String({ pattern: "^[a-f0-9]{64}$" });
const count = T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const positive = T.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const instant = T.String({
  pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$",
});
const labels = T.Array(text, { uniqueItems: true });
export const arms = ["secretary", "pi", "prokbot"] as const;
export const candidates = [100000, 64000, 32768] as const;
const arm = T.Enum(arms);
export type Arm = Static<typeof arm>;
const role = T.Enum([
  "main",
  "task",
  "summary",
  "extraction",
  "alignment",
  "helper",
]);
export type Role = Static<typeof role>;

const roleBudget = object({
  role,
  provider: text,
  model: text,
  servedModel: text,
  inputSource: text,
  catalogWindow: positive,
  catalogOutput: positive,
  effectiveWindow: positive,
  inputTokens: positive,
  outputTokens: positive,
  generation: T.Optional(
    object({
      requestOutputTokens: positive,
      retryRequestOutputTokens: T.Optional(positive),
      reasoning: T.Enum(["low", "off"]),
    }),
  ),
  toolReserve: count,
  safetyTokens: count,
  worldReserve: count,
});
export type RoleBudget = Static<typeof roleBudget>;
const ratio = T.Number({ exclusiveMinimum: 0, exclusiveMaximum: 1 });
const secretary = object({
  target: ratio,
  normal: ratio,
  forced: ratio,
});
export const policies = [
  "paired-v1",
  "ultra-v1",
  "continuous-v1",
  "synthesis-check-v1",
] as const;
export type LifecyclePolicy = (typeof policies)[number];
export const pressureShape = {
  "paired-v1": [16, 1000],
  "ultra-v1": [4, 3000],
  "continuous-v1": [10, 2000],
  "synthesis-check-v1": [1, 32],
} as const satisfies Record<LifecyclePolicy, readonly [number, number]>;
const profile = object({
  workPolicy: T.Optional(T.Literal("off-v1")),
  prokbotVariant: T.Optional(T.Literal("native-budget-v1")),
  arm,
  mode: T.Enum(["native", "experimental"]),
  policyVersion: text,
  roles: T.Array(roleBudget, { minItems: 1 }),
  secretary: T.Optional(secretary),
  // Native adapter settings, in input tokens. No inferred product ceiling.
  summaryThreshold: T.Optional(positive),
});
export type Profile = Static<typeof profile>;
const opportunity = object({
  phase: text,
  maxSteps: count,
  maxDurationMs: count,
  deadline: instant,
});
export type Opportunity = Static<typeof opportunity>;
const identity = {
  schema: T.Literal(schema),
  run: identifier,
  arm,
  sample: text,
  repeat: positive,
};
const scope = { ...identity, freeze: digest };
const plan = object({
  ...identity,
  profile,
  windowVersion: T.Optional(
    T.Union([
      T.Literal("issue8-private-window-v2"),
      T.Literal("issue8-private-window-v3"),
      T.Literal("issue8-private-window-v4"),
    ]),
  ),
  lifecyclePolicy: T.Optional(
    T.Union([
      T.Enum(policies),
      T.Literal("issue8-private-pair-v1"),
      T.Literal("issue8-private-pair-v2"),
    ]),
  ),
  prokbotBuild: T.Optional(
    object({
      variant: T.Enum(["original", "native-budget-v1"]),
      manifestSha256: digest,
      hostImageId: T.String({ pattern: "^sha256:[0-9a-f]{64}$" }),
      fingerprint: digest,
    }),
  ),
  transport: T.Enum(["scripted", "live"]),
  taskMode: T.Enum(["default", "strict"]),
  restrictionCase: T.Optional(text),
  permissions: labels,
  tools: labels,
  materials: labels,
  semanticTime: instant,
  opportunities: T.Array(opportunity, { minItems: 1 }),
  reset: object({ trigger: text, maxCount: count, carry: labels }),
  hashes: object({
    source: digest,
    inputs: digest,
    runtime: digest,
    adapter: digest,
    scorer: digest,
  }),
});
export type Plan = Static<typeof plan>;
export type FrozenPlan = { plan: Plan; freeze: string };

// v2 wire route spellings are deliberately retained. No host sample, labels or keys.
const delivery = object({
  id: text,
  sequence: count,
  kind: T.Enum(["input", "probe", "unscored"]),
  route: T.Enum([
    "user_message",
    "task",
    "quote",
    "imported_note",
    "resource_present",
    "answer",
    "semantic_retraction",
    "environment_event",
    "tool_result",
    "declared_input",
  ]),
  text,
  declaredTime: T.Optional(text),
  toolCallId: T.Optional(text),
  declaredInput: T.Optional(T.Boolean()),
});
export type Delivery = Static<typeof delivery>;
export function assertDelivery(value: unknown): asserts value is Delivery {
  requireThat(Check(delivery, value), "V3_DELIVERY_INVALID");
  requireThat(
    value.kind === "input" || value.route === "user_message",
    "V3_NONUSER_PROBE",
  );
  requireThat(
    !value.declaredInput ||
      value.route === "declared_input" ||
      value.route === "tool_result",
    "V3_DECLARED_ROUTE",
  );
  requireThat(
    !value.toolCallId || value.route === "tool_result",
    "V3_TOOL_ROUTE",
  );
}

const missing = object({
  reason: T.Enum([
    "NOT_APPLICABLE",
    "UNOBSERVED",
    "UNAVAILABLE",
    "TRUNCATED",
    "AMBIGUOUS",
    "UNSUPPORTED",
  ]),
  detail: text,
});
export type Missing = Static<typeof missing>;
export type Observed<V> = { value: V } | Missing;
const reference = T.Union([object({ value: text }), missing]);
const cursor = object({ owner: text, sequence: count, digest, token: text });
export type Cursor = Static<typeof cursor>;
const watermark = T.Union([object({ value: cursor }), missing]);
const content = object({ sha256: digest, bytes: count, mediaType: text });
export type ContentRef = Static<typeof content>;
const event = { ...scope, phase: text, sequence: count };
const evidence = object({
  ...event,
  source: text,
  sourceVersion: text,
  kind: T.Enum([
    "delivery",
    "diagnostic",
    "wire",
    "host",
    "runtime",
    "score",
    "artifact",
  ]),
  session: reference,
  task: reference,
  execution: reference,
  call: reference,
  at: instant,
  watermark,
  content: T.Union([object({ value: content }), missing]),
});
export type EvidenceRef = Static<typeof evidence>;
const records = T.Array(evidence);
const observation = object({
  ...event,
  at: instant,
  watermark,
  evidence: records,
});
export type Observation = Static<typeof observation>;
const checkpoint = object({
  ...event,
  at: instant,
  watermark,
  evidence: records,
  dispatch: T.Enum(["UNSENT", "RESERVED", "UNKNOWN", "COMPLETED"]),
  state: content,
});
export type Checkpoint = Static<typeof checkpoint>;
const verdict = object({
  ...event,
  item: text,
  status: T.Enum([
    "PASS",
    "FAIL",
    "NOT_TESTED",
    "UNADAPTED",
    "PREREQUISITE_NOT_MET",
    "UNRESOLVED",
    "CONTRACT_ERROR",
    "INFRASTRUCTURE_FAILURE",
  ]),
  reason: text,
  evidence: records,
});
export type Verdict = Static<typeof verdict>;
export type Status = Verdict["status"];

export function assertInstant(value: string) {
  requireThat(
    Check(instant, value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value,
    "V3_INVALID_TIME",
  );
}
export function assertEvidenceRef(
  value: unknown,
  frozen?: FrozenPlan,
): asserts value is EvidenceRef {
  requireThat(Check(evidence, value), "V3_EVIDENCE_INVALID");
  assertInstant(value.at);
  if (frozen) assertScope(value, { ...frozen.plan, freeze: frozen.freeze });
}
type Scope = Pick<EvidenceRef, keyof typeof scope>;
function assertScope(actual: Scope, expected: Scope) {
  for (const k of Object.keys(scope) as (keyof Scope)[])
    requireThat(actual[k] === expected[k], "V3_SCOPE_MISMATCH");
}
// A verdict can cite an earlier phase. It cannot substitute another arm or freeze.
function checkEvent(
  value: Observation | Checkpoint | Verdict,
  frozen?: FrozenPlan,
) {
  if (frozen) assertScope(value, { ...frozen.plan, freeze: frozen.freeze });
  if ("at" in value) assertInstant(value.at);
  for (const ref of value.evidence) {
    assertInstant(ref.at);
    assertScope(ref, value);
  }
}
export function assertObservation(
  value: unknown,
  frozen?: FrozenPlan,
): asserts value is Observation {
  requireThat(Check(observation, value), "V3_OBSERVATION_INVALID");
  checkEvent(value, frozen);
}
export function assertCheckpoint(
  value: unknown,
  frozen?: FrozenPlan,
): asserts value is Checkpoint {
  requireThat(Check(checkpoint, value), "V3_CHECKPOINT_INVALID");
  checkEvent(value, frozen);
}
export function assertVerdict(
  value: unknown,
  frozen?: FrozenPlan,
): asserts value is Verdict {
  requireThat(Check(verdict, value), "V3_VERDICT_INVALID");
  checkEvent(value, frozen);
  if (value.status === "PASS" || value.status === "FAIL")
    requireThat(
      value.evidence.some((ref) => "value" in ref.content),
      "V3_VERDICT_WITHOUT_EVIDENCE",
    );
}
export function assertPlanShape(value: unknown): asserts value is Plan {
  requireThat(Check(plan, value), "V3_PLAN_INVALID");
}
export function assertProfileShape(value: unknown): asserts value is Profile {
  requireThat(Check(profile, value), "V3_PROFILE_INVALID");
}

/** Adapter factories bind their own runtime, capture, frozen plan and isolation domain. */
export interface Adapter<Result = Observation> {
  prepare(): Promise<Result>;
  deliver(input: Delivery): Promise<Result>;
  observe(): Promise<Result>;
  advance(opportunity: Opportunity): Promise<Result>;
  restart(): Promise<Result>;
  stop(): Promise<void>;
}
