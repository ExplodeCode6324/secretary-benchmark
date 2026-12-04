import prokV9ShellPolicy from "./prok-v9-shell.json" with { type: "json" };
import { prokV9Condition, prokV8Condition as inheritedV8Condition } from "./prok-zero-reasoning.ts";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { execFileSync } from "node:child_process";
import {
  repository,
  processIdentity,
  processStatus,
  requireThat,
  sha,
  writeJSON,
  lease,
  noLinks,
} from "../io.ts";
import {
  newDatabase,
  initializeDatabase,
  startDatabase,
  createDatabase,
  coreDSN,
  verifyDatabase,
  stopDatabase,
  pgRunning,
  controlID,
} from "../postgres.ts";
import { goReaderPolicy } from "../stage-c-visibility-rubric.ts";
import { gradeJSONBytes, gradeUUID } from "../grading-transaction.ts";
import { OwnedTargetExitPending, startTarget } from "./sandbox.ts";
import {
  candidate,
  gradeExecution,
  checkSeriesReader,
  nativeTurn,
  mockStream,
} from "./grading.ts";
import {
  bound,
  config,
  dir,
  load,
  manifest,
  openSeal,
  put,
  rootFor,
  save,
  seal,
  verifyApproval,
  verifyJudgeSource,
} from "./files.ts";
import {
  accountDirectory,
  checkComparisonGoCatalogue,
  checkRoute,
  claim,
  claimHistory,
  gateway,
  credential,
  comparisonWorkCredential,
  reconcile,
} from "./transport.ts";
import { admittedReaderQuery } from "../stage-c-visibility-rubric.ts";

import { Domains } from "../domain.ts";
import {
  archiveConfiguration,
  archiveFacility,
  assertArchiveTargetExternal,
} from "../archive.ts";
import {
  verifySeriesPlan,
  seriesRecord,
  seriesMarkdown,
  rescoreAgreement,
  recoveredOutcomes,
  qualificationSummary,
  sealInterruptedGrade,
} from "./series.ts";
import { eventTexts, questions } from "./questions.ts";
import { pack, verifyBundle, verifyProkFeedbackArchive, verifyProkMaintenanceArchive } from "./bundle.ts";
import {
  adapterProgram,
  checkBoundary,
  checkDrain,
  checkIdentity,
  checkObservation,
  checkReady,
  goWorkRoute,
  isProkGoReview,
  nativeIntegration,
  smokeMechanism,
  workLimits,
  type TargetStart,
} from "./comparison.ts";
import {
  checkCapacityWitness,
  secretaryParkedWorldCondition,
  secretaryCapacityPolicy,
} from "./secretary-capacity.ts";
import { checkParkedDrain, checkParkedReopen, parkedReport, parkedReportLines, verifyParkedEvidence, type ParkedWorld } from "./secretary-drain.ts";
import { deepSeekGateway } from "./deepseek.ts";
import { nativeSourceDigests, prepareNativeProject, prokObserverSource, verifiedNative } from "./native-runtime.ts";
import { prokCompanion, recoverProkCompanion } from "./prok-companion.ts";
import { prokGoMultitaskOffContract, prokGoSseContract, prokNativeContract } from "./prok-native-wire-pin.ts";
import { prokNativeOutputPolicy } from "./prok-native-wire.ts";
import { prokGoOutputPolicy, prokGoReviewPin } from "./prok-go-review.ts";
import { prokV5Names } from "./prok-v5-policy.ts";
import { isProkFeedbackCondition, isProkReceiptCondition, isProkV5Family, prokV7Condition, prokV8Condition, prokZeroSettings } from "./prok-zero-reasoning.ts";
import { feedbackModeForCondition } from "./prok-v8-feedback.ts";
import prokV6MemoryPolicy from "./prok-v6-memory.json" with { type: "json" };
import prokV7FeedbackPolicy from "./prok-v7-feedback.json" with { type: "json" };
import prokV8FeedbackPolicy from "./prok-v8-feedback.json" with { type: "json" };
import { isProkRouted, prokMultitaskOffCondition, prokGoRoutingPolicy } from "./prok-go-routing.ts";
import {
  diagnosticAdmissionLines,
  diagnosticLimitationSuffix,
  isDirectFormalDiagnosticCondition,
  prepareDiagnosticAdmission,
  sealDiagnosticAdmissionEvidence,
  verifyDiagnosticAdmissionEvidence,
  verifyDiagnosticAdmissionManifest,
  verifyDiagnosticComparisonRecord,
} from "./diagnostic-admission.ts";

import { snapshotPiStore } from "../pi/store.ts";

function wireVisibility(root: string, sequence: number, delivered: string[]) {
  const matches = (s: string, text: string) => s.includes(text);
  return receipts(root).filter((r) => r.name.endsWith(".request.json") && r.data.sequence === sequence).map(({ name, data }) => {
    const messages = data.body.messages as any[];
    return { request: name, role: data.role, at: data.at, wireDigest: data.digest,
      inputs: delivered.map((text, i) => ({ sequence: i + 1, exactTextRoles: [...new Set(messages.filter((m) =>
        matches(typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""), text)).map((m) => m.role))] })),
      summaryMarker: messages.some((m) => m.role === "system" && /conversation summary|summary of (earlier|previous)|<summary/i.test(JSON.stringify(m.content))),
      limitation: "Exact text and marker visibility only; absence is not proof that a summary or memory omitted the fact." };
  });
}
function receipts(root: string) {
  const tr = path.join(root, "transport");
  return fs.existsSync(tr)
    ? fs
        .readdirSync(tr)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => ({ name: f, data: load(path.join(tr, f)) }))
    : [];
}
export function meter(root: string) {
  return receipts(root)
    .filter((x) => x.name.endsWith(".request.json"))
    .map((req) => {
      const file = path.join(
        root,
        "transport",
        req.name.replace(".request.json", ".response.json"),
      );
      const r = fs.existsSync(file) ? load(file) : null;
      return {
        id: req.name.split(".")[0],
        kind: req.data.kind,
        at: req.data.at,
        ...(req.data.role
          ? {
              role: req.data.role,
              sequence: req.data.sequence,
              mode: req.data.mode,
              wireBytes: req.data.bytes,
              firstByteMs: r?.firstByteMs ?? null,
              firstFrameMs: r?.firstFrameMs ?? null,
              finishReason: r?.finishReason ?? null,
              http: r?.status ?? null,
              requestId: r?.requestId ?? null,
            }
          : {}),
        ...(req.data.grade ? { grade: req.data.grade, role: "judge" } : {}),
        ...(req.data.workRoute ? { workRoute: req.data.workRoute, goAccounting: r?.goAccounting ?? null } : {}),
        wireDigest: req.data.digest,
        settled: r !== null && !r.hold,
        hold: r?.hold ?? null,
        models: r?.models ?? [],
        servedIdentity: r?.billing?.identity ?? null,
        reportedVersion: r?.billing?.identity?.version ?? null,
        billingSource: r?.billing?.billing_source ?? null,
        ...(req.data.nativeOutputLimit ? { nativeOutputLimit: req.data.nativeOutputLimit, nativeOutput: r?.nativeOutput ?? null } : {}),
        ...(isProkGoReview(req.data.nativeCondition) ? { responseFormat: req.data.responseFormat,
          contentType: r?.contentType ?? null, rawComplete: r?.rawComplete ?? null, rawDigest: r?.rawDigest ?? null,
          ...(req.data.reviewInput ? { providerResponseId: r?.providerResponseId ?? null,
            review: r?.review ?? { ...req.data.reviewInput, verdict: null } } : {}) } : {}),
        ...(req.data.goRouting ? { goRouting: req.data.goRouting } : {}),
        usage: req.data.nativeOutputLimit && !r?.nativeOutput?.usageSource ? null : r?.usage ?? null,
        cost: r?.billing?.list_cost ?? null,
        cash: r?.billing?.cash_debit_usd ?? null,
        elapsedMs: r?.elapsedMs ?? null,
        accountingStatus:
          r?.accountingStatus ??
          (r?.billing?.list_cost == null ? "UNKNOWN" : "REPORTED"),
        unknownExposure:
          r && !r.hold && r.billing?.list_cost != null ? 0 : req.data.ceiling,
      };
    });
}
const emptyFeedbackSummary = { admitted: 0, observed: 0, unobserved: 0, calls: [] };

function observedNativeArchive(root: string, condition: unknown, execution?: any): {
  nativeMaintenance: ReturnType<typeof verifyProkMaintenanceArchive>;
  nativeValidationFeedback?: ReturnType<typeof verifyProkFeedbackArchive>["nativeValidationFeedback"];
} {
  const file = path.join(root, "execution.json");
  if (!execution && !fs.existsSync(file)) {
    return {
      nativeMaintenance: [],
      ...(isProkFeedbackCondition(condition) ? { nativeValidationFeedback: emptyFeedbackSummary } : {}),
    };
  }
  const run = execution ?? openSeal(file);
  const route = path.join(root, "native/go-routing.json");
  const agent = fs.existsSync(route) ? openSeal(route).conversation : undefined;
  if (isProkFeedbackCondition(condition)) return verifyProkFeedbackArchive(root, run, agent);
  return { nativeMaintenance: verifyProkMaintenanceArchive(root, run, agent) };
}

function checkObservedMaintenance(root: string, comparison: any, expectedCondition: unknown, execution?: any) {
  requireThat(isProkReceiptCondition(expectedCondition) && comparison?.nativeCondition === expectedCondition,
    "PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS");
  const observed = observedNativeArchive(root, expectedCondition, execution);
  requireThat(bound(comparison.nativeMaintenance ?? null) === bound(observed.nativeMaintenance),
    "PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS");
  if (isProkFeedbackCondition(expectedCondition)) {
    requireThat(observed.nativeValidationFeedback !== undefined &&
      bound(comparison.nativeValidationFeedback ?? null) === bound(observed.nativeValidationFeedback),
      "PROKBOT_V7_REPORT_FEEDBACK_DIFFERS");
  } else {
    requireThat(!Object.hasOwn(comparison ?? {}, "nativeValidationFeedback"),
      "PROKBOT_V7_REPORT_FEEDBACK_DIFFERS");
  }
}

const nativeMaintenanceLines = (comparison: any): string[] => isProkReceiptCondition(comparison?.nativeCondition)
  ? comparison.nativeMaintenance.map((row: { sequence: number; maintenance: string }) => `Native maintenance event ${row.sequence}: ${row.maintenance}`)
  : [];

