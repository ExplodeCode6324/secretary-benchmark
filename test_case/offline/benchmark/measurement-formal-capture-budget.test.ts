import assert from "node:assert/strict";
import test from "node:test";
import {
  modelPolicy,
  requestBudget,
} from "../../../sut/secretary-v3/src/pi_secretary/src/budget.ts";
import { roleModel } from "../../../sut/secretary-v3/src/pi_secretary/src/model.ts";
import { fingerprintHash } from "../../../sut/secretary-v3/src/pi_secretary/src/request-fingerprint.ts";
import {
  captureBudget,
  captureModel,
  checkCaptureModel,
} from "../../online/benchmark/measurement/formal/secretary/capture-budget.ts";
import { secretaryBudgetEnv } from "../../online/benchmark/measurement/v3/config.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { inspectRequest } from "../../online/benchmark/measurement/v3/runtime/script.ts";
import { authorizeCall } from "../../online/benchmark/measurement/v3/secretary/budget.ts";
import { verifySources } from "../../online/benchmark/measurement/v3/source.ts";
import {
  captureReadback,
  mappedModel,
} from "./measurement-formal-capture-budget.ts";

import { core } from "../../online/benchmark/measurement/formal/host/core.ts";
import { fixedWindow } from "../../online/benchmark/measurement/formal/contract.ts";
const profile = pairProfile("secretary", fixedWindow);
const firstUrl = "http://127.0.0.1:1/v1";
const nextUrl = "http://127.0.0.1:2/v1";
const rejected = { message: "FORMAL_CAPTURE_BUDGET" };

function freeze(value: unknown) {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) freeze(v);
    Object.freeze(value);
  }
}

// One change per independent copy, including every array entry, nested
// catalog value, missing null, and key order of a nontrivial object.
function* variants<T extends object>(
  original: T,
  prefix = "",
): Generator<[string, T]> {
  for (const [key, value] of Object.entries(original)) {
    const name = prefix + key;
    function replace(next: unknown): [string, T] {
      const copy = structuredClone(original);
      Reflect.set(copy, key, next);
      return [name, copy];
    }
    if (value === null) {
      const copy = structuredClone(original);
      Reflect.deleteProperty(copy, key);
      yield [name + ":omit", copy];
      yield replace("changed");
    } else if (value === undefined) {
      yield replace(null);
      yield replace({ temperature: 0 });
    } else if (typeof value === "object") {
      yield replace(null);
      if (Array.isArray(value)) yield replace([...value, "extra"]);
      else if (Object.keys(value).length > 1)
        yield replace(Object.fromEntries(Object.entries(value).reverse()));
      for (const [label, changed] of variants(value, name + ".")) {
        yield [label, replace(changed)[1]];
      }
    } else if (key === "off") {
      yield replace(null);
    } else
      yield replace(
        typeof value === "boolean"
          ? !value
          : typeof value === "number"
            ? value - 1
            : value + "-changed",
      );
  }
}

