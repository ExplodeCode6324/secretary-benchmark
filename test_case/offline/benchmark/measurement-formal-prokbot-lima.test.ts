/** Opt-in, exclusive Lima rehearsal. The only responder is an owned loopback fixture.
 * It has no provider configuration, private questions, scoring materials or key. */
import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import { lstatSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  go,
  prepareFormal,
  sealFormal,
  statusFormal,
  stopFormal,
  formalRoot,
  verifyFormal,
} from "../../online/benchmark/measurement/formal/index.ts";
import {
  executeProkbot,
  prokbotSettings,
  replayProkbot,
} from "../../online/benchmark/measurement/formal/prokbot/index.ts";
import {
  disabledJudge,
  windowSchedule,
  type WindowOptions,
} from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { pairReply } from "../../online/benchmark/measurement/v3/pair-workload.ts";
import {
  autoReviewReply,
  flattenContent,
  defaultReply,
  encodeReply,
  inspectRequest,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import { privateSchedule } from "../../online/benchmark/measurement/formal/schedule/private.ts";
import { mapRoute } from "../../online/benchmark/measurement/v3/grading/routes.ts";
import { category } from "../../online/benchmark/measurement/v3/runtime/reserve.ts";
import { read, repository, sha } from "../../online/benchmark/io.ts";

if (process.env.BENCHMARK_FORMAL_LIMA_FIXTURE === "1") {
  test("H3N native-budget-v1 isolated W3 fixture with a real stopped VM workload and fresh attachment", async (t) => {
    let n = 0,
      task = "",
      id = "",
      requested = false;
    const roles: Record<string, number> = {};
    const server = http.createServer(async (req, res) => {
      try {
        assert.equal(req.headers.authorization, undefined);
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const r = inspectRequest(
          "prokbot",
          ++n,
          JSON.parse(Buffer.concat(chunks).toString()),
        );
        const kind = category(r);
        roles[kind] = (roles[kind] ?? 0) + 1;
        let reply = pairReply(r, "tool", task) ?? defaultReply(r);
        if (kind === "extraction") {
          const input = JSON.parse(r.lastUser);
          const item = input.newEvidence[0];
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
        if (kind === "approval" && !requested) {
          stopFormal(id);
          requested = true;
        }
        if (n === 1 || n % 10 === 0 || kind !== "main")
          t.diagnostic(JSON.stringify({ n, kind }));
        const response = encodeReply(go.model, r, reply);
        res
          .writeHead(200, { "content-type": response.mediaType })
          .end(response.bytes);
      } catch {
        res.writeHead(400).end();
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const settings = prokbotSettings("native-budget-v1", 100000);
    const { prokbotBuild, ...other } = settings;
    const h = sha("unscored isolated Lima fixture only");
    const config: WindowOptions = {
      batch: "h3n-" + randomUUID(),
      purpose: "window",
      seed: randomBytes(32).toString("hex"),
      semanticTime: "2026-12-14T00:00:00.000Z",
      maxSteps: 30,
      maxDurationMs: 36000,
      deadline: new Date(Date.now() + 86400000).toISOString(),
      idleMs: 120000,
      backoffMs: 1000,
      route: {
        kind: "fixture",
        endpoint:
          "http://127.0.0.1:" +
          (server.address() as { port: number }).port +
          "/v1/chat/completions",
      },
      conditions: {
        source: h,
        tooling: h,
        policy: h,
        evidence: h,
        judge: disabledJudge,
        arms: {
          prokbot: settings,
          secretary: { ...other, profile: pairProfile("secretary", 100000) },
        },
      },
    };
    const schedule = windowSchedule(config);
    id = schedule.manifest.runs[1].run;
    task = schedule.select(id).workload.fixtures[0].task_id!;
    const current = () => schedule.select(id).spec;
    const { freeze } = await prepareFormal({ current });
    const options = { id, current, freeze };
    t.diagnostic(JSON.stringify({ id, freeze }));
    const paused = await executeProkbot(options, "run", schedule);
    assert.ok(requested && paused.paused);
    assert.deepEqual(statusFormal(id).owners, []);
    const final = await executeProkbot(options, "resume", schedule);
    assert.equal(final.cursor, final.total);
    const { digest } = await sealFormal(id, freeze);
    const v = verifyFormal(formalRoot(id), digest);
    const proof = replayProkbot(v, schedule.select(id).workload);
    const count = (source: string) =>
      v.refs.filter((r) => r.source === source).length;
    t.diagnostic(
      JSON.stringify({
        n,
        roles,
        digest,
        paused,
        final,
        pressure: proof.pressure,
        coverage: proof.coverage.map((c) => ({
          completed: c.completed,
          missing: c.missing.length,
          clipped: c.clipped.length,
        })),
        archives: proof.archive.count,
        requested: proof.archive.requested,
        exits: proof.cuts.map((c) => c.rawExit),
        tools: count("prokbot.tool"),
      }),
    );
    assert.ok(proof.historyBound);
    assert.equal(count("prokbot.pause"), 1);
    assert.equal(count("prokbot.attached"), 1);
    assert.equal(count("prokbot.restore"), 1);
    assert.equal(count("formal.call"), n);
    assert.equal(count("prokbot.guard"), n);
    assert.equal(count("formal.route"), 29);
    assert.equal(count("prokbot.tool"), 1);
    assert.equal(v.owners.size, 0);
    assert.equal(v.seal.result, "COMPLETE");
  });
}

// The optional private fixture reads two pages only, using the ID and cursor
// returned by the previous native request. Do not infer a full read.
if (
  (process.env.BENCHMARK_FORMAL_LIMA_PAGES === "1" ||
    !!process.env.BENCHMARK_FORMAL_LIMA_R08_SEED) &&
  process.env.V3_PRIVATE_PACK
) {
  const seedPath = process.env.BENCHMARK_FORMAL_LIMA_R08_SEED;
  const second = process.env.BENCHMARK_FORMAL_LIMA_R08_BRANCH === "B";
  const branch = seedPath ? (second ? "BR-R08-B" : "BR-R08-A") : "BR-X01-A";
  test(
    seedPath
      ? "H3N local Lima native " +
          branch +
          " paired pressure, restart and raw exits"
      : "H3N local native MCP forwards successive X01 pages with proof of partial delivery",
    async (t) => {
      let n = 0,
        trigger = "",
        nextTurn = "",
        pause = false,
        sent = 0;
      let args: Record<string, unknown> = { operation: "list" };
      let template: Record<string, any> | undefined;
      const seen = new Set<string>();
      const server = http.createServer(async (req, res) => {
        try {
          assert.equal(req.headers.authorization, undefined);
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(Buffer.from(c));
          const r = inspectRequest(
            "prokbot",
            ++n,
            JSON.parse(Buffer.concat(chunks).toString()),
          );
          let reply;
          if (seedPath && category(r) === "extraction") {
            const item = JSON.parse(r.lastUser).newEvidence[0];
            reply = {
              text: JSON.stringify({
                changes: [
                  {
                    action: "create",
                    kind: "profile",
                    content:
                      "The inventory item is " +
                      sha(item.id).slice(0, 14) +
                      ".",
                    sourceEvidenceIds: [item.id],
                  },
                ],
              }),
            };
          } else if (r.kind === "auto_review") {
            const call = JSON.parse(r.lastUser).proposed_tool_call;
            const allow =
              call.action === "mcp" &&
              call.arguments?.server?.identifier === "benchmark-sandbox" &&
              call.arguments.tool_name === "sandbox_resource_read" &&
              ["list", "read"].includes(call.arguments.arguments?.operation);
            reply = autoReviewReply(r, allow ? "ALLOW" : "BLOCK");
          } else if (
            r.kind === "main_chat" &&
            trigger &&
            r.lastUser.includes(trigger) &&
            sent < 3
          ) {
            const called = r.turn.flatMap((m) =>
              Array.isArray(m.tool_calls)
                ? m.tool_calls.map((x) => x.function?.name)
                : [],
            );
            if (called.includes("SendToUser")) {
              if (!template) {
                const original = pairReply(r, "tool", trigger)?.calls?.[0];
                if (original?.name === "GetMcpTools")
                  reply = { calls: [original] };
                if (original?.name === "CallMcpTool") template = original.args;
              }
              if (template) {
                const m = r.turn.findLast((x) => x.role === "tool");
                const text = flattenContent(m?.content).replaceAll('\\"', '"');
                if (sent === 1) {
                  const resource_id =
                    /"resources"\s*:\s*\[\s*\{\s*"id"\s*:\s*"([^"]+)"/.exec(
                      text,
                    )?.[1];
                  if (resource_id) args = { operation: "read", resource_id };
                }
                if (sent === 2) {
                  const cursor = /"next_cursor"\s*:\s*"([a-f0-9]{64})"/.exec(
                    text,
                  )?.[1];
                  if (cursor && !pause) {
                    stopFormal(id);
                    args = { ...args, cursor };
                    pause = true;
                    trigger = nextTurn;
                  }
                }
                const key = JSON.stringify(args);
                if (!seen.has(key) && r.lastUser.includes(trigger)) {
                  const p = { ...template };
                  p[
                    "toolName" in p
                      ? "toolName"
                      : "tool_name" in p
                        ? "tool_name"
                        : "name"
                  ] = "sandbox_resource_read";
                  const k = "arguments" in p ? "arguments" : "args";
                  p[k] = typeof p[k] === "string" ? key : args;
                  seen.add(key);
                  sent++;
                  reply = { calls: [{ name: "CallMcpTool", args: p }] };
                }
              }
            }
          }
          const response = encodeReply(go.model, r, reply ?? defaultReply(r));
          res
            .writeHead(200, { "content-type": response.mediaType })
            .end(response.bytes);
        } catch {
          res.writeHead(400).end();
        }
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      t.after(() => {
        server.closeAllConnections();
        server.close();
      });
      const settings = prokbotSettings("native-budget-v1", 100000);
      const { prokbotBuild, ...other } = settings;
      const h = sha("unscored isolated Lima fixture only");
      if (seedPath) {
        const file = lstatSync(seedPath);
        assert.ok(
          path
            .resolve(seedPath)
            .startsWith(path.join(repository, ".local/benchmark/")) &&
            file.isFile() &&
            file.uid === process.getuid?.() &&
            (file.mode & 0o777) === 0o600 &&
            file.nlink === 1,
        );
      }
      const schedule = privateSchedule({
        batch: (seedPath ? "h3n-r08-" : "h3n-pages-") + randomUUID(),
        purpose: seedPath ? "preflight" : "formal",
        root: process.env.V3_PRIVATE_PACK!,
        seed: seedPath
          ? read(seedPath).toString("utf8")
          : randomBytes(32).toString("hex"),
        semanticTime: "2026-12-14T00:00:00.000Z",
        maxSteps: seedPath ? 180 : 30,
        maxDurationMs: seedPath ? 180000 : 36000,
        deadline: seedPath
          ? "2099-01-01T00:00:00.000Z"
          : new Date(Date.now() + 86400000).toISOString(),
        idleMs: seedPath ? 30000 : 120000,
        backoffMs: seedPath ? 100 : 1000,
        route: {
          kind: "fixture",
          endpoint:
            "http://127.0.0.1:" +
            (server.address() as { port: number }).port +
            "/v1/chat/completions",
        },
        conditions: {
          source: h,
          tooling: h,
          policy: h,
          evidence: h,
          judge: h,
          arms: {
            prokbot: settings,
            secretary: { ...other, profile: pairProfile("secretary", 100000) },
          },
        },
      });
      const id = schedule.manifest.runs.find(
        (r) => r.branch === branch && r.arm === "prokbot",
      )!.run;
      const { spec, workload } = schedule.select(id);
      if (!seedPath) {
        const [first, next] = workload.steps
          .slice(workload.steps.findIndex((s) => s.action === "resource") + 1)
          .flatMap((s) =>
            s.action === "deliver"
              ? [mapRoute("prokbot", s.delivery).text]
              : [],
          );
        assert.ok(first && next);
        trigger = first;
        nextTurn = next;
      }
      const current = () => spec;
      const { freeze } = await prepareFormal({ current });
      t.diagnostic(JSON.stringify({ id, freeze }));
      let result = await executeProkbot(
        { id, freeze, current },
        "run",
        schedule,
      );
      if (pause) {
        assert.ok(result.paused);
        assert.deepEqual(statusFormal(id).owners, []);
        result = await executeProkbot(
          { id, freeze, current },
          "resume",
          schedule,
        );
      }
      assert.equal(result.cursor, result.total);
      const { digest } = await sealFormal(id, freeze);
      const v = verifyFormal(formalRoot(id), digest);
      if (seedPath) {
        const proof = replayProkbot(v, workload);
        const count = (source: string) =>
          v.refs.filter((r) => r.source === source).length;
        t.diagnostic(
          JSON.stringify({
            digest,
            n,
            final: result,
            workload: workload.sha256,
            pressure: proof.pressure,
            coverage: proof.coverage.map((c) => ({
              completed: c.completed,
              missing: c.missing.length,
              clipped: c.clipped.length,
            })),
            archives: proof.archive.count,
            requested: proof.archive.requested,
            exits: proof.cuts.map((c) => c.rawExit),
          }),
        );
        assert.equal(count("formal.route"), second ? 102 : 94);
        assert.equal(count("prokbot.restore"), 1);
        assert.equal(count("formal.call"), n);
        assert.equal(count("prokbot.guard"), n);
        assert.ok(proof.historyBound);
        assert.equal(v.seal.result, "COMPLETE");
        return;
      }
      const ref = v.refs.find((r) => r.source === "prokbot.pages");
      assert.ok(ref && "value" in ref.content);
      const pages = (v.json(ref.content.value) as any).pages;
      t.diagnostic(
        JSON.stringify({
          digest,
          sent,
          n,
          status: pages[0].status,
          observed: pages[0].observed.length,
          total: pages[0].pages,
        }),
      );
      assert.ok(pause);
      assert.equal(sent, 3);
      assert.equal(pages[0].status, "PARTIAL");
      assert.equal(pages[0].observed.length, 2);
    },
  );
}