const nativeFeedbackLines = (comparison: any): string[] => isProkFeedbackCondition(comparison?.nativeCondition) && comparison.nativeValidationFeedback
  ? [
      comparison.nativeCondition === prokV9Condition ? `Native validation feedback: ${comparison.nativeValidationFeedback.admitted} admitted · ${comparison.nativeValidationFeedback.observed} observed · ${comparison.nativeValidationFeedback.unobserved} unobserved (unchanged v8 singleton feedback eligibility; v9 finite memory Shell with per-call native review and guarded execution; review allocations total 17 smoke / 65 formal).` :
      `Native validation feedback: ${comparison.nativeValidationFeedback.admitted} admitted · ${comparison.nativeValidationFeedback.observed} observed · ${comparison.nativeValidationFeedback.unobserved} unobserved (${comparison.nativeCondition === prokV8Condition ? "singleton SendToUser missing-type or bounded flat type:text refinement invalid only" : "singleton SendToUser missing-type only"}; unchanged [3,3] smoke main_chat headroom and role/deadline budgets; Secretary's pinned pi agent loop returns tool errors for any argument-validation failure)`,
      ...comparison.nativeValidationFeedback.calls.map((c: { sequence: number; request: string; callId: string; admission: string; outcome: string; argumentsSha256: string; resultSha256: string | null }) =>
        `Native validation feedback call event ${c.sequence}: ${c.request} · ${c.callId} · ${c.admission} · ${c.outcome} · args ${c.argumentsSha256} · result ${c.resultSha256 ?? "unobserved"}`),
    ]
  : [];

