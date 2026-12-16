/** Only this independent lane can contact the reader. A claimed task never
 * retries automatically, including after a crash between send and seal. */
import fs from "node:fs";
import path from "node:path";
import {
  requireThat as check,
  sha,
  syncDir,
  lease,
  assertLease,
} from "../../../io.ts";
import {
  answerRequest,
  qualifyPrivate,
  type Attempt,
  type ControlRecord,
} from "../../v3/grading/index.ts";
import {
  assertJudgePair,
  formalDigest as hash,
  go,
  type CredentialRef,
  type FrozenFormal,
} from "../contract.ts";
import { descriptor, controls, replay } from "../grading/index.ts";
import {
  checkProfile,
  profileFor,
  inspectReader,
  syntheticReader,
  version,
  type JudgeProfile,
  type ReaderPaths,
} from "../grading/profile.ts";
import { turn } from "../grading/reader.ts";
import { formalRoot, sealFormal, verifyFormal } from "../journal.ts";
import { prepareFormal, executeFormal } from "../run.ts";
import { workIdentity } from "../authorization.ts";
import { exists, readPin } from "./work.ts";
import { area, pin, privateJSON, safe } from "./store.ts";
import type { Batch } from "./units.ts";
import type { Bank, verify } from "./evidence.ts";

type Options = {
  credential?: CredentialRef;
  paths?: ReaderPaths;
  defaults: JudgeProfile["defaults"];
  returnedVersion: string;
};
type Reader = {
  profile: JudgeProfile;
  initial: FrozenFormal;
  auth: string | null;
};
type Plan = ReturnType<typeof descriptor>;
type Ledger = { sessions: Set<string>; ids: Set<string> };
export type Grades = {
  pause?: boolean;
  identity: { model: string; revision: string };
  controls: ControlRecord[];
  attempts: Map<string, Attempt>;
  receipts: Map<string, string>;
  faults: Record<string, string>;
};
function pair(reader: Reader, basis: FrozenFormal, v: FrozenFormal) {
  assertJudgePair(basis, v);
  check(
    v.auth
      ? hash(v.auth) === reader.auth && v.auth.identity !== basis.auth?.identity
      : !reader.auth,
    "UNIT_READER_IDENTITY",
  );
}
export async function take(dir: string, job: () => Promise<unknown>) {
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
    syncDir(path.dirname(dir));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
  await job();
  return true;
}
export function pauseForQuota(sent: boolean, reason?: string) {
  return sent && reason === "FORMAL_QUOTA_BLOCKED";
}
async function send(
  plan: Plan,
  o: Options,
  reader: Reader,
  basis: FrozenFormal,
  d: string,
  recheck: () => void,
) {
  const id = plan.spec.plan.run;
  const current = () => {
    recheck();
    return plan.spec;
  };
  const frozen = await prepareFormal({ current, credential: o.credential });
  pair(reader, basis, frozen);
  const ledger: Ledger = { sessions: new Set(), ids: new Set() };
  try {
    await executeFormal(
      { id, current, credential: o.credential, freeze: frozen.freeze },
      "run",
      async (run) => {
        for (const [i, input] of plan.inputs.entries()) {
          await run.step(input, async () => {
            const stamp = {
              sequence: i + 1,
              phase: run.spec.purpose,
              sourceVersion: version,
              kind: "score" as const,
            };
            run.record({ ...stamp, source: "formal.packet" }, input);
            const reply = await turn(
              run,
              reader.profile,
              plan.packets[i].request.query,
              { paths: o.paths },
              ledger,
            );
            ledger.sessions.add(reply.session);
            run.record(
              {
                ...stamp,
                source: "formal.reader",
                session: { value: reply.session },
              },
              reply,
            );
            return { state: { ...input, reader: hash(reply) } };
          });
        }
      },
    );
  } catch (error) {
    pin(d, "failure", safe(error));
    const seal = await sealFormal(id, frozen.freeze, { incomplete: true });
    pin(d, "end", { seal: seal.digest });
    return;
  }
  const v = await sealFormal(id, frozen.freeze);
  pin(d, "end", { seal: v.digest });
}
export async function consume(
  b: Batch,
  m: Bank,
  input: ReturnType<typeof verify>,
  file?: string,
) {
  const { dir, digest, config } = b;
  const result: Grades = {
    identity: { model: go.served, revision: "PENDING" },
    controls: [],
    attempts: new Map(),
    receipts: new Map(),
    faults: {},
  };
  const ledger: Ledger = { sessions: new Set(), ids: input.used };
  const first = input.evidence.find((e) => e.frozen)?.frozen;
  if (!first) return result;
  const o = file ? privateJSON<Options>(path.resolve(file)) : undefined;
  const operation = async (recheck: () => void) => {
    if (o) {
      const live = config.route.kind === "go";
      check(
        process.env.BENCHMARK_DISABLE_TARGET === "1" &&
          !process.env.BENCHMARK_DISABLE_JUDGE &&
          live === !!o.credential &&
          live === !!o.paths,
        "UNIT_READER_LANE",
      );
      const profile = profileFor(
        o.paths ? inspectReader(o.paths) : syntheticReader,
        o.defaults,
        o.returnedVersion,
      );
      const auth = o.credential ? workIdentity(o.credential) : null;
      const initial = exists(dir, "reader")
        ? readPin<Reader>(dir, "reader").initial
        : first;
      pin(dir, "reader", { profile, initial, auth });
    }
    if (!exists(dir, "reader")) return;
    const reader = readPin<Reader>(dir, "reader");
    const { profile, initial } = reader;
    checkProfile(profile, config.route);
    check(
      initial.spec.bindings.schedule === b.schedule.schedule &&
        initial.spec.bindings.batch === b.schedule.batch,
      "UNIT_READER_PLAN",
    );
    result.identity.revision = profile.identity.revision;

    async function processPackets(
      basis: FrozenFormal,
      packets: Parameters<typeof descriptor>[2],
      parent: string,
      key: string,
      calibration = false,
    ) {
      const parents = { digest, parent, key, profile: hash(profile) };
      const id = "reader-" + hash(parents);
      const p = descriptor(
        { basis, profile },
        calibration ? "calibration" : "grade",
        packets,
        parents,
        id,
      );
      const d = path.join(dir, id);
      const sent =
        !!o && (await take(d, () => send(p, o, reader, basis, d, recheck)));
      if (!exists(d, "end")) {
        if (fs.existsSync(d)) result.faults[key] = "INTERRUPTED_READER";
        return null;
      }
      const { seal } = readPin<{ seal: string }>(d, "end");
      const v = verifyFormal(formalRoot(id), seal);
      pair(reader, basis, v.frozen);
      const replies = replay(p, v, profile, ledger);
      result.receipts.set(key, v.digest);
      if (v.failure) result.faults[key] = v.failure.reason;
      return { ...replies, sent };
    }
    const cal = await processPackets(
      initial,
      controls(m),
      initial.freeze,
      "controls",
      true,
    );
    if (!cal) return;
    for (const { control_id: id } of m.p.pkg.controls) {
      const reply = cal.attempts.get(id);
      if (!reply) break;
      result.controls.push({ id, reply });
    }
    if (
      cal.result !== "COMPLETE" ||
      !qualifyPrivate(m.p.pkg, result.identity, result.controls).admitted
    ) {
      result.faults.controls = "CONTROL_FAILURE";
      return;
    }
    const planned = new Map(
      b.schedule.manifest.observations.map((k) => [k.key, k]),
    );
    for (const e of input.evidence) {
      if (!e.frozen || !e.seal) continue;
      for (const row of e.observations) {
        if (
          !row.executed ||
          !row.observable ||
          row.unavailable ||
          !row.answer?.trim()
        )
          continue;
        const key = row.key;
        const item = m.p.pkg.items.find(
          (q) => q.qid === planned.get(key)!.qid,
        )!;
        const packet = {
          key,
          answerSha256: sha(row.answer),
          request: answerRequest(item, row.answer, m.p.pkg.rubric),
        };
        try {
          const reply = await processPackets(
            e.frozen,
            [packet],
            hash({
              source: e.seal,
              controls: cal.digest,
              answer: packet.answerSha256,
              packet: packet.request.packetHash,
            }),
            key,
          );
          const a = reply?.attempts.get(key);
          if (a) result.attempts.set(key, a);
          if (reply && pauseForQuota(reply.sent, reply.firstFailure?.reason)) {
            result.pause = true;
            return;
          }
        } catch (err) {
          result.faults[key] = safe(err).reason;
        }
      }
    }
  };
  try {
    if (o)
      await lease(
        area,
        async (owner) =>
          operation(() => {
            assertLease(owner, area, "scorer.lock");
            b.recheck();
          }),
        "scorer.lock",
      );
    else
      await operation(() => {
        throw Error("UNIT_OFFLINE");
      });
  } catch (err) {
    if (o) throw err;
    result.faults.controls = safe(err).reason;
  }
  return result;
}
