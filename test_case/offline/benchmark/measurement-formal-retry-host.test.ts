import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sha, read, writeJSON } from "../../online/benchmark/io.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { controls } from "../../online/benchmark/measurement/formal/host/work.ts";
import {
  disabledJudge,
  windowSchedule,
} from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  executeFormal,
  host,
  prepareFormal,
  type FormalRun,
} from "../../online/benchmark/measurement/formal/run.ts";
import {
  formalRoot,
  replay,
  sealFormal,
  verifyFormal,
} from "../../online/benchmark/measurement/formal/journal.ts";
import { RetryTiming } from "../../online/benchmark/measurement/v3/secretary/retry-timing.ts";
import {
  retryRejections,
  type First,
} from "../../online/benchmark/measurement/v3/secretary/native.ts";

function fixture() {
  const batch = "t-" + randomUUID();
  const h = sha("test");
  const common = {
    runtime: h,
    adapter: h,
    initial: h,
    prompts: h,
    tools: ["sandbox_mail", "sandbox_task_registry", "sandbox_resource_read"],
    permissions: ["isolated", "resource-pages-v2"],
  };
  const s = windowSchedule({
    purpose: "window",
    batch,
    ...controls,
    seed: h,
    route: {
      kind: "fixture",
      endpoint: "http://127.0.0.1:1/v1/chat/completions",
    },
    semanticTime: "2026-12-14T11:00:00.000Z",
    deadline: "2030-01-01T00:00:00.000Z",
    conditions: {
      source: h,
      judge: disabledJudge,
      tooling: h,
      policy: h,
      evidence: h,
      arms: {
        secretary: { ...common, profile: pairProfile("secretary", 128000) },
        prokbot: {
          ...common,
          profile: pairProfile("prokbot", 128000),
          prokbotBuild: {
            variant: "original",
            fingerprint: h,
            manifestSha256: h,
            hostImageId: "sha256:" + h,
          },
        },
      },
    },
  });
  return s.select(batch + ".window.W-secretary").spec;
}

