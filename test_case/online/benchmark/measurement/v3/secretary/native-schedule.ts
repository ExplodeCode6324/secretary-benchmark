// Pure projection for the worker and for replay of the sealed revisions.
// Extraction jobs can be shared. Core joins them by source key via the
// cycle's extraction_job_ids, not by the optional Main loop owner_id.
import type {
  CompactionJob,
  MaintenanceCycle,
  MemoryExtractionJob,
} from "../../../../../../sut/secretary-v3/src/pi_secretary/src/contracts.ts";

type Work = CompactionJob | MaintenanceCycle | MemoryExtractionJob;
type Row = Pick<Work, "record_type" | "id" | "revision" | "state"> & {
  next_attempt_at: string | null;
  owner_id?: string;
  extraction_job_ids?: string[];
  merge_next_attempt_at?: string | null;
};
function due(value: string | null | undefined) {
  if (!value) return NaN;
  const n = Date.parse(value);
  return Number.isSafeInteger(n) && new Date(n).toISOString() === value
    ? n
    : NaN;
}

export function nativeSchedule(
  session: string,
  prefix: number,
  compactions: CompactionJob[],
  maintenance: MaintenanceCycle[],
  extractions: MemoryExtractionJob[],
) {
  const jobs = compactions.filter(
    (j) =>
      j.session_id === session &&
      j.mode === "WORKING_MEMORY" &&
      (j.source_start_sequence ?? 0) === prefix &&
      j.state !== "COMMITTED" &&
      j.state !== "STALE",
  );
  const cycles = maintenance.filter(
    (c) =>
      c.session_id === session &&
      c.owner_type === "CompactionJob" &&
      c.state === "PENDING" &&
      (c.source_start_sequence === prefix ||
        jobs.some((j) => j.id === c.owner_id)),
  );
  if (!jobs.length || jobs.length !== cycles.length) return null;
  const rows: Row[] = [];
  const times: number[] = [];
  const seen = new Set<string>();
  function add(r: Work, extra: Partial<Row> = {}) {
    const { record_type, id, revision, state, next_attempt_at } = r;
    rows.push({
      record_type,
      id,
      revision,
      state,
      next_attempt_at: next_attempt_at ?? null,
      ...extra,
    });
    if (!id || !Number.isSafeInteger(revision) || revision < 1) times.push(NaN);
  }
  for (const job of jobs) {
    const matches = cycles.filter((c) => c.owner_id === job.id);
    const cycle = matches[0];
    if (
      job.state !== "FAILED" ||
      job.source_start_sequence !== prefix ||
      matches.length !== 1 ||
      cycle.source_start_sequence !== prefix ||
      cycle.source_end_sequence !== job.source_end_sequence ||
      new Set(cycle.extraction_job_ids).size !== cycle.extraction_job_ids.length
    )
      return null;
    add(job);
    add(cycle, {
      owner_id: job.id,
      extraction_job_ids: [...cycle.extraction_job_ids].sort(),
    });
    const attempts: number[] = [];
    const linked = extractions.filter(
      (e) =>
        e.session_id === session &&
        !e.repaired_by &&
        e.source_keys.some((k) => cycle.required_source_keys.includes(k)),
    );
    if (
      linked.length !== cycle.extraction_job_ids.length ||
      cycle.required_source_keys.some(
        (k) => linked.filter((e) => e.source_keys.includes(k)).length > 1,
      )
    )
      return null;
    for (const id of cycle.extraction_job_ids) {
      const e = linked.find((row) => row.id === id);
      if (!e || (e.state !== "FAILED" && e.state !== "SUCCEEDED")) return null;
      if (!seen.has(id)) {
        seen.add(id);
        add(e, { merge_next_attempt_at: e.merge_next_attempt_at ?? null });
      }
      const next = e.merge_next_attempt_at ?? e.next_attempt_at;
      if (next != null || !e.merged) attempts.push(due(next));
      if (e.next_attempt_at != null) times.push(due(e.next_attempt_at));
    }
    const ownerDue = due(job.next_attempt_at);
    const cycleDue = due(cycle.next_attempt_at);
    if (cycleDue !== (attempts.length ? Math.min(...attempts) : ownerDue))
      return null;
    times.push(ownerDue, cycleDue, ...attempts);
  }
  const earliestDue = Math.min(...times);
  const key = (r: Row) => r.record_type + ":" + r.id;
  if (
    !Number.isSafeInteger(earliestDue) ||
    new Set(rows.map(key)).size !== rows.length
  )
    return null;
  rows.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  return { rows, earliestDue };
}
