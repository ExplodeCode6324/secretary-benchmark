import { isDeepStrictEqual } from "node:util";
import { requireThat } from "../../../io.ts";
import { cyclesAt } from "./maintenance.ts";
import type { Request } from "./requests.ts";
import type { Binding, LifecycleFrame, Target, Trajectory } from "./types.ts";
const header = "Working memory (source history remains queryable): ";
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{White_Space}\p{P}]+/gu, "");
function strings(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  return Object.values(value).map(strings).join("\n");
}
export function one<T>(values: T[]) {
  return values.length && values.every((v) => isDeepStrictEqual(v, values[0]))
    ? values[0]
    : undefined;
}
/** Later observations can add a previously unknown identity or prove HANDLED. */
export function binding(frames: LifecycleFrame[], id: string) {
  const values = frames
    .flatMap((f) => f.bindings ?? [])
    .filter((s) => s.source === id);
  if (!values.length) return;
  const result: Binding = { source: id };
  for (const v of values) {
    for (const field of [
      "inputId",
      "eventId",
      "revision",
      "payloadHash",
    ] as const)
      if (
        result[field] !== undefined &&
        v[field] !== undefined &&
        result[field] !== v[field]
      )
        return;
    Object.assign(result, v);
  }
  return result;
}
/** Request-time views have their own cursor. S proves ancestry, while replay
 * checks the two scoped receipts, the wire-to-call mapping and the bounds.
 * Never use a different request's pages, even at an identical revision. */
