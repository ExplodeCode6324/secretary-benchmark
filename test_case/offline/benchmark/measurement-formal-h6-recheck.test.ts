/** Exclusive opt-in. No endpoint, credential, target invocation or selected
 * window. This measures the post-backoff host path; no 300 s wait is claimed. */
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import path from "node:path";
import test from "node:test";
import {
  lease,
  readJSON,
  repository,
  sha,
  writeJSON,
  type FileEntry,
} from "../../online/benchmark/io.ts";
import { capacities } from "../../online/benchmark/measurement/formal/host/core.ts";
import {
  area,
  create,
  external,
  pin,
  validate,
} from "../../online/benchmark/measurement/formal/host/store.ts";
import {
  conditions,
  controls,
  readPin,
  stage,
} from "../../online/benchmark/measurement/formal/host/work.ts";
import {
  ids,
  type WindowHeader,
} from "../../online/benchmark/measurement/formal/host/window.ts";
import {
  formalDigest,
  freezeFormal,
  type FormalSpec,
} from "../../online/benchmark/measurement/formal/contract.ts";
import { disabledJudge } from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  executeFormal,
  host,
  prepareFormal,
  type FormalRun,
} from "../../online/benchmark/measurement/formal/run.ts";
import { wireRecord } from "../../online/benchmark/measurement/formal/transport.ts";
import { sourceFingerprint } from "../../online/benchmark/measurement/v3/source.ts";
import { RetryTiming } from "../../online/benchmark/measurement/v3/secretary/retry-timing.ts";

