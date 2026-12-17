import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";
import {
  defaultReply,
  encodeReply,
  inspectRequest,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";

// Optional full native path. It needs the public corpus, pinned Core and
// PostgreSQL locally, but must run without any inference credentials.
test(
  "isolated native Secretary, time conflict, offline import and no resend",
  {
    skip: process.env.LONGMEM_NATIVE_TEST !== "1",
  },
  async (t) => {
    let requests = 0;
    const server = http.createServer(async (req, res) => {
      assert.equal(req.headers.authorization, undefined);
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString();
      assert.doesNotMatch(
        raw,
        /has_answer|answer_session_ids|haystack_session_ids/,
      );
      const body = JSON.parse(raw);
      const r = inspectRequest("secretary", ++requests, body);
      const { bytes, mediaType } = encodeReply(body.model, r, defaultReply(r));
      res.writeHead(200, { "content-type": mediaType }).end(bytes);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.close();
    });
    const binding = server.address();
    assert.ok(binding && typeof binding === "object");
    const batch = "lm-" + randomUUID();
    const file = ".local/benchmark/" + batch;
    fs.writeFileSync(
      file + ".json",
      JSON.stringify({
        batch,
        split: "dev",
        deadline: new Date(Date.now() + 3600000).toISOString(),
        route: {
          kind: "fixture",
          endpoint: "http://127.0.0.1:" + binding.port + "/v1/chat/completions",
        },
      }),
      { mode: 0o600, flag: "wx" },
    );
    async function cli(...args: string[]) {
      const proc = spawn(
        process.execPath,
        [
          "--import",
          "tsx",
          "test_case/online/benchmark/entry.ts",
          "longmem",
          ...args,
        ],
        { stdio: ["ignore", "pipe", "inherit"] },
      );
      let stdout = "";
      proc.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      assert.equal((await once(proc, "exit"))[0], 0);
      return JSON.parse(stdout.slice(stdout.lastIndexOf("\n{\n") + 1));
    }
    const plan = await cli("plan", file + ".json");
    assert.deepEqual(plan.conflicts, [4]);
    await cli("direct", batch, "4");
    assert.equal(requests, 1);
    const direct = await cli("direct-report", batch);
    assert.equal(direct.arm, "direct");
    assert.equal(direct.timeConflicts.answered, 1);
    assert.equal(direct.strict.answered, 0);
    assert.deepEqual((await cli("direct", batch, "4")).runs, []);
    assert.equal(requests, 1);
    await cli("run", batch, "4");
    assert.ok(requests > 0);
    const unique = requests;
    assert.deepEqual((await cli("run", batch, "4")).runs, []);
    const exported = await cli("report", batch);
    assert.equal(exported.fixture, true);
    assert.equal(exported.totals.answered, 1);
    assert.equal(exported.timeConflicts.answered, 1);
    assert.equal(exported.strict.answered, 0);
    const answer = JSON.parse(fs.readFileSync(exported.predictions, "utf8"));
    assert.deepEqual(Object.keys(answer), ["question_id", "hypothesis"]);
    fs.writeFileSync(
      file + ".jsonl",
      JSON.stringify({
        ...answer,
        autoeval_label: { model: "synthetic", label: true },
      }) + "\n",
      { mode: 0o600, flag: "wx" },
    );
    const score = await cli("score", batch, file + ".jsonl");
    assert.equal(score.predictionDigest, exported.predictionDigest);
    assert.equal(score.totals.correctOverPlan, 1 / 6);
    assert.equal(score.totals.accuracyJudged, 1);
    assert.equal(score.scoreVariant, "internal-import");
    const bundle = await cli("blind", batch);
    assert.equal(bundle.rows, 2);
    const answers = fs
      .readFileSync(bundle.file, "utf8")
      .trim()
      .split("\n")
      .map((line, i) =>
        JSON.stringify({
          id: JSON.parse(line).id,
          label: i === 0,
          model: "internal:mock",
          settings: "v1",
        }),
      );
    fs.writeFileSync(file + ".blind", answers.join("\n"), {
      mode: 0o600,
      flag: "wx",
    });
    const compared = await cli("compare", batch, file + ".blind");
    assert.equal(compared.overlap.judged, 1);
    assert.equal(compared.overlap.planned, 6);
    assert.equal(
      compared.overlap.directOnly + compared.overlap.secretaryOnly,
      1,
    );
    assert.equal(requests, unique);
  },
);
