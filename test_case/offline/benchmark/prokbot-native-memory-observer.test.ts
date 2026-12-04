import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assertNativeMemoryObservation } from "../../online/benchmark/prokbot/maintenance-receipt.ts";
import { prokBotMemoryObserverSourceDigests, ProkBotRuntimeSession } from "../../online/benchmark/prokbot/runtime.ts";

const moduleURL = new URL("../../online/benchmark/prokbot/native-memory-observer.mjs", import.meta.url);
const sentinel = new Error("original callback error");

// Minimal control flow, not copied vendor source. Reports are produced only by the service.
class Synthesis {
  lastPromise: Promise<string> | undefined;
  lastReport: any;
  finishCalls = 0;
  mode = "empty";
  wait: Promise<void> = Promise.resolve();
  options = { report: (_r: any) => "forwarded-result" };
  start() { return this.runAgent("bot"); }
  runAgent(bot: string) {
    this.lastPromise = (async () => {
      await this.wait;
      if (this.mode === "disposed" || this.mode === "no-target") return "no-work";
      if (this.mode === "drop") this.recordTurn();
      if (this.mode !== "stale") this.finish({ agentId: bot, evidence: this.mode === "early" ? [] : [{ id: `source-${bot}` }] });
      const outcome = ["empty", "early", "drop"].includes(this.mode) ? "no-work" : this.mode;
      this.report(outcome);
      return outcome;
    })();
    return this.lastPromise;
  }
  finish(_args: any) { this.finishCalls++; if (this.mode === "finish-throws") throw sentinel; return "finish-result"; }
  report(outcome: string) {
    this.lastReport = { outcome, evidenceCount: this.mode === "early" ? 0 : 1, inputMemoryCount: 2, changeCount: 0, durationMs: 3 };
    return this.options.report(this.lastReport);
  }
  recordTurn() { this.report("dropped"); }
}

async function fixture(t: any) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "native-observer-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const observer = await import(`${moduleURL.href}?test=${randomUUID()}`);
  const service = { synthesisService: null as Synthesis | null };
  observer.attachNativeMemoryObserver(service, { directory: dir, wrapperPath: fileURLToPath(moduleURL) });
  const read = () => {
    const value = observer.readNativeMemoryObservation(dir);
    assertNativeMemoryObservation(value);
    return value;
  };
  return { dir, observer, service, read };
}

test("empty completion observes assignment before synchronous start and preserves exact promise/report/result", async (t) => {
  const f = await fixture(t);
  assert.equal(f.read().readiness.currentService, "absent");
  const native = new Synthesis();
  let forwarded: any, callbackThis: any;
  native.options.report = function (r) { forwarded = r; callbackThis = this; return "original-result"; };
  f.service.synthesisService = native;
  assert.equal(f.service.synthesisService, native);
  assert.equal(Object.keys(f.service).includes("synthesisService"), true);
  const result = native.start();
  assert.equal(result, native.lastPromise);
  assert.equal(await result, "no-work");
  assert.equal(forwarded, native.lastReport);
  assert.equal(callbackThis, native.options);
  const o = f.read();
  assert.equal(o.readiness.currentService, "observed");
  assert.equal(o.readiness.serviceGeneration, 1);
  assert.equal(o.pidAlive, true);
  assert.equal(o.writeErrors, 0);
  assert.equal(o.records.length, 1);
  assert.deepEqual({ ...o.records[0], bootId: "boot", reportedAt: "time" }, {
    kind: "report", ordinal: 1, bootId: "boot", generation: 1, binding: "invocation", invocation: 1, bot: "bot",
    evidenceIds: ["source-bot"], finishObserved: true, finishCount: 1, outcome: "no-work", evidenceCount: 1,
    inputMemoryCount: 2, changeCount: 0, durationMs: 3, reportedAt: "time", forwarded: true,
  });
  assert.equal("invocations" in o, false);
  assert.equal(native.report("dropped"), "original-result");
  assert.equal(f.read().records[1].binding, "unbound");
});