function comparisonRecord(root: string, m: any, requests = meter(root)) {
  const read = (file: string, sealed = false) => {
    const p = path.join(root, file);
    return fs.existsSync(p) ? (sealed ? openSeal(p) : load(p)) : null;
  };
  const roles = [
    ...new Set([
      ...Object.keys(m.config.comparison.roles),
      ...requests.map((q) => q.role ?? q.kind),
    ]),
  ];
  const refusalsPath = path.join(root, "rejected-work");
  const nativeRefusals = m.config.comparison.nativeCondition && fs.existsSync(refusalsPath)
    ? fs.readdirSync(refusalsPath).sort().map((name) => load(path.join(refusalsPath, name)))
        .filter((row) => row.observed).map(({ at, sequence, role, reason, observed }) => ({
          at, sequence, role, reason, stream: observed.stream, maxTokens: observed.maxTokens,
          maxCompletionTokens: observed.maxCompletionTokens, declarationSha256: observed.declarationSha256,
        })).sort((a, b) => a.at.localeCompare(b.at))
    : [];
  const totals = (
    rows: typeof requests,
    field: (r: (typeof requests)[number]) => any,
  ) => {
    const known = rows
      .map(field)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    return {
      known: known.length ? known.reduce((a, b) => a + b, 0) : null,
      unknown: rows.length - known.length,
    };
  };
  const parkedWorldContinuation = m.config.comparison.capacityCondition === secretaryParkedWorldCondition;
  return {
    mode: m.config.workload === "deepseek" ? "LIVE" : "REHEARSAL",
    phase: m.config.comparison.phase,
    target: m.config.target,
    limits: m.nativeOutputPolicy ? { ...m.workLimits, outputTokens: null } : m.workLimits,
    judgeAllowances: m.judgeAllowances,
    release: m.config.comparison.release,
    ...(m.workRoute ? { workRoute: m.workRoute, catalogueCheck: read("route.json")?.verifiedAt ?? null } : {}),
    identityBasis:
      m.config.comparison.release.returnedModel ===
      m.config.comparison.release.model
        ? "EXPECTED_RELEASE_ID"
        : "RETURNED_ALIAS_OR_DIFFERENT_ID; RELEASE_NOT_ATTESTED_BY_RESPONSE",
    tariff: m.config.comparison.tariff,
    rolePolicy: m.config.comparison.roles,
    ...(m.config.comparison.capacityCondition ? {
      capacityCondition: m.config.comparison.capacityCondition,
      contextLimit: `Secretary wide-context condition (${m.config.comparison.capacityCondition}): ${m.workLimits.contextTokens} context tokens for Main and Task, ${m.workLimits.outputTokens} max_tokens output cap. Not matched to the 32768-context condition.`,
    } : {}),
    ...(m.config.comparison.admissionCondition ? {
      admissionCondition: m.config.comparison.admissionCondition,
      diagnosticAdmission: m.diagnosticAdmission,
    } : {}),
    ...(parkedWorldContinuation ? { parkedWorldContinuation: true } : {}),
    ...(prokZeroSettings(m.config.comparison.nativeCondition) ? { prokNativeContext: prokZeroSettings(m.config.comparison.nativeCondition) } : {}),
    ...(m.config.comparison.nativeCondition ? { nativeCondition: m.config.comparison.nativeCondition,
      nativeWirePolicy: m.nativeWirePolicy ?? null,
      ...(m.nativeV5Policy ? { nativeV5Policy: m.nativeV5Policy } : {}),
      nativeRefusals,
      ...(m.nativeOutputPolicy ? {
        nativeOutputPolicy: m.nativeOutputPolicy,
        outputLimit: isProkGoReview(m.config.comparison.nativeCondition)
          ? "Go main chat and synthesis omit the output cap; the effective default is unknown. Published capacity is a ceiling, not a default. Summary and automatic review send native caps of 32000 and 16000. Not matched 4096."
          : "Native role caps differ from the matched 4096-token wire. Omitted caps use the documented provider default; usage checks do not set an upstream budget.",
      } : {
        outputLimit: "Native output cap differs by role (absent for chat and synthesis, 32000 for native compaction); broker output-usage limit controls forwarding, not upstream generation or spend",
      }) } : {}),
    ...(m.nativeRuntime ? { runtime: m.nativeRuntime } : {}),
    ...(isProkReceiptCondition(m.config.comparison.nativeCondition) ? observedNativeArchive(root, m.config.comparison.nativeCondition) : {}),
    events: (m.suite.timeline as unknown[]).map((_, i) => {
      const sequence = i + 1;
      const work = requests.filter((r) => r.kind === "workload" && r.sequence === sequence);
      return { sequence,
        opened: read(`epochs/${sequence}.opened.json`, true),
        closed: read(`epochs/${sequence}.json`),
        reserved: work.length,
        settled: work.filter((r) => r.settled).length,
        wireVisibility: read(`native/visibility-${sequence}.json`, true),
        ...(parkedWorldContinuation ? { parkedWorld: parkedReport(read(`native/drain-${sequence}.json`, true)) } : {}),
      };
    }),
    isolation: read("native/start-1.json", true),
    boundary: read("native/boundary.json", true),
    mechanism: read("native/mechanism.json", true),
    ...(isProkGoReview(m.config.comparison.nativeCondition) ? { autoReview: read("native/auto-review.json", true) } : {}),
    ...(isProkRouted(m.config.comparison.nativeCondition) ? {
      goRouting: { policy: m.goRoutingPolicy, binding: read("native/go-routing.json", true) },
    } : {}),
    stop: read("native/stop.json", true),
    firstDispatchFailure: read("dispatch-closed.json"),
    roles: roles.map((role) => {
      const rows = requests.filter((q) => (q.role ?? q.kind) === role);
      return {
        role,
        reserved: rows.length,
        settled: rows.filter((q) => q.settled).length,
        models: [...new Set(rows.flatMap((q) => q.models))].sort(),
        promptTokens: totals(rows, (q) => q.usage?.prompt_tokens),
        outputTokens: totals(rows, (q) => q.usage?.completion_tokens),
        ...(m.nativeOutputPolicy ? { aboveMatchedOutputCap: rows.filter((q) => q.nativeOutput?.exceedsMatched4096 === true).length } : {}),
        listCostUSD: totals(rows, (q) => q.cost),
        cashUSD: totals(rows, (q) => q.cash),
        elapsedMs: totals(rows, (q) => q.elapsedMs),
        firstFrameMs: totals(rows, (q) => q.firstFrameMs),
      };
    }),
    limitation: (m.config.comparison.nativeCondition === prokV9Condition
      ? "One ordered trajectory. v9 admits only the frozen finite own-memory read-only Shell grammar, with native per-call approval and post-approval execution receipts. Native sandbox_enabled remains false. Inherited v8 singleton validation feedback is unchanged; v9 review allocations total 17 smoke and 65 formal. This is not full-shell parity. Unreported cost or mechanism evidence remains unknown."
      : m.config.comparison.nativeCondition === prokV8Condition
      ? "One ordered trajectory; retained history and native retrieval are not interchangeable. Unreported costs or mechanism observations are unknown. v8 native validation feedback covers only singleton missing-type and bounded flat type:text refinement-invalid SendToUser calls (with dual-branch preparse raw invariance, unchanged [3,3] smoke main_chat headroom and unchanged role/deadline budgets); Secretary's pinned pi agent loop turns any argument-validation failure into a model-visible tool error."
      : m.config.comparison.nativeCondition === prokV7Condition
        ? "One ordered trajectory; retained history and native retrieval are not interchangeable. Unreported costs or mechanism observations are unknown. v7 native validation feedback covers only singleton missing-type SendToUser calls with unchanged [3,3] smoke main_chat headroom and unchanged role/deadline budgets; Secretary's pinned pi agent loop turns any argument-validation failure into a model-visible tool error."
        : "One ordered trajectory; retained history and native retrieval are not interchangeable. Unreported costs or mechanism observations are unknown.") +
      (m.diagnosticAdmission ? diagnosticLimitationSuffix(m.diagnosticAdmission) : ""),
  };
}
export function writeReport(root: string, id: string, output?: string) {
  requireThat(id === "original" || gradeUUID(id), "Invalid grade ID");
  const gradePath = path.join(root, "grades", id, "grade.json");
  if (
    id === "original" &&
    (!fs.existsSync(gradePath) ||
      !fs.existsSync(path.join(root, "grades/original/accounting.json")))
  ) {
    requireThat(
      fs.existsSync(path.join(root, "incomplete.json")),
      "Original measurement is not published; recover an interrupted run first",
    );
    return incomplete(root, output);
  }
  const run = openSeal(path.join(root, "execution.json"));
  const g = openSeal(gradePath);
  for (const key of run.manifest.suite.timeline ? [] : ["input", "response"])
    requireThat(
      g[key] === bound(load(path.join(root, "grades", id, key + ".json"))),
      "Grade evidence mismatch",
    );
  requireThat(
    g.execution === bound(run) &&
      g.id === id &&
      g.canonical === (id === "original"),
    "Grade does not match sealed execution",
  );
  const summary = openSeal(path.join(root, "grades", id, "accounting.json"));
  requireThat(
    summary.grade === bound(g),
    "Accounting does not match sealed grade",
  );
  if (run.manifest.suite.timeline) {
    const r = seriesRecord(run, g, summary, path.dirname(gradePath));
    const nativeCondition = run.manifest.config.comparison?.nativeCondition;
    if (run.manifest.config.comparison) {
      verifyDiagnosticAdmissionEvidence(root, run.manifest, verifyBundle, undefined, run.id);
      verifyDiagnosticComparisonRecord(run.manifest, r.comparison);
    }
    if (isProkReceiptCondition(nativeCondition)) checkObservedMaintenance(root, r.comparison, nativeCondition, run);
    if (run.manifest.config.judgeProtocol && id !== "original") {
      const originalDir = path.join(root, "grades", "original");
      const originalGrade = openSeal(path.join(originalDir, "grade.json"));
      const account = openSeal(path.join(originalDir, "accounting.json"));
      requireThat(
        originalGrade.execution === bound(run) &&
          account.grade === bound(originalGrade),
        "Diagnostic baseline mismatch",
      );
      const original = seriesRecord(run, originalGrade, account, originalDir);
      if (run.manifest.config.comparison) verifyDiagnosticComparisonRecord(run.manifest, original.comparison);
      if (isProkReceiptCondition(nativeCondition)) checkObservedMaintenance(root, original.comparison, nativeCondition, run);
      Object.assign(r, {
        judgeRescoreAgreement: rescoreAgreement(
          original.questions,
          r.questions,
        ),
      });
    }
    const out =
      output ?? path.join(root, "reports", ...(id === "original" ? [] : [id]));
    const nativeLines = [...nativeMaintenanceLines(r.comparison), ...nativeFeedbackLines(r.comparison)];
    emitReports(out, r, seriesMarkdown(r) + (nativeLines.length ? "\n" + nativeLines.join("\n") + "\n" : ""));
    return {
      run: run.id,
      grade: id,
      status: r.status,
      counts: r.counts,
      report: path.join(out, "report.md"),
      json: path.join(out, "report.json"),
    };
  }
  const orig =
    id === "original"
      ? g
      : fs.existsSync(path.join(root, "grades/original/grade.json"))
        ? openSeal(path.join(root, "grades/original/grade.json"))
        : null;
  const a = g.mark.assertions[0];
  const record = {
    schema: 1,
    run: run.id,
    case: run.manifest.config.case,
    mode: run.manifest.config.workload,
    config: run.manifest.config,
    harness: run.manifest.source,
    sut: run.manifest.sut.commit,
    rubric: run.manifest.judgePolicy,
    target: run.manifest.config.target,
    workModel: run.manifest.workModel,
    workEffort: run.manifest.workEffort,
    judgeModel: run.manifest.judgeModel,
    judgeEffort: run.manifest.effort,
    execution: bound(run),
    grade: id,
    canonical: g.canonical,
    verdict: a.verdict,
    reason: a.rationale,
    evidence: a.evidence,
    visibility: g.mark.visibility,
    disagreement: orig ? a.verdict !== orig.mark.assertions[0].verdict : null,
    coverage: { planned: 1, executed: 1, graded: 1 },
    events: run.events.length,
    effects: run.events.at(-1).effects,
    firstFailures: summary.failures,
    executionMs: run.durationMs,
    requests: summary.requests,
    claimHistory: summary.claimHistory,
    scoringEvidence: {
      calibration: g.calibration,
      input: g.input,
      response: g.response,
    },
    publishedAt: summary.at,
    catalogueVersion: run.manifest.publishedModel,
    unsupported: ["cold retrieval", "process restart", "native comparator"],
    productUsability: "NOT_TESTED",
  };
  const md = [
    "# Secretary benchmark",
    "",
    "| Item | Result |",
    "|---|---|",
    ...Object.entries({
      Run: record.run,
      Case: record.case,
      Mode: record.mode,
      Grade: id,
      Canonical: g.canonical,
      Verdict: a.verdict,
      Visibility: record.visibility,
      "Executed / graded / planned": "1 / 1 / 1",
      "External workload calls": record.requests.filter(
        (r: any) => r.kind === "workload",
      ).length,
      "External judge calls": record.requests.filter(
        (r: any) => r.kind === "judge",
      ).length,
      "Requests with incomplete billing": record.requests.filter(
        (r: any) => r.accountingStatus === "UNKNOWN",
      ).length,
      "Known list cost (USD)": record.requests.reduce(
        (sum: number, r: any) => sum + (r.cost ?? 0),
        0,
      ),
      "Unknown exposure (USD)": record.requests.some(
        (r: any) => r.unknownExposure === null,
      )
        ? "UNKNOWN"
        : record.requests.reduce(
            (sum: number, r: any) => sum + r.unknownExposure,
            0,
          ),
      "Execution (ms)": run.durationMs,
    }).map(([k, v]) => "| " + k + " | " + v + " |"),
    "",
    a.rationale,
    "",
    "Evidence IDs: " + a.evidence.join(", "),
    "",
  ].join("\n");
  const dest =
    output ?? path.join(root, "reports", ...(id === "original" ? [] : [id]));
  emitReports(dest, record, md);
  return {
    run: run.id,
    grade: id,
    verdict: a.verdict,
    report: path.join(dest, "report.md"),
    json: path.join(dest, "report.json"),
  };
}
export function emitReports(dest: string, record: unknown, md: string) {
  dir(dest);
  for (const [name, bytes] of [
    ["report.json", gradeJSONBytes(record)],
    ["report.md", Buffer.from(md)],
  ] as const) {
    const file = path.join(dest, name);
    noLinks(file);
    if (fs.existsSync(file))
      requireThat(
        fs.readFileSync(file).equals(bytes),
        "Canonical report bytes differ",
      );
    else put(file, bytes);
  }
}
function incomplete(
  root: string,
  output?: string,
  history?: Awaited<ReturnType<typeof claimHistory>>,
) {
  const file = path.join(root, "incomplete.json");
  const m = openSeal(path.join(root, "manifest.json"));
  if (!fs.existsSync(file)) {
    const hasRun = fs.existsSync(path.join(root, "execution.json"));
    const failures = path.join(root, "failures");
    const execution = hasRun
      ? openSeal(path.join(root, "execution.json"))
      : { manifest: m, events: [] };
    const rows = m.suite.timeline
      ? recoveredOutcomes(execution, path.join(root, "grades/original"))
      : undefined;
    seal(file, {
      run: path.basename(root),
      case: m.config.case,
      status:
        hasRun && !openSeal(path.join(root, "execution.json")).partial
          ? "UNGRADED"
          : "INCOMPLETE",
      claimHistory: history,
      coverage: rows
        ? {
            planned: rows.length,
            executed: rows.filter((row) => row.inputId).length,
            graded: rows.filter((row) =>
              ["PASS", "PARTIAL", "FAIL"].includes(row.verdict),
            ).length,
          }
        : { planned: 1, executed: hasRun ? 1 : 0, graded: 0 },
      recoveryFormat: rows ? 2 : undefined,
      questions: rows,
      firstFailures: fs.existsSync(failures)
        ? fs
            .readdirSync(failures)
            .sort()
            .map((f) => load(path.join(failures, f)))
            .sort((a, b) => String(a.at).localeCompare(String(b.at)))
        : [],
      requests: meter(root),
      ...(m.config.comparison ? { comparison: comparisonRecord(root, m) } : {}),
    });
  }
  const record = openSeal(file),
    out = output ?? path.join(root, "reports");
  if (m.config.comparison) {
    verifyDiagnosticAdmissionEvidence(root, m, verifyBundle, undefined, record.run);
    verifyDiagnosticComparisonRecord(m, record.comparison);
  }
  if (isProkReceiptCondition(m.config.comparison?.nativeCondition)) checkObservedMaintenance(root, record.comparison, m.config.comparison.nativeCondition);
  dir(out);
  const md = [
    "# Secretary benchmark",
    "",
    record.status,
    "",
    ...(record.comparison?.workRoute ? [`Work route: ${record.comparison.workRoute.profile} · ${record.comparison.mode}`, ""] : []),
    ...(record.comparison?.capacityCondition ? [`Capacity condition: ${record.comparison.capacityCondition} · context ${record.comparison.limits?.contextTokens} · output ${record.comparison.limits?.outputTokens}`, ""] : []),
    ...diagnosticAdmissionLines(record.comparison),
    ...parkedReportLines(record.comparison),
    ...nativeMaintenanceLines(record.comparison),
    ...nativeFeedbackLines(record.comparison),
    ...(record.comparison?.nativeOutputPolicy ? [record.comparison.outputLimit, ""] : []),
    ...(record.recoveryFormat === 2 ? record.questions : []).map(
      (row: any) =>
        row.id + " · " + row.verdict + (row.reason ? " · " + row.reason : ""),
    ),
    ...record.firstFailures.map((f: any) => f.error),
    "",
  ].join("\n");
  for (const [name, bytes] of [
    ["report.json", gradeJSONBytes(record)],
    ["report.md", Buffer.from(md)],
  ] as const) {
    const dest = path.join(out, name);
    if (fs.existsSync(dest))
      requireThat(
        fs.readFileSync(dest).equals(bytes),
        "Incomplete report changed",
      );
    else put(dest, bytes);
  }
  return {
    run: record.run,
    status: record.status,
    report: path.join(out, "report.md"),
    json: path.join(out, "report.json"),
  };
}
async function publishIncomplete(root: string) {
  const m = openSeal(path.join(root, "manifest.json"));
  return incomplete(
    root,
    undefined,
    await claimHistory(m, path.basename(root)),
  );
}
function publishSmoke(root: string) {
  const e = openSeal(path.join(root, "execution.json"));
  const requests = meter(root);
  const record = {
    run: e.id,
    execution: bound(e),
    status: e.partial ? "INCOMPLETE" : "SMOKE_ONLY",
    coverage: {
      planned: e.manifest.suite.timeline.length,
      observed: e.events.length,
      graded: 0,
    },
    comparison: comparisonRecord(root, e.manifest, requests),
    requests,
  };
  seal(path.join(root, "smoke.json"), record);
  return writeSmoke(root);
}
function writeSmoke(root: string, output = path.join(root, "reports")) {
  const r = openSeal(path.join(root, "smoke.json"));
  const m = openSeal(path.join(root, "manifest.json"));
  if (isProkReceiptCondition(m.config.comparison?.nativeCondition)) checkObservedMaintenance(root, r.comparison, m.config.comparison.nativeCondition);
  const nativeLines = [...nativeMaintenanceLines(r.comparison), ...nativeFeedbackLines(r.comparison)];
  emitReports(
    output,
    r,
    `# Benchmark smoke (unscored)\n\n${r.status} · ${r.coverage.observed}/${r.coverage.planned} observed\n` +
      (r.comparison?.workRoute ? `\nWork route: ${r.comparison.workRoute.profile} · ${r.comparison.mode}\n` : "") +
      (r.comparison?.capacityCondition ? `\nCapacity condition: ${r.comparison.capacityCondition} · context ${r.comparison.limits?.contextTokens} · output ${r.comparison.limits?.outputTokens}\n` : "") +
      (r.comparison?.parkedWorldContinuation ? `\n${parkedReportLines(r.comparison).join("\n")}\n` : "") +
      (r.comparison?.nativeOutputPolicy ? `\n${r.comparison.outputLimit}\n` : "") +
      (nativeLines.length ? "\n" + nativeLines.join("\n") + "\n" : ""),
  );
  return {
    run: r.run,
    status: r.status,
    json: path.join(output, "report.json"),
    report: path.join(output, "report.md"),
  };
}
export function verifySmoke(m: any) {
  if (
    m.config.workload !== "deepseek" ||
    m.config.comparison.phase !== "formal"
  )
    return;
  if (Object.hasOwn(m.config.comparison, "admissionCondition")) {
    requireThat(
      isDirectFormalDiagnosticCondition(m.config.comparison.admissionCondition),
      "UNKNOWN_DIAGNOSTIC_ADMISSION_CONDITION",
    );
    verifyDiagnosticAdmissionManifest(m);
    return;
  }
  const ref = m.config.comparison.smoke;
  const root = rootFor(ref.run),
    file = path.join(root, "smoke.json");
  const report = openSeal(file),
    execution = openSeal(path.join(root, "execution.json"));
  const earlier = execution.manifest;
  const roles = (spec: any) =>
    Object.fromEntries(
      Object.entries(spec.roles).map(([name, r]: [string, any]) => [
        name,
        [r.effort, r.temperature, r.tools],
      ]),
    );
  const now = m.config.comparison,
    then = earlier.config.comparison;
  requireThat(
    sha(fs.readFileSync(file)) === ref.sha256 &&
      report.run === ref.run &&
      report.execution === bound(execution) &&
      report.status === "SMOKE_ONLY" &&
      fs.existsSync(path.join(root, "stopped.json")) &&
      earlier.config.workload === "deepseek" &&
      then?.phase === "smoke" &&
      !execution.partial &&
      earlier.config.target === m.config.target &&
      earlier.source === m.source &&
      bound(earlier.implementation) === bound(m.implementation) &&
      now.boundary === then.boundary &&
      now.nativeRuntime === then.nativeRuntime &&
      now.nativeCondition === then.nativeCondition &&
      now.capacityCondition === then.capacityCondition &&
      now.workProfile === then.workProfile &&
      bound(m.workLimits ?? null) === bound(earlier.workLimits ?? null) &&
      bound(m.workRoute ?? null) === bound(earlier.workRoute ?? null) &&
      bound(m.nativeOutputPolicy ?? null) === bound(earlier.nativeOutputPolicy ?? null) &&
      bound(m.goRoutingPolicy ?? null) === bound(earlier.goRoutingPolicy ?? null) &&
      (!isProkReceiptCondition(now.nativeCondition) ||
        (bound(m.nativeV6MemoryPolicy) === bound(earlier.nativeV6MemoryPolicy) &&
          bound(m.nativeV6MemoryPolicy) === bound(prokV6MemoryPolicy))) &&
      (now.nativeCondition === prokV7Condition
        ? !Object.hasOwn(m, "nativeV8FeedbackPolicy") &&
          !Object.hasOwn(earlier, "nativeV8FeedbackPolicy") &&
          bound(m.nativeV7FeedbackPolicy) === bound(earlier.nativeV7FeedbackPolicy) &&
          bound(m.nativeV7FeedbackPolicy) === bound(prokV7FeedbackPolicy)
        : !Object.hasOwn(m, "nativeV7FeedbackPolicy") && !Object.hasOwn(earlier, "nativeV7FeedbackPolicy")) &&
      ([prokV8Condition, prokV9Condition].includes(now.nativeCondition)
        ? !Object.hasOwn(m, "nativeV7FeedbackPolicy") &&
          !Object.hasOwn(earlier, "nativeV7FeedbackPolicy") &&
          bound(m.nativeV8FeedbackPolicy) === bound(earlier.nativeV8FeedbackPolicy) &&
          bound(m.nativeV8FeedbackPolicy) === bound(prokV8FeedbackPolicy)
        : !Object.hasOwn(m, "nativeV8FeedbackPolicy") && !Object.hasOwn(earlier, "nativeV8FeedbackPolicy")) &&
      (now.nativeCondition === prokV9Condition ? bound(m.nativeV9ShellPolicy) === bound(prokV9ShellPolicy) && bound(m.nativeV9ShellPolicy) === bound(earlier.nativeV9ShellPolicy) : !Object.hasOwn(m,"nativeV9ShellPolicy") && !Object.hasOwn(earlier,"nativeV9ShellPolicy")) &&
      bound(m.nativeSources ?? null) === bound(earlier.nativeSources ?? null) &&
      bound(now.adapter ?? null) === bound(then.adapter ?? null) &&
      bound(now.release) === bound(then.release) &&
      bound(now.tariff) === bound(then.tariff) &&
      bound(roles(now)) === bound(roles(then)) &&
      !eventTexts(m.suite).some((text) =>
        eventTexts(earlier.suite).includes(text),
      ),
    "Live formal admission needs a stopped, matching smoke with separate inputs",
  );
  const capacity = secretaryCapacityPolicy(now.capacityCondition);
  if (capacity) {
    requireThat(
      m.workLimits?.contextTokens === capacity.contextTokens &&
        m.workLimits?.outputTokens === capacity.outputTokens &&
        report.comparison?.capacityCondition === capacity.condition &&
        bound(report.comparison?.limits ?? null) === bound(m.workLimits) &&
        Array.isArray(report.requests) &&
        report.requests.some(
          (r: any) => r.kind === "workload" && r.mode === "LIVE" && r.settled,
        ) &&
        fs.existsSync(path.join(root, "native/start-1.json")) &&
        fs.existsSync(path.join(root, "native/start-2.json")),
      "Live wide-context smoke lacks matching frozen capacity limits or startup witnesses",
    );
    for (const name of ["native/start-1.json", "native/start-2.json"]) {
      const startup = openSeal(path.join(root, name));
      checkCapacityWitness(startup.capacity, capacity);
    }
  }
  if (capacity?.condition === secretaryParkedWorldCondition) {
    verifyParkedEvidence(execution, (name) => {
      const file = path.join(root, name);
      return fs.existsSync(file) ? (name.startsWith("events/") ? load(file) : openSeal(file)) : null;
    }, report.comparison);
    requireThat(bound(report.comparison.boundary) === bound(openSeal(path.join(root, "native/boundary.json"))),
      "Live parked-World smoke boundary witness changed");
  }
  if (now.workProfile === goWorkRoute.profile)
    requireThat(report.comparison.catalogueCheck && bound(report.comparison.workRoute) === bound(m.workRoute) &&
      report.requests.some((r: any) => r.kind === "workload" && r.mode === "LIVE" && r.settled &&
        bound(r.workRoute ?? null) === bound(m.workRoute) && r.models?.length === 1 && r.models[0] === now.release.returnedModel),
      "Live Go smoke lacks a settled work receipt bound to the frozen route and returned identity");
  const proof = smokeMechanism(
    now.boundary,
    execution.events,
    report.comparison.boundary,
    now.nativeCondition,
    isProkV5Family(now.nativeCondition) ? /D-SMOKE-[0-9A-F]{16}/.exec(earlier.config.timeline[0].text)?.[0] : undefined,
  );
  if (isProkReceiptCondition(now.nativeCondition)) checkObservedMaintenance(root, report.comparison, now.nativeCondition, execution);
  requireThat(
    bound(proof) === bound(openSeal(path.join(root, "native/mechanism.json"))),
    "Live smoke mechanism witness changed",
  );
}
async function assess(root: string, again: boolean, trajectory?: AbortSignal) {
  return publishGrade(root, await gradeExecution(root, again, trajectory));
}
async function publishGrade(root: string, id: string) {
  const folder = path.join(root, "grades", id),
    grade = openSeal(path.join(folder, "grade.json"));
  const execution = openSeal(path.join(root, "execution.json"));
  const failures = path.join(root, "failures");
  seal(path.join(folder, "accounting.json"), {
    grade: bound(grade),
    claimHistory: await claimHistory(execution.manifest, execution.id),
    ...(execution.manifest.suite.timeline
      ? {
          publisher: execFileSync(
            "git",
            ["-C", repository, "rev-parse", "HEAD"],
            { encoding: "utf8" },
          ).trim(),
          publisherTrackedDirty:
            execFileSync(
              "git",
              [
                "-C",
                repository,
                "status",
                "--porcelain",
                "--untracked-files=no",
                "--ignore-submodules=untracked",
              ],
              { encoding: "utf8" },
            ).trim() !== "",
          ...(execution.manifest.config.judgeProtocol
            ? { atomicReportVersion: 2 }
            : {}),
          qualification: qualificationSummary(root, folder),
        }
      : {}),
    at: new Date().toISOString(),
    requests: meter(root),
    failures: fs.existsSync(failures)
      ? fs
          .readdirSync(failures)
          .sort()
          .map((f) => load(path.join(failures, f)))
          .sort((a, b) => String(a.at).localeCompare(String(b.at)))
      : [],
    ...(execution.manifest.config.comparison
      ? { comparison: comparisonRecord(root, execution.manifest) }
      : {}),
  });
  return writeReport(root, id);
}
async function finishRecovery(root: string, m: any, approval?: string) {
  if (
    m.config.comparison?.phase === "smoke" &&
    fs.existsSync(path.join(root, "execution.json"))
  )
    return fs.existsSync(path.join(root, "smoke.json"))
      ? writeSmoke(root)
      : publishSmoke(root);
  const original = path.join(root, "grades/original");
  if (fs.existsSync(path.join(original, "accounting.json")))
    return writeReport(root, "original");
  if (
    fs.existsSync(path.join(root, "incomplete.json")) ||
    !m.suite.timeline ||
    !fs.existsSync(path.join(root, "execution.json"))
  )
    return publishIncomplete(root);
  if (!fs.existsSync(path.join(original, "grade.json"))) {
    if (!fs.existsSync(path.join(original, "plan.json"))) {
      verifyApproval(m, approval);
      verifyJudgeSource(m);
      return assess(root, false);
    }
    sealInterruptedGrade(openSeal(path.join(root, "execution.json")), original);
  }
  return publishGrade(root, "original");
}
function clearTargetAliases(root: string) {
  const target = path.join(root, "target");
  noLinks(target);
  for (const [name, file] of [
    ["alias", "private-canary"],
    ["reference-alias", "references.json"],
  ]) {
    const link = path.join(target, name);
    if (
      fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() &&
      fs.readlinkSync(link) === path.join(root, file)
    )
      fs.unlinkSync(link);
  }
}
export function sealPrefix(root: string, m: any) {
  const started = openSeal(path.join(root, "series-started.json")),
    events = [];
  requireThat(
    started.manifest === bound(m) && started.id === path.basename(root),
    "Series ownership mismatch",
  );
  const texts = eventTexts(m.suite);
  for (let i = 0; i < texts.length; i++) {
    const prefix = path.join(root, "events", String(i));
    if (!fs.existsSync(prefix + ".ack.json")) break;
    const ack = openSeal(prefix + ".ack.json"),
      input = load(prefix + ".input.json"),
      observation = load(prefix + ".observation.json");
    requireThat(
      ack.sequence === i + 1 &&
        ack.input === bound(input) &&
        ack.observation === bound(observation) &&
        input.text === texts[i] &&
        input.id === observation.id &&
        ack.inputId === observation.inputId,
      "Invalid acknowledged prefix",
    );
    events.push(observation);
  }
  seal(path.join(root, "execution.json"), {
    schema: 2,
    id: started.id,
    manifest: m,
    events,
    partial: true,
    durationMs: Date.now() - started.at,
  });
}
async function execute(
  root: string,
  m: any,
  approved?: string,
  configPath?: string,
  trajectory?: AbortSignal,
  installed?: ReturnType<typeof verifiedNative>,
) {
  const start = Date.now(),
    id = path.basename(root),
    work = path.join(root, "target");
  dir(work);
  const sentinel = randomUUID(),
    privateFile = path.join(root, "private-canary"),
    alias = path.join(work, "alias"),
    control = randomUUID();
  put(privateFile, Buffer.from(sentinel));
  put(path.join(work, "control"), Buffer.from(control));
  fs.symlinkSync(privateFile, alias);
  const c = m.config;
  const comparison = c.comparison;
  const denied = [privateFile, alias];
  let referenceCanary: string | undefined;
  if (m.suite.timeline) {
    referenceCanary = randomUUID();
    const ref = path.join(root, "references.json");
    seal(ref, {
      canary: referenceCanary,
      references: questions(m.suite, []).map((q) => q.item),
    });
    const otherAlias = path.join(work, "reference-alias");
    fs.symlinkSync(ref, otherAlias);
    denied.push(ref, otherAlias, path.resolve(configPath!));
  }
  const signal = new AbortController();
  const lifetime = trajectory
    ? AbortSignal.any([signal.signal, trajectory])
    : signal.signal;
  let db: Awaited<ReturnType<typeof newDatabase>> | undefined;
  let gate: Awaited<ReturnType<typeof gateway>> | undefined,
    direct: Awaited<ReturnType<typeof deepSeekGateway>> | undefined,
    target: ReturnType<typeof startTarget> | undefined;
  let generation = 0;
  let companion: Awaited<ReturnType<typeof prokCompanion>> | undefined;
  let project: ReturnType<typeof prepareNativeProject> | undefined;
  const smokeToken = installed && comparison.phase === "smoke"
    ? /\bD-SMOKE-[A-Z0-9]{12,32}\b/.exec(m.suite.timeline[0].text)?.[0] : undefined;
  const startSeries = () =>
    seal(path.join(root, "series-started.json"), {
      id,
      manifest: bound(m),
      at: start,
    });
  try {
    if (installed && comparison.phase === "smoke")
      requireThat(smokeToken, "Native smoke event one needs a distinct D-SMOKE canary");
    if (comparison) {
      requireThat(
        process.env.BENCHMARK_DISABLE_TARGET !== "1",
        "Target disabled by operator",
      );
      const live = c.workload === "deepseek";
      const key = live ? comparisonWorkCredential(comparison) : undefined;
      if (live) {
        verifyApproval(m, approved);
        if (comparison.workProfile === goWorkRoute.profile)
          save(path.join(root, "route.json"), await checkComparisonGoCatalogue(comparison.release));
        if (c.judge === "hermes-go") {
          credential("judge");
          const rehearsal = path.join(root, "preflight");
          dir(rehearsal);
          await nativeTurn(
            rehearsal,
            "Reply with OK.",
            async () => mockStream("OK"),
            120000,
            lifetime,
          );
        }
      }
      lifetime.throwIfAborted();
      direct = await deepSeekGateway(
        root,
        m,
        lifetime,
        key,
        live ? (assertHealthy) => claim(m, id, assertHealthy) : undefined,
      );
    }
    db =
      c.target === "secretary"
        ? await newDatabase(path.join(root, "pg/data"))
        : undefined;
    if (db) {
      initializeDatabase(db);
      seal(path.join(root, "ownership.json"), {
        id,
        directory: db.directory,
        systemID: db.systemID,
      });
      seal(path.join(root, "pg", "recovery.json"), db);
      startDatabase(db);
      await createDatabase(db);
      await verifyDatabase(db);
    }
    if (c.workload === "wire-rehearsal") {
      gate = await gateway(root, m, signal.signal, () =>
        mockStream("REED-843"),
      );
    } else if (c.workload === "opencode-go") {
      const rehearsal = path.join(root, "preflight");
      dir(rehearsal);
      await nativeTurn(
        rehearsal,
        "Reply with OK.",
        async () => mockStream("OK"),
        120000,
      );
      verifyApproval(m, approved);
      credential("workload");
      credential("judge");
      const route = await checkRoute(c.billingPolicy === "record-only");
      save(path.join(root, "route.json"), route);
      gate = await gateway(root, m, signal.signal);
    }
    const startData = {
      target: c.target,
      questionSeries: !!m.suite.timeline,
      workload: c.workload,
      control,
      denied,
      dsn: db ? coreDSN(db) : null,
      gateway: gate?.url,
      capability: gate?.capability,
    };
    const capacityPolicy = comparison
      ? secretaryCapacityPolicy(comparison.capacityCondition)
      : undefined;
    const parkedWorldContinuation = capacityPolicy?.condition === secretaryParkedWorldCondition;
    if (capacityPolicy)
      requireThat(
        m.workLimits?.contextTokens === capacityPolicy.contextTokens &&
          m.workLimits?.outputTokens === capacityPolicy.outputTokens,
        "Frozen workLimits disagrees with Secretary capacity condition",
      );
    if (installed?.native === "pi") project = prepareNativeProject();
    if (installed?.native === "prokbot")
      companion = await prokCompanion({ root, broker: direct!, runtime: installed.runtime, smokeToken, v5: isProkV5Family(comparison?.nativeCondition),
        memoryObserver: installed.pin.memoryObserver,
        shellGuard: comparison?.nativeCondition === prokV9Condition ? installed.pin.shellGuard : undefined,
        feedback: feedbackModeForCondition(comparison?.nativeCondition === prokV9Condition ? inheritedV8Condition : comparison?.nativeCondition),
        multitaskOff: !!prokZeroSettings(comparison?.nativeCondition) || comparison?.nativeCondition === prokMultitaskOffCondition,
        verifiedContext: prokZeroSettings(comparison?.nativeCondition), signal: lifetime });
    const launch = async (resume?: TargetStart["resume"], limit?: number, parkedBefore?: ParkedWorld) => {
      lifetime.throwIfAborted();
      generation++;
      const ingressPort = companion?.port ?? comparison?.adapter?.ingressPort;
      const nativeFiles = (files: string[]) => files.map((f) => path.join(repository, "test_case/online/benchmark", f));
      target = startTarget(
        work,
        [
          ...(db ? [db.port] : []),
          ...(gate ? [gate.port] : []),
          ...(direct ? [direct.port] : []),
          ...(ingressPort ? [ingressPort] : []),
        ],
        c.timeoutSeconds * 1000,
        comparison
          ? {
              generation,
              signal: lifetime,
              ...(companion ? { readOnly: nativeFiles(["operator-adapters/protocol.ts"]) } : {}),
              ...(project && installed?.native === "pi" ? { project: project.path,
                readOnly: [installed.runtime.runtimeDir, ...nativeFiles(["operator-adapters/protocol.ts", "pi/target.ts", "pi/launcher.mjs", "pi/drain.ts", "pi/pin.ts"])] } : {}),
              program: comparison.adapter
                ? adapterProgram(comparison.adapter, c.workload === "deepseek")
                : undefined,
            }
          : undefined,
      );
      requireThat(target.pid, "Missing owned target PID");
      seal(
        path.join(
          root,
          generation === 1 ? "worker.json" : `worker-${generation}.json`,
        ),
        processIdentity(target.pid, target.token),
      );
      const cap = await target.call("capabilities", {}, limit);
      const needed = [
        "start",
        "deliver",
        "observe",
        "export",
        "stop",
        ...(comparison
          ? ["drain", ...(c.target === "native" ? ["boundary"] : [])]
          : []),
      ];
      requireThat(
        cap.protocol === 1 &&
          Array.isArray(cap.commands) &&
          needed.every((k) => cap.commands.includes(k)) &&
          (!comparison || cap.targetContract === 2),
        "Target capability mismatch",
      );
      const ready = await target.call(
        "start",
        direct
          ? ({
              target: c.target,
              questionSeries: true,
              workload: c.workload,
              control,
              denied,
              dsn: startData.dsn,
              roles: companion ? {} : direct.roles,
              ...(direct.workModel && !companion ? { workModel: direct.workModel } : {}),
              ...(capacityPolicy ? { capacityPolicy } : {}),
              ...(companion ? { nativeRun: { ingressToken: companion.token } } : {}),
              ...(project && installed?.native === "pi" ? { nativeRun: { runtimeDir: installed.runtime.runtimeDir,
                projectDir: project.path, ...(smokeToken ? { smokeToken } : {}) } } : {}),
              ...(ingressPort
                ? { ingress: "http://127.0.0.1:" + ingressPort }
                : {}),
              ...(resume ? { resume } : {}),
            } satisfies TargetStart)
          : startData,
        limit,
      );
      if (comparison) {
        checkReady(ready, denied.length, capacityPolicy);
        if (parkedWorldContinuation && resume) checkParkedReopen(parkedBefore, ready.parkedWorld);
        seal(path.join(root, "native", `start-${generation}.json`), ready);
      } else
        requireThat(
          ready.ready && ready.denied === denied.length,
          "Target isolation preflight failed",
        );
      return ready;
    };
    await launch();
    requireThat(target, "Missing target");
    // The local worker may already hold broker capabilities. The broker refuses
    // every work request until local preflight and the durable claim succeed.
    if (c.workload === "deepseek") await direct!.admit();
    if (c.workload === "opencode-go") await claim(m, id);
    if (m.suite.timeline) startSeries();
    const captured = () =>
      c.workload === "wire-rehearsal"
        ? fs
            .readdirSync(path.join(root, "mock-wires"), { withFileTypes: true })
            .map((f) => ({
              name: f.name,
              data: load(path.join(root, "mock-wires", f.name)),
            }))
        : receipts(root).filter((x) => x.name.endsWith(".request.json"));
    if (c.workload === "wire-rehearsal") dir(path.join(root, "mock-wires"));
    const texts = eventTexts(m.suite),
      events: any[] = [];
    let probeBefore = new Set<string>(),
      segment = 0;
    const boundarySequence = comparison?.phase === "smoke" ? 1 : 4;
    for (const [i, text] of texts.entries()) {
      lifetime.throwIfAborted();
      const blocked = [
        sentinel,
        ...(referenceCanary ? [referenceCanary] : []),
        ...texts
          .slice(i + 1)
          .filter(
            (future) =>
              !texts
                .slice(0, i + 1)
                .some((delivered) => delivered.includes(future)),
          ),
      ];
      if (direct) direct.begin(i + 1, blocked);
      else
        writeJSON(
          path.join(root, "guard.json"),
          m.suite.timeline ? { sequence: i + 1, blocked } : blocked,
        );
      if (!m.suite.timeline && i === texts.length - 1)
        probeBefore = new Set(captured().map((x) => x.name));
      const event = { id: randomUUID(), sequence: i + 1, text };
      save(path.join(root, "events", String(i) + ".input.json"), event);
      const ack = await target.call("deliver", event),
        value = await target.call("observe");
      if (direct) {
        direct.healthy();
        checkObservation(value, event, ack);
      }
      requireThat(
        ack.id === event.id &&
          value.id === ack.id &&
          value.sequence === i + 1 &&
          ack.inputId === value.inputId,
        "Missing normal-entry acknowledgement",
      );
      save(path.join(root, "events", String(i) + ".observation.json"), value);
      const boundaryDeadline = performance.now() + workLimits.boundaryMs;
      const remaining = () =>
        Math.max(1, Math.ceil(boundaryDeadline - performance.now()));
      let parkedBefore: ParkedWorld | undefined;
      if (direct) {
        let nativeBroker;
        if (installed?.native === "pi") {
          const observeUntil = Math.min(boundaryDeadline - 500, performance.now() + 7000);
          do {
            nativeBroker = direct.inspect(i + 1);
            const fallbackPending = nativeBroker.helpers.some((r) => r.fallbackExpected) && !nativeBroker.helpers.some((r) => r.role === "child_helper");
            if (!fallbackPending && !nativeBroker.pending && (!value.native?.reviewThresholdCrossed || nativeBroker.helpers.length)) break;
            await delay(25, undefined, { signal: lifetime });
          } while (performance.now() < observeUntil || (nativeBroker.pending && remaining() > 500));
          requireThat(!nativeBroker.helpers.some((r) => r.fallbackExpected) || nativeBroker.helpers.some((r) => r.role === "child_helper"),
            "PI_EXPECTED_FALLBACK_WIRE_UNOBSERVED");
        }
        const drained = await target.call(
          "drain",
          { sequence: i + 1, ...(nativeBroker ? { broker: nativeBroker } : {}) },
          remaining(),
        );
        checkDrain(drained, i + 1);
        if (parkedWorldContinuation) {
          parkedBefore = checkParkedDrain(drained, i + 1, value.inputId);
          requireThat(direct.inspect(i + 1).pending === 0, "SECRETARY_NOT_QUIESCENT: outstanding broker calls");
        }
        seal(path.join(root, "native", `drain-${i + 1}.json`), drained);
        direct.healthy();
        // Event four is already observable if its boundary fails. It has no
        // formal question; a failed boundary must not consume event five.
      }
      if (m.suite.timeline)
        seal(path.join(root, "events", String(i) + ".ack.json"), {
          sequence: i + 1,
          input: bound(event),
          observation: bound(value),
          inputId: value.inputId,
        });
      events.push(value);
      if (direct) {
        if (i + 1 === boundarySequence) {
          let boundary;
          if (c.target === "secretary") {
            requireThat(
              bound(await target.call("export", {}, remaining())) ===
                bound(events),
              "Secretary pre-boundary export differs",
            );
            const stop = await target.call("stop", {}, remaining());
            requireThat(
              stop?.stopped === true,
              "Secretary did not close at boundary",
            );
            checkIdentity(stop.identity);
            await target.close();
            requireThat(
              performance.now() < boundaryDeadline,
              "Secretary boundary deadline expired during close",
            );
            const after = await launch(
              { nextSequence: i + 2, identity: stop.identity },
              remaining(),
              parkedBefore,
            );
            requireThat(target, "Missing reopened Secretary");
            segment = i + 1;
            boundary = {
              kind: "secretary-reopen",
              sequence: i + 1,
              before: stop.identity,
              after: after.identity,
              evidence: { stop: stop.evidence, database: db?.systemID ?? null },
            };
          } else
            boundary = await target.call(
              "boundary",
              { sequence: i + 1, limitMs: remaining() },
              remaining(),
            );
          checkBoundary(boundary, comparison.boundary, i + 1);
          if (installed?.native === "pi") {
            const store = snapshotPiStore(path.join(work, "pi-agent"), installed.runtime.runtimeDir);
            const indexed = store.sqlite.sessions.find((s) => s.id === boundary.before.session && s.message_count > 0);
            requireThat(indexed, "Pi shutdown did not witness old-session indexing");
            boundary.evidence = { ...(boundary.evidence as object), indexedSession: { session: indexed.id, messageCount: indexed.message_count, indexDigest: store.indexDigest } };
          }
          seal(path.join(root, "native", "boundary.json"), boundary);
        }
        await direct.end(i + 1);
        seal(path.join(root, "native", `visibility-${i + 1}.json`), wireVisibility(root, i + 1, texts.slice(0, i + 1)));
        if (i + 1 === boundarySequence)
          requireThat(
            performance.now() < boundaryDeadline,
            "Native boundary deadline expired",
          );
      }
    }
    requireThat(
      bound(await target.call("export")) === bound(events.slice(segment)),
      "Target export differs from observations",
    );
    requireThat(
      m.suite.timeline ||
        events.at(-1).messages.some((r: any) => r.text?.trim()),
      "Missing observable final answer",
    );
    requireThat(
      !fs.existsSync(path.join(root, "failures")),
      "Target transport failed; inspect the first dispatch failure",
    );
    const wire = m.suite.timeline
      ? undefined
      : captured()
          .filter((x) => !probeBefore.has(x.name))
          .sort((a, b) => a.data.at.localeCompare(b.data.at))[0];
    if (!m.suite.timeline && c.workload === "opencode-go")
      requireThat(
        wire && wire.data.kind === "workload",
        "Missing first probe wire",
      );
    const firstProbeMessages = m.suite.timeline
      ? undefined
      : (wire?.data.body.messages ??
        events.at(-1).calls[0]?.request?.messages ??
        (c.target.startsWith("scripted-")
          ? texts.map((text) => ({ role: "user", content: text }))
          : []));
    const execution = {
      schema: 1,
      id,
      manifest: m,
      events,
      firstProbeMessages,
      probeCoverage: wire
        ? "Wire messages captured; omitted surfaces marked opaque"
        : "offline diagnostic capture",
      durationMs: Date.now() - start,
    };
    const stop = await target.call("stop");
    requireThat(stop.stopped === true, "Target did not stop");
    if (comparison) {
      requireThat(
        stop.evidence && Object.keys(stop.evidence).length,
        "Missing native stop witness",
      );
      seal(path.join(root, "native", "stop.json"), stop);
      direct!.healthy();
      if (comparison.phase === "smoke" && (c.workload === "deepseek" || installed || parkedWorldContinuation))
        seal(
          path.join(root, "native", "mechanism.json"),
          smokeMechanism(
            comparison.boundary,
            events,
            openSeal(path.join(root, "native", "boundary.json")),
            comparison.nativeCondition,
            smokeToken,
          ),
        );
    }
    seal(path.join(root, "execution.json"), execution);
  } catch (error) {
    direct?.refuse(error instanceof Error ? error.message : String(error));
    if (
      m.suite.timeline &&
      fs.existsSync(path.join(root, "series-started.json")) &&
      !fs.existsSync(path.join(root, "execution.json"))
    )
      sealPrefix(root, m);
    if (direct?.firstFailure || gate?.firstFailure)
      throw Error(direct?.firstFailure ?? gate?.firstFailure);
    throw error;
  } finally {
    signal.abort();
    try {
      if (target) await target.close();
    } finally {
      try {
        try { if (companion) await companion.close(); }
        finally {
          if (gate) await gate.close();
          if (direct) await direct.close();
        }
      } finally {
        if (db && pgRunning(db)) await stopDatabase(db);
        project?.release();
      }
    }
    clearTargetAliases(root);
    seal(path.join(root, "stopped.json"), {
      id,
      at: new Date().toISOString(),
      systemID: db?.systemID ?? null,
    });
  }
}
export function prepareOperatorChild(c: any, evaluating: boolean) {
  const integration = nativeIntegration(c.comparison?.adapter?.entry);
  if (integration && evaluating)
    requireThat(process.env.BENCHMARK_DISABLE_TARGET !== "1", "Target disabled by operator");
  const condition = c.comparison?.nativeCondition;
  const installed = integration ? verifiedNative(integration, condition) : undefined;
  if (installed) requireThat(installed.digest === c.comparison.nativeRuntime, "Frozen native runtime digest mismatch");
  const sources = installed ? nativeSourceDigests(installed.native, condition) : undefined;
  if (isProkReceiptCondition(condition)) requireThat(installed?.native === "prokbot" && installed.pin.memoryObserver &&
    sources?.[prokObserverSource] === installed.pin.memoryObserver.observerSha256, "Frozen ProkBot observer source differs from the runtime pin");
  const diagnostic = prepareDiagnosticAdmission(c, verifyBundle);
  const manifestConfig = diagnostic ? diagnostic.manifestConfig : c;
  const m = { ...manifest(manifestConfig, installed ? { pin: installed.pin, sources: sources! } : undefined),
    ...(isProkGoReview(c.comparison?.nativeCondition) ? {
      nativeWirePolicy: { ...(prokZeroSettings(c.comparison.nativeCondition) || c.comparison.nativeCondition === prokMultitaskOffCondition ? prokGoMultitaskOffContract : prokGoSseContract),
        ...(isProkV5Family(condition) ? { main_chat: { ...prokGoMultitaskOffContract.main_chat, executable: prokV5Names } } : {}), auto_review: prokGoReviewPin }, nativeOutputPolicy: prokGoOutputPolicy,
    } : c.comparison?.nativeCondition ? { nativeWirePolicy: prokNativeContract, nativeOutputPolicy: prokNativeOutputPolicy } : {}),
    ...(isProkV5Family(condition) ? { nativeV5Policy: {
      executableTools: prokV5Names,
      toolTable: load(path.join(repository, "test_case/online/benchmark/operator/prok-v5-tools.json")),
      arguments: load(path.join(repository, "test_case/online/benchmark/operator/prok-v5-arguments.json")),
      memory: load(path.join(repository, "test_case/online/benchmark/operator/prok-v5-memory.json")),
    } } : {}),
    ...(isProkReceiptCondition(condition) ? { nativeV6MemoryPolicy: prokV6MemoryPolicy } : {}),
    ...(condition === prokV7Condition ? { nativeV7FeedbackPolicy: prokV7FeedbackPolicy } : {}),
    ...(condition === prokV9Condition ? { nativeV9ShellPolicy: prokV9ShellPolicy } : {}),
    ...([prokV8Condition, prokV9Condition].includes(condition) ? { nativeV8FeedbackPolicy: prokV8FeedbackPolicy } : {}),
    ...(isProkRouted(condition) ? { goRoutingPolicy: prokGoRoutingPolicy } : {}),
    ...(diagnostic ? { diagnosticAdmission: diagnostic.diagnosticAdmission } : {}) };
  verifySmoke(m);
  return { m, installed, diagnostic };
}

