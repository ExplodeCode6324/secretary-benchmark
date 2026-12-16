// Public CI substitutes compileSchedule and materials (private bank), source
// and build fingerprints, both native drivers and inspectIsolation.
// No production module loads this file. The CLI, plan assembler, journals,
// sealed answers, scoring, reader wire and report are the normal implementations.
import { mock } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";

import { sha } from "../../../online/benchmark/io.ts";
import { pairProfile } from "../../../online/benchmark/measurement/v3/pair.ts";
import * as source from "../../../online/benchmark/measurement/v3/source.ts";
import * as bank from "../../../online/benchmark/measurement/formal/grading/source.ts";
import { version } from "../../../online/benchmark/measurement/formal/grading/profile.ts";
import { formalDigest as hash } from "../../../online/benchmark/measurement/formal/contract.ts";
import { executeFormal } from "../../../online/benchmark/measurement/formal/run.ts";
import { assemble } from "../../../online/benchmark/measurement/formal/schedule/batch.ts";
import { finish } from "../../../online/benchmark/measurement/formal/schedule/workload.ts";

assert.equal(process.argv[2], "units");
const base = "../../../online/benchmark/measurement/";
const stub = (id, namedExports) =>
  mock.module(base + id + ".ts", { namedExports });
const core = { commit: source.unitCore, fixture: true };
const fingerprint = sha("public");
const image = {
  variant: "native-budget-v1",
  hostImageId:
    "sha256:2e0c06e342fb7a23991f16c48df0a71569cd9ec5812b7253924655aad452cbcd",
  manifestSha256:
    "934bec070dcfd2d62ef5eee09914f812386067b7ffeef927bf633d1000904f6a",
  fingerprint,
};
const secretarySettings = () => ({
  profile: pairProfile("secretary", 300000),
  tools: ["sandbox_mail", "sandbox_task_registry", "sandbox_resource_read"],
  permissions: ["task-default"],
  runtime: fingerprint,
  adapter: fingerprint,
  prompts: fingerprint,
  initial: fingerprint,
});
stub("v3/source", {
  ...source,
  sourceFingerprint: () => ({ sha256: fingerprint }),
  verifyUnitCore: () => core,
});
stub("../prokbot/variant", {
  ...(await import(base + "../prokbot/variant.ts")),
  inspectInstalledBuild: () => image,
});
stub("formal/secretary/settings", {
  secretarySettings,
  secretaryInputs: () => secretarySettings,
});
const { settingsForBuild } = await import(base + "formal/prokbot/settings.ts");
const prokbotSettings = () => {
  if (process.env.UNIT_NO_P) throw Error("UNIT_MISSING_VM");
  return settingsForBuild(image, 300000);
};
stub("formal/prokbot/settings", { settingsForBuild, prokbotSettings });

function question(qid) {
  return {
    qid,
    episode: "public",
    load_tier: "low",
    track: "public",
    family: "recall",
    capabilities: ["M1-01"],
    instrument: "question",
    prompt: "What was the colour of " + qid + "?",
    reference: {
      required: ["blue"],
      optional: [],
      noncontradiction: [],
      prohibited: [],
    },
    grading: {
      semantic: [],
      deterministic: [
        {
          id: "colour",
          kind: "exact_token",
          check: "contains_all",
          values: ["blue"],
        },
      ],
    },
  };
}
const branches = Array.from({ length: 36 }, (_, i) => ({
  id: "public-" + i,
  steps: [],
  fixtures: [],
  items: Array.from({ length: i < 25 ? 4 : 3 }, (_, j) =>
    question("Q-" + i + "-" + j),
  ),
}));
const runs = [],
  cross = [],
  keys = [];
for (const { id: branch, items } of branches) {
  for (const repeat of [1, 2, 3]) {
    for (const arm of repeat === 2
      ? ["prokbot", "secretary"]
      : ["secretary", "prokbot"]) {
      const id = branch + "-" + repeat + "-" + arm;
      runs.push({ arm, repeat, branch, block: branch, id });
      for (const { qid } of items) keys.push({ arm, repeat, qid, run: id });
    }
  }
}
const shared = ["LD-M4-04", "TRK-SEP"];
for (const arm of ["secretary", "prokbot"])
  for (const repeat of [1, 2, 3])
    for (const qid of shared) {
      cross.push({ arm, repeat, qid, computedOver: ["public-0", "public-1"] });
      keys.push({ arm, repeat, qid, run: null });
    }
