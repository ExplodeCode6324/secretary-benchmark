import { nativeEvidence } from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import { windowScope } from "../../online/benchmark/measurement/formal/host/sizing.ts";
import http from "node:http";
import { once } from "node:events";
import { scriptedGrader } from "../../online/benchmark/measurement/v3/grading/index.ts";
import {
  prepareGrading,
  executeGrading,
  rebuildGrading,
  type Task,
} from "../../online/benchmark/measurement/formal/grading/index.ts";
import { type Schedule } from "../../online/benchmark/measurement/formal/schedule/index.ts";
import { type Receipt } from "../../online/benchmark/measurement/formal/host/work.ts";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  copyTree,
  inventory,
  read,
  sha,
  writeJSON,
  repository,
} from "../../online/benchmark/io.ts";
import {
  go,
  formalDigest,
  prepareFormal,
  executeFormal,
  formalRoot,
  sealFormal,
} from "../../online/benchmark/measurement/formal/index.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import {
  version,
  compileSchedule,
  type PrivateOptions,
} from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  checkBasis,
  materials,
} from "../../online/benchmark/measurement/formal/grading/source.ts";
import {
  profileFor,
  syntheticReader,
} from "../../online/benchmark/measurement/formal/grading/profile.ts";
import { exportFormal } from "../../online/benchmark/measurement/formal/journal.ts";
import { preflightWork } from "../../online/benchmark/measurement/formal/host/campaign.ts";
import { core } from "../../online/benchmark/measurement/formal/host/core.ts";
import { create } from "../../online/benchmark/measurement/formal/host/store.ts";
import { controls } from "../../online/benchmark/measurement/formal/host/work.ts";
import { formalCommand } from "../../online/benchmark/measurement/formal/host/index.ts";
import {
  matrixProof,
  type Row,
} from "../../online/benchmark/measurement/formal/host/gate.ts";
import { compareWSource } from "../../online/benchmark/measurement/formal/host/lineage.ts";
import { type WindowHeader } from "../../online/benchmark/measurement/formal/host/window.ts";

