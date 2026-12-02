import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { repository } from "../../online/benchmark/io.ts";
import {
  bound,
  load,
  rootFor,
  seal,
} from "../../online/benchmark/operator/files.ts";
import { replayExperiment } from "../../online/benchmark/operator/experiment.ts";

test("an unversioned closed parent replays its sealed producer and rejects altered historical output", (t) => {
  const id = "history-" + randomUUID(),
    child = randomUUID(),
    next = randomUUID(),
    root = path.join(repository, ".local/benchmark/experiments", id);
  const source = rootFor(child);
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(source, { recursive: true, force: true });
  });
  const ids = ["one", "two", "three"];
  const manifest = {
    implementation: {
      "experiment-policy.ts":
        "739211bf83171143e5606c14873bb5b768128553039bfcc96e702a8a730d4a25",
      "experiment.ts":
        "5ab33ecac7bcf8aa76cc08664bc304d673d041dc5ea8e54270bfabb18a694804",
    },
    config: { workload: "fixture", judge: "fixture" },
    suite: {
      timeline: ids.map((id) => ({
        id,
        type: "question",
        text: id,
        reference: {
          required: ["fact"],
          forbidden: [],
          abstention: "NOT_ACCEPTABLE",
        },
      })),
    },
  };
  const execution = {
    id: child,
    manifest,
    durationMs: 123,
    events: ids.slice(0, 2).map((id, i) => ({
      sequence: i + 1,
      inputId: id,
      messages: [{ text: "answer" }],
    })),
  };
  seal(path.join(source, "manifest.json"), manifest);
  seal(path.join(source, "execution.json"), execution);
  const plan = {
    id,
    slots: [
      { repeat: 1, id: child, digest: bound(manifest) },
      { repeat: 2, id: next, digest: "unused" },
    ],
    references: [],
    questionIds: ids,
    policy: {
      version: 1,
      allowSameParentReleaseUnverified: false,
      thresholds: [
        {
          metric: "executionCoverage",
          unit: "ratio",
          operator: ">=",
          threshold: "1",
          minimumCoverage: "1",
          reducer: "every-repeat",
        },
      ],
    },
  };
  seal(path.join(root, "plan.json"), plan);
  seal(path.join(root, "slots/1/finished.json"), {
    repeat: 1,
    id: child,
    status: "HALTED",
    error: "interrupted",
    requests: [],
    reportDigest: null,
    manifestDigest: bound(manifest),
  });
  seal(path.join(root, "closed.json"), { freeze: bound(plan) });
  const before = replayExperiment(id);
  assert.equal(load(before.json).qualification.qualification, "UNASSESSED");
  assert.equal(load(before.json).coverage.executed, 2);
  const copy = replayExperiment(id, path.join(root, "export"));
  for (const k of ["json", "report"] as const)
    assert.deepEqual(fs.readFileSync(before[k]), fs.readFileSync(copy[k]));
  fs.appendFileSync(before.report, "edited");
  assert.throws(
    () => replayExperiment(id, path.join(root, "second-export")),
    /Canonical report bytes differ/,
  );
  assert.equal(fs.existsSync(path.join(root, "second-export")), false);
});

test("a versioned closure restores authenticated bytes and rejects changed slot receipts", (t) => {
  const id = "replay-" + randomUUID(),
    child = randomUUID(),
    root = path.join(repository, ".local/benchmark/experiments", id);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const plan = {
    id,
    reportVersion: 2,
    slots: [{ repeat: 1, id: child, digest: "unused" }],
    references: [],
    questionIds: [],
  };
  const freeze = bound(plan),
    snapshot = {
      report: {
        freeze,
        experiment: id,
        status: "INCOMPLETE",
        coverage: { planned: 1, executed: 0, graded: 0 },
      },
      md: "sealed markdown\n",
    };
  seal(path.join(root, "plan.json"), plan);
  seal(path.join(root, "closed.json"), {
    freeze,
    inputs: bound({
      slots: [
        {
          repeat: 1,
          parent: freeze,
          manifest: null,
          report: null,
          durationMs: null,
          expectedQuestionIds: [],
          canonicalIndexSha256: null,
        },
      ],
      references: [],
      receipts: bound([[null, null, null]]),
    }),
    snapshot,
  });
  const replay = replayExperiment(id, path.join(root, "export"));
  assert.equal(fs.readFileSync(replay.report, "utf8"), snapshot.md);
  assert.deepEqual(load(replay.json), snapshot.report);
  seal(path.join(root, "slots/1/finished.json"), { status: "COMPLETE" });
  assert.throws(
    () => replayExperiment(id),
    /Changed closed experiment report or slot receipts/,
  );
});
