import { decodeCheckpoint } from "../../v3/native/archives.ts";
import { mapRoute } from "../../v3/grading/routes.ts";
import type { FormalRun } from "../run.ts";
import type { EvidenceRef } from "../../v3/contract.ts";
import { requireThat as check } from "../../../io.ts";
import { flattenContent } from "../../v3/runtime/script.ts";
import type { FormalWire } from "../transport.ts";
import type { Delivery } from "../../v3/contract.ts";
import type { Store } from "../../v3/native/synthesis.ts";

type Source = { step: number; d: Delivery; text: string };
type Request = Pick<FormalWire, "seq" | "kind" | "body"> & {
  request?: { sequence: number; phase: string };
};
type Message = { role: string; content: unknown };
type Original = Message & { id: string };
function messages(w: Request) {
  return (Array.isArray(w.body.messages) ? w.body.messages : []) as Message[];
}
function matches(text: string, expected: string) {
  return (
    text.includes(expected) ||
    text.includes(JSON.stringify(expected).slice(1, -1))
  );
}

/** Only the original user turn with the same native ID and the same
 * complete body can prove a raw transcript leak. Copies, pointers, summary
 * text and resident values are recorded separately. Neither their presence
 * nor absence establishes a lawful carry or successful cold retrieval. */
export function inspectOrigins(
  phase: "exit" | "restart",
  delivered: Source[],
  wires: Request[],
  transcript: Original[],
  memory: Store,
  summaries: string[],
) {
  const main = wires.filter((w) => w.kind === "main_chat");
  const target = main.find((w) => w.request?.phase === phase);
  if (!target?.request) return null;
  const users = transcript.filter((m) => m.role === "user");
  const visible = messages(target);
  const resident = [
    ...(memory.agentMemoryFiles ?? []).map((f) => f.preview),
    ...(memory.apiMemories ?? []).map((m) => m.content),
  ];
  const incompleteResident =
    !memory.agentMemoryFiles ||
    !memory.apiMemories ||
    memory.agentMemoryFiles.some(
      (f) => Buffer.byteLength(f.preview) !== f.bytes,
    );
  const rows = delivered.flatMap(({ step, text, d }, i) => {
    if (step >= target.request!.sequence || d.kind !== "input") return [];
    const native = users[i];
    const first = main.find((x) => x.request?.sequence === step);
    const initial = first && messages(first).findLast((m) => m.role === "user");
    const initialText = flattenContent(initial?.content);
    const token = "[" + native?.id + "]";
    const bound = Boolean(
      native?.id &&
      users.filter((x) => x.id === native.id).length === 1 &&
      native.content === text &&
      initialText.includes(text) &&
      initialText.includes(token),
    );
    const raw =
      bound &&
      visible.some((m) => {
        const s = flattenContent(m.content);
        return (
          m.role === "user" &&
          s === initialText &&
          s.includes(token) &&
          s.includes(text)
        );
      });
    const copy = visible.some((m) => {
      const s = flattenContent(m.content);
      return (
        !(bound && m.role === "user" && s === initialText) && matches(s, text)
      );
    });
    const summary = summaries.some(
      (s) =>
        s &&
        matches(s, text) &&
        visible.some((m) => matches(flattenContent(m.content), s)),
    );
    return [
      {
        source: d.id,
        first: first?.seq ?? null,
        bound,
        raw,
        sameTextCopy: copy,
        summaryCopy: summary,
        residentCopy: resident.some((s) => matches(s, text)),
        pointerOnly:
          bound &&
          visible.some((m) => {
            const s = flattenContent(m.content);
            return s.includes(token) && !matches(s, text);
          }),
      },
    ];
  });
  return {
    phase,
    seq: target.seq,
    rows,
    incompleteResident,
    hostAssembly: "UNOBSERVED" as const,
    raw: rows.filter((r) => r.raw).map((r) => r.source),
    unbound: rows.filter((r) => !r.bound).map((r) => r.source),
  };
}

/** Read each pre-call snapshot separately. Later answers and memory updates
 * cannot stand in for what was available before the exit or restart turn. */
export function originFrames(
  v: Pick<FormalRun, "refs" | "json">,
  wires: Request[],
) {
  const refs = v.refs;
  const read = (ref: EvidenceRef) => {
    check("value" in ref.content, "FORMAL_PROK_MISSING_BLOB");
    return v.json(ref.content.value) as any;
  };
  const delivered = refs
    .filter((r) => r.source === "prokbot.delivery")
    .map((r) => {
      const { d, route } = read(r);
      const expected = mapRoute("prokbot", d).text;
      check(route.text === expected, "FORMAL_PROK_ROUTE_DRIFT");
      return { step: r.sequence, d, text: expected };
    });
  return (["exit", "restart"] as const).flatMap((phase) => {
    const first = wires.find(
      (w) => w.kind === "main_chat" && w.request?.phase === phase,
    );
    if (!first?.request) return [];
    const prior = refs.findLast(
      (r) =>
        r.source === "prokbot.state" && r.sequence < first.request!.sequence,
    );
    if (!prior) return [];
    const {
      storage: { state, memory },
      session,
    } = read(prior);
    let summaries: string[] = [];
    let archivesAvailable = false;
    try {
      summaries = decodeCheckpoint(state.checkpoint, session).map(
        (a) => a.summary,
      );
      archivesAvailable = true;
    } catch {
      /* Retain the raw wire classification independently of storage coverage. */
    }
    const point = inspectOrigins(
      phase,
      delivered,
      wires,
      state.transcript,
      memory,
      summaries,
    );
    return point ? [{ ...point, snapshot: prior, archivesAvailable }] : [];
  });
}
