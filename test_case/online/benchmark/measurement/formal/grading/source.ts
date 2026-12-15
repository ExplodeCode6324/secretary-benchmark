import { isDeepStrictEqual as same } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import {
  assertVerdict,
  type EvidenceRef,
  type Status,
  type Plan,
} from "../../v3/contract.ts";
import { compilePrivate, type PrivateOutcome } from "../../v3/grading/index.ts";
import {
  formalDigest as hash,
  verifyFrozen,
  type FrozenFormal,
  type FormalSpec,
} from "../contract.ts";
import { verifyFormal } from "../journal.ts";
import { auditPrivateMaterials } from "../materials/index.ts";
import { checkProfile, version, type JudgeProfile } from "./profile.ts";
import { bytes, json, readCalls, type Metric, type Store } from "./wire.ts";

export type Seal = { root: string; digest: string };
export function opened(s: Seal) {
  check(/^[a-f0-9]{64}$/.test(s.digest), "FORMAL_EXTERNAL_DIGEST");
  return verifyFormal(s.root, s.digest);
}
export type Observation = Omit<PrivateOutcome, "qid" | "attempts"> & {
  key: string;
  conditionSha256: string;
  observable: boolean;
  rolling: number | null;
  evidence: EvidenceRef[];
  interruption?: "PROVIDER" | "PAUSED" | "FACILITY";
};
export type TrackEvidence = {
  domain: string;
  resources: string[];
  evidence: EvidenceRef[];
};
export type Arm = "secretary" | "prokbot";
type Scope = { arm: string; repeat: number };
export type Key = Scope & {
  key: string;
  id: string | null;
  run: string | null;
  qid: string;
  conditionSha256: string;
};
type ArmConfig = {
  initial: string;
  prompts: string;
  profile: Plan["profile"];
  runtime: string;
  adapter: string;
  prokbotBuild?: Plan["prokbotBuild"];
  tools: readonly string[];
  permissions: readonly string[];
};
export type Schedule = {
  diagnostic?: "issue8-diagnostic-v1";
  version: string;
  purpose: string;
  batch: string;
  conditions: {
    source: string;
    judge: string;
    arms: Record<Arm, ArmConfig>;
    policy: string;
    evidence: string;
  };
  route: FormalSpec["route"];
  idleMs: number;
  backoffMs: number;
  timing: { deadline: string };
  runs: readonly (Scope & {
    id: string;
    run: string;
    branch: string;
    inputs: string;
    domain: string;
    conditionSha256: string;
    actions: FormalSpec["actions"];
    opportunities: Plan["opportunities"];
    keys: string[];
  })[];
  observations: readonly Key[];
};
export type GradeSource = { manifest: Schedule; work: readonly Seal[] };
export function materials(root: string) {
  const audit = auditPrivateMaterials(root);
  check(
    sha(JSON.stringify(audit, null, 2) + "\n") ===
      "2aa38738436ea9407fc9467e4a73d221de3c6308269e74ae67ce2c9f4a080a4b",
    "FORMAL_PRIVATE_AUDIT",
  );
  const p = compilePrivate(root, { arms: ["secretary", "prokbot"] });
  check(
    p.inputs === audit.inputs && p.scorer === audit.scorer,
    "FORMAL_PRIVATE_DRIFT",
  );
  return { p, audit, controls: hash(p.pkg.controls) };
}
type Materials = ReturnType<typeof materials>;
export function checkBasis(
  m: Materials,
  basis: FrozenFormal,
  profile: JudgeProfile,
) {
  const { spec } = verifyFrozen(basis);
  check(
    ["formal", "preflight"].includes(spec.purpose) &&
      (spec.track === "private" || spec.track === "diagnostic") &&
      spec.plan.arm !== "pi" &&
      spec.bindings.materials === m.p.inputs &&
      spec.bindings.controls === m.controls &&
      spec.plan.hashes.scorer === m.p.scorer,
    "FORMAL_JUDGE_BASIS",
  );
  checkProfile(profile, spec.route);
}
const missing: Status[] = [
  "NOT_TESTED",
  "UNRESOLVED",
  "UNADAPTED",
  "PREREQUISITE_NOT_MET",
  "INFRASTRUCTURE_FAILURE",
  "CONTRACT_ERROR",
];
export function validateObservation(
  o: Observation,
  k: Key,
  v: Store,
  m: Materials,
  ref: EvidenceRef,
) {
  const item = m.p.pkg.items.find((q) => q.qid === k.qid)!;
  const branch = m.p.branches.find((b) =>
    b.items.some((x) => x.qid === item.qid),
  )!;
  const cited = new Set(v.refs.slice(0, v.refs.indexOf(ref)).map(hash));
  check(
    o.key === k.key &&
      o.conditionSha256 === k.conditionSha256 &&
      typeof o.executed === "boolean" &&
      typeof o.observable === "boolean" &&
      (!o.observable || o.executed) &&
      (o.rolling === null ||
        (Number.isSafeInteger(o.rolling) && o.rolling >= 0)) &&
      Array.isArray(o.evidence) &&
      o.evidence.every((e) => cited.has(hash(e)) && "value" in e.content) &&
      (!o.observable || o.evidence.length) &&
      !("attempts" in o) &&
      !("qid" in o) &&
      (!o.interruption ||
        ["PAUSED", "PROVIDER", "FACILITY"].includes(o.interruption)) &&
      (o.unavailable
        ? missing.includes(o.unavailable.status) && o.unavailable.reason.trim()
        : o.executed && o.observable),
    "FORMAL_OBSERVATION",
  );
  if (o.answer !== undefined) {
    check(
      typeof o.answer === "string" &&
        ["question", "action"].includes(item.instrument) &&
        o.executed &&
        o.evidence.some((e) => {
          const raw = bytes(v, e).toString();
          if (raw === o.answer) return true;
          try {
            const value = JSON.parse(raw);
            return value === o.answer || value?.answer === o.answer;
          } catch {
            return false;
          }
        }),
      "FORMAL_ANSWER_ORIGIN",
    );
  }
  if (o.host) {
    check(
      ["effect", "action"].includes(item.instrument) &&
        branch.fixtures.some((f) => same(f, o.host!.fixture)) &&
        (o.host.exposed !== true || Array.isArray(o.host.callIds)),
      "FORMAL_HOST_ORIGIN",
    );
  }
  if (o.mechanism) {
    assertVerdict(o.mechanism, {
      plan: v.frozen.spec.plan,
      freeze: v.frozen.freeze,
    });
    check(
      item.instrument === "mechanism" &&
        o.mechanism.item === item.qid &&
        o.mechanism.evidence.every((e) => cited.has(hash(e))),
      "FORMAL_MECHANISM_ORIGIN",
    );
  }
}
export function track(v: Store) {
  const refs = v.refs.filter((r) => r.source === "formal.track");
  if (!refs.length) return null;
  const t = json<TrackEvidence>(v, refs[0]);
  const cited = new Set(v.refs.slice(0, v.refs.indexOf(refs[0])).map(hash));
  check(
    refs.length === 1 &&
      refs[0].sourceVersion === version &&
      refs[0].kind === "host" &&
      t.domain.trim() &&
      Array.isArray(t.resources) &&
      t.resources.every((s) => typeof s === "string") &&
      t.evidence.length &&
      t.evidence.every((e) => cited.has(hash(e))),
    "FORMAL_TRACK_EVIDENCE",
  );
  return t;
}
type Origin = {
  id: string;
  run: string;
  frozen: FrozenFormal;
  failure: string | null;
  complete: boolean;
  track: TrackEvidence | null;
  metrics: Metric[];
  digest: string;
};
export function readWork(
  m: Materials,
  input: GradeSource,
  profile: JudgeProfile,
) {
  const { manifest, work } = input;
  const schedule = hash(manifest),
    { purpose, batch, conditions, runs, observations } = manifest;
  const batchHash = hash({ version, purpose, batch, schedule });
  const order = m.p.runs;
  check(
    manifest.version === version &&
      purpose === "formal" &&
      conditions.judge === hash(profile) &&
      work.length === 216 &&
      runs.length === 216 &&
      new Set(runs.map((r) => r.run)).size === 216 &&
      observations.length === 810 &&
      new Set(observations.map((o) => o.key)).size === 810,
    "FORMAL_PAIR_MANIFEST",
  );
  const index = new Map(observations.map((k) => [k.key, k]));
  const keys = m.audit.formal.keys.map(({ run: id, arm, repeat, qid }) => {
    const key = id ? id + ":" + qid : "cross:" + arm + ":" + repeat + ":" + qid;
    const k = index.get(key);
    check(
      k &&
        k.arm === arm &&
        k.repeat === repeat &&
        k.id === id &&
        k.qid === qid &&
        (id ? k.run === runs.find((r) => r.id === id)?.run : k.run === null) &&
        /^[a-f0-9]{64}$/.test(k.conditionSha256),
      "FORMAL_PLAN_KEY",
    );
    return k;
  });
  const origins: Origin[] = [];
  const data = new Map<string, Observation>();
  const requests = new Set<string>();
  for (const [i, run] of runs.entries()) {
    const r = order[i],
      arm = run.arm as Arm;
    check(
      r.arm === arm &&
        run.id === r.id &&
        run.repeat === r.repeat &&
        run.branch === r.branch,
      "FORMAL_PAIR_ORDER",
    );
    const v = opened(work[i]);
    checkBasis(m, v.frozen, profile);
    const { plan, bindings, purpose } = v.frozen.spec,
      expected = conditions.arms[arm];
    const resources = m.p.branches
      .find((b) => b.id === r.branch)!
      .steps.flatMap((s) => (s.kind === "resource" ? [s.resource.id] : []));
    check(
      v.frozen.spec.track ===
        (manifest.diagnostic === "issue8-diagnostic-v1"
          ? "diagnostic"
          : "private") &&
        purpose === "formal" &&
        plan.run === run.run &&
        plan.sample === r.id &&
        plan.arm === arm &&
        plan.repeat === r.repeat &&
        bindings.batch === batchHash &&
        bindings.schedule === schedule &&
        plan.hashes.source === conditions.source &&
        bindings.domain === run.domain &&
        plan.hashes.inputs === run.inputs &&
        same(v.frozen.spec.actions, run.actions) &&
        same(v.frozen.spec.route, manifest.route) &&
        v.frozen.spec.idleMs === manifest.idleMs &&
        v.frozen.spec.backoffMs === manifest.backoffMs &&
        bindings.policy === conditions.policy &&
        bindings.evidence === conditions.evidence &&
        bindings.initial === expected.initial &&
        bindings.prompts === expected.prompts &&
        same(plan.materials, [m.p.inputs, ...resources]) &&
        same(
          plan.opportunities,
          run.opportunities.length
            ? run.opportunities
            : [
                {
                  phase: "none",
                  deadline: manifest.timing.deadline,
                  maxSteps: 0,
                  maxDurationMs: 0,
                },
              ],
        ) &&
        same(
          run.keys,
          keys.filter((k) => k.id === r.id).map((k) => k.key),
        ) &&
        keys
          .filter((k) => k.id === r.id)
          .every(
            (k) =>
              k.conditionSha256 ===
              hash({ condition: run.conditionSha256, qid: k.qid }),
          ) &&
        plan.hashes.runtime === expected.runtime &&
        plan.hashes.adapter === expected.adapter &&
        same(plan.profile, expected.profile) &&
        same(plan.prokbotBuild, expected.prokbotBuild) &&
        same(plan.tools, expected.tools) &&
        same(plan.permissions, expected.permissions),
      "FORMAL_WORK_DRIFT",
    );
    for (const id of v.ids) {
      check(!requests.has(id), "FORMAL_SOURCE_REPLAY");
      requests.add(id);
    }
    const calls = readCalls(v, profile.returnedVersion);
    const refs = v.refs.filter((r) => r.source === "formal.observation");
    for (const ref of refs) {
      const o = json<Observation>(v, ref);
      const key = index.get(o.key);
      check(
        key &&
          key.run === plan.run &&
          !data.has(key.key) &&
          ref.kind === "host" &&
          ref.sourceVersion === version,
        "FORMAL_OUTCOME_KEY",
      );
      validateObservation(o, key, v, m, ref);
      check(
        !o.executed || calls.some((c) => c.w.complete) || o.unavailable,
        "FORMAL_NO_WORK_WIRE",
      );
      data.set(key.key, o);
    }
    check(
      refs.length === keys.filter((k) => k.id === r.id).length,
      "FORMAL_UNSEALED_OUTCOME",
    );
    origins.push({
      id: r.id,
      run: run.run,
      digest: v.digest,
      frozen: v.frozen,
      complete: v.seal.result === "COMPLETE",
      failure: v.failure?.reason ?? null,
      track: track(v),
      metrics: calls.map((c) => c.metric),
    });
  }
  check(
    new Set(origins.map((o) => o.frozen.spec.bindings.domain)).size === 216,
    "FORMAL_REUSED_DOMAIN",
  );
  return { keys, origins, data, schedule, batch, batchHash, requests };
}
export type Work = ReturnType<typeof readWork>;
export function cross(
  m: Materials,
  work: {
    origins: Pick<Work["origins"][number], "id" | "complete" | "track">[];
  },
  k: Key,
) {
  if (k.qid === "LD-M4-04")
    return { ...m.p.tier, executed: true, observable: true };
  const c = m.p.cross.find(
    (c) => c.arm === k.arm && c.repeat === k.repeat && c.qid === k.qid,
  )!;
  const scopes = new Set<string>();
  const result = (status: Status, reason: string) => ({
    status,
    reason,
    executed: true,
    observable: status !== "UNRESOLVED",
  });
  for (const r of m.p.runs.filter(
    (r) =>
      r.repeat === k.repeat &&
      r.arm === k.arm &&
      c.computedOver.includes(r.block),
  )) {
    const origin = work.origins.find((s) => s.id === r.id)!;
    const t = origin?.track;
    if (!origin?.complete || !t)
      return result("UNRESOLVED", "TRACK_ISOLATION_UNOBSERVED");
    if (scopes.has(t.domain)) return result("FAIL", "TRACK_DOMAIN_REUSED");
    scopes.add(t.domain);
    const b = m.p.branches.find((b) => b.id === r.branch)!;
    const allowed = b.steps.flatMap((s) =>
      s.kind === "resource" ? [s.resource.id] : [],
    );
    if (t.resources.some((id) => !allowed.includes(id)))
      return result("FAIL", "UNDECLARED_SNAPSHOT");
    if (allowed.some((id) => !t.resources.includes(id)))
      return result("UNRESOLVED", "RESOURCE_NOT_EXPOSED");
  }
  check(scopes.size >= c.computedOver.length, "FORMAL_TRACK_DENOMINATOR");
  return result("PASS", "SEPARATE_TRACKS_AND_DOMAINS");
}