test("disposal and no-target return without report remain absent, including rejected promise and sync throw", async (t) => {
  const f = await fixture(t);
  for (const mode of ["disposed", "no-target"]) {
    const native = new Synthesis(); native.mode = mode; f.service.synthesisService = native;
    assert.equal(await native.runAgent("bot"), "no-work");
  }
  const native = new Synthesis();
  native.runAgent = function () { throw sentinel; };
  f.service.synthesisService = native;
  assert.throws(() => native.runAgent("bot"), (e) => e === sentinel);
  const rejected = Promise.reject(sentinel);
  void rejected.catch(() => {});
  const other = new Synthesis(); other.runAgent = () => rejected;
  f.service.synthesisService = other;
  assert.equal(other.runAgent("bot"), rejected);
  await assert.rejects(rejected, (e) => e === sentinel);
  assert.deepEqual(f.read().records, []);
});

test("native failure outcomes are bound; stale and early no-work cannot become current-event completion", async (t) => {
  const f = await fixture(t);
  for (const mode of ["failed", "invalid-output", "rejected", "stale", "early"]) {
    const native = new Synthesis(); native.mode = mode; f.service.synthesisService = native;
    await native.runAgent("bot");
  }
  const records = f.read().records;
  assert.deepEqual(records.map((r) => r.outcome), ["failed", "invalid-output", "rejected", "stale", "no-work"]);
  assert.deepEqual(records.slice(0, 3).map((r) => [r.binding, r.finishObserved, r.evidenceIds]),
    Array.from({ length: 3 }, () => ["invocation", true, ["source-bot"]]));
  assert.equal(records[3].finishObserved, false);
  assert.deepEqual(records[3].evidenceIds, []);
  assert.equal(records[4].evidenceCount, 0);
  assert.deepEqual(records[4].evidenceIds, []);
});

test("interleaved generations and Bots bind their own finish; inherited recordTurn dropped report is unbound", async (t) => {
  const f = await fixture(t);
  let release!: () => void;
  const slow = new Synthesis(); slow.wait = new Promise<void>((r) => { release = r; });
  f.service.synthesisService = slow;
  const first = slow.runAgent("slow");
  f.service.synthesisService = null;
  assert.equal(f.read().readiness.currentService, "absent");
  const fast = new Synthesis(); fast.mode = "drop"; f.service.synthesisService = fast;
  await fast.runAgent("fast"); release(); await first;
  const records = f.read().records;
  assert.deepEqual(records.map((r) => [r.ordinal, r.generation, r.invocation, r.bot, r.binding, r.evidenceIds]), [
    [1, 2, null, null, "unbound", []],
    [2, 2, 2, "fast", "invocation", ["source-fast"]],
    [3, 1, 1, "slow", "invocation", ["source-slow"]],
  ]);
});

test("original finish/report throws survive; no thrown callback can certify successful completion", async (t) => {
  const f = await fixture(t);
  const finish = new Synthesis(); finish.mode = "finish-throws"; f.service.synthesisService = finish;
  await assert.rejects(finish.runAgent("bot"), (e) => e === sentinel);
  assert.deepEqual(f.read().records, []);
  const report = new Synthesis(); report.options.report = () => { throw sentinel; }; f.service.synthesisService = report;
  await assert.rejects(report.runAgent("bot"), (e) => e === sentinel);
  const r = f.read().records[0];
  assert.equal(r.outcome, "no-work"); assert.equal(r.forwarded, false); assert.equal(r.finishObserved, true);
  // Force append to fail too: observer bookkeeping must not replace the native error.
  const receipt = path.join(f.dir, `receipts-${f.read().bootId}.jsonl`);
  fs.renameSync(receipt, receipt + ".saved"); fs.mkdirSync(receipt);
  await assert.rejects(report.runAgent("bot"), (e) => e === sentinel);
  assert.ok(f.read().writeErrors > 0);
});

