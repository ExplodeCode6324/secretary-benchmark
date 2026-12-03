import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sha } from "../../../online/benchmark/io.ts";
import { verifyBundle } from "../../../online/benchmark/operator/bundle.ts";
import { operatorCommand } from "../../../online/benchmark/operator/cli.ts";
import { openSeal, seal } from "../../../online/benchmark/operator/files.ts";
import { prokV6Condition, prokV7Condition, prokV8Condition } from "../../../online/benchmark/operator/prok-zero-reasoning.ts";

// Real-exported-bundle tamper control for v8 (run by scheduler after integration).
// Supply BENCHMARK_PROKBOT_V8_BUNDLE (an actual exported formal v8 bundle, or a smoke bundle
// paired with BENCHMARK_PROKBOT_V8_FORMAL_BUNDLE for the target-disabled regrade control).
function resealMember(bundleDir: string, memberName: string, mutate: (data: any) => void) {
  const file = path.join(bundleDir, memberName);
  const data = openSeal(file);
  mutate(data);
  fs.rmSync(file);
  seal(file, data);
  const indexFile = path.join(bundleDir, "bundle.json");
  const index = openSeal(indexFile);
  index.members[memberName] = sha(fs.readFileSync(file));
  fs.rmSync(indexFile);
  seal(indexFile, index);
}

async function withDisabledEndpoints<T>(fn: () => Promise<T>): Promise<T> {
  const savedTarget = process.env.BENCHMARK_DISABLE_TARGET;
  const savedJudge = process.env.BENCHMARK_DISABLE_JUDGE;
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  process.env.BENCHMARK_DISABLE_JUDGE = "1";
  try {
    return await fn();
  } finally {
    if (savedTarget === undefined) delete process.env.BENCHMARK_DISABLE_TARGET;
    else process.env.BENCHMARK_DISABLE_TARGET = savedTarget;
    if (savedJudge === undefined) delete process.env.BENCHMARK_DISABLE_JUDGE;
    else process.env.BENCHMARK_DISABLE_JUDGE = savedJudge;
  }
}

test("actual exported v8 bundle rejects tampered nativeMaintenance, nativeValidationFeedback, and cross-version downgrade on report", async (t) => {
  const source = process.env.BENCHMARK_PROKBOT_V8_BUNDLE ?? process.env.BENCHMARK_PROKBOT_V8_FORMAL_BUNDLE;
  assert.ok(source, "Set BENCHMARK_PROKBOT_V8_BUNDLE to an actual exported v8 bundle directory");
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v8-real-tamper-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const exec = verifyBundle(source);
  assert.equal(exec.manifest.config.comparison?.nativeCondition, prokV8Condition);
  const memberName = fs.existsSync(path.join(source, "smoke.json"))
    ? "smoke.json"
    : fs.existsSync(path.join(source, "grades/original/accounting.json"))
      ? "grades/original/accounting.json"
      : "incomplete.json";
  const maintPattern = memberName === "smoke.json" ? /PROKBOT_V6_SMOKE_MAINTENANCE_DIFFERS/ : /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/;
  const fbPattern = memberName === "smoke.json" ? /PROKBOT_V7_SMOKE_FEEDBACK_DIFFERS/ : /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/;

  const replay1 = path.join(root, "replay-1");
  const replay2 = path.join(root, "replay-2");
  await withDisabledEndpoints(async () => {
    await operatorCommand("report", ["--bundle", source, "--grade", "original", "--output", replay1]);
    await operatorCommand("report", ["--bundle", source, "--grade", "original", "--output", replay2]);
  });
  for (const name of ["report.json", "report.md"]) {
    assert.ok(fs.readFileSync(path.join(replay1, name)).equals(fs.readFileSync(path.join(replay2, name))), name);
  }

  const maintCopy = path.join(root, "maint-tampered");
  fs.cpSync(source, maintCopy, { recursive: true });
  resealMember(maintCopy, memberName, (doc) => {
    if (Array.isArray(doc.comparison?.nativeMaintenance) && doc.comparison.nativeMaintenance.length > 0) {
      doc.comparison.nativeMaintenance[0].maintenance =
        doc.comparison.nativeMaintenance[0].maintenance === "AUTONOMOUS_INSERTED" ? "EMPTY_PROPOSAL_COMPLETED" : "AUTONOMOUS_INSERTED";
    } else {
      doc.comparison.nativeMaintenance = [{ sequence: 1, maintenance: "AUTONOMOUS_INSERTED" }];
    }
  });
  await withDisabledEndpoints(async () => {
    await assert.rejects(
      operatorCommand("report", ["--bundle", maintCopy, "--grade", "original", "--output", path.join(root, "maint-out")]),
      maintPattern,
    );
  });

  const fbCopy = path.join(root, "fb-tampered");
  fs.cpSync(source, fbCopy, { recursive: true });
  resealMember(fbCopy, memberName, (doc) => {
    if (Array.isArray(doc.comparison?.nativeValidationFeedback?.calls) && doc.comparison.nativeValidationFeedback.calls.length > 0) {
      const current = doc.comparison.nativeValidationFeedback.calls[0].admission;
      doc.comparison.nativeValidationFeedback.calls[0].admission =
        current === "NATIVE_INVALID_SEND_TEXT_CONTENT" ? "NATIVE_INVALID_SEND_TEXT_URL" : "NATIVE_INVALID_SEND_TEXT_CONTENT";
    } else {
      doc.comparison.nativeValidationFeedback.admitted += 1;
    }
  });
  await withDisabledEndpoints(async () => {
    await assert.rejects(
      operatorCommand("report", ["--bundle", fbCopy, "--grade", "original", "--output", path.join(root, "fb-out")]),
      fbPattern,
    );
  });

  for (const [label, targetCond, dropFb] of [
    ["v8-to-v7", prokV7Condition, false],
    ["v8-to-v6", prokV6Condition, true],
  ] as const) {
    const downgradeCopy = path.join(root, "downgrade-" + label);
    fs.cpSync(source, downgradeCopy, { recursive: true });
    resealMember(downgradeCopy, memberName, (doc) => {
      doc.comparison.nativeCondition = targetCond;
      if (dropFb) delete doc.comparison.nativeValidationFeedback;
    });
    await withDisabledEndpoints(async () => {
      await assert.rejects(
        operatorCommand("report", ["--bundle", downgradeCopy, "--grade", "original", "--output", path.join(root, "dg-" + label)]),
        maintPattern,
      );
    });
  }
});

