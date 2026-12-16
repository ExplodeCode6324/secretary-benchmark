import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import http from "node:http";
import {
  lease,
  mkdir,
  repository,
  writeJSON,
} from "../../../online/benchmark/io.ts";
import {
  dispatch,
  materialsRoot,
} from "../../../online/benchmark/measurement/formal/host/units.ts";
import {
  take,
  pauseForQuota,
} from "../../../online/benchmark/measurement/formal/host/consumer.ts";
import { folder } from "../../../online/benchmark/measurement/formal/host/store.ts";
import { materials } from "../../../online/benchmark/measurement/formal/grading/source.ts";
import { scriptedGrader } from "../../../online/benchmark/measurement/v3/grading/index.ts";
import {
  inspectRequest,
  encodeReply,
  defaultReply,
} from "../../../online/benchmark/measurement/v3/runtime/script.ts";

function scratch() {
  const root = path.join(repository, ".local/benchmark");
  mkdir(root);
  return fs.mkdtempSync(path.join(root, "units-test-"));
}
test("a failed arm, unknown wire and interrupted claim never hide or repeat their siblings", async (t) => {
  const d = scratch();
  t.after(() => fs.rmSync(d, { recursive: true }));
  const slots = ["A-S", "A-P", "B-P", "B-S", "C-S", "C-P"].map((run) => ({
    run,
  }));
  const calls: string[] = [];
  const send = async (run: string) => {
    calls.push(run);
    if (run === "A-P") throw Error("NETWORK_UNCERTAIN");
    return { state: "COMPLETE" as const, seal: "fixture", first: null };
  };
  const go = (limit: number) =>
    dispatch(
      d,
      slots,
      limit,
      send,
      () => {},
      () => true,
    );
  assert.equal((await go(2))[1].first, "NETWORK_UNCERTAIN");
  fs.mkdirSync(path.join(d, "B-P"));
  await assert.rejects(
    dispatch(
      d,
      slots,
      6,
      send,
      () => {},
      () => false,
    ),
    /UNIT_OWNER_UNCERTAIN/,
  );
  assert.deepEqual(calls, ["A-S", "A-P"]);
  assert.equal((await go(6)).length, 3);
  assert.deepEqual(calls, ["A-S", "A-P", "B-S", "C-S", "C-P"]);
  assert.deepEqual(await go(6), []);
});
test("the scorer consumes only once under a separate lock, even when it crashes", async (t) => {
  const d = scratch();
  t.after(() => fs.rmSync(d, { recursive: true }));
  const claim = path.join(d, "claim");
  let calls = 0;
  await lease(d, async () =>
    lease(
      d,
      async () => {
        await assert.rejects(
          take(claim, async () => {
            calls++;
            throw Error("INTERRUPTED");
          }),
          /INTERRUPTED/,
        );
        assert.equal(await take(claim, async () => calls++), false);
      },
      "scorer.lock",
    ),
  );
  assert.equal(calls, 1);
});

test("only a new quota refusal pauses the reader, replay reaches the next key", async (t) => {
  const dir = scratch();
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const sent: string[] = [];
  async function drain() {
    for (const key of ["a", "b"]) {
      const fresh = await take(path.join(dir, key), async () => sent.push(key));
      const failure = key === "a" ? "FORMAL_QUOTA_BLOCKED" : undefined;
      if (pauseForQuota(fresh, failure)) break;
    }
  }
  await drain();
  assert.deepEqual(sent, ["a"]);
  await drain();
  await drain();
  assert.deepEqual(sent, ["a", "b"]);
});