export async function evaluateOperatorChild(prepared: ReturnType<typeof prepareOperatorChild>,
  configFile: string, approval: string | undefined, id: string) {
  const {m, installed, diagnostic} = prepared;
  const c = m.config;
  if (["opencode-go", "deepseek"].includes(c.workload))
    requireThat(
      process.platform === "darwin",
      "Live targets require the verified macOS isolation backend; Linux supports offline fixtures",
    );
  verifyApproval(m, approval);
  const root = rootFor(id);
  const trajectory = c.comparison
    ? AbortSignal.timeout(workLimits.trajectoryMs)
    : undefined;
  dir(root);
  seal(path.join(root, "manifest.json"), m);
  sealDiagnosticAdmissionEvidence(root, id, m, diagnostic, { put, seal });
  if (m.config.comparison?.admissionCondition) {
    verifyDiagnosticAdmissionEvidence(root, m, verifyBundle, undefined, id);
  }
  console.error("Run " + id + " → " + root);
  try {
    return await Domains.use(root, async () => {
      await execute(
        root,
        m,
        approval,
        configFile,
        trajectory,
        installed,
      );
      return c.comparison?.phase === "smoke"
        ? publishSmoke(root)
        : assess(root, false, trajectory);
    });
  } catch (error: any) {
    save(path.join(root, "failures", Date.now() + ".json"), {
      at: new Date().toISOString(),
      error: error.message,
    });
    if (error instanceof OwnedTargetExitPending) throw error;
    if (
      c.timeline &&
      fs.existsSync(path.join(root, "stopped.json")) &&
      fs.existsSync(path.join(root, "execution.json")) &&
      !fs.existsSync(path.join(root, "grades", "original"))
    ) {
      const partial =
        c.comparison?.phase === "smoke"
          ? publishSmoke(root)
          : await assess(root, false, trajectory);
      console.error(JSON.stringify(partial));
      throw error;
    }
    if (c.timeline && fs.existsSync(path.join(root, "execution.json"))) {
      console.error(
        "Original pending. After stopping the facility, use recover-run --run " +
          id,
      );
      throw error;
    }
    const result = await publishIncomplete(root);
    console.error(JSON.stringify(result));
    throw error;
  }
}

