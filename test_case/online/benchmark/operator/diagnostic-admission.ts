import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gradeJSONBytes, gradeUUID } from "../grading-transaction.ts";
import { inside, noLinks, requireThat, sha } from "../io.ts";
import { prokV9Condition } from "./prok-zero-reasoning.ts";
import { eventTexts } from "./questions.ts";
import { secretaryParkedWorldCondition } from "./secretary-capacity.ts";

export const directFormalDiagnosticCondition = "issue122-direct-formal-diagnostic-v1" as const;
export type DiagnosticAdmissionCondition = typeof directFormalDiagnosticCondition;
export type DiagnosticAdmissionArm = "prok-v9" | "secretary-parked-world";

export const DIAGNOSTIC_ADMISSION_AUTHORIZATION = "DIRECT_FORMAL_DIAGNOSTIC_NO_MATCHING_SMOKE" as const;
export const DIAGNOSTIC_ADMISSION_QUALIFICATION = "DIAGNOSTIC_ONLY_NOT_ORDINARY_QUALIFIED_BASELINE" as const;
export const DIAGNOSTIC_ADMISSION_PURPOSE =
  "Direct formal diagnostic after localized repair; waives matching successful smoke requirement only." as const;
export const HISTORICAL_PROVENANCE_QUALIFICATION = "HISTORICAL_PROVENANCE_ONLY_NOT_QUALIFICATION" as const;

export const DIAGNOSTIC_ADMISSION_DIR = "diagnostic-admission" as const;
export const DIAGNOSTIC_RECEIPT_MEMBER = "diagnostic-admission/receipt.json" as const;
export const DIAGNOSTIC_PROVENANCE_PREFIX = "diagnostic-admission/historical-provenance" as const;

const GO_WORK_PROFILE = "opencode-go-deepseek-v4.1-flash-1017";
const PROK_ADAPTER_ENTRY = "test_case/online/benchmark/operator-adapters/prokbot.ts";
const MAX_EMBEDDED_PROVENANCE_FILES = 2048;

export type HistoricalProvenanceInput = {
  bundle: string;
  sha256: string;
};

export type SealedHistoricalProvenanceRef = {
  bundleSha256: string;
  run: string;
  smokeSha256: string;
};

export type HistoricalProvenanceRecord = {
  bundleSha256: string;
  run: string;
  smokeSha256: string;
  executionSha256: string;
  manifestSha256: string;
  source: string;
  nativeRuntime: string;
  status: string;
  qualification: typeof HISTORICAL_PROVENANCE_QUALIFICATION;
};

export type DiagnosticAdmissionRecord = {
  condition: DiagnosticAdmissionCondition;
  arm: DiagnosticAdmissionArm;
  authorization: typeof DIAGNOSTIC_ADMISSION_AUTHORIZATION;
  qualification: typeof DIAGNOSTIC_ADMISSION_QUALIFICATION;
  purpose: typeof DIAGNOSTIC_ADMISSION_PURPOSE;
  historicalProvenance: HistoricalProvenanceRecord | null;
};

export type PreparedDiagnosticAdmission = {
  manifestConfig: any;
  diagnosticAdmission: DiagnosticAdmissionRecord;
  provenanceBundleDir?: string;
  provenanceMembers: string[];
};

const isPlainObject = (v: unknown): v is Record<string, any> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const hasExactKeys = (v: unknown, keys: readonly string[]): v is Record<string, any> =>
  isPlainObject(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));

const isSha256 = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);

const boundJson = (value: unknown) => sha(gradeJSONBytes(value));

function readSealedJson(filePath: string) {
  noLinks(filePath);
  const envelope = JSON.parse(fs.readFileSync(filePath, "utf8"));
  requireThat(
    isPlainObject(envelope) && envelope.schema === 1 && envelope.digest === boundJson(envelope.data),
    "EVIDENCE_DIGEST_MISMATCH",
  );
  return envelope.data;
}