test("actual exported formal v8 bundle rejects tampered nativeMaintenance, nativeValidationFeedback, and cross-version downgrade on target-disabled regrade BEFORE judge dispatch", async (t) => {
  const candidate = process.env.BENCHMARK_PROKBOT_V8_FORMAL_BUNDLE ?? process.env.BENCHMARK_PROKBOT_V8_BUNDLE;
  assert.ok(candidate, "Set BENCHMARK_PROKBOT_V8_FORMAL_BUNDLE (or BENCHMARK_PROKBOT_V8_BUNDLE) to an actual exported formal v8 bundle");
  const exec = verifyBundle(candidate);
  assert.equal(exec.manifest.config.comparison?.nativeCondition, prokV8Condition);
  assert.equal(exec.manifest.config.comparison?.phase, "formal", "Target-disabled regrade control requires an actual exported formal v8 bundle");
  assert.ok(fs.existsSync(path.join(candidate, "grades/original/accounting.json")), "Formal bundle must include grades/original/accounting.json");

  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "prok-v8-real-regrade-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const beforeGrades = fs.readdirSync(path.join(candidate, "grades")).sort();

  const maintCopy = path.join(root, "maint-tampered");
  fs.cpSync(candidate, maintCopy, { recursive: true });
  resealMember(maintCopy, "grades/original/accounting.json", (acc) => {
    if (Array.isArray(acc.comparison?.nativeMaintenance) && acc.comparison.nativeMaintenance.length > 0) {
      acc.comparison.nativeMaintenance[0].maintenance =
        acc.comparison.nativeMaintenance[0].maintenance === "AUTONOMOUS_INSERTED" ? "EMPTY_PROPOSAL_COMPLETED" : "AUTONOMOUS_INSERTED";
    } else {
      acc.comparison.nativeMaintenance = [{ sequence: 1, maintenance: "AUTONOMOUS_INSERTED" }];
    }
  });
  await withDisabledEndpoints(async () => {
    await assert.rejects(
      operatorCommand("regrade", ["--bundle", maintCopy]),
      /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/,
    );
  });
  assert.deepEqual(fs.readdirSync(path.join(maintCopy, "grades")).sort(), beforeGrades);

  const fbCopy = path.join(root, "fb-tampered");
  fs.cpSync(candidate, fbCopy, { recursive: true });
  resealMember(fbCopy, "grades/original/accounting.json", (acc) => {
    if (Array.isArray(acc.comparison?.nativeValidationFeedback?.calls) && acc.comparison.nativeValidationFeedback.calls.length > 0) {
      const current = acc.comparison.nativeValidationFeedback.calls[0].admission;
      acc.comparison.nativeValidationFeedback.calls[0].admission =
        current === "NATIVE_INVALID_SEND_TEXT_CONTENT" ? "NATIVE_INVALID_SEND_TEXT_URL" : "NATIVE_INVALID_SEND_TEXT_CONTENT";
    } else {
      acc.comparison.nativeValidationFeedback.admitted += 1;
    }
  });
  await withDisabledEndpoints(async () => {
    await assert.rejects(
      operatorCommand("regrade", ["--bundle", fbCopy]),
      /PROKBOT_V7_REPORT_FEEDBACK_DIFFERS/,
    );
  });
  assert.deepEqual(fs.readdirSync(path.join(fbCopy, "grades")).sort(), beforeGrades);

  for (const [label, targetCond, dropFb] of [
    ["v8-to-v7", prokV7Condition, false],
    ["v8-to-v6", prokV6Condition, true],
  ] as const) {
    const downgradeCopy = path.join(root, "downgrade-" + label);
    fs.cpSync(candidate, downgradeCopy, { recursive: true });
    resealMember(downgradeCopy, "grades/original/accounting.json", (acc) => {
      acc.comparison.nativeCondition = targetCond;
      if (dropFb) delete acc.comparison.nativeValidationFeedback;
    });
    await withDisabledEndpoints(async () => {
      await assert.rejects(
        operatorCommand("regrade", ["--bundle", downgradeCopy]),
        /PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS/,
      );
    });
    assert.deepEqual(fs.readdirSync(path.join(downgradeCopy, "grades")).sort(), beforeGrades);
  }
});
