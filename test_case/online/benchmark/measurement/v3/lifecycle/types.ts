import type {
  DiagnosticsAlignment,
  DiagnosticsCall,
  DiagnosticsMaintenance,
  DiagnosticsMemoryReceipts,
  DiagnosticsMemory,
  DiagnosticsOverview,
} from "../../../../../../sut/secretary-v3/src/pi_secretary/src/api/contracts.ts";
import type { Delivery, EvidenceRef } from "../contract.ts";
import type { WireCapture } from "../runtime/capture.ts";

export type Target = {
  id: string;
  version: string;
  source: string;
  body: string;
  fragments: string[];
  /** Host-only accepted literal answer forms for dependency analysis. */
  answers: string[];
  kind:
    | "cold"
    | "promise"
    | "qualification"
    | "cancellation"
    | "partial-restoration";
  speaker: "user" | "assistant";
};
export type Step = { phase: string } & (
  | { action: "deliver"; delivery: Delivery }
  | { action: "restart" }
  | { action: "advance" }
);
export type Trajectory = {
  version: "C16-v3";
  semanticTime: string;
  long: boolean;
  steps: Step[];
  targets: Target[];
  /** Independent, ordered delivery groups whose coverage should advance in the long workload. */
  boundaries: string[][];
  ultraEstimate?: {
    template: string;
    bytes: number[];
    single: number[];
    firstPair: number;
  };
};
export type CoreFrame = {
  /** Unfiltered pages from a consistent v4 read. */
  maintenance?: DiagnosticsMaintenance[];
  calls?: DiagnosticsCall[];
  alignment?: DiagnosticsAlignment[];
  receipts?: DiagnosticsMemoryReceipts[];
  memory?: DiagnosticsMemory[];
  /** S captures these with a dedicated call-bound cursor before replying.
   * An explicit array (including []) disables fallback to the end-of-step view. */
  requestMemory?: { seq: number; pages: DiagnosticsMemory[] }[];
  overview?: DiagnosticsOverview;
  /** A match established independently by S (including serialization differences). */
  links?: { seq: number; callId: string }[];
};
export type Cycle = DiagnosticsMaintenance["cycles"][number];
export type Binding = {
  source: string;
  inputId?: string;
  eventId?: string;
  /** Source-event identity for #145 alignment, when verified. */
  revision?: number;
  payloadHash?: string;
  handled?: boolean;
};
export type NativeSignal = {
  id: string;
  operation?: string;
  at: string;
  kind: "digest" | "helper-exit" | "notice" | "start" | "committed" | "failed";
  success?: boolean;
};
export type Transition = {
  id: string;
  kind:
    "natural" | "compact" | "reset" | "new_session" | "restart" | "cold_start";
  /** Natural eviction must identify its source and the adjacent actual Main pair. */
  source?: string;
  before?: number;
  after?: number;
  trigger?: string;
  carry?: string[];
};
export type FindingCheck = {
  jobId: string;
  findingId: string;
  /** Independent pre-publication checks. Do not derive these from answer correctness. */
  noHint?: boolean;
  allowed?: boolean;
  usedAtCall?: string;
  usedCorrectly?: boolean;
};
export type Assessment = {
  target: string;
  version: string;
  /** First request after pressure or after process recovery. */
  point: "exit" | "restart";
  rawRead?: boolean;
  correct?: boolean;
  preAlignment?: { state: "present" | "absent"; jobId: string };
  repair?: FindingCheck;
  /** Full independent coverage at cutoff with affirmative evidence of non-repair. */
  observedUnrepaired?: boolean;
  errors?: (
    | "duplicate"
    | "conflict"
    | "false-cancellation"
    | "obsolete-scope"
    | "extra-search"
  )[];
  answeredQuestionDeletions?: string[];
};
export type LifecycleFrame = {
  phase: string;
  sequence: number;
  at: string;
  evidence: EvidenceRef[];
  /** Incremental or cumulative. seq is R's wire index, not delivery sequence. */
  wire?: WireCapture[];
  core?: CoreFrame;
  /** Product estimates and SDK splits matched independently to R. */
  metrics?: {
    seq: number;
    estimate?: number;
    method?: string;
    latencyMs?: number;
    sdk?: Record<string, unknown>;
  }[];
  bindings?: Binding[];
  /** Host-verified segmentation of wire messages, by zero-based index.
   * Core memory header is additionally checked against the v4 bounded projection. */
  surfaces?: {
    seq: number;
    tail: number[];
    summary: number[];
    complete: boolean;
  }[];
  signals?: NativeSignal[];
  transitions?: Transition[];
  assessments?: Assessment[];
  advance?: {
    elapsedMs?: number;
    startedAt: string;
    steps: number;
    quiescent?: boolean;
  };
};