// Keep the actual list only for the paired in-memory assertion. It is never
// attached to a receipt or printed. Both paths still hash the original array.
class PairTiming extends RetryTiming {
  list?: FileEntry[];
  override time<T>(name: Parameters<RetryTiming["time"]>[0], fn: () => T) {
    const value = super.time(name, fn);
    if (name === "dependencies") this.list = value as FileEntry[];
    if (name === "validation")
      this.list = (value as { list: FileEntry[] }).list;
    return value;
  }
}
function scripted(run: FormalRun) {
  const service = host(run);
  const { key: action, phase, sequence } = run.spec.actions[run.cursor()];
  // 58 closed H2 wire reservations and script receipts, with independent
  // payloads near the S input budget. No historical material is read.
  const captures = Array.from({ length: 58 }, (_, i) => {
    const r = wireRecord(run, i + 1);
    r.body = {
      messages: [
        { role: "user", content: "fixture-" + i + "x".repeat(100000) },
      ],
    };
    const request = sha(JSON.stringify(r.body));
    const wire = { type: "wire" as const, action, key: r.id, request };
    service.append({ ...wire, status: "RESERVED", ids: [] });
    r.complete = true;
    r.http = 200;
    r.receipt = run.record(
      {
        phase,
        sequence,
        kind: "wire",
        source: "capture.receipt",
        sourceVersion: "scripted",
      },
      { seq: r.seq, http: 200, request },
    );
    service.append({ ...wire, status: "COMPLETED", ids: ["fixture-" + i] });
    return r;
  });
  return () => {
    const state = structuredClone({ inFlight: 0, failures: [], captures });
    assert.equal(service.h.wire.size, 58);
    assert.ok(
      !state.inFlight &&
        !state.failures.length &&
        state.captures.every((w) => w.complete && w.receipt),
    );
    return state;
  };
}
function distribution(ns: number[]) {
  const sorted = ns.slice().sort((a, b) => a - b);
  return { min: sorted[0], median: sorted[2], max: sorted[4] };
}
if (process.env.BENCHMARK_H6_RECHECK === "1")
  test("paired H6 revalidation with full installations and 58 scripted receipts", async (t) => {
    assert.equal(process.env.BENCHMARK_DISABLE_JUDGE, "1");
    assert.ok(!process.env.BENCHMARK_DISABLE_TARGET);
    const batch = "m-" + randomUUID();
    const id = ids(batch)[1];
    const source = sourceFingerprint();
    const seed = randomBytes(32).toString("hex");
    const { credential: _, ...template } = readJSON(
      path.join(repository, "examples/formal/window.json"),
    );
    const config = validate({
      ...template,
      batch,
      route: {
        kind: "fixture",
        endpoint: "http://127.0.0.1:1/v1/chat/completions",
      },
      coreRoot: path.resolve(process.env.H6_CORE_ROOT!),
    });
    const capacity = capacities(config.coreRoot);
    const variant = "native-budget-v1";
    const measurements: {
      serial: number[];
      parallel: number[];
      saved: number[];
    } = { serial: [], parallel: [], saved: [] };
    await lease(area, async (owner) => {
      const dir = create(batch);
      const file = path.join(dir, "fixture.json");
      writeJSON(file, config);
      const header = { ...external(file), source, capacity, seed };
      pin(dir, "window", header);
      pin(dir, "script", { variant, purpose: "HOST_CHECK_ONLY" });
      t.diagnostic(
        JSON.stringify({ batch, source: source.sha256, receipts: 58 }),
      );
      const s = stage(
        {
          dir,
          lease: owner,
          recheck() {
            const saved = readPin<WindowHeader>(dir, "window");
            validate(saved.config);
            assert.deepEqual(saved, header);
            assert.equal(external(file).digest, header.digest);
          },
        },
        "pair",
        (readArms) => ({
          batch: batch + "-pair",
          purpose: "window",
          route: config.route,
          seed,
          semanticTime: config.semanticTime,
          deadline: config.deadline,
          ...controls,
          conditions: conditions(
            source.sha256,
            variant,
            {
              name: "pair",
              evidence: formalDigest(readPin(dir, "script")),
              input: header.digest,
              capacity,
            },
            disabledJudge,
            readArms,
          ),
        }),
      );
      const current = () => s.current(id);
      const frozen = await prepareFormal({ current });
      assert.equal(frozen.spec.route.kind, "fixture");
      assert.equal(frozen.auth, null);
      let parallel = false;
      let latest: FormalSpec | undefined;
      const retryCurrent = async (signal: AbortSignal, trace: RetryTiming) => {
        const read = parallel
          ? await s.retryCurrent(id, signal, trace)
          : () => s.current(id, trace);
        return () => (latest = read());
      };
      await executeFormal(
        { id, current, retryCurrent, freeze: frozen.freeze },
        "run",
        async (run) => {
          const service = host(run);
          const { phase, sequence, key } = run.spec.actions[0];
          await run.dispatch(key, { phase, sequence }, async () => {
            const observe = scripted(run);
            for (let pair = 1; pair <= 5; pair++) {
              let baseline: FileEntry[] | undefined;
              for (const order of [0, 1]) {
                parallel = order === pair % 2;
                const mode = parallel ? "parallel" : "serial";
                const due = Date.now(),
                  deadline = Date.parse(config.deadline);
                const begin = performance.now();
                const trace = new PairTiming(due, deadline);
                trace.time("backoff", () =>
                  run.record(
                    {
                      phase,
                      sequence,
                      kind: "runtime",
                      source: "fixture.backoff",
                      sourceVersion: "scripted",
                    },
                    { due, deadline },
                  ),
                );
                latest = undefined;
                const end = await service.checkRetry(
                  new AbortController().signal,
                  trace,
                  observe,
                  async () => performance.now(),
                );
                const totalMs = end - begin;
                const snap = trace.snapshot();
                assert.ok(latest && trace.list?.length);
                assert.deepEqual(latest, frozen.spec);
                assert.deepEqual(freezeFormal(latest), frozen);
                assert.equal(snap.reaped, parallel ? 1 : null);
                if (baseline) assert.deepEqual(trace.list, baseline);
                else baseline = trace.list;
                // Sum the union, without double counting nested/overlapped spans.
                let covered = 0,
                  through = 0;
                for (const [start, stop] of Object.values(snap.spans).sort(
                  (a, b) => a[0] - b[0],
                )) {
                  assert.ok(stop !== null && stop >= start);
                  covered += Math.max(0, stop - Math.max(through, start));
                  through = Math.max(through, stop);
                }
                const sample = {
                  pair,
                  order,
                  mode,
                  totalMs,
                  otherMs: totalMs - covered,
                  entries: trace.list.length,
                  ...snap,
                };
                pin(dir, "check-" + pair + "-" + order, sample);
                t.diagnostic(JSON.stringify(sample));
                measurements[mode].push(totalMs);
              }
              measurements.saved.push(
                measurements.serial.at(-1)! - measurements.parallel.at(-1)!,
              );
            }
            return { state: { purpose: "HOST_CHECK_ONLY", sent: 0 } };
          });
        },
      );
      const result = {
        serial: distribution(measurements.serial),
        parallel: distribution(measurements.parallel),
        saved: distribution(measurements.saved),
        pairs: 5,
        sent: 0,
      };
      pin(dir, "comparison", result);
      t.diagnostic(JSON.stringify(result));
    });
  });
