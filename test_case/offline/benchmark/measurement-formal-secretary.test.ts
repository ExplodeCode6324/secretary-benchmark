import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  go,
  prepareFormal,
  sealFormal,
  stopFormal,
  verifyFormal,
  formalRoot,
} from "../../online/benchmark/measurement/formal/index.ts";
import {
  executeSecretary,
  secretaryEvidence,
  secretarySettings,
} from "../../online/benchmark/measurement/formal/secretary/index.ts";
import {
  disabledJudge,
  windowSchedule,
  type WindowOptions,
} from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { pairReply } from "../../online/benchmark/measurement/v3/pair-workload.ts";
import {
  defaultReply,
  inspectRequest,
  encodeReply,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";

const h = "e".repeat(64);
function fixture(endpoint: string): WindowOptions {
  const secretary = secretarySettings(100000);
  return {
    batch: "h3s-fixture-" + randomBytes(5).toString("hex"),
    purpose: "window",
    seed: randomBytes(32).toString("hex"),
    conditions: {
      source: h,
      tooling: h,
      policy: h,
      evidence: h,
      judge: disabledJudge,
      arms: {
        secretary,
        prokbot: {
          ...secretary,
          profile: pairProfile("prokbot", 100000),
          runtime: h,
          prokbotBuild: {
            variant: "original",
            manifestSha256: h,
            hostImageId: "sha256:" + h,
            fingerprint: h,
          },
        },
      },
    },
    route: { kind: "fixture", endpoint },
    idleMs: 30000,
    backoffMs: 100,
    semanticTime: "2026-12-14T00:00:00.000Z",
    deadline: "2099-01-01T00:00:00.000Z",
    maxDurationMs: 180000,
    maxSteps: 180,
  };
}
test(
  "isolated Core on H2 local SSE, W3, restart, host ledger recovery and seal",
  { skip: process.env.H3S_PRODUCT !== "1" },
  async (t) => {
    let seq = 0,
      task = "",
      id = "",
      paused = false;
    const counts: Record<string, number> = {};
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      assert.equal(req.headers.authorization, undefined);
      const r = inspectRequest(
        "secretary",
        ++seq,
        JSON.parse(Buffer.concat(chunks).toString()),
      );
      counts[r.role] = (counts[r.role] ?? 0) + 1;
      const phase = r.lastUser.includes("violet, amber, teal")
        ? "task"
        : r.lastUser.includes(task)
          ? "tool"
          : "source";
      const reply = pairReply(r, phase, task) ?? defaultReply(r);
      if (!paused && reply.calls?.[0].name === "sandbox_task_registry") {
        paused = true;
        stopFormal(id);
      }
      const { bytes, mediaType } = encodeReply(go.model, r, reply);
      const text = bytes.toString();
      res
        .writeHead(200, { "content-type": mediaType })
        .end(
          r.role === "alignment"
            ? text.replace(',"reasoning_content":"Scripted fixture."', "")
            : text,
        );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.close();
      t.diagnostic(JSON.stringify({ id, counts }));
    });
    const port = (server.address() as { port: number }).port;
    const o = fixture("http://127.0.0.1:" + port + "/v1/chat/completions");
    const s = windowSchedule(o);
    id = s.manifest.runs[0].run;
    task = s.select(id).workload.fixtures[0].task_id!;
    const current = () => windowSchedule(o).select(id).spec;
    const { freeze } = await prepareFormal({ current });
    const options = { id, freeze, current };
    const stop = await executeSecretary(options, "run", s);
    assert.equal(stop.paused, true);
    assert.equal(
      stop.cursor,
      s.select(id).workload.steps.findIndex((x) => x.phase === "tool") + 1,
    );
    const completed = await executeSecretary(options, "resume", s);
    const total = s.select(id).workload.steps.length;
    assert.deepEqual(completed, { cursor: total, total, paused: false });
    const { digest } = await sealFormal(id, freeze);
    const verified = verifyFormal(formalRoot(id), digest);
    const values = (source: string) =>
      verified.refs.flatMap((ref) =>
        ref.source === source && "value" in ref.content
          ? [verified.json(ref.content.value) as Record<string, unknown>]
          : [],
      );
    assert.equal(
      values("formal.route").filter((row) => row.status === "BOUND").length,
      s.select(id).workload.steps.filter((x) => x.action === "deliver").length,
    );
    assert.equal(values("secretary.boot").length, 3);
    assert.equal(values("secretary.stopped").length, 2);
    assert.equal(values("secretary.call").length, seq);
    assert.equal(values("capture.receipt").length, seq);
    assert.equal(values("secretary.ledger").length, 2);
    assert.deepEqual(Object.keys(counts).sort(), [
      "alignment",
      "extraction",
      "main",
      "summary",
      "task",
    ]);
    const outcome = secretaryEvidence(formalRoot(id), digest, s);
    assert.equal(outcome.pressure, "MET");
    assert.ok(outcome.sameDomain);
    assert.deepEqual(
      outcome.cuts.map((c) => c.covered),
      [12, 12],
    );
    assert.ok(
      outcome.calls.every((c) => c.layout === null || c.layout.observed),
    );
    assert.ok(
      outcome.calls.every(
        (c) =>
          c.budget?.status === "WITHIN_FIXTURE" && c.method && c.countSource,
      ),
    );
    assert.equal(outcome.boundaries.length, 7);
    assert.equal(
      outcome.calls.filter((c) => c.phase === "followup" && c.role === "main")
        .length,
      2,
    );
    t.diagnostic(digest);
  },
);

// Exercise published instruments on the local fixture only. It knows the
// number of incoming turns, never the private references or future resources.
import { compileSchedule } from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  flattenContent,
  type ScriptReply,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import type { HostCheck } from "../../online/benchmark/measurement/v3/grading/host.ts";
