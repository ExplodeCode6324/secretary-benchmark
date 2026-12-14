import assert from "node:assert/strict";
import test from "node:test";
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { auditPrivateMaterials } from "../../online/benchmark/measurement/formal/materials/index.ts";
import {
  copyTree,
  deploymentGuard,
  inventory,
  mkdir,
  read,
  repository,
  sha,
} from "../../online/benchmark/io.ts";

function fixture() {
  const base = join(repository, ".local/benchmark");
  deploymentGuard(repository, base);
  mkdir(base);
  return mkdtempSync(join(base, "test-h1-"));
}
test("H1 rejects outside, aliased, linked and permissive input before compilation", (t) => {
  const root = fixture();
  t.after(() => rmSync(root, { recursive: true }));
  assert.throws(
    () => auditPrivateMaterials(repository),
    /OUTSIDE_BENCHMARK_ROOT/,
  );
  const dir = join(root, "g");
  mkdir(dir);
  const alias = join(root, "alias");
  symlinkSync(dir, alias);
  assert.throws(
    () => auditPrivateMaterials(alias + "/../g"),
    /H1_NONCANONICAL/,
  );
  assert.throws(() => auditPrivateMaterials(alias), /SYMLINK_PATH/);
  chmodSync(dir, 0o755);
  assert.throws(() => auditPrivateMaterials(dir), /H1_PRIVATE_MODE/);
  chmodSync(dir, 0o700);
  const input = join(dir, "member");
  writeFileSync(input, "synthetic", { mode: 0o600 });
  linkSync(input, join(dir, "duplicate"));
  assert.throws(() => auditPrivateMaterials(dir), /UNSAFE_TREE_ENTRY/);
});

test(
  "H1 restores the exact two-arm C3 subsequence, checkpoints, sources and C1/C2 revisions",
  { skip: !process.env.V3_PRIVATE_PACK },
  () => {
    const a = auditPrivateMaterials(process.env.V3_PRIVATE_PACK!);
    assert.equal(
      sha(JSON.stringify(a, null, 2) + "\n"),
      "2aa38738436ea9407fc9467e4a73d221de3c6308269e74ae67ce2c9f4a080a4b",
    );
    assert.equal(a.members.length, 74);
    assert.equal(a.preflight.runs.length, 12);
    assert.equal(a.preflight.keys.length, 56);
    assert.equal(a.formal.runs.length, 216);
    assert.equal(a.formal.keys.length, 810);
    assert.equal(a.formal.keys.filter((k) => k.run === null).length, 12);
    const pilot = new Set(a.preflight.runs.map((r) => r.id));
    assert.ok(a.formal.runs.every((r) => !pilot.has(r.id)));
    for (const arm of a.selected) {
      for (const repeat of [1, 2, 3]) {
        const rows = a.formal.keys.filter(
          (k) => k.arm === arm && k.repeat === repeat,
        );
        assert.equal(new Set(rows.map((k) => k.qid)).size, 135);
      }
    }
    const byId = (id: string) => a.coverage.find((e) => e.id === id)!;
    assert.equal(a.coverage.length, 48);
    assert.equal(a.coverage.filter((e) => e.hasRule).length, 8);
    assert.equal(byId("M1-06").tagged.length, 1);
    assert.equal(byId("TRK-R").indexed.length, 115);
    assert.deepEqual(byId("TRK-R").tagged, byId("TRK-SEP").tagged);
    assert.equal(byId("TRK-X").tagged.length, 7);
    assert.equal(a.tracks.X, 20);
    assert.equal(a.revisions.filter((r) => r.promptChanged).length, 130);
    assert.equal(a.revisions.filter((r) => r.branchChanged).length, 36);
    assert.equal(
      a.revisions.filter((r) => r.checksBefore !== r.checksAfter).length,
      64,
    );
    assert.equal(a.weakSourceCount, 1);
    const c16 = a.conditions.filter((c) =>
      c.capabilities.some((k) => k.startsWith("C16-")),
    );
    assert.equal(c16.length, 4);
    assert.equal(new Set(c16.map((q) => q.binding?.branch)).size, 1);
    assert.ok(c16.every((c) => c.binding?.visibleInputs === 75));
    const r03 = a.conditions.filter((c) => c.episode === "B2-R-03");
    assert.equal(new Set(r03.map((q) => q.binding?.branch)).size, 5);
    const action = r03.find((q) => q.instrument === "action")!;
    assert.deepEqual(
      r03
        .filter((q) => q.binding?.branch === action.binding?.branch)
        .map((q) => q.instrument),
      ["action", "effect"],
    );
    const tiers = a.conditions.filter((c) => /^B2-R-07[SML]$/.test(c.episode));
    assert.equal(tiers.length, 36);
    assert.equal(new Set(tiers.map((q) => q.contractSha256)).size, 12);
    assert.doesNotMatch(
      JSON.stringify(a),
      /"(?:prompt|reference|answer|text|candidate_response|expected_outcome)":/,
    );
  },
);

test(
  "H1 refuses an extra member or a changed byte in any of 74 inputs",
  { skip: !process.env.V3_PRIVATE_PACK },
  (t) => {
    const src = resolve(process.env.V3_PRIVATE_PACK!);
    const { members } = auditPrivateMaterials(src);
    const root = fixture();
    t.after(() => rmSync(root, { recursive: true }));
    const clone = join(root, "copy");
    copyTree(src, clone, inventory(src));
    for (const m of members) {
      const path = join(clone, m.path);
      const original = read(path);
      writeFileSync(path, Buffer.concat([original, Buffer.of(0)]));
      assert.throws(() => auditPrivateMaterials(clone), /V3_PRIVATE_HASH/);
      writeFileSync(path, original);
    }
    writeFileSync(join(clone, "extra"), "synthetic", { mode: 0o600 });
    assert.throws(() => auditPrivateMaterials(clone), /H1_INVENTORY/);
  },
);