export function isDirectFormalDiagnosticCondition(
  condition: unknown,
): condition is DiagnosticAdmissionCondition {
  return condition === directFormalDiagnosticCondition;
}

export function resolveDiagnosticAdmissionArm(c: any): DiagnosticAdmissionArm {
  const x = c?.comparison;
  requireThat(
    isPlainObject(c) &&
      isPlainObject(x) &&
      x.admissionCondition === directFormalDiagnosticCondition &&
      x.phase === "formal" &&
      x.workProfile === GO_WORK_PROFILE &&
      !Object.hasOwn(x, "smoke"),
    "INVALID_DIAGNOSTIC_ADMISSION_SCOPE",
  );
  if (
    c.target === "native" &&
    x.adapter?.entry === PROK_ADAPTER_ENTRY &&
    x.boundary === "same-conversation-reconnect" &&
    x.nativeCondition === prokV9Condition &&
    !Object.hasOwn(x, "capacityCondition")
  ) {
    return "prok-v9";
  }
  if (
    c.target === "secretary" &&
    x.boundary === "secretary-reopen" &&
    x.capacityCondition === secretaryParkedWorldCondition &&
    !Object.hasOwn(x, "adapter") &&
    !Object.hasOwn(x, "nativeRuntime") &&
    !Object.hasOwn(x, "nativeCondition")
  ) {
    return "secretary-parked-world";
  }
  throw Error("UNSUPPORTED_DIAGNOSTIC_ADMISSION_ARM");
}

export function validateHistoricalProvenanceInput(
  value: unknown,
): asserts value is HistoricalProvenanceInput {
  requireThat(
    hasExactKeys(value, ["bundle", "sha256"]) &&
      typeof value.bundle === "string" &&
      value.bundle.length > 0 &&
      path.isAbsolute(value.bundle) &&
      isSha256(value.sha256),
    "INVALID_DIAGNOSTIC_PROVENANCE_INPUT",
  );
}

function validateSealedHistoricalProvenanceRef(
  value: unknown,
): asserts value is SealedHistoricalProvenanceRef {
  requireThat(
    hasExactKeys(value, ["bundleSha256", "run", "smokeSha256"]) &&
      isSha256(value.bundleSha256) &&
      gradeUUID(value.run) &&
      isSha256(value.smokeSha256),
    "INVALID_DIAGNOSTIC_PROVENANCE_REF",
  );
}

/** Strict validation for comparison-config / config() before manifest sealing. */
export function validateDiagnosticAdmissionComparison(c: any) {
  const x = c?.comparison;
  const hasCondition = Object.hasOwn(x ?? {}, "admissionCondition");
  const hasProvenance = Object.hasOwn(x ?? {}, "historicalProvenance");
  if (!hasCondition && !hasProvenance) return;
  requireThat(hasCondition, "DIAGNOSTIC_PROVENANCE_REQUIRES_ADMISSION_CONDITION");
  requireThat(
    isDirectFormalDiagnosticCondition(x.admissionCondition),
    "UNKNOWN_DIAGNOSTIC_ADMISSION_CONDITION",
  );
  const arm = resolveDiagnosticAdmissionArm(c);
  if (arm === "secretary-parked-world") {
    requireThat(!hasProvenance, "SECRETARY_DIAGNOSTIC_MUST_NOT_BIND_HISTORICAL_PROVENANCE");
    return;
  }
  if (hasProvenance) validateHistoricalProvenanceInput(x.historicalProvenance);
}

function assertSafeRelativeMember(rel: string) {
  requireThat(
    typeof rel === "string" &&
      rel.length > 0 &&
      !path.isAbsolute(rel) &&
      !rel.includes("\\") &&
      !rel.split("/").some((seg) => seg === "" || seg === "." || seg === "..") &&
      rel !== DIAGNOSTIC_ADMISSION_DIR &&
      !rel.startsWith(DIAGNOSTIC_ADMISSION_DIR + "/"),
    "UNSAFE_DIAGNOSTIC_PROVENANCE_MEMBER",
  );
}

