import fs from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import { formalDigest as hash, type FrozenFormal } from "../contract.ts";
import {
  materials,
  track,
  validateObservation,
  type Observation,
  type TrackEvidence,
} from "../grading/source.ts";
import { json } from "../grading/wire.ts";
import { inspectIsolation, type Isolation } from "./isolation.ts";
import { exists, recorded, readPin } from "./work.ts";

import { slotPath, type Batch, type Slot } from "./units.ts";
import { safe, owned } from "./store.ts";

export type Bank = ReturnType<typeof materials>;
export type Evidence = {
  id: string;
  state: "MISSING" | "PENDING" | "FAILED" | "INVALID" | "VERIFIED";
  first: string | null;
  version?: string | null;
  seal?: string;
  blockers?: string[];
  meters?: Isolation["meters"];
  track?: TrackEvidence | null;
  frozen?: FrozenFormal;
  observations: Observation[];
};
function inspect(b: Batch, r: Slot, bank: Bank, used: Set<string>): Evidence {
  const { run, id } = r;
  const dir = slotPath(b.dir, r);
  if (!fs.existsSync(dir))
    return { id, state: "MISSING", first: "NOT_STARTED", observations: [] };
  owned(dir, true);
  if (!exists(dir, "end"))
    return { id, state: "PENDING", first: "NO_TERMINAL", observations: [] };
  const end = readPin<{
    state: string;
    first: string | null;
    seal: string | null;
  }>(dir, "end");
  if (!end.seal) {
    check(end.state === "INTERRUPTED" && !!end.first, "UNIT_TERMINAL");
    return { id, state: "FAILED", first: end.first, observations: [] };
  }

  const v = recorded(dir, run, b.schedule);
  check(
    end.seal === v.digest &&
      end.state === v.seal.result &&
      end.first === (v.failure?.reason ?? null),
    "UNIT_TERMINAL",
  );
  const { auth } = v.frozen;
  check(
    (auth ? hash(auth) : null) ===
      readPin<{ account: string | null }>(b.dir, "account").account,
    "UNIT_ACCOUNT",
  );
  for (const key of v.ids) {
    check(!used.has(key), "UNIT_REUSED_RESPONSE");
    used.add(key);
  }
  const audit = inspectIsolation(v, b.schedule);
  const base = {
    id,
    first: end.first,
    seal: v.digest,
    version: audit.returned,
    blockers: audit.blockers,
    meters: audit.meters,
  };
  if (!audit.safe || v.failure)
    return {
      ...base,
      state: v.failure ? "FAILED" : "INVALID",
      observations: [],
    };
  if (r.arm === "secretary") {
    const boots = v.refs.filter((x) => x.source === "secretary.boot");
    check(
      boots.length &&
        boots.every((x) =>
          equal(
            json<{ sources: { activeCore: unknown } }>(v, x).sources.activeCore,
            b.core,
          ),
        ),
      "UNIT_WRONG_CORE",
    );
  }
  const planned = new Map(
    b.schedule.manifest.observations
      .filter((k) => k.run === run)
      .map((k) => [k.key, k]),
  );
  const observations = v.refs
    .filter((x) => x.source === "formal.observation")
    .map((ref) => {
      const o = json<Observation>(v, ref);
      const key = planned.get(o.key);
      check(
        key &&
          ref.kind === "host" &&
          ref.sourceVersion === b.schedule.manifest.version,
        "UNIT_OBSERVATION_KEY",
      );
      validateObservation(o, key, v, bank, ref);
      check(
        !o.executed || audit.meters.complete > 0 || !!o.unavailable,
        "UNIT_ABSENT_CALL",
      );
      planned.delete(o.key);
      return o;
    });
  check(!planned.size, "UNIT_MISSING_OBSERVATION");
  return {
    ...base,
    state: "VERIFIED",
    track: track(v),
    frozen: v.frozen,
    observations,
  };
}
export function verify(b: Batch, bank: Bank) {
  const used = new Set<string>();
  const evidence = b.schedule.manifest.runs.map((r) => {
    try {
      return inspect(b, r, bank, used);
    } catch (error) {
      return {
        id: r.id,
        state: "INVALID",
        first: safe(error).reason,
        observations: [],
      } satisfies Evidence;
    }
  });
  return { evidence, used };
}
export function summaries(evidence: Evidence[]) {
  return evidence.map(({ track, frozen, observations, ...rest }) => ({
    ...rest,
    keys: observations.length,
  }));
}
