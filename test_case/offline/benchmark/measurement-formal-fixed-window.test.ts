/** D9 host admission only. No controller, SUT process or private materials. */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import {
  repository,
  sha,
  mkdir,
  writeJSON,
} from "../../online/benchmark/io.ts";
import {
  pairProfile,
  pairPolicy,
  windowVersion,
} from "../../online/benchmark/measurement/v3/pair.ts";
import {
  formalDigest,
  go,
  freezeFormal,
  verifyFrozen,
} from "../../online/benchmark/measurement/formal/contract.ts";
import {
  windowSchedule,
  version,
} from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  nativeEvidence,
  feedbackScope,
  captureBudgetVersion,
} from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import {
  selected,
  core,
} from "../../online/benchmark/measurement/formal/host/core.ts";
import { windowScope } from "../../online/benchmark/measurement/formal/host/sizing.ts";
import { freezeChoices } from "../../online/benchmark/measurement/formal/host/choices.ts";
import { validate } from "../../online/benchmark/measurement/formal/host/store.ts";
import {
  phaseOptions,
  contract,
  stopped,
  type WindowHeader,
} from "../../online/benchmark/measurement/formal/host/window.ts";
import {
  options as successor,
  type Header,
} from "../../online/benchmark/measurement/formal/host/campaign.ts";
import type { Variant } from "../../online/benchmark/measurement/formal/host/work.ts";

const h = sha("D9 fixture");
const old = "issue8-fixed-200000-v1";
import { prior as priorEvidence } from "./measurement-formal-prior-evidence.ts";
const common = {
  tools: ["sandbox_mail", "sandbox_task_registry", "sandbox_resource_read"],
  permissions: ["isolated", "resource-pages-v2"],
  adapter: h,
  initial: h,
  prompts: h,
  runtime: h,
};
function build(variant: Variant) {
  const runtime = sha(variant);
  return {
    ...common,
    runtime,
    profile: pairProfile(
      "prokbot",
      200000,
      variant === "original" ? undefined : variant,
    ),
    prokbotBuild: {
      variant,
      fingerprint: runtime,
      hostImageId: "sha256:" + h,
      manifestSha256: h,
    },
  };
}
const arms = (variant: Variant) => ({
  secretary: { ...common, profile: pairProfile("secretary", 200000) },
  prokbot: build(variant),
});
function header(): WindowHeader {
  const template = JSON.parse(
    fs.readFileSync(
      path.join(repository, "examples/formal/window.json"),
      "utf8",
    ),
  );
  delete template.credential;
  const config = validate({
    ...template,
    batch: "d9-test",
    route: {
      kind: "fixture",
      endpoint: "http://127.0.0.1:1/v1/chat/completions",
    },
  });
  const module = { commit: core, pi: "a".repeat(40), lock: h, dependencies: h };
  return {
    file: "fixture.json",
    config,
    digest: formalDigest(config),
    seed: h,
    choices: freezeChoices(build),
    source: {
      v3: module,
      v2: { ...module, commit: "b".repeat(40) },
      node: process.version,
      benchmark: "c".repeat(40),
      dependencies: h,
      sha256: h,
    },
    capacity: [
      { ...selected, peak: { headroom: 1, x: 189999, lowerBound: 199999 } },
    ],
  };
}