/** Validate an exported historical Prok v9 smoke bundle using existing verifyBundle(). */
export function verifyHistoricalProvenanceBundle(
  bundleDir: string,
  expectedBundleSha256: string,
  currentSuite: any,
  verifyArchive: (dir: string) => any,
): { record: HistoricalProvenanceRecord; memberNames: string[] } {
  requireThat(
    typeof bundleDir === "string" && path.isAbsolute(bundleDir) && isSha256(expectedBundleSha256),
    "INVALID_DIAGNOSTIC_PROVENANCE_INPUT",
  );
  noLinks(bundleDir);
  const bundleFile = path.join(bundleDir, "bundle.json");
  noLinks(bundleFile);
  requireThat(fs.existsSync(bundleFile), "DIAGNOSTIC_PROVENANCE_BUNDLE_MISSING");
  const bundleBytes = fs.readFileSync(bundleFile);
  const actualBundleSha256 = sha(bundleBytes);
  requireThat(
    actualBundleSha256 === expectedBundleSha256,
    "DIAGNOSTIC_PROVENANCE_BUNDLE_SHA256_MISMATCH",
  );

  const bundleIndex = readSealedJson(bundleFile);
  requireThat(isPlainObject(bundleIndex?.members), "DIAGNOSTIC_PROVENANCE_BUNDLE_INVALID");
  const memberNames = Object.keys(bundleIndex.members).sort();
  requireThat(
    memberNames.length > 0 && memberNames.length <= MAX_EMBEDDED_PROVENANCE_FILES,
    "DIAGNOSTIC_PROVENANCE_MEMBER_COUNT_INVALID",
  );
  for (const name of memberNames) {
    assertSafeRelativeMember(name);
    const full = path.resolve(bundleDir, name);
    requireThat(inside(bundleDir, full), "UNSAFE_DIAGNOSTIC_PROVENANCE_MEMBER");
    noLinks(full);
  }

  // Reuse the complete existing archive verifier without duplicating native logic.
  const histExec = verifyArchive(bundleDir);
  const histManifest = histExec?.manifest;
  const histComp = histManifest?.config?.comparison;
  requireThat(
    histComp?.phase === "smoke" &&
      histComp?.nativeCondition === prokV9Condition &&
      !Object.hasOwn(histComp ?? {}, "admissionCondition") &&
      !Object.hasOwn(histComp ?? {}, "historicalProvenance") &&
      !Object.hasOwn(histManifest ?? {}, "diagnosticAdmission"),
    "DIAGNOSTIC_PROVENANCE_MUST_BE_PROK_V9_SMOKE",
  );
  requireThat(
    Object.hasOwn(bundleIndex.members, "smoke.json") &&
      Object.hasOwn(bundleIndex.members, "execution.json") &&
      Object.hasOwn(bundleIndex.members, "manifest.json"),
    "DIAGNOSTIC_PROVENANCE_MEMBERS_MISSING",
  );
  const histSmoke = readSealedJson(path.join(bundleDir, "smoke.json"));
  requireThat(
    gradeUUID(histExec.id) &&
      histSmoke.run === histExec.id &&
      typeof histSmoke.status === "string" &&
      histSmoke.status.length > 0 &&
      typeof histManifest.source === "string" &&
      /^[a-f0-9]{40}$/.test(histManifest.source) &&
      isSha256(histComp.nativeRuntime),
    "DIAGNOSTIC_PROVENANCE_IDENTITY_INVALID",
  );
  if (currentSuite) {
    const currentInputs = eventTexts(currentSuite);
    const historicalInputs = eventTexts(histManifest.suite);
    requireThat(
      !currentInputs.some((text) => historicalInputs.includes(text)),
      "DIAGNOSTIC_PROVENANCE_INPUT_SEPARATION_VIOLATION",
    );
  }

  return {
    record: {
      bundleSha256: actualBundleSha256,
      run: histExec.id,
      smokeSha256: bundleIndex.members["smoke.json"],
      executionSha256: bundleIndex.members["execution.json"],
      manifestSha256: bundleIndex.members["manifest.json"],
      source: histManifest.source,
      nativeRuntime: histComp.nativeRuntime,
      status: histSmoke.status,
      qualification: HISTORICAL_PROVENANCE_QUALIFICATION,
    },
    memberNames,
  };
}

