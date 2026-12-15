/** Store format at the frozen Core revision. Pure reconstruction, including
 * the public projection. Never instantiate a Store or open an evidence path. */
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { repository, requireThat as check, sha } from "../../../io.ts";
import { pairPolicy } from "../../v3/pair.ts";
import { formalDigest } from "../contract.ts";
import type { ActionSource } from "./native-action.ts";

export const nativeVersion = "native-store-v2";
export const feedbackVersion = "feedback-v1";
export const captureBudgetVersion = "capture-budget-v1";
// New policies and workloads require a separate review and evidence freeze.
export const feedbackScope = Object.freeze({
  isolation: "private-window-diagnostic-v2",
  version: "issue8-private-pair-v2",
  workload: "issue8-private-window-v4",
  windowPolicy: "issue8-fixed-200000-v2",
  window: 200000,
} as const);
export const nativeEvidence = formalDigest({
  version: pairPolicy,
  schema: "formal-seal-v1",
  receipts: [
    "capture",
    "formal.route",
    "formal.opportunity",
    "formal.observation",
    "formal.call",
  ],
  page: "resource-pages-v2",
  store: nativeVersion,
  launch: 1,
  captureBudget: captureBudgetVersion,
  feedback: {
    version: feedbackVersion,
    scope: feedbackScope,
    shutdownTransactions: [],
  },
  effects: "workspace-first-create-v1",
});
export function coreRoot(domain: string) {
  check(/^[a-f0-9]{64}$/.test(domain), "NATIVE_DOMAIN");
  return path.join(
    repository,
    ".local/benchmark/secretary-formal",
    domain,
    "home/core",
  );
}
type Row = Record<string, any>;
export type Point = { sequence: number; digest: string; events: number };
export const emptyPoint = Object.freeze({
  sequence: 0,
  digest: "0".repeat(64),
  events: 0,
});
export const absentBaseline = Object.freeze({
  state: "ABSENT",
  point: emptyPoint,
  files: Object.freeze([]),
});
export type ObjectReader = (digest: string) => Buffer;
export function objectBytes(read: ObjectReader) {
  return (ref: Row, media = "application/json") => {
    check(
      typeof ref.sha256 === "string" &&
        /^[a-f0-9]{64}$/.test(ref.sha256) &&
        ref.path === "objects/" + ref.sha256 &&
        typeof media === "string" &&
        !!media &&
        ref.media_type === media &&
        Number.isSafeInteger(ref.bytes) &&
        ref.bytes >= 0 &&
        Object.keys(ref).sort().join() === "bytes,media_type,path,sha256",
      "NATIVE_OBJECT_REF",
    );
    const data = read(ref.sha256);
    check(
      data.length === ref.bytes && sha(data) === ref.sha256,
      "NATIVE_OBJECT_BYTES",
    );
    return data;
  };
}
export function base64(value: unknown) {
  check(typeof value === "string", "NATIVE_ENCODING");
  const bytes = Buffer.from(value, "base64");
  check(bytes.toString("base64") === value, "NATIVE_ENCODING");
  return bytes;
}
function json(bytes: Buffer) {
  const value = JSON.parse(bytes.toString());
  check(bytes.equals(Buffer.from(JSON.stringify(value))), "NATIVE_ENCODING");
  return value;
}
export type Slice = Pick<ActionSource, "mutations" | "events"> & {
  points: Point[];
  txIDs: string[];
  receipts: ActionSource["events"];
};
export function journalSlice(
  data: Buffer,
  read: ObjectReader,
  prior: Point,
  generation: number,
): Slice {
  const bytes = objectBytes(read);
  // Do not recursively interpret arbitrary user content as a Store tree.
  // Snapshot refs and event payloads are authoritative; a receipt and the
  // Task message list have one additional level of native object refs.
  const refs = (v: any) => {
    if (!v || typeof v !== "object") return;
    if (
      typeof v.path === "string" &&
      "sha256" in v &&
      "media_type" in v &&
      "bytes" in v
    ) {
      const b = bytes(v, v.media_type);
      if (v.media_type === "application/vnd.secretary.message-list+json") {
        const list = json(b);
        check(
          list.encoding === "message-refs-v1" && Array.isArray(list.messages),
          "NATIVE_MESSAGE_LIST",
        );
        for (const m of list.messages) bytes(m);
      }
      return;
    }
    for (const child of Object.values(v)) refs(child);
  };
  // Follow only the known fields of this Core version. Text, tool arguments,
  // transcripts and serialized model bodies can themselves contain arbitrary
  // JSON or paths. Never treat those values as additional object references.
  const supplied = (
    ref: Row | null | undefined,
    media = "application/json",
  ) => {
    if (ref != null) bytes(ref, media);
  };
  const out: Slice = {
    mutations: [],
    events: [],
    points: [],
    txIDs: [],
    receipts: [],
  };
  let point = prior;
  check(data.length && data.at(-1) === 10, "NATIVE_JOURNAL_TAIL");
  for (const line of data.toString().slice(0, -1).split("\n")) {
    const wrapper = json(Buffer.from(line));
    const raw = base64(wrapper.payload_b64),
      tx = json(raw),
      digest = sha(raw);
    check(
      equal(wrapper, { payload_b64: wrapper.payload_b64, sha256: digest }) &&
        tx.record_type === "JournalTransaction" &&
        tx.schema_version === 1 &&
        tx.txn_id &&
        tx.sequence === point.sequence + 1 &&
        tx.previous_digest === point.digest &&
        tx.owner_epoch === generation &&
        Array.isArray(tx.mutations) &&
        Array.isArray(tx.log_records) &&
        Array.isArray(tx.receipts),
      "NATIVE_CHAIN",
    );
    out.txIDs.push(tx.txn_id);
    const mark = { tx: tx.sequence, epoch: tx.owner_epoch };
    for (const row of tx.receipts) out.receipts.push({ ...mark, row });
    for (const m of tx.mutations) {
      const row = json(bytes(m.snapshot));
      check(
        row.record_type === m.object_type &&
          row.id === m.object_id &&
          typeof row.id === "string" &&
          row.id &&
          row.schema_version === 1 &&
          row.revision === m.new_revision &&
          Number.isSafeInteger(m.expected_revision) &&
          m.new_revision === m.expected_revision + 1,
        "NATIVE_MUTATION",
      );
      if (
        [
          "Operation",
          "AuthorizationRequest",
          "AuthorizationRule",
          "Execution",
          "TaskPlan",
        ].includes(row.record_type) ||
        (row.record_type === "ModelCall" && row.scope.execution_id) ||
        (row.record_type === "Context" && row.execution_id)
      )
        refs(row);
      switch (row.record_type) {
        case "ApiCommand":
          if (row.command === "messages") supplied(row.arguments_ref);
          break;
        case "Input":
          supplied(row.payload, "text/plain");
          break;
        case "TaskResult":
        case "Feedback":
          if (row.record_type === "TaskResult" || row.kind === "RESULT")
            supplied(row.detail_ref);
          break;
        case "TaskPlan":
          if (row.proposal_ref) {
            const proposal = json(bytes(row.proposal_ref));
            for (const ref of proposal.context_refs ?? [])
              bytes(ref, "text/plain");
          }
          break;
        case "MainPromptSnapshot":
          supplied(row.turn_context_message);
          supplied(row.system_message);
          supplied(row.memory_message_ref);
          break;
        case "Context":
          if (row.purpose === "MAIN") {
            for (const message of row.messages) supplied(message.content);
            supplied(row.tools_schema);
            supplied(row.memory_message_ref);
            if (row.raw_context) refs(row.raw_context);
          }
          break;
        case "ModelCall":
          if (!row.scope.execution_id) {
            supplied(row.request);
            supplied(row.response);
          }
      }
      if (row.record_type === "Operation" && row.receipt) {
        const receipt = json(bytes(row.receipt));
        check(!receipt.resolved_by, "NATIVE_RESOLUTION");
        refs(receipt);
      }
      out.mutations.push({ ...mark, row });
    }
    for (const row of tx.log_records) {
      check(
        row.record_type === "OperationLogRecord" &&
          row.schema_version === 1 &&
          row.event_id &&
          row.sequence === prior.events + out.events.length + 1 &&
          row.event_type,
        "NATIVE_EVENT",
      );
      const payload = bytes(row.payload);
      if (row.scope.execution_id || row.event_type.startsWith("operation."))
        refs(json(payload));
      if (row.event_type === "model.payload")
        supplied(json(payload).payload_ref);
      if (row.event_type === "model.capacity_blocked")
        supplied(json(payload).request_ref);
      out.events.push({ ...mark, row });
    }
    point = {
      sequence: tx.sequence,
      digest,
      events: prior.events + out.events.length,
    };
    out.points.push(point);
  }
  return out;
}