test("D9 stock, pair and diagnostic freezes preserve the same W4 workloads and bind both profiles", () => {
  const w = header();
  assert.deepEqual(windowScope, {
    windowPolicy: "issue8-fixed-200000-v2",
    window: 200000,
  });
  assert.deepEqual(feedbackScope, {
    isolation: "private-window-diagnostic-v2",
    version: pairPolicy,
    workload: windowVersion,
    ...windowScope,
  });
  assert.equal(captureBudgetVersion, "capture-budget-v1");
  assert.equal(w.choices.rule.windowPolicy, windowScope.windowPolicy);
  assert.equal(w.choices.rule.window, 200000);
  const stock = phaseOptions(w, "stock", "original", null, arms);
  const baseline = windowSchedule(stock);
  contract(baseline, "original", w);
  for (const variant of ["original", "native-budget-v1"] as const) {
    const pair = phaseOptions(w, "pair", variant, h, arms);
    const s = windowSchedule(pair);
    contract(s, variant, w);
    assert.equal(s.materials, baseline.materials);
    assert.deepEqual(s.manifest.timing, baseline.manifest.timing);
    assert.notEqual(
      s.manifest.conditions.policy,
      baseline.manifest.conditions.policy,
    );
    assert.notEqual(
      phaseOptions(w, "pair", variant, sha("foreign admission"), arms)
        .conditions.policy,
      pair.conditions.policy,
    );
    assert.equal(pair.conditions.arms.prokbot.profile.summaryThreshold, 136000);
    const diagnostic = windowSchedule({
      ...pair,
      batch: "d9-child",
      diagnostic: "issue8-diagnostic-v1",
    });
    assert.throws(() => contract(diagnostic, variant, w), /FORMAL_W_CONTRACT/);
    for (const run of [baseline, s, diagnostic]) {
      assert.equal(
        run.manifest.conditions.windowPolicy,
        windowScope.windowPolicy,
      );
      assert.equal(run.manifest.conditions.evidence, nativeEvidence);
      assert.equal(run.materials, s.materials);
      assert.equal(run.manifest.runs.length, 2);
      for (const r of run.manifest.runs) {
        const spec = run.select(r.run).spec;
        assert.equal(spec.windowPolicy, windowScope.windowPolicy);
        assert.equal(spec.bindings.policy, run.manifest.conditions.policy);
        assert.equal(spec.bindings.evidence, nativeEvidence);
        assert.equal(spec.plan.windowVersion, "issue8-private-window-v4");
        assert.equal(spec.plan.lifecyclePolicy, feedbackScope.version);
        assert.ok(
          spec.plan.profile.roles.every(
            (b) => b.effectiveWindow === 200000 && b.inputTokens === 200000,
          ),
        );
        const frozen = structuredClone(freezeFormal(spec));
        assert.equal(
          frozen.model.announced,
          "deepseek/deepseek-v4.1-flash-1214",
        );
        assert.equal(frozen.model.model, "deepseek-v4.1-flash");
        assert.equal(frozen.model.served, "deepseek-v4.1-flash");
        assert.equal(go.provider, "opencode-go");
        const oldAnnouncement = {
          ...frozen.model,
          announced: "deepseek/deepseek-v4.1-flash-1017",
        };
        const prior = { spec, auth: null, model: oldAnnouncement };
        assert.throws(
          () =>
            verifyFrozen({
              ...prior,
              freeze: formalDigest(prior),
            } as typeof frozen),
          /FREEZE_DRIFT/,
        );
      }
    }
  }
});

test("D9 rejects stale headers and rehashed stock settings before obtaining any operational arms", () => {
  const input = header();
  for (const delta of [
    { windowPolicy: undefined },
    { windowPolicy: old },
    { window: 128000, candidates: [128000] },
    { candidates: [128000, 200000] },
    { expansion: { reason: "HEALTHY_CAPACITY_OVERFLOW" } },
  ]) {
    const config = JSON.parse(JSON.stringify({ ...input.config, ...delta }));
    let read = false;
    assert.throws(
      () =>
        phaseOptions(
          { ...input, config, digest: formalDigest(config) },
          "stock",
          "original",
          null,
          () => {
            read = true;
            return arms("original");
          },
        ),
      /HOST_CONFIG|HOST_FIELDS/,
    );
    assert.equal(read, false);
  }
  for (const delta of [
    { windowPolicy: undefined },
    { windowPolicy: old },
    { window: 128000 },
    { closed: h },
    { configuration: h },
    { report: h },
    { expansion: {} },
  ]) {
    const capacity = JSON.parse(
      JSON.stringify([{ ...input.capacity[0], ...delta }]),
    );
    assert.throws(
      () =>
        phaseOptions({ ...input, capacity }, "stock", "original", null, arms),
      /FORMAL_W_CAPACITY/,
    );
  }
  for (const variant of ["original", "native-budget-v1"] as const) {
    for (const change of ["threshold", "role"]) {
      assert.throws(
        () =>
          freezeChoices((v) => {
            const a = build(v);
            if (v === variant) {
              if (change === "threshold") a.profile.summaryThreshold = 87040;
              else a.profile.roles.at(-1)!.effectiveWindow = 128000;
            }
            return a;
          }),
        /VARIANT_DRIFT/,
      );
    }
  }
  assert.throws(
    () => phaseOptions(input, "stock", "native-budget-v1", null, arms),
    /W_ADMISSION/,
  );
  assert.throws(
    () => phaseOptions(input, "pair", "original", null, arms),
    /W_ADMISSION/,
  );
});