const items = [...branches.flatMap((b) => b.items), ...shared.map(question)];
const controls = Array.from({ length: 36 }, (_, i) => ({
  control_id: "control-" + i,
  candidate_response: "sample-" + i,
  expected_item_outcomes: items
    .slice(i, i + (i < 6 ? 2 : 1))
    .map(({ qid }) => ({
      qid,
      allowed_statuses: ["FAIL"],
      expected_status: "FAIL",
    })),
}));
const pkg = { controls, items, rubric: { grading_order: [] } };
const p = {
  branches,
  runs,
  cross,
  pkg,
  selected: { observations: 810 },
  tier: { status: "PASS", reason: "PUBLIC_TIER" },
};
stub("formal/grading/source", { ...bank, materials: () => ({ p }) });
const compileSchedule = (o) => {
  assert.equal(o.route.kind, "fixture");
  assert(o.batch.startsWith("ci-"));
  const work = new Map(
    branches.map((b) => [
      b.id,
      finish({
        semanticTime: o.semanticTime,
        fixtures: [],
        steps: [
          {
            action: "deliver",
            phase: "start",
            delivery: {
              id: b.id,
              sequence: 1,
              kind: "probe",
              route: "user_message",
              text: b.items[0].prompt,
            },
          },
        ],
        items: b.items,
      }),
    ]),
  );
  return assemble(o, {
    runs,
    keys,
    work,
    audit: fingerprint,
    materials: hash(items),
    controls: hash(controls),
    scorer: fingerprint,
    protectedTexts: [],
    canaries: [],
  });
};
const schedule = await import(base + "formal/schedule/index.ts");
stub("formal/schedule/index", { ...schedule, compileSchedule });

// Write real action records under the real exclusive lease and H2 seal.
// The only synthetic witness is native isolation, unavailable on hosted runners.
async function driver(call, mode, schedule) {
  const { row, workload } = schedule.select(call.id);
  const index = schedule.manifest.runs.findIndex((r) => r.id === row.id);
  assert.equal(process.env.BENCHMARK_DISABLE_JUDGE, "1");
  await executeFormal(call, mode, async (run) => {
    await run.step(workload.steps[0], async () => {
      if (index === 1 && process.env.UNIT_BARRIER) {
        const barrier = process.env.UNIT_BARRIER;
        fs.writeFileSync(barrier + ".waiting", "ok");
        const end = Date.now() + 150000;
        while (!fs.existsSync(barrier)) {
          assert(Date.now() < end);
          await delay(50);
        }
      }
      if (index === 2) throw Error("FORMAL_NETWORK_UNCERTAIN");
      const meta = {
        sequence: 1,
        phase: "start",
        kind: "host",
        sourceVersion: schedule.manifest.version,
      };
      const record = (source, value) => run.record({ ...meta, source }, value);
      if (row.arm === "secretary")
        record("secretary.boot", { sources: { activeCore: core } });
      const answer = "red";
      const evidence = [record("public.answer", { answer })];
      run.record(
        { ...meta, source: "formal.track", sourceVersion: version },
        { domain: row.domain, resources: [], evidence },
      );
      for (const k of schedule.manifest.observations.filter(
        (k) => k.id === row.id,
      )) {
        record("formal.observation", {
          key: k.key,
          conditionSha256: k.conditionSha256,
          executed: true,
          observable: true,
          rolling: 0,
          evidence,
          ...(k.key === row.keys[0]
            ? { answer: index === 4 ? "invented" : answer }
            : {}),
        });
      }
      return { state: { done: true } };
    });
  });
  return { paused: false };
}
stub("formal/secretary/index", { executeSecretary: driver });
stub("formal/prokbot/index", { executeProkbot: driver, prokbotSettings });
stub("formal/host/isolation", {
  inspectIsolation: (v) => ({
    safe: true,
    blockers: [],
    returned: v.frozen.spec.plan.repeat === 1 ? "UNKNOWN" : "public-version",
    meters: { complete: 1 },
  }),
});
await import("../../../online/benchmark/cli.ts");
