import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  assertLease,
  copyTree,
  deploymentGuard,
  inventory,
  lease,
  mkdir,
  noLinks,
  read,
  repository,
  requireThat,
  sha,
  syncDir,
  writeJSON,
  type LeaseContext,
} from "../../io.ts";
import {
  assertCheckpoint,
  assertEvidenceRef,
  assertInstant,
  type Checkpoint,
  type ContentRef,
  type EvidenceRef,
} from "../v3/contract.ts";
import { verifyFrozen, type FrozenFormal } from "./contract.ts";

export const base = path.join(repository, ".local/benchmark/formal-v1");
const mainFiles = ["frozen.json", "head.json"];
const sealName = "seal.json";
export const now = () => new Date().toISOString();
export function formalRoot(id: string) {
  requireThat(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(id), "FORMAL_RUN");
  const root = path.join(base, id);
  deploymentGuard(repository, root);
  return root;
}
function privatePath(file: string, directory = false) {
  noLinks(file);
  const st = fs.lstatSync(file, { bigint: true });
  requireThat(
    Number(st.uid) === process.getuid?.() &&
      fs.realpathSync(file) === file &&
      (directory ? st.isDirectory() : st.isFile() && st.nlink === 1n) &&
      (Number(st.mode) & 0o777) === (directory ? 0o700 : 0o600),
    "FORMAL_PRIVATE_PATH",
  );
  return st.dev + "-" + st.ino;
}
// Single-reader journal lane. Work names always have a batch prefix followed
// by a dot, so the exact reader namespace cannot collide with a target.
function lockFor(root: string) {
  return /^reader-[a-f0-9]{64}$/.test(path.basename(root))
    ? "reader.lock"
    : "controller.lock";
}
function identity(root: string) {
  privatePath(base, true);
  const lock = path.join(base, lockFor(root));
  requireThat(!read(lock).length, "FORMAL_LOCK");
  return privatePath(root, true) + ":" + privatePath(lock);
}
export async function exclusive<T>(
  id: string,
  fn: (root: string, check: () => void) => Promise<T>,
  create?: FrozenFormal,
) {
  const root = formalRoot(id);
  mkdir(base);
  privatePath(base, true);
  return lease(
    base,
    async (ctx: LeaseContext) => {
      if (create) {
        fs.mkdirSync(root, { mode: 0o700 });
        syncDir(base);
        const file = path.join(root, mainFiles[0]);
        writeJSON(file, create);
        writeJSON(path.join(root, mainFiles[1]), {
          count: 0,
          digest: sha(read(file)),
          owner: identity(root),
        });
      }
      const owner = identity(root);
      function check() {
        assertLease(ctx, base, lockFor(root));
        requireThat(
          identity(root) === owner && !fs.existsSync(path.join(root, sealName)),
          "FORMAL_INACTIVE",
        );
      }
      check();
      requireThat(
        json<Head>(root, mainFiles[1]).owner === owner,
        "FORMAL_FOREIGN_RUN",
      );
      return fn(root, check);
    },
    lockFor(root),
  );
}
function bytes(root: string, file: string) {
  const p = path.join(root, file);
  privatePath(p);
  return read(p);
}
const json = <T>(root: string, file: string): T =>
  JSON.parse(bytes(root, file).toString());
const eventName = (index: number) =>
  "event-" + String(index).padStart(9, "0") + ".json";
type Head = { count: number; digest: string; owner: string };
export type Recovery = {
  domain: string;
  cursor: number;
  head: string;
  process: "STOPPED";
  effects: "RECONCILED";
  evidenceSha256: string;
};
type Entry =
  | { type: "start"; recovery: Recovery | null }
  | { type: "exit"; state: "PAUSED" | "FAILED" | "FINISHED" }
  | { type: "open" | "closed"; name: string }
  | { type: "checkpoint"; key: string | null; value: Checkpoint }
  | { type: "evidence"; ref: EvidenceRef }
  | {
      type: "wire";
      key: string;
      action: string;
      request: string;
      status: "RESERVED" | "COMPLETED" | "UNKNOWN" | "REJECTED" | "UNSENT";
      ids: string[];
    }
  | { type: "error"; reason: string; digest: string };