function memoryAt(r: Request, frames: LifecycleFrame[]) {
  const frame = frames.find((f) => f.sequence === r.frame);
  const core = frame?.core;
  const seq = r.wire.seq;
  const revision = r.call?.projected_consciousness_revision;
  if (!frame || !core || revision === undefined) return;
  const explicit =
    core.requestMemory !== undefined ||
    frame.evidence.some(
      (e) =>
        e.source === "secretary.request-memory" ||
        e.source === "secretary.request-memory-missing",
    );
  if (explicit && !Array.isArray(core.requestMemory)) return;
  const matches = core.requestMemory?.filter((entry) => entry.seq === seq);
  const pages = explicit
    ? matches?.length === 1
      ? matches[0].pages
      : undefined
    : core.memory;
  const head = pages?.[0];
  if (
    !head ||
    !pages ||
    !head.watermark ||
    !Number.isSafeInteger(head.consciousness_revision)
  )
    return;
  if (
    revision === null &&
    (!explicit ||
      !Array.isArray(r.call?.request_evidence.semantic?.blocks) ||
      r.call?.request_evidence.semantic?.blocks?.some(
        (b) => b.kind === "working_memory",
      ))
  )
    return;
  const cursors = new Set<string>();
  const ids = new Set<string>();
  for (const [i, page] of pages.entries()) {
    if (
      !page ||
      page.diagnostics_schema_version !== "4" ||
      page.capability_version !== 4 ||
      page.memory_state_capability_version !== 1 ||
      page.consciousness_revision !== head.consciousness_revision ||
      (revision !== null && page.consciousness_revision !== revision) ||
      page.total !== head.total ||
      !isDeepStrictEqual(page.watermark, head.watermark) ||
      !Array.isArray(page.targets)
    )
      return;
    if (i === pages.length - 1) {
      if (page.next_cursor !== null) return;
    } else {
      if (
        !page.next_cursor ||
        !page.targets.length ||
        cursors.has(page.next_cursor)
      )
        return;
      cursors.add(page.next_cursor);
    }
    for (const t of page.targets) {
      const key = t.kind + ":" + t.id;
      if (
        !t.id ||
        ids.has(key) ||
        typeof t.projected !== "boolean" ||
        (revision === null && t.projected)
      )
        return;
      ids.add(key);
    }
  }
  if (ids.size !== head.total) return;
  if (!explicit) return pages;
  const link = core.links?.filter((l) => l.seq === seq);
  if (!link || link.length !== 1 || link[0].callId !== r.call?.id) return;
  const calls = core.calls?.filter((c) => c.id === link[0].callId);
  if (calls?.length !== 1) return;
  const call = calls[0];
  const ref = call?.request_evidence.reference;
  if (
    r.wire.request?.sequence !== frame.sequence ||
    call.role !== "main" ||
    call.purpose !== "MAIN" ||
    !call.session_id ||
    call.session_id !== r.call.session_id ||
    call.projected_consciousness_revision !== revision ||
    !ref ||
    ref.content_version !== r.wire.jsonSha256 ||
    ref.bytes !== String(Buffer.byteLength(JSON.stringify(r.wire.body))) ||
    ref.media_type !== "application/json"
  )
    return;
  const receipt = (source: string) =>
    one(
      frame.evidence.filter(
        (e) =>
          e.source === source &&
          e.kind === "diagnostic" &&
          e.sourceVersion === "core-v4" &&
          e.phase === r.phase &&
          e.sequence === frame.sequence &&
          "value" in e.content &&
          "value" in e.session &&
          e.session.value === call.session_id &&
          "value" in e.call &&
          e.call.value === call.id,
      ),
    );
  const read = receipt("secretary.request-memory")?.watermark;
  const done = receipt("secretary.call")?.watermark;
  if (!read || !("value" in read) || !done || !("value" in done)) return;
  const a = read.value,
    b = done.value,
    w = head.watermark,
    end = call.watermark;
  const prior = frames.findLast(
    (f) => f.sequence < frame.sequence && f.core?.overview,
  )?.core?.overview?.watermark;
  if (
    a.owner !== b.owner ||
    a.sequence > b.sequence ||
    String(a.sequence) !== w.journal_sequence ||
    a.digest !== w.journal_digest ||
    String(b.sequence) !== end.journal_sequence ||
    b.digest !== end.journal_digest ||
    w.owner_epoch !== end.owner_epoch ||
    !/^\d+$/.test(w.event_sequence) ||
    !/^\d+$/.test(end.event_sequence) ||
    BigInt(w.event_sequence) > BigInt(end.event_sequence) ||
    (a.sequence === b.sequence && !isDeepStrictEqual(w, end)) ||
    (prior &&
      (BigInt(w.journal_sequence) <= BigInt(prior.journal_sequence) ||
        BigInt(w.event_sequence) < BigInt(prior.event_sequence)))
  )
    return;
  return pages;
}
type Surface = NonNullable<LifecycleFrame["surfaces"]>[number];
function scan(
  r: Request,
  frames: LifecycleFrame[],
  target: Target,
  source: Binding | undefined,
  core: boolean,
) {
  const { wire: w, call: c } = r;
  const messages = w.body.messages;
  const surfaces = frames
    .flatMap((f) => f.surfaces ?? [])
    .filter((s) => s.seq === w.seq);
  const host = one<Surface>(surfaces);
  if (surfaces.length && !host) return null;
  if (
    !w.request ||
    !("value" in w.request.content) ||
    !w.jsonSha256 ||
    !Array.isArray(messages) ||
    !messages.length ||
    !messages.every((m) => typeof m?.role === "string") ||
    (core &&
      (!c ||
        c.sources.status !== "available" ||
        !c.request_evidence.semantic ||
        c.sources.resident_input_ids === null ||
        !source ||
        (target.speaker === "user" && !source.inputId))) ||
    host?.complete === false ||
    (!core && !host?.complete)
  )
    return null;
  const partitions = new Set([...(host?.tail ?? []), ...(host?.summary ?? [])]);
  if (
    host &&
    (partitions.size !== host.tail.length + host.summary.length ||
      [...partitions].some((i) => !Number.isInteger(i) || !messages[i]))
  )
    return null;
  const all = normalize(strings(w.body));
  const answers = (s: string) =>
    target.answers.some((a) => normalize(s).includes(normalize(a)));
  const residents = new Set<string>();
  const raw: string[] = [];
  const { messages: _, ...rest } = w.body;
  raw.push(strings(rest));
  let seenHeader = false;
  const headerItems = new Set<string>();
  const pages = core ? memoryAt(r, frames) : undefined;
  if (core && !pages) return null;
  const projected = pages?.flatMap((p) => p.targets).filter((t) => t.projected);
  for (const [i, m] of messages.entries()) {
    const text = strings(m.content);
    if (core && text.startsWith(header)) {
      if (seenHeader || m.role !== "user" || !pages?.length) return null;
      seenHeader = true;
      let data;
      try {
        data = JSON.parse(text.slice(header.length));
      } catch {
        return null;
      }
      if (!Array.isArray(data?.items) || !Array.isArray(data.commitments))
        return null;
      for (const kind of ["item", "commitment"] as const) {
        for (const row of kind === "item" ? data.items : data.commitments) {
          const id = kind === "item" ? row?.item_id : row?.id;
          if (
            !projected?.some(
              (t) =>
                t.kind === kind &&
                t.id === id &&
                t.revision === row.revision &&
                t.state === row.state,
            )
          )
            return null;
          const key = kind + ":" + id;
          if (headerItems.has(key)) return null;
          headerItems.add(key);
          if (answers(strings(row)))
            residents.add(
              kind === "commitment"
                ? "commitment-" + row.state
                : answers(row.summary ?? "")
                  ? "summary"
                  : "item",
            );
        }
      }
      if (answers(text) && !residents.size) residents.add("other-header");
    } else if (host?.summary.includes(i)) {
      if (answers(strings(m))) residents.add("summary");
    } else {
      if (host?.tail.includes(i) && answers(strings(m)))
        residents.add("protected-tail");
      raw.push(strings(m));
    }
  }
  if (
    core &&
    ((projected?.length ?? 0) !== headerItems.size ||
      (seenHeader && c?.projected_consciousness_revision == null))
  )
    return null;
  const normalized = normalize(raw.join("\n"));
  const whole = normalized.includes(normalize(target.body));
  const fragment = target.fragments.some((f) =>
    normalized.includes(normalize(f)),
  );
  const inputResident =
    source?.inputId && c
      ? c.sources.resident_input_ids!.includes(source.inputId)
      : null;
  const pointer = [source?.eventId, source?.inputId, target.source].some(
    (id) => id && strings(w.body).includes(id),
  );
  const rawAnswer = answers(normalized);
  if (rawAnswer && !residents.has("protected-tail"))
    residents.add("other-answer");
  const rawState = whole
    ? "FULL"
    : fragment
      ? "FRAGMENT"
      : inputResident
        ? "UNRESOLVED"
        : "ABSENT";
  return {
    rawState,
    memoryRevision: pages?.[0].consciousness_revision ?? null,
    memoryWatermark: pages?.[0].watermark ?? null,
    pointer,
    pointerOnly: pointer && !answers(all) && rawState === "ABSENT",
    inputResident,
    residents: [...residents],
    answerPresent: answers(all),
    protectedTail: host?.tail.length ?? null,
  };
}

