import { strict as assert } from "node:assert";
import test from "node:test";
import { inspectOrigins } from "../../online/benchmark/measurement/formal/prokbot/origins.ts";
import type { Delivery } from "../../online/benchmark/measurement/v3/contract.ts";
test("H3N distinguishes an original user turn from copies, memory, pointers and summaries", () => {
  const d: Delivery = {
    id: "s1",
    sequence: 1,
    text: "equal body",
    kind: "input",
    route: "user_message",
  };
  const input = [{ step: 2, d, text: d.text }];
  const first = { role: "user", content: "[original] " + d.text };
  const request = (seq: number, messages: unknown[]) => ({
    seq,
    kind: "main_chat",
    request: { sequence: seq + 1, phase: seq === 1 ? "input" : "exit" },
    body: { messages },
  });
  const inspect = (m: unknown[], id = "original") =>
    inspectOrigins(
      "exit",
      input,
      [request(1, [first]), request(2, m)],
      [{ id, role: "user", content: d.text }],
      {
        apiMemories: [{ id: "c", content: d.text, kind: "profile" }],
        agentMemoryFiles: [],
        digest: "unrelated",
      },
      ["summary " + d.text],
    )!;
  const copies = inspect([
    { role: "user", content: "[other] " + d.text },
    { role: "assistant", content: "summary " + d.text },
    { role: "tool", content: "[original]" },
  ]);
  assert.deepEqual(copies.raw, []);
  const row = copies.rows[0];
  assert.ok(
    row.sameTextCopy && row.pointerOnly && row.summaryCopy && row.residentCopy,
  );
  assert.deepEqual(inspect([first]).raw, [d.id]);
  assert.deepEqual(inspect([{ ...first, role: "assistant" }]).raw, []);
  assert.deepEqual(inspect([first], "changed").unbound, [d.id]);
  assert.deepEqual(inspect([first], "changed").raw, []);
});