type Block = { parent: Head; at: string; entry: Entry };
function initial(frozen: FrozenFormal, head: Head) {
  return {
    frozen,
    head,
    members: new Set(mainFiles),
    refs: [] as EvidenceRef[],
    checkpoints: [] as Checkpoint[],
    actions: new Map<string, Checkpoint>(),
    wire: new Map<string, Extract<Entry, { type: "wire" }>>(),
    ids: new Set<string>(),
    owners: new Set<string>(),
    cursor: 0,
    consumed: 0,
    pending: null as string | null,
    starts: 0,
    failure: null as Extract<Entry, { type: "error" }> | null,
    state: "READY" as "READY" | "ACTIVE" | "PAUSED" | "FAILED" | "FINISHED",
  };
}
export type History = ReturnType<typeof initial>;
export function validateRecovery(h: History, recovery: Recovery | null) {
  requireThat(
    recovery &&
      recovery.process === "STOPPED" &&
      recovery.effects === "RECONCILED" &&
      recovery.head === h.head.digest &&
      recovery.domain === h.frozen.spec.bindings.domain &&
      recovery.cursor === h.cursor &&
      /^[a-f0-9]{64}$/.test(recovery.evidenceSha256),
    "FORMAL_RECOVERY_PROOF",
  );
}
export function recoverable(h: History) {
  requireThat(!h.owners.size, "FORMAL_STOP_UNCONFIRMED");
  requireThat(
    !h.pending &&
      !h.failure &&
      [...h.wire.values()].every((w) => w.status === "COMPLETED"),
    "FORMAL_QUARANTINED",
  );
}
function apply(h: History, e: Entry) {
  const frozen = { plan: h.frozen.spec.plan, freeze: h.frozen.freeze };
  if (e.type === "start") {
    recoverable(h);
    if (h.starts) {
      requireThat(
        h.state === "PAUSED" || h.state === "ACTIVE",
        "FORMAL_NOT_PAUSED",
      );
      validateRecovery(h, e.recovery);
    } else requireThat(e.recovery === null, "FORMAL_NOT_NEW");
    h.starts++;
    h.state = "ACTIVE";
    return;
  }
  requireThat(h.state === "ACTIVE", "FORMAL_NOT_ACTIVE");
  if (e.type === "exit") {
    if (e.state !== "FAILED") recoverable(h);
    requireThat(
      e.state !== "FINISHED" || h.cursor === h.frozen.spec.actions.length,
      "FORMAL_CURSOR",
    );
    h.state = e.state;
  } else if (e.type === "open") {
    requireThat(e.name.trim() && !h.owners.has(e.name), "FORMAL_ALREADY_OPEN");
    h.owners.add(e.name);
  } else if (e.type === "closed") {
    requireThat(h.owners.delete(e.name), "FORMAL_NOT_OWNED");
  } else if (e.type === "error") {
    h.failure ??= e;
  } else if (e.type === "evidence") {
    assertEvidenceRef(e.ref, frozen);
    h.refs.push(e.ref);
  } else if (e.type === "checkpoint") {
    const { value: v, key } = e;
    assertCheckpoint(v, frozen);
    requireThat(
      isDeepStrictEqual(v.evidence, h.refs.slice(h.consumed)),
      "FORMAL_REFERENCE_GAP",
    );
    const a = h.frozen.spec.actions[h.cursor];
    if (v.dispatch === "UNSENT") {
      requireThat(key === null && !h.pending, "FORMAL_PENDING");
    } else {
      requireThat(
        key &&
          a &&
          a.key === key &&
          a.phase === v.phase &&
          a.sequence === v.sequence,
        "FORMAL_ORDER",
      );
      if (v.dispatch === "RESERVED") {
        requireThat(
          !h.pending && !h.actions.has(key) && !h.failure,
          "FORMAL_DUPLICATE",
        );
        h.pending = key;
      } else {
        requireThat(
          h.pending === key && h.actions.get(key)?.dispatch === "RESERVED",
          "FORMAL_UNRESERVED",
        );
        if (v.dispatch === "COMPLETED") {
          requireThat(
            !h.failure &&
              [...h.wire.values()].every((w) => w.status === "COMPLETED"),
            "FORMAL_WIRE_PENDING",
          );
          h.pending = null;
          h.cursor++;
        }
      }
      h.actions.set(key, v);
    }
    h.consumed = h.refs.length;
    h.checkpoints.push(v);
  } else if (e.type === "wire") {
    requireThat(
      h.pending === e.action &&
        !!e.key.trim() &&
        /^[a-f0-9]{64}$/.test(e.request),
      "FORMAL_WIRE_SCOPE",
    );
    const prior = h.wire.get(e.key);
    if (e.status === "RESERVED") {
      requireThat(
        !h.failure &&
          (!prior ||
            (prior.status === "UNSENT" &&
              prior.request === e.request &&
              prior.action === e.action)),
        "FORMAL_WIRE_DUPLICATE",
      );
    } else {
      requireThat(
        prior?.status === "RESERVED" &&
          prior.request === e.request &&
          prior.action === e.action &&
          ["COMPLETED", "UNKNOWN", "REJECTED", "UNSENT"].includes(e.status),
        "FORMAL_NO_WIRE_RESERVATION",
      );
    }
    requireThat(
      e.status === "COMPLETED" ? e.ids.length : !e.ids.length,
      "FORMAL_RESPONSE_IDS",
    );
    for (const id of e.ids) {
      requireThat(id && !h.ids.has(id), "FORMAL_RESPONSE_REPLAY");
      h.ids.add(id);
    }
    h.wire.set(e.key, e);
  } else throw Error("FORMAL_UNKNOWN_EVENT");
}
function blobName(ref: ContentRef) {
  requireThat(/^[a-f0-9]{64}$/.test(ref.sha256), "FORMAL_HASH");
  return ref.sha256 + ".blob";
}
export function load(root: string, ref: ContentRef) {
  const data = bytes(root, blobName(ref));
  requireThat(
    data.length === ref.bytes && sha(data) === ref.sha256,
    "FORMAL_BLOB_CHANGED",
  );
  return data;
}
function visit(root: string, h: History, e: Entry) {
  const ref =
    e.type === "checkpoint"
      ? e.value.state
      : e.type === "evidence" && "value" in e.ref.content
        ? e.ref.content.value
        : null;
  if (ref) {
    load(root, ref);
    h.members.add(blobName(ref));
  }
}
export function replay(root: string, allowTail = false, timeline?: Block[]) {
  deploymentGuard(repository, root);
  privatePath(root, true);
  const raw = bytes(root, mainFiles[0]);
  const frozen = verifyFrozen(JSON.parse(raw.toString()));
  const expected = json<Head>(root, mainFiles[1]),
    names = fs.readdirSync(root);
  requireThat(
    Number.isSafeInteger(expected.count) &&
      expected.count >= 0 &&
      expected.count <= names.length,
    "FORMAL_HEAD",
  );
  const h = initial(frozen, {
    count: 0,
    digest: sha(raw),
    owner: expected.owner,
  });
  for (let i = 1; i <= expected.count; i++) {
    const name = eventName(i),
      data = bytes(root, name);
    const b: Block = JSON.parse(data.toString());
    assertInstant(b.at);
    requireThat(isDeepStrictEqual(b.parent, h.head), "FORMAL_CHAIN");
    apply(h, b.entry);
    visit(root, h, b.entry);
    timeline?.push(b);
    h.members.add(name);
    h.head = { ...h.head, count: i, digest: sha(data) };
  }
  requireThat(isDeepStrictEqual(expected, h.head), "FORMAL_HEAD_CHANGED");
  if (!allowTail)
    requireThat(
      names.every((name) => h.members.has(name) || name === sealName),
      "FORMAL_UNKNOWN_MEMBER",
    );
  return h;
}
/** Read committed bytes under double dispatch disable, even if a power loss
 * left an extra blob or an uncommitted event. Never resume through this path. */
