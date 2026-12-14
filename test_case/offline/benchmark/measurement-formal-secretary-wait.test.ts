import test from "node:test";
import assert from "node:assert/strict";
import { progressCursor } from "../../online/benchmark/measurement/v3/secretary/observer.ts";
import { watchProgress } from "../../online/benchmark/measurement/v3/secretary/progress.ts";
import { stopDomain } from "../../online/benchmark/measurement/v3/secretary/shutdown.ts";

const cursor = {
  owner: "domain",
  sequence: 1,
  digest: "0".repeat(64),
  token: "first",
};
test("only wire progress and a strict native cursor advance grant time, never a heartbeat or unchanged poll", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const tick = async (n: number) => {
    t.mock.timers.tick(n);
    await Promise.resolve();
  };
  let sequence = cursor.sequence;
  const w = watchProgress(
    12_000,
    cursor,
    async () => ({ ...cursor, sequence }),
    Date.now,
  );
  for (let i = 0; i < 15; i++) {
    await tick(11000);
    w.wire();
  }
  assert.ok(Date.now() > 150000 && !w.signal.aborted);
  sequence++;
  await tick(4000);
  await tick(4000);
  assert.equal(w.signal.aborted, false);
  await tick(7999);
  assert.equal(w.signal.aborted, false);
  await tick(1);
  assert.ok(w.signal.aborted);
  assert.equal(w.signal.reason.message, "FORMAL_SECRETARY_IDLE");
  const stats = w.finish();
  assert.equal(stats.wireEvents, 15);
  assert.equal(stats.cursorChanges, 1);
  assert.equal(stats.through, 2);
  assert.equal(stats.expired, true);
});
test("failed or foreign cursor samples cannot extend a silent worker, nor can a late callback revive it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  let n = 0;
  const w = watchProgress(
    3000,
    cursor,
    async () => {
      if (!n++) throw Error("unavailable");
      return { ...cursor, owner: "foreign", sequence: 2 };
    },
    Date.now,
  );
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(1000);
    await Promise.resolve();
  }
  w.wire();
  const stats = w.finish();
  assert.ok(w.signal.aborted);
  assert.equal(stats.wireEvents, 0);
  assert.equal(stats.pollFailures, 1);
  assert.equal(stats.through, cursor.sequence);
});
test("cancellation cleans up a pending native check and ignores callbacks from a previous command", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  let aborted = false;
  const w = watchProgress(
    600,
    cursor,
    (signal) =>
      new Promise((_, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(Error("cancelled"));
          },
          { once: true },
        );
      }),
    Date.now,
  );
  t.mock.timers.tick(210);
  const stats = w.finish();
  assert.ok(aborted);
  w.wire();
  t.mock.timers.tick(20000);
  await Promise.resolve();
  assert.equal(w.signal.aborted, false);
  assert.equal(stats.wireEvents, 0);
});
test("stop evidence distinguishes a confirmed process exit from a clean shutdown", async () => {
  const ok = async () => {};
  const worker = {
    pid: 222,
    interrupted: false,
    call: async () => true,
    close: async () => ({ forced: false }),
  };
  const done = await stopDomain(worker, ok, ok);
  assert.ok(done.confirmed && done.graceful);
  const interrupted = await stopDomain(
    {
      ...worker,
      interrupted: true,
      call: async () => assert.fail("no RPC to an interrupted worker"),
      close: async () => ({ forced: true }),
    },
    ok,
    ok,
  );
  assert.ok(interrupted.confirmed && !interrupted.graceful);
  assert.equal(interrupted.process.state, "STOPPED");
  const missing = await stopDomain(
    {
      ...worker,
      call: async () => {
        throw Error("RPC lost");
      },
    },
    ok,
    ok,
  );
  assert.ok(missing.confirmed && !missing.graceful);
  assert.ok(!JSON.stringify(missing).includes("RPC lost"));
});
test("a failed process group, bridge or PG confirmation is never a confirmed domain, and all cleanup paths run", async () => {
  for (const failed of ["process", "bridge", "pg", "all"]) {
    const seen: string[] = [];
    const stop = async (name: string) => {
      seen.push(name);
      if (failed === name || failed === "all") throw Error("fixture " + name);
    };
    const proof = await stopDomain(
      {
        pid: 222,
        interrupted: false,
        call: async () => true,
        close: async () => {
          await stop("process");
          return { forced: false };
        },
      },
      () => stop("bridge"),
      () => stop("pg"),
    );
    assert.deepEqual(seen, ["process", "bridge", "pg"]);
    assert.ok(!proof.confirmed && !proof.graceful);
    assert.equal(
      proof.process.state === "UNCONFIRMED",
      ["process", "all"].includes(failed),
    );
    assert.equal(
      proof.tools.state === "UNCONFIRMED",
      ["bridge", "all"].includes(failed),
    );
    assert.equal(
      proof.pg.state === "UNCONFIRMED",
      ["pg", "all"].includes(failed),
    );
  }
});

test("the progress probe reads one owner cursor and rejects a changed process, owner or sequence", async () => {
  const owner = "10000000-0000-4000-8000-000000000001",
    instance = "10000000-0000-4000-8000-000000000002";
  const token = Buffer.from(
    JSON.stringify({
      owner_id: owner,
      digest: cursor.digest,
      sequence: 2,
    }),
  ).toString("base64url");
  const read = async (route: string) => {
    assert.equal(route, "sync/cursor");
    return { cursor: token, sequence: "2", instance_id: instance };
  };
  assert.equal((await progressCursor(read, owner, instance)).sequence, 2);
  await assert.rejects(progressCursor(read, owner, owner), /S_CURSOR_INSTANCE/);
  await assert.rejects(
    progressCursor(read, instance, instance),
    /S_CURSOR_IDENTITY/,
  );
  await assert.rejects(
    progressCursor(
      async (r) => ({ ...(await read(r)), sequence: "3" }),
      owner,
      instance,
    ),
    /S_CURSOR_INSTANCE/,
  );
});