test("D9 stopped replay rejects missing markers, obsolete evidence and a policy splice even with self-consistent manifests", (t) => {
  const base = path.join(repository, ".local/benchmark");
  mkdir(base);
  const dir = fs.mkdtempSync(path.join(base, "d9-manifest-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const w = header();
  const admission = {
    variant: "original",
    excluded: [],
    rejection: null,
    digest: h,
  };
  writeJSON(path.join(dir, "admission.json"), admission);
  for (const name of ["stock", "pair"] as const) {
    const opts = phaseOptions(
      w,
      name,
      "original",
      name === "pair" ? formalDigest(admission) : null,
      arms,
    );
    const save = (delta: object) => {
      const conditions = JSON.parse(
        JSON.stringify({ ...opts.conditions, ...delta }),
      );
      const options = { ...opts, conditions };
      const { manifest, schedule } = windowSchedule(options);
      writeJSON(path.join(dir, name + "-manifest.json"), {
        options,
        schedule,
        manifest,
      });
      return stopped(dir, name, w, "original");
    };
    assert.equal(save({}).schedule, windowSchedule(opts).schedule);
    assert.throws(() => save({ windowPolicy: undefined }), /FORMAL_W_CONTRACT/);
    for (const evidence of [
      priorEvidence.I9,
      priorEvidence.C9,
      priorEvidence.preview,
    ])
      assert.throws(() => save({ evidence }), /FORMAL_W_EVIDENCE/);
    assert.throws(() => save({ policy: sha("other") }), /FORMAL_W_MANIFEST/);
    assert.throws(() => save({ tooling: h }), /FORMAL_W_MANIFEST/);
  }
});

test("D9 E1 and E2 bind the admitted scope and both profiles without adding a W marker to non-W specs", () => {
  const w = header();
  for (const purpose of ["preflight", "formal"] as const) {
    const gate = {
      scope: {
        ...windowScope,
        core,
        version,
        benchmark: w.source.benchmark,
        selectionHash: h,
      },
      source: w.source,
      variant: "original",
      arms: arms("original"),
      decision: h,
      cold: { windowReceipt: h },
    };
    // Only the fields consumed by the pure options builder. No judge or data reader.
    const input = {
      gate,
      config: {
        purpose,
        prior: {
          window: { batch: w.config.batch, decision: h, selectionHash: h },
        },
        batch: "test-" + purpose,
        semanticTime: w.config.semanticTime,
        deadline: w.config.deadline,
      },
      seed: h,
      profile: { fixture: true },
      root: "fixture",
    } as unknown as Header;
    const a = successor(input, arms);
    assert.equal("windowPolicy" in a.conditions, false);
    assert.equal(a.conditions.evidence, nativeEvidence);
    for (const delta of [
      { windowPolicy: undefined },
      { windowPolicy: old },
      { window: 128000 },
    ]) {
      const invalid = JSON.parse(JSON.stringify(input)) as Header;
      Object.assign(invalid.gate.scope, delta);
      assert.throws(() => successor(invalid, arms), /FORMAL_W_SCOPE/);
    }
    const prior = structuredClone(input);
    prior.gate.arms.secretary.profile = pairProfile("secretary", 128000);
    assert.throws(() => successor(prior, () => prior.gate.arms), /ARM_DRIFT/);
    const other = structuredClone(input);
    Object.assign(other.gate.scope, { selectionHash: sha("other") });
    assert.throws(() => successor(other, arms), /FORMAL_PRIVATE_HANDOFF/);
    for (const delta of [
      { cold: { windowReceipt: sha("other") } },
      { decision: sha("other") },
      {
        source: { v3: { commit: "0cf1b6f703485298998689cb74fd36e6f7c4058a" } },
      },
    ]) {
      const stale = structuredClone(input);
      Object.assign(stale.gate, delta);
      assert.throws(() => successor(stale, arms), /FORMAL_PRIVATE_HANDOFF/);
    }
    Object.assign(other.config.prior.window, { selectionHash: sha("other") });
    Object.assign(other.gate.cold, { windowReceipt: sha("other") });
    assert.notEqual(
      successor(other, arms).conditions.policy,
      a.conditions.policy,
    );
  }
});
