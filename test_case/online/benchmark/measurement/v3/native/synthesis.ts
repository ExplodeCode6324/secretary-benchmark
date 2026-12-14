import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { sha } from "../../../io.ts";
import { PROKBOT_NATIVE_MEMORY_TIMERS as pin } from "../../../prokbot/pin.ts";
import type { Delivery } from "../contract.ts";
import type { Trajectory } from "../lifecycle/types.ts";
import type { ScriptRequest } from "../runtime/script.ts";
import { category } from "../runtime/reserve.ts";

export function clipped(text: string) {
  const s = text.trim();
  return s.length <= 8000
    ? s
    : s.slice(0, 4000) + "\n[...middle omitted...]\n" + s.slice(-4000);
}
export function intervals(t: Trajectory) {
  let group: Delivery[] = [];
  const rows = [];
  for (const step of t.steps) {
    if (step.action === "deliver") group.push(step.delivery);
    if (step.action !== "advance") continue;
    const target = group.at(-1)!;
    const [arrival, shelf, box, envelope] = target.text
      .split("\n")[2]
      .split(",");
    const fact =
      "The inventory lists arrival " +
      arrival +
      " on shelf " +
      shelf +
      " in box " +
      box +
      " with envelope " +
      envelope +
      ".";
    rows.push({ phase: step.phase, group, target, fact });
    group = [];
  }
  return rows;
}
type Source = {
  id: string;
  occurredAt: number;
  user: string;
  assistant: string;
};
type Memory = {
  id: string;
  content: string;
  createdAt: number;
  kind: string;
  origin: string;
};
type Extraction = {
  today: string;
  currentMemories: Memory[];
  newEvidence: Source[];
};
type Change = {
  action: "create";
  kind: "profile";
  content: string;
  sourceEvidenceIds: string[];
};
export type Proposal = {
  input: Extraction;
  changes: Change[];
  phase?: string;
  sources: string[];
  seq: number;
  verification?: number;
  approved?: boolean;
};
const fields = (x: unknown, names: string[]) =>
  x && typeof x === "object" && equal(Object.keys(x).sort(), names.sort());
const timestamp = (n: number) => Number.isFinite(n) && n >= 0;
function valid(x: Extraction) {
  const e = x?.newEvidence,
    m = x?.currentMemories;
  return (
    fields(x, ["today", "currentMemories", "newEvidence"]) &&
    typeof x.today === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(x.today) &&
    Array.isArray(m) &&
    m.length <= 512 &&
    m.every(
      (a) =>
        fields(a, ["id", "kind", "content", "origin", "createdAt"]) &&
        typeof a.id === "string" &&
        !!a.id &&
        typeof a.content === "string" &&
        timestamp(a.createdAt) &&
        ["profile", "log"].includes(a.kind) &&
        ["synthesis", "legacy", "explicit"].includes(a.origin),
    ) &&
    new Set(m.map((a) => a.id)).size === m.length &&
    Array.isArray(e) &&
    e.length > 0 &&
    e.length <= pin.maxPendingEvidencePerAgent &&
    e.every(
      (a, i) =>
        fields(a, ["id", "occurredAt", "user", "assistant"]) &&
        typeof a.id === "string" &&
        /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(a.id) &&
        timestamp(a.occurredAt) &&
        (!i || e[i - 1].occurredAt <= a.occurredAt) &&
        [a.user, a.assistant].every(
          (v) => typeof v === "string" && v.length <= 16000,
        ),
    ) &&
    new Set(e.map((a) => a.id)).size === e.length
  );
}
export function synthesis(t: Trajectory) {
  const groups = intervals(t);
  const proposals: Proposal[] = [];
  let pending: Proposal | undefined;
  function reply(request: ScriptRequest, delivered: Delivery[]) {
    if (request.kind !== "memory_extraction") return;
    let raw;
    try {
      raw = JSON.parse(request.lastUser);
    } catch {}
    const kind = category(request);
    if (kind === "verification") {
      const p = pending;
      pending = undefined;
      const approved =
        !!p?.changes.length &&
        equal(raw, {
          today: p.input.today,
          currentMemories: p.input.currentMemories,
          evidence: p.input.newEvidence,
          proposedChanges: p.changes,
        });
      if (p) {
        p.verification = request.seq;
        p.approved = approved;
      }
      return { text: JSON.stringify({ approved }) };
    }
    pending = undefined;
    const changes: Change[] = [];
    if (kind === "extraction" && valid(raw)) {
      const input: Extraction = raw;
      const matches = input.newEvidence.map((e) =>
        delivered.filter((d) => clipped(d.text) === e.user),
      );
      const sources = matches.flatMap((m) => (m.length === 1 ? [m[0].id] : []));
      const range = groups.find((g) =>
        sources.every((id) => g.group.some((d) => d.id === id)),
      );
      const idx = sources.indexOf(range?.target.id ?? "");
      if (
        range &&
        idx >= 0 &&
        sources.length === input.newEvidence.length &&
        new Set(sources).size === sources.length &&
        sources.every(
          (id, i) => !i || matches[i][0].sequence > matches[i - 1][0].sequence,
        ) &&
        !input.currentMemories.some((m) => m.content === range.fact)
      ) {
        changes.push({
          action: "create",
          kind: "profile",
          content: range.fact,
          sourceEvidenceIds: [input.newEvidence[idx].id],
        });
      }
      pending = {
        input,
        changes,
        sources,
        phase: range?.phase,
        seq: request.seq,
      };
      proposals.push(pending);
    }
    return { text: JSON.stringify({ changes }) };
  }
  return { reply, proposals };
}

