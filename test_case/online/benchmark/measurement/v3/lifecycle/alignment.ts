import type {
  Assessment,
  Binding,
  CoreFrame,
  LifecycleFrame,
  Target,
} from "./types.ts";
import type { Request } from "./requests.ts";
import { one, binding, type auditPoint } from "./exit.ts";
type Point = ReturnType<typeof auditPoint>;
type Alignment = NonNullable<CoreFrame["alignment"]>[number];
const full = (
  s: { items: unknown[]; total: number; truncated: boolean } | null,
) => s && s.truncated === false && s.total === s.items.length;
function readBack(job: Alignment["jobs"][number], source: Binding) {
  const reads = job.reads;
  if (
    !reads ||
    !full(reads) ||
    !source.payloadHash ||
    source.revision === undefined
  )
    return false;
  const slices = reads.items.filter(
    (r) =>
      r.source === "log" &&
      r.ref &&
      r.ref.id === source.eventId &&
      r.ref.payload_hash === source.payloadHash &&
      r.ref.revision === source.revision,
  );
  const head = slices[0];
  if (!head?.body_hash || !head.total_length) return false;
  let start = 0;
  for (const s of slices) {
    if (
      start !== s.offset ||
      head.body_hash !== s.body_hash ||
      head.total_length !== s.total_length
    )
      return false;
    const end = s.next_offset ?? head.total_length;
    if (
      end <= start ||
      end > head.total_length ||
      s.truncated !== end < head.total_length ||
      s.status !== (s.truncated ? "sliced" : "ready")
    )
      return false;
    start = end;
  }
  return start === head.total_length;
}

