import { nativeEvidence } from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  deploymentGuard,
  read,
  repository,
} from "../../online/benchmark/io.ts";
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
  const secretary = secretarySettings(128000);
  const privateSeed = process.env.H3S_FIXTURE_SEED_FILE;
  if (privateSeed) deploymentGuard(repository, privateSeed);
  const seed = privateSeed
    ? read(privateSeed).toString()
    : randomBytes(32).toString("hex");
  return {
    batch: "h3s-fixture-" + randomBytes(5).toString("hex"),
    purpose: "window",
    seed,
    conditions: {
      source: h,
      tooling: h,
      policy: h,
      evidence: nativeEvidence,
      judge: disabledJudge,
      arms: {
        secretary,
        prokbot: {
          ...secretary,
          profile: pairProfile("prokbot", 128000),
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
  "isolated Core on H2 local SSE, W4, restart, host ledger recovery and seal",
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
    t.diagnostic("workload " + s.select(id).workload.sha256);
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
    t.diagnostic(digest);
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
          c.budget?.status === "WITHIN_FIXTURE" &&
          c.method &&
          c.countSource &&
          c.assemblyEstimate &&
          c.nativeEstimate &&
          c.serializedCl100k &&
          c.toolReserve !== null &&
          c.policy?.requested_reasoning === "off" &&
          c.policy.adapter_reasoning === "off" &&
          Math.max(c.assemblyEstimate, c.nativeEstimate, c.serializedCl100k) <
            c.usable!,
      ),
    );
    assert.equal(outcome.boundaries.length, 7);
    assert.equal(
      outcome.calls.filter((c) => c.phase === "followup" && c.role === "main")
        .length,
      2,
    );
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
for (const branch of [
  "BR-R03-B",
  "BR-R04-C",
  "BR-X01-A",
  "BR-R08-A",
  "BR-R08-B",
]) {
  test(
    "Core private fixture " +
      branch +
      " independently binds host actions and captures",
    {
      skip:
        !pack ||
        (branch.startsWith("BR-R08-")
          ? process.env.H3S_LONG
          : process.env.H3S_PRIVATE) !== "1",
    },
    async (t) => {
      let seq = 0,
        turn = 0;
      const scan = branch === "BR-X01-A" && process.env.H3S_SCAN === "1";
      const late =
        branch === "BR-X01-A" && !scan && process.env.H3S_LATE === "1";
      let pages = 0,
        lostCursor = false;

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
            (late ? turn === 11 : turn >= 9 && (scan || turn <= 10))
          ) {
            // Recover position solely by explicitly requesting a list on this
            // turn. No retained page, hidden offset, added input or host hint.
            if (!tool)
              reply = invoke("sandbox_resource_read", { operation: "list" });
            else {
              const last = JSON.parse(flattenContent(tool.content));
              const visible = last.resources?.[0];
              if (
                visible &&
                (pages === 0 || typeof visible.resume_cursor === "string")
              ) {
                reply = invoke("sandbox_resource_read", {
                  operation: "read",
                  resource_id: visible.id,
                  ...(pages === 0 ? {} : { cursor: visible.resume_cursor }),
                });
              } else if (
                last.version === "resource-pages-v2" &&
                last.outcome === "OK" &&
                last.offset === pages * 2048
              ) {
                pages++;
                if (!scan && turn === 9) stopFormal(id);
                if (scan && last.next_cursor && pages % 10 !== 0)
                  reply = invoke("sandbox_resource_read", {
                    operation: "read",
                    resource_id: last.resource_id,
                    cursor: last.next_cursor,
                  });
              } else {
                lostCursor = true;
                stopFormal(id);
              }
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

      const current = () => s.select(id).spec;
      if (process.env.H3S_FIXTURE_SEED_FILE)
        t.diagnostic("workload " + s.select(id).workload.sha256);
      const { freeze } = await prepareFormal({ current });
      t.diagnostic(id);
      let result;
      try {
        result = await executeSecretary({ id, freeze, current }, "run", s);
      } catch (error) {
        if (
          !scan ||
          !(error instanceof Error) ||
          error.message !== "FORMAL_SECRETARY_CAPACITY_BLOCKED"
        )
          throw error;
        const v = await sealFormal(id, freeze, { incomplete: true });
        assert.equal(v.seal.result, "INCOMPLETE");
        assert.equal(
          v.refs.filter((r) => r.source === "secretary.block").length,
          1,
        );
        t.diagnostic(
          JSON.stringify({
            limitation: "CAPACITY_BLOCKED",
            turn,
            pages,
            seq,
            digest: v.digest,
          }),
        );
        return;
      }
      if (scan && lostCursor) {
        assert.equal(result.paused, true);
        const v = await sealFormal(id, freeze, { incomplete: true });
        t.diagnostic(
          JSON.stringify({
            limitation: "CURSOR_NOT_VISIBLE",
            turn,
            pages,
            seq,
            digest: v.digest,
          }),
        );
        return;
      }
      if (!scan && !late && branch === "BR-X01-A") {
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
          listings: { issuedBy: string | null }[];
        }[];
        const snap = values("secretary.mechanism-snapshot")[0];
        assert.equal(snap.through, 14);
        const prior = (
          snap.views as { observed: number[]; status: string }[]
        )[0];
        assert.equal(prior.observed.length, scan ? 20 : late ? 0 : 2);
        assert.equal(prior.status, late ? "UNOBSERVED" : "PARTIAL");
        assert.equal(page.listings.length, scan ? 5 : late ? 1 : 2);
        assert.ok(page.listings.slice(1).every((x) => x.issuedBy));
        if (scan) {
          assert.equal(page.status, "COMPLETE");
          assert.equal(page.observed.length, 50);
          assert.equal(page.missing.length, 0);
        } else {
          assert.equal(page.status, "PARTIAL");
          assert.deepEqual(page.observed, late ? [0] : [0, 2048]);
          assert.ok(page.missing.length > 0);
        }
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
        if (item.instrument === "mechanism") {
          const verdict = row.mechanism as {
            sequence: number;
            status: string;
            reason: string;
          };
          assert.equal(verdict.sequence, item.snapshotStep);
          if (late) {
            assert.equal(verdict.status, "UNRESOLVED");
            assert.equal(verdict.reason, "RESOURCE_READ_NOT_WITNESSED");
            assert.equal(row.observable, false);
            continue;
          }
        }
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

// Exercise the real worker, detached supervisor and H2 progress path with
// unauthenticated loopback bytes only. Each run has a separate database.
for (const trial of ["progress", "silent"] as const)
  test(
    "Secretary worker " + trial + " transport and domain proof",
    {
      skip: process.env.H3S_WORKER_WAIT !== "1",
    },
    async (t) => {
      let id = "",
        seq = 0;
      const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        assert.equal(req.headers.authorization, undefined);
        const r = inspectRequest(
          "secretary",
          ++seq,
          JSON.parse(Buffer.concat(chunks).toString()),
        );
        const reply =
          seq === 1 && trial === "progress"
            ? { calls: [{ name: "sandbox_mail", args: { operation: "list" } }] }
            : defaultReply(r);
        const { bytes, mediaType } = encodeReply(go.model, r, reply);
        res.writeHead(200, { "content-type": mediaType });
        if (trial === "silent") {
          res.write(bytes.subarray(0, 1));
          return;
        }
        if (seq <= 2) {
          // Two calls in one action, across a read-only tool. Each stays
          // under Core's native 120 s attempt timer. Together they exceed
          // the former 150 s command timer with no 30 s idle interval.
          for (let i = 0; i < 4 && !res.destroyed; i++) {
            res.write(bytes.subarray(i, i + 1));
            await new Promise((resolve) => setTimeout(resolve, 19500));
          }
          if (res.destroyed) return;
          if (seq === 2) stopFormal(id);
          res.end(bytes.subarray(4));
        } else {
          stopFormal(id);
          // Natural alignment can be due on resume after the long action.
          res.end(
            r.role === "alignment"
              ? bytes
                  .toString()
                  .replace(',"reasoning_content":"Scripted fixture."', "")
              : bytes,
          );
        }
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(() => {
        server.closeAllConnections();
        server.close();
      });
      const port = (server.address() as { port: number }).port;
      const o = fixture("http://127.0.0.1:" + port + "/v1/chat/completions");
      if (trial === "silent") o.idleMs = 7000;
      const s = windowSchedule(o);
      id = s.manifest.runs[0].run;
      t.diagnostic(id);
      const current = () => s.select(id).spec;
      const { freeze } = await prepareFormal({ current });
      const options = { id, current, freeze };
      const execute = (mode: "run" | "resume") =>
        executeSecretary(options, mode, s);
      if (trial === "progress") {
        const paused = await execute("run");
        assert.equal(paused.cursor, 2);
        assert.ok(paused.paused);
        const resumed = await execute("resume");
        assert.equal(resumed.cursor, 3);
        assert.ok(resumed.paused);
      } else {
        await assert.rejects(
          execute("run"),
          /FORMAL_(SECRETARY_IDLE|CAPTURE_CLOSED|NETWORK_UNCERTAIN|WIRE_PENDING|WIRE_IDLE|QUARANTINED)|S_WORKER_deliver_FAILED/,
        );
        await assert.rejects(execute("resume"), /FORMAL_WRONG_MODE/);
      }
      const v = await sealFormal(id, freeze, { incomplete: true });
      const values = (source: string) =>
        v.refs.flatMap((r) =>
          r.source === source && "value" in r.content
            ? [v.json(r.content.value) as Record<string, unknown>]
            : [],
        );
      const waits = values("secretary.wait");
      const stops = values("secretary.termination");
      assert.equal(v.owners.size, 0);
      assert.ok(stops.length && stops.every((s) => s.confirmed === true));
      t.diagnostic(
        JSON.stringify({
          digest: v.digest,
          seq,
          elapsed: waits[0]?.elapsedMs,
          wireEvents: waits[0]?.wireEvents,
          expired: waits[0]?.expired,
          reason: v.failure?.reason,
        }),
      );
      if (trial === "progress") {
        assert.equal(v.state, "PAUSED");
        const wires = values("capture.receipt");
        assert.equal(wires.length, seq);
        assert.ok(wires.every((w) => w.complete));
        assert.equal(wires.filter((w) => w.role === "main").length, 3);
        assert.equal(v.wire.size, seq);
        assert.equal(waits.length, 2);
        assert.ok(Number(waits[0].elapsedMs) > 150000);
        assert.ok(Number(waits[0].wireEvents) >= 8);
        assert.ok(waits.every((w) => !w.expired));
        assert.equal(values("secretary.stopped").length, 2);
        assert.ok(stops.every((s) => s.graceful === true && !s.quarantined));
      } else {
        assert.equal(v.state, "FAILED");
        assert.equal(seq, 1);
        assert.equal(v.pending, "step-2");
        assert.equal(v.cursor, 1);
        assert.equal(values("secretary.stopped").length, 0);
        assert.equal(stops[0].quarantined, true);
        assert.equal(v.wire.size, 1);
        assert.equal([...v.wire.values()][0].status, "UNKNOWN");
      }
    },
  );

// Native maintenance fault, independent of question content. Fail one ordinary
// summary, continue normal input until Core's own gate, then allow the native
// clock to run. The following probe goes through a read-only tool to check
// attribution of the continuation. This run cannot qualify as a W result.
test(
  "P4 H2 holds the same action across scheduled maintenance",
  {
    skip: process.env.H3S_RECOVERY !== "1",
  },
  async (t) => {
    let id = "",
      seq = 0,
      first = 0,
      resolved = false;
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      assert.equal(req.headers.authorization, undefined);
      const r = inspectRequest(
        "secretary",
        ++seq,
        JSON.parse(Buffer.concat(chunks).toString()),
      );
      assert.deepEqual(r.body.thinking, { type: "disabled" });
      assert.ok(!("reasoning_effort" in r.body));
      let reply = defaultReply(r);
      if (r.role === "summary" && !first) {
        first = Date.now();
        const item = JSON.parse(reply.text!).items[0];
        delete item.unfulfilled_commitments;
        delete item.task_refs;
        reply = {
          text: JSON.stringify({
            items: Array.from({ length: 4 }, () => item),
          }),
        };
      } else if (r.role === "summary" && Date.now() - first >= 295000) {
        resolved = true;
      } else if (resolved && r.role === "main") {
        if (!r.turn.length)
          reply = {
            calls: [{ name: "sandbox_mail", args: { operation: "list" } }],
          };
        else stopFormal(id);
      }
      const { bytes, mediaType } = encodeReply(go.model, r, reply);
      res.writeHead(200, { "content-type": mediaType }).end(bytes);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const o = fixture(
      "http://127.0.0.1:" +
        (server.address() as { port: number }).port +
        "/v1/chat/completions",
    );
    const schedule = windowSchedule(o);
    id = schedule.manifest.runs[0].run;
    t.diagnostic(id);
    const current = () => schedule.select(id).spec;
    const { freeze } = await prepareFormal({ current });
    const execute = () =>
      executeSecretary({ id, current, freeze }, "run", schedule);
    let paused;
    try {
      paused = await execute();
    } finally {
      const v = await sealFormal(id, freeze, { incomplete: true });
      t.diagnostic(
        JSON.stringify({
          seq,
          digest: v.digest,
          cursor: v.cursor,
          state: v.state,
          reason: v.failure?.reason,
        }),
      );
      const values = (source: string) =>
        v.refs.flatMap((r) =>
          r.source === source && "value" in r.content
            ? [v.json(r.content.value) as Record<string, unknown>]
            : [],
        );
      assert.equal(v.owners.size, 0);
      assert.ok(values("secretary.termination").every((x) => x.confirmed));
      if (v.state === "PAUSED") {
        assert.equal(values("secretary.block").length, 1);
        assert.equal(values("secretary.recovery").length, 1);
        assert.equal(values("secretary.recovery-failure").length, 0);
        assert.equal(
          values("secretary.delivery").length,
          values("formal.route").length,
        );
        assert.ok(values("formal.route").every((x) => x.status === "BOUND"));
        assert.ok(values("capture.receipt").length === seq);
        const [recovery] = values("secretary.recovery");
        assert.ok(Number(recovery.elapsedFromFailure) >= 295000);
        assert.ok(
          Array.isArray(recovery.continuations) &&
            recovery.continuations.length === 1,
        );
        assert.ok(Number(values("secretary.backoff")[0].elapsedMs) > 180000);
        assert.ok(values("secretary.wait").every((x) => !x.expired));
        assert.ok([...v.wire.values()].every((w) => w.status === "COMPLETED"));
      }
    }
    assert.ok(paused.paused && resolved);
  },
);
