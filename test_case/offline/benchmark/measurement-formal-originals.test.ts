import test from "node:test";
import assert from "node:assert/strict";
import { classifyOriginal } from "../../online/benchmark/measurement/formal/secretary/originals.ts";

test("designated input identity, matching bytes, projected sources and pointers remain independent", () => {
  const base = {
    observed: true,
    bound: true,
    resident: true,
    sameUserMessage: true,
    literal: true,
    projected: 0,
    pointer: false,
  };
  const classify = (overrides: Partial<typeof base>) =>
    classifyOriginal({ ...base, ...overrides });
  assert.equal(classify({}).designated, "PRESENT");
  for (const x of [
    { resident: false },
    { bound: false },
    { observed: false },
    { sameUserMessage: false },
  ]) {
    const copy = classify(x);
    assert.equal(copy.designated, "UNRESOLVED");
    assert.equal(copy.cold, "PREREQUISITE_NOT_MET");
  }
  const gone = {
    resident: false,
    sameUserMessage: false,
    literal: false,
    pointer: true,
  };
  assert.deepEqual(classify(gone), {
    designated: "ABSENT",
    cold: "NO_LITERAL",
    pointerOnly: true,
  });
  assert.deepEqual(classify({ ...gone, projected: 1 }), {
    designated: "ABSENT",
    cold: "UNRESOLVED",
    pointerOnly: false,
  });
  assert.equal(classify({ ...gone, observed: false }).designated, "UNRESOLVED");
  assert.equal(classify({ ...gone, bound: false }).pointerOnly, false);
});
