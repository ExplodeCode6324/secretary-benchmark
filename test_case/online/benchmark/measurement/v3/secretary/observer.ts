import { isDeepStrictEqual } from "node:util";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {secretaryRoot} from "../source.ts";
import { readJSON, requireThat } from "../../../io.ts";
import type { Cursor } from "../contract.ts";
import type * as D from "../../../../../../sut/secretary-v3/src/pi_secretary/src/api/contracts.ts";
import type { CoreEndpoint } from "../../../../../../sut/secretary-v3/src/pi_secretary/src/api-v1.ts";

// Pure report replay does not need a target checkout or a live owner.
let validator: Ajv2020 | undefined;
function schema() {
  if (validator) return validator;
  const next = new Ajv2020({ strict: false });
  (addFormats as unknown as (a: Ajv2020) => void)(next);
  next.addSchema(
    readJSON(secretaryRoot + "/docs/api/v1/schema.json"),
  );
  validator = next;
  return next;
}
export class Unavailable extends Error {}
export class Rescan extends Error {}
export type Reader = (route: string) => Promise<unknown>;
export function ownerGet(endpoint: CoreEndpoint, signal?: AbortSignal): Reader {
  requireThat(
    /^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint.url),
    "S_LOOPBACK_ONLY",
  );
  return async (route) => {
    requireThat(
      /^[a-z][a-z0-9:-]*(?:\/[a-zA-Z0-9:_-]+)*(?:\?[A-Za-z0-9_=&.%+-]+)?$/.test(
        route,
      ),
      "S_ROUTE",
    );
    const response = await fetch(endpoint.url + "/api/v1/" + route, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.any([
        AbortSignal.timeout(15000),
        ...(signal ? [signal] : []),
      ]),
      headers: {
        authorization: "Bearer " + endpoint.token,
        "x-secretary-api-version": "1",
      },
    });
    const envelope = await response.json();
    requireThat(envelope.api_version === "1", "S_API_VERSION");
    if (response.status === 409)
      throw new Rescan(envelope.error?.code ?? "S_RESYNC");
    if (!response.ok)
      throw new Unavailable(
        "S_HTTP_" + response.status + ":" + route.split("?")[0],
      );
    return envelope.data;
  };
}
function version(dto: any, sub?: string) {
  requireThat(
    dto?.diagnostics_schema_version === "4" &&
      dto?.capability_version === 4 &&
      (!sub || dto[sub + "_capability_version"] === 1),
    "S_UNSUPPORTED_DIAGNOSTICS",
  );
}
export function checked<T>(name: string, value: unknown): T {
  const v = value as any;
  if (name === "Core") {
    const capability = v?.capabilities?.diagnostics;
    version(capability, "alignment");
    requireThat(
      capability.state === "supported" && capability.allowed === true,
      "S_DIAGNOSTICS_FORBIDDEN",
    );
  }
  if (name.startsWith("Diagnostics")) {
    const extra: Record<string, string> = {
      DiagnosticsMemory: "memory_state",
      DiagnosticsMemoryReceipts: "memory_state",
      DiagnosticsMaintenance: "maintenance",
      DiagnosticsRecall: "recall",
      DiagnosticsAlignment: "alignment",
    };
    version(v, extra[name]);
    if (name === "DiagnosticsCalls")
      for (const call of v.items ?? []) version(call);
  }
  const check = schema().getSchema("urn:secretary:api:v1#/$defs/" + name);
  requireThat(check, "S_SCHEMA_UNKNOWN_" + name);
  if (!check(value))
    throw new Unavailable(
      "S_INVALID_" +
        name +
        ":" +
        check.errors?.[0]?.instancePath +
        ":" +
        check.errors?.[0]?.keyword,
    );
  return value as T;
}
function decode(token: string, owner: string): Cursor {
  requireThat(
    token.length <= 1024 && /^[A-Za-z0-9_-]+$/.test(token),
    "S_CURSOR",
  );
  const parsed = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
  const { owner_id, sequence, digest } = parsed;
  requireThat(
    Object.keys(parsed).length === 3 &&
      owner_id === owner &&
      Number.isSafeInteger(sequence) &&
      sequence >= 0 &&
      /^[a-f0-9]{64}$/.test(digest),
    "S_CURSOR_IDENTITY",
  );
  return { owner, sequence, digest, token };
}
function verifyBoundary(old: Cursor, current: Cursor) {
  requireThat(
    old.owner === current.owner &&
      current.sequence >= old.sequence &&
      (current.sequence !== old.sequence || old.digest === current.digest),
    "S_CURSOR_FORK",
  );
}
export async function changes(get: Reader, from: Cursor, to: Cursor) {
  verifyBoundary(from, to);
  requireThat(
    isDeepStrictEqual(decode(from.token, from.owner), from),
    "S_CURSOR_DRIFT",
  );
  let last = from;
  const transactions: D.SyncTransaction[] = [];
  do {
    let page: D.SyncPage;
    try {
      page = checked("SyncPage", await get("sync/changes?after=" + last.token));
    } catch (e) {
      // Losing the ancestor proof cannot authorize joining a different fork.
      if (
        e instanceof Rescan &&
        e.message === "RESYNC_REQUIRED" &&
        from.sequence !== to.sequence
      )
        throw Error("S_ANCESTOR_UNVERIFIED");
      throw e;
    }
    for (const tx of page.transactions) {
      const next = decode(tx.cursor, from.owner);
      requireThat(next.sequence === last.sequence + 1, "S_TRANSACTION_GAP");
      if (next.sequence === to.sequence) verifyBoundary(to, next);
      last = next;
      transactions.push(tx);
    }
    requireThat(
      page.next_cursor === last.token &&
        (!page.has_more || page.transactions.length > 0),
      "S_SYNC_TRUNCATED",
    );
    if (!page.has_more || last.sequence >= to.sequence) break;
  } while (true);
  if (last.sequence > to.sequence) throw new Rescan("S_NEW_COMMIT");
  requireThat(isDeepStrictEqual(last, to), "S_INCOMPLETE_CURSOR");
  return transactions;
}
const safe = (id: string) => {
  requireThat(/^[a-zA-Z0-9:_-]+$/.test(id), "S_PATH_ID");
  return id;
};
export type SourceRequest = {
  request: string;
  inputId: string;
  producer: string;
  text: string;
  source: string;
  sequence: number;
  channel: string;
};
export type ReaderOptions = {
  owner: string;
  instance: string;
  session?: string;
  previous?: Cursor;
  requests: SourceRequest[];
  pageSize?: number;
};
function unique<T>(rows: T[], id: (item: T) => string) {
  const seen = new Map<string, T>();
  for (const row of rows) {
    const key = id(row);
    requireThat(
      !seen.has(key) || isDeepStrictEqual(seen.get(key), row),
      "S_OBJECT_CONFLICT",
    );
    seen.set(key, row);
  }
  return [...seen.values()];
}
function markTruncations(value: unknown, issues: Set<string>, route: string) {
  if (!value || typeof value !== "object") return;
  for (const [key, v] of Object.entries(value)) {
    if (key.endsWith("truncated") && v === true)
      issues.add("TRUNCATED:" + route + ":" + key);
    if (
      key === "status" &&
      (v === "capacity_unavailable" || v === "unavailable")
    )
      issues.add("UNAVAILABLE:" + route);
    if (v && typeof v === "object") markTruncations(v, issues, route);
  }
}

