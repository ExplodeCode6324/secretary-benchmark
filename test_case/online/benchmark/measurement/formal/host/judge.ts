import fs from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { assertLease, lease, requireThat as check } from "../../../io.ts";
import { formalDigest, type FrozenFormal } from "../contract.ts";
import { formalRoot, replay, sealFormal, verifyFormal } from "../journal.ts";
import {
  prepareGrading,
  executeGrading,
  rebuildGrading,
  type Task,
} from "../grading/index.ts";
import { area, folder, pin, safe } from "./store.ts";
import { readPin, exists, type Receipt } from "./work.ts";
import {
  loadBatch,
  offline,
  preflightWork,
  proof,
  qualify,
  savedWork,
  timing,
  type Header,
} from "./campaign.ts";

export const phases = [
  "controls",
  "control-review",
  "grade",
  "regrade",
] as const;
export type Phase = (typeof phases)[number];
export const prefix = (phase: Phase) => "judge-" + phase;
export function ref(dir: string, phase: Phase) {
  const r = readPin<Receipt>(dir, prefix(phase) + "-seal");
  return { root: formalRoot(r.id), digest: r.digest };
}
export function task(h: Header, phase: Phase): Task {
  const dir = folder(h.config.batch);
  const schedule = savedWork(h);
  const { manifest } = schedule;
  const basis = readPin<FrozenFormal>(dir, manifest.runs[0].run + "-freeze");
  check(
    equal(basis.spec, schedule.select(manifest.runs[0].run).spec),
    "FORMAL_JUDGE_BASIS",
  );
  const common = { root: h.root, profile: h.profile, basis };
  const calibration = () => ref(dir, "controls");
  if (phase === "controls" || phase === "control-review")
    return {
      ...common,
      purpose: "calibration",
      ...(phase === "control-review" ? { recheck: calibration() } : {}),
    };
  check(h.config.purpose === "formal", "FORMAL_JUDGE_PHASE");
  const work = manifest.runs.map(({ run }) => {
    const { id, digest } = readPin<Receipt>(dir, run + "-seal");
    check(id === run, "FORMAL_JUDGE_WORK_ORDER");
    return { root: formalRoot(run), digest };
  });
  return {
    ...common,
    manifest,
    work,
    calibration: calibration(),
    ...(exists(dir, prefix("control-review") + "-seal")
      ? { controlReview: ref(dir, "control-review") }
      : {}),
    ...(phase === "grade"
      ? { purpose: "grade" as const }
      : { purpose: "regrade" as const, original: ref(dir, "grade") }),
  };
}
export function confirmReadiness(h: Header) {
  const dir = folder(h.config.batch);
  const phase = exists(dir, prefix("control-review") + "-seal")
    ? "control-review"
    : "controls";
  const seal = ref(dir, phase);
  const report = rebuildGrading(task(h, phase), seal);
  check(
    report.purpose === "calibration" &&
      !report.fixture &&
      equal(
        readPin(dir, prefix(phase) + "-report"),
        JSON.parse(JSON.stringify(report)),
      ),
    "FORMAL_PREFLIGHT_CONTROLS",
  );
  return qualify(h, report.admission, seal.digest);
}
export function grade(batch: string, phase: Phase, resume?: string) {
  check(
    phases.includes(phase) &&
      process.env.BENCHMARK_DISABLE_TARGET === "1" &&
      !process.env.BENCHMARK_DISABLE_JUDGE,
    "FORMAL_JUDGE_LANE",
  );
  return lease(area, async (owner) => {
    const h = loadBatch(batch),
      dir = folder(batch),
      name = prefix(phase);
    check(
      exists(dir, "terminal") && !exists(dir, name + "-report"),
      "FORMAL_JUDGE_SEALED",
    );
    const terminal = offline(() => proof(h, savedWork(h)));
    check(equal(terminal, readPin(dir, "terminal")), "FORMAL_WORK_DRIFT");
    if (h.config.purpose === "preflight") preflightWork(terminal);
    const current = () => {
      assertLease(owner, area);
      check(
        equal(h, loadBatch(batch)) && equal(terminal, readPin(dir, "terminal")),
        "FORMAL_JUDGE_INPUT",
      );
      return task(h, phase);
    };
    const options = {
      credential: h.config.judge.credential,
      paths: h.config.judge.paths,
    };
    const pinned = exists(dir, name + "-freeze");
    const prefixId =
      phase === "controls"
        ? "calibration"
        : phase === "control-review"
          ? "controls-regrade"
          : phase;
    const expected = "h5-" + prefixId + "-" + savedWork(h).batch;
    const interrupted = !pinned && fs.existsSync(formalRoot(expected));
    check(
      (pinned || interrupted) === (resume !== undefined) &&
        (!resume || resume === expected),
      "FORMAL_JUDGE_MODE",
    );
    const f = pinned
      ? readPin<FrozenFormal>(dir, name + "-freeze")
      : interrupted
        ? replay(formalRoot(expected)).frozen
        : await prepareGrading(current, options);
    const { run: id } = f.spec.plan;
    check(id === expected, "FORMAL_JUDGE_SCOPE");
    pin(dir, name + "-freeze", f);
    const root = formalRoot(id),
      first = replay(root);
    check(equal(first.frozen, f), "FORMAL_JUDGE_FREEZE");
    if (
      first.state === "READY" ||
      first.state === "PAUSED" ||
      first.state === "ACTIVE"
    ) {
      try {
        await executeGrading(
          current,
          f,
          first.state === "READY" ? "run" : "resume",
          {
            ...options,
            recover: async (prefix) => {
              const h = replay(root);
              check(
                ["PAUSED", "ACTIVE"].includes(h.state) &&
                  !h.owners.size &&
                  !h.pending &&
                  !h.failure &&
                  equal(h.head, prefix.head) &&
                  h.refs.filter((r) => r.source === "formal.reader").length ===
                    h.cursor,
                "FORMAL_JUDGE_NOT_STOPPED",
              );
              return {
                process: "STOPPED",
                effects: "RECONCILED",
                cursor: h.cursor,
                domain: f.spec.bindings.domain,
                head: h.head.digest,
                evidenceSha256: formalDigest({ head: h.head, refs: h.refs }),
              };
            },
          },
        );
      } catch (error) {
        const after = replay(root, true);
        if (after.state !== "PAUSED" && !exists(dir, name + "-failure"))
          pin(dir, name + "-failure", {
            ...safe(error),
            first: after.failure,
            head: after.head,
            pending: after.pending,
          });
        if (!["PAUSED", "FAILED"].includes(after.state)) throw error;
      }
    }
    const end = replay(root);
    if (end.state === "PAUSED") return { batch, status: "PAUSED", id, phase };
    check(
      ["FINISHED", "FAILED"].includes(end.state) && !end.owners.size,
      "FORMAL_JUDGE_INTERRUPTED",
    );
    const v = exists(root, "seal")
      ? verifyFormal(root)
      : await sealFormal(
          id,
          f.freeze,
          end.state === "FAILED" ? { incomplete: true } : undefined,
        );
    pin(dir, name + "-seal", {
      id,
      freeze: f.freeze,
      digest: v.digest,
      result: v.seal.result,
    } satisfies Receipt);
    if (v.failure?.reason === "FORMAL_QUOTA_BLOCKED")
      return {
        batch,
        id,
        phase,
        status: "INCOMPLETE",
        reason: v.failure.reason,
        seal: v.digest,
      };
    const report = offline(() =>
      rebuildGrading(current(), { root, digest: v.digest }),
    );
    const hash = pin(dir, name + "-report", JSON.parse(JSON.stringify(report)));
    const admitted = report.admission.admitted;
    const latencyMs =
      "calls" in report
        ? timing(
            report.calls.flatMap((c) =>
              c.latencyMs === null ? [] : [c.latencyMs],
            ),
          )
        : null;
    const ready =
      h.config.purpose === "preflight" && admitted
        ? offline(() => qualify(h, report.admission, v.digest))
        : null;
    return {
      batch,
      id,
      phase,
      status: !admitted ? "INCOMPLETE" : report.result,
      admitted,
      controls: report.admission.total,
      items: report.admission.items,
      latencyMs,
      passed: report.admission.passedItems,
      seal: v.digest,
      report: hash,
      ready,
    };
  });
}