// Match operations and authorizations as returned by Core's list endpoints.
// Excluded fields are read from the native objects, never from display text.
const hidden = new Set([
  "record_type",
  "schema_version",
  "workspace",
  "entrypoint",
  "confirmation_ref",
  "parameters_ref",
  "parameter_constraints",
  "payload_ref",
  "candidate_ref",
  "source_ref",
  "binding_ref",
  "request_snapshot",
  "memory_source_ref",
]);
function project(value: any, key = ""): any {
  if (
    value == null ||
    ["parameters", "value", "answer", "value_schema"].includes(key)
  )
    return value;
  if (
    typeof value === "number" &&
    /(?:revision|sequence|journal_seq|bytes|version)$/.test(key)
  )
    return String(value);
  if (Array.isArray(value)) return value.map((v) => project(v));
  if (typeof value !== "object") return value;
  if ("sha256" in value && "media_type" in value && "path" in value)
    return {
      content_version: value.sha256,
      bytes: String(value.bytes),
      media_type: value.media_type,
    };
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => !hidden.has(k))
      .map(([k, v]) => [k, project(v, k)]),
  );
}
export function inventoryAt(
  mutations: ActionSource["mutations"],
  sequence: number,
) {
  const current = new Map<string, Row>();
  for (const m of mutations)
    if (m.tx <= sequence)
      current.set(m.row.record_type + ":" + m.row.id, m.row);
  const all = (kind: string) =>
    [...current.values()].filter((r) => r.record_type === kind);
  const operations = all("Operation").map(({ process, ...fields }) => {
    const id = fields.scope.execution_id;
    const execution = id && current.get("Execution:" + id);
    check(
      !id || (execution && execution.task_id === fields.scope.task_id),
      "NATIVE_EXECUTION",
    );
    return project({
      ...fields,
      scope_id: execution?.scope_id ?? null,
      process_state: process?.state ?? null,
      resolution: null,
    });
  });
  return {
    operations,
    authorizations: all("AuthorizationRequest").map((a) => project(a)),
  };
}

export function compareInventory(
  actual: ReturnType<typeof inventoryAt>,
  expected: ReturnType<typeof inventoryAt>,
) {
  for (const key of ["operations", "authorizations"] as const) {
    const rows = actual[key],
      wanted = expected[key];
    check(
      Array.isArray(rows) &&
        rows.length === wanted.length &&
        new Set(rows.map((o) => o.id)).size === rows.length &&
        wanted.every((o) => rows.some((r) => equal(r, o))),
      "NATIVE_INVENTORY",
    );
  }
}
