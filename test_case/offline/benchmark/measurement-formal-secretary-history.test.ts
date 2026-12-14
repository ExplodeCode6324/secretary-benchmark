// Historical failure experiment only. No H2 dispatch or provider route. All
// response bytes come from the read-only old seal or a local counterfactual.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import {
  deploymentGuard,
  mkdir,
  repository,
  sha,
  writeJSON,
} from "../../online/benchmark/io.ts";
import * as pg from "../../online/benchmark/postgres.ts";
import {
  SandboxLedger,
  startSandboxToolServer,
  UNIFORM_SANDBOX_TOOLS,
  PAGED_RESOURCE_TOOL_V2,
} from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { secretaryBudgetEnv } from "../../online/benchmark/measurement/v3/config.ts";
import { verifySources } from "../../online/benchmark/measurement/v3/source.ts";
import {
  flattenContent,
  inspectRequest,
  encodeReply,
  defaultReply,
  type ScriptRequest,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import { mapRoute } from "../../online/benchmark/measurement/v3/grading/routes.ts";
import {
  launch,
  portNumber,
} from "../../online/benchmark/measurement/v3/secretary/sandbox.ts";
import {
  observeCore,
  ownerGet,
  type SourceRequest,
} from "../../online/benchmark/measurement/v3/secretary/observer.ts";
import { stopDomain } from "../../online/benchmark/measurement/v3/secretary/shutdown.ts";
import { checkSettings } from "../../online/benchmark/measurement/v3/secretary/budget.ts";
import { verifyFormal } from "../../online/benchmark/measurement/formal/journal.ts";
import type { Delivery } from "../../online/benchmark/measurement/v3/contract.ts";
import {
  eligibility,
  awaitRetry,
  verifyRetry,
} from "../../online/benchmark/measurement/v3/secretary/opportunity.ts";
import type {
  First,
  Retry,
} from "../../online/benchmark/measurement/v3/secretary/native.ts";

const history = process.env.ISSUE8_W02_ROOT;
const label = process.env.H3S_HISTORY;
const seal = "c7ececcee1c7c7b2f437ae70f600c846f415582ee7b6e8c5ca8eeaf04dbef8e5";
const run = "issue8-w-20261214-02-pair.window.W-secretary";

function replay(root: string) {
  deploymentGuard(repository, root);
  const v = verifyFormal(root + "/" + run, seal);
  assert.equal(v.cursor, 8);
  assert.equal(v.seal.result, "INCOMPLETE");
  const values = (source: string) =>
    v.refs.flatMap((r) =>
      r.source === source && "value" in r.content
        ? [v.json(r.content.value) as Record<string, any>]
        : [],
    );
  const receipts = values("capture.receipt");
  const deliveries = values("secretary.delivery").map(
    (r) => r.delivery as Delivery,
  );
  assert.equal(deliveries.length, 8);
  assert.equal(receipts.length, 30);
  const packet = (r: ScriptRequest, step: number) => {
    const old = receipts[r.seq - 1];
    const prior = inspectRequest(
      "secretary",
      r.seq,
      v.json(old.request.content.value) as ScriptRequest["body"],
    );
    assert.deepEqual(
      [step, r.role, r.body.max_tokens],
      [old.request.sequence, old.role, old.maxTokens],
      "W02_ORDER_" + r.seq,
    );
    const raw = v.load(old.response.content.value);
    const pieces = raw
      .toString()
      .split("\n")
      .filter((l) => l.startsWith("data: {"))
      .map((l) => JSON.parse(l.slice(6)));
    const text = pieces.map((p) => p.choices[0]?.delta?.content ?? "").join("");
    const encode = (data: string) => {
      // Preserve the original full stream, finish shape and counters even
      // when this fresh session has assigned different UUIDs.
      let replaced = false;
      return Buffer.from(
        raw
          .toString()
          .split("\n")
          .map((line) => {
            if (!line.startsWith("data: {")) return line;
            const event = JSON.parse(line.slice(6));
            const delta = event.choices[0]?.delta;
            if (delta?.content) {
              delta.content = replaced ? "" : data;
              replaced = true;
            }
            return "data: " + JSON.stringify(event);
          })
          .join("\n"),
      );
    };
    if (r.role === "summary") {
      const o = JSON.parse(prior.lastUser),
        n = JSON.parse(r.lastUser);
      assert.deepEqual(
        [n.chunk, n.total, n.previous_items.length],
        [o.chunk, o.total, o.previous_items.length],
        "W02_SEGMENT_" + r.seq,
      );
      const summary = JSON.parse(text);
      if (r.seq === 28) {
        assert.equal(summary.items.length, 4);
        assert.ok(
          summary.items.every(
            (i: object) =>
              !("unfulfilled_commitments" in i) && !("task_refs" in i),
          ),
        );
      }
      // Match only the visible prior items by unique content, independent of UUID order.
      let mapped = text;
      for (const item of o.previous_items) {
        const match = n.previous_items.filter(
          (i: any) => i.summary === item.summary,
        );
        assert.equal(match.length, 1, "W02_ITEM_BINDING");
        mapped = mapped.replaceAll(item.item_id, match[0].item_id);
      }
      for (const item of summary.items) {
        for (const citation of item.constraint_sources ?? []) {
          const prev = o.source_authority.find(
            (a: any) => a.ref.id === citation.source_ref,
          );
          assert.ok(prev, "W02_PREVIOUS_AUTHORITY");
          const matches = n.source_authority.filter(
            (a: any) => a.kind === prev.kind && a.text_hash === prev.text_hash,
          );
          assert.equal(matches.length, 1, "W02_CURRENT_AUTHORITY");
          mapped = mapped.replaceAll(prev.ref.id, matches[0].ref.id);
        }
      }
      return encode(mapped);
    }
    if (r.role === "alignment") return encode(defaultReply(r).text!);
    if (r.seq === 29) {
      assert.equal(text, "");
      assert.equal(old.finish, "length");
      assert.equal(old.usage.completion_tokens_details.reasoning_tokens, 8192);
      assert.equal(old.usage.completion_tokens, 8192);
    }
    if (old.assistantToolCalls.some((x: any) => x.name === "memory_update")) {
      // Rebind source and target identifiers to their fresh-domain counterparts.
      const ids = (q: ScriptRequest) => {
        const u = q.messages
          .filter((m) => m.role === "user")
          .map((m) => flattenContent(m.content))
          .join("\n");
        const re = /[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/g;
        const current = u
          .match(/Current Master source event IDs: (\[[^\]]+\])/)?.[1]
          .match(re);
        assert.ok(current && current.length === 1, "W02_MASTER_SOURCE");
        return [...u.matchAll(/"item_id":"([\da-f-]{36})"/g)]
          .map((m) => m[1])
          .concat(current);
      };
      const before = ids(prior),
        after = ids(r);
      assert.equal(before.length, after.length, "W02_SOURCE_IDENTITIES");
      const resolve = (id: string) => {
        const index = before.indexOf(id);
        assert.ok(
          index >= 0 && before.lastIndexOf(id) === index && after[index],
        );
        return after[index];
      };
      assert.equal(r.lastUser, prior.lastUser);
      const calls = old.assistantToolCalls.map((c: any) => {
        assert.equal(c.name, "memory_update");
        const args = c.parsedArguments;
        return {
          id: c.id,
          name: c.name,
          args: {
            ...args,
            target_id: resolve(args.target_id),
            source_event_ids: args.source_event_ids.map(resolve),
          },
        };
      });
      return encodeReply(old.requestedModel, r, { calls, usage: old.usage })
        .bytes;
    }
    return raw;
  };
  return {
    packet,
    deliveries,
    order: receipts.map((x) => [x.request.sequence, x.role]),
  };
}

test(
  "W02 historical shape with one native recovery opportunity",
  { skip: !history || !label },
  async (t) => {
    assert.ok(
      ["stop", "recover", "fail", "fresh", "timer", "timerFail"].includes(
        label!,
      ),
    );
    assert.equal(process.env.BENCHMARK_DISABLE_JUDGE, "1");
    assert.ok(!process.env.BENCHMARK_DISABLE_TARGET);
    const parent = repository + "/.local/benchmark/p4-history";
    deploymentGuard(repository, parent);
    const sources = verifySources();
    const { packet, deliveries: oldDeliveries, order } = replay(history!);
    const timer = label === "timer" || label === "timerFail";
    const fresh = label === "fresh" || timer;
    const window = timer
      ? verifyFormal(
          repository +
            "/.local/benchmark/formal-v1/h3s-fixture-bc5e27dfa4.window.W-secretary",
          "56e3039c845774c9d438d2a9a0cba39fec012d5d77585bf906054e0c9463cab1",
        )
      : undefined;
    const deliveries = window
      ? window.refs
          .flatMap((r) =>
            r.source === "secretary.delivery" && "value" in r.content
              ? [
                  (window.json(r.content.value) as { delivery: Delivery })
                    .delivery,
                ]
              : [],
          )
          .slice(0, 12)
      : oldDeliveries;
    const permanent = label === "timerFail";
    let failedSummary = false;
    const observed: [number, string][] = [];
    mkdir(parent);
    const dir = fs.mkdtempSync(parent + "/" + label + "-"),
      home = dir + "/home";
    const save = (key: string, o: unknown) =>
      writeJSON(dir + "/" + key + ".json", o);
    mkdir(home);
    const control = randomUUID(),
      token = randomUUID(),
      domain = sha(randomUUID()),
      denied = dir + "/denied";
    fs.writeFileSync(home + "/control", control, { mode: 0o600, flag: "wx" });
    fs.writeFileSync(denied, randomUUID(), { mode: 0o600, flag: "wx" });
    const ledger = new SandboxLedger(
      [],
      () => {
        throw Error("W02_UNPLANNED_WRITE");
      },
      undefined,
      domain,
      "resource-pages-v2",
    );
    const profile = pairProfile("secretary", fresh ? 128000 : 100000);
    save("case", {
      sources,
      domain,
      seal,
      label,
      profile,
      window: window?.digest ?? null,
    });
    let seq = 0,
      step = 1,
      failed: unknown;
    let failedAt = 0,
      alignmentDue = 0;
    const server = http.createServer(async (req, res) => {
      try {
        assert.equal(req.headers.authorization, "Bearer " + token);
        assert.equal(req.url, "/v1/chat/completions");
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const r = inspectRequest(
          "secretary",
          ++seq,
          JSON.parse(Buffer.concat(chunks).toString()),
        );
        const row = {
          step,
          seq,
          role: r.role,
          at: Date.now(),
          request: sha(JSON.stringify(r.body)),
        };
        save("request-" + seq, row);
        assert.ok(!failed);
        observed.push([step, r.role]);
        if (fresh) {
          assert.deepEqual(r.body.thinking, { type: "disabled" });
          assert.ok(!("reasoning_effort" in r.body));
        }
        let ordinary = fresh ? defaultReply(r) : undefined;
        if (timer && r.role === "summary" && (!failedSummary || permanent)) {
          failedSummary = true;
          const item = JSON.parse(ordinary!.text!).items[0];
          delete item.unfulfilled_commitments;
          delete item.task_refs;
          ordinary = {
            text: JSON.stringify({
              items: Array.from({ length: 4 }, () => item),
            }),
          };
        }
        const historical = !fresh && seq <= 30;
        const response = historical
          ? packet(r, step)
          : encodeReply(
              profile.roles[0].model,
              r,
              label === "fail" && r.role === "summary"
                ? { text: '{"items":[{}]}' }
                : (ordinary ?? defaultReply(r)),
            ).bytes;
        // Allow a real alignment period before #30 and the original interval
        // from failure to the blocked delivery. The clock is never substituted.
        if (!fresh && seq === 22) await wait(42000);
        if (!fresh && seq === 27)
          await wait(Math.max(0, alignmentDue + 2000 - Date.now()));
        if (!fresh && seq === 28) failedAt = Date.now();
        if (!fresh && seq === 29) await wait(80000);
        if (!fresh && seq === 30)
          await wait(Math.max(0, failedAt + 92000 - Date.now()));
        save("response-" + seq, {
          ...row,
          ended: Date.now(),
          historical,
          response: sha(response),
        });
        res
          .writeHead(200, { "content-type": "text/event-stream" })
          .end(response);
      } catch (e) {
        failed ??= e;
        res.writeHead(400).end();
      }
    });
    let worker: ReturnType<typeof launch> | undefined;
    let tools: Awaited<ReturnType<typeof startSandboxToolServer>> | undefined;
    const db = await pg.newDatabase(dir + "/pg");
    t.diagnostic(dir.split("/").at(-1)!);
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const port = (server.address() as { port: number }).port;
      pg.initializeDatabase(db);
      pg.startDatabase(db);
      await pg.createDatabase(db);
      await pg.verifyDatabase(db);
      tools = await startSandboxToolServer(ledger);
      const service = await portNumber();
      worker = launch(
        home,
        1,
        service,
        [db.port, port, tools.port],
        new AbortController().signal,
      );
      const call = (name: string, data: unknown) =>
        worker!.call(name, data, AbortSignal.timeout(180000));
      const start = await call("start", {
        driver: timer ? "timer" : "settle",
        control,
        denied,
        deniedPort: await portNumber(),
        profile,
        env: secretaryBudgetEnv(profile),
        dsn: pg.coreDSN(db),
        port: service,
        endpoint: "http://127.0.0.1:" + port + "/v1",
        token,
        tools: [...UNIFORM_SANDBOX_TOOLS, PAGED_RESOURCE_TOOL_V2],
        bridge: { baseUrl: tools.baseUrl, token: tools.token },
      });
      const { endpoint } = start;
      assert.equal(start.timer, timer);
      const untilIdle = async (retry = false) => {
        let previous = -1;
        const deadline = Date.now() + 45000;
        while (Date.now() < deadline) {
          const current = await call("activity", {});
          if (
            current.sequence === previous &&
            (current.quiet ||
              (current.state === "CAPACITY_BLOCKED" && (!retry || permanent)))
          )
            return;
          previous = current.sequence;
          await wait(460);
        }
        throw Error("TIMER_OBSERVATION_TIMEOUT");
      };
      const requests: SourceRequest[] = [];
      const observe = () =>
        observeCore(ownerGet(endpoint), {
          owner: endpoint.data_domain_id,
          instance: endpoint.instance_id,
          requests,
        });
      let snapshot = await observe();
      alignmentDue = Date.parse(
        snapshot.core.alignment[0].schedule.next_due_at!,
      );
      assert.ok(Number.isFinite(alignmentDue));
      checkSettings(profile, start.budgets, snapshot.core.overview);
      for (const d of deliveries) {
        step++;
        ledger.onInputDelivered(d.id, d.sequence);
        const route = mapRoute("secretary", d);
        const ack = await call("deliver", {
          request: randomUUID(),
          producer: route.producer,
          text: route.text,
          route: d.route,
          kind: d.kind,
        });
        if (timer) await untilIdle();
        if (failed) throw failed;
        assert.equal(ack.channel, route.channel);
        requests.push({ ...ack, source: d.id, sequence: d.sequence });
        snapshot = await observe();
        save("frame-" + step, snapshot);
        const progress = (await call("blocked", {})) as First;
        if (progress.jobs.length) {
          save("pending-" + step, progress);
          if (!timer && step < 7) throw Error("EARLY_SUMMARY_FAILURE");
        }
        if (timer && progress.state === "CAPACITY_BLOCKED") break;
      }
      if (fresh && !timer) {
        const divergent = observed.findIndex(
          ([step, role], i) => order[i]?.[0] !== step || order[i]?.[1] !== role,
        );
        assert.ok(divergent >= 0);
        const calls = snapshot.core.calls;
        assert.equal(calls.length, seq);
        const assembly = await call("assembly", {
          ...snapshot.cursor,
          ids: calls.map((c) => c.id),
        });
        save("fresh", { observed, order, divergent: divergent + 1, assembly });
        assert.ok(
          calls.every(
            (c) =>
              c.budget?.generation_policy?.requested_reasoning === "off" &&
              c.budget.estimated_tokens < c.budget.usable_input_tokens,
          ),
        );
        assert.equal(snapshot.identity.state, "IDLE");
        return;
      }
      const { at, ...first } = (await call("blocked", {})) as First & {
        at: number;
      };
      save("blocked", { at, first, step, seq, requests });
      assert.equal(first.state, "CAPACITY_BLOCKED");
      assert.equal(first.block?.payload.sent, false);
      assert.equal(first.jobs.length, 1);
      assert.match(
        first.jobs[0].validation_errors.join(" "),
        /INVALID_WorkItem/,
      );
      if (timer) {
        const opportunity = eligibility(first, snapshot, requests.at(-1)!);
        save("opportunity", opportunity);
        const begin = performance.now();
        const before = await call("blocked", {});
        assert.ok(opportunity.due - before.at > 180000);
        await wait(opportunity.due - before.at - 1200);
        const prior = await call("blocked", {});
        save("pre-due", prior);
        assert.ok(prior.at < opportunity.due);
        assert.equal(prior.state, "CAPACITY_BLOCKED");
        assert.deepEqual(prior.jobs, first.jobs);
        assert.deepEqual(prior.backlog, first.backlog);
        assert.deepEqual(prior.block, first.block);
        const waited = await awaitRetry(
          opportunity.due,
          Date.parse("2099-01-01"),
          new AbortController().signal,
        );
        save("wait", {
          ...waited,
          elapsedFromObservation: performance.now() - begin,
        });
        await untilIdle(true);
        const result = (await call("timer-result", { first })) as Retry;
        save("result", result);
        const final = await observe();
        save("final", final);
        const verify = () =>
          verifyRetry(first, snapshot, requests.at(-1)!, result, final);
        if (!permanent) save("recovery", verify());
        else {
          assert.throws(verify, /S_NATIVE_STILL_BLOCKED/);
          assert.equal(result.job.state, "FAILED");
          assert.equal(result.after.state, "CAPACITY_BLOCKED");
        }
        if (failed) throw failed;
        return;
      }
      assert.deepEqual([step, seq], [9, 30]);
      assert.equal(
        first.block?.payload.request_budget?.estimated_tokens,
        104637,
      );
      assert.equal(
        first.block?.payload.request_budget?.usable_input_tokens,
        82712,
      );
      assert.equal(first.backlog.length, 1);
      assert.equal(first.backlog[0].state, "CLAIMED");
      assert.equal(snapshot.core.calls[28].stop_reason, "length");
      assert.equal(snapshot.core.calls[29].role, "alignment");
      assert.equal(snapshot.core.calls[29].stop_reason, "stop");
      const due = Date.parse(first.jobs[0].next_attempt_at!);
      const waitMs = due - at;
      assert.ok(waitMs > 180000 && waitMs <= 212000);
      const opportunity = eligibility(first, snapshot, requests.at(-1)!);
      save("opportunity", opportunity);
      assert.deepEqual([opportunity.prefix, opportunity.upper], [179, 209]);
      if (label === "stop") return;
      const deadline = Date.parse("2099-01-01");
      const waited = await awaitRetry(
        due,
        deadline,
        new AbortController().signal,
      );
      save("wait", waited);
      const result = (await call("retry", { first, deadline })) as Retry;
      save("result", result);
      const final = await observe();
      save("final", final);
      const verify = () =>
        verifyRetry(first, snapshot, requests.at(-1)!, result, final);
      if (label === "recover") save("recovery", verify());
      else assert.throws(verify, /S_NATIVE_STILL_BLOCKED/);
      if (failed) throw failed;
      assert.equal(
        result.job.state,
        label === "recover" ? "COMMITTED" : "FAILED",
      );
      assert.equal(
        result.after.state,
        label === "recover" ? "IDLE" : "CAPACITY_BLOCKED",
      );
    } finally {
      server.closeAllConnections();
      server.close();
      const stopped = await stopDomain(
        worker,
        tools ? () => tools!.close() : undefined,
        db.systemID ? () => pg.stopDatabase(db) : undefined,
      );
      save("stopped", stopped);
      assert.ok(stopped.confirmed && !pg.pgRunning(db));
      t.diagnostic(JSON.stringify({ seq, step, confirmed: stopped.confirmed }));
    }
  },
);
