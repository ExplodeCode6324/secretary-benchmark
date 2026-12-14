import test from "node:test";
import assert from "node:assert/strict";
import { matrix, workload } from "../../../scripts/issue8-capacity.ts";
import { adoption, capacity, coreFloor, liveW02 } from "../../../scripts/issue8-traces.ts";

test("Secretary Main already counts the unused World balance and reserves output once", () => {
  const c = capacity(true, "main", 55283, 16924, 8192, 4096, 5793);
  assert.deepEqual(
    [c.usable, c.need, c.floor, c.remaining, c.lastTier],
    [82712, 72571, 71128, 27429, 72571],
  );
  assert.equal(capacity(true, "main", 51000, 56000, 8192, 4096, 0).need, 73288);
  assert.equal(capacity(true, "main", 82713, 16924, 8192, 4096, 5793).remaining, -1);
  assert.throws(() => capacity(true, "task", 30000, 7200, 4096, 4096, 1), /CAPACITY_ROLE/);
  assert.throws(() => capacity(true, "task", 30000, 7200, 4096, 0, 0), /CAPACITY_ROLE/);
  assert.throws(() => capacity(true, "main", 30000, 7200, null, 4096, 0), /CAPACITY_CAP/);
});
test("fixed-call floors solve integer safety, including the 2048 crossover", () => {
  for (const n of [1, 38911, 38912, 38913, 67571, 73962, 129697, 300160]) {
    const f = coreFloor(n),
      fits = (w: number) => w >= n + Math.max(2048, Math.ceil(w / 20));
    assert.ok(fits(f) && !fits(f - 1));
  }
});
test("all three deployments keep the seven Core tiers distinct", () => {
  const m = matrix();
  assert.deepEqual(
    m.map((x) => [x.window, x.roles.length, x.threshold, x.revised]),
    [
      [100000, 7, 68000, true],
      [64000, 7, 51000, false],
      [32768, 7, 24000, false],
    ],
  );
  assert.deepEqual(
    m.map((x) => x.roles[0].usable),
    [82712, 48512, 18432],
  );
  assert.deepEqual(
    m.map((x) => x.roles.find((r) => r.role === "summary" && r.retry)?.output),
    [16384, 16384, 15360],
  );
  const s = capacity(true, "summary", 80000, 20000, 8192, 0, 0);
  assert.equal(s.need, 93192);
  assert.equal(s.lastTier, 101384);
  assert.equal(capacity(true, "alignment", 12000, 7000, 8192, 0, 0).lastTier, 25192);
});
test("ProkBot counts tools in the prompt, stock remains conditional and review is separate", () => {
  const c = capacity(false, "summary", 76777, 76777, 4096, 0, 0);
  assert.deepEqual([c.need, c.remaining, c.floor], [80873, 19127, 80873]);
  assert.equal(capacity(false, "main", 76777, 76777, null, 0, 0).cap, null);
  assert.equal(capacity(false, "approval", 16334, 16334, 16000, 0, 0).need, 32334);
  assert.equal(capacity(false, "verification", 28000, 28000, 4096, 0, 0).need, 32096);
  assert.throws(() => capacity(false, "main", 5000, 5000, 16000, 0, 0), /CAPACITY_CAP/);
});
test("summary adoption cannot discount a larger same-turn continuation or invent a missing follow-up", () => {
  const rows = ["summary", "main", "main", "summary", "main"].map((role, i) => ({
    role,
    seq: i + 1,
    need: [80100, 82800, 62000, 74900, 75900][i],
  }));
  const first = { request: 1, adopted: 3, retained: ["tail"], windowTail: 3, valid: true };
  const last = { ...first, request: 4, adopted: null, valid: false };
  assert.deepEqual(
    adoption([first, last], rows).map((a) => [a.verified, a.peakUntilAdopted, a.after]),
    [
      [true, 82800, 62000],
      [false, 75900, null],
    ],
  );
  assert.throws(() => adoption([{ ...first, adopted: 1 }], rows), /CAPACITY_ADOPTION/);
});
const root = process.env.V3_PRIVATE_PACK;
test(
  "H1 audit, H4 W3/E1/E2, private cumulative leaders and contingent resources",
  { skip: !root },
  () => {
    const { tables, resource } = workload(root!);
    assert.deepEqual(
      tables.map((t) => [t.rows.length, t.deliveries]),
      [
        [2, 58],
        [12, 504],
        [216, 4854],
      ],
    );
    assert.equal(Math.ceil(Array.from(resource).length / 2048), 50);
    for (const t of tables.slice(1))
      for (const arm of ["secretary", "prokbot"]) {
        const rows = t.rows.filter((r) => r.arm === arm);
        assert.equal(rows.reduce((a, b) => (a.cl100k > b.cl100k ? a : b)).branch, "BR-R08-B");
        assert.equal(Math.max(...rows.map((r) => r.bytes)), 245325);
        assert.equal(Math.max(...rows.map((r) => r.optionalBytes)), 210786);
      }
  },
);

test("an unsent fixed Main preflight must rescale safety at a larger window", () => {
  const blocked = capacity(true, "main", 104637, 0, 8192, 4096, 5793);
  assert.deepEqual([blocked.need, blocked.remaining, blocked.floor], [121925, -21925, 123079]);
  const remaining = (w: number) => w - Math.ceil(w / 20) - 12288 - blocked.input;
  assert.deepEqual([123078, 123079, 128000].map(remaining), [-1, 0, 4675]);
});
const liveRoot = process.env.ISSUE8_W02_ROOT;
test(
  "W02 binds provider usage and the unsent preflight to the sealed Core watermark",
  { skip: !liveRoot },
  () => {
    const live = liveW02(liveRoot!);
    assert.deepEqual([live.cursor, live.total, live.deliveries, live.calls], [8, 34, 8, 30]);
    assert.deepEqual(live.cumulative, { prompt: 286517, estimate: 824693, wireBytes: 927866 });
    assert.deepEqual(live.provider, {
      cached: 126208,
      output: 37177,
      reasoning: 28693,
      peakTotal: 37047,
      peakWithReserves: 46143,
    });
    assert.deepEqual([live.peak.seq, live.peak.need, live.peak.remaining], [29, 91020, 8980]);
    assert.deepEqual(live.stalled, [179, 209]);
    assert.deepEqual(live.cuts, [99, 182, 264, 335]);
    assert.deepEqual(
      [live.blocked.sent, live.blocked.input, live.blocked.floor, live.blocked.withoutLastReply],
      [false, 104637, 123079, 89236],
    );
  },
);