export async function progressCursor(
  get: Reader,
  owner: string,
  instance: string,
) {
  const dto = checked<D.SyncCursor>("SyncCursor", await get("sync/cursor"));
  const cursor = decode(dto.cursor, owner);
  requireThat(
    dto.sequence === String(cursor.sequence) && dto.instance_id === instance,
    "S_CURSOR_INSTANCE",
  );
  return cursor;
}

async function beginRead(get: Reader, o: ReaderOptions) {
  const core = checked<D.Core>("Core", await get("core"));
  requireThat(
    core.owner_id === o.owner &&
      core.data_domain_id === o.owner &&
      core.instance_id === o.instance &&
      (!o.session || core.session_id === o.session),
    "S_IDENTITY_CHANGE",
  );
  const current = () => progressCursor(get, core.owner_id, core.instance_id);
  const before = await current();
  const transactions = await changes(get, o.previous ?? before, before);
  const issues = new Set<string>();
  let stamp: D.DiagnosticsWatermark | undefined;
  function same(dto: {
    watermark: D.DiagnosticsWatermark;
    session_id?: string | null;
  }) {
    const w = dto.watermark;
    if (dto.session_id != null)
      requireThat(dto.session_id === core.session_id, "S_SESSION");
    if (w.journal_sequence !== String(before.sequence))
      throw new Rescan("S_MOVING_WATERMARK");
    requireThat(
      w.journal_digest === before.digest &&
        (!stamp || isDeepStrictEqual(stamp, w)),
      "S_DIAGNOSTIC_FORK",
    );
    stamp = w;
  }
  async function read<T>(name: string, route: string) {
    const dto = checked<T>(name, await get(route));
    if (name.startsWith("Diagnostics")) {
      same(dto as T & { watermark: D.DiagnosticsWatermark });
      if (name !== "DiagnosticsOverview")
        markTruncations(dto, issues, route.split("?")[0]);
    }
    return dto;
  }
  async function pages<
    T extends { next_cursor: string | null; total?: number; version?: string },
  >(name: string, route: string, field: keyof T, view?: string) {
    const all: T[] = [];
    let cursor: string | null = null,
      count = 0;
    const seen = new Set<string>();
    do {
      const query = new URLSearchParams({ limit: String(o.pageSize ?? 20) });
      if (cursor) query.set("cursor", cursor);
      const page: T = await read<T>(
        name,
        route + (route.includes("?") ? "&" : "?") + query,
      );
      const rows = page[field];
      requireThat(
        Array.isArray(rows) &&
          (!view || ("view" in page && page.view === view)),
        "S_PAGE_VIEW",
      );
      if (
        all.length &&
        (page.total !== all[0].total || page.version !== all[0].version)
      )
        throw new Rescan("S_PAGE_DRIFT");
      count += rows.length;
      all.push(page);
      cursor = page.next_cursor;
      if (cursor !== null) {
        if (!cursor || seen.has(cursor) || !rows.length)
          throw new Unavailable("S_PAGE_STALLED:" + name);
        seen.add(cursor);
      }
    } while (cursor);
    if (all[0].total !== undefined && count !== all[0].total)
      throw new Unavailable("S_PAGE_TRUNCATED:" + name);
    return all;
  }
  async function finish() {
    const after = await current();
    const delta = await changes(get, before, after);
    if (delta.length) throw new Rescan("S_CONCURRENT_COMMIT");
    return after;
  }
  return { core, transactions, issues, same, read, pages, finish };
}