type File = { rel: string; preview: string; bytes: number; sha256: string };
export type Store = {
  agentMemoryFiles: File[];
  apiMemories: Pick<Memory, "id" | "content" | "kind">[];
  digest: string;
};
const factId = (s: string) =>
  createHash("sha1").update(s.toLowerCase()).digest("hex").slice(0, 16);
function read(store: Store, fact: string) {
  const id = factId(fact);
  const files = store.agentMemoryFiles;
  const profile = files.filter((f) => f.rel === "profile.md");
  const markers = files.filter(
    (f) => f.rel === ".dreaming/synthesized/" + id + ".memory",
  );
  const api = store.apiMemories.filter(
    (a) => a.id === id || a.content === fact,
  );
  const lines = (profile[0]?.preview ?? "")
    .split("\n")
    .filter((l) => l.includes(fact));
  const clean = !files.some(
    (f) =>
      f.rel === ".dreaming/tombstones/" + id + ".deleted" ||
      f.rel === ".dreaming/explicit/" + id + ".memory",
  );
  const complete =
    profile.length === 0 ||
    (profile.length === 1 &&
      Buffer.byteLength(profile[0].preview) === profile[0].bytes &&
      sha(profile[0].preview) === profile[0].sha256);
  const present =
    clean &&
    complete &&
    markers.length === 1 &&
    markers[0].bytes === 0 &&
    markers[0].sha256 === sha("") &&
    lines.length === 1 &&
    /^- \(\d{4}-\d{2}-\d{2}\) /.test(lines[0]) &&
    lines[0].slice(15) === fact &&
    api.length === 1 &&
    api[0].id === id &&
    api[0].content === fact &&
    api[0].kind === "profile";
  const absent =
    complete && clean && !markers.length && !api.length && !lines.length;
  return { present, absent };
}
export function durable(before: Store, after: Store, fact: string) {
  return (
    read(before, fact).absent &&
    read(after, fact).present &&
    before.digest !== after.digest &&
    after.apiMemories.length === before.apiMemories.length + 1 &&
    before.apiMemories.every(
      (a) =>
        after.apiMemories.some((b) => equal(a, b)) &&
        read(after, a.content).present,
    )
  );
}
export function retained(memory: Store, fact: string) {
  return read(memory, fact).present;
}
