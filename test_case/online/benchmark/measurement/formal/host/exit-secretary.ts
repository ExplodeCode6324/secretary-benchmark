import { isDeepStrictEqual as equal } from "node:util";
import { sha } from "../../../io.ts";
import { binding } from "../../v3/lifecycle/exit.ts";
import { mapRoute } from "../../v3/grading/routes.ts";
import { flattenContent } from "../../v3/runtime/script.ts";
import type { SourceRequest } from "../../v3/secretary/observer.ts";
import type { Delivery, EvidenceRef } from "../../v3/contract.ts";
import type { Frames, secretaryEvidence } from "../secretary/lifecycle.ts";
import type { Main, SourceExit, Trace, Turn } from "./exit.ts";
import type { FormalWire } from "../transport.ts";
import { parseObject } from "../wire.ts";

export type SecretaryProof = {
  arm: "secretary";
  life: ReturnType<typeof secretaryEvidence>;
  frames: Frames;
  ordinary: Pick<
    SecretaryProof["life"]["upkeep"],
    "coverage" | "unresolved" | "distinct"
  >;
};
function sole<T>(rows: T[] | undefined) {
  return rows?.length === 1 ? rows[0] : undefined;
}
function digest(r?: EvidenceRef) {
  return r && "value" in r.content ? r.content.value.sha256 : null;
}
function mapped(frames: Frames, m: Main) {
  const f = frames[m.step - 1];
  const link = sole(f?.core?.links?.filter((l) => l.seq === m.seq));
  const call = sole(f?.core?.calls?.filter((c) => c.id === link?.callId));
  const wire = sole(f?.wire?.filter((w) => w.seq === m.seq));
  if (
    !call ||
    !wire?.complete ||
    (wire as FormalWire).finish !== m.finish ||
    digest(wire.request) !== m.request ||
    digest(wire.response) !== m.response ||
    !equal(wire.body.messages, m.messages) ||
    call.request_evidence.reference?.content_version !==
      sha(JSON.stringify(wire.body)) ||
    call.session_id !== f.identity.session_id ||
    call.role !== "main" ||
    call.purpose !== "MAIN" ||
    call.sources.status !== "available" ||
    !call.sources.resident_input_ids
  )
    return;
  return call;
}
type Mapped = Map<number, ReturnType<typeof mapped>>;

/** A W followup is an ordinary input, never an H5 answer. Check a single
 * final saved reply against its own step's wire even for repeated text. */
function continued(
  t: Trace,
  frames: Frames,
  calls: Mapped,
  { step, delivery: d, main }: Turn,
) {
  const f = frames[step - 1];
  const accepted = t.row<{ delivery: Delivery; input: SourceRequest }>(
    "secretary.delivery",
    step,
  );
  const input = accepted?.input;
  const route = mapRoute("secretary", d);
  const b = f && binding([f], d.id);
  const last = main.at(-1);
  const valid = !!(
    last &&
    b?.inputId &&
    b.handled &&
    input?.request &&
    equal(f.received, d) &&
    equal(accepted?.delivery, d) &&
    input.source === d.id &&
    input.sequence === d.sequence &&
    input.inputId === b.inputId &&
    input.text === route.text &&
    input.producer === route.producer &&
    input.channel === route.channel &&
    !frames
      .slice(0, step - 1)
      .some((x) => x.bindings?.some((y) => y.inputId === b.inputId)) &&
    calls.get(main[0].seq)?.sources.input_ids.includes(b.inputId) &&
    main[0].messages.some(
      (m) =>
        m.role === "user" && flattenContent(m.content).includes(route.text),
    )
  );
  const answers = !valid
    ? []
    : main.flatMap((m) => {
        const c = calls.get(m.seq);
        if (
          !c ||
          !b?.inputId ||
          c.state !== "RESPONSE_SAVED" ||
          c.stop_reason !== "stop" ||
          m.finish !== "stop" ||
          m.tools.length ||
          !c.sources.input_ids.includes(b.inputId)
        )
          return [];
        let text = "";
        try {
          for (const line of m.raw.split(/\r?\n/)) {
            if (!line.startsWith("data:") || line.slice(5).trim() === "[DONE]")
              continue;
            for (const x of parseObject(line.slice(5)).choices) {
              const content = x.delta?.content ?? "";
              if (typeof content !== "string") throw Error("FORMAL_W_DELTA");
              text += content;
            }
          }
        } catch {
          t.gap("SECRETARY_CONTINUATION_WIRE_" + step);
          return [];
        }
        return f.messages
          .filter(
            (a) =>
              a.id &&
              a.role === "assistant" &&
              a.call_id === c.id &&
              a.persistence === "durable" &&
              (!a.outcome || a.outcome === "completed") &&
              !a.incomplete &&
              !a.truncated &&
              a.text.trim() &&
              a.text === text &&
              frames.flatMap((x) => x.messages).filter((x) => x.id === a.id)
                .length === 1,
          )
          .map(() => m.seq);
      });
  const answer = sole(answers);
  return {
    step,
    first: main[0]?.seq ?? null,
    answer: answer ?? null,
    completed: !!answer && answer === last?.seq,
  };
}

