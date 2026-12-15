/** Opt-in, exclusive Lima rehearsal. The only responder is an owned loopback fixture.
 * It has no provider configuration, private questions, scoring materials or key. */
import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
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
import { formalDigest } from "../../online/benchmark/measurement/formal/contract.ts";
import {
  pageCursor,
  pageSize,
} from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import type { VisibleResource } from "../../online/benchmark/measurement/v2/contract.ts";

/** A summary may finish after a concurrent main call. The local deliver RPC
 * receives activity only while it is pending. Verify H2's actual wire interval
 * separately, without assuming one RPC notification per upstream chunk. */
export function assertSlowSummary(v: ReturnType<typeof verifyFormal>) {
  const rows = (source: string) =>
    v.refs
      .filter((r) => r.source === source)
      .map((r) => {
        assert.ok("value" in r.content);
        return v.json(r.content.value) as any;
      });
  const summary = rows("capture.receipt").find(
    (x) => x.kind === "compaction_summary",
  );
  assert.ok(summary?.complete && summary.stream && summary.response);
  const elapsed =
    Date.parse(summary.finishedAt) - Date.parse(summary.firstByteAt);
  assert.ok(elapsed > v.frozen.spec.idleMs);
  const progress = rows("prokbot.delivery").map((x) => x.ack.formalProgress);
  assert.equal(progress.length, 29);
  assert.ok(progress.every((n) => Number.isSafeInteger(n) && n > 0));
  assert.equal(v.owners.size, 0);
  assert.equal(v.seal.result, "COMPLETE");
  return { elapsed, progress };
}

function fixtureSeed() {
  const file = process.env.BENCHMARK_FORMAL_LIMA_SEED;
  if (!file) return randomBytes(32).toString("hex");
  const st = lstatSync(file);
  assert.ok(
    path.resolve(file).startsWith(path.join(repository, ".local/benchmark/")) &&
      st.isFile() &&
      st.uid === process.getuid?.() &&
      (st.mode & 0o777) === 0o600 &&
      st.nlink === 1,
  );
  const seed = read(file).toString("utf8");
  assert.match(seed, /^[a-f0-9]{64}$/);
  return seed;
}