test("D9 recursive source pins match the reviewed Core and Pi", () => {
  const { commit, pi } = verifySources().v3;
  assert.equal(commit, core);
  assert.equal(pi, "16787ad5b2dc748047f314ca1bfe7708f30f54f3");
});
test("pinned Core roleModel retains both frozen models and exact modelPolicy bytes", (t) => {
  for (const role of ["main", "task"] as const) {
    const b = profile.roles.find((r) => r.role === role)!;
    const model = mappedModel("<capture>");
    const before = structuredClone(model);
    freeze(model);
    const wrapped = roleModel(model, "offline", role);
    assert.equal(wrapped.model, model);
    assert.deepEqual(model, before);
    const projected = modelPolicy(wrapped.model);
    assert.deepEqual(Object.keys(projected.thinkingLevelMap!), [
      "off",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    assert.equal(projected.thinkingLevelMap!.off, "none");
    assert.equal(projected.samplingParams, undefined);
    assert.equal(
      Object.hasOwn(JSON.parse(JSON.stringify(projected)), "samplingParams"),
      false,
    );
    assert.equal(JSON.stringify(projected), JSON.stringify(captureModel(b)));
    assert.equal(
      fingerprintHash(projected),
      "0c88310d4f53da5df5b51a5650d145689fb9b90134df82ce24e86575d37b3036",
    );
    checkCaptureModel(projected);
    let count = 0;
    for (const [label, mutation] of variants(projected)) {
      assert.throws(() => checkCaptureModel(mutation), rejected, label);
      count++;
    }
    t.diagnostic(role + " model mutations rejected: " + count);
  }
});

// Digests of [role, Core policy ID] in role order, computed offline with
// the literal <capture> address. Neither raw endpoint nor service is needed.
test("D9 and 128000 controls have distinct stable five-role budget IDs and cannot borrow readbacks", () => {
  const control = pairProfile("secretary", 128000);
  for (const [p, other, golden] of [
    [
      profile,
      control,
      "151d1cbfe6e0852ac9c0983c1c86eb51aea4bfc6324cc3ad1afaf09837d5efaa",
    ],
    [
      control,
      profile,
      "111f0de90f079d77f5a565ebf9f79c10d36814d654a2606a935f00db245fa7aa",
    ],
  ] as const) {
    const stable = captureReadback(p, "<capture>");
    assert.equal(stable.length, 5);
    assert.equal(
      fingerprintHash(stable.map((r) => [r.role, r.empty.policy_id])),
      golden,
    );
    for (const url of [firstUrl, nextUrl]) {
      const rows = captureReadback(p, url);
      const projected = captureBudget(p, rows, url);
      assert.equal(
        fingerprintHash(projected.map((r) => [r.role, r.stable])),
        golden,
      );
      assert.throws(() => captureBudget(other, rows, url), rejected);
      assert.throws(() => captureBudget(other, rows), rejected);
    }
  }
});

test("two captures reproduce five real Core IDs each, with only the address normalized", () => {
  const stable = captureReadback(profile, "<capture>");
  const first = captureBudget(
    profile,
    captureReadback(profile, firstUrl),
    firstUrl,
  );
  const rows = captureReadback(profile, nextUrl);
  const next = captureBudget(profile, rows, nextUrl);
  assert.deepEqual(next, captureBudget(profile, rows));
  assert.throws(() => captureBudget(profile, rows, firstUrl), rejected);
  assert.equal(next.length, 5);
  for (const [i, row] of rows.entries()) {
    assert.deepEqual(next[i], {
      role: row.role,
      raw: row.empty.policy_id,
      stable: stable[i].empty.policy_id,
    });
    assert.equal(first[i].stable, next[i].stable);
    assert.notEqual(first[i].raw, next[i].raw);
  }
});

test("a resumed worker cannot authorize changed policy inputs by rehashing them", (t) => {
  captureBudget(profile, captureReadback(profile, firstUrl), firstUrl);
  const resumed = captureReadback(profile, nextUrl);
  const projected = modelPolicy(mappedModel(nextUrl));
  for (const [i, row] of resumed.entries()) {
    const input = {
      config: row.config,
      role: row.role,
      policy: row.empty.generation_policy!,
      output: row.empty.effective_output_tokens,
      model: projected,
      vision_profile: undefined,
    };
    assert.equal(fingerprintHash(input), row.empty.policy_id);
    let count = 0;
    for (const [label, altered] of variants(input)) {
      const rows = structuredClone(resumed);
      const worker = rows[i];
      worker.role = altered.role;
      worker.config = altered.config;
      Object.assign(worker.empty, {
        role: altered.role,
        generation_policy: altered.policy,
        effective_output_tokens: altered.output,
        policy_id: fingerprintHash(altered),
      });
      assert.notEqual(worker.empty.policy_id, row.empty.policy_id, label);
      assert.throws(
        () => captureBudget(profile, rows, nextUrl),
        rejected,
        label,
      );
      // Even the original valid raw ID must not conceal altered visible bytes.
      if (!label.startsWith("model") && label !== "vision_profile") {
        worker.empty.policy_id = row.empty.policy_id;
        assert.throws(
          () => captureBudget(profile, rows, nextUrl),
          rejected,
          label,
        );
        assert.throws(() => captureBudget(profile, rows), rejected, label);
      }
      count++;
    }
    t.diagnostic(row.role + " rehashed mutations rejected: " + count);
  }
});

test("invalid role sets, limits, tiers, vision and raw IDs fail before accepting a boot", () => {
  const rows = captureReadback(profile, nextUrl);
  const reject = (r: typeof rows) => {
    assert.throws(() => captureBudget(profile, r, nextUrl), rejected);
    assert.throws(() => captureBudget(profile, r), rejected);
  };
  reject([]);
  reject(rows.slice(1));
  reject([...rows, rows[0]]);
  reject([rows[1], ...rows.slice(1)]);
  reject(rows.toReversed());
  for (const i of rows.keys()) {
    for (const change of [
      { vision_profile_id: fingerprintHash("vision") },
      { policy_id: "bad" },
      { catalog_context_window: 128000 },
      { catalog_max_output_tokens: 128000 },
      { occupancy: 1 },
      { tool_reserve_tokens: 1 },
      { world_reserve_tokens: 1 },
    ]) {
      const copy = structuredClone(rows);
      Object.assign(copy[i].empty, change);
      reject(copy);
    }
    const tier = structuredClone(rows);
    tier[i].summary = rows[i].summary?.toReversed() ?? [1, 2];
    reject(tier);
    const changed = structuredClone(profile);
    changed.roles[i].provider = "deepseek";
    assert.throws(() => captureBudget(changed, rows, nextUrl), rejected);
  }
});

test("initial, retry and narrowed Summary calls retain their own Core policies", () => {
  const original = process.env;
  const model = mappedModel(nextUrl);
  const rows = captureReadback(profile, nextUrl);
  const index = rows.findIndex((r) => r.role === "summary");
  const ids = new Set<string>();
  process.env = {
    BENCHMARK_DISABLE_TARGET: "1",
    BENCHMARK_DISABLE_JUDGE: "1",
    ...secretaryBudgetEnv(profile),
  };
  try {
    for (const tier of ["initial", "retry"] as const)
      for (const maxTokens of [undefined, 2048]) {
        const budget = requestBudget(model, [], {
          role: "summary",
          tier,
          maxTokens,
        });
        const body = {
          model: model.id,
          messages: [{ role: "system", content: "CONSCIOUSNESS:" }],
          max_tokens: budget.effective_output_tokens,
          thinking: { type: "disabled" },
        };
        const call = {
          id: "offline",
          role: "summary",
          state: "IN_FLIGHT",
          model: { provider: model.provider, model: model.id, api: model.api },
          budget,
          request_evidence: {
            status: "available",
            reference: { content_version: fingerprintHash(body) },
          },
          wire_generation: {
            output_field: "max_tokens",
            output_tokens: body.max_tokens,
            thinking_type: "disabled",
            reasoning_effort: null,
          },
        } as Parameters<typeof authorizeCall>[1];
        assert.equal(
          authorizeCall(profile, call, inspectRequest("secretary", 1, body)),
          "offline",
        );
        ids.add(budget.policy_id);
        const copy = structuredClone(rows);
        copy[index].empty = budget;
        if (tier === "initial" && !maxTokens)
          captureBudget(profile, copy, nextUrl);
        else
          assert.throws(() => captureBudget(profile, copy, nextUrl), rejected);
      }
  } finally {
    process.env = original;
  }
  assert.equal(ids.size, 4);
});
