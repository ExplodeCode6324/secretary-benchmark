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