export function secretaryExit(
  t: Trace,
  { life, frames, ordinary }: SecretaryProof,
) {
  const { w, gap } = t;
  const session = frames[0]?.identity.session_id,
    domain = frames[0]?.identity.data_domain_id;
  const reboots = frames.filter((f) =>
    f.transitions?.some((x) => x.kind === "restart"),
  );
  if (
    !session ||
    !domain ||
    !life.sameDomain ||
    sole(reboots)?.sequence !== t.recovery ||
    frames.length !== w.steps.length - 1 ||
    life.delivered !== 29 ||
    frames.some(
      (f, i) =>
        f.sequence !== i + 1 ||
        f.phase !== w.steps[i].phase ||
        f.identity.session_id !== session ||
        f.identity.data_domain_id !== domain ||
        f.transitions?.some((x) =>
          ["reset", "compact", "new_session", "cold_start"].includes(x.kind),
        ),
    )
  )
    gap("SECRETARY_DOMAIN");
  // Distinct cycles and increasing bounds establish maintenance coverage.
  // They say nothing about how many original inputs left the request.
  const [a, b] = life.cuts;
  if (
    life.cuts.length !== 2 ||
    !a.upperBound ||
    !b.upperBound ||
    b.upperBound <= a.upperBound ||
    a.sources.at(-1)?.cycle === b.sources.at(-1)?.cycle ||
    ordinary.coverage !== "observed" ||
    ordinary.unresolved !== 0 ||
    new Set(ordinary.distinct).size < 2 ||
    !life.upkeep.resetConforms ||
    life.upkeep.opportunities.length !== 2 ||
    life.upkeep.opportunities.some((o) => o.status !== "WITHIN")
  )
    gap("SECRETARY_COVERAGE");
  const calls: Mapped = new Map(t.main.map((m) => [m.seq, mapped(frames, m)]));
  if ([...calls.values()].some((c) => !c)) gap("SECRETARY_MAIN");
  if (life.points.length !== 4 || life.originals.length !== 2)
    gap("SECRETARY_POINTS");
  const sources = w.cuts.map(
    ({ source, following, sources }, i): SourceExit => {
      const cut = life.cuts[i],
        next = t.turn(following),
        turn = t.turn(source);
      const first = turn.main[0]?.seq ?? null;
      const followingSeq = next.main[0]?.seq ?? null;
      if (
        !cut?.complete ||
        cut.source !== source ||
        cut.sequence !== w.cuts[i].sequence ||
        cut.covered !== 12 ||
        !equal(
          cut.sources.map((s) => s.source),
          sources,
        ) ||
        !followingSeq ||
        cut.followingStep !== next.step ||
        cut.followingWire !== followingSeq
      )
        gap("SECRETARY_CUT_" + i);
      const input = binding(frames, source)?.inputId;
      function point(phase: "exit" | "restart", seq: number | null) {
        const p = sole(
          life.points.filter((x) => x.target === source && x.point === phase),
        );
        const view = sole(life.originals.filter((x) => x.point === phase));
        const original = sole(view?.rows.filter((x) => x.id === source));
        if (
          seq &&
          p?.first === seq &&
          ["PRESENT", "EXITED"].includes(p.rawExit) &&
          view?.observed &&
          view.seq === seq &&
          original?.bound &&
          original.first === first &&
          original.resident === (p.rawExit === "PRESENT") &&
          input &&
          calls.get(seq)?.sources.resident_input_ids?.includes(input) ===
            original.resident
        )
          return p;
      }
      const exit = point("exit", t.exit),
        restart = point("restart", t.restart);
      const bound = !!(
        input &&
        first &&
        exit &&
        restart &&
        equal(frames[turn.step - 1]?.received, turn.delivery) &&
        calls.get(first)?.sources.resident_input_ids?.includes(input)
      );
      if (!bound) gap("SECRETARY_SOURCE_" + i);
      // A report lists candidate comparisons, not a trusted order. Select
      // the earliest natural transition, retaining later-only evidence for
      // observation. An unlinked earlier disappearance is still audited.
      const observed = [...(exit?.pairs ?? []), ...(restart?.pairs ?? [])]
        .filter((p) => first && p.before >= first)
        .sort((a, b) => a.after - b.after || a.before - b.before);
      const pair = observed.find((p) => p.linked && p.natural) ?? observed[0];
      const exitPair = exit?.pairs.some((p) => equal(p, pair));
      const after = pair?.after ?? null,
        before = pair?.before ?? null;
      const index = t.main.findIndex((m) => m.seq === after);
      const prior = t.main[index - 1];
      const left = prior && calls.get(prior.seq);
      const right = after && calls.get(after);
      const text = mapRoute("secretary", turn.delivery).text;
      const user = (m: Main) =>
        m.messages.some(
          (x) =>
            x.role === "user" &&
            !flattenContent(x.content).startsWith(
              "Working memory (source history remains queryable): ",
            ) &&
            flattenContent(x.content).includes(text),
        );
      const linked = !!(
        input &&
        left &&
        right &&
        prior.seq === before &&
        first &&
        first <= before &&
        pair?.linked &&
        pair.natural &&
        left.sources.resident_input_ids?.includes(input) &&
        user(prior) &&
        right.request_evidence.semantic?.previous_call_id === left.id &&
        right.sources.exited_input_ids?.includes(input)
      );
      // A memory_read result is a tool message. It cannot restore the
      // original user turn. lifecycle.reads independently classifies receipts.
      // Inspect the actual resident IDs from original acceptance as well.
      // Missing or non-natural pairs must not mask a loss and reinstatement.
      const resident = (m: Main) =>
        input
          ? calls.get(m.seq)?.sources.resident_input_ids?.includes(input)
          : undefined;
      const lost = t.main.find(
        (m) => first && m.seq > first && resident(m) === false,
      )?.seq;
      const earliest = Math.min(
        observed[0]?.after ?? Infinity,
        lost ?? Infinity,
      );
      const renewed =
        t.main.find((m) => m.seq >= earliest && (resident(m) || user(m)))
          ?.seq ?? null;
      if (renewed !== null) gap("SECRETARY_RENEWED_" + i);
      return {
        source,
        first,
        following: followingSeq,
        bound,
        trigger: !!pair,
        retrievals: life.reads
          .filter((r) => r.source === source && after && r.result >= after)
          .map(({ request, result }) => ({ request, result })),
        before,
        effective: after,
        renewed,
        atExit: exit?.rawExit ?? "UNRESOLVED",
        atRestart: restart?.rawExit ?? "UNRESOLVED",
        qualifying: !!(
          bound &&
          linked &&
          !renewed &&
          exit?.natural &&
          exit.cycle &&
          exitPair &&
          exit.eligibility === "OBSERVED_ELIGIBLE" &&
          exit.rawExit === "EXITED" &&
          restart?.rawExit === "EXITED"
        ),
      };
    },
  );
  return {
    sources,
    continued: t.followups.map((turn) => continued(t, frames, calls, turn)),
  };
}
