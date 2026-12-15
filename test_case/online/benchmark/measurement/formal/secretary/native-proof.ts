import { unstopped } from "../../v3/secretary/opportunity.ts";
/** Pure, read-only reconstruction. The caller supplies already checked H2
 * members and audited transport. Never return paths, messages or raw bytes. */
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { Cursor, EvidenceRef } from "../../v3/contract.ts";
import { formalDigest, type FrozenFormal } from "../contract.ts";
import type { verifyFormal } from "../journal.ts";
import type { FormalWire } from "../transport.ts";
import { nativeActions, type ActionSource } from "./native-action.ts";
import { terminalProof, type FeedbackProof } from "./native-feedback.ts";
import {
  base64,
  compareInventory,
  coreRoot,
  emptyPoint,
  absentBaseline,
  inventoryAt,
  journalSlice,
  nativeEvidence,
  nativeVersion,
  objectBytes,
  type Point,
} from "./native-store.ts";
export type Stamp = {
  kind: "file" | "directory";
  dev: string;
  ino: string;
  links: number;
  bytes: number;
  mode: number;
  mtime: string;
  ctime: string;
};
export type FileEntry = { path: string; stamp: Stamp; sha256?: string };
export type Boundary = {
  point: Point;
  journal: Stamp;
  journalHash: string;
  files: FileEntry[];
};
type Identity = {
  version: string;
  domain: string;
  run: string;
  freeze: string;
  generation: number;
};
type End = Identity & {
  owner: string;
  session: string;
  cursor: Cursor;
  instance: string;
  end: Boundary;
};
export type NativePack = End & {
  journal: string;
  objects: [string, string][];
  inventory: {
    operations: Record<string, any>[];
    authorizations: Record<string, any>[];
  };
};
type Source = {
  frozen: Pick<FrozenFormal, "freeze" | "spec">;
  refs: EvidenceRef[];
  json: ReturnType<typeof verifyFormal>["json"];
  timeline: ReturnType<typeof verifyFormal>["timeline"];
};
type Result = { kind: "shell" | "write"; issues: string[] };
// Only an in-process reconstruction can attest to a projected row. The
// exported summary, a matching ID and a write count cannot do so.
class Reconstruction {
  readonly #prove?: FeedbackProof;
  readonly #created = new Map<string, string>();
  readonly nativeWrites: number;
  readonly operations: Map<string, Result>;
  readonly issues: string[];
  constructor(
    operations: Map<string, Result>,
    issues: string[],
    rows: ReturnType<typeof inventoryAt>["operations"],
    prove?: FeedbackProof,
  ) {
    this.#prove = prove;
    this.operations = operations;
    this.issues = issues;
    for (const row of rows) {
      const result = operations.get(row.id);
      if (result?.kind === "write" && !result.issues.length)
        this.#created.set(row.id, formalDigest(row));
    }
    this.nativeWrites = this.#created.size;
  }
  feedback(observation: Parameters<FeedbackProof>[0]) {
    check(this.#prove && this.complete, "FEEDBACK_NATIVE");
    return this.#prove(observation);
  }
  get complete() {
    return (
      !this.issues.length &&
      [...this.operations.values()].every((o) => !o.issues.length)
    );
  }
  matches(row: { id: string }) {
    return (
      !this.issues.length && this.#created.get(row.id) === formalDigest(row)
    );
  }
}
export type NativeAudit = Reconstruction;
export function reconstructedWrite(
  audit: NativeAudit | undefined,
  row: { id: string },
) {
  return audit instanceof Reconstruction && audit.matches(row);
}
function validStamp(s: Stamp, kind: Stamp["kind"]) {
  check(
    s.kind === kind &&
      [s.dev, s.ino, s.mtime, s.ctime].every(
        (v) => typeof v === "string" && /^\d+$/.test(v),
      ) &&
      Number.isSafeInteger(s.mode) &&
      Number.isSafeInteger(s.bytes) &&
      s.bytes >= 0 &&
      (kind === "file"
        ? (s.mode & 0o170000) === 0o100000 && s.links === 1
        : (s.mode & 0o170000) === 0o040000 && s.links >= 1),
    "NATIVE_FILE_STAT",
  );
}

function verifyWorkspace(
  source: ActionSource,
  files: FileEntry[],
  prior: Boundary | null,
  read: (digest: string) => Buffer,
  checked: ReturnType<typeof nativeActions>,
) {
  const issues: string[] = [];
  const paths = new Map(files.map((f) => [f.path, f]));
  const identities = new Set<string>(),
    names = new Set<string>();
  const allowed = new Set(["workspaces"]);
  const work = new Map<string, string>();
  const tasks = new Set(
    source.mutations
      .filter((m) => m.row.record_type === "TaskPlan")
      .map((m) => m.row.id),
  );
  for (const [id, result] of checked) {
    if (result.kind !== "write" || result.issues.length) continue;
    const { target, content } = result;
    if (!target || !content || !/^workspaces\/[^/]+\/work\/.+/.test(target)) {
      result.issues.push("NATIVE_TARGET");
      continue;
    }
    const key = target.normalize("NFC").toLowerCase();
    const previous = work.get(key);
    if (previous) {
      checked.get(previous)!.issues.push("NATIVE_DUPLICATE_TARGET");
      result.issues.push("NATIVE_DUPLICATE_TARGET");
    }
    work.set(key, id);
    const file = paths.get(target);
    if (
      !file ||
      file.stamp.kind !== "file" ||
      file.sha256 !== sha(content) ||
      file.stamp.bytes !== content.length ||
      !read(file.sha256).equals(content)
    )
      result.issues.push("NATIVE_TARGET");
    const dispatch = source.mutations.find(
      (m) =>
        m.row.record_type === "Operation" &&
        m.row.id === id &&
        m.row.state === "DISPATCHED",
    );
    if (
      !dispatch ||
      (prior &&
        prior.files.some((f) => f.path === target) !==
          dispatch.tx <= prior.point.sequence)
    )
      result.issues.push("NATIVE_PRESTATE");
    for (let q = target; q !== "."; q = path.posix.dirname(q)) allowed.add(q);
  }
  for (const task of tasks) {
    check(
      typeof task === "string" && /^[a-zA-Z0-9_-]+$/.test(task),
      "NATIVE_TASK",
    );
    const root = "workspaces/" + task;
    for (const name of [root, root + "/work", root + "/executions"]) {
      allowed.add(name);
      check(
        paths.get(name)?.stamp.kind === "directory",
        "NATIVE_TASK_DIRECTORY",
      );
    }
    const manifest = paths.get(root + "/workspace.json");
    check(manifest?.sha256, "NATIVE_TASK_MANIFEST");
    const value = JSON.parse(read(manifest.sha256).toString());
    check(
      equal(value, {
        schema_version: 1,
        task_id: task,
        created_at: value.created_at,
      }) && Number.isFinite(Date.parse(value.created_at)),
      "NATIVE_TASK_MANIFEST",
    );
    allowed.add(manifest.path);
  }
  for (const { row } of source.mutations)
    if (row.record_type === "Execution") {
      const root = "workspaces/" + row.task_id + "/executions/" + row.id;
      for (const name of [root, root + "/home", root + "/tmp"])
        if (paths.has(name)) {
          check(
            paths.get(name)!.stamp.kind === "directory",
            "NATIVE_EXECUTION_DIRECTORY",
          );
          allowed.add(name);
        }
    }
  check(
    paths.has("workspaces") &&
      paths.get("workspaces")?.stamp.kind === "directory" &&
      paths.size === files.length,
    "NATIVE_WORKSPACE",
  );
  for (const f of files) {
    const p = f.path,
      key = p.normalize("NFC").toLowerCase(),
      identity = f.stamp.dev + ":" + f.stamp.ino;
    validStamp(f.stamp, f.stamp.kind);
    check(
      ["file", "directory"].includes(f.stamp.kind) &&
        !names.has(key) &&
        !identities.has(identity) &&
        !/[\\\x00]/.test(p) &&
        p.split("/").every((part) => part && part !== "." && part !== "..") &&
        (p === "workspaces" ||
          paths.get(path.posix.dirname(p))?.stamp.kind === "directory"),
      "NATIVE_ALIAS",
    );
    names.add(key);
    identities.add(identity);
    if (f.stamp.kind === "file") {
      check(
        f.sha256 && read(f.sha256).length === f.stamp.bytes,
        "NATIVE_FILE_BYTES",
      );
    } else check(!f.sha256, "NATIVE_DIRECTORY");
    if (!allowed.has(p)) issues.push("NATIVE_UNEXPLAINED_CHANGE");
  }
  for (const before of prior?.files ?? []) {
    const after = paths.get(before.path);
    check(
      after &&
        before.stamp.kind === after.stamp.kind &&
        before.stamp.dev === after.stamp.dev &&
        before.stamp.ino === after.stamp.ino &&
        (before.stamp.kind === "directory" || equal(before, after)),
      "NATIVE_REPLACEMENT",
    );
  }
  return issues;
}

export function replayNative(v: Source, wires: FormalWire[]): NativeAudit {
  const {
    refs,
    frozen: { spec, freeze },
  } = v;
  const { domain } = spec.bindings;
  const core = coreRoot(domain);
  const base = { version: nativeVersion, domain, run: spec.plan.run, freeze };
  check(
    spec.plan.arm === "secretary" && spec.bindings.evidence === nativeEvidence,
    "NATIVE_VERSION",
  );
  const value = (ref: EvidenceRef) => {
    check(
      ref &&
        "value" in ref.content &&
        ref.content.value.mediaType === "application/json",
      "NATIVE_MEMBER",
    );
    return v.json(ref.content.value) as any;
  };
  const indices = new Map<EvidenceRef, number>();
  v.timeline.forEach(({ entry }, i) => {
    if (entry.type === "evidence") indices.set(entry.ref, i);
  });
  check(
    indices.size === refs.length && refs.every((r) => indices.has(r)),
    "NATIVE_REFERENCES",
  );
  const adjacent = (a: number, b: number) =>
    check(
      b === a + 1 &&
        indices.has(refs[a]) &&
        indices.get(refs[b]) === indices.get(refs[a])! + 1,
      "NATIVE_ORDER",
    );
  const matching = (r: EvidenceRef, name: string) =>
    r?.source === "secretary." + name;
  const special = [
    "native-initial",
    "boot",
    "native-store",
    "restart-native",
    "final-native",
    "restart-stop",
    "termination",
    "native-closed",
    "native-error",
    "snapshot",
    "ledger",
    "final-ledger",
    "stopped",
  ];
  const chain = refs
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => special.some((n) => matching(r, n)));
  check(chain.length > 0, "NATIVE_MISSING");
  const next = (name: string) => {
    const item = chain.shift();
    check(item && matching(item.r, name), "NATIVE_ORDER");
    const { r, i } = item;
    if (
      [
        "native-initial",
        "native-store",
        "native-closed",
        "final-native",
        "restart-native",
      ].includes(name)
    )
      check(r.kind === "diagnostic", "NATIVE_MEMBER");
    check(
      r.sourceVersion === "core-v4" &&
        r.sequence > 0 &&
        spec.actions[r.sequence - 1]?.phase === r.phase &&
        r.run === base.run &&
        r.freeze === freeze,
      "NATIVE_MEMBER",
    );
    return { ref: r, i, data: value(r) };
  };
  let previous: Boundary | null = null,
    generation = 0,
    owner = "",
    session = "",
    journal = Buffer.alloc(0),
    replayed = 0;
  const txIDs = new Set<string>();
  const revisions = new Map<string, { revision: number; tx: number }>(),
    ids = new Set<string>(),
    instances = new Set<string>();
  const objects = new Map<string, Buffer>();
  const read = (id: string) => {
    const b = objects.get(id);
    check(b, "NATIVE_MISSING_OBJECT");
    return b;
  };
  const source: ActionSource = {
    core,
    session,
    events: [],
    mutations: [],
    bytes: objectBytes(read),
    wires: [],
  };
  const receipts: ActionSource["events"] = [];
  let terminal:
    | {
        points: Point[];
        snapshot: Parameters<typeof terminalProof>[3];
        after: number;
        step: number;
      }
    | undefined;
  const operations = new Map<string, Result>(),
    issues: string[] = [];
  let lastStop = -1,
    restart = false,
    lastCursor: Cursor | undefined;
  while (chain.length) {
    terminal = undefined;
    const start = next("native-initial"),
      boot = next("boot");
    adjacent(start.i, boot.i);
    if (restart) {
      adjacent(lastStop, start.i);
      check(refs[lastStop].sequence === start.ref.sequence, "NATIVE_RESTART");
    } else {
      const open = v.timeline[indices.get(start.ref)! - 1]?.entry;
      check(
        open?.type === "open" && open.name === "secretary-domain",
        "NATIVE_START",
      );
    }
    const id = { ...base, generation: ++generation };
    const b = boot.data;
    if (!owner) owner = b.owner;
    check(
      Number.isSafeInteger(b.group) &&
        b.group > 1 &&
        owner &&
        b.owner === owner &&
        b.generation === generation &&
        b.instance &&
        !instances.has(b.instance) &&
        equal(start.data, { ...id, initial: previous ?? absentBaseline }) &&
        start.ref.sequence === boot.ref.sequence &&
        equal(start.ref.session, boot.ref.session) &&
        equal(start.ref.watermark, boot.ref.watermark) &&
        (!previous ||
          (equal(start.ref.watermark, { value: lastCursor }) &&
            equal(start.ref.session, { value: session }))),
      "NATIVE_BOOT",
    );
    instances.add(b.instance);
    const snapshots = [];
    while (matching(chain[0]?.r, "snapshot")) snapshots.push(next("snapshot"));
    const store = next("native-store"),
      pack: NativePack = store.data;
    restart = matching(chain[0]?.r, "restart-native");
    const observed = next(restart ? "restart-native" : "final-native");
    const stop = next(restart ? "restart-stop" : "termination"),
      closed = next("native-closed");
    adjacent(store.i, observed.i);
    adjacent(observed.i, stop.i);
    adjacent(stop.i, closed.i);
    lastStop = closed.i;
    if (!session) session = source.session = pack.session;
    const end = pack.end;
    const last = snapshots.at(-1);
    check(
      last &&
        session &&
        pack.session === session &&
        pack.owner === owner &&
        equal(pack.cursor, last.data.cursor),
      "NATIVE_IDENTITY",
    );
    const cursor = pack.cursor;
    lastCursor = cursor;
    const witness = {
      ...id,
      owner,
      session,
      cursor,
      instance: b.instance,
      end,
    };
    const { journal: encoded, objects: entries, inventory, ...bound } = pack;
    check(
      equal(bound, witness) &&
        equal(closed.data, witness) &&
        observed.data.native.epoch === generation &&
        observed.data.native.session === session &&
        observed.data.native.sequence === cursor.sequence &&
        observed.data.native.digest === cursor.digest &&
        observed.data.native.state === last.data.identity.state &&
        observed.data.domain === domain &&
        observed.data.owner === owner &&
        observed.data.generation === generation &&
        stop.data.generation === generation &&
        stop.data.owner === owner &&
        [store, observed, stop, closed].every(
          ({ ref }) =>
            ref.sequence === store.ref.sequence &&
            equal(ref.session, { value: session }) &&
            equal(ref.watermark, { value: cursor }),
        ),
      "NATIVE_STOP",
    );
    const process = restart ? stop.data : stop.data.process;
    check(
      process.state === "STOPPED" &&
        process.group === b.group &&
        process.graceful === true &&
        process.acknowledged === true &&
        process.forced === false &&
        !process.errors.length,
      "NATIVE_PROCESS",
    );
    if (!restart) {
      check(
        stop.data.confirmed === true &&
          stop.data.graceful === true &&
          stop.data.tools?.state === "STOPPED" &&
          stop.data.pg?.state === "STOPPED" &&
          typeof stop.data.quarantined === "boolean",
        "NATIVE_TERMINATION",
      );
      const ledger = next(stop.data.quarantined ? "final-ledger" : "ledger");
      adjacent(closed.i, ledger.i);
      const last = stop.data.quarantined ? ledger : next("stopped");
      if (last !== ledger) {
        adjacent(ledger.i, last.i);
        check(
          last.data.owner === owner &&
            last.data.session === session &&
            last.data.generation === generation,
          "NATIVE_STOPPED",
        );
      } else check(!chain.length, "NATIVE_QUARANTINE");
      check(
        [ledger, last].every(
          ({ ref }) =>
            ref.sequence === closed.ref.sequence &&
            equal(ref.watermark, { value: cursor }) &&
            equal(ref.session, { value: session }),
        ),
        "NATIVE_LEDGER",
      );
      {
        const release = v.timeline[indices.get(last.ref)! + 1]?.entry;
        check(
          release?.type === "closed" && release.name === "secretary-domain",
          "NATIVE_RELEASE",
        );
      }
    }
    for (const [key, raw] of entries) {
      const data = base64(raw);
      check(sha(data) === key && !objects.has(key), "NATIVE_OBJECT_BYTES");
      objects.set(key, data);
    }
    const delta = base64(encoded),
      prior: Point = previous?.point ?? emptyPoint;
    const used = new Set<string>();
    const obtain = (key: string) => {
      used.add(key);
      return read(key);
    };
    const slice = journalSlice(delta, obtain, prior, generation);
    journal = Buffer.concat([journal, delta]);
    validStamp(end.journal, "file");
    check(
      end.journal.bytes === journal.length &&
        end.journalHash === sha(journal) &&
        (!previous ||
          (end.journal.dev === previous.journal.dev &&
            end.journal.ino === previous.journal.ino)) &&
        equal(end.point, slice.points.at(-1)) &&
        cursor.sequence === end.point.sequence &&
        cursor.digest === end.point.digest,
      "NATIVE_WATERMARK",
    );
    for (const id of slice.txIDs) {
      check(!txIDs.has(id), "NATIVE_DUPLICATE_TX");
      txIDs.add(id);
    }
    for (const { tx, row } of slice.mutations) {
      const key = row.record_type + ":" + row.id;
      const last = revisions.get(key);
      check(
        last?.tx !== tx && row.revision === (last?.revision ?? 0) + 1,
        "NATIVE_REVISION",
      );
      revisions.set(key, { tx, revision: row.revision });
      if (row.record_type === "Operation" && row.state === "DISPATCHED")
        check(row.owner_epoch === generation, "NATIVE_EPOCH");
      if (row.record_type === "Session")
        check(
          row.id === session && row.owner_epoch === generation,
          "NATIVE_SESSION",
        );
    }
    for (const { row } of slice.events) {
      check(!ids.has(row.event_id), "NATIVE_EVENT");
      ids.add(row.event_id);
    }
    source.mutations.push(...slice.mutations);
    source.events.push(...slice.events);
    receipts.push(...slice.receipts);
    const identity = source.mutations.filter(
      (m) => m.row.record_type === "CoreIdentity",
    );
    check(
      identity.length === 1 && identity[0].row.owner_id === owner,
      "NATIVE_OWNER",
    );
    let n = prior.sequence;
    for (const { data: s, ref } of snapshots) {
      const { sequence, digest } = s.cursor;
      const point = slice.points[sequence - prior.sequence - 1];
      const mark = s.core.overview.watermark;
      const current = slice.mutations.findLast(
        (m) => m.tx <= sequence && m.row.record_type === "Session",
      );
      check(
        point &&
          sequence >= n &&
          point.digest === digest &&
          s.cursor.owner === owner &&
          equal(
            JSON.parse(Buffer.from(s.cursor.token, "base64url").toString()),
            { owner_id: owner, sequence, digest },
          ) &&
          current &&
          current.row.state === s.identity.state &&
          s.identity.session_id === session &&
          s.identity.instance_id === b.instance &&
          s.identity.data_domain_id === owner &&
          s.identity.owner_id === owner &&
          equal(ref.session, { value: session }) &&
          equal(ref.watermark, { value: s.cursor }) &&
          mark.journal_digest === digest &&
          mark.journal_sequence === String(sequence) &&
          mark.owner_epoch === String(generation) &&
          mark.event_sequence === String(point.events),
        "NATIVE_SNAPSHOT",
      );
      compareInventory(s, inventoryAt(source.mutations, sequence));
      n = sequence;
    }
    const latest = inventoryAt(source.mutations, n);
    const list = (rows: Record<string, any>[]) =>
      rows.map(({ id, revision }) => ({ id, revision: Number(revision) }));
    compareInventory(inventory, {
      operations: list(latest.operations),
      authorizations: list(latest.authorizations),
    });
    // Wire ordinals are per run. A later generation may only read back an
    // already proven effect. It may never provide an earlier missing result.
    const current = refs
      .slice(boot.i + 1, store.i)
      .filter((r) => r.source === "capture.receipt");
    for (const r of current) {
      const w = wires.find((w) => equal(w.receipt, r));
      check(w && source.wires.every((x) => x.seq !== w.seq), "NATIVE_WIRE");
      source.wires.push(w);
    }
    const checked = nativeActions(source);
    issues.push(
      ...verifyWorkspace(source, end.files, previous, obtain, checked),
    );
    for (const [id, result] of checked) {
      const prior = operations.get(id);
      operations.set(id, {
        kind: result.kind,
        issues: [...new Set([...(prior?.issues ?? []), ...result.issues])],
      });
    }
    check(
      entries.every(([digest]) => used.has(digest)),
      "NATIVE_ORPHAN_OBJECT",
    );
    const open = latest.operations
      .filter(
        (o) =>
          o.effect === "UNKNOWN" ||
          ["DISPATCHED", "RESULT_UNKNOWN"].includes(o.state) ||
          unstopped(o),
      )
      .map((o) => o.id);
    check(
      Array.isArray(observed.data.native.active) &&
        Array.isArray(observed.data.native.unresolved) &&
        equal([...observed.data.native.unresolved].sort(), open.sort()) &&
        (stop.data.quarantined === true ||
          (!open.length && !observed.data.native.active.length)),
      "NATIVE_IN_FLIGHT",
    );
    if (!stop.data.quarantined && (restart || chain.length))
      check(
        !issues.length &&
          [...operations.values()].every((a) => !a.issues.length),
        "NATIVE_PRIOR",
      );
    if (stop.data.quarantined && !chain.length && !restart) {
      const before = snapshots.at(-2);
      const step = store.ref.sequence;
      if (last.ref.sequence === step && (!before || before.ref.sequence < step))
        terminal = {
          points: slice.points,
          snapshot: last.data,
          after: before?.data.cursor.sequence ?? prior.sequence,
          step,
        };
    }
    previous = end;
    replayed++;
  }
  check(
    !restart && replayed > 0 && source.wires.length === wires.length,
    "NATIVE_INCOMPLETE",
  );
  // Only after the entire generation chain reconciles may the last stop
  // bind a proof. Parsed journal entries and CAS buffers are private here.
  // Snapshot the lists and detach all caller-owned observations and wires.
  let prove: FeedbackProof | undefined;
  if (terminal) {
    const closed = {
      ...source,
      mutations: source.mutations.slice(),
      events: source.events.slice(),
      wires: structuredClone(
        source.wires.filter((w) => w.request?.sequence === terminal.step),
      ),
    };
    const accepted = receipts.slice();
    for (const list of [
      closed.mutations,
      closed.events,
      closed.wires,
      accepted,
    ])
      Object.freeze(list);
    prove = terminalProof(
      closed,
      accepted,
      terminal.points,
      structuredClone(terminal.snapshot),
      terminal.after,
      terminal.step,
      structuredClone(spec.plan.profile.roles[0]),
    );
  }
  return new Reconstruction(
    operations,
    issues,
    inventoryAt(source.mutations, previous!.point.sequence).operations,
    prove,
  );
}
