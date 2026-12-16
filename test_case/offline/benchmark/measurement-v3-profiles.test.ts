import {
  parseConfig,
  profile,
  compileInputs,
} from "../../online/benchmark/measurement/v3/runner.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const h = "a".repeat(64);
test("Independent v3 examples start at stock 128000/87040 and preserve alternate explicit profiles", () => {
  const path = "examples/measurement-v3/prokbot-default.json";
  const example = JSON.parse(readFileSync(path, "utf8"));
  assert.throws(() => parseConfig(example));
  const input = { ...example, pairSeed: h };
  const [sample] = parseConfig(input).samples;
  assert.equal(sample.window, 128000);
  assert(!Object.hasOwn(input.samples[0], "window"));
  const stock = profile(sample);
  assert.deepEqual(stock, pairProfile("prokbot"));
  assert.equal(stock.prokbotVariant, undefined);
  assert.equal(stock.workPolicy, "off-v1");
  assert.equal(stock.summaryThreshold, 87040);
  assert.deepEqual(
    stock.roles.map((r) => r.outputTokens),
    [4096, 4096, 4096, 16000],
  );
  const revised = { ...sample, prokbotVariant: "native-budget-v1" as const };
  assert.equal(profile(revised).prokbotVariant, revised.prokbotVariant);
  assert.throws(() => parseConfig({ ...input, samples: [sample, revised] }));
  assert.throws(() =>
    parseConfig({ ...input, windowVersion: "issue8-private-window-v3" }),
  );
  const single = (window: number) =>
    parseConfig({ ...input, samples: [{ ...sample, window }] });
  const explicit = single(150000);
  assert.equal(profile(explicit.samples[0]).summaryThreshold, 102000);
  assert.throws(
    () => compileInputs(explicit, "not-frozen"),
    /RB_FROZEN_WINDOW/,
  );
  assert.throws(() => single(100000));
  const prior = pairProfile("prokbot", 100000);
  assert.equal(prior.workPolicy, undefined);
  assert.equal(prior.summaryThreshold, 68000);
});
