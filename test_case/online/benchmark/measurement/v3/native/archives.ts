import { flattenContent } from "../runtime/script.ts";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat, sha } from "../../../io.ts";
import type { Trajectory, Target } from "../lifecycle/types.ts";
import type { WireCapture } from "../runtime/index.ts";
import type { Delivery } from "../contract.ts";

type Blob = { id: string; base64: string };
type Archive = Blob & {
  summary: string;
  windowTail: number;
  summaryMessage: Blob;
  messages: Blob[];
};
export type Checkpoint = {
  agentId: string;
  at: string;
  rootId: string;
  rootBase64: string;
  selfSummaryCount: number;
  turnIds: string[];
  archives: Archive[];
  error?: string;
};
function bytes(base64: string) {
  const b = Buffer.from(base64, "base64");
  requireThat(b.toString("base64") === base64, "X_BASE64");
  return b;
}
function checked(blob: Blob) {
  const b = bytes(blob.base64);
  requireThat(sha(b) === blob.id, "X_ARCHIVE_DIGEST");
  return b;
}
// Read the pinned protobuf wire types without loading private Host code.
function decode(b: Buffer) {
  let pos = 0;
  const parts = new Map<number, (Buffer | number)[]>();
  function integer() {
    let n = 0n;
    for (let i = 0; i < 10 && pos < b.length; i++) {
      const byte = b[pos++];
      n |= BigInt(byte & 127) << BigInt(i * 7);
      if (!(byte & 128)) return Number(n);
    }
    throw Error("X_PROTOBUF_INTEGER");
  }
  while (pos < b.length) {
    const tag = integer(),
      field = Math.floor(tag / 8),
      type = tag % 8;
    requireThat(
      field > 0 && Number.isSafeInteger(tag) && [0, 1, 2, 5].includes(type),
      "X_PROTOBUF_TAG",
    );
    const list = parts.get(field) ?? [];
    if (type === 0) list.push(integer());
    else {
      const len = type === 1 ? 8 : type === 5 ? 4 : integer();
      requireThat(pos + len <= b.length, "X_PROTOBUF_TRUNCATED");
      list.push(b.subarray(pos, pos + len));
      pos += len;
    }
    parts.set(field, list);
  }
  const buffers = (n: number) =>
    (parts.get(n) ?? []).map((v) => {
      requireThat(Buffer.isBuffer(v), "X_PROTOBUF_BYTES");
      return v;
    });
  const scalar = (n: number) => {
    const list = parts.get(n) ?? [];
    requireThat(list.length <= 1, "X_PROTOBUF_SCALAR");
    return list[0] ?? 0;
  };
  const ids = (n: number) => buffers(n).map((v) => v.toString("hex"));
  return { ids, scalar, buffers };
}
function text(b: Buffer) {
  return new TextDecoder("utf-8", { fatal: true }).decode(b);
}
function strings(x: any): string {
  if (typeof x === "string") return x;
  if (!x || typeof x !== "object") return "";
  return Object.values(x).map(strings).join("\n");
}
const summary = "Synthetic conversation summary.";
export function decodeCheckpoint(c: Checkpoint, bot: string) {
  requireThat(
    !c.error && c.agentId === bot && !!bot && !!c.rootId && !!c.rootBase64,
    "X_CHECKPOINT",
  );
  const raw = bytes(c.rootBase64);
  requireThat(sha(raw) === c.rootId, "X_ROOT_DIGEST");
  const root = decode(raw);
  const ids = c.archives.map((a) => a.id);
  requireThat(
    equal(root.ids(8), c.turnIds) &&
      equal(root.ids(13), ids) &&
      new Set(ids).size === ids.length &&
      root.scalar(17) === c.selfSummaryCount,
    "X_ROOT_REFS",
  );
  return c.archives.map((a) => {
    const decoded = decode(checked(a)),
      payload = decoded.buffers(2);
    requireThat(
      equal(
        decoded.ids(1),
        a.messages.map((m) => m.id),
      ) &&
        equal(decoded.ids(4), [a.summaryMessage.id]) &&
        decoded.scalar(3) === a.windowTail &&
        payload.length === 1 &&
        text(payload[0]) === a.summary,
      "X_ARCHIVE_REFS",
    );
    const parse = (m: Blob) => JSON.parse(text(checked(m)));
    const message = parse(a.summaryMessage);
    return {
      id: a.id,
      summary: a.summary,
      windowTail: a.windowTail,
      message,
      messages: a.messages.map(parse),
    };
  });
}
type RecordAt = { step: number; bot: string; checkpoint: Checkpoint };
export function compactions(
  records: RecordAt[],
  wire: WireCapture[],
  ds: Delivery[],
  transcript: any[],
  // Formal runs bind each native archive to its own captured summary response.
  // Omit this argument only for the historical scripted replay.
  returnedSummaries?: ReadonlyMap<number, string>,
) {
  const mains = wire.filter((w) => w.kind === "main_chat"),
    requests = wire.filter((w) => w.kind === "compaction_summary");
  let complete = records.length > 0;
  const archives: (ReturnType<typeof decodeCheckpoint>[number] & {
    step: number;
  })[] = [];
  for (const { step, bot, checkpoint } of records) {
    try {
      const snapshot = decodeCheckpoint(checkpoint, bot);
      requireThat(
        equal(
          snapshot.slice(0, archives.length).map((a) => a.id),
          archives.map((a) => a.id),
        ),
        "X_ARCHIVE_PREFIX",
      );
      archives.push(
        ...snapshot.slice(archives.length).map((a) => ({ ...a, step })),
      );
    } catch {
      complete = false;
    }
  }
  let through = -1,
    prior = 0;
  const history = transcript.filter((m) => m.role === "user");
  const rows = archives.map((a) => {
    const parts = a.messages
      .filter((m) => m.role === "user")
      .map((m) => flattenContent(m.content));
    const sources = ds.filter(
      (d, i) =>
        history[i]?.content === d.text &&
        parts.some(
          (p: string) =>
            p.includes(d.text) && p.includes("[" + history[i].id + "]"),
        ),
    );
    const matches = requests.filter(
      (w) =>
        w.seq > prior &&
        w.request?.sequence === a.step &&
        sources.every((d) =>
          parts.some(
            (p) =>
              p.includes(d.text) &&
              (w.body.messages as any[]).some(
                (m) => m.role === "user" && strings(m.content) === p,
              ),
          ),
        ),
    );
    const match = matches.length === 1 ? matches[0] : undefined;
    const before = match ? mains.findLast((w) => w.seq < match.seq) : undefined;
    const next = match ? requests.find((w) => w.seq > match.seq) : undefined;
    const message = strings(a.message?.content);
    const expected = returnedSummaries
      ? match && returnedSummaries.get(match.seq)?.trim()
      : summary;
    const adopted =
      match &&
      mains.find(
        (w) =>
          w.seq > match.seq &&
          (!next || w.seq < next.seq) &&
          (w.body.messages as any[]).some(
            (m) => m.role === a.message.role && strings(m.content) === message,
          ) &&
          sources.some((d) => !strings(w.body).includes(d.text)),
      );
    // Native archives include a protected tail. Only advance through the prefix
    // that really left the next Main, never through every archived message.
    const removed = adopted
      ? sources.filter((d) => !strings(adopted.body).includes(d.text))
      : [];
    const retained = sources.slice(removed.length);
    const valid = !!(
      match &&
      before &&
      adopted &&
      removed.length &&
      removed[0].sequence > through &&
      equal(removed, sources.slice(0, removed.length)) &&
      removed.every((d) => strings(before.body).includes(d.text)) &&
      sources.every(
        (d) => parts.filter((p: string) => p.includes(d.text)).length === 1,
      ) &&
      expected &&
      a.summary.includes(expected) &&
      message.includes(expected) &&
      a.message.providerOptions?.cursor?.isSummary === true
    );
    if (valid) {
      through = removed.at(-1)!.sequence;
      prior = match!.seq;
    }
    return {
      id: a.id,
      step: a.step,
      sources: removed.map((d) => d.id),
      retained: retained.map((d) => d.id),
      request: match?.seq ?? null,
      adopted: adopted?.seq ?? null,
      windowTail: a.windowTail,
      valid,
    };
  });
  return {
    complete:
      complete && rows.length === requests.length && rows.every((r) => r.valid),
    count: rows.filter((r) => r.valid).length,
    requested: requests.length,
    rows,
  };
}

