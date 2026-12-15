import assert from "node:assert/strict";
import test from "node:test";
import { fullCutSources } from "../../online/benchmark/measurement/formal/secretary/sources.ts";
const input = process.env.H3S_SOURCE_SEALS;
test(
  "sealed Secretary text input sources are bound through the prior watermark, owner and extraction proof",
  { skip: !input },
  (t) => {
    const runs = JSON.parse(input!) as [string, string][];
    assert.ok(runs.length > 0);
    for (const [run, digest] of runs) {
      const cuts = fullCutSources(run, digest);
      assert.ok(cuts.length > 0);
      for (const cut of cuts) {
        assert.ok(
          cut.total > 0 &&
            cut.covered === cut.total &&
            cut.original <= cut.covered &&
            cut.upperTransaction <= cut.watermark,
        );
        t.diagnostic(JSON.stringify({ run, ...cut }));
      }
      assert.throws(() => fullCutSources(run, "0".repeat(64)));
    }
  },
);