/** Validate diagnostic admission at freeze/evaluate prep time and strip local provenance paths. */
export function prepareDiagnosticAdmission(
  c: any,
  verifyArchive: (dir: string) => any,
): PreparedDiagnosticAdmission | undefined {
  const x = c?.comparison;
  if (!Object.hasOwn(x ?? {}, "admissionCondition") && !Object.hasOwn(x ?? {}, "historicalProvenance")) {
    return undefined;
  }
  validateDiagnosticAdmissionComparison(c);
  const arm = resolveDiagnosticAdmissionArm(c);
  if (arm === "prok-v9" && Object.hasOwn(x, "historicalProvenance")) {
    const spec: HistoricalProvenanceInput = x.historicalProvenance;
    const { record, memberNames } = verifyHistoricalProvenanceBundle(
      spec.bundle,
      spec.sha256,
      { id: c.case, timeline: c.timeline },
      verifyArchive,
    );
    const sealedRef: SealedHistoricalProvenanceRef = {
      bundleSha256: record.bundleSha256,
      run: record.run,
      smokeSha256: record.smokeSha256,
    };
    const manifestConfig = {
      ...c,
      comparison: {
        ...x,
        historicalProvenance: sealedRef,
      },
    };
    const diagnosticAdmission: DiagnosticAdmissionRecord = {
      condition: directFormalDiagnosticCondition,
      arm,
      authorization: DIAGNOSTIC_ADMISSION_AUTHORIZATION,
      qualification: DIAGNOSTIC_ADMISSION_QUALIFICATION,
      purpose: DIAGNOSTIC_ADMISSION_PURPOSE,
      historicalProvenance: record,
    };
    return {
      manifestConfig,
      diagnosticAdmission,
      provenanceBundleDir: spec.bundle,
      provenanceMembers: memberNames,
    };
  }
  const diagnosticAdmission: DiagnosticAdmissionRecord = {
    condition: directFormalDiagnosticCondition,
    arm,
    authorization: DIAGNOSTIC_ADMISSION_AUTHORIZATION,
    qualification: DIAGNOSTIC_ADMISSION_QUALIFICATION,
    purpose: DIAGNOSTIC_ADMISSION_PURPOSE,
    historicalProvenance: null,
  };
  return {
    manifestConfig: c,
    diagnosticAdmission,
    provenanceBundleDir: undefined,
    provenanceMembers: [],
  };
}