export function auditPoint(
  trajectory: Trajectory,
  frames: LifecycleFrame[],
  ordered: Request[],
  core: boolean,
  target: Target,
  point: "exit" | "restart",
) {
  const source = binding(frames, target.source);
  const main = ordered.filter((r) => r.wire.role === "main");
  const n = main.findIndex((r) => r.phase === point);
  const req = main[n],
    prev = main[n - 1];
  const before = frames.filter((f) => f.sequence < req?.frame);
  const current = frames.filter((f) => f.sequence <= req?.frame);
  const phaseFrame = frames.find((f) => f.phase === point);
  const delivery = trajectory.steps.find(
    (s) => s.action === "deliver" && s.phase === point,
  );
  const transitions = current.flatMap((f) => f.transitions ?? []);
  const restarted = before.some(
    (f) =>
      f.phase === "recovery" &&
      f.transitions?.some((t) => t.kind === "restart"),
  );
  const present = !!(
    req &&
    prev &&
    req.frame === phaseFrame?.sequence &&
    delivery?.action === "deliver" &&
    ordered
      .filter((r) => r.frame === req.frame && r.wire.seq <= req.wire.seq)
      .every((r) => r.phase === point && r.wire.role) &&
    (!core || req.call?.role === "main") &&
    Array.isArray(req.wire.body.messages) &&
    req.wire.body.messages.some(
      (m) =>
        m?.role === "user" &&
        normalize(strings(m.content)).includes(
          normalize(delivery.delivery.text),
        ),
    ) &&
    (point !== "restart" || restarted) &&
    (!core ||
      (req.call?.session_id && prev.call?.session_id === req.call.session_id))
  );
  const scanned = present
    ? main.slice(0, n + 1).map((r) => scan(r, current, target, source, core))
    : [];
  const surface = scanned[n] ?? null;
  const wasRaw = scanned.slice(0, -1).some((s, i) => {
    const messages = main[i].wire.body.messages;
    return (
      s?.rawState === "FULL" &&
      Array.isArray(messages) &&
      messages.some(
        (m) =>
          m.role === target.speaker &&
          normalize(strings(m.content)).includes(normalize(target.body)),
      )
    );
  });
  const rawExit =
    !surface || surface.rawState === "UNRESOLVED"
      ? "UNRESOLVED"
      : surface.rawState !== "ABSENT"
        ? "PRESENT"
        : wasRaw
          ? "EXITED"
          : "UNRESOLVED";
  const cold =
    rawExit === "UNRESOLVED"
      ? "UNRESOLVED"
      : rawExit === "PRESENT" || surface?.answerPresent
        ? "PREREQUISITE_NOT_MET"
        : "REQUIRED";
  const ordinary = cyclesAt(before);
  const cycle = ordinary.cycles.find(
    (c) =>
      c.status === "COMPLETE" &&
      c.latest.owner.mode === "WORKING_MEMORY" &&
      c.latest.sources.items.some(
        (s) => s.id === source?.eventId && !s.withdrawn,
      ),
  );
  const pairs = scanned.flatMap((s, i) => {
    const previous = scanned[i - 1];
    if (
      !previous ||
      !["FULL", "FRAGMENT"].includes(previous.rawState) ||
      s?.rawState !== "ABSENT"
    )
      return [];
    const a = main[i - 1],
      b = main[i];
    const linked =
      !core ||
      !!(
        a.call?.session_id &&
        b.call?.session_id === a.call.session_id &&
        b.call.request_evidence.semantic?.previous_call_id === a.call.id &&
        (target.speaker === "assistant" ||
          (source?.inputId &&
            b.call.sources.exited_input_ids?.includes(source.inputId)))
      );
    const natural =
      linked &&
      transitions.some(
        (t) =>
          t.kind === "natural" &&
          t.source === target.source &&
          t.before === a.wire.seq &&
          t.after === b.wire.seq,
      );
    return [{ before: a.wire.seq, after: b.wire.seq, linked, natural }];
  });
  const natural =
    rawExit === "EXITED" &&
    pairs.at(-1)?.natural === true &&
    scanned
      .slice(main.findIndex((r) => r.wire.seq === pairs.at(-1)?.after))
      .every((s) => s?.rawState === "ABSENT") &&
    !transitions.some((t) =>
      ["compact", "reset", "cold_start", "new_session"].includes(t.kind),
    );
  const world = before.findLast((f) => f.core?.overview)?.core?.overview?.world;
  const eligibility = !core
    ? "NOT_APPLICABLE"
    : !cycle
      ? "UNRESOLVED"
      : world?.input_exit === "disabled_search_not_ready" ||
          source?.handled === false
        ? "INELIGIBLE"
        : world?.input_exit === "available" && source?.handled && natural
          ? "OBSERVED_ELIGIBLE"
          : "UNRESOLVED";
  const checks = frames
    .flatMap((f) => f.assessments ?? [])
    .filter(
      (a) =>
        a.point === point &&
        a.target === target.id &&
        a.version === target.version,
    );
  const assessment = one(checks);
  requireThat(!checks.length || assessment, "M_ASSESSMENT_CONFLICT");
  return {
    target: target.id,
    version: target.version,
    point,
    previous: prev?.wire.seq ?? null,
    first: req?.wire.seq ?? null,
    previousCall: prev?.call?.id ?? null,
    call: req?.call?.id ?? null,
    surface,
    rawExit,
    cold,
    natural,
    pairs,
    eligibility,
    cycle: cycle?.id ?? null,
    rawRead: assessment?.rawRead ?? null,
    correct: assessment?.correct ?? null,
    errors: assessment?.errors ?? null,
    answeredQuestionDeletions: assessment?.answeredQuestionDeletions ?? null,
  };
}