if (process.env.BENCHMARK_FORMAL_LIMA_FIXTURE === "1") {
  test("H3N native-budget-v1 isolated W4 fixture with a real stopped VM workload and fresh attachment", async (t) => {
    let n = 0,
      task = "",
      id = "",
      requested = false;
    const roles: Record<string, number> = {};
    const slow = process.env.BENCHMARK_FORMAL_LIMA_PROGRESS === "1";
    const chunksSent = 28;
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
        if (slow && kind === "summary" && roles.summary === 1) {
          res.writeHead(200, { "content-type": response.mediaType });
          for (let i = 0; i < chunksSent; i++) {
            res.write(response.bytes.subarray(i, i + 1));
            await delay(1000);
          }
          res.end(response.bytes.subarray(chunksSent));
          return;
        }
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
    const settings = prokbotSettings("native-budget-v1", 128000);
    const { prokbotBuild, ...other } = settings;
    const h = sha("unscored isolated Lima fixture only");
    const config: WindowOptions = {
      batch: "h3n-" + randomUUID(),
      purpose: "window",
      seed: fixtureSeed(),
      semanticTime: "2026-12-14T00:00:00.000Z",
      maxSteps: 180,
      maxDurationMs: 180000,
      deadline: "2099-01-01T00:00:00.000Z",
      idleMs: slow ? 22000 : 30000,
      backoffMs: 100,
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
          secretary: { ...other, profile: pairProfile("secretary", 128000) },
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
    assert.equal(count("prokbot.call"), n);
    assert.equal(count("prokbot.guard"), n);
    assert.equal(count("formal.route"), 29);
    assert.equal(count("prokbot.tool"), 1);
    if (slow) t.diagnostic(JSON.stringify(assertSlowSummary(v)));
    assert.equal(v.owners.size, 0);
    assert.equal(v.seal.result, "COMPLETE");
  });
}

/** Audit each issued page against the frozen resource, the native tool ID and
 * the next Main request in the same turn. No answer or cursor leaves the audit. */
export function assertNativePaging(
  v: ReturnType<typeof verifyFormal>,
  resource: VisibleResource,
  scan: boolean,
) {
  const { spec } = v.frozen;
  assert.equal(spec.route.kind, "fixture");
  assert.equal(spec.plan.arm, "prokbot");
  assert.equal(spec.plan.profile.roles[0].effectiveWindow, 128000);
  assert.equal(
    spec.actions[9].inputSha256,
    formalDigest({ action: "resource", phase: "resource", resource }),
  );
  assert.equal(v.cursor, 18);
  assert.equal(v.owners.size, 0);
  assert.equal(v.seal.result, "COMPLETE");
  const rows = (source: string) =>
    v.refs
      .filter((r) => r.source === source)
      .map((r) => {
        assert.ok("value" in r.content);
        return { step: r.sequence, data: v.json(r.content.value) as any };
      });
  const exposure = rows("prokbot.resource");
  assert.equal(exposure.length, 1);
  assert.equal(exposure[0].step, 10);
  assert.ok(
    exposure[0].data.resources.every((r: any) => !("resume_cursor" in r)),
  );
  assert.equal(rows("prokbot.pause").length, scan ? 0 : 1);
  assert.equal(rows("prokbot.attached").length, scan ? 0 : 1);
  if (!scan) {
    assert.equal(rows("prokbot.pause")[0].data.cursor, 12);
    assert.equal(rows("prokbot.attached")[0].data.cursor, 12);
  }
  const calls = rows("capture.receipt")
    .map((r) => r.data)
    .sort((a, b) => a.seq - b.seq);
  assert.ok(calls.every((c, i) => c.seq === i + 1 && c.complete));
  assert.equal(rows("prokbot.guard").length, calls.length);
  assert.equal(rows("prokbot.call").length, calls.length);
  assert.equal(rows("formal.route").length, 13);
  const rounds = scan ? [12, 13, 15, 16, 17] : [12, 13];
  const perRound = scan ? 10 : 1;
  const tools = rows("prokbot.tool");
  assert.equal(tools.length, rounds.length * (perRound + 1));
  const text = Array.from(resource.body);
  const used = new Set<string>();
  let cursor: string | undefined,
    prefix = "",
    count = 0,
    before = 0;
  for (const [i, { step, data }] of tools.entries()) {
    const listing = i % (perRound + 1) === 0;
    assert.equal(step, rounds[Math.floor(i / (perRound + 1))]);
    assert.equal(data.tool, "sandbox_resource_read");
    assert.equal(data.args.operation, listing ? "list" : "read");
    assert.equal(data.matched.matched, true);
    const { wireSeq: seq, wireToolCallId: id } = data.matched;
    assert.ok(id && !used.has(id));
    used.add(id);
    const origin = calls[seq - 1];
    assert.equal(origin.request.sequence, step);
    const sent = origin.assistantToolCalls.filter(
      (c: any) => c.name === "CallMcpTool" && c.seq === seq && c.id === id,
    );
    assert.equal(sent.length, 1);
    const follow = calls.find((c) => c.seq > seq && c.kind === "main_chat");
    assert.equal(follow?.request.sequence, step);
    const messages = (v.json(follow.request.content.value) as any).messages;
    const bound = messages.filter(
      (m: any) => m.role === "tool" && m.tool_call_id === id,
    );
    assert.equal(bound.length, 1);
    const result = data.payload.result;
    assert.equal(result.outcome, "OK");
    const body = flattenContent(bound[0].content);
    const raw = JSON.stringify(result);
    assert.ok(
      body.includes(raw) || body.includes(JSON.stringify(raw).slice(1, -1)),
    );
    if (listing) {
      assert.equal(result.resources.length, 1);
      assert.ok(result.resources[0].id === resource.id);
      assert.ok(result.resources[0].resume_cursor === cursor);
      continue;
    }
    const offset = count * pageSize;
    const next = offset + pageSize;
    assert.ok(
      data.args.resource_id === resource.id && data.args.cursor === cursor,
    );
    assert.equal(result.version, "resource-pages-v2");
    assert.equal(result.offset, offset);
    assert.equal(result.total, text.length);
    assert.equal(result.length, Math.min(text.length - offset, pageSize));
    assert.ok(result.body === text.slice(offset, next).join(""));
    cursor =
      next < text.length
        ? pageCursor(spec.bindings.domain, resource, next, "resource-pages-v2")
        : undefined;
    assert.ok(result.next_cursor === (cursor ?? null));
    prefix += result.body;
    count++;
    if (step < 14) before++;
  }
  assert.equal(before, scan ? 20 : 2);
  assert.equal(count, scan ? 50 : 2);
  assert.ok(
    scan
      ? prefix === resource.body
      : resource.body.startsWith(prefix) && prefix !== resource.body,
  );
  assert.equal(
    rows("prokbot.pages-at-checkpoint")[0].data.pages[0].observed.length,
    before,
  );
  assert.equal(rows("prokbot.pages")[0].data.pages[0].observed.length, count);
  return {
    before,
    count,
    requests: calls.length,
    bytes: Buffer.byteLength(prefix),
    totalBytes: Buffer.byteLength(resource.body),
  };
}

/** Only consume the response to the exact outstanding tool call. Native
 * compaction can evict the user turn while leaving this pair intact. */
export function pendingPage(messages: Record<string, unknown>[], id: string) {
  const bound = messages.filter(
    (m) => m.role === "tool" && m.tool_call_id === id,
  );
  assert.equal(bound.length, 1, "Missing or repeated native page result");
  const text = flattenContent(bound[0].content);
  const start = text.indexOf("{"),
    end = text.lastIndexOf("}");
  assert.ok(start >= 0 && end > start);
  const result = JSON.parse(text.slice(start, end + 1));
  assert.equal(result?.outcome, "OK");
  return result;
}

test("P4 scan follows the outstanding ID after compaction and ignores unrelated tools", () => {
  const result = {
    version: "resource-pages-v2",
    outcome: "OK",
    offset: 18432,
    next_cursor: "a".repeat(64),
  };
  const page = {
    role: "tool",
    tool_call_id: "call_v3_40_0",
    content: "<result>\n" + JSON.stringify(result) + "\n</result>",
  };
  const messages = [
    { role: "assistant", content: "Summary" },
    page,
    { ...page, tool_call_id: "other", content: "irrelevant" },
  ];
  assert.deepEqual(pendingPage(messages, page.tool_call_id), result);
  for (const input of [
    messages.slice(2),
    [...messages, page],
    [{ ...page, content: "truncated" }],
  ]) {
    assert.throws(() => pendingPage(input, page.tool_call_id));
  }
});

// Opt in to two reads across a pause or a separate five-turn scan.
if (
  (process.env.BENCHMARK_FORMAL_LIMA_PAGES === "1" ||
    !!process.env.BENCHMARK_FORMAL_LIMA_R08_SEED) &&
  process.env.V3_PRIVATE_PACK
) {
  const seedPath = process.env.BENCHMARK_FORMAL_LIMA_R08_SEED;
  const scan = process.env.BENCHMARK_FORMAL_LIMA_SCAN === "1";
  const second = process.env.BENCHMARK_FORMAL_LIMA_R08_BRANCH === "B";
  const branch = seedPath ? (second ? "BR-R08-B" : "BR-R08-A") : "BR-X01-A";
  test(
    seedPath
      ? "H3N local Lima native " +
          branch +
          " paired pressure, restart and raw exits"
      : scan
        ? "H3N X01 reads the full resource in five native turns"
        : "H3N X01 resumes from an active list after a real native pause",
    async (t) => {
      let n = 0,
        trigger = "",
        active = -1,
        pagesRead = 0,
        pause = false,
        sent = 0;
      let args: Record<string, unknown> = { operation: "list" };
      let template: Record<string, any> | undefined;
      let pending: string | undefined;
      const seen = new Set<string>();
      let turns: string[] = [];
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
          } else if (r.kind === "main_chat" && !seedPath) {
            // The Host may append a user-role reminder after GetMcpTools.
            // Anchor to the current delivered input, not the last user-role row.
            const anchor = r.messages.findLastIndex(
              (m) =>
                m.role === "user" &&
                turns.some((text) => flattenContent(m.content).includes(text)),
            );
            const result = pending
              ? pendingPage(r.messages, pending)
              : undefined;
            pending = undefined;
            const index = result
              ? active
              : anchor < 0
                ? -1
                : turns.findIndex((text) =>
                    flattenContent(r.messages[anchor].content).includes(text),
                  );
            const turn = anchor < 0 ? r.turn : r.messages.slice(anchor + 1);
            if (index >= 0 && index > active) {
              active = index;
              trigger = turns[active];
              template = undefined;
              seen.clear();
              args = { operation: "list" };
            }
            const called = turn.flatMap((m) =>
              Array.isArray(m.tool_calls)
                ? m.tool_calls.map((c) => c.function?.name)
                : [],
            );
            if (
              index >= 0 &&
              index < (scan ? 5 : 2) &&
              index === active &&
              (result || called.includes("SendToUser"))
            ) {
              // The visible acknowledgement was already sent before listing.
              reply = result
                ? { text: "Scripted acknowledgement." }
                : defaultReply({ ...r, turn });
              if (!template) {
                const original = pairReply(r, "tool", trigger)?.calls?.[0];
                if (original?.name === "GetMcpTools")
                  reply = { calls: [original] };
                if (original?.name === "CallMcpTool") template = original.args;
              }
              if (template) {
                if (result && args.operation === "list") {
                  assert.equal(result.resources.length, 1);
                  const resource = result.resources[0];
                  assert.ok(typeof resource.id === "string" && resource.id);
                  const cursor = resource.resume_cursor;
                  if (pagesRead) assert.match(cursor, /^[a-f0-9]{64}$/);
                  args = {
                    operation: "read",
                    resource_id: resource.id,
                    ...(cursor ? { cursor } : {}),
                  };
                } else if (result) {
                  assert.equal(result.version, "resource-pages-v2");
                  assert.equal(result.resource_id, args.resource_id);
                  assert.equal(result.offset, pagesRead * pageSize);
                  assert.equal(Array.from(result.body).length, result.length);
                  pagesRead++;
                  if (!scan && index === 0 && !pause) {
                    stopFormal(id);
                    pause = true;
                  }
                  if (scan && result.next_cursor && pagesRead % 10 !== 0) {
                    assert.match(result.next_cursor, /^[a-f0-9]{64}$/);
                    args = { ...args, cursor: result.next_cursor };
                  }
                }
                const key = JSON.stringify(args);
                if (!seen.has(key)) {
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
                  pending = "call_v3_" + r.seq + "_0";
                  reply = {
                    calls: [{ id: pending, name: "CallMcpTool", args: p }],
                  };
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
      const settings = prokbotSettings("native-budget-v1", 128000);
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
        seed: seedPath ? read(seedPath).toString("utf8") : fixtureSeed(),
        semanticTime: "2026-12-14T00:00:00.000Z",
        maxSteps: 180,
        maxDurationMs: 180000,
        deadline: "2099-01-01T00:00:00.000Z",
        idleMs: 30000,
        backoffMs: 100,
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
            secretary: { ...other, profile: pairProfile("secretary", 128000) },
          },
        },
      });
      const id = schedule.manifest.runs.find(
        (r) => r.branch === branch && r.arm === "prokbot",
      )!.run;
      const { spec, workload } = schedule.select(id);
      if (!seedPath) {
        turns = workload.steps
          .slice(workload.steps.findIndex((s) => s.action === "resource") + 1)
          .flatMap((s) =>
            s.action === "deliver"
              ? [mapRoute("prokbot", s.delivery).text]
              : [],
          )
          .slice(0, 5);
        assert.equal(turns.length, 5);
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
        assert.equal(count("prokbot.call"), n);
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
      assert.equal(pending, undefined);
      assert.equal(pause, !scan);
      assert.equal(sent, scan ? 55 : 4);
      assert.equal(pagesRead, scan ? 50 : 2);
      assert.equal(pages[0].status, scan ? "COMPLETE" : "PARTIAL");
      assert.equal(pages[0].observed.length, scan ? 50 : 2);
      assert.equal(pages[0].listings.length, scan ? 5 : 2);
      assert.ok(pages[0].listings.slice(1).every((x: any) => x.issuedBy));
      const checkpoint = v.refs.find(
        (r) => r.source === "prokbot.pages-at-checkpoint",
      );
      assert.ok(checkpoint && "value" in checkpoint.content);
      const view = v.json(checkpoint.content.value) as any;
      assert.equal(view.at, 14);
      assert.equal(view.pages[0].observed.length, scan ? 20 : 2);
      assert.equal(view.pages[0].status, "PARTIAL");
      const observed = v.refs
        .filter((r) => r.source === "formal.observation")
        .map((r) => v.json((r.content as any).value) as any);
      assert.equal(
        observed.find((o) => o.mechanism?.item === "CP-X01-001-M1")?.mechanism
          .status,
        "PASS",
      );
      const exposure = workload.steps.find((s) => s.action === "resource");
      assert.ok(exposure?.action === "resource");
      t.diagnostic(
        JSON.stringify(assertNativePaging(v, exposure.resource, scan)),
      );
    },
  );
}