export function formalPrefix(id: string) {
  requireThat(
    process.env.BENCHMARK_DISABLE_TARGET === "1" &&
      process.env.BENCHMARK_DISABLE_JUDGE === "1",
    "FORMAL_DOUBLE_DISABLE",
  );
  const root = formalRoot(id),
    h = replay(root, true);
  requireThat(
    h.frozen.spec.plan.run === id && !fs.existsSync(path.join(root, sealName)),
    "FORMAL_PREFIX_SCOPE",
  );
  const uncommitted = fs
    .readdirSync(root)
    .filter((name) => !h.members.has(name))
    .sort();
  const known = new Set(
    [...h.members].filter((name) => name.endsWith(".blob")),
  );
  return {
    ...h,
    uncommitted,
    load(ref: ContentRef) {
      requireThat(known.has(blobName(ref)), "FORMAL_UNCOMMITTED");
      return load(root, ref);
    },
  };
}
export function journal(root: string, h: History, check: () => void) {
  let unusable = false;
  function active() {
    check();
    requireThat(
      !unusable &&
        isDeepStrictEqual(h.head, json(root, mainFiles[1])) &&
        isDeepStrictEqual(h.frozen, json(root, mainFiles[0])),
      "FORMAL_JOURNAL_CHANGED",
    );
  }
  function append(entry: Entry) {
    active();
    const file = path.join(root, eventName(h.head.count + 1));
    requireThat(!fs.existsSync(file), "FORMAL_DUPLICATE_BLOCK");
    const block: Block = JSON.parse(
      JSON.stringify({ parent: h.head, at: now(), entry }),
    );
    unusable = true;
    apply(h, block.entry);
    writeJSON(file, block);
    h.head = { ...h.head, count: h.head.count + 1, digest: sha(read(file)) };
    writeJSON(path.join(root, mainFiles[1]), h.head);
    unusable = false;
  }
  function store(value: unknown, mediaType?: string): ContentRef {
    active();
    const data = Buffer.isBuffer(value)
      ? value
      : Buffer.from(JSON.stringify(value));
    const ref = {
      sha256: sha(data),
      bytes: data.length,
      mediaType:
        mediaType ??
        (Buffer.isBuffer(value)
          ? "application/octet-stream"
          : "application/json"),
    };
    const file = path.join(root, blobName(ref));
    if (fs.existsSync(file)) load(root, ref);
    else {
      const fd = fs.openSync(file, "wx", 0o600);
      try {
        fs.writeFileSync(fd, data);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      syncDir(root);
    }
    return ref;
  }
  return { active, append, store };
}
function manifest(root: string, h: History, recovery: Recovery | null) {
  // Reconciliation can close a quarantined prefix for analysis. It cannot
  // amend the dispatch ledger, clear an owner or make the run resumable.
  if (h.owners.size) requireThat(recovery, "FORMAL_STOP_UNCONFIRMED");
  if (h.owners.size || h.state === "ACTIVE") validateRecovery(h, recovery);
  else requireThat(recovery === null, "FORMAL_EXTRA_PROOF");
  return {
    schema: "formal-seal-v1",
    freeze: h.frozen.freeze,
    head: h.head,
    recovery,
    result: h.state === "FINISHED" ? "COMPLETE" : "INCOMPLETE",
    members: [...h.members].sort().map((name) => {
      const b = bytes(root, name);
      return { name, bytes: b.length, sha256: sha(b) };
    }),
  };
}
export function verifyFormal(root: string, expectedDigest?: string) {
  const timeline: Block[] = [];
  const h = replay(root, false, timeline);
  const data = bytes(root, sealName),
    digest = sha(data);
  requireThat(
    expectedDigest === undefined || digest === expectedDigest,
    "FORMAL_SEAL_DIGEST",
  );
  const recorded = JSON.parse(data.toString());
  const seal = manifest(root, h, recorded.recovery);
  requireThat(isDeepStrictEqual(seal, recorded), "FORMAL_SEAL_CHANGED");
  return {
    ...h,
    timeline,
    seal,
    digest,
    // Runtime provenance only. Self-verification alone cannot authorize isolation.
    pinned: expectedDigest !== undefined,
    load: (ref: ContentRef) => load(root, ref),
    json: (ref: ContentRef): unknown => JSON.parse(load(root, ref).toString()),
  };
}
export async function sealFormal(
  id: string,
  freeze: string,
  options?: { incomplete: true; recovery?: Recovery },
) {
  return exclusive(id, async (root, check) => {
    const h = replay(root);
    requireThat(
      h.frozen.freeze === freeze && h.frozen.spec.plan.run === id,
      "FORMAL_FREEZE_DRIFT",
    );
    requireThat(
      h.state === "FINISHED" || options?.incomplete === true,
      "FORMAL_INCOMPLETE",
    );
    const seal = manifest(root, h, options?.recovery ?? null);
    check();
    writeJSON(path.join(root, sealName), seal);
    return verifyFormal(root);
  });
}
export function exportFormal(
  root: string,
  destination: string,
  digest: string,
) {
  const before = verifyFormal(root, digest);
  deploymentGuard(repository, destination);
  requireThat(
    !destination.startsWith(root + path.sep) &&
      !destination.startsWith(base + path.sep),
    "FORMAL_EXPORT_ROOT",
  );
  copyTree(root, destination, inventory(root));
  return verifyFormal(destination, before.digest);
}
export function statusFormal(id: string) {
  const root = formalRoot(id),
    h = replay(root);
  requireThat(h.frozen.spec.plan.run === id, "FORMAL_FOREIGN_RUN");
  const sealed = fs.existsSync(path.join(root, sealName))
    ? verifyFormal(root).digest
    : null;
  return {
    freeze: h.frozen.freeze,
    state: h.state,
    head: h.head,
    cursor: h.cursor,
    planned: h.frozen.spec.actions.length,
    pending: h.pending,
    owners: [...h.owners],
    wire: [...h.wire.values()],
    firstError: h.failure,
    requested: stopped(id, h),
    sealed,
  };
}
// Stop only at an action boundary. A monotonic epoch prevents an old stop from
// cancelling resume. No write access to the ledger is needed by the stop client.
function stopPath(id: string, epoch: number) {
  return path.join(base, ".stop-" + sha(id) + "-" + epoch);
}
export function stopped(id: string, h: History) {
  const file = stopPath(id, h.starts);
  noLinks(file);
  if (!fs.existsSync(file)) return false;
  privatePath(file);
  requireThat(
    JSON.parse(read(file).toString()) === h.frozen.freeze,
    "FORMAL_STOP_SCOPE",
  );
  return true;
}
export function stopFormal(id: string) {
  const h = replay(formalRoot(id), true);
  requireThat(
    h.frozen.spec.plan.run === id &&
      h.state === "ACTIVE" &&
      !fs.existsSync(path.join(formalRoot(id), sealName)),
    "FORMAL_NOT_ACTIVE",
  );
  if (!stopped(id, h)) writeJSON(stopPath(id, h.starts), h.frozen.freeze);
  return { epoch: h.starts, freeze: h.frozen.freeze };
}
