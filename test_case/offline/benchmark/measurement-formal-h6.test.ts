import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { once } from "node:events";
import {
  lease,
  repository,
  sha,
  writeJSON,
} from "../../online/benchmark/io.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { formalCommand } from "../../online/benchmark/measurement/formal/host/index.ts";
import {
  area,
  create,
  external,
  folder,
  pin,
  validate,
} from "../../online/benchmark/measurement/formal/host/store.ts";
import {
  serviceVersion,
  controls,
  summary,
} from "../../online/benchmark/measurement/formal/host/work.ts";
import {
  checkW,
  stockExclusion,
} from "../../online/benchmark/measurement/formal/host/audit.ts";
import { ids } from "../../online/benchmark/measurement/formal/host/window.ts";
import {
  disabledJudge,
  version,
  windowVersion,
  windowSchedule,
} from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  go,
  prepareFormal,
  executeFormal,
  formalRoot,
  sealFormal,
  startFormalCapture,
} from "../../online/benchmark/measurement/formal/index.ts";
const example = JSON.parse(
  fs.readFileSync(path.join(repository, "examples/formal/window.json"), "utf8"),
);
const tag = () => "t-" + randomUUID();
test("W3 configuration accepts one private route and rejects extra credentials, stale arms and malformed CLI", async () => {
  assert.ok(validate(example));
  assert.throws(() =>
    validate({
      ...example,
      route: {
        kind: "fixture",
        endpoint: "http://127.0.0.1:1/v1/chat/completions",
      },
    }),
  );
  for (const delta of [
    { workload: "issue8-private-window-v2" },
    { purpose: "grade" },
    { variant: "native-budget-v1" },
    { route: { kind: "go", url: "test" } },
    { credential: { key: "a", billing: "a" } },
  ])
    assert.throws(() => validate({ ...example, ...delta }));
  assert.throws(() => folder("../x"));
  await assert.rejects(
    formalCommand(["window", "--config", "a", "--config", "b"]),
    /FORMAL_HOST_ARGS/,
  );
  await assert.rejects(
    formalCommand(["window-report", "--run", "x"]),
    /FORMAL_HOST_FIELDS/,
  );
  const run = tag(),
    dir = create(run);
  try {
    const file = path.join(dir, "cfg.json");
    writeJSON(file, example);
    assert.equal(external(file).config.version, version);
    fs.chmodSync(file, 0o644);
    assert.throws(() => external(file), /FORMAL_HOST_PRIVATE/);
    fs.chmodSync(file, 0o600);
    fs.symlinkSync(file, file + "-link");
    assert.throws(() => external(file + "-link"), /SYMLINK_PATH/);
    pin(dir, "one", { a: 1 });
    assert.throws(() => pin(dir, "one", { a: 2 }), /FORMAL_HOST_PIN_DRIFT/);
    await lease(area, async () => {
      const r = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "test_case/online/benchmark/cli.ts",
          "formal",
          "stock",
          "--config",
          file,
        ],
        {
          cwd: repository,
          encoding: "utf8",
          env: { PATH: process.env.PATH, BENCHMARK_DISABLE_JUDGE: "1" },
        },
      );
      assert.equal(r.status, 1);
      assert.match(r.stderr, /CONTROLLER_BUSY/);
    });
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
test("W3 served version is independent of fingerprints, rejects conflict inside SSE", () => {
  assert.equal(
    serviceVersion('{"system_fingerprint":"test"}', false),
    "UNKNOWN",
  );
  assert.equal(
    serviceVersion('data: {"model_version":"v"}\n\ndata: [DONE]\n', true),
    "v",
  );
  assert.throws(
    () =>
      serviceVersion(
        'data: {"model_version":"v1"}\ndata: {"model_version":"v2"}',
        true,
      ),
    /FORMAL_SERVICE_VERSION_DRIFT/,
  );
});
test("native stock cap omission is rejected before reservation, sealed as incomplete and never treated as a pair", async (t) => {
  const previous = process.env.BENCHMARK_DISABLE_TARGET;
  delete process.env.BENCHMARK_DISABLE_TARGET;
  const batch = tag(),
    id = ids(batch)[0];
  let calls = 0;
  const server = http.createServer((_req, res) => {
    calls++;
    res.writeHead(503).end();
  });
  t.after(() => {
    if (previous === undefined) delete process.env.BENCHMARK_DISABLE_TARGET;
    else process.env.BENCHMARK_DISABLE_TARGET = previous;
    server.closeAllConnections();
    server.close();
    fs.rmSync(formalRoot(id), { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint =
    "http://127.0.0.1:" +
    (server.address() as { port: number }).port +
    "/v1/chat/completions";
  const h = sha("synthetic"),
    common = {
      runtime: h,
      adapter: h,
      initial: h,
      prompts: h,
      tools: ["sandbox_mail", "sandbox_task_registry", "sandbox_resource_read"],
      permissions: ["isolated", "resource-pages-v2"],
    };
  const s = windowSchedule({
    purpose: "window",
    batch: batch + "-stock",
    ...controls,
    seed: h,
    route: { kind: "fixture", endpoint },
    semanticTime: example.semanticTime,
    deadline: example.deadline,
    conditions: {
      source: h,
      judge: disabledJudge,
      tooling: h,
      policy: h,
      evidence: h,
      arms: {
        secretary: { ...common, profile: pairProfile("secretary", 100000) },
        prokbot: {
          ...common,
          profile: pairProfile("prokbot", 100000),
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
  assert.equal(s.manifest.windowVersion, windowVersion);
  const current = () => s.select(id).spec;
  const { freeze } = await prepareFormal({ current });
  const opts = { current, id, freeze };
  await assert.rejects(
    executeFormal(opts, "run", async (run) => {
      const cap = await startFormalCapture({
        run,
        position: () => run.spec.actions[run.cursor()],
        assertWire: () => {},
      });
      try {
        const steps = s.select(id).workload.steps;
        await run.step(steps[0], async () => ({ state: {} }));
        await run.step(steps[1], async () => {
          const response = await fetch(cap.endpoint, {
            method: "POST",
            headers: { authorization: "Bearer " + cap.token },
            body: JSON.stringify({
              model: go.model,
              stream: true,
              messages: [{ role: "user", content: "test" }],
              tools: [{ name: "SendToUser" }],
            }),
          });
          assert.equal(response.status, 409);
          await response.text();
          return { state: {} };
        });
      } finally {
        await cap.close();
      }
    }),
  );
  const v = await sealFormal(id, freeze, { incomplete: true });
  assert.equal(v.failure?.reason, "FORMAL_CAP_UNKNOWN");
  assert.equal(summary(id).state, "FAILED");
  assert.equal(stockExclusion(v)?.sent, 0);
  assert.equal(v.wire.size, 0);
  assert.equal(calls, 0);
  assert.throws(() => checkW(v, "not-observed"));
  await assert.rejects(
    executeFormal(opts, "resume", async () => {}),
    /FORMAL_INACTIVE/,
  );
});
