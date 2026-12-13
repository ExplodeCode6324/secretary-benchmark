import test, { after, before } from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdir, repository, sha } from "../../online/benchmark/io.ts";
import { verifySources } from "../../online/benchmark/measurement/v3/source.ts";
import { differentialFixture } from "./differential-fixture.ts";

// The historical harness derives its writable facility and review paths from
// import.meta.url. Run the pinned code in its own checkout to keep the SUT read-only.
let historical: string;
let pin: string;
before(() => {
  const sut = verifySources().v2;
  pin = sut.commit;
  const root = path.join(repository, ".local/benchmark");
  mkdir(root);
  historical = fs.mkdtempSync(path.join(root, "differential-"));
  for (const [relative, commit] of Object.entries({
    "": pin,
    "src/pi_resource": sut.pi,
  })) {
    const dest = path.join(historical, relative);
    execFileSync("git", [
      "clone",
      "--quiet",
      "--shared",
      "--no-checkout",
      path.join(repository, "sut/secretary", relative),
      dest,
    ]);
    execFileSync("git", ["-C", dest, "checkout", "-q", "--detach", commit]);
  }
});
after(() => {
  if (historical) fs.rmSync(historical, { recursive: true, force: true });
});

test("split preserves exact judge requests, controls and selected report semantics", async () => {
  const ids = Object.fromEntries(
    ["id", "run", "nonce", "packet", "cohort"].map((k) => [
      k,
      crypto.randomUUID(),
    ]),
  );
  const old = await differentialFixture(historical, ids);
  const current = await differentialFixture(repository, ids);
  assert.equal(current.request, old.request);
  assert.deepEqual(current.batch, old.batch);
  assert.deepEqual(current.report, current.replayAgain);
  assert.deepEqual(old.report, old.replayAgain);
  const semantic = ({ code_head, replay_input_sha256, ...body }: any) => body;
  assert.deepEqual(semantic(current.report), semantic(old.report));
});

test("public QA Opus variant packet is byte-identical to the pinned baseline", async () => {
  const run = crypto.randomUUID(),
    nonce = crypto.randomUUID(),
    packetID = crypto.randomUUID();
  const fixtureID = crypto.randomUUID();
  const packetBytes: Buffer[] = [];
  for (const base of [historical, repository]) {
    const load = (name: string) =>
      import(
        pathToFileURL(
          path.join(base, "test_case/online/benchmark", name + ".ts"),
        ).href
      );
    const { writeJSON, lease } = await load("io");
    const { exportPublicGrades } = await load("public-grading");
    const root = path.join(
        base,
        ".local/benchmark",
        "public-differential-" + fixtureID,
      ),
      evidence = path.join(root, "evidence", run),
      dir = path.join(root, "oracles/longmemeval");
    writeJSON(path.join(root, "facility.json"), {
      version: 1,
      repository: base,
      nonce,
    });
    const record = { id: run, state: "STOPPED", evidence };
    writeJSON(path.join(root, "runs", run + ".json"), record);
    const input = { id: "fixture-question", sessions: [] };
    writeJSON(path.join(root, "inputs/longmemeval-dev.json"), [input]);
    writeJSON(path.join(dir, "dev-gold.json"), [
      {
        id: input.id,
        question_id: input.id,
        question_type: "single-session-user",
        question: "Which city did I name?",
        answer: "Paris",
        session_map: [],
        answer_session_ids: [],
      },
    ]);
    writeJSON(path.join(dir, "manifest.json"), {
      inputs_sha256: {
        dev: sha(
          fs.readFileSync(path.join(root, "inputs/longmemeval-dev.json")),
        ),
      },
      gold_sha256: {
        dev: sha(fs.readFileSync(path.join(dir, "dev-gold.json"))),
      },
    });
    fs.copyFileSync(
      path.join(
        repository,
        "test_case/offline/benchmark/fixtures/evaluate_qa.py",
      ),
      path.join(dir, "evaluate_qa.py"),
    );
    writeJSON(path.join(evidence, "public-run.json"), {
      run_id: run,
      split: "dev",
      question_id: input.id,
      manifest_sha256: sha(fs.readFileSync(path.join(dir, "manifest.json"))),
      input_sha256: sha(JSON.stringify(input)),
      model: "fixture",
      version: "fixture",
    });
    writeJSON(path.join(evidence, "public-output.json"), { answer: "Paris" });
    // Fix only UUID allocation for the two fixture exports. Production code is unchanged.
    const randomUUID = crypto.randomUUID;
    try {
      crypto.randomUUID = (() => packetID) as typeof crypto.randomUUID;
      syncBuiltinESMExports();
      await lease(root, async (controller: any) =>
        exportPublicGrades({
          root,
          load: () => record,
          assertControllerLease: () => controller,
        }),
      );
    } finally {
      crypto.randomUUID = randomUUID;
      syncBuiltinESMExports();
    }
    packetBytes.push(
      fs.readFileSync(path.join(root, "oracles/public-qa-sealed-opus-v1.json")),
    );
  }
  assert.deepEqual(packetBytes[0], packetBytes[1]);
});

test("differential runs leave no ignored files in the pinned source", () => {
  assert.equal(verifySources().v2.commit, pin);
});
