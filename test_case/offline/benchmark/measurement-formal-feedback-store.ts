/** Synthetic Store bytes. Each variant is built from fresh objects before hashing.
 * The writer knows neither the feedback verifier nor any live Store path. */
import { randomUUID as id } from "node:crypto";
import { sha } from "../../online/benchmark/io.ts";
import { nativeVersion } from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import { now, cursorFor, type Journal } from "./measurement-formal-feedback-journal.ts";
export type Row = Record<string, any>;
export const session = "session",
  owner = "owner";
const system = { session_id: null, task_id: null, execution_id: null };
export const main = { ...system, session_id: session };
export function stable(key: string) {
  const h = sha(key);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "4" + h.slice(13, 16),
    "8" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}
export function row(record_type: string, fields: Row): Row {
  return { schema_version: 1, record_type, id: id(), revision: 1, updated_at: now, ...fields };
}
export function revise(r: Row, fields: Row): Row {
  return { ...r, ...fields, revision: r.revision + 1 };
}
export function syntheticStore(j: Journal) {
  const objects = new Map<string, string>();
  const transactions: { cursor: string }[] = [];
  let epoch = 1, offset = 0;
  const prior = new Set<string>();
  let sequence = 0,
    digest = "0".repeat(64),
    events = 0,
    journal = "";
  const cursor = () => cursorFor(sequence, digest);
  const watermark = () => ({
    journal_sequence: String(sequence),
    journal_digest: digest,
    event_sequence: String(events),
    owner_epoch: String(epoch),
  });
  function put(value: unknown, media_type = "application/json") {
    const raw = Buffer.from(media_type === "text/plain" ? String(value) : JSON.stringify(value)),
      sha256 = sha(raw);
    objects.set(sha256, raw.toString("base64"));
    return { bytes: raw.length, path: "objects/" + sha256, sha256, media_type };
  }
  function event(
    event_type: string,
    payload: Row,
    scope: Row = system,
    actor = "HOST",
    causation_id: string | null = null,
  ) {
    const { session_id, execution_id } = scope;
    return {
      schema_version: 1,
      record_type: "OperationLogRecord",
      event_type,
      event_id: id(),
      scope,
      actor,
      stream: execution_id ? "TASK" : session_id ? "MAIN" : "SYSTEM",
      occurred_at: now,
      recorded_at: now,
      payload: put(payload),
      causation_id,
      correlation_id: execution_id ?? session_id ?? id(),
      related_object_ids: actor === "EXECUTOR" && causation_id ? [causation_id] : [],
    };
  }
  function commit(rows: Row[], logs: Row[] = [], receipt?: Row) {
    const log_records: Row[] = logs.map((e) => ({ ...e, sequence: ++events }));
    const raw = Buffer.from(
      JSON.stringify({
        record_type: "JournalTransaction",
        schema_version: 1,
        txn_id: id(),
        sequence: ++sequence,
        owner_epoch: epoch,
        previous_digest: digest,
        mutations: rows.map((r) => ({
          object_type: r.record_type,
          object_id: r.id,
          expected_revision: r.revision - 1,
          new_revision: r.revision,
          snapshot: put(r),
        })),
        log_records,
        receipts: receipt
          ? [
              {
                record_type: "CommandReceipt",
                schema_version: 1,
                status: "ACCEPTED",
                reason: null,
                journal_seq: sequence,
                ...receipt,
              },
            ]
          : [],
        committed_at: now,
      }),
    );
    digest = sha(raw);
    journal += JSON.stringify({ payload_b64: raw.toString("base64"), sha256: digest }) + "\n";
    transactions.push({ cursor: cursor().token });
    return log_records;
  }
  function finish(task_id?: string) {
    const root = "workspaces/" + task_id;
    const manifest = task_id && put({ schema_version: 1, task_id, created_at: now });
    let ino = 0;
    function stamp(kind: string, bytes = 0) {
      return {
        kind,
        bytes,
        dev: "1",
        ino: String(++ino),
        mode: kind === "file" ? 0o100600 : 0o040700,
        links: 1,
        mtime: "1",
        ctime: "1",
      };
    }
    const files = [
      ...(manifest ? ["workspaces", root, root + "/executions", root + "/work"] : ["workspaces"]).map((path) => ({
        path,
        stamp: stamp("directory"),
      })),
      ...(manifest ? [{ path: root + "/workspace.json", stamp: stamp("file", manifest.bytes), sha256: manifest.sha256 }] : []),
    ];
    const end = {
      point: { sequence, digest, events },
      journalHash: sha(journal),
      journal: { ...stamp("file", Buffer.byteLength(journal)), ino: "6" },
      files,
    };
    const closed = {
      run: j.spec.plan.run,
      freeze: j.frozen.freeze,
      domain: j.domain,
      version: nativeVersion,
      generation: epoch,
      owner,
      session,
      instance: "instance-" + epoch,
      cursor: cursor(),
      end,
    };
    return {
      closed,
      store: {
        ...closed,
        journal: Buffer.from(journal.slice(offset)).toString("base64"),
        objects: [...objects].filter(([key]) => !prior.has(key)),
        inventory: { operations: [], authorizations: [] },
      },
    };
  }
  function resume() {
    offset = journal.length;
    for (const key of objects.keys()) prior.add(key);
    epoch++;
  }
  return { put, event, commit, cursor, watermark, transactions, finish, resume, epoch: () => epoch };
}
export type Store = ReturnType<typeof syntheticStore>;
