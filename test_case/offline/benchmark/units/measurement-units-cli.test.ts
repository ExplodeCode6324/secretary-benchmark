import test from "node:test";
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  repository,
  readJSON,
  writeJSON,
  sha,
  mkdir,
} from "../../../online/benchmark/io.ts";
import { folder } from "../../../online/benchmark/measurement/formal/host/store.ts";
import { formalRoot } from "../../../online/benchmark/measurement/formal/journal.ts";
import {
  encodeReply,
  inspectRequest,
} from "../../../online/benchmark/measurement/v3/runtime/script.ts";

const fixture = "test_case/offline/benchmark/units/units-driver.mjs";
const flags = [
  "--experimental-test-module-mocks",
  "--import",
  "tsx",
  fixture,
  "units",
];
test("public units CLI", async (t) => {
  const batch = "ci-" + randomUUID().slice(0, 16);
  const dir = folder(batch);
  const tmp = path.join(repository, ".local/benchmark", batch);
  mkdir(tmp);
  const config = path.join(tmp, "config.json"),
    judge = path.join(tmp, "judge.json"),
    barrier = path.join(tmp, "continue");
  const file = (name: string) => path.join(dir, name + ".json");
  const snapshot = (name: string) => readJSON(file(name));
  const env = { HOME: process.env.HOME, PATH: process.env.PATH };
  const cli = async (cmd: string, ...args: string[]) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [...flags, cmd, cmd === "plan" ? config : batch, ...args],
      {
        env: cmd === "run" ? { ...env, UNIT_BARRIER: barrier } : env,
        timeout: 120000,
      },
    );
    return JSON.parse(stdout);
  };
  let requests = 0,
    controls = 0;
  const server = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, undefined);
    const chunks: Buffer[] = [];
    for await (const b of req) chunks.push(b);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const q = body.messages[0].content;
    const packet_sha256 = q.split("\nPACKET_SHA256=")[1].split("\n")[0];
    const items = JSON.parse(q.split("\nPACKET=")[1]).items;
    const control = q.startsWith("C2 control");
    if (control) controls++;
    const text = JSON.stringify(
      control
        ? {
            packet_sha256,
            results: items.map(({ qid }: { qid: string }) => ({
              qid,
              status: "FAIL",
              reason: "public",
            })),
          }
        : {
            packet_sha256,
            c2_status: "FAIL",
            reason: "wrong colour",
            results: [
              {
                question_id: "q1",
                abstained: false,
                assertions: [],
                facts: items[0].reference_facts.map(
                  ({ id }: { id: string }) => ({
                    id,
                    verdict: "ABSENT",
                    quote: "",
                    reason: "missing",
                  }),
                ),
              },
            ],
          },
    );
    const { mediaType, bytes } = encodeReply(
      body.model,
      inspectRequest("secretary", ++requests, body),
      { text },
    );
    res.writeHead(200, { "content-type": mediaType }).end(bytes);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
    if (fs.existsSync(dir)) {
      for (const id of fs.readdirSync(dir))
        if (
          id.startsWith(batch + ".formal.") ||
          /^reader-[a-f\d]{64}$/.test(id)
        )
          fs.rmSync(formalRoot(id), { force: true, recursive: true });
      fs.rmSync(dir, { force: true, recursive: true });
    }
    fs.rmSync(tmp, { force: true, recursive: true });
  });
  const address = server.address();
  assert(address && typeof address === "object");
  writeJSON(config, {
    batch,
    semanticTime: "2026-12-14T11:00:00.000Z",
    deadline: "2035-01-01T00:00:00.000Z",
    route: {
      kind: "fixture",
      endpoint: "http://127.0.0.1:" + address.port + "/v1/chat/completions",
    },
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
  const plan = await cli("plan");
  const manifest = snapshot("plan").manifest;
  const slots = manifest.runs.map((r: { run: string }) =>
    path.join(dir, r.run),
  );
  await t.test(
    "freezes all keys and the current budgets before the first claim",
    async () => {
      assert.deepEqual(
        [plan.runs, plan.within, plan.cross, plan.observations],
        [216, 798, 12, 810],
      );
      assert.equal(plan.core, "0fd78858ae022308f0870ccd94bbc67276f65e8d");
      assert.equal(plan.model, "deepseek/deepseek-v4.1-flash-1214");
      assert.equal(plan.window, 300000);
      assert.equal(plan.variant, "native-budget-v1");
      const p = manifest.conditions.arms.prokbot.profile;
      assert.equal(p.summaryThreshold, 204000);
      assert.deepEqual(
        p.roles.map((r: { outputTokens: number }) => r.outputTokens),
        [4096, 4096, 4096, 16000],
      );
      assert.deepEqual(
        manifest.runs.slice(0, 6).map((r: { arm: string }) => r.arm),
        [
          "secretary",
          "prokbot",
          "prokbot",
          "secretary",
          "secretary",
          "prokbot",
        ],
      );
      await assert.rejects(cli("plan"));
      assert.equal(sha(fs.readFileSync(file("plan"))), plan.digest);
    },
  );
  await t.test(
    "no work earns no capability credit, including static controls",
    async () => {
      const empty = await cli("report");
      assert.equal(empty.status, "NO_ADJUDICABLE_WORK");
      assert.equal(empty.arms[0].within.planned, 399);
      assert.equal(empty.arms[1].all.planned, 405);
      assert.equal(empty.arms[0].within.executed, 0);
      assert.equal(empty.paired.paired, 0);
      assert.equal(requests, 0);
    },
  );
  await t.test(
    "reader consumes only the sealed arm while the second driver owns the target",
    async () => {
      const work = cli("run", "2");
      void work.catch(() => {});
      try {
        await Promise.race([
          work.then(() => {
            throw Error("No concurrent worker");
          }),
          (async () => {
            const end = Date.now() + 50000;
            while (!fs.existsSync(barrier + ".waiting")) {
              assert(Date.now() < end);
              await delay(50);
            }
          })(),
        ]);
        const watcher = spawn(
          process.execPath,
          [...flags, "watch", batch, judge],
          { env, timeout: 120000 },
        );
        watcher.stderr.pipe(process.stderr);
        const closed = once(watcher, "close");
        const lines = createInterface({ input: watcher.stdout });
        const [line] = await Promise.race([once(lines, "line"), closed]);
        watcher.kill("SIGINT");
        await closed;
        assert.equal(typeof line, "string");
        const first = JSON.parse(line);
        assert.equal(first.verified, 1);
        assert.equal(first.admitted, true, JSON.stringify(first.faults));
        assert.equal(first.judged, 1);
        assert.equal(controls, 36);
        assert.equal(requests, 37);
        assert(!fs.existsSync(path.join(slots[1], "end.json")));
      } finally {
        fs.writeFileSync(barrier, "go");
        assert.equal((await work).attempted, 2);
      }
    },
  );
  await t.test(
    "unknown, incorrect answer origin and unfinished claim leave independent arms runnable",
    async () => {
      mkdir(slots[5]);
      const next = await cli("run", "7");
      assert.equal(next.results[0].first, "FORMAL_NETWORK_UNCERTAIN");
      assert.equal(next.results.at(-1).run, manifest.runs[9].run);
      const check = await cli("check");
      assert.equal(
        sha(fs.readFileSync(file(check.evidenceFile))),
        check.evidence,
      );
      const checks = snapshot(check.evidenceFile).checks;
      assert.deepEqual(
        checks.slice(0, 7).map((v: { state: string }) => v.state),
        [
          "VERIFIED",
          "VERIFIED",
          "FAILED",
          "VERIFIED",
          "INVALID",
          "PENDING",
          "VERIFIED",
        ],
      );
      assert.equal(checks[4].first, "FORMAL_ANSWER_ORIGIN");
      assert.equal(checks[2].first, "FORMAL_NETWORK_UNCERTAIN");
      assert(!JSON.stringify(checks).includes("invented"));
    },
  );
  await t.test(
    "replay never reissues judgments and preserves wrong answers, partial pairs and cross scope",
    async () => {
      const rawPath = path.join(slots[0], "end.json");
      const original = fs.readFileSync(rawPath);
      const first = await cli("drain", judge);
      const n = requests;
      assert.equal(controls, 36);
      assert.equal(first.judged, 7, JSON.stringify(first.faults));
      const again = await cli("drain", judge);
      const score = await cli("score");
      const offline = await cli("report");
      assert.equal(requests, n);
      assert.equal(n, 43);
      assert.equal(first.score, again.score);
      assert.equal(first.score, score.score);
      assert.equal(score.score, offline.score);
      assert.equal(offline.status, "PARTIAL");
      assert.equal(offline.paired.paired, 3);
      assert.equal(offline.confirmed.paired, 1);
      assert.equal(offline.arms[0].within.counts.FAIL, 4);
      const rows = snapshot(first.file).rows;
      assert.equal(rows.length, 810);
      assert.equal(rows.filter((r: any) => r.staticControl).length, 6);
      assert.equal(
        rows.filter((r: any) => r.qid === "TRK-SEP" && r.status === "PASS")
          .length,
        3,
      );
      assert.equal(
        rows.filter((r: any) => r.qid === "TRK-SEP" && !r.executed).length,
        3,
      );
      assert.deepEqual(offline, await cli("report"));
      assert.deepEqual(fs.readFileSync(rawPath), original);
    },
  );
  await t.test(
    "swapped seals invalidate only their own evidence and never trigger new sends",
    async () => {
      const n = requests;
      fs.copyFileSync(
        path.join(slots[0], "end.json"),
        path.join(slots[1], "end.json"),
      );
      const r = await cli("report");
      assert.equal(r.verified, 6);
      assert.equal(r.paired.paired, 2);
      assert.equal(requests, n);
      assert.equal(r.arms[1].within.planned, 399);
    },
  );
  await t.test(
    "an interrupted control group remains unjudged without replay or target lock",
    async () => {
      const n = requests;
      const cal = fs
        .readdirSync(dir)
        .find(
          (id) =>
            id.startsWith("reader-") &&
            readJSON(path.join(formalRoot(id), "frozen.json")).spec.purpose ===
              "calibration",
        );
      assert(cal);
      fs.unlinkSync(path.join(dir, cal, "end.json"));
      const drain = await cli("drain", judge);
      assert(!drain.admitted);
      assert.equal(drain.faults.controls, "INTERRUPTED_READER");
      const partial = await cli("report");
      assert(!partial.admitted);
      assert.equal(partial.paired.planned, 399);
      assert.equal(requests, n);
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [...flags, "run", batch, "1"],
        { env: { ...env, UNIT_NO_P: "1" } },
      );
      const r = JSON.parse(stdout);
      assert.equal(r.deferred.prokbot, "UNIT_MISSING_VM");
      assert.equal(r.results[0].run, manifest.runs[10].run);
    },
  );
  await t.test("a changed plan cannot claim any further slots", async () => {
    fs.appendFileSync(file("plan"), " ");
    await assert.rejects(cli("run", "1"), /UNIT_PLAN_DRIFT/);
    assert(!fs.existsSync(slots[11]));
  });
});
