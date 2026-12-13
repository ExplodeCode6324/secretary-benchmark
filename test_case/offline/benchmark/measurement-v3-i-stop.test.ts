import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { mkdir, readJSON, repository, sha } from "../../online/benchmark/io.ts";
import {
  parseConfig,
  planFor,
  type Inputs,
} from "../../online/benchmark/measurement/v3/runner.ts";
import {
  capacities,
  replaySample,
} from "../../online/benchmark/measurement/v3/report.ts";
import {
  begin,
  seal,
  budgetCheck,
  inspectRequest,
  type WireCapture,
  type Run,
} from "../../online/benchmark/measurement/v3/runtime/index.ts";
import { windowCheck } from "../../online/benchmark/measurement/v3/native/index.ts";

// Exercise the real writer, dispatcher, seal verifier and report reducer.
// The observed prefix is synthetic and contains no private data or live calls.
function prefix(run: Run) {
  const profile = run.frozen.plan.profile;
  const pos = { phase: "source", sequence: 2 };
  const wire: WireCapture[] = [];
  for (const role of ["main", "helper"] as const) {
    const seq = wire.length + 1,
      id = "wire-" + seq;
    const body = {
      model: "deepseek-flash",
      max_tokens: 4096,
      messages: [{ role: "user", content: "history-1" }],
    };
    const budget = budgetCheck(
      profile,
      { ...inspectRequest("pi", seq, body), role },
      32,
    );
    const meta = {
      ...pos,
      sourceVersion: "fixture",
      kind: "wire" as const,
      call: { value: id },
    };
    const record = (part: string, value: unknown) =>
      run.record({ ...meta, source: "capture." + part }, value);
    const item = {
      role,
      seq,
      id,
      startedAt: new Date().toISOString(),
      http: 200,
      complete: true,
      stream: false,
      tools: [],
      assistantToolCalls: [],
      budget,
      maxTokens: 4096,
      usage: { prompt_tokens: 32, completion_tokens: 1 },
      jsonSha256: sha(JSON.stringify(body)),
      request: record("request", body),
      response: record("response", {}),
    };
    wire.push({ ...item, body, receipt: record("receipt", item) });
  }
  assert.equal(windowCheck(profile, wire).status, "FEASIBLE");
  return wire;
}

type Reason = "DEV_INPUT_UNVERIFIED" | "CAPACITY_BLOCKED" | "RECOVERY_BLOCKED";
async function sealedStop(reason: Reason, marker: Reason = reason) {
  const native = reason === "DEV_INPUT_UNVERIFIED";
  const config = readJSON(
    path.join(repository, "examples/measurement-v3/secretary-capacity.json"),
  );
  if (native) config.samples[0].arm = "pi";
  const inputs = {
    run: "offline-dev",
    config: parseConfig(config),
    source: { sha256: sha("fixture") },
    canaries: {
      answer: "answer-marker",
      annotation: "annotation-marker",
      future: "future-marker",
      grader: "grader-marker",
    },
    longmem: {
      sample: {
        deliveries: [
          {
            kind: "input",
            route: "imported_note",
            sequence: 1,
            id: "history-1",
            text: "history-1",
          },
          {
            kind: "probe",
            route: "user_message",
            sequence: 2,
            id: "probe",
            text: "Withheld question",
          },
        ],
      },
    },
  } as Inputs;
  const frozen = planFor(inputs, 0, sha("fixture-runtime"));
  const base = path.join(repository, ".local/benchmark");
  mkdir(base);
  const parent = fs.mkdtempSync(path.join(base, "i-dev-stop-")),
    root = path.join(parent, "evidence");
  try {
    await begin(
      { root, frozen, current: () => frozen.plan.hashes },
      async (run) => {
        const watermark = {
          reason: "UNOBSERVED" as const,
          detail: "offline control",
        };
        const { schema, run: runId, sample, arm, repeat } = frozen.plan;
        for (const [i, phase] of ["prepare", "source"].entries()) {
          const pos = { phase, sequence: i + 1 };
          await run.dispatch("step-" + pos.sequence, pos, async () => {
            const wire = native && i === 1 ? prefix(run) : [];
            const state = i === 0 ? "IDLE" : reason;
            const views = native
              ? { storage: { observed: true } }
              : {
                  core: { overview: { session: { state } } },
                  snapshot: { identity: { state }, messages: [] },
                };
            const ref = run.record(
              {
                ...pos,
                source: "fixture.views",
                sourceVersion: "v1",
                kind: "runtime",
              },
              views,
            );
            return {
              watermark,
              state: {
                schema,
                run: runId,
                sample,
                arm,
                repeat,
                freeze: frozen.freeze,
                ...pos,
                at: new Date().toISOString(),
                evidence: [ref],
                watermark,
                issues: [],
                wire,
                ...views,
              },
            };
          });
        }
        run.record(
          {
            phase: "source",
            sequence: 2,
            kind: "host",
            source: "operator.dev-stop",
            sourceVersion: "v1",
          },
          { reason: marker, attempted: 1, planned: 2 },
        );
        run.checkpoint(
          { phase: "shutdown", sequence: 3 },
          { state: { stopped: true, completed: native ? 2 : 0 } },
        );
      },
    );
    const { digest } = await seal(root);
    return replaySample(root, digest, inputs, 0, frozen);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
}

for (const reason of [
  "DEV_INPUT_UNVERIFIED",
  "RECOVERY_BLOCKED",
  "CAPACITY_BLOCKED",
] as const)
  test(
    "I sealed dev stop preserves " + reason + " and excludes the window",
    async () => {
      const { receipt } = await sealedStop(reason);
      const { arm, window } = receipt;
      const status = reason === "CAPACITY_BLOCKED" ? "REJECTED" : "UNKNOWN";
      assert.deepEqual(window, { arm, window: 100000, status, reason });
      assert.ok(receipt.blockers.includes(reason));
      const controls = (["pi", "secretary", "prokbot"] as const).map((arm) => ({
        arm,
        window: 100000,
        status: "FEASIBLE" as const,
        reason: "control",
      }));
      assert.deepEqual(capacities(controls).common, [100000]);
      assert.deepEqual(capacities([...controls, window]).common, []);
    },
  );
test("I rejects a sealed capacity claim inconsistent with the final frame", async () => {
  await assert.rejects(
    sealedStop("RECOVERY_BLOCKED", "CAPACITY_BLOCKED"),
    /V3_UNVERIFIED_DEV_STOP/,
  );
});
