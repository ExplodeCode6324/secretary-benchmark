/** The closed endpoint attests to the raw IDs it independently computed.
 * Replay has no address. It recomputes the stable projection and requires
 * the same ordered, sealed raw IDs under the exact host commitment. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { EvidenceRef } from "../../v3/contract.ts";
import { checkSettings, type Readback } from "../../v3/secretary/budget.ts";
import type { Frame } from "../../v3/secretary/index.ts";
import type { Snapshot } from "../../v3/secretary/observer.ts";
import { formalDigest, type FrozenFormal } from "../contract.ts";
import type { verifyFormal } from "../journal.ts";
import type { WorkStep } from "../schedule/workload.ts";
import type { FormalWire } from "../transport.ts";
import { captureBudget } from "./capture-budget.ts";
import { captureBudgetVersion } from "./native-store.ts";

type Boot = { generation: number; instance: string; budget: Readback[] };
type Frozen = Pick<FrozenFormal, "spec" | "freeze">;
// No product exists before the first open reservation. The endpoint still
// binds its real H2 ordinal and freeze, with no invented boot or generation.
export function emptyPolicy({ spec, freeze }: Frozen, epoch: number) {
  return formalDigest({
    version: captureBudgetVersion,
    freeze,
    domain: spec.bindings.domain,
    epoch,
    boots: [],
  });
}

function policyCommitment(
  { spec, freeze }: Frozen,
  epoch: number,
  observed: Boot[],
  baseUrl?: string,
) {
  check(observed.length, "FORMAL_CAPTURE_EMPTY");
  const boots = observed.map(({ generation, instance, budget }) => ({
    generation,
    instance,
    roles: captureBudget(spec.plan.profile, budget, baseUrl),
  }));
  return {
    digest: formalDigest({
      version: captureBudgetVersion,
      freeze,
      domain: spec.bindings.domain,
      epoch,
      boots,
    }),
    // Stable still covers every empty-policy input except the address.
    // Also compare all non-ID readback fields across proven captures.
    stable: observed[0].budget.map(({ empty, ...row }, i) => ({
      ...row,
      empty: { ...empty, policy_id: boots[0].roles[i].stable },
    })),
  };
}

export function closePolicy(
  frozen: Frozen,
  epoch: number,
  refs: EvidenceRef[],
  json: Source["json"],
  baseUrl: string,
  beforeOpen: boolean,
) {
  try {
    if (beforeOpen && !refs.length) return emptyPolicy(frozen, epoch);
    const starts = refs.filter((r) => r.source === "secretary.native-initial");
    const boots = refs
      .filter((r) => r.source === "secretary.boot")
      .map((r, i) => {
        check(
          starts[i] &&
            refs[refs.indexOf(starts[i]) + 1] === r &&
            "value" in r.content,
          "FORMAL_CAPTURE_BUDGET",
        );
        return json(r.content.value) as Boot;
      });
    // A rejected replacement can leave a native-initial without its boot.
    check(boots.length === starts.length, "FORMAL_CAPTURE_EMPTY");
    return policyCommitment(frozen, epoch, boots, baseUrl).digest;
  } catch {
    // Never mask the original failure or interrupt confirmed stop/release.
    return null;
  }
}

type Source = Pick<
  ReturnType<typeof verifyFormal>,
  "frozen" | "timeline" | "json"
>;
export type Span = {
  epoch: number;
  start: number;
  end: number;
  policy: unknown;
};
type Call = Snapshot["core"]["calls"][number];

// Scope is established by H2 positions, not by repeated action numbers.
// replayNative independently verifies every generation, journal and cursor.
export function checkCaptureProof(
  v: Source,
  spans: Span[],
  steps: WorkStep[],
  wires: FormalWire[],
  read: <T = any>(r: EvidenceRef) => T,
) {
  const { spec, freeze } = v.frozen;
  const { profile } = spec.plan;
  let baseline: Readback[] | undefined,
    cursor = 0;
  const bySeq = new Map(wires.map((w) => [w.seq, w]));
  const byId = new Map(wires.map((w) => [w.id, w]));
  const known = new Map<string, Call["budget"]>();
  for (const [i, span] of spans.entries()) {
    const boots: Boot[] = [];
    let boot: Boot | undefined,
      observed = 0,
      reserved = false,
      restart = false;
    let snapshots: EvidenceRef[] = [],
      blocked = false;
    const local = new Map<
      number,
      { request: EvidenceRef; held?: Call; receipt?: boolean; seen?: boolean }
    >();
    const frame = (f: Frame) => {
      const last = snapshots.at(-1);
      const snap = last && read<Snapshot>(last);
      check(
        last &&
          snap &&
          boot &&
          f.sequence === last.sequence &&
          f.phase === last.phase &&
          f.freeze === freeze &&
          f.run === spec.plan.run &&
          f.generation === boot.generation &&
          equal(f.budget, boot.budget) &&
          equal(f.watermark, last.watermark) &&
          equal(f.snapshot, snap) &&
          equal(f.core?.overview, snap.core.overview) &&
          equal(f.core?.calls, snap.core.calls) &&
          Array.isArray(f.evidence) &&
          equal(
            f.evidence.filter((r) => r.source === "secretary.snapshot"),
            snapshots,
          ),
        "FORMAL_CAPTURE_FRAME",
      );
    };
    for (const { entry: e } of v.timeline.slice(span.start, span.end)) {
      const step = steps[cursor];
      if (e.type === "checkpoint") {
        const c = e.value;
        if (c.dispatch === "RESERVED") {
          check(
            !reserved &&
              step &&
              (boots.length
                ? boot && observed
                : !i && step.action === "open") &&
              equal(v.json(c.state), {
                key: e.key,
                inputSha256: formalDigest(step),
              }),
            "FORMAL_CAPTURE_RESERVATION",
          );
          reserved = true;
          snapshots = [];
          blocked = false;
          restart = false;
        } else {
          check(
            reserved && step && restart === (step.action === "restart"),
            "FORMAL_CAPTURE_RESERVATION",
          );
          if (c.dispatch === "COMPLETED") {
            if (step.action === "close") {
              check(
                !boot &&
                  !snapshots.length &&
                  equal(v.json(c.state), { stopped: true }),
                "FORMAL_CAPTURE_CLOSE",
              );
            } else {
              check(
                snapshots.length === (blocked ? 2 : 1) &&
                  snapshots.every((r) => c.evidence.some((x) => equal(x, r))) &&
                  equal(c.watermark, snapshots.at(-1)?.watermark),
                "FORMAL_CAPTURE_OBSERVATION",
              );
              frame(v.json(c.state) as Frame);
            }
            cursor++;
          } else
            check(
              c.dispatch === "UNKNOWN" &&
                blocked &&
                snapshots.every((r) => c.evidence.some((x) => equal(x, r))),
              "FORMAL_CAPTURE_BLOCK",
            );
          reserved = false;
        }
      }
      if (e.type !== "evidence") continue;
      const r = e.ref;
      if (r.source === "secretary.boot") {
        check(
          !boot &&
            r.sequence === cursor + 1 &&
            (boots.length
              ? restart && reserved
              : i
                ? !reserved
                : reserved && step.action === "open"),
          "FORMAL_CAPTURE_BOOT",
        );
        boot = read<Boot>(r);
        const { budget } = boot;
        check(
          !boots.length || equal(boots[0].budget, budget),
          "FORMAL_CAPTURE_DRIFT",
        );
        boots.push(boot);
        observed = 0;
      } else if (r.source === "secretary.snapshot") {
        check(
          boot &&
            r.sequence === cursor + 1 &&
            (reserved
              ? step.action !== "close" &&
                snapshots.length === Number(blocked) &&
                (step.action !== "restart" || restart)
              : i && !observed && boots.length === 1),
          "FORMAL_CAPTURE_OBSERVATION",
        );
        const snapshot = read<Snapshot>(r);
        try {
          const overview = snapshot.core.overview;
          check(
            equal(
              overview.roles.map((x) => x.role),
              profile.roles.map((x) => x.role),
            ),
            "S_BUDGET_ROLES",
          );
          checkSettings(profile, boot.budget, overview);
        } catch {
          throw Error("FORMAL_CAPTURE_SETTINGS");
        }
        // Compare cumulative readbacks to the original slot, never to a
        // later generation's empty policy. The observer records saved calls
        // immediately after the snapshot that first reported them.
        for (const c of snapshot.core.calls) {
          if (known.has(c.id))
            check(equal(known.get(c.id), c.budget), "FORMAL_CAPTURE_CALL");
        }
        for (const slot of local.values()) {
          const c = snapshot.core.calls.find((x) => x.id === slot.held?.id);
          check(
            slot.receipt && c && equal(slot.held?.budget, c.budget),
            "FORMAL_CAPTURE_CALL",
          );
          slot.seen = true;
        }
        observed++;
        if (reserved) snapshots.push(r);
      } else if (r.source === "secretary.block-frame") {
        check(
          boot &&
            reserved &&
            !blocked &&
            step.action === "deliver" &&
            snapshots.length === 1 &&
            r.sequence === cursor + 1,
          "FORMAL_CAPTURE_BLOCK",
        );
        frame(read<Frame>(r));
        blocked = true;
      } else if (r.source === "secretary.native-store") {
        check(boot && observed && !local.size, "FORMAL_CAPTURE_GENERATION");
        boot = undefined;
      } else if (r.source === "secretary.restart-stop") {
        check(
          !restart &&
            reserved &&
            step.action === "restart" &&
            !boot &&
            r.sequence === cursor + 1,
          "FORMAL_CAPTURE_RESTART",
        );
        restart = true;
      } else if (
        r.source === "capture.request" ||
        r.source === "capture.receipt" ||
        r.source === "secretary.call" ||
        r.source === "secretary.request-memory" ||
        r.source === "secretary.request-budget"
      ) {
        const issue = "FORMAL_CAPTURE_CALL";
        check(boot && reserved && r.sequence === cursor + 1, issue);
        if (r.source === "capture.request") {
          const wire = "value" in r.call && byId.get(r.call.value);
          check(wire && equal(r, wire.request) && !local.has(wire.seq), issue);
          local.set(wire.seq, { request: r });
          continue;
        }
        const row = read(r);
        const seq = r.source === "secretary.call" ? row?.link?.seq : row?.seq;
        const entry = local.get(seq);
        const wire = bySeq.get(seq);
        check(entry && wire && wire.id === "wire-" + seq, issue);
        if (r.source === "capture.receipt") {
          check(entry.held && !entry.receipt && equal(r, wire.receipt), issue);
          entry.receipt = true;
          continue;
        }
        const call: Call = row.call;
        check(call && call.id, issue);
        const empty = boot.budget.find((x) => x.role === call.role)?.empty;
        const b = call.budget;
        check(
          b &&
            empty &&
            call.role === wire.role &&
            b.role === call.role &&
            (b.effective_output_tokens !== empty.effective_output_tokens ||
              !equal(b.generation_policy, empty.generation_policy) ||
              b.policy_id === empty.policy_id),
          issue,
        );
        if (r.source === "secretary.call") {
          check(
            entry.seen &&
              entry.held?.id === call.id &&
              equal(entry.held.budget, b) &&
              equal(entry.request, row.request) &&
              row.link.callId === call.id &&
              !known.has(call.id),
            issue,
          );
          known.set(call.id, b);
          local.delete(seq);
        } else {
          check(
            !entry.held &&
              !entry.receipt &&
              (r.source === "secretary.request-memory") ===
                (call.role === "main"),
            issue,
          );
          entry.held = call;
        }
      }
    }
    check(
      !boot && !reserved && !local.size && boots.length,
      "FORMAL_CAPTURE_GENERATION",
    );
    const { digest, stable } = policyCommitment(v.frozen, span.epoch, boots);
    check(span.policy === digest, "FORMAL_CAPTURE_POLICY");
    check(!baseline || equal(baseline, stable), "FORMAL_CAPTURE_DRIFT");
    baseline = stable;
  }
  check(known.size === wires.length, "FORMAL_CAPTURE_CALL");
}
