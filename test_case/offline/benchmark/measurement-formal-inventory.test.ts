import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import {
  dependencies,
  validateList,
} from "../../online/benchmark/measurement/formal/secretary/inventory.ts";
import { repository, sha, type FileEntry } from "../../online/benchmark/io.ts";
import { RetryTiming } from "../../online/benchmark/measurement/v3/secretary/retry-timing.ts";

const clock = () => new RetryTiming(Date.now(), Date.now() + 60000);
const signal = new AbortController().signal;
const hash = (list: FileEntry[]) => sha(JSON.stringify(list));

// Test full installation equivalence independently of CI disk latency. The
// bounded retry path below uses the same sources against a fixed small tree.
test(
  "the real worker reads the complete installation exactly once",
  { timeout: 60000 },
  async () => {
    const nonce = "a".repeat(36);
    const worker = new Worker(
      new URL(
        "../../online/benchmark/measurement/formal/secretary/inventory-worker.ts",
        import.meta.url,
      ),
      {
        workerData: nonce,
        env: {},
        execArgv: ["--experimental-transform-types", "--no-warnings"],
      },
    );
    const messages: { nonce: string; list: FileEntry[]; checksum: string }[] =
      [];
    worker.on("message", (msg) => messages.push(msg));
    const [exit] = await once(worker, "exit");
    assert.equal(exit, 0);
    assert.equal(worker.threadId, -1);
    assert.equal(messages.length, 1);
    const serial = dependencies();
    assert.ok(!serial.some((x) => x.path === ".bin"));
    assert.ok(serial.some((x) => x.path === "tsx/package.json"));
    const result = messages[0];
    assert.equal(result.nonce, nonce);
    validateList(result.list, result.checksum);
    assert.deepEqual(result.list, serial);
    assert.equal(result.checksum, hash(serial));
  },
);

const root = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "units-inventory-")),
);
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const modulePath = "test_case/online/benchmark/measurement/formal/secretary";
for (const source of [
  "test_case/online/benchmark/io.ts",
  modulePath + "/inventory.ts",
  modulePath + "/inventory-worker.ts",
]) {
  fs.mkdirSync(path.dirname(path.join(root, source)), { recursive: true });
  fs.copyFileSync(path.join(repository, source), path.join(root, source));
}
fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
const tree = path.join(root, "node_modules");
for (const file of [
  "a-1/index.js",
  "a/lib/index.js",
  "a/package.json",
  ".bin/ignored",
]) {
  fs.mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
  fs.writeFileSync(path.join(tree, file), file);
}
const fixture: typeof import("../../online/benchmark/measurement/formal/secretary/inventory.ts") =
  await import(pathToFileURL(path.join(root, modulePath, "inventory.ts")).href);
const { parallelInventory } = fixture;

test("S retry uses the 5000 ms cap, preserves directory order, excludes .bin and joins its worker", async (t) => {
  const timer = t.mock.method(globalThis, "setTimeout");
  const trace = clock();
  const r = await parallelInventory(() => "main", signal, trace);
  assert.ok(timer.mock.calls.some(({ arguments: args }) => args[1] === 5000));
  assert.equal(r.other, "main");
  assert.deepEqual(
    r.list.map((x) => x.path),
    ["a", "a/lib", "a/lib/index.js", "a/package.json", "a-1", "a-1/index.js"],
  );
  assert.deepEqual(r.list, fixture.dependencies());
  assert.equal(trace.reaped, 1);
  assert.equal(trace.thread?.entries, r.list.length);
  assert.ok(!JSON.stringify(trace.snapshot()).includes("package.json"));
});

test("the fixed worker rejects extra environment or loader arguments", async () => {
  for (const extra of [true, false]) {
    const w = new Worker(
      new URL(
        "../../online/benchmark/measurement/formal/secretary/inventory-worker.ts",
        import.meta.url,
      ),
      {
        workerData: "1".repeat(36),
        env: extra ? { SECRET_FIXTURE: "must not pass" } : {},
        execArgv: [
          "--experimental-transform-types",
          "--no-warnings",
          ...(extra ? [] : ["--trace-warnings"]),
        ],
      },
    );
    const exit = new Promise<number>((resolve) => w.once("exit", resolve));
    const [error] = await once(w, "error");
    assert.equal(error.message, "FORMAL_INVENTORY_CONTEXT");
    assert.equal(await exit, 1);
    assert.equal(w.threadId, -1);
  }
});

