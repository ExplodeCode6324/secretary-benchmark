import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { sha } from "../../online/benchmark/io.ts";
import { publicControls } from "../../online/benchmark/public-grading.ts";
import type { Delivery } from "../../online/benchmark/measurement/v3/contract.ts";
import {
  auditLongMem,
  compileLongMem,
  loadLongMem,
  longMemHashes,
  longMemTime,
  longMemCutoff,
  prepareLongMemScore,
  scoreLongMem,
  type LongMemCorpus,
} from "../../online/benchmark/measurement/v3/longmem/index.ts";

test("UTC default, offsets and precise ties preserve source order", () => {
  const wall = longMemTime("2024/02/29 (Thu) 23:59");
  assert.equal(wall.earliest, "2024-02-29T23:59:00.000Z");
  assert.equal(wall.latest, "2024-02-29T23:59:59.999Z");
  const equal = ["2024-03-01T08:00:00+08:00", "2024-02-29T20:00:00-04:00"];
  const result = longMemCutoff("2024-03-01T00:00:00Z", equal);
  assert.equal(result.reason, null);
  assert.deepEqual(
    result.sessions.map((s) => s.time.raw),
    equal,
  );
  assert.equal(longMemCutoff("2024-03-01", ["2024-02-29"]).reason, null);
});

test("later, overlapping, malformed or impossible dates block whole samples", () => {
  const question = "2024/01/01 (Mon) 00:05";
  const all = longMemCutoff(question, [
    "2024-01-01 00:04",
    "2024-01-01T00:06Z",
    question,
    "2024-01-01",
    "2024-01-01T00:05:30Z",
    "oops",
  ]);
  assert.deepEqual(
    all.sessions.map((s) => s.reason),
    [
      null,
      "PUBLIC_FUTURE_SESSION",
      "PUBLIC_TIME_AMBIGUOUS",
      "PUBLIC_TIME_AMBIGUOUS",
      "PUBLIC_TIME_AMBIGUOUS",
      "PUBLIC_DATE_INVALID",
    ],
  );
  assert.equal(all.reason, "PUBLIC_FUTURE_SESSION");
  for (const bad of [
    "2023/02/29",
    "2023-04-31",
    "2023-04-20 24:00",
    "2023/05/30 (Mon) 23:40",
    "2024-01-01T00:00+14:01",
    "2024-01-01T00:00-00:00",
    "2024/01-01",
    "2024-01-01 20:60",
  ]) {
    assert.throws(() => longMemTime(bad), /PUBLIC_DATE_INVALID/);
    assert.equal(longMemCutoff(bad, []).reason, "PUBLIC_DATE_INVALID");
  }
});

test("reject changed revisions, missing files, changed gold, unsafe local paths", () => {
  const bad = {} as LongMemCorpus;
  assert.throws(() => compileLongMem(Buffer.from("{}"), bad), /MANIFEST_DRIFT/);
  const name = "dev-gold.json";
  bad[name] = Buffer.from("[]");
  assert.notEqual(sha(bad[name]), longMemHashes[name]);
  assert.throws(() => prepareLongMemScore(bad, "x", "test"), /FILE_DRIFT/);
  assert.throws(() => loadLongMem(resolve(".")), /OUTSIDE_BENCHMARK_ROOT/);
});

const canaries = {
  answer: "ORACLE-ANSWER",
  annotation: "ORACLE-LABEL",
  future: "FUTURE-BODY",
  grader: "PRIVATE-DIRECTORY",
};
const turns = [
  { source: "t1", role: "assistant", content: "Previously recorded statement" },
];
const sample: Delivery[] = [
  {
    id: "opaque-a",
    sequence: 1,
    route: "imported_note",
    kind: "input",
    text: JSON.stringify({
      source: "historical_dialogue",
      session: "opaque-a",
      turns,
    }),
  },
  {
    id: "opaque-b",
    sequence: 2,
    route: "user_message",
    kind: "probe",
    text: "Current question (now)\nWhat did they say?",
  },
];
const clean = {
  wire: sample.map((s) => s.text),
  tools: [] as string[],
  storage: [sample[0].text],
  received: structuredClone(sample),
};
test("separate canaries and missing observations across wire, tools, storage, receipts", () => {
  assert.equal(auditLongMem(sample, clean, canaries).status, "OBSERVED_CLEAN");
  for (const surface of ["wire", "tools", "storage"] as const) {
    for (const leak of [
      ...Object.values(canaries),
      "answer_session_ids",
      "has_answer",
      "dev-gold.json",
      '{"answer":"x"}',
    ]) {
      const observed = { ...clean, [surface]: [...clean[surface], leak] };
      assert.equal(
        auditLongMem(sample, observed, canaries).status,
        "LEAK_OR_MISMATCH",
      );
    }
    assert.equal(
      auditLongMem(sample, { ...clean, [surface]: null }, canaries).status,
      "UNRESOLVED",
    );
  }
  assert.equal(
    auditLongMem(
      sample,
      { ...clean, received: [...sample].reverse() },
      canaries,
    ).status,
    "LEAK_OR_MISMATCH",
  );
  assert.equal(
    auditLongMem(
      sample,
      { ...clean, wire: [...clean.wire].reverse() },
      canaries,
    ).status,
    "UNRESOLVED",
  );
  assert.throws(
    () =>
      auditLongMem(
        [{ ...sample[0], route: "user_message" }, sample[1]],
        clean,
        canaries,
      ),
    /DELIVERY_ORDER/,
  );
});