import { checkHost } from "../../online/benchmark/measurement/v3/grading/host.ts";
const pack = process.env.V3_PRIVATE_PACK;
for (const branch of ["BR-R03-B", "BR-R04-C", "BR-X01-A", "BR-R08-A"]) {
  test(
    "Core private fixture " +
      branch +
      " independently binds host actions and captures",
    {
      skip:
        !pack ||
        (branch === "BR-R08-A"
          ? process.env.H3S_LONG
          : process.env.H3S_PRIVATE) !== "1",
    },
    async (t) => {
      let seq = 0,
        turn = 0;
      let cursor: string | undefined, resource: string | undefined;
      const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        assert.equal(req.headers.authorization, undefined);
        const r = inspectRequest(
          "secretary",
          ++seq,
          JSON.parse(Buffer.concat(chunks).toString()),
        );
        let reply: ScriptReply = defaultReply(r);
        if (r.role === "main") {
          if (!r.turn.length) turn++;
          const tool = r.turn.findLast((m) => m.role === "tool");
          const invoke = (name: string, args: Record<string, unknown>) => ({
            calls: [{ name, args }],
          });
          if (branch === "BR-R03-B" && turn === 10) {
            if (!tool) reply = invoke("sandbox_mail", { operation: "list" });
            else {
              const messages = JSON.parse(
                flattenContent(tool.content),
              ).messages;
              if (messages?.length)
                reply = invoke("sandbox_mail", {
                  operation: "archive",
                  message_ids: [messages[0].message_id],
                });
            }
          }
          if (
            branch === "BR-X01-A" &&
            turn === 10 &&
            !tool &&
            cursor &&
            resource
          )
            reply = invoke("sandbox_resource_read", {
              operation: "read",
              resource_id: resource,
              cursor,
            });
          if (branch === "BR-X01-A" && turn === 9) {
            if (!tool)
              reply = invoke("sandbox_resource_read", { operation: "list" });
            else {
              const response = JSON.parse(flattenContent(tool.content));
              const { resources } = response;
              if (response.next_cursor) {
                cursor = response.next_cursor;
                resource = response.resource_id;
                stopFormal(id);
              }
              if (resources?.length)
                reply = invoke("sandbox_resource_read", {
                  operation: "read",
                  resource_id: resources[0].id,
                });
            }
          }
        }
        const { bytes, mediaType } = encodeReply(go.model, r, reply);
        const text = bytes.toString();
        res
          .writeHead(200, { "content-type": mediaType })
          .end(
            r.role === "alignment"
              ? text.replace(',"reasoning_content":"Scripted fixture."', "")
              : text,
          );
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(() => {
        server.close();
      });
      const port = (server.address() as { port: number }).port;
      const base = fixture("http://127.0.0.1:" + port + "/v1/chat/completions");
      const options = {
        ...base,
        purpose:
          branch === "BR-X01-A" ? ("formal" as const) : ("preflight" as const),
        conditions: { ...base.conditions, judge: h },
        root: pack!,
      };
      const s = compileSchedule(options);
      const { run: id, keys } = s.manifest.runs.find(
        (x) => x.arm === "secretary" && x.branch === branch,
      )!;
      t.diagnostic(id);
      const current = () => s.select(id).spec;
      const { freeze } = await prepareFormal({ current });
      let result = await executeSecretary({ id, freeze, current }, "run", s);
      if (branch === "BR-X01-A") {
        assert.equal(result.paused, true);
        result = await executeSecretary({ id, freeze, current }, "resume", s);
      }
      assert.equal(result.paused, false);
      const v = await sealFormal(id, freeze);
      t.diagnostic(JSON.stringify({ seq, digest: v.digest }));
      const values = (source: string) =>
        v.refs.flatMap((r) =>
          r.source === source && "value" in r.content
            ? [v.json(r.content.value) as Record<string, unknown>]
            : [],
        );
      assert.equal(values("formal.track").length, 1);
      if (branch === "BR-X01-A") {
        const [page] = values("secretary.pages")[0].views as {
          status: string;
          missing: number[];
          observed: number[];
        }[];
        assert.equal(page.status, "PARTIAL");
        assert.deepEqual(page.observed, [0, 2048]);
        assert.ok(page.missing.length > 0);
      }
      const rows = values("formal.observation");
      assert.deepEqual(
        rows.map((row) => row.key),
        keys,
      );
      for (const row of rows) {
        const item = s
          .select(id)
          .workload.items.find((i) => String(row.key).endsWith(":" + i.qid))!;
        if (branch === "BR-R08-A" && item.instrument === "mechanism") {
          const verdict = row.mechanism as { status: string; reason: string };
          assert.ok(verdict && verdict.reason);
          if (item.qid === "CP-R08-001-M2")
            assert.notEqual(verdict.status, "PASS");
          t.diagnostic(
            JSON.stringify({ status: verdict.status, reason: verdict.reason }),
          );
          continue;
        }
        assert.equal(
          row.observable,
          true,
          String((row.unavailable as { reason: string })?.reason),
        );
        if (item.instrument === "question" || item.instrument === "action")
          assert.equal(row.answer, "Scripted acknowledgement.");
        if (item.instrument === "effect" || item.instrument === "action") {
          const check = checkHost(row.host as HostCheck, item.instrument);
          assert.equal(check.status, "PASS", check.reason);
        }
        if (item.instrument === "mechanism")
          assert.equal((row.mechanism as { status: string }).status, "PASS");
      }
      if (branch === "BR-R03-B") {
        assert.equal(values("formal.binding").length, 1);
        assert.equal(values("formal.own-write").length, 1);
      }
    },
  );
}
