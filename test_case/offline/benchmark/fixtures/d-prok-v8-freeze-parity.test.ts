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
import {
  prokV6Condition,
  prokV6System,
  prokV7Condition,
  prokV7System,
  prokV8Condition,
  prokV8System,
  prokZeroSettings,
} from "../../../online/benchmark/operator/prok-zero-reasoning.ts";
import v6Policy from "../../../online/benchmark/operator/prok-v6-memory.json" with { type: "json" };
import v7Policy from "../../../online/benchmark/operator/prok-v7-feedback.json" with { type: "json" };
import v8Policy from "../../../online/benchmark/operator/prok-v8-feedback.json" with { type: "json" };

// Runs the real comparison-config and freeze handlers against the installed pinned native
// runtime. Requires BENCHMARK_PROKBOT_CONFIG; does not start a trajectory or call a model.
for (const phase of ["smoke", "formal"] as const) {
  test(`real ${phase} v6/v7/v8 freeze differs only by condition and separate frozen feedback policy`, async (t) => {
    assert.ok(process.env.BENCHMARK_PROKBOT_CONFIG, "Supply the isolated ProkBot runtime configuration");
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v8-freeze-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const freezes = [];
    for (const [system, condition] of [
      [prokV6System, prokV6Condition],
      [prokV7System, prokV7Condition],
      [prokV8System, prokV8Condition],
    ] as const) {
      const output = path.join(root, system + ".json");
      const generated = comparisonConfigCommand([
        "--system", system,
        "--phase", phase,
        "--cohort", "package-b-v8-parity",
        "--rehearsal", "http://127.0.0.1:49152/chat/completions",
        "--work-profile", goWorkRoute.profile,
        "--output", output,
      ]);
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
    const [v6, v7, v8] = freezes;
    assert.equal(Object.hasOwn(v6, "nativeV7FeedbackPolicy"), false);
    assert.equal(Object.hasOwn(v6, "nativeV8FeedbackPolicy"), false);
    assert.equal(Object.hasOwn(v7, "nativeV8FeedbackPolicy"), false);
    assert.equal(Object.hasOwn(v8, "nativeV7FeedbackPolicy"), false, "v8 manifest must not carry nativeV7FeedbackPolicy");
    assert.deepEqual(v6.nativeV6MemoryPolicy, v6Policy);
    assert.deepEqual(v7.nativeV6MemoryPolicy, v6Policy);
    assert.deepEqual(v8.nativeV6MemoryPolicy, v6Policy);
    assert.deepEqual(v7.nativeV7FeedbackPolicy, v7Policy);
    assert.deepEqual(v8.nativeV8FeedbackPolicy, v8Policy);
    assert.equal(v8.nativeV8FeedbackPolicy?.nativeValidationFeedback, true);
    assert.equal(v8.nativeV8FeedbackPolicy?.feedbackMode, "v8");

    // Observer runtime, observer/receipt sources and operator implementation bindings are identical across v6/v7/v8.
    assert.equal(v8.config.comparison.nativeRuntime, v6.config.comparison.nativeRuntime);
    assert.equal(v8.config.comparison.nativeRuntime, v7.config.comparison.nativeRuntime);
    assert.deepEqual(v8.nativeRuntime, v6.nativeRuntime);
    assert.deepEqual(v8.nativeRuntime, v7.nativeRuntime);
    assert.deepEqual(v8.nativeRuntime.memoryObserver, prokBotMemoryObserverSourceDigests());
    assert.deepEqual(v8.nativeSources, v6.nativeSources);
    assert.deepEqual(v8.nativeSources, v7.nativeSources);
    for (const key of [prokObserverSource, prokReceiptSource]) {
      assert.equal(v8.nativeSources[key], sha(fs.readFileSync(path.join(repository, "test_case/online/benchmark", key))));
    }
    for (const file of ["prok-v6-memory.json", "prok-v7-feedback.json", "prok-v7-feedback.ts", "prok-v8-feedback.json", "prok-v8-feedback.ts"]) {
      assert.equal(
        v8.implementation[file],
        sha(fs.readFileSync(path.join(repository, "test_case/online/benchmark/operator", file))),
      );
    }

    function stableSample(m: typeof v6) {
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
    stableSample(v6);
    stableSample(v7);
    stableSample(v8);

    const { nativeV8FeedbackPolicy: _v8Rules, ...comparableToV6 } = v8;
    comparableToV6.config.comparison.nativeCondition = prokV6Condition;
    assert.deepEqual(comparableToV6, v6);

    const { nativeV7FeedbackPolicy: _v7Rules, ...v7Base } = v7;
    v7Base.config.comparison.nativeCondition = prokV6Condition;
    assert.deepEqual(comparableToV6, v7Base);

    const run = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const bot = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    assert.deepEqual(
      prokGoRoutingBinding(run, "package-b-v8-parity", bot, prokV8Condition),
      prokGoRoutingBinding(run, "package-b-v8-parity", bot, prokV7Condition),
    );
    assert.deepEqual(
      prokGoRoutingBinding(run, "package-b-v8-parity", bot, prokV8Condition),
      prokGoRoutingBinding(run, "package-b-v8-parity", bot, prokV6Condition),
    );
  });
}
