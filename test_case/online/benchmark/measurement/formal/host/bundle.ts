import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  copyTree,
  inventory,
  lease,
  mkdir,
  read,
  repository,
  deploymentGuard,
  requireThat as check,
  sha,
  writeJSON,
} from "../../../io.ts";
import { formalDigest, type FrozenFormal } from "../contract.ts";
import { formalRoot, exportFormal, verifyFormal } from "../journal.ts";
import {
  compileSchedule,
  version,
  type PrivateOptions,
  type Manifest,
} from "../schedule/index.ts";
import {
  rebuildGrading,
  type Seal,
  type Task,
  type JudgeProfile,
} from "../grading/index.ts";
import { area, folder, owned, privateJSON, disabled } from "./store.ts";
import { readPin, exists, type Receipt } from "./work.ts";
import { checkKeys, loadBatch, savedWork } from "./campaign.ts";
import { prefix, phases, type Phase } from "./judge.ts";

type Bundle = {
  version: typeof version;
  batch: string;
  purpose: "preflight" | "formal";
  options: Omit<PrivateOptions, "root">;
  schedule: string;
  manifest: Manifest;
  profile: JudgeProfile;
  work: Receipt[];
  judges: Partial<Record<Phase, Receipt>>;
  source: string;
  w: string;
  rCore: string;
  report: Partial<Record<Phase, string>>;
};
const seal = (dir: string, r: Receipt): Seal => {
  check(
    r && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(r.id),
    "FORMAL_BUNDLE_ENTRY",
  );
  return { root: path.join(dir, "seals", r.id), digest: r.digest };
};
function verifyEntry(dir: string, r: Receipt) {
  const s = seal(dir, r),
    v = verifyFormal(s.root, s.digest);
  check(
    v.frozen.freeze === r.freeze &&
      v.frozen.spec.plan.run === r.id &&
      r.result === v.seal.result,
    "FORMAL_BUNDLE_ENTRY",
  );
  return v;
}
function task(b: Bundle, dir: string, phase: Phase, basis: FrozenFormal): Task {
  const common = { basis, profile: b.profile, root: path.join(dir, "G") };
  const ref = (p: Phase) => seal(dir, b.judges[p]!);
  if (phase === "controls" || phase === "control-review")
    return {
      ...common,
      purpose: "calibration",
      ...(phase === "control-review" ? { recheck: ref("controls") } : {}),
    };
  return {
    ...common,
    manifest: b.manifest,
    work: b.work.map((r) => seal(dir, r)),
    calibration: ref("controls"),
    ...(b.judges["control-review"]
      ? { controlReview: ref("control-review") }
      : {}),
    ...(phase === "grade"
      ? { purpose: "grade" as const }
      : { purpose: "regrade" as const, original: ref("grade") }),
  };
}
function rebuild(dir: string, digest: string) {
  disabled();
  deploymentGuard(repository, dir);
  owned(dir, true);
  const file = path.join(dir, "bundle.json");
  const b = privateJSON<Bundle>(file);
  const bytes = read(file);
  check(
    sha(bytes) === digest &&
      equal(JSON.parse(bytes.toString()), b) &&
      b.version === version &&
      b.batch === b.options.batch &&
      b.purpose === b.options.purpose,
    "FORMAL_BUNDLE_PIN",
  );
  const s = compileSchedule({ ...b.options, root: path.join(dir, "G") });
  check(
    s.schedule === b.schedule &&
      equal(s.manifest, b.manifest) &&
      b.work.length <= s.manifest.runs.length &&
      s.manifest.conditions.judge === formalDigest(b.profile) &&
      /^[a-f0-9]{40}$/.test(b.source) &&
      [b.w, b.rCore].every((n) => /^[a-f0-9]{64}$/.test(n)) &&
      Object.keys(b.judges).every((p) => phases.some((phase) => p === phase)) &&
      equal(Object.keys(b.report).sort(), Object.keys(b.judges).sort()),
    "FORMAL_BUNDLE_SCHEDULE",
  );
  let basis: FrozenFormal | undefined;
  const receipts = b.work.map((r, i) => {
    const v = verifyEntry(dir, r);
    const row = s.manifest.runs[i];
    check(
      r.id === row.run && equal(v.frozen.spec, s.select(r.id).spec),
      "FORMAL_BUNDLE_ORDER",
    );
    basis ??= v.frozen;
    return {
      version,
      id: r.id,
      keys: checkKeys(v, s, true),
      digest: r.digest,
      result: v.seal.result,
      first: v.failure,
    };
  });
  const reports: Partial<Record<Phase, string>> = {};
  const outcomes = [];
  let qualified = false;
  let graded = false;
  for (const phase of phases) {
    const r = b.judges[phase];
    if (!r) continue;
    check(
      basis && b.work.length === s.manifest.runs.length,
      "FORMAL_BUNDLE_PARTIAL",
    );
    verifyEntry(dir, r);
    const report = rebuildGrading(task(b, dir, phase, basis), seal(dir, r));
    const hash = sha(JSON.stringify(report, null, 2) + "\n");
    check(
      hash === b.report[phase] &&
        sha(read(path.join(dir, phase + ".json"))) === hash,
      "FORMAL_REPORT_REPLAY",
    );
    reports[phase] = hash;
    if ("rows" in report) {
      graded = report.result === "COMPLETE";
      outcomes.push({
        version,
        phase,
        run: r.id,
        result: report.result,
        first: report.firstFailure,
        absolute: report.analysis.absolute.map((a) => a.strata[0]),
        paired: report.analysis.paired[0],
        confirmed: report.analysis.versionConfirmed[0],
      });
    } else {
      qualified = report.admission.admitted;
      outcomes.push({
        version,
        phase,
        run: r.id,
        result: report.result,
        first: report.firstFailure,
        admitted: qualified,
        items: report.admission.items,
        passed: report.admission.passedItems,
      });
    }
  }
  const finished = receipts.filter((r) => r.result === "COMPLETE");
  return {
    version,
    batch: b.batch,
    fixture: b.options.route.kind === "fixture",
    purpose: b.purpose,
    sha256: digest,
    planned: s.manifest.denominators,
    sealed: receipts.length,
    complete: finished.length,
    sealedKeys: receipts.reduce((n, r) => n + r.keys, 0),
    failures: receipts.filter((r) => r.first),
    reports,
    outcomes,
    source: b.source,
    w: b.w,
    rCore: b.rCore,
    deferred: ["pi-hermes", "LongMemEval"],
    status:
      finished.length === s.manifest.runs.length &&
      qualified &&
      (b.purpose === "preflight" || graded)
        ? "REBUILT"
        : "INCOMPLETE",
  };
}
export function bundleReport(dir: string, digest: string) {
  disabled();
  return lease(area, async () => rebuild(dir, digest));
}
export function exportBatch(batch: string, out: string, grade?: string) {
  disabled();
  return lease(area, async () => {
    const h = loadBatch(batch),
      dir = folder(batch),
      s = savedWork(h);
    deploymentGuard(repository, out);
    check(
      !fs.existsSync(out) &&
        path.dirname(out) === path.join(repository, ".local/benchmark/exports"),
      "FORMAL_EXPORT_DESTINATION",
    );
    const { root, ...options } = readPin<{ options: PrivateOptions }>(
      dir,
      "work-manifest",
    ).options;
    const b: Bundle = {
      version,
      batch,
      purpose: h.config.purpose,
      options,
      manifest: s.manifest,
      schedule: s.schedule,
      profile: h.profile,
      source: h.gate.source.benchmark,
      w: h.gate.decision,
      rCore: h.gate.matrix,
      work: [],
      judges: {},
      report: {},
    };
    for (const r of s.manifest.runs) {
      if (!exists(dir, r.run + "-seal")) break;
      b.work.push(readPin(dir, r.run + "-seal"));
    }
    for (const phase of phases) {
      const name = prefix(phase);
      if (!exists(dir, name + "-seal")) continue;
      const r = readPin<Receipt>(dir, name + "-seal");
      b.judges[phase] = r;
      b.report[phase] = sha(read(path.join(dir, name + "-report.json")));
    }
    check(
      !grade || grade === (b.judges.regrade ?? b.judges.grade)?.id,
      "FORMAL_EXPORT_GRADE",
    );
    mkdir(out);
    copyTree(root, path.join(out, "G"), inventory(root));
    for (const r of [...b.work, ...Object.values(b.judges)])
      exportFormal(formalRoot(r.id), seal(out, r).root, r.digest);
    for (const phase of phases)
      if (b.judges[phase])
        writeJSON(
          path.join(out, phase + ".json"),
          readPin(dir, prefix(phase) + "-report"),
        );
    writeJSON(path.join(out, "bundle.json"), b);
    return rebuild(out, sha(read(path.join(out, "bundle.json"))));
  });
}
