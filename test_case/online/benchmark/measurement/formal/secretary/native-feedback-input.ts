/** Read only the sealed command, domain revisions and typed events. Neither
 * text equality nor a matching DTO establishes the occurrence of an input. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { SourceRequest, Snapshot } from "../../v3/secretary/observer.ts";
import { formalDigest } from "../contract.ts";
import { stable } from "./native-action.ts";
import {
  json,
  one,
  rows,
  uuid,
  type Entry,
  type Row,
  type Source,
} from "./native-action-task.ts";

export type Span = Source & {
  after: number;
  receipts: Entry[];
};
export const mainScope = (session: string) => ({
  session_id: session,
  task_id: null,
  execution_id: null,
});
export const changes = (s: Span, type: string) =>
  s.mutations.filter((m) => m.tx > s.after && m.row.record_type === type);
export const logs = (s: Span, name: string) =>
  s.logs.filter((e) => e.row.event_type === name);
export const current = (s: Span, type: string) => {
  const map = new Map<string, Row>();
  for (const m of s.mutations)
    if (m.row.record_type === type) map.set(m.row.id, m.row);
  return [...map.values()];
};

export function receipt(
  s: Span,
  tx: number,
  request: string,
  hash: string,
  id: string,
) {
  const r = one(
    s.receipts.filter((m) => m.tx === tx || m.row.request_id === request),
    "FEEDBACK_RECEIPT",
  );
  check(
    r.tx === tx &&
      equal(r.row, {
        record_type: "CommandReceipt",
        schema_version: 1,
        request_id: request,
        request_hash: hash,
        status: "ACCEPTED",
        object_id: id,
        reason: null,
        journal_seq: tx,
      }),
    "FEEDBACK_RECEIPT",
  );
}

export function contextMessages(s: Span, entry: Entry) {
  const c = entry.row;
  const event = one(
    logs(s, "model.context").filter((l) => l.value.id === c.id),
    "FEEDBACK_CONTEXT",
  );
  const refs = c.messages.map((m: Row) => m.content);
  check(
    event.tx === entry.tx &&
      equal(event.value, c) &&
      equal(event.row.scope, mainScope(s.session)) &&
      c.session_id === s.session &&
      c.execution_id === null &&
      c.purpose === "MAIN" &&
      s
        .bytes(c.raw_context, "application/vnd.secretary.message-list+json")
        .equals(
          Buffer.from(
            JSON.stringify({ encoding: "message-refs-v1", messages: refs }),
          ),
        ),
    "FEEDBACK_CONTEXT",
  );
  return refs.map((ref: Row) => json(s, ref)) as Row[];
}

export function claim(
  s: Span,
  inputID: string,
  text: string,
  key: string,
  feedback?: Row,
) {
  const history = rows(s, "Input", inputID);
  check(history.length === (feedback ? 2 : 3), "FEEDBACK_ACCEPTANCE");
  const [first, claimed, handled] = history;
  const source = first.row,
    id = claimed.row.loop_id;
  const scope = mainScope(s.session);
  const accepted = one(
    logs(s, "input.accepted").filter((e) => e.value.id === inputID),
    "FEEDBACK_ACCEPTANCE",
  );
  check(
    first.tx > s.after &&
      source.revision === 1 &&
      source.session_id === s.session &&
      uuid(inputID) &&
      uuid(id) &&
      source.dedupe_key === key &&
      source.feedback_id === (feedback?.id ?? null) &&
      source.producer === (feedback ? "SCHEDULER" : "MASTER") &&
      source.state === "ACCEPTED" &&
      source.loop_id === null &&
      !source.attachments &&
      !source.failure_action &&
      !source.withdrawal &&
      !source.content_digest &&
      !source.guidance_id &&
      Number.isSafeInteger(Date.parse(source.received_at)) &&
      s.bytes(source.payload, "text/plain").equals(Buffer.from(text)) &&
      current(s, "Input").filter((i) => i.dedupe_key === key).length === 1 &&
      accepted.tx === first.tx &&
      accepted.row.actor === (feedback ? "SCHEDULER" : "MASTER_UI") &&
      equal(
        accepted.row.scope,
        feedback
          ? {
              ...scope,
              task_id: feedback.task_id,
              execution_id: feedback.execution_id,
            }
          : scope,
      ) &&
      equal(accepted.value, source) &&
      accepted.row.payload.sha256 === sha(JSON.stringify(source)),
    "FEEDBACK_ACCEPTANCE",
  );
  for (const [i, m] of history.entries())
    if (i)
      check(
        equal(m.row, {
          ...source,
          revision: i + 1,
          updated_at: m.row.updated_at,
          loop_id: id,
          state: i === 1 ? "CLAIMED" : "HANDLED",
        }),
        "FEEDBACK_REVISION",
      );
  const session = one(
    changes(s, "Session").filter((m) => m.tx === claimed.tx),
    "FEEDBACK_CLAIM",
  ).row;
  const prompt = one(rows(s, "MainPromptSnapshot", id), "FEEDBACK_CLAIM");
  const checkpoints = changes(s, "Context").filter(
    (m) => m.row.loop_id === id && m.row.capture_kind === "CHECKPOINT",
  );
  check(checkpoints.length, "FEEDBACK_CLAIM");
  const cp = checkpoints[0],
    c = cp.row;
  check(
    prompt.tx === claimed.tx &&
      prompt.row.session_id === s.session &&
      session.state === "RUNNING" &&
      session.active_loop_id === id &&
      equal(session.claimed_input_ids, [inputID]) &&
      claimed.tx < cp.tx &&
      Number.isSafeInteger(c.protected_from_index) &&
      c.protected_from_index > 0 &&
      checkpoints.every(
        (m) =>
          equal(m.row.input_ids, [inputID]) &&
          changes(s, "Session").some(
            (x) =>
              x.tx === m.tx &&
              x.row.active_loop_id === id &&
              x.row.last_context_id === m.row.id,
          ),
      ),
    "FEEDBACK_CLAIM",
  );
  const message = {
    role: "user",
    content: text,
    timestamp: Date.parse(source.received_at),
    secretary_input: {
      version: 1,
      session_id: s.session,
      input_id: inputID,
      content_sha256: source.payload.sha256,
    },
  };
  const wireTag = sha(JSON.stringify(message));
  const input = one(
    logs(s, "main.message").filter(
      (e) =>
        e.row.event_id === stable("main.input.message:" + inputID) ||
        e.value.secretary_input?.input_id === inputID,
    ),
    "FEEDBACK_MESSAGE",
  );
  const firstMessages = contextMessages(s, cp);
  const turn = firstMessages.at(-2)!;
  check(
    cp.tx < input.tx &&
      input.row.event_id === stable("main.input.message:" + inputID) &&
      input.row.actor === "MAIN" &&
      equal(input.row.scope, scope) &&
      input.row.payload.sha256 === wireTag &&
      firstMessages.length === c.protected_from_index + 2 &&
      equal(firstMessages.at(-1), message) &&
      turn.role === "user" &&
      turn.secretary_turn_context?.session_id === s.session &&
      turn.secretary_turn_context?.loop_id === id &&
      turn.secretary_turn_context?.content_sha256 === sha(turn.content) &&
      prompt.row.turn_context_hash === sha(turn.content) &&
      equal(c.messages.at(-2).content, prompt.row.turn_context_message),
    "FEEDBACK_MESSAGE",
  );
  // Only the prefix can be cropped. Bind the actual suffix by occurrence,
  // including its exact JSON bytes, not by searching for a quoted body.
  function request(messages: Row[], sourceID: string, tx: number) {
    const checkpoint = one(
      checkpoints.filter((m) => m.row.id === sourceID),
      "FEEDBACK_SOURCE",
    );
    const cc = checkpoint.row,
      at = cc.protected_from_index;
    const raw = contextMessages(s, checkpoint);
    const start = messages.length - (raw.length - at);
    check(
      input.tx < checkpoint.tx &&
        checkpoint.tx < tx &&
        start >= 1 &&
        checkpoints.findLast((m) => m.tx < tx) === checkpoint &&
        Number.isSafeInteger(at) &&
        at > 0 &&
        equal(cc.messages[at].content, prompt.row.turn_context_message) &&
        cc.messages[at + 1].content.sha256 === wireTag &&
        messages.filter((m) => m.secretary_input?.input_id === inputID)
          .length === 1 &&
        sha(JSON.stringify(messages[start - 1])) ===
          cc.memory_message_ref.sha256 &&
        sha(JSON.stringify(messages[0])) === prompt.row.system_message.sha256 &&
        JSON.stringify(messages.slice(start)) === JSON.stringify(raw.slice(at)),
      "FEEDBACK_SOURCE",
    );
  }
  return { first, claimed, handled, id, request, checkpoints };
}

export function master(s: Span, delivery: SourceRequest, snapshot: Snapshot) {
  const { request, inputId, text, producer } = delivery;
  const original = claim(s, inputId, text, request);
  const command = one(changes(s, "ApiCommand"), "FEEDBACK_COMMAND");
  const r = command.row,
    body = { request_id: request, text };
  const resources = [{ type: "Input", id: inputId }];
  const ack = one(
    snapshot.requests.filter((x) => x.receipt.request_id === request),
    "FEEDBACK_COMMAND",
  );
  check(
    uuid(request) &&
      text.trim() &&
      producer === "MASTER" &&
      command.tx === original.first.tx &&
      r.command === "messages" &&
      r.owner_id === snapshot.cursor.owner &&
      r.id === request &&
      r.revision === 1 &&
      r.request_hash ===
        formalDigest({ owner: r.owner_id, path: r.command, body }) &&
      equal(json(s, r.arguments_ref), body) &&
      r.error_code === null &&
      r.result_ref === null &&
      r.state === "ACCEPTED" &&
      equal(r.resource_ids, resources) &&
      equal(ack.receipt, {
        request_id: request,
        command: "messages",
        acceptance: "ACCEPTED",
        state: "ACCEPTED",
        revision: "1",
        resource_ids: resources,
        error_code: null,
      }) &&
      equal(ack.resources, [
        { ...resources[0], state: "HANDLED", revision: "3" },
      ]),
    "FEEDBACK_COMMAND",
  );
  receipt(
    s,
    command.tx,
    request,
    sha(JSON.stringify({ text, producer })),
    inputId,
  );
  const done = one(logs(s, "input.handled"), "FEEDBACK_HANDLED");
  const session = one(
    changes(s, "Session").filter((m) => m.tx === done.tx),
    "FEEDBACK_HANDLED",
  ).row;
  check(
    done.tx === original.handled.tx &&
      done.row.actor === "HOST" &&
      equal(done.row.scope, mainScope(s.session)) &&
      equal(done.value, { inputs: [inputId] }) &&
      session.state === "IDLE" &&
      session.active_loop_id === null &&
      equal(session.claimed_input_ids, []),
    "FEEDBACK_HANDLED",
  );
  return original;
}
