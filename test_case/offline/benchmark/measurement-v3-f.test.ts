import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  checkSettings,
  secretaryProfile,
} from "../../online/benchmark/measurement/v3/secretary/budget.ts";
import { workerEnvironment } from "../../online/benchmark/measurement/v3/secretary/environment.ts";
import {
  repository,
  readJSON,
  sha,
  noLinks,
  deploymentGuard,
} from "../../online/benchmark/io.ts";
import { verifySut } from "../../online/benchmark/source.ts";
import {
  verifySources,
  sourceFingerprint,
} from "../../online/benchmark/measurement/v3/source.ts";
import {
  freezePlan,
  verifyPlan,
  secretaryBudgetEnv,
  requiredRoles,
  validateProfile,
  usableInput,
  windowMatrix,
} from "../../online/benchmark/measurement/v3/config.ts";
import {
  assertCheckpoint,
  assertDelivery,
  assertEvidenceRef,
  assertObservation,
  assertVerdict,
  arms,
  candidates,
  schema,
  type Arm,
  type Plan,
  type Profile,
  type EvidenceRef,
} from "../../online/benchmark/measurement/v3/contract.ts";

const at = "2026-12-13T00:00:00.000Z";
const hash = sha("fixture");
function profile(arm: Arm = "secretary", window = 32768): Profile {
  return {
    arm,
    mode: "experimental",
    policyVersion:
      arm === "secretary" ? "request-local-tokenizer-v3" : "fixture-1",
    roles: requiredRoles[arm].map((role) => ({
      role,
      provider: "script",
      model: "requested",
      servedModel: "returned",
      inputSource: "normal",
      catalogWindow: 1000000,
      catalogOutput: 64000,
      effectiveWindow: window,
      inputTokens: window - 4096,
      outputTokens: 4096,
      ...(arm === "secretary"
        ? {
            generation: {
              reasoning:
                role === "alignment" ? ("off" as const) : ("low" as const),
              ...(role === "alignment" || role === "summary"
                ? { requestOutputTokens: 2048, retryRequestOutputTokens: 4096 }
                : { requestOutputTokens: 4096 }),
            },
          }
        : {}),
      toolReserve: 2048,
      safetyTokens: 2048,
      worldReserve: role === "main" && arm === "secretary" ? 6144 : 0,
    })),
    ...(arm === "secretary"
      ? {
          secretary: {
            target: 0.3,
            normal: 0.6,
            forced: 0.8,
          },
        }
      : { summaryThreshold: 24000 }),
  };
}
function plan(): Plan {
  return {
    schema,
    arm: "secretary",
    sample: "fixture",
    run: "run-1",
    repeat: 1,
    profile: profile(),
    transport: "scripted",
    taskMode: "default",
    permissions: [],
    tools: [],
    materials: ["note"],
    semanticTime: at,
    opportunities: [
      { phase: "after", maxSteps: 2, maxDurationMs: 100, deadline: at },
    ],
    reset: { trigger: "never", maxCount: 0, carry: [] },
    hashes: {
      source: hash,
      inputs: hash,
      runtime: hash,
      adapter: hash,
      scorer: hash,
    },
  };
}
test("explicit windows for all arms, independent native profiles and no assumed intersection", () => {
  for (const arm of arms) {
    for (const n of candidates) validateProfile(profile(arm, n));
    const native = profile(arm, arm === "prokbot" ? 32768 : 1000000);
    native.mode = "native";
    validateProfile(native);
    assert.throws(() => validateProfile({ ...native, mode: "no-clamp" }));
  }
  assert.throws(
    () => validateProfile({ ...profile(), mode: "native" }),
    /NATIVE_CLAMP/,
  );
  const partial = arms.slice(0, 2).map((arm) => ({
    arm,
    window: 64000,
    status: "FEASIBLE" as const,
    reason: "fixture",
  }));
  const { rows, common } = windowMatrix(partial);
  assert.equal(rows.length, 9);
  assert.equal(rows.filter((r) => r.status === "UNKNOWN").length, 7);
  assert.deepEqual(common, []);
  assert.deepEqual(
    windowMatrix([...partial, { ...partial[0], arm: "prokbot" }]).common,
    [64000],
  );
  assert.deepEqual(
    windowMatrix([
      ...partial,
      { ...partial[0], arm: "prokbot", status: "REJECTED" },
    ]).common,
    [],
  );
  assert.throws(() => windowMatrix([...partial, ...partial]), /INVALID/);
});
test("invalid capacity, extra fields, missing and conflicting auxiliary roles fail closed", () => {
  for (const patch of [
    { effectiveWindow: 64000 },
    { catalogWindow: 32000 },
    { catalogOutput: 4095 },
    { inputTokens: 4096 },
    { inputTokens: 32769 },
    { toolReserve: 2049 },
    { outputTokens: -1 },
    { outputTokens: 2.5 },
    { outputTokens: Infinity },
    { worldReserve: 1 },
    { role: "main" },
    { role: "helper" },
    { env: "secret" },
  ]) {
    const p = profile();
    Object.assign(p.roles[1], patch);
    assert.throws(() => validateProfile(p), /V3_/, JSON.stringify(patch));
  }
  for (const patch of [
    { target: 0.4 },
    { forced: 0.5 },
    { summaryRetryTokens: 1024 },
    { summaryRetryTokens: 8192 },
  ]) {
    const p = profile();
    Object.assign(p.secretary!, patch);
    assert.throws(() => validateProfile(p), /V3_/);
  }
  for (const n of [1024, 8192]) {
    const p = profile();
    p.roles[2].generation!.retryRequestOutputTokens = n;
    assert.throws(() => validateProfile(p), /V3_/);
  }
  const p = profile("pi");
  assert.throws(
    () => validateProfile({ ...p, roles: p.roles.slice(0, 1) }),
    /REQUIRED_ROLES/,
  );
  assert.throws(
    () => validateProfile({ ...p, summaryThreshold: 32768 }),
    /NATIVE_POLICY/,
  );
});
// Only this offline test may load an unpinned integration candidate. The
// runtime, source verifier and observer always use the repository gitlink.
function budgetTarget() {
  const { BENCHMARK_TEST_CORE_ROOT: root, BENCHMARK_TEST_CORE_SHA: commit } =
    process.env;
  if (root === undefined && commit === undefined) {
    const { v3 } = verifySources();
    return {
      root: path.join(repository, "sut/secretary-v3"),
      commit: v3.commit,
    };
  }
  assert.ok(root && commit && /^[a-f0-9]{40}$/.test(commit), "S_CANDIDATE_ID");
  deploymentGuard(root);
  noLinks(path.join(root, "src/pi_secretary/src/budget.ts"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  assert.equal(git("rev-parse", "--show-toplevel"), root);
  assert.equal(git("rev-parse", "HEAD"), commit);
  assert.ok(
    !git("status", "--porcelain", "--ignore-submodules=none"),
    "S_DIRTY_CANDIDATE",
  );
  assert.ok(
    /^(?:https:\/\/github\.com\/|git@github\.com:)ExplodeCode6324\/Secretary(?:\.git)?$/i.test(
      git("config", "--get", "remote.origin.url"),
    ),
    "S_CANDIDATE_ORIGIN",
  );
  const pi = readJSON(path.join(repository, "sut.v3.lock.json")).submodules[
    "src/pi_resource"
  ];
  assert.equal(git("rev-parse", "HEAD:src/pi_resource"), pi);
  assert.equal(git("-C", "src/pi_resource", "rev-parse", "HEAD"), pi);
  return { root, commit };
}

test("budget allowlist reaches Core in a separate process at 32k and 100k", () => {
  const target = budgetTarget();
  const small = secretaryProfile();
  for (const b of small.roles) b.safetyTokens = b.toolReserve = 2048;
  assert.equal(usableInput(small.roles[0]), 24576);
  for (const p of [small, secretaryProfile(100000)]) {
    const env = workerEnvironment(p, secretaryBudgetEnv(p));
    assert.equal(Object.keys(env).length, 32);
    const out = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        `
        import {budgetConfig,summaryOutputBudget,requestBudget} from "./src/pi_secretary/src/budget.ts";
        import {getModel} from "@earendil-works/pi-ai/compat";
        const model=getModel("deepseek","deepseek-flash");
        const rows=["main","task","summary","extraction","alignment"].map(role=>({
          role,model:model.id,provider:model.provider,config:budgetConfig(role),
          empty:requestBudget(model,[],{role}),
          ...(["summary","alignment"].includes(role)?{
            summary:[1,2].map(i=>summaryOutputBudget(model,i,role))
          }:{})
        }));
        const roles=rows.map(({role})=>({role,configured_budget:requestBudget(model,[],{role})}));
        console.log(JSON.stringify({rows,roles}));
      `,
      ],
      {
        cwd: target.root,
        encoding: "utf8",
        env: { PATH: process.env.PATH, ...env },
      },
    );
    const { rows, roles } = JSON.parse(out);
    for (const { config: r } of rows) {
      assert.equal(
        r.policy,
        p.policyVersion,
        "S_POLICY_VERSION " + target.commit,
      );
      if (p === small) {
        assert.equal(r.contextLimit, 32768);
        assert.equal(r.inputLimit, 28672);
        assert.equal(r.outputLimit, 4096);
        assert.equal(r.safetyTokens, 2048);
        assert.equal(r.normal, 0.6);
      }
    }
    assert.deepEqual(
      rows[2].summary,
      p === small ? [2048, 4096] : [8192, 16384],
    );
    assert.deepEqual(
      rows[4].summary,
      p === small ? [2048, 4096] : [4096, 8192],
    );
    // Independent empty computations only. A real overview must come from App.
    checkSettings(p, rows, { roles } as Parameters<typeof checkSettings>[2]);
    assert.deepEqual(budgetTarget(), target);
  }
});
test("lossless immutable plan, strict restriction cases, drift and finite phases", () => {
  const p = plan();
  const frozen = freezePlan(p);
  assert.ok(Object.isFrozen(frozen.plan.profile.roles[0]));
  assert.deepEqual(verifyPlan(frozen, p.hashes), frozen);
  assert.equal(
    freezePlan(Object.fromEntries(Object.entries(p).reverse())).freeze,
    frozen.freeze,
  );
  p.tools.push("read");
  assert.notEqual(freezePlan(p).freeze, frozen.freeze);
  assert.throws(() => verifyPlan({ ...frozen, plan: p }, p.hashes), /DRIFT/);
  for (const key of Object.keys(p.hashes))
    assert.throws(
      () => verifyPlan(frozen, { ...p.hashes, [key]: sha("drift") }),
      /DRIFT/,
    );
  freezePlan({ ...p, taskMode: "strict", restrictionCase: "explicit" });
  for (const patch of [
    { run: "../bad" },
    { repeat: 0 },
    { schema: "measurement-v2" },
    { taskMode: "strict" },
    { restrictionCase: "oops" },
    { semanticTime: "2026-02-29T00:00:00.000Z" },
    { profile: profile("pi") },
    { opportunities: [] },
    { opportunities: [...p.opportunities, ...p.opportunities] },
    { opportunities: [{ ...p.opportunities[0], maxSteps: 0 }] },
    { reset: { ...p.reset, carry: ["everything"] } },
  ])
    assert.throws(() => freezePlan({ ...p, ...patch }), /V3_/);
});
test("input whitelist, independent evidence, missing reasons, scope and verdict checks", () => {
  const input = {
    id: "A",
    kind: "input",
    sequence: 1,
    text: "note",
    route: "imported_note",
  };
  assertDelivery(input);
  for (const patch of [
    { key: "answer" },
    { kind: "probe" },
    { kind: "unscored" },
    { route: "fake" },
    { declaredInput: true },
    { toolCallId: "x" },
  ])
    assert.throws(() => assertDelivery({ ...input, ...patch }), /V3_/);
  const frozen = freezePlan(plan());
  const scope = {
    schema,
    run: "run-1",
    arm: "secretary",
    sample: "fixture",
    repeat: 1,
    phase: "after",
    sequence: 1,
    freeze: frozen.freeze,
  } as const;
  const na = { reason: "NOT_APPLICABLE", detail: "not a Task" } as const;
  const missing = { reason: "UNOBSERVED", detail: "no diagnostic id" } as const;
  const content = { sha256: hash, bytes: 7, mediaType: "text/plain" };
  const ref: EvidenceRef = {
    ...scope,
    kind: "wire",
    source: "script",
    sourceVersion: "1",
    at,
    session: { value: "s1" },
    task: na,
    execution: na,
    call: missing,
    watermark: na,
    content: { value: content },
  };
  assertEvidenceRef(ref, frozen);
  const event = { ...scope, at, watermark: na, evidence: [ref] };
  assertObservation(event, frozen);
  assertCheckpoint({ ...event, state: content, dispatch: "UNKNOWN" }, frozen);
  const verdict = {
    ...scope,
    status: "PASS",
    reason: "verified",
    item: "A",
    evidence: [ref],
  };
  assertVerdict(verdict, frozen);
  assert.throws(
    () =>
      assertVerdict({ ...verdict, evidence: [{ ...ref, content: missing }] }),
    /WITHOUT_EVIDENCE/,
  );
  for (const patch of [
    { arm: "pi" },
    { repeat: 2 },
    { freeze: hash },
    { sample: "other" },
    { run: "other" },
  ])
    assert.throws(
      () => assertObservation({ ...event, evidence: [{ ...ref, ...patch }] }),
      /MISMATCH/,
    );
  for (const patch of [
    { call: null },
    { execution: {} },
    { kind: "unverified" },
    { content: { value: { ...content, bytes: -1 } } },
  ])
    assert.throws(
      () => assertEvidenceRef({ ...ref, ...patch }),
      /EVIDENCE_INVALID/,
    );
});
test("v2 worker imports and mounts the historical pin only", () => {
  const root = path.join(
    repository,
    "test_case/online/benchmark/measurement/v2",
  );
  for (const name of fs.readdirSync(root).filter((n) => n.endsWith(".ts"))) {
    const source = fs.readFileSync(path.join(root, name), "utf8");
    assert.doesNotMatch(source, /secretary-v3|\.\.\/v3\//);
    if (name === "secretary-worker.ts")
      assert.match(source, /sut\/secretary\/src\/pi_secretary\/src\/app\.ts/);
  }
  assert.equal(verifySut().commit, verifySources().v2.commit);
});
test("isolated lock, URL, recursive pin, dirty ignored dependency, alias and package drift", (t) => {
  const local = path.join(repository, ".local/benchmark");
  fs.mkdirSync(local, { recursive: true });
  const base = fs.mkdtempSync(path.join(local, "v3-f-"));
  t.after(() => fs.rmSync(base, { force: true, recursive: true }));
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-C", cwd, ...args], {
      stdio: "pipe",
      encoding: "utf8",
    }).trim();
  git(base, "init", "-q");
  for (const file of [
    ".gitmodules",
    "sut.lock.json",
    "sut.v3.lock.json",
    "package.json",
    "package-lock.json",
  ])
    fs.copyFileSync(path.join(repository, file), path.join(base, file));
  const manifest = readJSON(path.join(base, "package.json"));
  for (const name of Object.keys({
    ...manifest.dependencies,
    ...manifest.devDependencies,
  })) {
    const pkg = path.join("node_modules", name, "package.json");
    fs.mkdirSync(path.dirname(path.join(base, pkg)), { recursive: true });
    fs.copyFileSync(path.join(repository, pkg), path.join(base, pkg));
  }
  for (const name of ["secretary", "secretary-v3"]) {
    for (const sub of ["", "src/pi_resource"]) {
      const dir = path.join("sut", name, sub);
      const orig = path.join(repository, dir);
      const dest = path.join(base, dir);
      git(base, "clone", "--shared", "--no-checkout", orig, dest);
      git(
        dest,
        "remote",
        "set-url",
        "origin",
        git(orig, "config", "remote.origin.url"),
      );
      git(dest, "checkout", "-q", "--detach", git(orig, "rev-parse", "HEAD"));
    }
    git(base, "add", "sut/" + name);
    git(path.join(base, "sut", name), "submodule", "init");
  }
  git(base, "submodule", "init");
  fs.writeFileSync(path.join(base, ".gitignore"), "node_modules/\n");
  git(base, "add", ".");
  git(
    base,
    "-c",
    "user.name=fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    "fixture",
  );
  assert.equal(
    sourceFingerprint(base).v3.commit,
    "ec24400a5b174a86322038fa36574f47fb9fa2eb",
  );
  const old = path.join(base, "sut.lock.json");
  fs.copyFileSync(path.join(base, "sut.v3.lock.json"), old);
  assert.throws(() => verifySources(base), /LOCK_INVALID/);
  fs.copyFileSync(path.join(repository, "sut.lock.json"), old);
  const pi = path.join(base, "sut/secretary/src/pi_resource");
  const url = git(pi, "config", "remote.origin.url");
  git(pi, "remote", "set-url", "origin", "https://example.invalid/other");
  assert.throws(() => verifySources(base), /MODULE_URL/);
  git(pi, "remote", "set-url", "origin", url);
  const ignored = path.join(pi, "node_modules");
  fs.mkdirSync(ignored);
  fs.writeFileSync(path.join(ignored, "drift"), "drift");
  assert.throws(() => verifySources(base), /DIRTY_MODULE/);
  fs.rmSync(ignored, { recursive: true });
  const alias = path.join(base, "alias");
  fs.symlinkSync(base, alias);
  assert.throws(() => verifySources(alias), /SYMLINK_PATH/);
  fs.unlinkSync(alias);
  const lock = path.join(base, "package-lock.json");
  const data = readJSON(lock);
  data.packages["node_modules/parse5"].version = "0";
  fs.writeFileSync(lock, JSON.stringify(data));
  assert.throws(() => verifySources(base), /DEPENDENCY_LOCK/);
  fs.copyFileSync(path.join(repository, "package-lock.json"), lock);
  git(
    path.dirname(path.dirname(pi)),
    "update-index",
    "--cacheinfo",
    "160000," + "a".repeat(40) + ",src/pi_resource",
  );
  assert.throws(() => verifySources(base), /MODULE_PIN/);
});
