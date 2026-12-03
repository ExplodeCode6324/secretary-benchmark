/**
 * Shared drain witness classification and admission rules for both `adapter.ts`
 * and the isolated `target.ts` worker.
 *
 * Strictly pure TypeScript (zero imports of controller, oracle, fixtures, or io)
 * so `target.ts` can share exact drain classification logic without weakening
 * worker isolation.
 */

export interface DrainNoticeInput {
  message: string;
  notifyType: string;
}

export type NoticeKind = "save_notice" | "failure_warning" | "other";

export function isSaveNotice(notice: DrainNoticeInput): boolean {
  return notice.message.includes("💾") || notice.message.includes("🔧");
}

export function isFailureWarningNotice(notice: DrainNoticeInput): boolean {
  if (isSaveNotice(notice)) return false;
  if (notice.message.includes("Memory auto-review failed in both transports")) {
    return true;
  }
  if (
    notice.notifyType === "warning" &&
    /(auto-review failed|memory.*failed|consolidation.*failed)/i.test(notice.message)
  ) {
    return true;
  }
  return notice.notifyType === "error";
}

export function classifyExtensionNotice(notice: DrainNoticeInput): NoticeKind {
  if (isSaveNotice(notice)) return "save_notice";
  if (isFailureWarningNotice(notice)) return "failure_warning";
  return "other";
}

export interface ChildTraceInput {
  event: "child_start" | "child_exit" | "child_rejected";
  invocationId: string;
  exitCode?: number;
  endedAt?: string;
}

export interface ChildLifecycleSummary {
  startedCount: number;
  exitedCount: number;
  rejectedCount: number;
  pendingCount: number;
  nonZeroExitCount: number;
  allChildrenExited: boolean;
  anyChildFailed: boolean;
  anyChildSucceeded: boolean;
  lastExitEndedAtMs: number | null;
}

export function summarizeChildLifecycle(entries: readonly ChildTraceInput[]): ChildLifecycleSummary {
  const startedIds = new Set<string>();
  const exitedIds = new Set<string>();
  const nonZeroExitIds = new Set<string>();
  const zeroExitIds = new Set<string>();
  let rejectedCount = 0;
  let lastExitEndedAtMs: number | null = null;

  for (const entry of entries) {
    if (entry.event === "child_start") {
      startedIds.add(entry.invocationId);
    } else if (entry.event === "child_exit") {
      exitedIds.add(entry.invocationId);
      if (entry.exitCode === 0) {
        zeroExitIds.add(entry.invocationId);
      } else {
        nonZeroExitIds.add(entry.invocationId);
      }
      if (entry.endedAt) {
        const parsed = Date.parse(entry.endedAt);
        if (Number.isFinite(parsed)) {
          lastExitEndedAtMs = lastExitEndedAtMs === null ? parsed : Math.max(lastExitEndedAtMs, parsed);
        }
      }
    } else if (entry.event === "child_rejected") {
      rejectedCount++;
    }
  }

  let pendingCount = 0;
  for (const id of startedIds) {
    if (!exitedIds.has(id)) pendingCount++;
  }

  return {
    startedCount: startedIds.size,
    exitedCount: exitedIds.size,
    rejectedCount,
    pendingCount,
    nonZeroExitCount: nonZeroExitIds.size,
    allChildrenExited: pendingCount === 0,
    anyChildFailed: rejectedCount > 0 || nonZeroExitIds.size > 0,
    anyChildSucceeded: zeroExitIds.size > 0,
    lastExitEndedAtMs,
  };
}

export interface HelperBrokerSummaryInput {
  kind: "direct_helper" | "child_helper";
  state: "in_flight" | "completed" | "refused" | "failed";
  proposedWrites: boolean | null;
  assistantTextPreview?: string | null;
}

export type DrainOutcome =
  | "settled_write_observed"
  | "settled_no_writes"
  | "failed_warning_no_write"
  | "failed_unobservable_start"
  | "failed_child_incomplete"
  | "interrupted_deadline";

export type WriteWitnessSource = "native_notice" | "store_change" | "not_required";

export interface DrainEvaluationInput {
  inFlightCount: number;
  helperRequests?: readonly HelperBrokerSummaryInput[];
  /** Explicit flag used when worker lacks direct broker visibility (Target Protocol v1). */
  expectedWrite?: boolean;
  /** Explicit broker failure signal when passed to Target Protocol v1 wait_drain. */
  brokerFailed?: boolean;
  notices: readonly DrainNoticeInput[];
  children: ChildLifecycleSummary;
  storeChanged: boolean;
}

export interface DrainEvaluationResult {
  ready: boolean;
  settled: boolean;
  admissionOk: boolean;
  outcome: DrainOutcome | "pending";
  reason: string | null;
  proposedWrites: boolean;
  hasSaveNotice: boolean;
  hasFailureWarning: boolean;
  storeChanged: boolean;
  writeObservedBy: WriteWitnessSource[];
}

export function directHelperMayTriggerFallback(
  helperRequests: readonly HelperBrokerSummaryInput[],
): boolean {
  return helperRequests.some(
    (r) =>
      r.kind === "direct_helper" &&
      (r.state === "failed" ||
        r.state === "refused" ||
        (r.state === "completed" &&
          r.assistantTextPreview != null &&
          !r.assistantTextPreview.includes("{") &&
          !/nothing to save/i.test(r.assistantTextPreview) &&
          r.assistantTextPreview.trim().length > 0)),
  );
}