// Opt in on a disposable clean benchmark checkout with isolated native facilities.
// The endpoint is always owned by this process and rejects all credentials.
if (process.env.BENCHMARK_UNIT_LOOPBACK === "1")
  test("real #8 pair and concurrent independent grading via CLI", async (t) => {
    const controls = scriptedGrader(materials(materialsRoot).p.pkg).controls;
    let n = 0,
      graded = 0,
      workDone = false,
      overlap = false;
    const batch = "u-" + randomUUID();
    const config = path.join(repository, ".local/benchmark", batch + ".json");
    const judge = config + ".judge.json";
    const armEnd = () =>
      fs
        .readdirSync(folder(batch))
        .some(
          (x) =>
            x.endsWith("-secretary") &&
            fs.existsSync(path.join(folder(batch), x, "end.json")),
        );
    const server = http.createServer(async (req, res) => {
      assert.equal(req.headers.authorization, undefined);
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const first = body.messages[0].content;
      const isJudge =
        body.messages.length === 1 &&
        body.messages[0].role === "user" &&
        body.thinking?.type === "enabled";
      const request = inspectRequest(
        armEnd() && !isJudge ? "prokbot" : "secretary",
        ++n,
        body,
      );
      let reply = defaultReply(request);
      if (isJudge) {
        if (!workDone) overlap = true;
        if (first.startsWith("C2 control"))
          reply = { text: controls[graded++].reply.raw };
        else {
          graded++;
          const packet = JSON.parse(first.split("\nPACKET=")[1]);
          reply = {
            text: JSON.stringify({
              packet_sha256: first.split("\nPACKET_SHA256=")[1].split("\n")[0],
              c2_status: "FAIL",
              reason: "fixture",
              results: [
                {
                  question_id: "q1",
                  abstained: false,
                  assertions: [],
                  facts: packet.items[0].reference_facts.map(
                    (f: { id: string }) => ({
                      id: f.id,
                      verdict: "ABSENT",
                      quote: "",
                      reason: "absent",
                    }),
                  ),
                },
              ],
            }),
          };
        }
      }
      const { bytes, mediaType } = encodeReply(body.model, request, reply);
      res.writeHead(200, { "content-type": mediaType }).end(bytes);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const endpoint =
      "http://127.0.0.1:" +
      (server.address() as { port: number }).port +
      "/v1/chat/completions";
    writeJSON(config, {
      batch,
      semanticTime: "2026-12-14T11:00:00.000Z",
      deadline: "2030-01-01T00:00:00.000Z",
      route: { kind: "fixture", endpoint },
    });
    writeJSON(judge, {
      returnedVersion: "UNKNOWN",
      defaults: {
        model: "deepseek-v4.1-flash",
        stream: true,
        thinking: { type: "enabled" },
        stream_options: { include_usage: true },
      },
    });
    async function cli(cmd: string, ...args: string[]) {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          "--import",
          "tsx",
          "test_case/online/benchmark/cli.ts",
          "units",
          cmd,
          ...args,
        ],
        {
          env: {
            HOME: process.env.HOME,
            PATH: process.env.PATH,
            ...(cmd !== "run" ? { BENCHMARK_DISABLE_TARGET: "1" } : {}),
            ...(cmd !== "drain" ? { BENCHMARK_DISABLE_JUDGE: "1" } : {}),
          },
        },
      );
      const result = JSON.parse(stdout);
      console.log(
        cmd,
        batch,
        result.attempted ?? result.verified ?? result.runs,
        result.judged,
        result.status,
        result.results?.map((r: any) => r.first),
      );
      return result;
    }
    const p = await cli("plan", config);
    assert.equal(p.observations, 810);
    assert.equal(p.prokbotUnavailable, null);
    const work = cli("run", batch, "2").finally(() => {
      workDone = true;
    });
    while (!armEnd() && !workDone) await delay(1000);
    const [w] = await Promise.all([work, cli("drain", batch, judge)]);
    assert.equal(w.attempted, 2);
    const first = await cli("drain", batch, judge);
    const count = n;
    const second = await cli("drain", batch, judge);
    assert.equal(n, count);
    const offline = await cli("report", batch);
    assert.equal(offline.score, first.score);
    assert.equal(second.score, first.score);
    assert.equal(offline.verified, 2);
    assert.equal(offline.arms[0].within.planned, 399);
    assert.equal(offline.arms[1].all.planned, 405);
    assert.equal(offline.status, "PARTIAL");
    assert.equal(offline.admitted, true);
    assert.equal(overlap, true);
  });