/** Structural validation of manifest.diagnosticAdmission (no filesystem lookup). */
export function verifyDiagnosticAdmissionManifest(m: any): DiagnosticAdmissionRecord {
  const x = m?.config?.comparison;
  requireThat(
    isPlainObject(x) && x.admissionCondition === directFormalDiagnosticCondition,
    "UNKNOWN_DIAGNOSTIC_ADMISSION_CONDITION",
  );
  const arm = resolveDiagnosticAdmissionArm(m.config);
  const record = m.diagnosticAdmission;
  requireThat(
    hasExactKeys(record, [
      "condition",
      "arm",
      "authorization",
      "qualification",
      "purpose",
      "historicalProvenance",
    ]) &&
      record.condition === directFormalDiagnosticCondition &&
      record.arm === arm &&
      record.authorization === DIAGNOSTIC_ADMISSION_AUTHORIZATION &&
      record.qualification === DIAGNOSTIC_ADMISSION_QUALIFICATION &&
      record.purpose === DIAGNOSTIC_ADMISSION_PURPOSE,
    "INVALID_DIAGNOSTIC_ADMISSION_MANIFEST",
  );
  const hasRef = Object.hasOwn(x, "historicalProvenance");
  if (arm === "secretary-parked-world") {
    requireThat(
      !hasRef && record.historicalProvenance === null,
      "SECRETARY_DIAGNOSTIC_MUST_NOT_BIND_HISTORICAL_PROVENANCE",
    );
    return record as DiagnosticAdmissionRecord;
  }
  if (record.historicalProvenance === null) {
    requireThat(!hasRef, "DIAGNOSTIC_PROVENANCE_REF_MISMATCH");
    return record as DiagnosticAdmissionRecord;
  }
  requireThat(hasRef, "DIAGNOSTIC_PROVENANCE_REF_MISMATCH");
  validateSealedHistoricalProvenanceRef(x.historicalProvenance);
  const hp = record.historicalProvenance;
  requireThat(
    hasExactKeys(hp, [
      "bundleSha256",
      "run",
      "smokeSha256",
      "executionSha256",
      "manifestSha256",
      "source",
      "nativeRuntime",
      "status",
      "qualification",
    ]) &&
      isSha256(hp.bundleSha256) &&
      gradeUUID(hp.run) &&
      isSha256(hp.smokeSha256) &&
      isSha256(hp.executionSha256) &&
      isSha256(hp.manifestSha256) &&
      typeof hp.source === "string" &&
      /^[a-f0-9]{40}$/.test(hp.source) &&
      isSha256(hp.nativeRuntime) &&
      typeof hp.status === "string" &&
      hp.status.length > 0 &&
      hp.qualification === HISTORICAL_PROVENANCE_QUALIFICATION &&
      x.historicalProvenance.bundleSha256 === hp.bundleSha256 &&
      x.historicalProvenance.run === hp.run &&
      x.historicalProvenance.smokeSha256 === hp.smokeSha256,
    "INVALID_DIAGNOSTIC_PROVENANCE_MANIFEST",
  );
  return record as DiagnosticAdmissionRecord;
}

/** Seal receipt + self-contained embedded historical bundle into a run root before dispatch. */
export function sealDiagnosticAdmissionEvidence(
  root: string,
  runId: string,
  m: any,
  prepared: PreparedDiagnosticAdmission | undefined,
  io: { put: (p: string, data: Buffer) => void; seal: (p: string, data: unknown) => void },
) {
  if (!prepared) return;
  const record = verifyDiagnosticAdmissionManifest(m);
  const embeddedFiles: string[] = [];
  if (prepared.provenanceBundleDir) {
    noLinks(prepared.provenanceBundleDir);
    const destRoot = path.join(root, DIAGNOSTIC_PROVENANCE_PREFIX);
    const filesToCopy = ["bundle.json", ...prepared.provenanceMembers];
    for (const rel of filesToCopy) {
      assertSafeRelativeMember(rel);
      const src = path.resolve(prepared.provenanceBundleDir, rel);
      const dest = path.resolve(destRoot, rel);
      requireThat(
        inside(prepared.provenanceBundleDir, src) && inside(destRoot, dest),
        "UNSAFE_DIAGNOSTIC_PROVENANCE_MEMBER",
      );
      noLinks(src);
      io.put(dest, fs.readFileSync(src));
      embeddedFiles.push(rel);
    }
  }
  io.seal(path.join(root, DIAGNOSTIC_RECEIPT_MEMBER), {
    schema: 1,
    run: runId,
    manifest: boundJson(m),
    diagnosticAdmission: record,
    embeddedFiles,
  });
}

