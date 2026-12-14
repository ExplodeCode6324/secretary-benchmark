import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  cleanEnvironment,
  repository,
  sha,
  writeJSON,
} from "../../online/benchmark/io.ts";
import { go } from "../../online/benchmark/measurement/formal/contract.ts";
import { stockExclusion } from "../../online/benchmark/measurement/formal/host/audit.ts";
import {
  freezeChoices,
  verifyChoice,
} from "../../online/benchmark/measurement/formal/host/choices.ts";
import { selected } from "../../online/benchmark/measurement/formal/host/core.ts";
import { settingsForBuild } from "../../online/benchmark/measurement/formal/prokbot/settings.ts";
import type { Schedule } from "../../online/benchmark/measurement/formal/schedule/index.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";

test("P7 verifies both pre-frozen builds, including the unused variant", () => {
  const builds = freezeChoices((variant) =>
    settingsForBuild(
      {
        variant,
        fingerprint: sha(variant),
        hostImageId: "sha256:" + sha(variant + "-image"),
        manifestSha256: sha(variant + "-manifest"),
      },
      selected.window,
    ),
  );
  const revised = builds["native-budget-v1"];
  assert.deepEqual(
    revised.profile.roles.map((r) => r.outputTokens),
    [4096, 4096, 4096, 16000],
  );
  verifyChoice(builds, "native-budget-v1", revised);
  for (const drift of [
    { manifestSha256: sha("new manifest") },
    { hostImageId: "sha256:" + sha("new image") },
    { fingerprint: sha("runtime") },
  ]) {
    const other = {
      ...revised,
      prokbotBuild: { ...revised.prokbotBuild!, ...drift },
    };
    assert.throws(
      () => verifyChoice(builds, "native-budget-v1", other),
      /FORMAL_VARIANT_DRIFT/,
    );
    assert.throws(
      () =>
        verifyChoice(
          { ...builds, "native-budget-v1": other },
          "original",
          builds.original,
        ),
      /FORMAL_VARIANT_DRIFT/,
    );
  }
  for (const drift of [
    { permissions: [] },
    { tools: [] },
    { profile: pairProfile("prokbot", 100000) },
  ])
    assert.throws(
      () => verifyChoice(builds, "native-budget-v1", { ...revised, ...drift }),
      /FORMAL_VARIANT_DRIFT/,
    );
});

// Pure decision check. The separate H2 isolation suite verifies the actual
// sealed membership, final ledger, owners and shutdown.
test("P7 stock switch requires an uncapped first request on the original build with no reservation", () => {
  const reason = "FORMAL_CAP_UNKNOWN";
  function probe(body: object = {}, receipt: object = {}) {
    const raw = JSON.stringify({
      model: go.model,
      stream: true,
      tools: [{ name: "SendToUser" }],
      messages: [{ role: "user", content: "probe" }],
      thinking: { type: "disabled" },
      reasoning_effort: "none",
      ...body,
    });
    const ref = (source: string) => ({
      source,
      call: { value: "wire-1" },
      content: { value: source },
    });
    const request = ref("capture.request");
    const evidence = JSON.stringify({
      complete: false,
      error: reason,
      request,
      seq: 1,
      id: "wire-1",
      http: 0,
      jsonSha256: sha(raw),
      requestedModel: go.model,
      channel: "target",
      ...receipt,
    });
    return {
      frozen: {
        spec: {
          purpose: "window",
          plan: {
            arm: "prokbot",
            prokbotBuild: { variant: "original" },
            profile: pairProfile("prokbot", selected.window),
          },
        },
      },
      state: "FAILED",
      seal: { result: "INCOMPLETE" },
      failure: { reason },
      digest: sha(evidence),
      refs: [request, ref("capture.receipt")],
      wire: new Map(),
      owners: new Set(),
      load: (key: string) =>
        Buffer.from(key === request.source ? raw : evidence),
    };
  }
  const decision = (v: ReturnType<typeof probe>) =>
    stockExclusion(v as unknown as Parameters<typeof stockExclusion>[0]);
  const v = probe();
  const rejection = decision(v);
  assert.equal(rejection?.sent, 0);
  assert.equal(rejection?.window, selected.window);
  assert.equal(rejection?.evidence, v.digest);
  assert.equal(
    decision({
      ...v,
      state: "FINISHED",
      seal: { result: "COMPLETE" },
      refs: [],
    }),
    null,
  );
  const swapped = probe();
  swapped.frozen.spec.plan.prokbotBuild.variant = "native-budget-v1";
  assert.throws(() => decision(swapped), /FORMAL_STOCK_SCOPE/);
  for (const body of [
    { max_tokens: 4096 },
    { max_tokens: 1 },
    { max_completion_tokens: 4096 },
    { max_output_tokens: 4096 },
    { max_tokens: 0 },
    { reasoning_effort: "low" },
  ])
    assert.throws(() => decision(probe(body)), /FORMAL_STOCK_CAP/);
  for (const receipt of [
    { http: 200 },
    { response: "foreign" },
    { requestKey: sha("pending") },
    { seq: 2 },
    { error: "FORMAL_QUOTA_BLOCKED" },
  ])
    assert.throws(
      () => decision(probe({}, receipt)),
      /FORMAL_STOCK_UNRESOLVED/,
    );
  for (const drift of [
    { owners: new Set(["still running"]) },
    { wire: new Map([["other", { status: "COMPLETED" }]]) },
    { failure: { reason: "FORMAL_QUOTA_BLOCKED" } },
    { refs: [...v.refs, v.refs[0]] },
    { refs: [...v.refs, { ...v.refs[0], source: "capture.partial-response" }] },
  ])
    assert.throws(
      () => decision({ ...v, ...drift }),
      /FORMAL_STOCK_UNRESOLVED/,
    );
});