test("wrap preflight failure leaves native methods and assignment intact, readiness unobserved", async (t) => {
  const f = await fixture(t);
  const native = new Synthesis();
  Object.freeze(native.options);
  const original = native.runAgent;
  assert.doesNotThrow(() => { f.service.synthesisService = native; });
  assert.equal(native.runAgent, original);
  assert.equal(await native.runAgent("bot"), "no-work");
  assert.equal(f.read().readiness.currentService, "unobserved");
  assert.equal(f.read().records.length, 0);
  const missing = new Synthesis(); (missing as any).finish = null;
  assert.doesNotThrow(() => { f.service.synthesisService = missing; });
  assert.equal(f.read().readiness.currentService, "unobserved");
});

test("partial wrapping rollback and hostile bookkeeping never enter original native behavior", async (t) => {
  const f = await fixture(t);
  const target = new Synthesis(), original = target.runAgent;
  const proxy = new Proxy(target, { defineProperty(o, key, desc) {
    if (key === "finish") throw sentinel;
    return Reflect.defineProperty(o, key, desc);
  } });
  assert.doesNotThrow(() => { f.service.synthesisService = proxy; });
  assert.equal(target.runAgent, original);
  assert.equal(await proxy.runAgent("bot"), "no-work");
  assert.equal(f.read().readiness.currentService, "unobserved");
  const native = new Synthesis();
  native.runAgent = function (bot) {
    this.finish({ agentId: bot, get evidence() { throw sentinel; } });
    this.report("no-work");
    return Promise.resolve("no-work");
  };
  f.service.synthesisService = native;
  assert.equal(await native.runAgent("bot"), "no-work");
  assert.equal(f.read().records[0].finishObserved, false);
  assert.ok(f.read().writeErrors > 0);
});

test("reader import and repeated reads preserve marker and receipt bytes; partial tail only is tolerated", async (t) => {
  const f = await fixture(t);
  f.service.synthesisService = new Synthesis(); await f.service.synthesisService.start();
  const marker = path.join(f.dir, "current.json"), receipt = path.join(f.dir, `receipts-${f.read().bootId}.jsonl`);
  const beforeMarker = fs.readFileSync(marker), beforeReceipt = fs.readFileSync(receipt);
  const reader = path.join(f.dir, "reader.mjs");
  fs.writeFileSync(reader, `import { readNativeMemoryObservation } from ${JSON.stringify(moduleURL.href)};\nconsole.log(JSON.stringify(readNativeMemoryObservation(${JSON.stringify(f.dir)})));`);
  for (let i = 0; i < 2; i++) {
    const result = spawnSync(process.execPath, [reader], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).bootId, f.read().bootId);
    assert.deepEqual(fs.readFileSync(marker), beforeMarker);
    assert.deepEqual(fs.readFileSync(receipt), beforeReceipt);
  }
  fs.appendFileSync(receipt, '{"partial":');
  assert.equal(f.read().records.length, 1); assert.equal(f.read().readError, undefined);
  fs.appendFileSync(receipt, '\n');
  assert.ok(f.read().readError);
});

test("new Host attachment switches active boot without deleting past receipt evidence", async (t) => {
  const f = await fixture(t);
  f.service.synthesisService = new Synthesis(); await f.service.synthesisService.start();
  const before = f.read(), oldFile = path.join(f.dir, `receipts-${before.bootId}.jsonl`), bytes = fs.readFileSync(oldFile);
  const next = await import(`${moduleURL.href}?restart=${randomUUID()}`);
  next.attachNativeMemoryObserver({ synthesisService: new Synthesis() }, { directory: f.dir, wrapperPath: fileURLToPath(moduleURL) });
  const after = next.readNativeMemoryObservation(f.dir);
  assert.notEqual(before.bootId, after.bootId); assert.deepEqual(after.records, []);
  assert.equal(after.readiness.currentService, "observed"); assert.deepEqual(fs.readFileSync(oldFile), bytes);
});

