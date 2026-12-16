import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sha } from "../../online/benchmark/io.ts";
import { go } from "../../online/benchmark/measurement/formal/contract.ts";
import { aggregate } from "../../online/benchmark/measurement/formal/grading/analysis.ts";
import {
  profileFor,
  syntheticReader,
  version,
  checkWire,
  checkProfile,
} from "../../online/benchmark/measurement/formal/grading/profile.ts";
import { serviceMetadata } from "../../online/benchmark/measurement/formal/grading/wire.ts";
const defaults = {
  model: go.model,
  stream: true,
  thinking: { type: "enabled" },
  stream_options: { include_usage: true },
} as const;
const profile = profileFor(syntheticReader, defaults, "UNKNOWN");
const h = sha("synthetic");
const now = "2026-12-14T00:00:00.000Z";
function response(raw: string, version?: string) {
  const base = {
    id: randomUUID(),
    model: go.model,
    model_version: version,
    system_fingerprint: "fingerprint",
  };
  const usage = {
    prompt_tokens: 22,
    completion_tokens: 8,
    prompt_tokens_details: { cached_tokens: 12 },
    completion_tokens_details: { reasoning_tokens: 2 },
  };
  return (
    [
      {
        ...base,
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: raw },
            finish_reason: "stop",
          },
        ],
      },
      { ...base, usage, choices: [] },
    ]
      .map((f) => "data: " + JSON.stringify(f) + "\n\n")
      .join("") + "data: [DONE]\n\n"
  );
}
test("Reader freezes the isolated reader mapping and checks returned version independently", () => {
  const query = "One answer";
  const valid = { ...defaults, messages: [{ role: "user", content: query }] };
  checkWire(profile, query, JSON.stringify(valid));
  for (const patch of [
    { model: "other" },
    { messages: [...valid.messages, ...valid.messages] },
    { metadata: {} },
    { thinking: { type: "disabled" } },
    { reasoning_effort: "high" },
    { temperature: 1 },
    { tools: [] },
  ])
    assert.throws(() => checkWire(profile, query, { ...valid, ...patch }));
  assert.throws(() => checkProfile(profile, { kind: "go" }), /PROFILE/);
  assert.throws(
    () =>
      profileFor(
        syntheticReader,
        { ...defaults, reasoning_effort: "low" },
        "test",
      ),
    /MAPPING/,
  );
  assert.equal(
    serviceMetadata(response("ok"), true, "UNKNOWN").returnedVersion,
    "UNKNOWN",
  );
  assert.throws(
    () => serviceMetadata(response("ok"), true, "fingerprint"),
    /VERSION_DRIFT/,
  );
  assert.throws(
    () =>
      serviceMetadata(
        response("ok", "build").replace('"build"', '"bad"'),
        true,
        "build",
      ),
    /VERSION_DRIFT/,
  );
});
test("Reader counts unpaired, missing, flips and repeated clusters without mixing batches", () => {
  const rows: Parameters<typeof aggregate>[0] = [];
  for (const episode of ["one", "two"])
    for (const arm of ["secretary", "prokbot"] as const)
      for (const repeat of [1, 2, 3]) {
        const changed =
          episode === "two" && repeat === 2 && arm === "secretary";
        const absent = episode === "two" && repeat === 3 && arm === "prokbot";
        rows.push({
          version,
          run: "r",
          batch: "b",
          arm,
          key: arm + repeat + episode,
          conditionSha256: changed ? sha("other") : h,
          batchIdentity: h,
          returnedVersion: "known",
          qid: episode,
          repeat,
          episode,
          branch: episode,
          track: "R",
          instrument: "question",
          load: "short",
          family: "A",
          capabilities: ["M"],
          rolling: "unknown",
          order: repeat === 2 ? "PS" : "SP",
          position: "1",
          status: absent
            ? "NOT_TESTED"
            : repeat === 1 && arm === "secretary"
              ? "FAIL"
              : "PASS",
          executed: !absent,
          observable: !absent,
          gradingMissing: false,
          interruption: null,
        });
      }
  const result = aggregate(rows, "b");
  const all = result.paired[0];
  assert.equal(all.planned, 6);
  assert.equal(all.paired, 4);
  assert.equal(result.versionConfirmed[0].paired, 4);
  const absent = aggregate(
    rows.map((r) => ({ ...r, returnedVersion: "UNKNOWN" })),
    "b",
  );
  assert.equal(absent.paired[0].paired, 4);
  assert.equal(absent.paired[0].unknownVersion, 4);
  assert.equal(absent.paired[0].secretaryMinusProkbotPP, -50);
  assert.equal(absent.versionConfirmed[0].paired, 0);
  for (const changed of [
    { returnedVersion: "UNKNOWN" },
    { returnedVersion: "different" },
    { batchIdentity: sha("another route") },
  ])
    assert.equal(
      aggregate(
        rows.map((r) => (r.arm === "secretary" ? { ...r, ...changed } : r)),
        "b",
      ).paired[0].paired,
      0,
    );
  assert.equal(all.losses, 2);
  assert.equal(all.ties, 2);
  assert.equal(all.secretaryMinusProkbotPP, -50);
  assert.equal(all.interval.clusters, 2);
  assert.equal(result.absolute[0].stability.flips, 2);
  assert.equal(result.absolute[1].stability.missingRepeats, 1);
  assert.deepEqual(aggregate(rows, "b"), result);
  assert.throws(() => aggregate(rows, "other"), /SCOPE/);
  assert.throws(() => aggregate(rows.slice(1), "b"), /PAIR_KEY/);
  assert.equal(
    aggregate(
      rows.map((r) => ({ ...r, batchIdentity: null })),
      "b",
    ).paired[0].secretaryMinusProkbotPP,
    null,
  );
});
