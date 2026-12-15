/** Stopped W4 only. Strict and diagnostic replay consume the same verified
 * calls. Step numbers order actions, wire numbers order requests within them. */
import { sha } from "../../../io.ts";
import type { Delivery } from "../../v3/contract.ts";
import type { verifyFormal } from "../journal.ts";
import type { Workload } from "../schedule/workload.ts";
import type { wireAudit } from "./audit.ts";
import { secretaryExit, type SecretaryProof } from "./exit-secretary.ts";
import { prokbotExit, type ProkbotProof } from "./exit-prokbot.ts";

type Reader = Pick<
  ReturnType<typeof verifyFormal>,
  "refs" | "checkpoints" | "json" | "load"
>;
type Calls = ReturnType<typeof wireAudit>["calls"];
export type Main = Pick<
  Calls[number],
  "seq" | "step" | "phase" | "finish" | "request" | "response" | "tools"
> & {
  messages: Record<string, unknown>[];
  raw: string;
};
export type Turn = { step: number; delivery: Delivery; main: Main[] };
export type Trace = {
  w: Workload;
  calls: Calls;
  main: Main[];
  exit: number | null;
  restart: number | null;
  recovery: number;
  followups: Turn[];
  turn(id: string): Turn;
  row<T>(source: string, step?: number): T | undefined;
  frame<T>(step: number): T | undefined;
  gap(code: string): void;
};
export type SourceExit = {
  source: string;
  first: number | null;
  following: number | null;
  bound: boolean;
  trigger: boolean;
  retrievals?: { request: number; result: number }[];
  before: number | null;
  effective: number | null;
  atExit: string;
  atRestart: string;
  renewed: number | null;
  qualifying: boolean;
};

export function windowExit(
  v: Reader,
  w: Workload,
  calls: Calls,
  proof: SecretaryProof | ProkbotProof,
) {
  const gaps = new Set<string>();
  const gap = (code: string) => {
    gaps.add(code);
  };
  const done = v.checkpoints.filter((c) => c.dispatch === "COMPLETED");
  const recovery = w.steps.findIndex((s) => s.action === "restart") + 1;
  if (
    done.length !== w.steps.length ||
    !done.every(
      (c, i) => c.sequence === i + 1 && c.phase === w.steps[i].phase,
    ) ||
    !calls.every(
      (c, i) =>
        c.seq === i + 1 &&
        c.step >= (calls[i - 1]?.step ?? 1) &&
        c.phase === w.steps[c.step - 1]?.phase,
    )
  )
    gap("ACTION_ORDER");
  function row<T>(source: string, step?: number) {
    const refs = v.refs.filter(
      (r) => r.source === source && (step === undefined || r.sequence === step),
    );
    const r = refs[0];
    if (
      refs.length === 1 &&
      "value" in r.content &&
      (step === undefined || r.phase === w.steps[step - 1]?.phase)
    )
      return v.json(r.content.value) as T;
  }
  function frame<T>(step: number) {
    const c = done[step - 1];
    return c && (v.json(c.state) as T);
  }
  const main: Main[] = calls.flatMap((c) => {
    if (c.role !== "main") return [];
    function wire(source: string, digest: string) {
      const refs = v.refs.filter(
        (r) =>
          r.source === source &&
          "value" in r.call &&
          r.call.value === "wire-" + c.seq,
      );
      const r = refs[0];
      if (
        refs.length !== 1 ||
        r.phase !== c.phase ||
        r.sequence !== c.step ||
        !("value" in r.content) ||
        r.content.value.sha256 !== digest
      )
        return;
      return v.load(r.content.value).toString();
    }
    const request = wire("capture.request", c.request);
    const raw = wire("capture.response", c.response);
    const messages = request && JSON.parse(request).messages;
    if (
      !request ||
      sha(request) !== c.request ||
      !raw ||
      sha(raw) !== c.response ||
      !Array.isArray(messages)
    ) {
      gap("MAIN_WIRE");
      return [];
    }
    return [{ ...c, messages, raw }];
  });
  const turns = w.steps.flatMap((s, i) =>
    s.action === "deliver"
      ? [
          {
            step: i + 1,
            delivery: s.delivery,
            main: main.filter((c) => c.step === i + 1),
          },
        ]
      : [],
  );
  for (const {
    step,
    delivery,
    main: [first],
  } of turns) {
    const r = row<{
      delivery: string;
      status: string;
      wireId: string;
      request: string;
    }>("formal.route", step);
    if (
      !first ||
      r?.delivery !== delivery.id ||
      r.status !== "BOUND" ||
      r.wireId !== "wire-" + first.seq ||
      r.request !== first.request
    )
      gap("FIRST_MAIN_ROUTE");
  }
  const e = main.find((c) => c.phase === "exit");
  const r = main.find((c) => c.phase === "restart");
  const followups = turns.filter(
    (t) => w.steps[t.step - 1].phase === "followup",
  );
  if (
    !e ||
    !r ||
    e.seq >= r.seq ||
    !(e.step < recovery && recovery < r.step) ||
    w.steps[recovery - 1]?.phase !== "recovery" ||
    w.steps.filter((s) => s.action === "restart").length !== 1 ||
    followups.length !== 2 ||
    !followups.every((t) => t.step > r.step && t.main[0]?.seq > r.seq)
  )
    gap("EXIT_ORDER");
  const trace: Trace = {
    w,
    calls,
    main,
    recovery,
    followups,
    gap,
    row,
    frame,
    exit: e?.seq ?? null,
    restart: r?.seq ?? null,
    turn: (id) => turns.find((t) => t.delivery.id === id)!,
  };
  const { sources, continued } =
    proof.arm === "secretary"
      ? secretaryExit(trace, proof)
      : prokbotExit(trace, proof);
  for (const source of sources)
    source.qualifying &&=
      !!e && source.effective !== null && source.effective <= e.seq;
  const candidates = sources
    .filter((s) => s.qualifying)
    .sort((a, b) => a.effective! - b.effective!);
  const witness = candidates[0] ?? null; // Stable tie-break by frozen source order.
  const work = continued.find((c) => c.completed) ?? null;
  return {
    status: gaps.size
      ? "UNRESOLVED"
      : !witness || !work
        ? "PREREQUISITE_NOT_MET"
        : "MET",
    gaps: [...gaps],
    exit: trace.exit,
    recovery,
    restart: trace.restart,
    sources,
    events: new Set(candidates.map((s) => s.effective)).size,
    maintenance: {
      summaryRequests: calls.filter((c) => c.role === "summary").length,
      ...(proof.arm === "secretary"
        ? {
            coverageCycles: proof.ordinary.distinct.length,
            coverageUpperBounds: proof.life.cuts.map((c) => c.upperBound),
          }
        : { archives: proof.life.archive.count }),
    },
    witness: witness?.source ?? null,
    continued,
    continuation: work?.step ?? null,
    twoSourceObservationsOnly: {
      pressure: proof.life.pressure,
      rawExit:
        proof.arm === "prokbot"
          ? proof.life.cuts.map((c) => c.rawExit)
          : proof.life.points.map((p) => p.rawExit),
    },
  };
}