function isolated(t: TestContext) {
  const dir = create("h-" + randomUUID());
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const k of ["BENCHMARK_DISABLE_TARGET", "BENCHMARK_DISABLE_JUDGE"]) {
    const old = process.env[k];
    process.env[k] = "1";
    t.after(() => {
      if (old === undefined) delete process.env[k];
      else process.env[k] = old;
    });
  }
  return dir;
}
test("nine scheduler-reviewed proofs pin W, scope, status, gaps and exact bytes", (t) => {
  const dir = isolated(t),
    file = path.join(dir, "matrix.json");
  const scope = {
    ...windowScope,
    version,
    core,
    benchmark: "f".repeat(40),
    selectionHash: sha("test"),
  } as const;
  const proof = (item: number, delta: Record<string, unknown> = {}) => ({
    ...scope,
    item,
    status: item === 9 ? "PASS_WITH_GAPS" : "PASS",
    coverage: "fixture",
    blocking: [],
    notTested: item === 9 ? ["supplement"] : [],
    ...delta,
  });
  const row = (item: number, delta: Record<string, unknown> = {}): Row => {
    const name = "item-" + item + ".json";
    const p = path.join(dir, name);
    writeJSON(p, proof(item, delta));
    return {
      item,
      file: name,
      status: item === 9 ? "PASS_WITH_GAPS" : "PASS",
      proof: sha(read(p)),
    };
  };
  const matrix = Array.from({ length: 9 }, (_, i) => row(i + 1));
  const issue = (delta: Record<string, unknown> = {}) => {
    writeJSON(file, {
      ...scope,
      accepted: true,
      cold: { label: "test", closed: sha("test") },
      matrix,
      ...delta,
    });
    return { file, sha256: sha(read(file)) };
  };
  const earlier = issue();
  assert.equal(matrixProof(earlier, scope).matrix.length, 9);
  for (const delta of [
    { accepted: false },
    { benchmark: core },
    { windowPolicy: "issue8-fixed-200000-v1" },
    { window: 128000 },
    { windowPolicy: undefined },
    { selectionHash: sha("else") },
    { matrix: matrix.slice(1) },
    { matrix: [matrix[1], ...matrix.slice(1)] },
  ])
    assert.throws(() => matrixProof(issue(delta), scope));
  assert.throws(() => matrixProof(earlier, scope), /EXTERNAL_DIGEST/);
  for (const delta of [
    { blocking: ["facility"] },
    { notTested: ["supplement"] },
    { coverage: " " },
    { status: "NOT_TESTED" },
    { core: scope.benchmark },
    { windowPolicy: undefined },
    { window: 128000 },
    { windowPolicy: "issue8-fixed-200000-v1" },
  ]) {
    matrix[0] = row(1, delta);
    assert.throws(() => matrixProof(issue(), scope), /R_CORE_PROOF/);
  }
  matrix[0] = row(1);
  const changed = issue();
  fs.appendFileSync(path.join(dir, matrix[0].file), " ");
  assert.throws(() => matrixProof(changed, scope), /EXTERNAL_DIGEST/);
  matrix[0] = row(1);
  fs.chmodSync(path.join(dir, matrix[0].file), 0o644);
  assert.throws(() => matrixProof(issue(), scope), /HOST_PRIVATE/);
  matrix[0].file = "../item-1.json";
  assert.throws(() => matrixProof(issue(), scope), /R_CORE_ITEM/);
});
test("W rebuild cannot treat a new runtime or a forged snapshot as the original", () => {
  const benchmark = execFileSync(
    "git",
    ["-C", repository, "rev-parse", "HEAD"],
    { encoding: "utf8" },
  ).trim();
  const h = sha("fixture");
  const modules = { commit: core, pi: core, lock: h, dependencies: h };
  const r = {
    v2: modules,
    v3: modules,
    dependencies: h,
    benchmark,
    node: process.version,
  };
  const source: WindowHeader["source"] = {
    ...r,
    sha256: sha(JSON.stringify(r)),
  };
  assert.deepEqual(compareWSource(source, source).changed, []);
  assert.throws(
    () => compareWSource({ ...source, node: "other" }, source),
    /BUILD_DRIFT/,
  );
  assert.throws(
    () => compareWSource({ ...source, sha256: h }, source),
    /BUILD_DRIFT/,
  );
});
test("private CLI rejects ambiguous review, cross-lane calls and missing pins without credentials", async (t) => {
  isolated(t);
  await assert.rejects(
    formalCommand(["grade", "--run", "x", "--phase", "regrade"]),
    /GRADE_MODE/,
  );
  await assert.rejects(
    formalCommand(["grade", "--run", "x", "--regrades", "all"]),
    /GRADE_MODE/,
  );
  await assert.rejects(formalCommand(["grade", "--run", "x"]), /JUDGE_LANE/);
  await assert.rejects(
    formalCommand(["preflight", "--config", "x"]),
    /HOST_LANE/,
  );
  await assert.rejects(
    formalCommand(["prepare", "--config", "x"]),
    /HOST_LANE/,
  );
  await assert.rejects(
    formalCommand(["report", "--bundle", "x"]),
    /HOST_FIELDS/,
  );
  delete process.env.BENCHMARK_DISABLE_TARGET;
  await assert.rejects(
    formalCommand(["export", "--run", "x", "--out", "x"]),
    /DOUBLE_DISABLE/,
  );
  await assert.rejects(
    formalCommand(["reader-check", "--config", "x"]),
    /DOUBLE_DISABLE/,
  );
});
test("E1 rejects early exits, missing pause, missing waits, unbound routes and headroom gaps before controls", () => {
  const runs = Array.from({ length: 12 }, (_, i) => ({
    bound: 12,
    planned: 12,
    validWaits: true,
    minimumHeadroom: 1,
    result: "COMPLETE",
    resumed: i === 0,
  }));
  const terminal = { purpose: "preflight" as const, runs, keys: 56 };
  preflightWork(terminal);
  for (const change of [
    { keys: 55 },
    { runs: runs.slice(1) },
    { purpose: "formal" as const },
  ])
    assert.throws(
      () => preflightWork({ ...terminal, ...change }),
      /PREFLIGHT_BLOCKED/,
    );
  for (const change of [
    { resumed: false },
    { bound: 11 },
    { validWaits: false },
    { minimumHeadroom: null },
    { minimumHeadroom: 0 },
    { minimumHeadroom: -1 },
    { result: "INCOMPLETE" },
  ])
    assert.throws(
      () =>
        preflightWork({
          ...terminal,
          runs: [{ ...runs[0], ...change }, ...runs.slice(1)],
        }),
      /PREFLIGHT_/,
    );
});
const root = process.env.V3_PRIVATE_PACK;
test(
  "H4 private E1 and E2 plans use the actual H5 package, replay an exported failed H2 prefix offline and detect tamper",
  { skip: !root },
  async (t) => {
    const dir = isolated(t);
    const source = sha("fixture"),
      h = source;
    const common = {
      runtime: h,
      adapter: h,
      initial: h,
      prompts: h,
      tools: ["sandbox_mail", "sandbox_task_registry", "sandbox_resource_read"],
      permissions: ["isolated", "resource-pages-v2"],
    };
    const profile = profileFor(
      syntheticReader,
      { model: go.model, stream: true, thinking: { type: "enabled" } },
      "UNKNOWN",
    );
    const arms = {
      secretary: {
        ...common,
        profile: pairProfile("secretary", windowScope.window),
      },
      prokbot: {
        ...common,
        profile: pairProfile("prokbot", windowScope.window),
        prokbotBuild: {
          variant: "original" as const,
          fingerprint: h,
          manifestSha256: h,
          hostImageId: "sha256:" + h,
        },
      },
    };
    const materialsNow = materials(root!);
    for (const purpose of ["preflight", "formal"] as const) {
      const batch = "h-" + randomUUID(),
        out = path.join(dir, purpose);
      fs.mkdirSync(out, { mode: 0o700 });
      const full = purpose === "formal" && process.env.H6_FULL_PRIVATE === "1";
      const endpoint = full
        ? await controlsEndpoint(t, materialsNow)
        : "http://127.0.0.1:1/v1/chat/completions";
      const options: Omit<PrivateOptions, "root"> = {
        batch,
        purpose,
        ...controls,
        seed: h,
        semanticTime: "2026-12-14T11:00:00.000Z",
        deadline: "2030-01-01T00:00:00.000Z",
        conditions: {
          source,
          judge: formalDigest(profile),
          tooling: h,
          policy: h,
          evidence: nativeEvidence,
          arms,
        },
        route: {
          kind: "fixture",
          endpoint,
        },
      };
      const s = compileSchedule({ ...options, root: root! });
      const id = s.manifest.runs[0].run;
      if (full) {
        await fullReplay(t, out, options, s, profile);
        continue;
      }
      const pick = s.select(id);
      const current = () => pick.spec;
      assert.equal(current().route.kind, "fixture");
      delete process.env.BENCHMARK_DISABLE_TARGET;
      const frozen = await prepareFormal({ current });
      t.after(() =>
        fs.rmSync(formalRoot(id), { recursive: true, force: true }),
      );
      checkBasis(materialsNow, frozen, profile);
      await assert.rejects(
        executeFormal(
          { id, current, freeze: frozen.freeze },
          "run",
          async () => {
            throw Error("H6_OFFLINE_BREAK");
          },
        ),
        /H6_OFFLINE_BREAK/,
      );
      const v = await sealFormal(id, frozen.freeze, { incomplete: true });
      process.env.BENCHMARK_DISABLE_TARGET = "1";
      const receipt = {
        id,
        freeze: frozen.freeze,
        digest: v.digest,
        result: v.seal.result,
      };
      exportFormal(formalRoot(id), path.join(out, "seals", id), receipt.digest);
      copyTree(root!, path.join(out, "G"), inventory(root!));
      const file = path.join(out, "bundle.json");
      const bundle = {
        ...windowScope,
        version,
        batch,
        purpose,
        options,
        manifest: s.manifest,
        schedule: s.schedule,
        profile,
        source: source.slice(0, 40),
        w: h,
        rCore: h,
        work: [receipt],
        judges: {},
        report: {},
      };
      writeJSON(file, bundle);
      const digest = sha(read(file));
      const report = () =>
        formalCommand(["report", "--bundle", out, "--sha256", digest]);
      const status = await report();
      assert(
        status &&
          "sealed" in status &&
          "status" in status &&
          "planned" in status &&
          typeof status.planned === "object" &&
          "observations" in status.planned,
      );
      assert.equal(status.status, "INCOMPLETE");
      assert.equal(status.sealed, 1);
      assert.equal(
        status.planned.observations,
        purpose === "formal" ? 810 : 56,
      );
      fs.appendFileSync(path.join(out, "seals", id, "seal.json"), " ");
      await assert.rejects(report());
      fs.appendFileSync(file, " ");
      await assert.rejects(report(), /BUNDLE_PIN/);
    }
  },
);

