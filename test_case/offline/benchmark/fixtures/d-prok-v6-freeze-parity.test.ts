import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { repository, sha } from "../../../online/benchmark/io.ts";
import { prokBotMemoryObserverSourceDigests } from "../../../online/benchmark/prokbot/runtime.ts";
import { operatorCommand, prepareOperatorChild } from "../../../online/benchmark/operator/cli.ts";
import { goWorkRoute } from "../../../online/benchmark/operator/comparison.ts";
import { bound, config } from "../../../online/benchmark/operator/files.ts";
import { comparisonConfigCommand } from "../../../online/benchmark/operator/native-profile.ts";
import { prokGoRoutingBinding } from "../../../online/benchmark/operator/prok-go-routing.ts";
import { prokObserverSource, prokReceiptSource } from "../../../online/benchmark/operator/native-runtime.ts";
import { prokV5Condition, prokV5System, prokV6Condition, prokV6System, prokZeroSettings } from "../../../online/benchmark/operator/prok-zero-reasoning.ts";
import policy from "../../../online/benchmark/operator/prok-v6-memory.json" with { type: "json" };

// Runs the same comparison-config and freeze handlers as the CLI against the installed
// pinned native runtime. Requires BENCHMARK_PROKBOT_CONFIG; does not start a trajectory.
for (const phase of ["smoke", "formal"] as const) test(`real ${phase} freeze differs only by the v6 observer, condition and rules`, async t => {
  assert.ok(process.env.BENCHMARK_PROKBOT_CONFIG, "Supply the isolated ProkBot runtime configuration");
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v6-freeze-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const freezes = [];
  for (const [system, condition] of [[prokV5System, prokV5Condition], [prokV6System, prokV6Condition]] as const) {
    const output = path.join(root, system + ".json");
    const generated = comparisonConfigCommand(["--system", system, "--phase", phase, "--cohort", "package-b-parity",
      "--rehearsal", "http://127.0.0.1:49152/chat/completions", "--work-profile", goWorkRoute.profile, "--output", output]);
    assert.equal(generated.system, system);
    assert.equal(generated.nativeCondition, condition);
    const freeze = await operatorCommand("freeze", ["--config", output]);
    assert.ok(freeze && "manifestPreview" in freeze && "digest" in freeze);
    assert.equal(freeze.manifestPreview?.config.comparison.nativeCondition, condition);
    const m = JSON.parse(JSON.stringify(prepareOperatorChild(config(output), false).m));
    assert.equal(freeze.digest, bound(m));
    assert.equal(m.config.comparison.nativeRuntime, bound(m.nativeRuntime));
    assert.equal(m.config.maxWorkloadCalls, phase === "smoke" ? 12 : 48);
    assert.equal(m.workLimits.contextTokens, 65_536);
    assert.equal(m.nativeWirePolicy?.main_chat.maxTokens, null);
    assert.equal(m.nativeWirePolicy?.memory_extraction.maxTokens, null);
    assert.equal(m.nativeOutputPolicy?.matchedReferenceTokens, 4_096);
    assert.deepEqual(prokZeroSettings(condition), { contextWindowTokens: 65_536, summaryThresholdTokens: 56_000 });
    freezes.push(m);
  }
  const [old, next] = freezes;
  assert.notEqual(old.config.comparison.nativeRuntime, next.config.comparison.nativeRuntime);
  assert.ok(!Object.hasOwn(old, "nativeV6MemoryPolicy"));
  assert.ok(!Object.hasOwn(old.nativeRuntime, "memoryObserver"));
  assert.ok(!Object.hasOwn(old.nativeSources, prokObserverSource));
  assert.ok(!Object.hasOwn(old.nativeSources, prokReceiptSource));
  assert.deepEqual(next.nativeV6MemoryPolicy, policy);
  assert.equal(next.nativeV6MemoryPolicy?.observeMemoryCompletion, true);
  const observer = next.nativeRuntime.memoryObserver;
  assert.deepEqual(observer, prokBotMemoryObserverSourceDigests());
  assert.equal(next.nativeSources[prokObserverSource], observer.observerSha256);
  for (const key of [prokObserverSource, prokReceiptSource])
    assert.equal(next.nativeSources[key], sha(fs.readFileSync(path.join(repository, "test_case/online/benchmark", key))));

  // The messages are identical apart from each generated smoke token. Verify the
  // derived reference digest before replacing just that token and digest for comparison.
  function stableSample(m: typeof old) {
    const at = m.config.comparison.release.checkedAt;
    assert.equal(new Date(at).toISOString(), at);
    m.config.comparison.release.checkedAt = "2000-01-01T00:00:00.000Z";
    if (phase === "smoke") {
      const sample = /\bD-SMOKE-[0-9A-F]{16}\b/.exec(m.config.timeline[0].text)?.[0];
      assert.ok(sample);
      const facts = m.config.timeline[1].reference.facts;
      assert.deepEqual(facts[0].equivalents, [sample]);
      assert.equal(m.referenceDigest, bound([m.config.timeline[1].reference]));
      const timeline = JSON.parse(JSON.stringify(m.config.timeline).replaceAll(sample, "D-SMOKE-0000000000000000"));
      m.config.timeline = timeline;
      m.suite.timeline = timeline;
      m.referenceDigest = bound([timeline[1].reference]);
    }
  }
  stableSample(old); stableSample(next);
  const { nativeV6MemoryPolicy: _rules, ...comparable } = next;
  const { memoryObserver: _pin, ...base } = next.nativeRuntime;
  assert.deepEqual(base, old.nativeRuntime);
  comparable.nativeRuntime = base;
  const { [prokObserverSource]: _observer, [prokReceiptSource]: _type, ...commonSources } = next.nativeSources;
  assert.deepEqual(commonSources, old.nativeSources);
  comparable.nativeSources = commonSources;
  comparable.config.comparison.nativeCondition = prokV5Condition;
  comparable.config.comparison.nativeRuntime = old.config.comparison.nativeRuntime;
  assert.deepEqual(comparable, old);

  const run = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", bot = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  assert.deepEqual(prokGoRoutingBinding(run, "package-b-parity", bot, prokV6Condition),
    prokGoRoutingBinding(run, "package-b-parity", bot, prokV5Condition));
});
