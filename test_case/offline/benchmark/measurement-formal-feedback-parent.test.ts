/** Exercise the real dual-disabled parent reader, including both H2 seals and
 * registry, without starting a controller, installing a runtime or sending. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import type { WindowOptions } from "../../online/benchmark/measurement/formal/schedule/index.ts";

import {prior as oldEvidence} from "./measurement-formal-prior-evidence.ts";

test("D9 sealed strict W admission permits one new independent P slot only", async (t) => {
  const scratch = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "c9-")),
  );
  const temp = path.join(scratch, "runner");
  const home = path.join(scratch, "home");
  fs.mkdirSync(home, { mode: 0o700 });
  t.after(() => fs.rmSync(scratch, { recursive: true }));
  const code = "test_case/online/benchmark";
  fs.cpSync(
    new URL("../../online/benchmark/", import.meta.url),
    path.join(temp, code),
    { recursive: true },
  );
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  fs.copyFileSync(
    path.join(root, "package.json"),
    path.join(temp, "package.json"),
  );
  fs.symlinkSync(
    path.join(root, "node_modules"),
    path.join(temp, "node_modules"),
    "dir",
  );
  const original = process.env;
  process.env = {
    ...original,
    BENCHMARK_DISABLE_TARGET: "1",
    BENCHMARK_DISABLE_JUDGE: "1",
  };
  // Substitute the disposable test root and two external inventory probes.
  // Do not replace any proof, schedule, projection or authorization reader.
  const probes = Symbol.for("C9-probes");
  const hooks = registerHooks({
    resolve(name, ctx, next) {
      const result = next(name, ctx);
      for (const [suffix, key] of [
        ["/online/benchmark/io.ts", "repository"],
        ["/v3/source.ts", "sourceFingerprint"],
        ["/formal/host/core.ts", "capacities"],
      ]) {
        if (!result.url.endsWith(suffix)) continue;
        const src =
          "export * from " +
          JSON.stringify(result.url + "?original") +
          ";export const " +
          key +
          "=globalThis[Symbol.for('C9-probes')]." +
          key;
        return {
          shortCircuit: true,
          url: "data:text/javascript," + encodeURIComponent(src),
        };
      }
      return result;
    },
  });
  t.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, probes);
    process.env = original;
  });
  const pinFields = {
    pi: "a".repeat(40),
    lock: "a".repeat(64),
    dependencies: "b".repeat(64),
  };
  Reflect.set(globalThis, probes, {
    repository: temp,
    capacities: () => capacity,
    sourceFingerprint: () => source,
  });
  const { core, selected } =
    await import("../../online/benchmark/measurement/formal/host/core.ts");
  const capacity = [
    { ...selected, peak: { headroom: 1, x: 189999, lowerBound: 199999 } },
  ];
  const facts = {
    v3: { ...pinFields, commit: core },
    v2: { ...pinFields, commit: "b".repeat(40) },
    benchmark: "a".repeat(40),
    node: process.version,
    dependencies: pinFields.dependencies,
  };
  const { repository, sha, mkdir, writeJSON, inventory } =
    await import("../../online/benchmark/io.ts");
  assert.equal(repository, temp);
  const source = { ...facts, sha256: sha(JSON.stringify(facts)) };
  const {
    pairPolicy,
    workPolicy,
    opportunityPolicy,
    approvalPolicy,
    windowVersion,
    pairProfile,
  } = await import("../../online/benchmark/measurement/v3/pair.ts");
  const { formalRoot, verifyFormal } =
    await import("../../online/benchmark/measurement/formal/journal.ts");
  const { formalDigest } =
    await import("../../online/benchmark/measurement/formal/contract.ts");
  const { windowSchedule } =
    await import("../../online/benchmark/measurement/formal/schedule/index.ts");
  const { area, create, pin, external } =
    await import("../../online/benchmark/measurement/formal/host/store.ts");
  const { freezeChoices } =
    await import("../../online/benchmark/measurement/formal/host/choices.ts");
  const { ids, admission, readWindow, phaseOptions } =
    await import("../../online/benchmark/measurement/formal/host/window.ts");
  const { readDiagnosticParent, freshDeadline } =
    await import("../../online/benchmark/measurement/formal/host/diagnostic-window.ts");
  const registry =
    await import("../../online/benchmark/measurement/formal/host/registry.ts");
  const { stock } = await import("./measurement-formal-feedback-stock.ts");
  const {
    journal,
    sealJournal,
    feedbackSchedule: schedule,
    h,
    endpoint,
  } = await import("./measurement-formal-feedback-journal.ts");
  const { feedbackFixture, failure } =
    await import("./measurement-formal-feedback-fixture.ts");
  assert.equal(area, path.join(temp, ".local/benchmark/formal-host-v1"));
  const { conditions, timing } = schedule.manifest;
  const { secretary, prokbot } = conditions.arms;
  const runtime = sha("revised");
  const choices = freezeChoices((variant) =>
    variant === "original"
      ? prokbot
      : {
          ...prokbot,
          runtime,
          profile: pairProfile("prokbot", selected.window, variant),
          prokbotBuild: {
            ...prokbot.prokbotBuild!,
            variant,
            fingerprint: runtime,
          },
        },
  );
  const liveDeadline = "2099-01-01T00:00:00.000Z";
  const slots = () =>
    fs.readdirSync(area).filter((n) => n.startsWith("slot-")).length;
  for (const [name, oldStock, oldPair, fault] of [
    ...Object.entries(oldEvidence).flatMap(([key,pin])=>[
      ["pair-"+key, "", pin, ""],
      ["stock-"+key, pin, "", ""],
    ]),
    ["not-stopped", "", "", "pg"],
    ["current", "", "", ""],
  ] as const) {
    const batch = "d9-" + name.toLowerCase();
    const child = batch + "-child";
    const dir = create(batch);
    const file = path.join(dir, "input.json");
    const route = { kind: "fixture" as const, endpoint };
    const semanticTime = "2025-01-01T00:00:00.000Z";
    writeJSON(file, {
      version: pairPolicy,
      purpose: "window",
      workload: windowVersion,
      window: selected.window,
      windowPolicy: selected.windowPolicy,
      expansion: null,
      candidates: [selected.window],
      workPolicy,
      opportunityPolicy,
      approvalPolicy,
      batch,
      route,
      coreRoot: temp,
      semanticTime,
      deadline: liveDeadline,
    });
    const header = {
      ...external(file),
      source,
      choices,
      capacity,
      seed: h,
    };
    const digest = pin(dir, "window", header);
    const [probe, failed, untouched] = ids(batch);
    const stage = (
      phase: "stock" | "pair",
      evidence: string,
      receipt: string | null = null,
    ) => {
      const variant = phase === "stock" ? "original" : "native-budget-v1";
      const base = phaseOptions(header, phase, variant, receipt, () => ({
        secretary,
        prokbot: choices[variant],
      }));
      const options: WindowOptions = {
        ...base,
        conditions: { ...base.conditions, evidence },
      };
      const s = windowSchedule(options);
      pin(dir, phase + "-manifest", {
        options,
        manifest: s.manifest,
        schedule: s.schedule,
      });
      const id = phase === "stock" ? probe : failed;
      registry.reserve(dir, s, id);
      const root = formalRoot(id);
      mkdir(root);
      function sealStock() {
        const log = journal(root, 1, "", s);
        stock(log, "");
        return sealJournal(root, log);
      }
      const seal =
        phase === "stock"
          ? sealStock()
          : feedbackFixture(root, fault, false, s);
      const v = verifyFormal(root, seal);
      assert.equal(v.wire.size, phase === "stock" ? 0 : 3);
      assert.equal(v.state, "FAILED");
      pin(dir, id + "-freeze", v.frozen);
      pin(dir, id + "-seal", {
        id,
        freeze: v.frozen.freeze,
        digest: seal,
        result: v.seal.result,
      });
      pin(dir, id + "-failure", {
        reason: v.failure!.reason,
        digest: v.failure!.digest,
        first: v.failure,
        head: v.head,
        pending: v.pending,
      });
      return { options, s, v };
    };
    const stockRow = stage("stock", oldStock || conditions.evidence);
    const decision = admission(header, dir, stockRow.s);
    assert.equal(decision.variant, "native-budget-v1");
    pin(dir, "admission", decision);
    const pair = stage(
      "pair",
      oldPair || conditions.evidence,
      formalDigest(decision),
    );
    pin(dir, "work-account", { auth: null });
    pin(dir, "work-version", { returned: "UNKNOWN" });
    const parent = {
      batch,
      header: digest,
      stock: stockRow.v.digest,
      arms: [pair.v.digest],
      verdict: pair.v.digest,
    };
    const config = (p: object = parent) => {
      const f = path.join(
        temp,
        ".local/benchmark/config",
        formalDigest(p) + ".json",
      );
      writeJSON(f, {
        version: registry.diagnostic,
        purpose: "diagnostic-window",
        batch: child,
        parent: p,
      });
      return f;
    };
    const request = config();
    const snapshot = inventory(area);
    if (oldPair || oldStock) {
      assert.throws(
        () => readWindow(batch, pair.v.digest),
        /FORMAL_W_EVIDENCE/,
      );
      assert.throws(() => readDiagnosticParent(request), /FORMAL_W_EVIDENCE/);
      assert.equal(registry.successor(batch), null);
      assert.deepEqual(inventory(area), snapshot);
      continue;
    }
    const strict = readWindow(batch, pair.v.digest);
    assert.equal(strict.status, "INCOMPLETE");
    assert.ok(
      "resumable" in strict && !strict.resumable && !("selection" in strict),
    );
    assert.ok("isolation" in strict && "calls" in strict);
    assert.equal(strict.first?.reason, failure);
    assert.equal(strict.pending, pair.v.pending);
    assert.equal(strict.recovery, null);
    assert.equal(strict.calls, 3);
    assert.equal(strict.isolation.retry, null);
    if (fault) {
      assert.throws(() => readDiagnosticParent(request), /FORMAL_UNRECONCILED/);
      assert.equal(registry.successor(batch), null);
      assert.deepEqual(inventory(area), snapshot);
      continue;
    }
    for (const [change, reason] of [
      [{ header: h }, /DIAGNOSTIC_PARENT/],
      [{ stock: h }, /DIAGNOSTIC_STOCK/],
      [{ arms: [h] }, /DIAGNOSTIC_ARM_SEAL/],
      [{ verdict: h }, /DIAGNOSTIC_STOP/],
    ] as const) {
      assert.throws(
        () => readDiagnosticParent(config({ ...parent, ...change })),
        reason,
      );
    }
    const { basis } = readDiagnosticParent(request);
    assert.equal(basis.route.kind, "fixture");
    freshDeadline(basis.deadline);
    assert.throws(() => freshDeadline(timing.deadline), /FORMAL_EXPIRED/);
    assert.deepEqual(basis.missing, [untouched]);
    assert.equal(basis.rows.length, 1);
    const [row] = basis.rows;
    assert.equal(row.id, failed);
    assert.equal(row.origin, "strict");
    assert.equal(row.status, "FAIL");
    assert.equal(row.result, "INCOMPLETE");
    assert.deepEqual(row.first, pair.v.failure);
    assert.deepEqual(row.issues, [failure]);
    assert.equal(row.calls, strict.calls);
    for (const [key, value] of Object.entries(strict.isolation))
      assert.deepEqual(Reflect.get(row, key), value);
    assert.equal(row.safe, true);
    assert.equal(row.feedback?.sent, false);
    assert.deepEqual(row.blockers, []);
    assert.equal(basis.gates[0].status, "FAIL");
    assert.ok(basis.gates.slice(1).every((g) => g.status === "BLOCKED"));
    assert.deepEqual(inventory(area), snapshot);
    // Exercise only the ledger operations on the admitted untouched slot.
    // No H2 run is started. Simulate interruption immediately after reserve.
    const options: WindowOptions = {
      ...pair.options,
      batch: child + "-diag",
      diagnostic: registry.diagnostic,
    };
    const diag = windowSchedule(options);
    const id = diag.manifest.runs[1].run;
    const next = diag.select(id).spec;
    assert.equal(next.track, "diagnostic");
    assert.equal(next.windowPolicy, selected.windowPolicy);
    assert.equal(next.plan.arm, "prokbot");
    assert.deepEqual(diag.manifest.conditions, basis.conditions);
    for (const prev of [
      pair.s.select(untouched),
      pair.s.select(failed),
      stockRow.s.select(probe),
    ])
      assert.notEqual(next.bindings.domain, prev.spec.bindings.domain);
    const before = slots();
    const childDir = create(child);
    registry.link(batch, child, registry.diagnostic, basis, true);
    registry.reserve(childDir, diag, id, untouched);
    registry.registered(childDir, diag, id, untouched);
    assert.equal(slots(), before + 1);
    assert.throws(
      () => readDiagnosticParent(request),
      /FORMAL_ALREADY_ATTEMPTED/,
    );
    assert.throws(
      () => registry.reserve(childDir, diag, id, untouched),
      /FORMAL_DANGLING_SLOT/,
    );
    assert.throws(
      () => registry.reserve(childDir, diag, id, failed),
      /FORMAL_SLOT_CONFLICT/,
    );
    assert.throws(
      () => registry.link(batch, "other", registry.diagnostic, basis, true),
      /FORMAL_SUCCESSOR_EXISTS/,
    );
    const reopened = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        `
      import assert from "node:assert/strict";
      import {readFileSync} from "node:fs";
      import {windowSchedule} from "./test_case/online/benchmark/measurement/formal/schedule/batch.ts";
      import {folder} from "./test_case/online/benchmark/measurement/formal/host/store.ts";
      import {openBatch, reserve} from "./test_case/online/benchmark/measurement/formal/host/registry.ts";
      const {batch, child, id, untouched, options} = JSON.parse(readFileSync(0, "utf8"));
      const diag = windowSchedule(options);
      assert.throws(() => openBatch(batch), /FORMAL_HANDOFF_FINAL/);
      assert.throws(() => reserve(folder(child), diag, id, untouched), /FORMAL_DANGLING_SLOT/);
    `,
      ],
      {
        cwd: temp,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          TMPDIR: scratch,
          BENCHMARK_DISABLE_TARGET: "1",
          BENCHMARK_DISABLE_JUDGE: "1",
        },
        input: JSON.stringify({ batch, child, id, untouched, options }),
        encoding: "utf8",
        timeout: 30000,
      },
    );
    assert.equal(reopened.status, 0, reopened.stderr);
    assert.equal(slots(), before + 1);
    assert.equal(fs.existsSync(formalRoot(untouched)), false);
    assert.equal(fs.existsSync(formalRoot(id)), false);
    assert.deepEqual(readWindow(batch, pair.v.digest), strict);
  }
});