function response(raw: string, version?: string) {
  const base = {
    id: randomUUID(),
    model: go.model,
    model_version: version,
    system_fingerprint: "fingerprint",
  };
  const usage = {
    prompt_tokens: 22,
    completion_tokens: 8,
    prompt_tokens_details: { cached_tokens: 12 },
    completion_tokens_details: { reasoning_tokens: 2 },
  };
  return (
    [
      {
        ...base,
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: raw },
            finish_reason: "stop",
          },
        ],
      },
      { ...base, usage, choices: [] },
    ]
      .map((f) => "data: " + JSON.stringify(f) + "\n\n")
      .join("") + "data: [DONE]\n\n"
  );
}

// Optional controlled end to end audit. No product, key or external endpoint.
// Every interrupted row is explicitly unexecuted and never contributes a score.
async function controlsEndpoint(
  t: TestContext,
  m: ReturnType<typeof materials>,
) {
  const canned = scriptedGrader(m.p.pkg).controls;
  let received = 0;
  const app = http.createServer(async (req, res) => {
    assert(!req.headers.authorization);
    let text = "";
    for await (const chunk of req) text += chunk.toString();
    const query = JSON.parse(text).messages[0].content;
    assert(
      query.startsWith("C2 control") &&
        !query.includes("expected_item_outcomes"),
    );
    res
      .writeHead(200, { "content-type": "text/event-stream" })
      .end(response(canned[received++].reply.raw));
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => {
    app.closeAllConnections();
    app.close();
    assert.equal(received, 36);
  });
  return (
    "http://127.0.0.1:" +
    (app.address() as { port: number }).port +
    "/v1/chat/completions"
  );
}
async function fullReplay(
  t: TestContext,
  out: string,
  options: Omit<PrivateOptions, "root">,
  s: Schedule,
  profile: ReturnType<typeof profileFor>,
) {
  assert.equal(options.route.kind, "fixture");
  const { manifest, schedule } = s;
  copyTree(root!, path.join(out, "G"), inventory(root!));
  const work: Receipt[] = [];
  const judges: Record<string, Receipt> = {},
    report: Record<string, string> = {};
  const retain = (id: string) =>
    t.after(() => fs.rmSync(formalRoot(id), { recursive: true, force: true }));
  let basis: Task["basis"] | undefined;
  delete process.env.BENCHMARK_DISABLE_TARGET;
  for (const { run: id } of manifest.runs) {
    const pick = s.select(id);
    const current = () => pick.spec;
    const f = await prepareFormal({ current });
    retain(id);
    basis ??= f;
    const step = pick.workload.steps[0];
    await assert.rejects(
      executeFormal({ id, current, freeze: f.freeze }, "run", async (run) => {
        await run.step(step, async () => {
          for (const k of manifest.observations.filter((q) => q.run === id)) {
            run.record(
              {
                sequence: 1,
                phase: step.phase,
                kind: "host",
                source: "formal.observation",
                sourceVersion: version,
              },
              {
                key: k.key,
                conditionSha256: k.conditionSha256,
                executed: false,
                observable: false,
                rolling: null,
                evidence: [],
                interruption: "FACILITY",
                unavailable: {
                  status: "NOT_TESTED",
                  reason: "H6_OFFLINE_BREAK",
                },
              },
            );
          }
          throw Error("H6_OFFLINE_BREAK");
        });
      }),
      /H6_OFFLINE_BREAK/,
    );
    const v = await sealFormal(id, f.freeze, { incomplete: true });
    exportFormal(formalRoot(id), path.join(out, "seals", id), v.digest);
    work.push({
      id,
      freeze: f.freeze,
      digest: v.digest,
      result: v.seal.result,
    });
  }
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  assert(basis);
  const common = { root: root!, profile, basis };
  const grade = async (phase: string, task: Task) => {
    delete process.env.BENCHMARK_DISABLE_JUDGE;
    const f = await prepareGrading(() => task);
    const id = f.spec.plan.run;
    retain(id);
    await executeGrading(() => task, f, "run");
    const v = await sealFormal(id, f.freeze);
    process.env.BENCHMARK_DISABLE_JUDGE = "1";
    const seal = { root: formalRoot(id), digest: v.digest };
    exportFormal(seal.root, path.join(out, "seals", id), v.digest);
    const replayed = rebuildGrading(task, seal);
    assert(
      replayed.fixture &&
        replayed.admission.admitted &&
        replayed.admission.passedItems === 42,
    );
    judges[phase] = {
      id,
      freeze: f.freeze,
      digest: v.digest,
      result: v.seal.result,
    };
    const file = path.join(out, phase + ".json");
    writeJSON(file, replayed);
    report[phase] = sha(read(file));
    return seal;
  };
  const calibration = await grade("controls", {
    ...common,
    purpose: "calibration",
  });
  await grade("grade", {
    ...common,
    purpose: "grade",
    manifest,
    calibration,
    work: work.map((r) => ({ root: formalRoot(r.id), digest: r.digest })),
  });
  const h = options.conditions.source;
  const file = path.join(out, "bundle.json");
  writeJSON(file, {
    ...windowScope,
    version,
    batch: options.batch,
    purpose: options.purpose,
    options,
    manifest,
    schedule,
    profile,
    source: h.slice(0, 40),
    w: h,
    rCore: h,
    work,
    judges,
    report,
  });
  const digest = sha(read(file));
  const replay = () =>
    formalCommand(["report", "--bundle", out, "--sha256", digest]);
  const status = await replay();
  assert(status && "sealedKeys" in status);
  assert.equal(status.status, "INCOMPLETE");
  assert.equal(status.sealedKeys, 798);
  assert.equal(status.complete, 0);
  assert.equal(status.sealed, 216);
  assert.equal(status.outcomes.length, 2);
  assert.equal(status.planned.observations, 810);
  fs.appendFileSync(path.join(out, "grade.json"), " ");
  await assert.rejects(replay(), /REPORT_REPLAY/);
}