/** Independently validate sealed diagnostic receipt and self-contained historical provenance. */
export function verifyDiagnosticAdmissionEvidence(
  root: string,
  m: any,
  verifyArchive: (dir: string) => any,
  members?: Record<string, string>,
  expectedRunId?: string,
) {
  const x = m?.config?.comparison;
  const hasCondition = Object.hasOwn(x ?? {}, "admissionCondition");
  const hasManifestRecord = Object.hasOwn(m ?? {}, "diagnosticAdmission");
  const hasHistRef = Object.hasOwn(x ?? {}, "historicalProvenance");

  if (!hasCondition) {
    requireThat(!hasManifestRecord && !hasHistRef, "UNEXPECTED_DIAGNOSTIC_ADMISSION_METADATA");
    if (members) {
      requireThat(
        !Object.keys(members).some(
          (n) => n === DIAGNOSTIC_ADMISSION_DIR || n.startsWith(DIAGNOSTIC_ADMISSION_DIR + "/"),
        ),
        "UNEXPECTED_DIAGNOSTIC_ADMISSION_ARTIFACT",
      );
    } else {
      requireThat(
        !fs.existsSync(path.join(root, DIAGNOSTIC_ADMISSION_DIR)),
        "UNEXPECTED_DIAGNOSTIC_ADMISSION_ARTIFACT",
      );
    }
    if (m?.config?.workload === "deepseek" && x?.phase === "formal") {
      requireThat(
        hasExactKeys(x?.smoke, ["run", "sha256"]) &&
          gradeUUID(x.smoke.run) &&
          isSha256(x.smoke.sha256),
        "ORDINARY_LIVE_FORMAL_REQUIRES_SMOKE_REF",
      );
    }
    return;
  }

  const record = verifyDiagnosticAdmissionManifest(m);
  const receiptPath = path.join(root, DIAGNOSTIC_RECEIPT_MEMBER);
  if (members) {
    requireThat(Object.hasOwn(members, DIAGNOSTIC_RECEIPT_MEMBER), "MISSING_DIAGNOSTIC_ADMISSION_RECEIPT");
  } else {
    requireThat(fs.existsSync(receiptPath), "MISSING_DIAGNOSTIC_ADMISSION_RECEIPT");
  }
  const receipt = readSealedJson(receiptPath);
  requireThat(
    hasExactKeys(receipt, ["schema", "run", "manifest", "diagnosticAdmission", "embeddedFiles"]) &&
      receipt.schema === 1 &&
      gradeUUID(receipt.run) &&
      (!expectedRunId || receipt.run === expectedRunId) &&
      receipt.manifest === boundJson(m) &&
      isDeepStrictEqual(receipt.diagnosticAdmission, record) &&
      Array.isArray(receipt.embeddedFiles) &&
      receipt.embeddedFiles.every((f: unknown) => typeof f === "string"),
    "DIAGNOSTIC_ADMISSION_RECEIPT_MISMATCH",
  );

  const provenanceDir = path.join(root, DIAGNOSTIC_PROVENANCE_PREFIX);
  if (record.historicalProvenance === null) {
    requireThat(receipt.embeddedFiles.length === 0, "UNEXPECTED_DIAGNOSTIC_PROVENANCE_FILES");
    if (members) {
      const diagMembers = Object.keys(members).filter(
        (n) => n === DIAGNOSTIC_ADMISSION_DIR || n.startsWith(DIAGNOSTIC_ADMISSION_DIR + "/"),
      );
      requireThat(
        isDeepStrictEqual(diagMembers, [DIAGNOSTIC_RECEIPT_MEMBER]),
        "UNEXPECTED_DIAGNOSTIC_PROVENANCE_FILES",
      );
    } else {
      requireThat(!fs.existsSync(provenanceDir), "UNEXPECTED_DIAGNOSTIC_PROVENANCE_FILES");
    }
    return;
  }

  noLinks(provenanceDir);
  requireThat(fs.existsSync(provenanceDir), "MISSING_DIAGNOSTIC_PROVENANCE_BUNDLE");
  const { record: rederived, memberNames } = verifyHistoricalProvenanceBundle(
    provenanceDir,
    record.historicalProvenance.bundleSha256,
    m.suite,
    verifyArchive,
  );
  requireThat(
    isDeepStrictEqual(rederived, record.historicalProvenance),
    "DIAGNOSTIC_PROVENANCE_MANIFEST_MISMATCH",
  );
  const expectedEmbedded = ["bundle.json", ...memberNames];
  requireThat(
    isDeepStrictEqual(receipt.embeddedFiles, expectedEmbedded),
    "DIAGNOSTIC_PROVENANCE_EMBEDDED_LIST_MISMATCH",
  );
  if (members) {
    const expectedMembers = [
      DIAGNOSTIC_RECEIPT_MEMBER,
      ...expectedEmbedded.map((rel) => `${DIAGNOSTIC_PROVENANCE_PREFIX}/${rel}`),
    ].sort();
    const actualMembers = Object.keys(members)
      .filter((n) => n === DIAGNOSTIC_ADMISSION_DIR || n.startsWith(DIAGNOSTIC_ADMISSION_DIR + "/"))
      .sort();
    requireThat(
      isDeepStrictEqual(actualMembers, expectedMembers) &&
        members[`${DIAGNOSTIC_PROVENANCE_PREFIX}/bundle.json`] ===
          record.historicalProvenance.bundleSha256,
      "DIAGNOSTIC_PROVENANCE_BUNDLE_MEMBERS_MISMATCH",
    );
  }
}