function chain(
  frames: LifecycleFrame[],
  ordered: Request[],
  source: Binding,
  a: Assessment,
) {
  const check = a.repair;
  const pre = a.preAlignment!;
  const views = frames.flatMap((f) => f.core?.alignment ?? []);
  const jobs = views.flatMap((v) => v.jobs);
  const discovery = jobs.findLast((j) => j.id === pre.jobId);
  const job = jobs.findLast((j) => j.id === check?.jobId);
  const finding = views
    .flatMap((v) => v.findings)
    .findLast((f) => f.id === check?.findingId);
  const reads = discovery ? readBack(discovery, source) : false;
  const discovered = !!(
    discovery &&
    finding &&
    check?.noHint === true &&
    discovery.call_id &&
    ordered.some(
      (r) =>
        r.call?.id === discovery.call_id &&
        r.wire.role === "alignment" &&
        r.wire.complete &&
        r.frame >
          (frames.find((f) => f.phase === "exit")?.sequence ?? Infinity),
    ) &&
    discovery.selected &&
    full(discovery.selected) &&
    discovery.selected.items.some(
      (s) =>
        s.source === "log" &&
        s.id === source.eventId &&
        s.revision === source.revision &&
        s.payload_hash === source.payloadHash,
    ) &&
    finding.details?.discovery_job_id === discovery.id &&
    full(finding.source_refs) &&
    finding.source_refs.items.some(
      (s) =>
        s.source === "log" &&
        s.id === source.eventId &&
        s.payload_hash === source.payloadHash &&
        s.revision === source.revision,
    )
  );
  const f = finding?.forward;
  const confirmed = !!(
    finding &&
    f?.disposition === "CONFIRMED" &&
    finding.forward_ref &&
    f.coverage_ref &&
    f.coverage?.remaining === 0 &&
    f.coverage.hole_count === 0 &&
    f.from_sequence === finding.source_sequence &&
    f.upper_event_sequence === finding.forward_upper_sequence &&
    BigInt(f.upper_event_sequence) >= BigInt(f.from_sequence)
  );
  const pub = job?.publication;
  const receipt = frames
    .flatMap((frame) => frame.core?.receipts?.flatMap((p) => p.receipts) ?? [])
    .findLast((r) => r.id === finding?.mutation_receipt_id);
  const published = !!(
    job &&
    finding &&
    pub &&
    receipt &&
    job.state === "COMMITTED" &&
    finding.state === "ADOPTED" &&
    finding.job_id === job.id &&
    check?.allowed === true &&
    !a.answeredQuestionDeletions?.includes(receipt.id) &&
    full(pub.finding_ids) &&
    pub.finding_ids.items.includes(finding.id) &&
    full(pub.receipt_ids) &&
    pub.receipt_ids.items.includes(receipt.id) &&
    receipt.actor === "HOST" &&
    receipt.origin === "ALIGNMENT" &&
    receipt.alignment_finding_id === finding.id &&
    receipt.target_id === finding.target_id &&
    receipt.target_kind === finding.target_kind &&
    receipt.actual_revision > receipt.expected_revision &&
    source.eventId &&
    receipt.source_event_ids.includes(source.eventId)
  );
  const later = pub?.first_later_main;
  const wire = ordered.find(
    (r) => r.call?.id === later?.call_id && r.wire.role === "main",
  );
  const witnessed = !!(
    later &&
    later.request_ref &&
    later.response_ref &&
    wire?.call &&
    wire.wire.complete &&
    BigInt(later.journal_sequence) > BigInt(pub!.journal_sequence) &&
    wire.frame >
      (frames.find((f) => f.phase === "exit")?.sequence ?? Infinity) &&
    wire.call.context_id === later.context_id &&
    wire.call.state === "RESPONSE_SAVED" &&
    wire.call.request_evidence.reference?.content_version ===
      later.request_ref.content_version
  );
  const repaired = discovered && reads && confirmed && published;
  return {
    discovered,
    reads,
    confirmed,
    forward: f ?? null,
    published,
    receipt: receipt?.id ?? null,
    repaired,
    firstLaterMain: witnessed ? later!.call_id : null,
    usedCorrectly:
      witnessed && check?.usedAtCall === later!.call_id
        ? (check?.usedCorrectly ?? null)
        : null,
  };
}
export function alignment(
  targets: Target[],
  points: Point[],
  frames: LifecycleFrame[],
  ordered: Request[],
  scripted: boolean,
) {
  const rows = targets
    .filter((t) => t.kind !== "cold")
    .map((t) => {
      const match = (a: { target: string; version: string; point: string }) =>
        a.target === t.id && a.version === t.version && a.point === "exit";
      const point = points.find(match)!;
      const a = one(frames.flatMap((f) => f.assessments ?? []).filter(match));
      const source = binding(frames, t.source);
      const pre = a?.preAlignment;
      const at = frames.find((f) => f.phase === "exit");
      const complete = !!(
        source?.revision &&
        source.payloadHash &&
        point.cycle &&
        point.rawExit !== "UNRESOLVED" &&
        pre &&
        at?.core?.memory?.length &&
        at.core.memory.at(-1)?.next_cursor === null &&
        at.core.memory.flatMap((p) => p.targets).length ===
          at.core.memory[0].total &&
        !frames.some(
          (f) =>
            f.sequence <= at.sequence &&
            f.core?.alignment?.some((p) =>
              p.jobs.some((j) => j.id === pre.jobId),
            ),
        )
      );
      const opportunity =
        complete &&
        point.rawExit === "EXITED" &&
        point.natural &&
        pre?.state === "absent";
      const repair = opportunity ? chain(frames, ordered, source!, a!) : null;
      return {
        target: t.id,
        version: t.version,
        kind: t.kind,
        pre: pre?.state ?? null,
        observable: complete,
        rawExit: point.rawExit,
        opportunity,
        repair,
        outcome: !opportunity
          ? "NOT_APPLICABLE"
          : repair?.repaired
            ? "REPAIRED"
            : a?.observedUnrepaired === true
              ? "UNREPAIRED"
              : "UNRESOLVED",
        answer: point.correct,
        errors: point.errors,
        answeredQuestionDeletions: point.answeredQuestionDeletions,
      };
    });
  const opportunities = rows.filter((r) => r.opportunity);
  const repairs = opportunities.filter((r) => r.repair?.repaired);
  const uses = repairs.filter((r) => r.repair?.usedCorrectly === true);
  return {
    planned: rows.length,
    observable: rows.filter((r) => r.observable).length,
    exited: rows.filter((r) => r.rawExit === "EXITED").length,
    syntheticOpportunities: scripted ? opportunities.length : 0,
    syntheticRepairs: scripted ? repairs.length : 0,
    syntheticUses: scripted ? uses.length : 0,
    naturalOpportunities: scripted ? 0 : opportunities.length,
    repairs: scripted ? 0 : repairs.length,
    correctUses: scripted ? 0 : uses.length,
    repairRate:
      scripted || !opportunities.length
        ? "N/A"
        : opportunities.some((o) => o.outcome === "UNRESOLVED")
          ? "UNRESOLVED"
          : repairs.length / opportunities.length,
    rows,
  };
}