test("fresh H2 retry verifies both sides of the asynchronous gap, sends no request, preserves the first refusal and seals UNKNOWN", async (t) => {
  const disabled = process.env.BENCHMARK_DISABLE_TARGET;
  delete process.env.BENCHMARK_DISABLE_TARGET;
  t.after(() => {
    if (disabled !== undefined) process.env.BENCHMARK_DISABLE_TARGET = disabled;
  });
  for (const fault of [
    "none",
    "reentrant",
    "journal",
    "file",
    "owner",
    "cursor",
    "pending",
    "signal",
    "route",
    "runtime",
    "configuration",
    "inventory",
  ]) {
    const spec = fixture();
    const id = spec.plan.run;
    const current = () => spec;
    const { freeze } = await prepareFormal({ current });
    const root = formalRoot(id);
    t.after(() => fs.rmSync(root, { force: true, recursive: true }));
    const action = spec.actions[0];
    const c = new AbortController();
    let run!: FormalRun;
    let issued = 0,
      owner = 1,
      sequence = 100;
    let restore = () => {};
    const trace = new RetryTiming(Date.now(), Date.now() + 10000);
    let yielded = false;
    const retryCurrent = async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      const service = host(run);
      switch (fault) {
        case "reentrant":
          assert.throws(() => service.verify(), /RETRY_ACTIVITY/);
          break;
        case "journal":
          run.record(
            {
              phase: action.phase,
              sequence: action.sequence,
              kind: "host",
              source: "extra",
              sourceVersion: "fixture",
            },
            {},
          );
          break;
        case "file": {
          const file = path.join(root, "head.json");
          const head = JSON.parse(read(file).toString());
          restore = () => writeJSON(file, head);
          writeJSON(file, { ...head, count: head.count + 1 });
          break;
        }
        case "owner":
          owner++;
          break;
        case "cursor":
          sequence++;
          break;
        case "signal":
          c.abort();
          break;
        case "inventory":
          throw Error("FORMAL_INVENTORY_MISSING");
      }
      return () => {
        queueMicrotask(() => {
          yielded = true;
        });
        const s = structuredClone(spec);
        if (fault === "route") s.route = { kind: "go" };
        if (fault === "runtime") s.plan.hashes.runtime = sha("changed");
        if (fault === "configuration") s.bindings.policy = sha("changed");
        return s;
      };
    };
    const attempt = executeFormal(
      { id, freeze, current, retryCurrent },
      "run",
      async (r) => {
        run = r;
        await r.dispatch(action.key, action, async () => {
          const service = host(r);
          if (fault === "pending")
            service.append({
              type: "wire",
              key: "pending",
              action: action.key,
              request: sha("x"),
              status: "RESERVED",
              ids: [],
            });
          try {
            await service.checkRetry(
              c.signal,
              trace,
              () => ({ owner, sequence }),
              async () => {
                assert.equal(yielded, false);
                issued++;
              },
            );
          } finally {
            restore();
          }
          return { state: { fixture: true } };
        });
      },
    );
    if (fault === "none") {
      await attempt;
      assert.equal(issued, 1);
      assert.equal(replay(root).cursor, 1);
      continue;
    }
    const expected: Record<string, string> = {
      file: "FORMAL_JOURNAL_CHANGED",
      route: "FORMAL_CREDENTIAL_MODE",
      runtime: "FORMAL_FREEZE_DRIFT",
      configuration: "FORMAL_FREEZE_DRIFT",
      signal: "FORMAL_RUNTIME_ERROR",
      inventory: "FORMAL_INVENTORY_MISSING",
    };
    const first = expected[fault] ?? "FORMAL_RETRY_ACTIVITY";
    await assert.rejects(
      attempt,
      fault === "signal" ? /abort/i : new RegExp(first),
    );
    assert.equal(issued, 0);
    const verified = verifyFormal(
      root,
      (await sealFormal(id, freeze, { incomplete: true })).digest,
    );
    assert.equal(verified.state, "FAILED");
    assert.equal(verified.failure?.reason, first);
    assert.equal(verified.cursor, 0);
    assert.equal(verified.owners.size, 0);
    assert.equal(verified.wire.size, Number(fault === "pending"));
    assert.equal(verified.actions.get(action.key)?.dispatch, "UNKNOWN");
  }
});

test("retry guard reports every early, expired, duplicate, pending-effect or ownership drift without relaxing the inclusive 5000 ms edge", () => {
  const first = {
    state: "CAPACITY_BLOCKED",
    jobs: [{ state: "FAILED", next_attempt_at: new Date(1000).toISOString() }],
    active: [],
    unresolved: [],
    backlog: [{}],
    block: { payload: { sent: false } },
  } as unknown as First;
  const failed = (x: First = first, now = 1000, end = 7000, observed = x) =>
    Object.entries(retryRejections(x, observed, now, end))
      .filter(([, v]) => v)
      .map(([k]) => k);
  assert.deepEqual(failed(), []);
  assert.deepEqual(failed(first, 999), ["early"]);
  assert.deepEqual(failed(first, 6000), []);
  assert.deepEqual(failed(first, 6001), ["late"]);
  assert.deepEqual(failed(first, 1000, 1000), ["expired"]);
  assert.deepEqual(failed(first, 1000, 7000, { ...first, digest: "drift" }), [
    "observation",
  ]);
  assert.deepEqual(failed({ ...first, jobs: [...first.jobs, ...first.jobs] }), [
    "count",
  ]);
  assert.deepEqual(
    failed({
      ...first,
      backlog: [],
      unresolved: ["pending"],
      active: ["wire"],
    }),
    ["unresolved", "active", "backlog"],
  );
  assert.deepEqual(failed({ ...first, state: "IDLE", jobs: [], block: null }), [
    "count",
    "state",
    "sent",
    "owner",
    "due",
  ]);
});
