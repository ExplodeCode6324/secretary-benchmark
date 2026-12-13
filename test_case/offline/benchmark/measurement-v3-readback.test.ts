import test from "node:test";
import assert from "node:assert/strict";
import { sha } from "../../online/benchmark/io.ts";
import { mapRoute } from "../../online/benchmark/measurement/v3/grading/routes.ts";
import {
  checkReadback,
  readbackScript,
} from "../../online/benchmark/measurement/v3/secretary/readback.ts";
import type { Frame } from "../../online/benchmark/measurement/v3/secretary/index.ts";
import type { ScriptRequest } from "../../online/benchmark/measurement/v3/runtime/index.ts";

const first = {
  id: "session1",
  kind: "input" as const,
  route: "imported_note" as const,
  text: "test " + "🤖".repeat(550),
  sequence: 1,
};
const probe = {
  id: "after",
  kind: "unscored" as const,
  route: "user_message" as const,
  text: "Read first",
  sequence: 3,
};
const text = mapRoute("secretary", first).text;
const ref = { source: "log", id: "accepted" };
const source = {
  ref,
  provenance: "ENVIRONMENT",
  body_hash: sha(text),
  original_event_ids: [ref.id],
};
const search = { logs: { hits: [source] } };
const read = {
  ...source,
  source: "log",
  event_type: "input.accepted",
  status: "sliced",
  offset: 0,
  total_length: Array.from(text).length,
  next_offset: 512,
  truncated: true,
  event_id: ref.id,
  body: Array.from(text).slice(0, 512).join(""),
};
const response = (tool_call_id: string, data: unknown) => [
  { role: "tool", tool_call_id, content: JSON.stringify(data) },
];
const main = (messages: unknown[]) =>
  ({ role: "main", messages }) as ScriptRequest;

test("I readback requires one authentic original and no fabricated reference", () => {
  for (const hits of [
    [],
    [source, source],
    [{ ...source, body_hash: "wrong" }],
    [{ ...source, provenance: "MASTER" }],
    [{ ...source, original_event_ids: [] }],
  ]) {
    const script = readbackScript(first);
    assert.equal(script(main([]))?.calls[0].name, "memory_search");
    assert.equal(script(main(response("q", { logs: { hits } }))), undefined);
  }
});

test("I readback checks the next actual tool result, session lineage and original slice", () => {
  const script = readbackScript(first);
  const request = script(main([]))!.calls[0];
  const follow = script(main(response("q", search)))!.calls[0];
  const snapshot = { identity: { session_id: "initial" } };
  const frames = [
    { phase: "observe", generation: 1, snapshot },
    {
      phase: "recovery",
      generation: 2,
      snapshot,
      transitions: [{ kind: "restart" }],
    },
    {
      phase: "restart",
      generation: 2,
      snapshot,
      receipt: probe,
      received: probe,
      wire: [
        {
          role: "main",
          assistantToolCalls: [
            { id: "q", name: request.name, parsedArguments: request.args },
          ],
        },
        {
          role: "main",
          body: { messages: response("q", search) },
          assistantToolCalls: [
            { id: "r", name: follow.name, parsedArguments: follow.args },
          ],
        },
        { role: "main", body: { messages: response("r", read) } },
      ],
    },
  ] as unknown as Frame[];
  assert.equal(checkReadback(frames, first, probe).status, "OBSERVED");
  for (const patch of [
    { body: "wrong" },
    { event_id: "other" },
    { status: "derived" },
    { status: "ready" },
    { offset: 1 },
    { next_offset: 511 },
    { truncated: false },
    { total_length: 512 },
    { provenance: "MASTER" },
  ]) {
    const changed = structuredClone(frames);
    changed[2].wire![2].body.messages = response("r", { ...read, ...patch });
    assert.equal(checkReadback(changed, first, probe).status, "UNRESOLVED");
  }
  frames[1].generation = 1;
  assert.equal(checkReadback(frames, first, probe).status, "UNRESOLVED");
});
