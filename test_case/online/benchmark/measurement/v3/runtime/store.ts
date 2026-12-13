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
  readJSON,
  repository,
  requireThat,
  sha,
  syncDir,
  writeJSON,
  type LeaseContext,
} from "../../../io.ts";
import { verifyPlan } from "../config.ts";
import {
  assertCheckpoint,
  assertEvidenceRef,
  type Checkpoint,
  type ContentRef,
  type EvidenceRef,
  type FrozenPlan,
  type Plan,
} from "../contract.ts";

export type Position = Pick<EvidenceRef, "phase" | "sequence">;
export type EvidenceMeta = Position &
  Pick<EvidenceRef, "kind" | "source" | "sourceVersion"> &
  Partial<
    Pick<
      EvidenceRef,
      "at" | "watermark" | "session" | "task" | "execution" | "call"
    >
  >;
export type Snapshot = { state: unknown; watermark?: Checkpoint["watermark"] };
export type RunOptions = {
  /** New dedicated evidence directory. Target homes and credentials stay outside. */
  root: string;
  frozen: FrozenPlan;
  /** Recompute sourceFingerprint and private input, runtime, adapter and scorer hashes. */
  current: () => Plan["hashes"];
};
type Entry =
  | { type: "evidence"; ref: EvidenceRef }
  | { type: "checkpoint"; key: string | null; value: Checkpoint }
  | { type: "open" | "closed"; name: string; at: string };
type Head = { count: number; digest: string };
type Block = { parent: Head; entry: Entry };
const unavailable = {
  reason: "UNOBSERVED",
  detail: "No independent binding at collection",
} as const;
const now = () => new Date().toISOString();
const base = path.join(repository, ".local/benchmark");
const planFile = "frozen.json",
  headFile = "head.json",
  sealFile = "sealed.json",
  lock = "controller.lock";
