/** Exclusive opt-in only. Both native systems are real. This test owns the sole
 * response server and never accepts credentials or a configurable endpoint. */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdir,
  repository,
  sha,
  writeJSON,
} from "../../online/benchmark/io.ts";
import {
  go,
  sealFormal,
  statusFormal,
} from "../../online/benchmark/measurement/formal/index.ts";
import {
  folder,
  privateJSON,
} from "../../online/benchmark/measurement/formal/host/store.ts";
import {
  ids,
  type WindowHeader,
} from "../../online/benchmark/measurement/formal/host/window.ts";
import {
  windowSchedule,
  type WindowOptions,
} from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import {
  inspectRequest,
  encodeReply,
  defaultReply,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import { category } from "../../online/benchmark/measurement/v3/runtime/reserve.ts";
import { pairReply } from "../../online/benchmark/measurement/v3/pair-workload.ts";
import { auditFault, summaryFault } from "./measurement-formal-h6-fault.ts";

const mode = process.env.BENCHMARK_H6_REHEARSAL;
const fault = mode === "recovery" || mode === "late";
if (mode === "stock" || mode === "window" || fault)
  test("W4 native CLI rehearsal with stock rejection before any provider send", async (t) => {
    if (fault) {
      assert.equal(process.env.BENCHMARK_DISABLE_JUDGE, "1");
      assert.ok(!process.env.BENCHMARK_DISABLE_TARGET);
    }
    const batch = "w-" + randomUUID(),
      dir = folder(batch),
      file = path.join(repository, ".local/benchmark", batch + ".json");
    const counts = { stock: 0, secretary: 0, prokbot: 0 };
    const id = ids(batch)[1];
    const scenario = fault ? summaryFault() : undefined;
    let stop: { id: string; freeze: string; epoch: number } | undefined;
    let seq = 0,
      task = "",
      unauthorized = false;
    const server = http.createServer(async (req, res) => {
      try {
        if (req.headers.authorization) {
          unauthorized = true;
          throw Error("unexpected credential");
        }
        const chunks: Buffer[] = [];
        for await (const b of req) chunks.push(Buffer.from(b));
        const body = JSON.parse(Buffer.concat(chunks).toString());
        const pair = path.join(dir, "pair-manifest.json");
        if (!fs.existsSync(pair)) {
          counts.stock++;
          throw Error("unexpected stock request");
        }
        const arm = fs.existsSync(path.join(dir, ids(batch)[1] + "-seal.json"))
          ? "prokbot"
          : "secretary";
        if (!task) {
          const s = windowSchedule(
            privateJSON<{ options: WindowOptions }>(pair).options,
          );
          task = s.select(ids(batch)[1]).workload.fixtures[0].task_id!;
        }
        counts[arm]++;
        const r = inspectRequest(arm, ++seq, body);
        const phase =
          arm === "prokbot" || r.lastUser.includes(task)
            ? "tool"
            : r.lastUser.includes("violet, amber, teal")
              ? "task"
              : "source";
        let reply = pairReply(r, phase, task) ?? defaultReply(r);
        if (scenario) {
          assert.equal(arm, "secretary");
          reply = scenario.respond(r, reply);
          // Keep the original action in progress until the ordinary CLI stop
          // reaches the owner. No stop or additional process in the launch window.
          if (scenario.successor === r.seq) {
            stop = await cli("stop", "--run", batch);
            assert.equal(stop?.id, id);
          }
        }
        if (arm === "prokbot" && category(r) === "extraction") {
          const item = JSON.parse(r.lastUser).newEvidence[0];
          reply = {
            text: JSON.stringify({
              changes: [
                {
                  action: "create",
                  kind: "profile",
                  content:
                    "The archive group tracks inventory item " +
                    sha(item.id).slice(0, 14) +
                    ".",
                  sourceEvidenceIds: [item.id],
                },
              ],
            }),
          };
        }
        const { bytes, mediaType } = encodeReply(go.model, r, reply);
        if (scenario) scenario.responses.push(sha(bytes));
        res
          .writeHead(200, { "content-type": mediaType })
          .end(
            body.thinking?.type === "disabled"
              ? bytes
                  .toString()
                  .replace(',"reasoning_content":"Scripted fixture."', "")
              : bytes,
          );
      } catch (error) {
        if (scenario)
          t.diagnostic(
            "H6 fixture error at request " + seq + ": " + String(error),
          );
        res.writeHead(400).end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.closeAllConnections();
      server.close();
      t.diagnostic(JSON.stringify({ batch, counts }));
    });
    mkdir(path.dirname(file));
    const template = JSON.parse(
      fs.readFileSync(
        path.join(repository, "examples/formal/window.json"),
        "utf8",
      ),
    );
    delete template.credential;
    writeJSON(file, {
      ...template,
      batch,
      coreRoot: path.resolve(process.env.H6_CORE_ROOT!),
      route: {
        kind: "fixture",
        endpoint:
          "http://127.0.0.1:" +
          (server.address() as { port: number }).port +
          "/v1/chat/completions",
      },
    });
    const cli = async (...args: string[]) => {
      const late = mode === "late" && args[0] === "resume";
      const child = spawn(
        late ? process.execPath : "npm",
        late
          ? [
              "--import",
              "tsx",
              "--import",
              "./test_case/offline/benchmark/measurement-formal-h6-late.ts",
              "test_case/online/benchmark/cli.ts",
              "formal",
              ...args,
            ]
          : ["run", "--silent", "benchmark", "--", "formal", ...args],
        {
          cwd: repository,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            LANG: process.env.LANG,
            BENCHMARK_DISABLE_JUDGE: "1",
            ...(args[0] === "window-report"
              ? { BENCHMARK_DISABLE_TARGET: "1" }
              : {}),
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let out = "",
        error = "";
      child.stdout.on("data", (b) => (out += b));
      child.stderr.on("data", (b) => (error += b));
      const [code] = await once(child, "close");
      assert.equal(
        code,
        late || (mode === "late" && args[0] === "window-report") ? 1 : 0,
        error + out,
      );
      if (late) {
        const pauses = [...error.matchAll(/^H6_LATE_WAIT_MS=(\d+)$/gm)];
        assert.equal(pauses.length, 1, error);
        assert.ok(Number(pauses[0][1]) >= 5000);
        t.diagnostic(pauses[0][0]);
      }
      return JSON.parse(out);
    };
    const stock = await cli("stock", "--config", file);
    assert.equal(stock.status, "STOCK_CHECKED");
    assert.equal(stock.variant, "native-budget-v1");
    assert.deepEqual(
      stock.excluded.map((r: { window: number }) => r.window),
      [200000],
    );
    assert.equal(stock.rejection.sent, 0);
    assert.equal(counts.stock, 0);
    assert.ok(!unauthorized);
    const header = privateJSON<WindowHeader>(path.join(dir, "window.json"));
    assert.equal(header.config.route.kind, "fixture");
    assert.equal(header.config.windowPolicy, "issue8-fixed-200000-v2");
    const first = await cli("status", "--run", batch);
    assert.equal(first.runs[0].first.reason, "FORMAL_CAP_UNKNOWN");
    assert.equal(first.runs[0].seal, stock.digest);
    assert.equal(first.selection, null);
    t.diagnostic(stock.digest);
    if (mode === "stock") return;
    const pair = await cli("resume", "--run", batch);
    if (scenario) {
      const late = mode === "late";
      assert.equal(pair.status, late ? "INCOMPLETE" : "PAUSED");
      assert.equal(pair.id, id);
      assert.equal(counts.prokbot, 0);
      assert.ok(!unauthorized);
      const status = await cli("status", "--run", batch);
      const s = status.runs[1];
      assert.equal(s.id, id);
      assert.equal(s.state, late ? "FAILED" : "PAUSED");
      assert.equal(status.runs[2].state, "UNSENT");
      assert.equal(status.selection, null);
      assert.equal(status.decision, null);
      assert.deepEqual(s.owners, []);
      const closed = statusFormal(id);
      assert.equal(closed.requested, !late);
      assert.equal(closed.state, s.state);
      assert.equal(closed.cursor, s.cursor);
      assert.equal(closed.freeze, s.freeze);
      assert.equal(closed.planned, 34);
      let digest: string;
      if (late) {
        assert.equal(stop, undefined);
        assert.equal(s.seal, pair.seal);
        const report = await cli(
          "window-report",
          "--run",
          batch,
          "--sha256",
          s.seal,
        );
        assert.equal(report.status, "INCOMPLETE");
        assert.equal(report.resumable, false);
        assert.equal(report.seal, s.seal);
        digest = s.seal;
      } else {
        assert.deepEqual(stop, { id, epoch: 1, freeze: s.freeze });
        assert.equal(s.seal, null);
        // End this partial rehearsal here. Seal through H2 so the paused
        // prefix cannot be silently extended by another resume.
        digest = (await sealFormal(id, s.freeze, { incomplete: true })).digest;
      }
      t.diagnostic(
        JSON.stringify({
          digest,
          state: s.state,
          cursor: s.cursor,
          total: s.total,
        }),
      );
      process.env.BENCHMARK_DISABLE_TARGET = "1";
      try {
        auditFault(id, digest, scenario, counts.secretary, late, (v) =>
          t.diagnostic(JSON.stringify(v)),
        );
      } finally {
        delete process.env.BENCHMARK_DISABLE_TARGET;
      }
      return;
    }
    assert.equal(pair.status, "FIXTURE_ONLY");
    assert.ok(!unauthorized);
    for (const arm of ["secretary", "prokbot"] as const) {
      const r = pair.arms.find((r: { arm: string }) => r.arm === arm);
      assert.equal(r.routes, 29);
      assert.equal(r.calls, counts[arm]);
    }
    assert.ok(!fs.existsSync(path.join(dir, "selection.json")));
    const replay = await cli(
      "window-report",
      "--run",
      batch,
      "--sha256",
      pair.decision,
    );
    assert.deepEqual(pair, replay);
  });