/** Verify report/accounting comparison metadata matches frozen manifest admission state. */
export function verifyDiagnosticComparisonRecord(m: any, comparison: any) {
  const hasCondition = Object.hasOwn(m?.config?.comparison ?? {}, "admissionCondition");
  if (!hasCondition) {
    requireThat(
      !Object.hasOwn(comparison ?? {}, "admissionCondition") &&
        !Object.hasOwn(comparison ?? {}, "diagnosticAdmission"),
      "UNEXPECTED_DIAGNOSTIC_REPORT_FIELDS",
    );
    return;
  }
  const record = verifyDiagnosticAdmissionManifest(m);
  requireThat(
    comparison?.admissionCondition === directFormalDiagnosticCondition &&
      isDeepStrictEqual(comparison?.diagnosticAdmission, record) &&
      typeof comparison?.limitation === "string" &&
      comparison.limitation.includes(directFormalDiagnosticCondition),
    "DIAGNOSTIC_REPORT_ADMISSION_MISMATCH",
  );
}

export function diagnosticLimitationSuffix(record: DiagnosticAdmissionRecord): string {
  const base =
    ` Direct-formal diagnostic admission (${record.condition}, arm ${record.arm}): ${record.qualification}. ${record.purpose} Separate from reader calibration/qualification.`;
  if (!record.historicalProvenance) return base;
  const hp = record.historicalProvenance;
  return (
    base +
    ` Historical provenance (${hp.qualification}): run ${hp.run}, bundle ${hp.bundleSha256}, smoke ${hp.smokeSha256}, source ${hp.source}, status ${hp.status}.`
  );
}

export function diagnosticAdmissionLines(comparison: any): string[] {
  const record = comparison?.diagnosticAdmission as DiagnosticAdmissionRecord | undefined;
  if (!record) return [];
  const lines = [
    `Admission condition: ${record.condition} · ${record.arm} · ${record.qualification} (${record.purpose})`,
  ];
  if (record.historicalProvenance) {
    const hp = record.historicalProvenance;
    lines.push(
      `Historical provenance (not qualification): run ${hp.run} · bundle ${hp.bundleSha256} · smoke ${hp.smokeSha256} · source ${hp.source} · status ${hp.status}`,
    );
  }
  return lines;
}