function guard(root: string) {
  deploymentGuard(repository, root);
  requireThat(root.startsWith(base + path.sep), "V3_DEDICATED_ROOT");
}
function privatePath(p: string, dir = false) {
  noLinks(p);
  const st = fs.lstatSync(p);
  requireThat(
    st.uid === process.getuid?.() &&
      (dir ? st.isDirectory() : st.isFile() && st.nlink === 1) &&
      (st.mode & 0o777) === (dir ? 0o700 : 0o600) &&
      fs.realpathSync(p) === p,
    "V3_PRIVATE_PATH",
  );
}
function rootCheck(root: string) {
  guard(root);
  privatePath(root, true);
  if (fs.existsSync(path.join(root, lock))) {
    privatePath(path.join(root, lock));
    requireThat(
      fs.statSync(path.join(root, lock)).size === 0,
      "V3_INVALID_LOCK",
    );
  }
}
export function readCredential(name: string) {
  deploymentGuard(repository);
  requireThat(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name), "V3_CREDENTIAL_NAME");
  const dir = path.join(repository, ".local/test-credentials"),
    file = path.join(dir, name);
  privatePath(dir, true);
  privatePath(file);
  return read(file);
}
function scope({
  plan: { schema, run, arm, sample, repeat },
  freeze,
}: FrozenPlan) {
  return { schema, run, arm, sample, repeat, freeze };
}
function blockName(i: number) {
  return "event-" + String(i).padStart(9, "0") + ".json";
}
function blobName(ref: ContentRef) {
  requireThat(/^[a-f0-9]{64}$/.test(ref.sha256), "V3_BLOB_HASH");
  return ref.sha256 + ".blob";
}
function load(root: string, ref: ContentRef) {
  const p = path.join(root, blobName(ref));
  privatePath(p);
  const buf = read(p);
  requireThat(
    sha(buf) === ref.sha256 && buf.length === ref.bytes,
    "V3_BLOB_CHANGED",
  );
  return buf;
}
// The ordered head is an independent witness for a missing tail block. Uncommitted
// members after a crash cause an explicit stop, never an implicit rewind.
function replay(root: string) {
  rootCheck(root);
  const members = new Set([planFile, headFile]);
  const bytes = (name: string) => {
    const p = path.join(root, name);
    privatePath(p);
    members.add(name);
    return read(p);
  };
  const initial = bytes(planFile);
  const stored = JSON.parse(initial.toString()) as FrozenPlan;
  const frozen = verifyPlan(stored, stored.plan.hashes);
  let head: Head = { count: 0, digest: sha(initial) };
  const expected = JSON.parse(bytes(headFile).toString()) as Head;
  const names = fs.readdirSync(root);
  requireThat(
    Number.isSafeInteger(expected.count) &&
      expected.count >= 0 &&
      expected.count <= names.length,
    "V3_HEAD_INVALID",
  );
  let consumed = 0;
  const refs: EvidenceRef[] = [],
    checkpoints: Checkpoint[] = [],
    open = new Set<string>();
  const dispatches = new Map<string, Checkpoint>();
  let pending: string | null = null;
  function checkBlob(ref: ContentRef) {
    load(root, ref);
    members.add(blobName(ref));
  }
  for (let i = 1; i <= expected.count; i++) {
    const raw = bytes(blockName(i));
    const { parent, entry } = JSON.parse(raw.toString()) as Block;
    requireThat(isDeepStrictEqual(head, parent), "V3_CHAIN_BROKEN");
    head = { count: i, digest: sha(raw) };
    if (entry.type === "evidence") {
      assertEvidenceRef(entry.ref, frozen);
      if ("value" in entry.ref.content) checkBlob(entry.ref.content.value);
      refs.push(entry.ref);
    } else if (entry.type === "checkpoint") {
      const { key, value } = entry;
      assertCheckpoint(value, frozen);
      checkBlob(value.state);
      requireThat(
        isDeepStrictEqual(value.evidence, refs.slice(consumed)),
        "V3_REFERENCE_GAP",
      );
      if (value.dispatch === "UNSENT") {
        requireThat(key === null && !pending, "V3_INVALID_CHECKPOINT");
      } else {
        requireThat(key && key.trim(), "V3_KEY");
        if (value.dispatch === "RESERVED") {
          requireThat(
            !pending && !dispatches.has(key),
            "V3_ALREADY_DISPATCHED",
          );
          pending = key;
        } else {
          const prior = dispatches.get(key);
          requireThat(
            key === pending &&
              prior?.phase === value.phase &&
              prior.sequence === value.sequence,
            "V3_RESERVATION_MISMATCH",
          );
          pending = null;
        }
        dispatches.set(key, value);
      }
      consumed = refs.length;
      checkpoints.push(value);
    } else if (entry.type === "open") {
      requireThat(!open.has(entry.name), "V3_ALREADY_OPEN");
      open.add(entry.name);
    } else
      requireThat(
        entry.type === "closed" && open.delete(entry.name),
        "V3_UNKNOWN_OWNER",
      );
  }
  requireThat(isDeepStrictEqual(head, expected), "V3_CHAIN_HEAD");
  requireThat(
    names.every((n) => members.has(n) || n === lock || n === sealFile),
    "V3_UNKNOWN_MEMBER",
  );
  return { frozen, head, refs, checkpoints, open, dispatches, members };
}
type History = ReturnType<typeof replay>;

