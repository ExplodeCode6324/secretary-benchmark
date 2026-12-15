/** Deterministic Store frames for the sealed H2 lifecycle fixtures. */
import { sha } from "../../online/benchmark/io.ts";
import type {
  Boundary,
  Stamp,
} from "../../online/benchmark/measurement/formal/secretary/native-proof.ts";
import {
  absentBaseline,
  nativeVersion,
} from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
type Row = Record<string, any>;
export function nativeLog(run: string, freeze: string, domain: string) {
  let sequence = 0,
    digest = "0".repeat(64),
    epoch = 0,
    journal = "",
    offset = 0,
    prior: Boundary | null = null;
  const known = new Set<string>(),
    objects = new Map<string, Buffer>();
  const put = (v: Row) => {
    const data = Buffer.from(JSON.stringify(v)),
      key = sha(data);
    objects.set(key, data);
    return {
      path: "objects/" + key,
      sha256: key,
      bytes: data.length,
      media_type: "application/json",
    };
  };
  const base = () => ({
    run,
    freeze,
    domain,
    generation: epoch,
    version: nativeVersion,
  });
  const rows = new Map<string, Row>();
  function initial(generation: number) {
    epoch = generation;
    return { ...base(), initial: prior ?? absentBaseline };
  }
  const stamp = (kind: Stamp["kind"], bytes: number): Stamp => ({
    kind,
    dev: "1",
    ino: kind === "file" ? "2" : "3",
    mode: kind === "file" ? 0o100600 : 0o040700,
    links: 1,
    bytes,
    mtime: "1",
    ctime: "1",
  });
  function through(
    n: number,
    state: string,
    inventory: { operations: Row[]; authorizations: Row[] },
  ) {
    while (sequence < n) {
      const mutations: Row[] = [],
        events: Row[] = [];
      const mutate = (record_type: string, row: Row) => {
        const key = record_type + ":" + row.id;
        const expected_revision = rows.get(key)?.revision ?? 0;
        const current = {
          schema_version: 1,
          record_type,
          ...row,
          revision: expected_revision + 1,
        };
        rows.set(key, current);
        mutations.push({
          object_type: record_type,
          object_id: row.id,
          expected_revision,
          new_revision: current.revision,
          snapshot: put(current),
        });
      };
      if (!sequence) {
        mutate("CoreIdentity", { id: "identity", owner_id: "owner" });
        for (let i = 1; i <= 200; i++)
          events.push({
            record_type: "OperationLogRecord",
            schema_version: 1,
            event_id: "event-" + i,
            sequence: i,
            event_type: "test",
            scope: { session_id: "session" },
            payload: put({}),
          });
      }
      sequence++;
      if (sequence === n) {
        mutate("Session", { id: "session", owner_epoch: epoch, state });
        for (const {
          process_state,
          resolution,
          scope_id,
          revision,
          ...o
        } of inventory.operations) {
          if (!rows.has("Operation:" + o.id))
            mutate("Operation", {
              ...o,
              ...(process_state ? { process: { state: process_state } } : {}),
            });
        }
        for (const { revision, ...a } of inventory.authorizations)
          if (!rows.has("AuthorizationRequest:" + a.id))
            mutate("AuthorizationRequest", a);
      }
      const raw = Buffer.from(
        JSON.stringify({
          record_type: "JournalTransaction",
          schema_version: 1,
          sequence,
          txn_id: "tx-" + sequence,
          owner_epoch: epoch,
          previous_digest: digest,
          mutations,
          log_records: events,
          receipts: [],
        }),
      );
      digest = sha(raw);
      journal +=
        JSON.stringify({
          payload_b64: raw.toString("base64"),
          sha256: digest,
        }) + "\n";
    }
    return { sequence, digest };
  }
  function finish(cursor: Row) {
    const end: Boundary = {
      point: { sequence, digest, events: 200 },
      journalHash: sha(journal),
      journal: stamp("file", Buffer.byteLength(journal)),
      files: [{ path: "workspaces", stamp: stamp("directory", 0) }],
    };
    const closed = {
      ...base(),
      owner: "owner",
      session: "session",
      instance: "instance-" + epoch,
      cursor,
      end,
    };
    const list = (kind: string) =>
      [...rows.values()]
        .filter((r) => r.record_type === kind)
        .map(({ id, revision }) => ({ id, revision }));
    const store = {
      ...closed,
      journal: Buffer.from(journal.slice(offset)).toString("base64"),
      inventory: {
        operations: list("Operation"),
        authorizations: list("AuthorizationRequest"),
      },
      objects: [...objects]
        .filter(([id]) => !known.has(id))
        .map(([id, b]) => [id, b.toString("base64")]),
    };
    for (const id of objects.keys()) known.add(id);
    offset = journal.length;
    prior = end;
    return { store, closed };
  }
  return { initial, through, finish };
}