async function readOnce(get: Reader, o: ReaderOptions) {
  const { core, transactions, issues, same, read, pages, finish } =
    await beginRead(get, o);
  const overview = await read<D.DiagnosticsOverview>(
    "DiagnosticsOverview",
    "diagnostics/overview",
  );
  const listed = await pages<D.DiagnosticsCalls>(
    "DiagnosticsCalls",
    "diagnostics/calls",
    "items",
  );
  const calls = unique(
    listed.flatMap((p) => p.items),
    (c) => c.id,
  );
  if (calls.length !== overview.call_count)
    throw new Unavailable("S_CALL_COUNT");
  // A first page freezes membership only. Recheck every current state.
  for (const call of calls) {
    same(call);
    const detail = await read<D.DiagnosticsCall>(
      "DiagnosticsCall",
      "diagnostics/calls/" + safe(call.id),
    );
    requireThat(
      call.id === detail.id && isDeepStrictEqual(detail, call),
      "S_CALL_DETAIL",
    );
  }
  const memory = await pages<D.DiagnosticsMemory>(
    "DiagnosticsMemory",
    "diagnostics/memory",
    "targets",
  );
  const receipts = await pages<D.DiagnosticsMemoryReceipts>(
    "DiagnosticsMemoryReceipts",
    "diagnostics/memory-receipts",
    "receipts",
  );
  const maintenance = await pages<D.DiagnosticsMaintenance>(
    "DiagnosticsMaintenance",
    "diagnostics/maintenance",
    "cycles",
  );
  const alignment: D.DiagnosticsAlignment[] = [];
  for (const view of ["jobs", "sweeps", "findings"] as const)
    alignment.push(
      ...(await pages<D.DiagnosticsAlignment>(
        "DiagnosticsAlignment",
        "diagnostics/alignment?view=" + view,
        view,
        view,
      )),
    );
  const owners = await pages<D.DiagnosticsRecall>(
    "DiagnosticsRecall",
    "diagnostics/recall",
    "items",
    "owners",
  );
  const recall = [];
  for (const row of owners.flatMap((p) => p.items)) {
    const id = row.metadata.id;
    if (!id) {
      issues.add("UNOBSERVED:recall.owner");
      continue;
    }
    const route = "diagnostics/recall?id=" + safe(id);
    const view = (v: string) =>
      pages<D.DiagnosticsRecall>(
        "DiagnosticsRecall",
        route + "&view=" + v,
        "items",
        v,
      );
    recall.push({
      owner: row,
      observations: await view("observations"),
      requests: await view("requests"),
    });
  }
  const tasks = [];
  const summaries = (
    await pages<D.TaskPage>("TaskPage", "tasks", "items")
  ).flatMap((p) => p.items);
  for (const summary of summaries) {
    const id = safe(summary.id);
    const task = await read<D.TaskDetail>("TaskDetail", "tasks/" + id);
    const diagnostic = await read<D.DiagnosticsTask>(
      "DiagnosticsTask",
      "diagnostics/tasks/" + id,
    );
    requireThat(
      task.id === id &&
        diagnostic.task_id === id &&
        task.revision === summary.revision,
      "S_TASK_ID",
    );
    const executions = [];
    for (const execution of diagnostic.executions) {
      const key = safe(execution.execution_id);
      const dto = await read<D.Execution>("Execution", "executions/" + key);
      const check = await read<D.DiagnosticsTask>(
        "DiagnosticsTask",
        "diagnostics/executions/" + key,
      );
      requireThat(
        dto.id === key &&
          dto.task_id === id &&
          dto.state === execution.state &&
          check.task_id === id &&
          isDeepStrictEqual(check.executions, [execution]) &&
          isDeepStrictEqual(
            execution.call_ids,
            calls
              .filter((c) => c.execution_id === key && c.task_id === id)
              .map((c) => c.id),
          ),
        "S_EXECUTION_ID",
      );
      executions.push({ dto, diagnostic: check });
    }
    tasks.push({ summary, task, diagnostic, executions });
  }
  const pending = (
    await pages<D.WorldPendingPage>(
      "WorldPendingPage",
      "world/pending",
      "items",
    )
  ).flatMap((p) => p.items);
  const batches = (
    await pages<D.WorldBatchPage>("WorldBatchPage", "world/batches", "items")
  ).flatMap((p) => p.items);
  const operations = (
    await pages<D.OperationPage>("OperationPage", "operations", "items")
  ).flatMap((p) => p.items);
  const details = [];
  for (const batch of batches) {
    const result = await read<D.WorldBatchResult>(
      "WorldBatchResult",
      "world/batches/" + safe(batch.batch_id),
    );
    requireThat(
      result.batch_id === batch.batch_id &&
        result.operation_id === batch.operation_id &&
        batch.status === result.status &&
        (!batch.session_id || core.session_id === batch.session_id),
      "S_BATCH_ID",
    );
    const operation = batch.operation_id
      ? await read<D.OperationDetail>(
          "OperationDetail",
          "operations/" + safe(batch.operation_id),
        )
      : null;
    if (operation)
      requireThat(
        operation.id === batch.operation_id &&
          operation.action.action === "world.change" &&
          operations.some((x) => x.id === operation.id),
        "S_WORLD_OPERATION",
      );
    details.push({ result, operation });
  }
  const authorizations = (
    await pages<D.AuthorizationPage>(
      "AuthorizationPage",
      "authorizations",
      "items",
    )
  ).flatMap((p) => p.items);
  const decisions = (
    await pages<D.DecisionPage>("DecisionPage", "decisions", "items")
  ).flatMap((p) => p.items);
  const messages: D.Message[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const page: D.Timeline = await read<D.Timeline>(
      "Timeline",
      "timeline?limit=200" +
        (cursor
          ? "&direction=before&cursor=" + encodeURIComponent(cursor)
          : ""),
    );
    const visible = page.items.filter(
      (m): m is D.Message => m.kind === "message",
    );
    for (const message of visible) {
      const parts = new Set<string>();
      while (message.next_cursor) {
        if (parts.has(message.next_cursor))
          throw new Unavailable("S_MESSAGE_STALLED");
        parts.add(message.next_cursor);
        const fragment = await read<D.Message>(
          "Message",
          "messages/" +
            safe(message.id) +
            "/content?cursor=" +
            encodeURIComponent(message.next_cursor),
        );
        requireThat(
          fragment.id === message.id && fragment.revision === message.revision,
          "S_MESSAGE_FORK",
        );
        message.text += fragment.text;
        message.next_cursor = fragment.next_cursor;
      }
    }
    messages.unshift(...visible);
    cursor = page.before;
    if (cursor && cursors.has(cursor))
      throw new Unavailable("S_TIMELINE_STALLED");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  const requests = [];
  for (const r of o.requests) {
    if (r.producer !== "MASTER") continue;
    const request = await read<D.RequestStatus>(
      "RequestStatus",
      "requests/" + safe(r.request),
    );
    requireThat(
      request.receipt.request_id === r.request &&
        request.resources.some((x) => x.type === "Input" && x.id === r.inputId),
      "S_INPUT_RECEIPT",
    );
    requests.push(request);
  }
  const after = await finish();
  return {
    identity: core,
    cursor: after,
    transactions,
    issues: [...issues],
    core: { overview, calls, memory, receipts, maintenance, alignment },
    recall,
    owners,
    tasks,
    operations,
    decisions,
    authorizations,
    world: { pending, batches, details },
    messages,
    requests,
  };
}
async function consistent<T>(read: () => Promise<T>) {
  const retries: string[] = [];
  for (let n = 0; n < 4; n++) {
    try {
      return { ...(await read()), retries };
    } catch (e) {
      if (!(e instanceof Rescan)) throw e;
      retries.push(e.message);
    }
  }
  throw new Unavailable("S_INCONSISTENT:" + retries.join(","));
}
export function observeCore(get: Reader, options: ReaderOptions) {
  return consistent(() => readOnce(get, options));
}
/** Read while R is holding the response. Do not attach post-turn revisions to
 * a Main call whose working-memory projection predates maintenance. */
export function requestMemory(
  get: Reader,
  o: ReaderOptions,
  digest: string,
  role: D.DiagnosticsCall["role"] = "main",
) {
  return consistent(async () => {
    const { core, issues, pages, same, finish } = await beginRead(get, o);
    const memory = await pages<D.DiagnosticsMemory>(
      "DiagnosticsMemory",
      "diagnostics/memory",
      "targets",
    );
    const calls = await pages<D.DiagnosticsCalls>(
      "DiagnosticsCalls",
      "diagnostics/calls?role=" + safe(role),
      "items",
    );
    const rows = calls.flatMap((p) => p.items);
    for (const row of rows) same(row);
    const cursor = await finish();
    const matches = rows.filter(
      (c) =>
        c.role === role &&
        c.request_evidence.reference?.content_version === digest,
    );
    return {
      cursor,
      memory,
      digest,
      session: core.session_id,
      issues: [...issues],
      call: matches.length === 1 ? matches[0] : null,
    };
  });
}
export type Snapshot = Awaited<ReturnType<typeof observeCore>>;
