import { freezeChoices } from "../../online/benchmark/measurement/formal/host/choices.ts";
import {
  core,
  selected,
} from "../../online/benchmark/measurement/formal/host/core.ts";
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
import {
  ids,
  runWindow,
  phaseOptions,
  type WindowHeader,
} from "../../online/benchmark/measurement/formal/host/window.ts";
import {
  disabledJudge,
  version,
  windowVersion,
  windowSchedule,
} from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  go,
  formalDigest,
  statusFormal,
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
// Private retirement names are exercised separately on isolated fixtures.
test("H9 rejects public retired stock, window, resume and diagnostic handoffs before opening a domain", async (t) => {
  const { BENCHMARK_DISABLE_TARGET: target, BENCHMARK_DISABLE_JUDGE: judge } =
    process.env;
  process.env.BENCHMARK_DISABLE_JUDGE = "1";
  delete process.env.BENCHMARK_DISABLE_TARGET;
  const root = path.join(repository, ".local/benchmark");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = fs.mkdtempSync(path.join(root, "p5-expiry-"));
  t.after(() => {
    if (judge === undefined) delete process.env.BENCHMARK_DISABLE_JUDGE;
    else process.env.BENCHMARK_DISABLE_JUDGE = judge;
    if (target !== undefined) process.env.BENCHMARK_DISABLE_TARGET = target;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { credential, ...rest } = example;
  const writeConfig = (batch: string) => {
    const file = path.join(dir, batch + ".json");
    writeJSON(file, {
      ...rest,
      batch,
      semanticTime: "2000-01-01T00:00:00.000Z",
      deadline: "2000-01-02T00:00:00.000Z",
      route: {
        kind: "fixture",
        endpoint: "http://127.0.0.1:1/v1/chat/completions",
      },
    });
    return file;
  };
  for (const batch of [
    "issue8-w-20261214-01",
    "issue8-w-20261214-02",
    "issue8-w-20261214-03",
    "issue8-w-20261215-04",
    "issue8-w-20261215-05",
    "issue8-w-20261215-06",
  ]) {
    const config = writeConfig(batch);
    for (const command of ["stock", "window"])
      await assert.rejects(
        formalCommand([command, "--config", config]),
        /FORMAL_RETIRED_CAMPAIGN/,
      );
    await assert.rejects(
      formalCommand(["resume", "--run", batch]),
      /FORMAL_RETIRED_CAMPAIGN/,
    );
    assert.throws(
      () => runWindow({ resume: batch }),
      /FORMAL_RETIRED_CAMPAIGN/,
    );
    const child = tag();
    const pin = sha(child);
    for (const [parent, next] of [
      [batch, child],
      [child, batch],
    ]) {
      const file = path.join(dir, next + "-diagnostic.json");
      writeJSON(file, {
        version: "issue8-diagnostic-v1",
        purpose: "diagnostic-window",
        batch: next,
        parent: {
          batch: parent,
          header: pin,
          stock: pin,
          arms: [pin],
          verdict: pin,
        },
      });
      await assert.rejects(
        formalCommand(["diagnostic", "window", "--config", file]),
        /FORMAL_RETIRED_CAMPAIGN/,
      );
    }
    assert.equal(fs.existsSync(folder(child)), false);
  }
  const batch = tag();
  await assert.rejects(
    formalCommand(["stock", "--config", writeConfig(batch)]),
    /FORMAL_EXPIRED/,
  );
  assert.equal(fs.existsSync(folder(batch)), false);
});
test("D9 refuses a P8 source in a new window even with a matching config digest", async (t) => {
  const batch = tag();
  const dir = create(batch);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { credential, ...rest } = example;
  const config = {
    ...rest,
    batch,
    route: {
      kind: "fixture",
      endpoint: "http://127.0.0.1:1/v1/chat/completions",
    },
  };
  pin(dir, "window", {
    config,
    digest: formalDigest(config),
    source: { v3: { commit: "0cf1b6f703485298998689cb74fd36e6f7c4058a" } },
  });
  await assert.rejects(
    formalCommand(["status", "--run", batch]),
    /FORMAL_HOST_HEADER/,
  );
  assert.deepEqual(fs.readdirSync(dir), ["window.json"]);
});
test("W4 configuration accepts one private route and rejects extra credentials, stale arms and malformed CLI", async () => {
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
    formalCommand(["window-report", "--run", "x", "--sha256", "invalid"]),
    /FORMAL_HOST_DIGEST/,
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
test("W4 served version is independent of fingerprints, rejects conflict inside SSE", () => {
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
              thinking: { type: "disabled" },
              reasoning_effort: "none",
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

test("W01 double-disabled CLI replays an independently quarantined fixture seal, preserving owner and failed prefix", async (t) => {
  const batch = tag(),
    dir = create(batch),
    [stockId, id] = ids(batch);
  const old = process.env.BENCHMARK_DISABLE_TARGET;
  const judge = process.env.BENCHMARK_DISABLE_JUDGE;
  process.env.BENCHMARK_DISABLE_JUDGE = "1";
  delete process.env.BENCHMARK_DISABLE_TARGET;
  t.after(() => {
    if (judge === undefined) delete process.env.BENCHMARK_DISABLE_JUDGE;
    else process.env.BENCHMARK_DISABLE_JUDGE = judge;
    if (old === undefined) delete process.env.BENCHMARK_DISABLE_TARGET;
    else process.env.BENCHMARK_DISABLE_TARGET = old;
    for (const root of [dir, formalRoot(id), formalRoot(stockId)])
      fs.rmSync(root, { recursive: true, force: true });
  });
  const h = sha(batch),
    module = { commit: core, pi: core, lock: h, dependencies: h },
    sourceFields = {
      v2: module,
      v3: module,
      dependencies: h,
      node: process.version,
      benchmark: h.slice(0, 40),
    };
  const source = { ...sourceFields, sha256: sha(JSON.stringify(sourceFields)) };
  const route = {
    kind: "fixture" as const,
    endpoint: "http://127.0.0.1:1/v1/chat/completions",
  };
  const { credential, ...rest } = example,
    config = { ...rest, batch, route };
  const common = {
    runtime: h,
    adapter: h,
    initial: h,
    prompts: h,
    tools: ["sandbox_mail", "sandbox_task_registry", "sandbox_resource_read"],
    permissions: ["isolated", "resource-pages-v2"],
  };
  const choices = freezeChoices((variant) => {
    const runtime = sha(variant);
    return {
      ...common,
      runtime,
      profile: pairProfile(
        "prokbot",
        selected.window,
        variant === "original" ? undefined : variant,
      ),
      prokbotBuild: {
        variant,
        fingerprint: runtime,
        manifestSha256: h,
        hostImageId: "sha256:" + h,
      },
    };
  });
  const header: WindowHeader = {
    source,
    file: "fixture.json",
    config,
    digest: formalDigest(config),
    seed: h,
    choices,
    capacity: [
      { ...selected, peak: { headroom: 1, x: 189999, lowerBound: 199999 } },
    ],
  };
  pin(dir, "window", header);
  pin(dir, "work-account", { auth: null });
  const prepare = async (name: "stock" | "pair", id: string) => {
    const options = phaseOptions(
      header,
      name,
      "original",
      name === "stock"
        ? null
        : formalDigest(
            JSON.parse(
              fs.readFileSync(path.join(dir, "admission.json"), "utf8"),
            ),
          ),
      () => ({
        secretary: {
          ...common,
          profile: pairProfile("secretary", selected.window),
        },
        prokbot: choices.original,
      }),
    );
    const s = windowSchedule(options),
      { spec, workload } = s.select(id);
    pin(dir, name + "-manifest", {
      options,
      schedule: s.schedule,
      manifest: s.manifest,
    });
    const current = () => spec,
      f = await prepareFormal({ current });
    pin(dir, id + "-freeze", f);
    return {
      options: { id, current, freeze: f.freeze },
      steps: workload.steps,
    };
  };
  const stock = await prepare("stock", stockId);
  await executeFormal(stock.options, "run", async (run) => {
    for (const step of stock.steps) {
      await run.step(step, async () => {
        if (step.action === "open" || step.action === "close") {
          for (const name of step.action === "open"
            ? ["start"]
            : ["stop", "closed"]) {
            run.record(
              {
                kind: "host",
                source: "prokbot." + name,
                sourceVersion: version,
                phase: step.phase,
                sequence: run.cursor() + 1,
              },
              {
                project: "fixture",
                stopped: step.action === "close",
                counts: { networks: 0, containers: 0 },
              },
            );
          }
        }
        return { state: "fixture" };
      });
    }
  });
  const v = await sealFormal(stockId, stock.options.freeze);
  pin(dir, stockId + "-seal", {
    id: stockId,
    freeze: v.frozen.freeze,
    result: v.seal.result,
    digest: v.digest,
  });
  pin(dir, "admission", {
    variant: "original",
    excluded: [],
    rejection: null,
    digest: v.digest,
  });
  const s = await prepare("pair", id);
  await assert.rejects(
    executeFormal(s.options, "run", async (run) => {
      run.own("fixture-only");
      await run.step(s.steps[0], async () => {
        throw new DOMException("fixture", "TimeoutError");
      });
    }),
    /fixture/,
  );
  const status = statusFormal(id);
  assert.equal(status.firstError?.reason, "FORMAL_TIMEOUT");
  pin(dir, id + "-failure", { first: status.firstError });
  const sealed = await sealFormal(id, s.options.freeze, {
    incomplete: true,
    recovery: {
      domain: s.options.current().bindings.domain,
      head: status.head.digest,
      cursor: 0,
      evidenceSha256: h,
      process: "STOPPED",
      effects: "RECONCILED",
    },
  });
  const before = fs.readdirSync(dir);
  await assert.rejects(
    formalCommand(["resume", "--run", batch]),
    /FORMAL_W_QUARANTINED/,
  );
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "test_case/online/benchmark/cli.ts",
      "formal",
      "window-report",
      "--run",
      batch,
      "--sha256",
      sealed.digest,
    ],
    {
      cwd: repository,
      encoding: "utf8",
      env: {
        ...process.env,
        BENCHMARK_DISABLE_TARGET: "1",
        BENCHMARK_DISABLE_JUDGE: "1",
      },
    },
  );
  assert.equal(result.status, 1);
  assert(result.stdout.trim(), result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "INCOMPLETE");
  assert.equal(report.resumable, false);
  assert.equal(report.head, status.head.digest);
  assert.deepEqual(report.owners, ["fixture-only"]);
  assert.equal(report.seal, sealed.digest);
  assert.deepEqual(fs.readdirSync(dir), before);
});
