import { isDeepStrictEqual as same } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import {
  assertVerdict,
  type EvidenceRef,
  type Status,
} from "../../v3/contract.ts";
import { compilePrivate, type PrivateOutcome } from "../../v3/grading/index.ts";
import { formalDigest as hash } from "../contract.ts";
import { auditPrivateMaterials } from "../materials/index.ts";
import { version } from "./profile.ts";
import { bytes, json, type Store } from "./wire.ts";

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
export function cross(
  m: Materials,
  work: {
    origins: { id: string; complete: boolean; track: TrackEvidence | null }[];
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