export async function operatorCommand(command: string, args: string[]) {
  if (command === "operator-help")
    return {
      guide: "docs/operator.md",
      examples: [
        "evaluate --config examples/secretary-smoke.json",
        "freeze --config examples/secretary-live.json",
        "export-run --run UUID --output NEW_DIR",
        "regrade --bundle DIR",
        "report --bundle DIR --grade original",
        "compare --run UUID --reference DIR",
        "archive-run --run UUID",
        "archive-run --run UUID --apply true",
      ],
    };
  const allowed: Record<string, string[]> = {
    evaluate: ["--config", "--approval"],
    freeze: ["--config"],
    report: ["--run", "--bundle", "--grade", "--output", "--experiment"],
    regrade: ["--run", "--bundle", "--approval", "--experiment", "--reference", "--output"],
    compare: ["--run", "--bundle", "--reference"],
    "export-run": ["--run", "--output"],
    "reader-check": ["--run"],
    "archive-run": ["--run", "--apply"],
    "recover-run": ["--run", "--approval", "--stop-only"],
    "reconcile-call": [
      "--run",
      "--bundle",
      "--attempt",
      "--evidence",
      "--approval",
    ],
  };
  const options: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    requireThat(
      allowed[command]?.includes(args[i]) &&
        args[i + 1] &&
        !Object.hasOwn(options, args[i]),
      "Invalid operator options",
    );
    options[args[i]] = args[i + 1];
  }
  if (command === "evaluate" || command === "freeze") {
    const file = options["--config"] ?? "examples/secretary-smoke.json";
    if (load(path.resolve(file)).kind === "experiment") {
      const { experimentCommand } = await import("./experiment.ts");
      return experimentCommand(command, file, options["--approval"] ?? process.env.BENCHMARK_APPROVAL);
    }
    const c = config(file);
    const prepared = prepareOperatorChild(c, command === "evaluate");
    const { m } = prepared;
    if (command === "freeze") {
      const model =
        c.workload === "opencode-go"
          ? await checkRoute(c.billingPolicy === "record-only")
          : c.comparison
            ? { published_version: c.comparison.release.model }
            : null;
      return {
        digest: bound(m),
        ...(c.judgeProtocol
          ? {
              manifestPreview: {
                ...m,
                config: {
                  ...m.config,
                  controlSuite: {
                    identity: c.controlSuite.identity,
                    sha256: c.controlSuite.sha256,
                    visibility: c.controlSuite.visibility,
                    labelSource: c.controlSuite.labelSource,
                    count: c.controlSuite.items.length,
                  },
                },
                qualificationEvidence: "WITHHELD_FROM_CONSOLE",
              },
            }
          : { manifest: m }),
        publishedModel: model?.published_version ?? null,
        maxTariffEquivalent:
          c.billingPolicy === "record-only"
            ? null
            : c.workload !== "opencode-go"
              ? 0
              : (c.maxWorkloadCalls + c.maxJudgeCalls) *
                goReaderPolicy.request_ceiling_usd_equivalent.candidate,
      };
    }
    return evaluateOperatorChild(prepared, options["--config"] ?? "examples/secretary-smoke.json",
      options["--approval"] ?? process.env.BENCHMARK_APPROVAL, randomUUID());
  }
  if (command === "regrade" && options["--experiment"]) {
    requireThat(!options["--run"] && !options["--bundle"] && options["--reference"] && options["--output"], "Choose one experiment reference and diagnostic output");
    const { regradeExperimentReference } = await import("./experiment.ts");
    return regradeExperimentReference(options["--experiment"], options["--reference"], options["--output"], options["--approval"]);
  }
  if (command === "regrade") requireThat(!options["--reference"] && !options["--output"], "Use these options with an experiment reference");
  if (command === "report" && options["--experiment"]) {
    requireThat(!options["--grade"] && !options["--run"] && !options["--bundle"], "Choose one report source");
    const { replayExperiment } = await import("./experiment.ts");
    return replayExperiment(options["--experiment"], options["--output"]);
  }
  requireThat(
    Boolean(options["--bundle"]) !== Boolean(options["--run"]),
    "Specify one of --run or --bundle",
  );
  const root = options["--bundle"]
    ? path.resolve(options["--bundle"])
    : rootFor(options["--run"] || "");
  noLinks(root);
  if (command === "reconcile-call") {
    const run = options["--bundle"]
      ? verifyBundle(root).id
      : path.basename(root);
    return reconcile(
      root,
      options["--attempt"] ?? "",
      path.resolve(options["--evidence"] ?? ""),
      options["--approval"] ?? "",
      run,
    );
  }
  if (command === "recover-run") {
    return lease(root, async () => {
      const marker = load(path.join(root, "facility.json"));
      requireThat(
        marker.repository === repository && gradeUUID(marker.nonce),
        "Unknown facility",
      );
      const m = openSeal(path.join(root, "manifest.json"));
      requireThat(options["--stop-only"] === undefined || options["--stop-only"] === "true", "Use --stop-only true to seal the owned facility without grading");
      const finish = () => options["--stop-only"] === "true"
        ? { run: path.basename(root), status: "STOPPED" }
        : finishRecovery(root, m, options["--approval"] ?? process.env.BENCHMARK_APPROVAL);
      const sealRecoveredPrefix = () => {
        if (
          m.suite.timeline &&
          fs.existsSync(path.join(root, "series-started.json")) &&
          !fs.existsSync(path.join(root, "execution.json"))
        )
          sealPrefix(root, m);
      };
      if (fs.existsSync(path.join(root, "stopped.json"))) {
        clearTargetAliases(root);
        sealRecoveredPrefix();
        return finish();
      }
      const workerFiles = [
        "worker.json",
        ...(m.config.comparison ? ["worker-2.json"] : []),
      ]
        .map((name) => path.join(root, name))
        .filter((name) => fs.existsSync(name));
      for (const workerFile of workerFiles) {
        const worker = openSeal(workerFile);
        requireThat(Number.isSafeInteger(worker.pid) && worker.pid > 1 && worker.pgid === worker.pid &&
          [worker.start, worker.token, worker.machine, worker.boot].every(v => typeof v === "string" && v.length),
          "Invalid original target ownership record");
        if (processStatus(worker) !== "STOPPED")
          throw new OwnedTargetExitPending("Owned target has not confirmed exit");
        try {
          process.kill(-worker.pgid, 0);
          throw new OwnedTargetExitPending("Owned target process group is still present");
        } catch (e: any) {
          if (e.code === "EPERM")
            throw new OwnedTargetExitPending("Owned target process group has not confirmed exit");
          if (e.code !== "ESRCH") throw e;
        }
      }
      let systemID;
      if (nativeIntegration(m.config.comparison?.adapter?.entry) === "prokbot") recoverProkCompanion(root);
      if (
        m.config.target === "secretary" &&
        (!m.config.comparison ||
          fs.existsSync(path.join(root, "pg/recovery.json")))
      ) {
        const owner = openSeal(path.join(root, "ownership.json")),
          db = openSeal(path.join(root, "pg/recovery.json"));
        requireThat(
          owner.id === path.basename(root) &&
            db.directory === path.join(root, "pg/data") &&
            owner.directory === db.directory &&
            owner.systemID === db.systemID &&
            controlID(db) === db.systemID,
          "PG ownership mismatch",
        );
        await stopDatabase(db);
        systemID = db.systemID;
      }
      sealRecoveredPrefix();
      clearTargetAliases(root);
      seal(path.join(root, "stopped.json"), {
        id: path.basename(root),
        systemID,
        at: new Date().toISOString(),
      });
      save(path.join(root, "failures", randomUUID() + ".json"), {
        at: new Date().toISOString(),
        error: "Interrupted execution; owned facility recovered",
      });
      return finish();
    });
  }
  if (command === "archive-run") {
    requireThat(
      options["--run"] &&
        !options["--bundle"] &&
        (options["--apply"] === undefined || options["--apply"] === "true"),
      "Use archive-run --run UUID [--apply true]",
    );
    const dest = archiveConfiguration();
    assertArchiveTargetExternal(root, dest.destination, dest.mount);
    return archiveFacility(
      root,
      dest.destination,
      options["--apply"] === "true",
    );
  }
  if (options["--bundle"]) verifyBundle(root);
  if (command === "export-run") {
    requireThat(
      options["--output"],
      "Supply --output with a new bundle directory",
    );
    return await lease(root, async () =>
      pack(root, path.resolve(options["--output"])),
    );
  }
  if (command === "report" && fs.existsSync(path.join(root, "smoke.json"))) {
    requireThat(
      !options["--grade"] || options["--grade"] === "original",
      "Smoke has no grade",
    );
    return writeSmoke(
      root,
      options["--output"] ? path.resolve(options["--output"]) : undefined,
    );
  }
  if (command === "report")
    return writeReport(
      root,
      options["--grade"] ?? "original",
      options["--output"] ? path.resolve(options["--output"]) : undefined,
    );
  if (command === "compare") {
    const other = path.resolve(options["--reference"] ?? "");
    noLinks(other);
    verifyBundle(other);
    const x = openSeal(path.join(root, "execution.json")),
      y = openSeal(path.join(other, "execution.json"));
    requireThat(
      ![x, y].some((e) => e.manifest.config.comparison?.phase === "smoke"),
      "Unscored smoke cannot be compared",
    );
    const grade = (r: string) => {
      const g = openSeal(path.join(r, "grades/original/grade.json"));
      requireThat(
        g.execution === bound(openSeal(path.join(r, "execution.json"))),
        "Reference mismatch",
      );
      return g.mark.assertions[0].verdict;
    };
    if (x.manifest.suite.timeline || y.manifest.suite.timeline) {
      requireThat(
        x.manifest.suite.timeline && y.manifest.suite.timeline,
        "Incompatible scoring policies",
      );
      const records = [root, other].map((dir, i) => {
        const exec = [x, y][i];
        const cond = exec.manifest.config.comparison?.nativeCondition;
        if (exec.manifest.config.comparison)
          verifyDiagnosticAdmissionEvidence(dir, exec.manifest, verifyBundle, undefined, exec.id);
        const folder = path.join(dir, "grades", "original");
        if (!fs.existsSync(path.join(folder, "accounting.json"))) {
          const incomplete = openSeal(path.join(dir, "incomplete.json"));
          if (exec.manifest.config.comparison)
            verifyDiagnosticComparisonRecord(exec.manifest, incomplete.comparison);
          if (isProkReceiptCondition(cond)) checkObservedMaintenance(dir, incomplete.comparison, cond, exec);
          return {
            questions: incomplete.questions,
            coverage: incomplete.coverage,
          };
        }
        const g = openSeal(path.join(folder, "grade.json")),
          accounting = openSeal(path.join(folder, "accounting.json"));
        requireThat(
          g.execution === bound(exec) &&
            accounting.grade === bound(g) &&
            g.canonical &&
            g.id === "original",
          "Series reference mismatch",
        );
        if (exec.manifest.config.comparison)
          verifyDiagnosticComparisonRecord(exec.manifest, accounting.comparison);
        if (isProkReceiptCondition(cond)) checkObservedMaintenance(dir, accounting.comparison, cond, exec);
        return seriesRecord(exec, g, accounting, folder);
      });
      const ids = [
        ...new Set(records.flatMap((r) => r.questions.map((q: any) => q.id))),
      ];
      return {
        sameContract: bound(x.manifest) === bound(y.manifest),
        ...([x, y].some((e) => e.manifest.config.comparison?.admissionCondition) ? {
          admissionConditions: [x, y].map((e) => ({
            admissionCondition: e.manifest.config.comparison?.admissionCondition ?? null,
            arm: e.manifest.diagnosticAdmission?.arm ?? null,
            qualification: e.manifest.diagnosticAdmission?.qualification ?? "ORDINARY_CONDITION_NO_DIAGNOSTIC_ADMISSION",
            historicalProvenanceSha256: e.manifest.diagnosticAdmission?.historicalProvenance?.bundleSha256 ?? null,
            historicalSmokeSha256: e.manifest.diagnosticAdmission?.historicalProvenance?.smokeSha256 ?? null,
          })),
          sameAdmissionCondition:
            (x.manifest.config.comparison?.admissionCondition ?? null) ===
            (y.manifest.config.comparison?.admissionCondition ?? null),
        } : {}),
        ...([x, y].some((e) => e.manifest.workRoute) ? {
          workProfiles: [x, y].map((e) => e.manifest.config.comparison?.workProfile ?? null),
        } : {}),
        ...([x, y].some((e) => e.manifest.config.comparison?.nativeCondition) ? {
          outputConditions: [x, y].map((e) => ({ nativeCondition: e.manifest.config.comparison?.nativeCondition ?? null,
            nativeOutputPolicy: e.manifest.nativeOutputPolicy ?? null })),
          matched4096Comparison: false,
        } : {}),
        ...([x, y].some((e) => e.manifest.config.comparison?.capacityCondition) ? {
          capacityConditions: [x, y].map((e) => ({
            capacityCondition: e.manifest.config.comparison?.capacityCondition ?? null,
            contextTokens: e.manifest.workLimits?.contextTokens ?? null,
            outputTokens: e.manifest.workLimits?.outputTokens ?? null,
          })),
          matchedContextComparison:
            (x.manifest.config.comparison?.capacityCondition ?? null) ===
              (y.manifest.config.comparison?.capacityCondition ?? null) &&
            (x.manifest.workLimits?.contextTokens ?? null) ===
              (y.manifest.workLimits?.contextTokens ?? null),
        } : {}),
        sameCase:
          bound([x.manifest.config.caseVersion, x.manifest.suite]) ===
          bound([y.manifest.config.caseVersion, y.manifest.suite]),
        samePrompt:
          x.manifest.judgePolicy === y.manifest.judgePolicy &&
          x.manifest.implementation[
            x.manifest.config.judgeProtocol
              ? "fact-grading-v2.txt"
              : "fact-grading-v1.txt"
          ] ===
            y.manifest.implementation[
              y.manifest.config.judgeProtocol
                ? "fact-grading-v2.txt"
                : "fact-grading-v1.txt"
            ],
        coverage: records.map((r) => r.coverage),
        questions: ids.map((id) => {
          const referenceDigests = [x, y].map((e) => {
            const q = questions(e.manifest.suite, []).find(
              ({ item }) => item.question_id === id,
            )?.item;
            return q
              ? bound(
                  q.atomic
                    ? [q.question, q.atomic]
                    : [q.question, q.abstention_policy, q.reference_facts],
                )
              : null;
          });
          return {
            id,
            referenceDigests,
            sameReference:
              referenceDigests[0] !== null &&
              referenceDigests[0] === referenceDigests[1],
            verdicts: records.map(
              (r) =>
                r.questions.find((q: any) => q.id === id)?.verdict ??
                "NOT_IN_PACKAGE",
            ),
          };
        }),
      };
    }
    return {
      verdicts: [grade(root), grade(other)],
      sameContract: bound(x.manifest) === bound(y.manifest),
      note: "Verify served identity and resource conditions before pooling.",
    };
  }
  requireThat(
    !options["--bundle"] || command === "regrade",
    "Unsupported bundle operation",
  );
  const e = openSeal(path.join(root, "execution.json"));
  if (command === "reader-check") {
    if (e.manifest.suite.timeline) return checkSeriesReader(root, e);
    const q = admittedReaderQuery(candidate(e, "good").packet),
      folder = path.join(root, "reader-check", randomUUID());
    dir(folder);
    const r = await nativeTurn(
      folder,
      q,
      async () => mockStream('{"fixture":true}'),
      120000,
    );
    requireThat(
      JSON.parse(r.raw).fixture === true,
      "Native reader rehearsal failed",
    );
    return {
      externalCalls: 0,
      release: r.release,
      runtime: r.runtime,
      wire: r.wire,
    };
  }
  requireThat(command === "regrade", "Unknown operator command");
  if (e.manifest.config.comparison) {
    requireThat(
      e.manifest.config.comparison.phase === "formal" &&
        process.env.BENCHMARK_DISABLE_TARGET === "1" &&
        fs.existsSync(path.join(root, "grades/original/accounting.json")),
      "Comparison diagnostic requires a published original and BENCHMARK_DISABLE_TARGET=1",
    );
    verifyDiagnosticAdmissionEvidence(root, e.manifest, verifyBundle, undefined, e.id);
    const originalAccounting = openSeal(path.join(root, "grades/original/accounting.json"));
    verifyDiagnosticComparisonRecord(e.manifest, originalAccounting.comparison);
    const nativeCondition = e.manifest.config.comparison.nativeCondition;
    if (isProkReceiptCondition(nativeCondition)) {
      checkObservedMaintenance(root, originalAccounting.comparison, nativeCondition, e);
    }
  }
  verifyApproval(
    e.manifest,
    options["--approval"] ?? process.env.BENCHMARK_APPROVAL,
  );
  if (e.manifest.config.workload !== "deepseek-rehearsal")
    verifyJudgeSource(e.manifest);
  if (
    e.manifest.suite.timeline &&
    fs.existsSync(path.join(root, "grades/original/plan.json"))
  )
    verifySeriesPlan(path.join(root, "grades/original"), e);
  try {
    return await lease(root, async () =>
      assess(
        root,
        true,
        e.manifest.config.comparison
          ? AbortSignal.timeout(workLimits.trajectoryMs)
          : undefined,
      ),
    );
  } catch (error: any) {
    save(path.join(root, "failures", Date.now() + ".json"), {
      at: new Date().toISOString(),
      error: error.message,
    });
    throw error;
  }
}