const normalized = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ");
export function scanMain(w: WireCapture, target: Target, pointer: string) {
  const { messages, ...rest } = w.body;
  const all = normalized(strings(w.body));
  const full = all.includes(normalized(target.body));
  const fragments = target.fragments.filter((f) => all.includes(normalized(f)));
  const answer = target.answers.some((f) => all.includes(normalized(f)));
  const pointers = [target.source, pointer ? "[" + pointer + "]" : ""].some(
    (id) => !!id && all.includes(normalized(id)),
  );
  const valid =
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.every(
      (m) =>
        ["system", "developer", "assistant", "user", "tool"].includes(m.role) &&
        (typeof m.content === "string" ||
          Array.isArray(m.content) ||
          (m.content === null && Array.isArray(m.tool_calls))),
    );
  const items = valid ? (messages as any[]) : [];
  const surfaces = {
    system: items.filter((m) => m.role === "system" || m.role === "developer"),
    summary: items.filter((m) => strings(m.content).includes(summary)),
    tools: [rest, ...items.filter((m) => m.role === "tool" || m.tool_calls)],
    echoes: items.filter((m) => m.role === "assistant"),
    users: items.filter((m) => m.role === "user"),
  };
  const locations = Object.entries(surfaces)
    .filter(([, x]) =>
      target.fragments.some((f) =>
        normalized(strings(x)).includes(normalized(f)),
      ),
    )
    .map(([k]) => k);
  return {
    seq: w.seq,
    phase: w.request?.phase,
    complete:
      !!valid &&
      w.complete &&
      !!w.request &&
      !w.error &&
      sha(JSON.stringify(w.body)) === w.jsonSha256,
    full,
    fragments: fragments.length,
    answer,
    pointers,
    locations,
    protectedTail: "UNRESOLVED",
    raw: full || fragments.length > 0,
  };
}
export function naturalExits(
  t: Trajectory,
  wire: WireCapture[],
  ds: Delivery[],
  transcript: any[],
  bounds: ReturnType<typeof compactions>,
  recovered: boolean,
  reset: boolean,
) {
  const mains = wire.filter((w) => w.kind === "main_chat");
  const points = t.targets.map((target) => {
    const source = ds.find((d) => d.id === target.source);
    const hit = transcript.filter(
      (m) => m.role === "user" && m.content === target.body,
    );
    const unique =
      source?.text === target.body &&
      ds.filter((d) => d.text === target.body).length === 1 &&
      hit.length === 1;
    const step =
      t.steps.findIndex(
        (s) => s.action === "deliver" && s.delivery.id === target.source,
      ) + 2;
    const first = mains.find((w) => w.request?.sequence === step);
    const input =
      first &&
      (first.body.messages as any[]).findLast((m) => m.role === "user")
        ?.content;
    const bound =
      unique &&
      input?.includes(target.body) &&
      input.includes("[" + hit[0].id + "]");
    const scans = mains
      .filter((w) => w.seq >= (first?.seq ?? Infinity))
      .map((w) => scanMain(w, target, hit[0]?.id ?? ""));
    const absent = scans.findIndex((r) => !r.raw);
    const before = scans[absent - 1],
      after = scans[absent];
    const exit = scans.find((s) => s.phase === "exit"),
      restart = scans.find((s) => s.phase === "restart");
    const boundary = bounds.rows.filter(
      (b) =>
        b.valid &&
        b.sources.includes(target.source) &&
        b.adopted === after?.seq,
    );
    const observed =
      unique &&
      bound &&
      !reset &&
      !!scans[0]?.full &&
      !!exit &&
      !!restart &&
      scans.every((s) => s.complete);
    const reappears = absent >= 0 && scans.slice(absent).some((s) => s.raw);
    const natural = !!(
      observed &&
      !reappears &&
      before?.full &&
      after &&
      exit &&
      after.seq <= exit.seq &&
      boundary.length === 1
    );
    const request = wire.find((w) => w.seq === boundary[0]?.request);
    const used = wire.find((w) => w.seq === boundary[0]?.adopted);
    return {
      source: target.source,
      sha256: sha(target.body),
      queryable: unique,
      first: first?.seq ?? null,
      lastRetained: before?.seq ?? null,
      firstAbsent: after?.seq ?? null,
      reappears,
      natural,
      archive: boundary[0]?.id ?? null,
      lagMs:
        request?.finishedAt && used
          ? Date.parse(used.startedAt) - Date.parse(request.finishedAt)
          : null,
      exit: !observed
        ? "UNRESOLVED"
        : exit!.raw
          ? "PRESENT"
          : natural
            ? "EXITED"
            : "UNRESOLVED",
      restart:
        !observed || !recovered
          ? "UNRESOLVED"
          : restart!.raw
            ? "PRESENT"
            : natural
              ? "STILL_ABSENT"
              : "UNRESOLVED",
      requiresRead: natural ? !exit?.answer : null,
      read: "NOT_TESTED",
      correctUse: "NOT_TESTED",
      retainedAtBoundaries: bounds.rows
        .filter((b) => b.retained.includes(target.source))
        .map((b) => b.request),
      scans,
    };
  });
  const pressure =
    !bounds.complete ||
    !recovered ||
    reset ||
    points.some((p) => p.exit === "UNRESOLVED")
      ? "UNRESOLVED"
      : bounds.count >= 2 &&
          new Set(points.filter((p) => p.natural).map((p) => p.archive)).size >=
            2
        ? "MET"
        : "PREREQUISITE_NOT_MET";
  return { pressure, points };
}