test("reject duplicate, unsorted, hidden, escaped or malformed dependency entries even with recomputed checksums", () => {
  const a: FileEntry = {
    path: "a",
    kind: "directory",
    mode: 0o755,
    bytes: 0,
    sha256: "",
  };
  const child: FileEntry = {
    path: "a/file",
    kind: "file",
    mode: 0o600,
    bytes: 1,
    sha256: sha("x"),
  };
  const b = { ...a, path: "a-1" };
  const list = [a, child, b];
  validateList(list, hash(list));
  assert.throws(() => validateList(list.slice(0, -1), hash(list)), /CHECKSUM/);
  for (const bad of [
    [],
    [a, a],
    [b, a],
    [a, b, child],
    [child],
    [a, { ...child, path: "a/.." }],
    [{ ...a, path: ".bin" }],
    [{ ...a, path: "/a" }],
    [{ ...a, path: "." }],
    [{ ...a, mode: 0o7777 }],
    [a, { ...child, bytes: -1 }],
    [a, { ...child, sha256: "" }],
    [{ ...a, note: "extra" }],
  ])
    assert.throws(() => validateList(bad, hash(bad)), /INVENTORY/);
});

test("parent failure, abort and deadline leave no dependency thread", async () => {
  const notStarted = clock();
  await assert.rejects(
    parallelInventory(() => 0, AbortSignal.abort(), notStarted),
    { name: "AbortError" },
  );
  assert.equal(notStarted.reaped, null);
  for (const fault of ["parent", "abort", "timeout"]) {
    const trace =
      fault === "timeout"
        ? new RetryTiming(Date.now() - 1, Date.now())
        : clock();
    const c = new AbortController();
    await assert.rejects(
      parallelInventory(
        () => {
          if (fault === "parent") throw Error("first");
          if (fault === "abort") c.abort();
        },
        c.signal,
        trace,
      ),
      fault === "parent" ? /first/ : fault === "abort" ? /ABORTED/ : /TIMEOUT/,
    );
    assert.equal(trace.reaped, 1);
  }
});

// Mutate the event stream only in this test process. Production has no worker
// override or programmable failure channel.
test("refuse missing, unexpected, duplicated, corrupt or abnormal worker returns", async (t) => {
  const emit = Worker.prototype.emit;
  for (const fault of [
    "MISSING",
    "NONCE",
    "DUPLICATE",
    "CHECKSUM",
    "EXIT",
    "MESSAGE",
    "ERROR",
    "OUTPUT",
  ]) {
    const trace = clock();
    const intercepted = t.mock.method(
      Worker.prototype,
      "emit",
      function (this: Worker, event: string, ...args: any[]) {
        if (event === "online" && fault === "ERROR")
          return emit.call(this, "error", Error("private"));
        if (event === "online" && fault === "MESSAGE")
          return emit.call(this, "messageerror", Error("private"));
        if (event === "online" && fault === "OUTPUT")
          this.stdout.emit("data", Buffer.from("private"));
        if (event === "message") {
          if (fault === "MISSING") return true;
          if (fault === "NONCE") args[0].nonce = "private";
          if (fault === "DUPLICATE") emit.call(this, event, ...args);
          if (fault === "CHECKSUM") args[0].checksum = sha("wrong");
        }
        if (event === "exit" && fault === "EXIT") args[0] = 17;
        return emit.call(this, event, ...args);
      },
    );
    try {
      await assert.rejects(
        parallelInventory(() => null, signal, trace),
        new RegExp("FORMAL_INVENTORY_" + fault),
      );
      assert.equal(trace.reaped, 1);
      assert.ok(!JSON.stringify(trace.snapshot()).includes("private"));
    } finally {
      intercepted.mock.restore();
    }
  }
});
