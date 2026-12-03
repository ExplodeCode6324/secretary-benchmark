// The canonical child report supplies the measured facts and original role receipts.
// A planned slot can be represented before any of those records exist.
export interface ExperimentEvidence {
  repeat: number;
  parent: string | null;
  manifest: any | null;
  report: any | null;
  durationMs: number | null;
  expectedQuestionIds: string[];
  publicationSnapshots?: { workload: string; judge: string };
  canonicalIndexSha256: string | null;
}
