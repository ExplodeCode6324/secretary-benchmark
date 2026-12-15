import { windowScope, requireWindowScope } from "./sizing.ts";
import { checkPair } from "./choices.ts";
import { nativeEvidence } from "../secretary/native-store.ts";
import { coverage, observed, pairClocks } from "./diagnostic-report.ts";
import { diagnostic } from "./registry.ts";
import {
  loadDiagnostic,
  savedDiagnostic,
  location,
  intervention,
  clusters,
  type Diagnostic,
} from "./diagnostic-campaign.ts";
import { measure } from "./campaign.ts";
import { isolationReport } from "./continuation.ts";
import { inspectIsolation } from "./isolation.ts";
import { fields } from "./store.ts";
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

type Evidence = {
  version: typeof diagnostic;
  controller: string;
  purpose: Diagnostic["input"]["purpose"];
  header: string;
  parent: Diagnostic["input"]["parent"];
  prefix: string[];
  gates: Diagnostic["gate"]["gates"];
  rows: ReturnType<typeof measure>[];
  first: unknown;
};
type Bundle = typeof windowScope & {
  diagnostic?: Evidence;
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
  fields(r, ["id", "freeze", "digest", "result"]);
  check(/^[a-f0-9]{64}$/.test(r.digest), "FORMAL_EXTERNAL_DIGEST");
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
  const common = {
    basis,
    profile: b.profile,
    root: path.join(dir, "G"),
    ...(b.diagnostic ? { diagnostic: b.diagnostic.header } : {}),
  };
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
function rebuild(dir: string, digest: string, asDiagnostic: boolean) {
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
  requireWindowScope(b);
  fields(b, [
    "version",
    "windowPolicy",
    "window",
    "batch",
    "purpose",
    "options",
    "schedule",
    "manifest",
    "profile",
    "work",
    "judges",
    "source",
    "w",
    "rCore",
    "report",
    ...(asDiagnostic ? ["diagnostic"] : []),
  ]);
  const d = b.diagnostic;
  if (asDiagnostic) {
    fields(d, [
      "version",
      "controller",
      "purpose",
      "header",
      "parent",
      "prefix",
      "gates",
      "rows",
      "first",
    ]);
    fields(d?.parent, ["batch", "digest"]);
    check(
      d &&
        d.version === diagnostic &&
        d.rows.length === b.work.length &&
        d.prefix.length <= b.work.length &&
        d.prefix.every((h, i) => h === b.work[i].digest) &&
        (d.purpose === "diagnostic-transfer"
          ? d.controller !== b.batch &&
            !b.options.diagnostic &&
            d.prefix.length > 0 &&
            d.parent.batch === b.batch &&
            d.parent.digest === b.schedule
          : d.controller === b.batch &&
            b.options.diagnostic === diagnostic &&
            d.prefix.length === 0 &&
            d.purpose === "diagnostic-" + b.purpose) &&
        d.controller !== d.parent.batch &&
        d.parent.digest === b.w &&
        formalDigest(d.gates) === b.rCore &&
        /^[a-f0-9]{64}$/.test(d.header),
      "DIAGNOSTIC_EXPORT_SCOPE",
    );
  } else check(!b.options.diagnostic, "FORMAL_BUNDLE_TRACK");
  const conditions = b.options.conditions;
  const variant = conditions.arms.prokbot.prokbotBuild?.variant;
  check(
    conditions.evidence === nativeEvidence &&
      (variant === "original" || variant === "native-budget-v1"),
    "FORMAL_BUNDLE_EVIDENCE",
  );
  checkPair(conditions.arms, variant);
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
  const arrivals = new Set<string>();
  const answers: ReturnType<typeof observed> = [];
  const receipts = b.work.map((r, i) => {
    const v = verifyEntry(dir, r);
    const row = s.manifest.runs[i];
    check(
      r.id === row.run && equal(v.frozen.spec, s.select(r.id).spec),
      "FORMAL_BUNDLE_ORDER",
    );
    basis ??= v.frozen;
    check(equal(v.frozen.auth, basis.auth), "FORMAL_BUNDLE_ACCOUNT");
    for (const id of v.ids) {
      check(!arrivals.has(id), "FORMAL_PRIVATE_RESPONSE_REPLAY");
      arrivals.add(id);
    }
    const failureAudit = v.failure ? inspectIsolation(v, s) : null;
    if (d) {
      answers.push(...observed(v));
      const metrics = measure(
        v,
        s,
        b.profile.returnedVersion,
        failureAudit ?? inspectIsolation(v, s),
        seal(dir, r).root,
        true,
      );
      check(
        equal(d.rows[i], metrics) &&
          (metrics.containment.safe ||
            (i === b.work.length - 1 && !Object.keys(b.judges).length)),
        "DIAGNOSTIC_EXPORT_METRICS",
      );
    }
    return {
      version,
      id: r.id,
      keys: checkKeys(v, s, true),
      digest: r.digest,
      result: v.seal.result,
      first: v.failure,
      ...(failureAudit ? isolationReport(failureAudit) : {}),
    };
  });
  const reports: Partial<Record<Phase, string>> = {};
  const outcomes = [];
  let qualified = false;
  let graded = false;
  let verdicts: Parameters<typeof coverage>[2];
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
      verdicts = report.rows;
      outcomes.push({
        version,
        phase,
        run: r.id,
        result: report.result,
        first: report.firstFailure,
        ...(d ? { analysis: report.analysis } : {}),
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
  const diagnostics = d
    ? {
        version: diagnostic,
        controller: d.controller,
        purpose: d.purpose,
        parent: d.parent,
        gates: d.gates,
        first: d.first,
        interventions: intervention(d.rows),
        clusters: clusters(d.rows),
        pairedTime: pairClocks(d.rows),
        coverage: coverage(s, answers, verdicts),
        incomplete: receipts.length - finished.length,
        unsealed: s.manifest.runs.length - receipts.length,
      }
    : null;
  return {
    version: d ? diagnostic : version,
    windowPolicy: b.windowPolicy,
    window: b.window,
    batch: d?.controller ?? b.batch,
    fixture: b.options.route.kind === "fixture",
    purpose: d?.purpose ?? b.purpose,
    ...(d ? { scheduleBatch: b.batch, phase: b.purpose } : {}),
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
    diagnostics,
    status: d
      ? receipts.length === s.manifest.runs.length &&
        !d.first &&
        qualified &&
        d.rows.every((r) => r.containment.safe) &&
        (b.purpose === "preflight" ? d.rows.some((r) => r.resumed) : graded)
        ? "DIAGNOSTIC_ONLY"
        : "INCOMPLETE"
      : finished.length === s.manifest.runs.length &&
          qualified &&
          (b.purpose === "preflight" || graded)
        ? "REBUILT"
        : "INCOMPLETE",
  };
}
export function bundleReport(
  dir: string,
  digest: string,
  asDiagnostic = false,
) {
  disabled();
  return lease(area, async () => rebuild(dir, digest, asDiagnostic));
}
export function exportBatch(
  batch: string,
  out: string,
  grade?: string,
  asDiagnostic = false,
) {
  disabled();
  return lease(area, async () => {
    const h = asDiagnostic ? loadDiagnostic(batch) : loadBatch(batch),
      dir = folder(batch),
      s = "input" in h ? savedDiagnostic(h) : savedWork(h);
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
    const scope = "input" in h ? h.gate : h.gate.scope;
    requireWindowScope(scope);
    const b: Bundle = {
      version,
      windowPolicy: scope.windowPolicy,
      window: scope.window,
      batch: s.manifest.batch,
      ...("input" in h
        ? {
            diagnostic: {
              version: diagnostic,
              controller: batch,
              purpose: h.input.purpose,
              header: formalDigest(h),
              parent: h.input.parent,
              prefix:
                h.input.purpose === "diagnostic-transfer" ? h.input.prefix : [],
              gates: h.gate.gates,
              rows: [],
              first: exists(dir, "first-error")
                ? readPin(dir, "first-error")
                : null,
            },
          }
        : {}),
      purpose: h.config.purpose,
      options,
      manifest: s.manifest,
      schedule: s.schedule,
      profile: h.profile,
      source: h.gate.source.benchmark,
      w: "input" in h ? h.input.parent.digest : h.gate.decision,
      rCore: "input" in h ? formalDigest(h.gate.gates) : h.gate.matrix,
      work: [],
      judges: {},
      report: {},
    };
    for (const r of s.manifest.runs) {
      const from = location(h, s, r.run);
      if (!exists(from, r.run + "-seal")) break;
      const entry = readPin<Receipt>(from, r.run + "-seal");
      b.work.push(entry);
      if (b.diagnostic) {
        const v = verifyFormal(formalRoot(r.run), entry.digest);
        b.diagnostic.rows.push(
          measure(
            v,
            s,
            h.profile.returnedVersion,
            inspectIsolation(v, s),
            undefined,
            true,
          ),
        );
      }
    }
    for (const phase of phases) {
      const name = prefix(phase);
      if (!exists(dir, name + "-seal") || !exists(dir, name + "-report"))
        continue;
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
    return rebuild(out, sha(read(path.join(out, "bundle.json"))), asDiagnostic);
  });
}