test("P7 isolated host controller faults", async (t) => {
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw Error("UNEXPECTED_FETCH");
  });
  // io.ts derives repository from its own URL. Copy only public runner code,
  // leaving the developer checkout's H2 roots, accounts and host lease alone.
  const scratch = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "p7-fault-")),
  );
  const temp = path.join(scratch, "runner"),
    home = path.join(scratch, "home");
  const cwd = process.cwd(),
    env = process.env,
    mask = process.umask(0o077);
  t.after(() => {
    process.chdir(cwd);
    process.env = env;
    process.umask(mask);
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  fs.mkdirSync(home);
  const code = "test_case/online/benchmark";
  for (const src of [code, "test_case/benchmarks/common"])
    fs.cpSync(path.join(repository, src), path.join(temp, src), {
      recursive: true,
    });
  fs.copyFileSync(
    path.join(repository, "package.json"),
    path.join(temp, "package.json"),
  );
  for (const dep of ["node_modules", "sut/secretary/src"]) {
    fs.mkdirSync(path.dirname(path.join(temp, dep)), { recursive: true });
    fs.symlinkSync(path.join(repository, dep), path.join(temp, dep), "dir");
  }
  process.chdir(temp);
  process.env = {
    ...cleanEnvironment(temp),
    HOME: home,
    PWD: temp,
    BENCHMARK_DISABLE_JUDGE: "1",
    BENCHMARK_DISABLE_TARGET: "1",
  };
  const host = path.join(temp, code, "measurement/formal/host");
  const io: typeof import("../../online/benchmark/io.ts") = await import(
    path.join(temp, code, "io.ts")
  );
  assert.equal(io.repository, temp);
  const {
    area,
    create,
    folder,
    pin,
  }: typeof import("../../online/benchmark/measurement/formal/host/store.ts") =
    await import(path.join(host, "store.ts"));
  const {
    formalCommand,
  }: typeof import("../../online/benchmark/measurement/formal/host/index.ts") =
    await import(path.join(host, "index.ts"));
  const registry: typeof import("../../online/benchmark/measurement/formal/host/registry.ts") =
    await import(path.join(host, "registry.ts"));
  assert.equal(area, path.join(temp, ".local/benchmark/formal-host-v1"));
  const root = path.dirname(area);
  const config = (value: object) => {
    const file = path.join(
      root,
      "inputs",
      sha(JSON.stringify(value)) + ".json",
    );
    writeJSON(file, value);
    return file;
  };
  const example = (name: string) =>
    io.readJSON(path.join(repository, "examples/formal", name + ".json"));
  const strict = example("preflight"),
    dw = example("diagnostic-window"),
    de = example("diagnostic-preflight");
  const cli = (...args: string[]) => formalCommand(args);
  const diagnostic = (...args: string[]) => cli("diagnostic", ...args);

  await t.test(
    "wrong arguments and exchanged gate credentials cannot create a batch",
    async () => {
      for (const invalid of [
        ["resume", "--run", "a", "--run", "b"],
        ["stop", "--run", "--config"],
        ["prepare", "--config"],
        ["grade", "--run", "d", "--phase", "grade", "--regrades", "eligible"],
      ])
        await assert.rejects(
          diagnostic(...invalid),
          /FORMAL_(HOST_ARGS|GRADE_MODE)/,
        );
      // Exercise the work-lane parser with no credentials present. Every
      // input must fail before H2 preparation or dispatch.
      delete process.env.BENCHMARK_DISABLE_TARGET;
      try {
        for (const [command, formal, diag] of [
          ["window", example("window"), dw],
          ["preflight", strict, de],
          ["prepare", example("formal"), example("diagnostic-formal")],
        ] as const) {
          await assert.rejects(
            cli(command, "--config", config(diag)),
            /FORMAL_HOST_FIELDS/,
          );
          await assert.rejects(
            diagnostic(command, "--config", config(formal)),
            /FORMAL_HOST_FIELDS/,
          );
          await assert.rejects(
            diagnostic(
              command,
              "--config",
              config({ ...diag, ready: sha("strict") }),
            ),
            /FORMAL_HOST_FIELDS/,
          );
        }
        await assert.rejects(
          cli(
            "preflight",
            "--config",
            config({ ...strict, credential: strict.judge.credential }),
          ),
          /FORMAL_PRIVATE_LANES/,
        );
        for (const change of [
          { version: strict.version },
          { purpose: "window" },
          { batch: dw.parent.batch },
          { parent: { ...dw.parent, arms: [] } },
          { parent: { ...dw.parent, stock: "x" } },
          { parent: { ...dw.parent, selectionHash: sha("copied") } },
        ])
          await assert.rejects(
            diagnostic("window", "--config", config({ ...dw, ...change })),
            /DIAGNOSTIC_(SCOPE|PARENT)|FORMAL_HOST_(DIGEST|FIELDS)/,
          );
        const transfer = example("diagnostic-transfer");
        for (const prefix of [[], "invalid", [sha("ok"), "invalid"]])
          await assert.rejects(
            diagnostic("transfer", "--config", config({ ...transfer, prefix })),
            /DIAGNOSTIC_PREFIX|FORMAL_HOST_DIGEST/,
          );
        const parent = create(dw.parent.batch);
        pin(parent, "window", { batch: dw.parent.batch, forged: true });
        await assert.rejects(
          diagnostic("window", "--config", config(dw)),
          /DIAGNOSTIC_PARENT/,
        );
        assert.equal(registry.successor(dw.parent.batch), null);
        assert.deepEqual(fs.readdirSync(parent), ["window.json"]);
        assert.deepEqual(fs.readdirSync(area).sort(), [
          "controller.lock",
          dw.parent.batch,
        ]);
      } finally {
        process.env.BENCHMARK_DISABLE_TARGET = "1";
      }
    },
  );
  const node = (...args: string[]) =>
    spawnSync(process.execPath, ["--import", "tsx", ...args], {
      cwd: temp,
      env: process.env,
      encoding: "utf8",
      timeout: 30000,
    });
  await t.test(
    "one OS lease and one immutable successor across a restart",
    async () => {
      const parent = "strict-parent",
        child = "diagnostic-child",
        value = { header: sha("parent") };
      create(parent);
      create(child);
      await io.lease(area, async () => {
        await assert.rejects(
          diagnostic(
            "window-report",
            "--run",
            child,
            "--sha256",
            sha("digest"),
          ),
          io.LeaseBusy,
        );
        await assert.rejects(
          cli("window-report", "--run", parent, "--sha256", sha("digest")),
          io.LeaseBusy,
        );
        const contender = node(
          path.join(code, "cli.ts"),
          "formal",
          "diagnostic",
          "window-report",
          "--run",
          child,
          "--sha256",
          sha("digest"),
        );
        assert.equal(contender.status, 1, contender.stderr);
        assert.equal(contender.stdout, "");
        assert.equal(
          contender.stderr.trim(),
          JSON.stringify({
            reason: "CONTROLLER_BUSY",
            digest: sha("CONTROLLER_BUSY"),
          }),
        );
        registry.link(parent, child, registry.diagnostic, value, true);
      });
      await io.lease(area, async () => {
        registry.link(parent, child, registry.diagnostic, value);
        assert.throws(() => registry.openBatch(parent), /FORMAL_HANDOFF_FINAL/);
        assert.throws(
          () => registry.link(parent, "other", "strict", value, true),
          /FORMAL_SUCCESSOR_EXISTS/,
        );
        assert.throws(
          () => registry.link(parent, child, "strict", value),
          /FORMAL_SUCCESSOR_DRIFT/,
        );
        assert.throws(
          () =>
            registry.link(parent, child, registry.diagnostic, {
              header: sha("forged"),
            }),
          /FORMAL_SUCCESSOR_DRIFT/,
        );
      });
    },
  );
  await t.test(
    "dead controller after reservation blocks both controllers and leaves no H2 domain",
    async () => {
      const dir = folder("diagnostic-child"),
        origin = "strict.window.W-prokbot",
        id = "diagnostic.window.W-prokbot";
      // Only the schedule projection read by reserve(). No fake live identity.
      const schedule = {
        schedule: sha("s"),
        manifest: { runs: [{ run: id }] },
        select: () => ({ spec: { bindings: { domain: sha("domain") } } }),
      } as unknown as Schedule;
      const worker = `
      import {lease,sha} from "./${code}/io.ts";
      import {area,folder} from "./${code}/measurement/formal/host/store.ts";
      import {reserve} from "./${code}/measurement/formal/host/registry.ts";
      await lease(area,async () => {
        const s={schedule:sha("s"),manifest:{runs:[{run:"${id}"}]},select:()=>({spec:{bindings:{domain:sha("domain")}}})};
        reserve(folder("diagnostic-child"),s,"${id}","${origin}");
        process.exit(19);
      });`;
      const crash = node("--input-type=module", "-e", worker);
      assert.equal(crash.status, 19, crash.stderr);
      // The OS holder releases its flock on pipe EOF after process death.
      await io.until(async () => {
        try {
          await io.lease(area, async () => {});
          return true;
        } catch (e) {
          if (e instanceof io.LeaseBusy) return false;
          throw e;
        }
      });
      await io.lease(area, async () => {
        registry.registered(dir, schedule, id, origin);
        assert.throws(
          () => registry.reserve(dir, schedule, id, origin),
          /FORMAL_DANGLING_SLOT/,
        );
        assert.throws(
          () => registry.reserve(folder("strict-parent"), schedule, id, origin),
          /FORMAL_SLOT_CONFLICT/,
        );
        assert.throws(
          () => registry.untouched(folder("strict-parent"), origin),
          /FORMAL_ALREADY_ATTEMPTED/,
        );
        assert.throws(
          () =>
            registry.registered(
              dir,
              { ...schedule, schedule: sha("other") },
              id,
              origin,
            ),
          /FORMAL_SLOT_CONFLICT/,
        );
        const strictDir = folder("strict-parent");
        registry.untouchedSuffix(strictDir, ["virgin"]);
        assert.throws(
          () => registry.untouchedSuffix(strictDir, ["virgin", origin]),
          /FORMAL_ALREADY_ATTEMPTED/,
        );
        for (const suffix of ["failure", "freeze", "seal"]) {
          const later = "attempt-" + suffix;
          pin(strictDir, later + "-" + suffix, { evidence: sha("prior") });
          assert.throws(
            () => registry.untouchedSuffix(strictDir, ["virgin", later]),
            /FORMAL_ALREADY_ATTEMPTED/,
          );
        }
        assert.equal(
          fs.readdirSync(area).filter((f) => f.startsWith("slot-")).length,
          1,
        );
      });
    },
  );
  await t.test(
    "mixed controller headers cannot service strict or diagnostic commands",
    async () => {
      for (const kind of ["campaign", "window"]) {
        const batch = "mixed-" + kind,
          dir = create(batch);
        pin(dir, kind, { config: { batch } });
        pin(dir, "diagnostic-" + kind, { config: { batch } });
        const before = io.inventory(dir);
        for (const command of ["status", "stop"]) {
          await assert.rejects(
            cli(command, "--run", batch),
            /FORMAL_HOST_MIXED_HEADERS/,
          );
          await assert.rejects(
            diagnostic(command, "--run", batch),
            /FORMAL_HOST_MIXED_HEADERS/,
          );
        }
        assert.deepEqual(io.inventory(dir), before);
      }
    },
  );
  assert.equal(network.mock.callCount(), 0);
  assert.equal(fs.existsSync(path.join(root, "formal-v1")), false);
});