/**
 * Evaluate whether background/helper work in an epoch has reached a definitive
 * state and whether the boundary may be admitted for fresh-session reopen.
 *
 * Critical invariant: a warning notice (e.g. "Memory auto-review failed in both
 * transports") with an unchanged store is NEVER classified as a write witness
 * and NEVER certifies a clean drain or successful reopen boundary.
 */
export function evaluateDrainState(input: DrainEvaluationInput): DrainEvaluationResult {
  const helpers = input.helperRequests ?? [];
  const hasSaveNotice = input.notices.some(isSaveNotice);
  const hasFailureWarning = input.notices.some(isFailureWarningNotice);
  const proposedWrites =
    Boolean(input.expectedWrite) || helpers.some((r) => r.proposedWrites === true);

  const writeObservedBy: WriteWitnessSource[] = [];
  if (hasSaveNotice) writeObservedBy.push("native_notice");
  if (input.storeChanged) writeObservedBy.push("store_change");
  const writeWitnessed = writeObservedBy.length > 0;

  // Never declare done while broker calls are in flight or child processes have not exited.
  if (input.inFlightCount > 0 || !input.children.allChildrenExited) {
    return {
      ready: false,
      settled: false,
      admissionOk: false,
      outcome: "pending",
      reason: input.inFlightCount > 0 ? "BROKER_IN_FLIGHT" : "CHILD_PROCESS_RUNNING",
      proposedWrites,
      hasSaveNotice,
      hasFailureWarning,
      storeChanged: input.storeChanged,
      writeObservedBy,
    };
  }

  const anyHelperFailedOrRefused =
    Boolean(input.brokerFailed) ||
    helpers.some((r) => r.state === "failed" || r.state === "refused");
  const childRecoveredCleanly =
    input.children.startedCount > 0 &&
    input.children.allChildrenExited &&
    !input.children.anyChildFailed &&
    input.children.anyChildSucceeded &&
    !helpers.some((r) => r.kind === "child_helper" && (r.state === "failed" || r.state === "refused"));

  // 1. Failure warning without any actual write witness -> fail closed!
  if (hasFailureWarning && !writeWitnessed) {
    return {
      ready: true,
      settled: false,
      admissionOk: false,
      outcome: "failed_warning_no_write",
      reason: "DRAIN_WARNING_WITHOUT_WRITE",
      proposedWrites,
      hasSaveNotice,
      hasFailureWarning,
      storeChanged: input.storeChanged,
      writeObservedBy: [],
    };
  }

  // 2. Helper broker failure/refusal without clean child recovery or observed write -> fail closed!
  if (anyHelperFailedOrRefused && !childRecoveredCleanly && !writeWitnessed) {
    return {
      ready: true,
      settled: false,
      admissionOk: false,
      outcome: "failed_warning_no_write",
      reason: "DRAIN_HELPER_FAILED_WITHOUT_RECOVERY",
      proposedWrites,
      hasSaveNotice,
      hasFailureWarning,
      storeChanged: input.storeChanged,
      writeObservedBy: [],
    };
  }

  // 3. Any child launched/rejected failed without clean completion -> fail closed!
  if (input.children.anyChildFailed && !writeWitnessed) {
    return {
      ready: true,
      settled: false,
      admissionOk: false,
      outcome: "failed_child_incomplete",
      reason: "DRAIN_CHILD_FAILED_OR_REJECTED",
      proposedWrites,
      hasSaveNotice,
      hasFailureWarning,
      storeChanged: input.storeChanged,
      writeObservedBy: [],
    };
  }

  // 4. Proposed writes require an actual native save notice (💾/🔧) or real store change.
  if (proposedWrites) {
    if (!writeWitnessed) {
      return {
        ready: false,
        settled: false,
        admissionOk: false,
        outcome: "pending",
        reason: "AWAITING_PROPOSED_WRITE_WITNESS",
        proposedWrites,
        hasSaveNotice,
        hasFailureWarning,
        storeChanged: input.storeChanged,
        writeObservedBy: [],
      };
    }
    if (hasFailureWarning || input.children.anyChildFailed) {
      return {
        ready: true,
        settled: false,
        admissionOk: false,
        outcome: "failed_child_incomplete",
        reason: "DRAIN_FAILURE_DURING_WRITE",
        proposedWrites,
        hasSaveNotice,
        hasFailureWarning,
        storeChanged: input.storeChanged,
        writeObservedBy,
      };
    }
    return {
      ready: true,
      settled: true,
      admissionOk: true,
      outcome: "settled_write_observed",
      reason: null,
      proposedWrites,
      hasSaveNotice,
      hasFailureWarning,
      storeChanged: input.storeChanged,
      writeObservedBy,
    };
  }

  // 5. No writes proposed: clean terminal no-write (or observed write from child fallback).
  if (writeWitnessed) {
    return {
      ready: true,
      settled: true,
      admissionOk: true,
      outcome: "settled_write_observed",
      reason: null,
      proposedWrites,
      hasSaveNotice,
      hasFailureWarning,
      storeChanged: input.storeChanged,
      writeObservedBy,
    };
  }

  return {
    ready: true,
    settled: true,
    admissionOk: true,
    outcome: "settled_no_writes",
    reason: null,
    proposedWrites: false,
    hasSaveNotice: false,
    hasFailureWarning: false,
    storeChanged: false,
    writeObservedBy: ["not_required"],
  };
}
