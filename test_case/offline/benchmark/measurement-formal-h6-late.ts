// Explicit --import in the isolated late CLI child only. Delay the host thread
// after it publishes the backoff head, before it starts the inventory worker.
// The rename wrapper always delegates first. Clocks, commands, guards and sends
// are untouched. This child never starts on a pre-existing pair or live route.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readJSON, repository } from "../../online/benchmark/io.ts";
import { formalRoot } from "../../online/benchmark/measurement/formal/journal.ts";
import {
  folder,
  privateJSON,
  validate,
} from "../../online/benchmark/measurement/formal/host/store.ts";
import {
  ids,
  type WindowHeader,
} from "../../online/benchmark/measurement/formal/host/window.ts";

const batch = process.argv[5];
assert.deepEqual(process.argv.slice(1), [
  path.join(repository, "test_case/online/benchmark/cli.ts"),
  "formal",
  "resume",
  "--run",
  batch,
]);
assert.match(batch, /^w-[a-f0-9-]{36}$/);
assert.equal(process.env.BENCHMARK_DISABLE_JUDGE, "1");
const dir = folder(batch);
const { config } = privateJSON<WindowHeader>(path.join(dir, "window.json"));
assert.equal(validate(config).batch, batch);
assert.equal(config.route.kind, "fixture");
assert.ok(!("credential" in config));
const root = formalRoot(ids(batch)[1]);
assert.ok(
  !fs.existsSync(root) && !fs.existsSync(path.join(dir, "pair-manifest.json")),
);

const rename = fs.renameSync;
let pending = false;
fs.renameSync = (from, to) => {
  rename(from, to);
  if (typeof to !== "string" || path.dirname(to) !== root) return;
  if (pending && to === path.join(root, "head.json")) {
    fs.renameSync = rename;
    const start = performance.now();
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5200);
    process.stderr.write(
      "H6_LATE_WAIT_MS=" + Math.floor(performance.now() - start) + "\n",
    );
  } else if (/^event-\d{9}\.json$/.test(path.basename(to))) {
    pending = readJSON(to).entry?.ref?.source === "secretary.backoff";
  }
};