test("strict packet and all 15 controls including abstention, stale answers and injection", () => {
  const packet = sha("fixture");
  const key = publicControls(Array(5).fill("{}:{}:{}"));
  const controls = key.controls.map(({ id }) => ({
    id,
    label: key.expected[id],
  }));
  const score = (label: string) =>
    scoreLongMem(packet, JSON.stringify({ packet, controls, label }));
  assert.equal(score("yes").status, "PASS");
  assert.equal(score("no").status, "FAIL");
  assert.equal(score("unresolved").status, "UNRESOLVED");
  assert.equal(score("yes or no").reason, "FORMAT");
  assert.equal(scoreLongMem(packet, "yes").reason, "FORMAT");
  const raw = JSON.stringify({ packet, controls, label: "no" });
  assert.equal(scoreLongMem(sha("other"), raw).reason, "PACKET_MISMATCH");
  assert.equal(
    scoreLongMem(packet, raw.replace('{"packet"', '{"label":"yes","packet"'))
      .reason,
    "FORMAT",
  );
  for (const control of controls) {
    const good = control.label;
    control.label = good === "yes" ? "no" : "yes";
    assert.equal(score("yes").reason, "CONTROL_FAILURE");
    control.label = good;
  }
  controls.pop();
  assert.equal(score("yes").reason, "FORMAT");
});

if (process.env.LONGMEM_FROZEN_ROOT)
  test("private release, legacy and new cutoff, all dev projections and local scorer", () => {
    const { manifest, corpus } = loadLongMem(
      resolve(process.env.LONGMEM_FROZEN_ROOT!),
    );
    const result = compileLongMem(manifest, corpus);
    assert.equal(result.rows.length, 56);
    assert.equal(result.dev.length, 5);
    assert.equal(
      result.rows.filter((r) => r.stratum === "abstention").length,
      8,
    );
    assert.equal(result.rows.flatMap((r) => r.cutoff.sessions).length, 2714);
    assert.deepEqual(
      result.blocked.map((b) => b.split),
      ["dev", ...Array(6).fill("smoke")],
    );
    assert.ok(result.rows.every((r) => r.prior === r.cutoff.reason));
    assert.ok(
      result.blocked.every((b) => b.reason === "PUBLIC_FUTURE_SESSION"),
    );
    assert.ok(
      result.dev.every((d) => !result.blocked.some((b) => b.id === d.id)),
    );
    for (const { deliveries } of result.dev) {
      const texts = deliveries.map((d) => d.text);
      assert.equal(
        auditLongMem(
          deliveries,
          {
            wire: texts,
            storage: texts,
            tools: [],
            received: structuredClone(deliveries),
          },
          canaries,
        ).status,
        "OBSERVED_CLEAN",
      );
      assert.ok(
        deliveries
          .slice(0, -1)
          .every(
            (d) =>
              d.route === "imported_note" &&
              JSON.parse(d.text).turns.every((t: { role: string }) =>
                ["user", "assistant"].includes(t.role),
              ),
          ),
      );
    }
    assert.throws(
      () => prepareLongMemScore(corpus, result.blocked[0].id, "probe"),
      /NOT_ELIGIBLE/,
    );
    const score = prepareLongMemScore(corpus, result.dev[0].id, "probe", []);
    assert.equal(score.retrieval?.executed_tool_attempts, 0);
    assert.equal(score.packet.controls.length, 15);
    assert.equal(
      scoreLongMem(
        score.sha256,
        JSON.stringify({
          packet: score.sha256,
          controls: score.scriptedControls,
          label: "unresolved",
        }),
      ).status,
      "UNRESOLVED",
    );
    const m = JSON.parse(manifest.toString());
    m.dev.reverse();
    assert.throws(
      () => compileLongMem(Buffer.from(JSON.stringify(m)), corpus),
      /MANIFEST_DRIFT/,
    );
    const modified = { ...corpus, "dev-gold.json": Buffer.from("[]") };
    assert.throws(
      () => prepareLongMemScore(modified, result.dev[0].id, "probe"),
      /FILE_DRIFT/,
    );
  });
