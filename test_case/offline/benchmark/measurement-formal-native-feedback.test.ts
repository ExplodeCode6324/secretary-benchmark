import assert from "node:assert/strict";
import test from "node:test";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { refusedBudget } from "../../online/benchmark/measurement/formal/secretary/native-feedback.ts";
import {
  journalSlice,
  emptyPoint,
} from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import { sha } from "../../online/benchmark/io.ts";

test("only typed native references expand to CAS objects, preserving the receipt transaction", () => {
  const objects = new Map<string, Buffer>();
  function put(data: unknown, media_type = "application/json") {
    const buf = Buffer.from(
      typeof data === "string" ? data : JSON.stringify(data),
    );
    const sha256 = sha(buf);
    objects.set(sha256, buf);
    return { sha256, bytes: buf.length, path: "objects/" + sha256, media_type };
  }
  const decoy = put("user-supplied");
  const value = JSON.stringify(decoy);
  const request_ref = put({ messages: [{ role: "user", content: value }] });
  const mutations = [
    { record_type: "Input", payload: put(value, "text/plain") },
    {
      record_type: "ApiCommand",
      command: "messages",
      arguments_ref: put({ text: value }),
    },
    {
      record_type: "TaskResult",
      detail_ref: put({ structured_result: { summary: value } }),
    },
  ].map((r, i) => ({
    object_type: r.record_type,
    object_id: String(i),
    expected_revision: 0,
    new_revision: 1,
    snapshot: put({ ...r, schema_version: 1, revision: 1, id: String(i) }),
  }));
  const receipt = { request_id: "A", object_id: "0" };
  const raw = Buffer.from(
    JSON.stringify({
      record_type: "JournalTransaction",
      schema_version: 1,
      sequence: 1,
      owner_epoch: 1,
      previous_digest: emptyPoint.digest,
      txn_id: "A",
      mutations,
      receipts: [receipt],
      log_records: [
        {
          record_type: "OperationLogRecord",
          schema_version: 1,
          event_id: "event",
          sequence: 1,
          event_type: "model.capacity_blocked",
          scope: { execution_id: null },
          payload: put({ request_ref }),
        },
      ],
    }),
  );
  const journal = Buffer.from(
    JSON.stringify({ payload_b64: raw.toString("base64"), sha256: sha(raw) }) +
      "\n",
  );
  const used = new Set<string>();
  const slice = journalSlice(
    journal,
    (k) => {
      used.add(k);
      return objects.get(k)!;
    },
    emptyPoint,
    1,
  );
  assert.deepEqual(slice.receipts, [{ tx: 1, epoch: 1, row: receipt }]);
  assert.equal(used.has(decoy.sha256), false);
  assert.equal(used.size, objects.size - 1);
  for (const k of used)
    assert.throws(
      () =>
        journalSlice(
          journal,
          (id) => (id === k ? Buffer.from("changed") : objects.get(id)!),
          emptyPoint,
          1,
        ),
      /NATIVE_OBJECT_BYTES/,
    );
});

test("pre-send Main fallback counts UTF-8 bytes, exact tool declaration, and residual World once", () => {
  const role = pairProfile("secretary", 128000).roles[0];
  const empty = {
    count_method: "utf8_bytes_upper_estimate_v1",
    effective_output_tokens: 8192,
    generation_policy: { tier: "initial" },
    policy_id: sha("model"),
  };
  const tools = [
    { name: "test", description: "probe", parameters: { type: "object" } },
  ];
  for (const rendered of [
    "<derived-world-profile>树</derived-world-profile>",
    "<world-recall-data>" + "国".repeat(2500) + "</world-recall-data>",
  ]) {
    const messages = [
      {
        role: "system",
        content: "sole main session " + rendered,
        toolsAdded: tools,
      },
      { role: "user", content: "文".repeat(38000) },
    ];
    const world = Math.max(0, 6144 - Buffer.byteLength(rendered)),
      usable = 109312;
    const estimate =
      Buffer.byteLength(JSON.stringify({ model: role.model, messages })) +
      256 +
      64 +
      world;
    const budget = {
      ...empty,
      world_reserve_tokens: world,
      count_source: "conservative_fallback",
      fallback_reason: "UNCALIBRATED_PROVIDER_BYTE_FALLBACK",
      estimated_tokens: estimate,
      usable_input_tokens: usable,
      tool_reserve_tokens: 4096,
      occupancy: estimate / usable,
    };
    const payload = {
      model: role.model,
      provider: role.provider,
      api: "openai-completions",
      request_budget: budget,
      error:
        "Error: CAPACITY_BLOCKED: input=" +
        estimate +
        ", usable=109312, output=8192",
    };
    assert.deepEqual(refusedBudget(role, empty, { messages }, tools, payload), {
      estimate,
      usable,
    });
    assert.throws(
      () =>
        refusedBudget(
          role,
          empty,
          { messages: [{ role: "system", content: "other" }, ...messages] },
          tools,
          payload,
        ),
      /FEEDBACK_WORLD/,
    );
    for (const patch of [
      { estimated_tokens: estimate + 1 },
      { world_reserve_tokens: world + 1 },
      { tool_reserve_tokens: 0 },
      { count_source: "usage_derived_estimate" },
      { policy_id: sha("other") },
    ]) {
      assert.throws(
        () =>
          refusedBudget(role, empty, { messages }, tools, {
            ...payload,
            request_budget: { ...budget, ...patch },
          }),
        /FEEDBACK_BUDGET/,
      );
    }
    assert.throws(
      () => refusedBudget(role, empty, { messages }, [], payload),
      /FEEDBACK_TOOLS/,
    );
    assert.throws(
      () =>
        refusedBudget(
          role,
          empty,
          { messages: [...messages, { content: [{ type: "image" }] }] },
          tools,
          payload,
        ),
      /FEEDBACK_ESTIMATOR/,
    );
  }
});