function lockIdentity(root: string) {
  const file = path.join(root, lock);
  privatePath(file);
  const { dev, ino } = fs.statSync(file, { bigint: true });
  return dev + "-" + ino;
}
function writer(
  root: string,
  context: LeaseContext,
  history: History,
  current: RunOptions["current"],
  owner: string,
) {
  const { frozen, open, dispatches, checkpoints, refs } = history;
  let { head } = history;
  let busy = false,
    failed = false,
    unknown = false,
    consumed = checkpoints.reduce((n, c) => n + c.evidence.length, 0);
  const active = () => {
    assertLease(context, root);
    requireThat(lockIdentity(root) === owner, "V3_REPLACED_LOCK");
    requireThat(
      !failed &&
        !fs.existsSync(path.join(root, sealFile)) &&
        isDeepStrictEqual(head, readJSON(path.join(root, headFile))),
      "V3_INACTIVE_RUN",
    );
  };
  const append = (entry: Entry) => {
    active();
    const file = path.join(root, blockName(head.count + 1));
    requireThat(!fs.existsSync(file), "V3_DUPLICATE_BLOCK");
    failed = true;
    writeJSON(file, { parent: head, entry });
    head = { count: head.count + 1, digest: sha(read(file)) };
    writeJSON(path.join(root, headFile), head);
    failed = false;
  };
  const store = (value: unknown, mediaType?: string): ContentRef => {
    active();
    const binary = Buffer.isBuffer(value);
    const bytes = binary ? value : Buffer.from(JSON.stringify(value));
    const ref = {
      sha256: sha(bytes),
      bytes: bytes.length,
      mediaType:
        mediaType ?? (binary ? "application/octet-stream" : "application/json"),
    };
    const filename = path.join(root, blobName(ref));
    if (fs.existsSync(filename)) load(root, ref);
    else {
      const fd = fs.openSync(filename, "wx", 0o600);
      try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      syncDir(root);
    }
    return ref;
  };
  const save = (
    position: Position,
    snapshot: Snapshot,
    dispatch: Checkpoint["dispatch"],
    key: string | null,
  ) => {
    const value: Checkpoint = {
      ...scope(frozen),
      phase: position.phase,
      sequence: position.sequence,
      at: now(),
      watermark: snapshot.watermark ?? unavailable,
      evidence: refs.slice(consumed),
      dispatch,
      state: store(snapshot.state),
    };
    assertCheckpoint(value, frozen);
    append({ type: "checkpoint", key, value });
    consumed = refs.length;
    checkpoints.push(structuredClone(value));
    if (key) dispatches.set(key, structuredClone(value));
    return value;
  };
  return {
    frozen,
    get refs() {
      return structuredClone(refs);
    },
    get checkpoints() {
      return structuredClone(checkpoints);
    },
    status(key: string) {
      return dispatches.get(key)?.dispatch ?? "UNSENT";
    },
    load: (ref: ContentRef) => load(root, ref),
    json: (ref: ContentRef): unknown => JSON.parse(load(root, ref).toString()),
    record(meta: EvidenceMeta, value: unknown, mediaType?: string) {
      const ref: EvidenceRef = {
        session: unavailable,
        task: unavailable,
        execution: unavailable,
        call: unavailable,
        at: now(),
        watermark: unavailable,
        ...meta,
        ...scope(frozen),
        content: { value: store(value, mediaType) },
      };
      assertEvidenceRef(ref, frozen);
      append({ type: "evidence", ref });
      refs.push(structuredClone(ref));
      return ref;
    },
    /** Record before starting the worker/bridge. Call release only after verified teardown. */
    own(name: string) {
      requireThat(name.trim() && !open.has(name), "V3_ALREADY_OPEN");
      append({ type: "open", name, at: now() });
      open.add(name);
      let released = false;
      return () => {
        requireThat(!released, "V3_ALREADY_CLOSED");
        append({ type: "closed", name, at: now() });
        open.delete(name);
        released = true;
      };
    },
    checkpoint(position: Position, snapshot: Snapshot) {
      requireThat(!busy, "V3_DISPATCH_BUSY");
      return save(position, snapshot, "UNSENT", null);
    },
    async dispatch<T extends Snapshot>(
      key: string,
      position: Position,
      invoke: () => Promise<T>,
    ): Promise<T> {
      requireThat(!unknown, "V3_DISPATCH_UNKNOWN");
      requireThat(
        !busy && key.trim() && !dispatches.has(key),
        "V3_ALREADY_DISPATCHED",
      );
      verifyPlan(frozen, current());
      const request = { phase: position.phase, sequence: position.sequence };
      save(request, { state: { key } }, "RESERVED", key);
      busy = true;
      try {
        const result = await invoke();
        save(request, result, "COMPLETED", key);
        return result;
      } catch (error) {
        if (!failed)
          save(
            request,
            {
              state: {
                key,
                reason: "INTERRUPTED_AFTER_RESERVATION",
                failureDigest: sha(
                  error instanceof Error ? error.message : String(error),
                ),
              },
            },
            "UNKNOWN",
            key,
          );
        unknown = true;
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}
export type Run = ReturnType<typeof writer>;

async function access<T>(
  options: RunOptions,
  fn: (run: Run) => Promise<T>,
  create: boolean,
) {
  const { root, frozen, current } = options;
  guard(root);
  const checked = verifyPlan(frozen, current());
  if (create) {
    mkdir(path.dirname(root));
    fs.mkdirSync(root, { mode: 0o700 });
    syncDir(path.dirname(root));
  }
  rootCheck(root);
  if (create)
    fs.writeFileSync(path.join(root, lock), "", { flag: "wx", mode: 0o600 });
  const owner = lockIdentity(root);
  return lease(root, async (context) => {
    requireThat(!fs.existsSync(path.join(root, sealFile)), "V3_SEALED");
    if (create) {
      const file = path.join(root, planFile);
      writeJSON(file, checked);
      writeJSON(path.join(root, headFile), {
        count: 0,
        digest: sha(read(file)),
      });
    }
    const history = replay(root);
    requireThat(lockIdentity(root) === owner, "V3_REPLACED_LOCK");
    requireThat(history.frozen.freeze === checked.freeze, "V3_FREEZE_DRIFT");
    requireThat(!history.open.size, "V3_STOP_UNCONFIRMED");
    requireThat(
      [...history.dispatches.values()].every((v) => v.dispatch === "COMPLETED"),
      "V3_DISPATCH_UNKNOWN",
    );
    const result = await fn(writer(root, context, history, current, owner));
    requireThat(lockIdentity(root) === owner, "V3_REPLACED_LOCK");
    assertLease(context, root);
    requireThat(!history.open.size, "V3_STOP_UNCONFIRMED");
    return result;
  });
}
export const begin = <T>(options: RunOptions, fn: (run: Run) => Promise<T>) =>
  access(options, fn, true);
export const resume = <T>(options: RunOptions, fn: (run: Run) => Promise<T>) =>
  access(options, fn, false);

function manifest(root: string, history: History) {
  requireThat(!history.open.size, "V3_STOP_UNCONFIRMED");
  requireThat(history.checkpoints.length > 0, "V3_MISSING_CHECKPOINT");
  return {
    schema: "v3-seal-1",
    freeze: history.frozen.freeze,
    head: history.head,
    members: [...history.members]
      .sort()
      .map((name) => ({ name, sha256: sha(read(path.join(root, name))) })),
  };
}
export async function seal(root: string) {
  rootCheck(root);
  const owner = lockIdentity(root);
  return lease(root, async (context) => {
    const file = path.join(root, sealFile);
    requireThat(!fs.existsSync(file), "V3_SEALED");
    const result = manifest(root, replay(root));
    assertLease(context, root);
    requireThat(lockIdentity(root) === owner, "V3_REPLACED_LOCK");
    writeJSON(file, result);
    return verify(root);
  });
}
/** Pure file replay. No source checkout, target or judge process is launched. */
export function verify(root: string, expectedDigest?: string) {
  const history = replay(root);
  const file = path.join(root, sealFile);
  privatePath(file);
  const raw = read(file),
    digest = sha(raw);
  requireThat(
    expectedDigest === undefined || expectedDigest === digest,
    "V3_SEAL_DIGEST",
  );
  requireThat(
    isDeepStrictEqual(JSON.parse(raw.toString()), manifest(root, history)),
    "V3_SEAL_CHANGED",
  );
  const { frozen, refs, checkpoints, dispatches } = history;
  return {
    digest,
    frozen,
    refs,
    checkpoints,
    dispatches,
    load: (ref: ContentRef) => load(root, ref),
    json: (ref: ContentRef): unknown => JSON.parse(load(root, ref).toString()),
  };
}
/** A chain witness for interruption reconciliation only. Cannot be exported or resumed. */
export function prefixEvidence(root: string) {
  requireThat(
    process.env.BENCHMARK_DISABLE_TARGET === "1" &&
      process.env.BENCHMARK_DISABLE_JUDGE === "1",
    "V3_DISABLE_DISPATCH",
  );
  const h = replay(root);
  requireThat(!fs.existsSync(path.join(root, sealFile)), "V3_ALREADY_SEALED");
  return {
    ...h,
    load: (ref: ContentRef) => load(root, ref),
    json: (ref: ContentRef): unknown => JSON.parse(load(root, ref).toString()),
  };
}
export function exportBundle(root: string, destination: string) {
  const { digest } = verify(root);
  guard(destination);
  requireThat(
    !destination.startsWith(root + path.sep) && !fs.existsSync(destination),
    "V3_EXPORT_DESTINATION",
  );
  copyTree(root, destination, inventory(root, new Set([lock])));
  return verify(destination, digest);
}