test("observer source export hashes actual source, and runtime rejects nonboolean opt-in before VM contact", async () => {
  assert.match(prokBotMemoryObserverSourceDigests().observerSha256, /^[a-f0-9]{64}$/);
  const session = new ProkBotRuntimeSession({ mode: "guest-wrapper", guestWrapperPath: "/must-not-execute" });
  await assert.rejects(session.start({ observeMemoryCompletion: "yes" as any }), /PROKBOT_INVALID_MEMORY_OBSERVER_OPTION/);
});

test("structural validator rejects corrupt archived fields without performing completion classification", async (t) => {
  const f = await fixture(t); f.service.synthesisService = new Synthesis(); await f.service.synthesisService.start();
  const value = f.read();
  for (const mutate of [
    (o: any) => { o.records[0].forwarded = "true"; },
    (o: any) => { o.records[0].evidenceIds = [5]; },
    (o: any) => { o.digests.wrapper.sha256 = "wrong"; },
    (o: any) => { o.readiness.currentService = "ready"; },
  ]) {
    const changed = structuredClone(value); mutate(changed);
    assert.throws(() => assertNativeMemoryObservation(changed), /PROKBOT_MEMORY_OBSERVER_SHAPE:/);
  }
});

test("synchronous report during start and failed finish followed by native report are observed truthfully", async (t) => {
  const f = await fixture(t);
  const native = new Synthesis();
  native.runAgent = function (bot) {
    try { this.finish({ agentId: bot, evidence: [{ id: "sync-evidence" }] }); }
    catch { /* native control flow may report failure after a throwing finish */ }
    this.report(this.mode === "finish-throws" ? "failed" : "no-work");
    return this.lastPromise = Promise.resolve("unchanged-return");
  };
  f.service.synthesisService = native;
  const promise = native.start();
  assert.equal(f.read().records.length, 1, "report happened before start returned");
  assert.equal(promise, native.lastPromise);
  assert.equal(await promise, "unchanged-return");
  native.mode = "finish-throws";
  await native.start();
  const records = f.read().records;
  assert.deepEqual(records[0].evidenceIds, ["sync-evidence"]);
  assert.equal(records[1].finishObserved, false);
  assert.equal(records[1].finishCount, 1);
  assert.deepEqual(records[1].evidenceIds, []);
});

test("initial observer I/O failure and unsupported property leave native execution intact", async (t) => {
  const f = await fixture(t);
  const blocked = path.join(f.dir, "not-a-directory"); fs.writeFileSync(blocked, "file");
  const module = await import(`${moduleURL.href}?unwritable=${randomUUID()}`);
  const service = { synthesisService: null as Synthesis | null };
  assert.doesNotThrow(() => module.attachNativeMemoryObserver(service, { directory: blocked }));
  const native = new Synthesis(); service.synthesisService = native;
  assert.equal(await native.runAgent("bot"), "no-work");
  const unsupported = Object.freeze({ synthesisService: new Synthesis() });
  assert.doesNotThrow(() => f.observer.attachNativeMemoryObserver(unsupported, { directory: f.dir }));
  assert.equal(await unsupported.synthesisService.runAgent("bot"), "no-work");
  assert.equal(f.read().readiness.attached, false);
  assert.equal(f.read().readiness.currentService, "unobserved");
});

test("concurrent Bots on one synthesis instance cannot borrow another invocation's finish", async (t) => {
  const f = await fixture(t);
  const native = new Synthesis();
  let release!: () => void;
  const wait = new Promise<void>((r) => { release = r; });
  native.runAgent = async function (bot) {
    this.finish({ agentId: bot, evidence: [{ id: bot }] });
    if (bot === "first") await wait;
    this.report("no-work");
    return bot;
  };
  f.service.synthesisService = native;
  const first = native.runAgent("first"); await native.runAgent("second"); release(); await first;
  assert.deepEqual(f.read().records.map((r) => [r.bot, r.evidenceIds, r.invocation, r.generation]), [
    ["second", ["second"], 2, 1], ["first", ["first"], 1, 1],
  ]);
});
