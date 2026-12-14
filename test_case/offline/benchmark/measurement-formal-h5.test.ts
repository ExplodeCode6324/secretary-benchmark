import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { sha } from "../../online/benchmark/io.ts";
import { secretaryProfile } from "../../online/benchmark/measurement/v3/secretary/budget.ts";
import { scriptedGrader } from "../../online/benchmark/measurement/v3/grading/index.ts";
import type {
  Profile,
  Role,
} from "../../online/benchmark/measurement/v3/contract.ts";
import {
  formalDigest as hash,
  formalRoot,
  go,
  prepareFormal,
  executeFormal,
  sealFormal,
  startFormalCapture,
  stopFormal,
  freezeFormal,
  type FormalSpec,
  type FrozenFormal,
} from "../../online/benchmark/measurement/formal/index.ts";
import {
  aggregate,
  profileFor,
  syntheticReader,
  version,
  prepareGrading,
  executeGrading,
  rebuildGrading,
  type Task,
  type Observation,
  type Schedule,
  type Seal,
} from "../../online/benchmark/measurement/formal/grading/index.ts";
import {
  checkWire,
  checkProfile,
} from "../../online/benchmark/measurement/formal/grading/profile.ts";
import { serviceMetadata } from "../../online/benchmark/measurement/formal/grading/wire.ts";
import { materials } from "../../online/benchmark/measurement/formal/grading/source.ts";

const root = process.env.V3_PRIVATE_PACK;
const defaults = {
  model: go.model,
  stream: true,
  thinking: { type: "enabled" },
  stream_options: { include_usage: true },
} as const;
const profile = profileFor(syntheticReader, defaults, "UNKNOWN");
const h = sha("synthetic");
const now = "2026-12-14T00:00:00.000Z";
function response(raw: string, version?: string) {
  const base = {
    id: randomUUID(),
    model: go.model,
    model_version: version,
    system_fingerprint: "fingerprint",
  };
  const usage = {
    prompt_tokens: 22,
    completion_tokens: 8,
    prompt_tokens_details: { cached_tokens: 12 },
    completion_tokens_details: { reasoning_tokens: 2 },
  };
  return (
    [
      {
        ...base,
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: raw },
            finish_reason: "stop",
          },
        ],
      },
      { ...base, usage, choices: [] },
    ]
      .map((f) => "data: " + JSON.stringify(f) + "\n\n")
      .join("") + "data: [DONE]\n\n"
  );
}
test("H5 freezes the isolated reader mapping and checks returned version independently", () => {
  const query = "One answer";
  const valid = { ...defaults, messages: [{ role: "user", content: query }] };
  checkWire(profile, query, JSON.stringify(valid));
  for (const patch of [
    { model: "other" },
    { messages: [...valid.messages, ...valid.messages] },
    { metadata: {} },
    { thinking: { type: "disabled" } },
    { reasoning_effort: "high" },
    { temperature: 1 },
    { tools: [] },
  ])
    assert.throws(() => checkWire(profile, query, { ...valid, ...patch }));
  assert.throws(() => checkProfile(profile, { kind: "go" }), /PROFILE/);
  assert.throws(
    () =>
      profileFor(
        syntheticReader,
        { ...defaults, reasoning_effort: "low" },
        "test",
      ),
    /MAPPING/,
  );
  assert.equal(
    serviceMetadata(response("ok"), true, "UNKNOWN").returnedVersion,
    "UNKNOWN",
  );
  assert.throws(
    () => serviceMetadata(response("ok"), true, "fingerprint"),
    /VERSION_DRIFT/,
  );
  assert.throws(
    () =>
      serviceMetadata(
        response("ok", "build").replace('"build"', '"bad"'),
        true,
        "build",
      ),
    /VERSION_DRIFT/,
  );
});
test("H5 counts unpaired, missing, flips and repeated clusters without mixing batches", () => {
  const rows: Parameters<typeof aggregate>[0] = [];
  for (const episode of ["one", "two"])
    for (const arm of ["secretary", "prokbot"] as const)
      for (const repeat of [1, 2, 3]) {
        const changed =
          episode === "two" && repeat === 2 && arm === "secretary";
        const absent = episode === "two" && repeat === 3 && arm === "prokbot";
        rows.push({
          version,
          run: "r",
          batch: "b",
          arm,
          key: arm + repeat + episode,
          conditionSha256: changed ? sha("other") : h,
          batchIdentity: h,
          returnedVersion: "known",
          qid: episode,
          repeat,
          episode,
          branch: episode,
          track: "R",
          instrument: "question",
          load: "short",
          family: "A",
          capabilities: ["M"],
          rolling: "unknown",
          order: repeat === 2 ? "PS" : "SP",
          position: "1",
          status: absent
            ? "NOT_TESTED"
            : repeat === 1 && arm === "secretary"
              ? "FAIL"
              : "PASS",
          executed: !absent,
          observable: !absent,
          gradingMissing: false,
          interruption: null,
        });
      }
  const result = aggregate(rows, "b");
  const all = result.paired[0];
  assert.equal(all.planned, 6);
  assert.equal(all.paired, 4);
  assert.equal(result.versionConfirmed[0].paired, 4);
  const absent = aggregate(
    rows.map((r) => ({ ...r, returnedVersion: "UNKNOWN" })),
    "b",
  );
  assert.equal(absent.paired[0].paired, 4);
  assert.equal(absent.paired[0].unknownVersion, 4);
  assert.equal(absent.paired[0].secretaryMinusProkbotPP, -50);
  assert.equal(absent.versionConfirmed[0].paired, 0);
  for (const changed of [
    { returnedVersion: "UNKNOWN" },
    { returnedVersion: "different" },
    { batchIdentity: sha("another route") },
  ])
    assert.equal(
      aggregate(
        rows.map((r) => (r.arm === "secretary" ? { ...r, ...changed } : r)),
        "b",
      ).paired[0].paired,
      0,
    );
  assert.equal(all.losses, 2);
  assert.equal(all.ties, 2);
  assert.equal(all.secretaryMinusProkbotPP, -50);
  assert.equal(all.interval.clusters, 2);
  assert.equal(result.absolute[0].stability.flips, 2);
  assert.equal(result.absolute[1].stability.missingRepeats, 1);
  assert.deepEqual(aggregate(rows, "b"), result);
  assert.throws(() => aggregate(rows, "other"), /SCOPE/);
  assert.throws(() => aggregate(rows.slice(1), "b"), /PAIR_KEY/);
  assert.equal(
    aggregate(
      rows.map((r) => ({ ...r, batchIdentity: null })),
      "b",
    ).paired[0].secretaryMinusProkbotPP,
    null,
  );
});
function settings() {
  const s = secretaryProfile(100000);
  for (const r of s.roles)
    Object.assign(r, {
      provider: go.provider,
      model: go.model,
      servedModel: go.served,
    });
  const p: Profile = {
    ...s,
    arm: "prokbot",
    policyVersion: "native-v3.1",
    summaryThreshold: 68000,
  };
  delete p.secretary;
  p.roles = (["main", "summary", "extraction", "helper"] as Role[]).map(
    (role) => ({
      role,
      provider: go.provider,
      model: go.model,
      servedModel: go.served,
      inputSource: "native",
      catalogWindow: 1000000,
      catalogOutput: 384000,
      inputTokens: 100000,
      effectiveWindow: 100000,
      outputTokens: role === "helper" ? 16000 : 4096,
      toolReserve: 0,
      safetyTokens: 0,
      worldReserve: 0,
    }),
  );
  const base = {
    initial: h,
    prompts: h,
    runtime: h,
    adapter: h,
    tools: ["sandbox_mail", "sandbox_task_registry"],
    permissions: ["isolated"],
  };
  return {
    source: h,
    judge: hash(profile),
    policy: h,
    evidence: h,
    arms: {
      secretary: { ...base, profile: s },
      prokbot: {
        ...base,
        profile: p,
        prokbotBuild: {
          variant: "original" as const,
          manifestSha256: h,
          hostImageId: "sha256:" + h,
          fingerprint: h,
        },
      },
    },
  };
}
function fixture(m: ReturnType<typeof materials>, endpoint: string) {
  const batch = "h5-" + randomUUID();
  const conditions = settings();
  const actions = [
    {
      key: "fixture",
      phase: "fixture",
      sequence: 1,
      inputSha256: hash("setup"),
    },
  ];
  const runs = m.p.runs.map((r) => ({
    ...r,
    run: batch + "." + r.id,
    domain: hash([batch, r.id]),
    actions,
    opportunities: [],
    inputs: h,
    conditionSha256: hash([batch, r.branch, r.repeat]),
    keys: m.audit.formal.keys
      .filter((k) => k.run === r.id)
      .map((k) => r.id + ":" + k.qid),
  }));
  const observations = m.audit.formal.keys.map(
    ({ qid, repeat, arm, run: id }) => {
      const r = runs.find((r) => r.id === id);
      return {
        key: id ? id + ":" + qid : "cross:" + arm + ":" + repeat + ":" + qid,
        qid,
        id,
        arm,
        repeat,
        run: r?.run ?? null,
        conditionSha256: hash({ condition: r?.conditionSha256 ?? h, qid }),
      };
    },
  );
  const manifest: Schedule = {
    version,
    purpose: "formal",
    batch,
    conditions,
    runs,
    observations,
    route: { kind: "fixture", endpoint },
    idleMs: 30000,
    backoffMs: 100,
    timing: { deadline: now },
  };
  const schedule = hash(manifest);
  const specs = runs.map((r): FormalSpec => {
    const arm = r.arm as "secretary" | "prokbot";
    const { initial, prompts, runtime, adapter, ...rest } =
      conditions.arms[arm];
    return {
      schema: "formal-v1",
      purpose: "formal",
      track: "private",
      route: manifest.route,
      actions,
      idleMs: manifest.idleMs,
      backoffMs: manifest.backoffMs,
      plan: {
        schema: "measurement-v3",
        ...rest,
        arm,
        sample: r.id,
        run: r.run,
        repeat: r.repeat,
        transport: "live",
        taskMode: "default",
        semanticTime: now,
        materials: [
          m.p.inputs,
          ...m.p.branches
            .find((b) => b.id === r.branch)!
            .steps.flatMap((s) =>
              s.kind === "resource" ? [s.resource.id] : [],
            ),
        ],
        opportunities: [
          { phase: "none", deadline: now, maxSteps: 0, maxDurationMs: 0 },
        ],
        reset: { trigger: "never", maxCount: 0, carry: [] },
        hashes: { source: h, inputs: h, runtime, adapter, scorer: m.p.scorer },
      },
      bindings: {
        initial,
        domain: r.domain,
        batch: hash({ version, purpose: "formal", batch, schedule }),
        prompts,
        schedule,
        materials: m.p.inputs,
        controls: m.controls,
        policy: h,
        evidence: h,
      },
    };
  });
  return { manifest, specs };
}
function disabled(t: TestContext) {
  for (const key of ["BENCHMARK_DISABLE_TARGET", "BENCHMARK_DISABLE_JUDGE"]) {
    const original = process.env[key];
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
  }
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  process.env.BENCHMARK_DISABLE_JUDGE = "1";
}
function clean(t: TestContext, frozen: FrozenFormal) {
  const root = formalRoot(frozen.spec.plan.run);
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(
      path.join(
        path.dirname(root),
        ".stop-" + sha(frozen.spec.plan.run) + "-1",
      ),
      { force: true },
    );
  });
  return root;
}
async function server(t: TestContext, m: ReturnType<typeof materials>) {
  const controls = scriptedGrader(m.p.pkg).controls;
  let checked = 0,
    grades = 0,
    corrupt = false,
    malformed = false,
    changed = false,
    stopping = "";
  const app = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const wire = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(req.headers.authorization, undefined);
    const query = wire.messages[0].content;
    let raw = "mock answer";
    if (query !== "mock input") {
      checkWire(profile, query, wire);
      assert(
        !query.includes("E2-B2-") &&
          !query.includes("expected_item_outcomes") &&
          !query.includes("allowed_statuses"),
      );
      if (query.startsWith("C2 control")) {
        raw = controls[checked++ % 36].reply.raw;
        if (malformed && checked === 1) raw = "not json";
        if (stopping && checked === 1) stopFormal(stopping);
        if (corrupt) {
          const obj = JSON.parse(raw);
          obj.results[0].status =
            obj.results[0].status === "PASS" ? "FAIL" : "PASS";
          raw = JSON.stringify(obj);
        }
      } else {
        grades++;
        const packet = JSON.parse(query.split("\nPACKET=")[1]);
        assert.equal(packet.items.length, 1);
        assert.equal(packet.items[0].answer, "mock answer");
        raw =
          grades === 1
            ? "wrong format"
            : JSON.stringify({
                packet_sha256: query
                  .split("\nPACKET_SHA256=")[1]
                  .split("\n")[0],
                c2_status: "FAIL",
                reason: "fixture",
                results: [
                  {
                    question_id: "q1",
                    abstained: false,
                    assertions: [],
                    facts: packet.items[0].reference_facts.map(
                      (f: { id: string }) => ({
                        id: f.id,
                        verdict: "ABSENT",
                        quote: "",
                        reason: "absent",
                      }),
                    ),
                  },
                ],
              });
      }
    }
    res
      .writeHead(200, { "content-type": "text/event-stream" })
      .end(response(raw, changed ? "other" : undefined));
  });
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const endpoint =
    "http://127.0.0.1:" +
    (app.address() as { port: number }).port +
    "/v1/chat/completions";
  return {
    endpoint,
    calls: () => ({ checked, grades }),
    drift: () => {
      changed = true;
    },
    corrupt: () => {
      corrupt = true;
    },
    malform: () => {
      malformed = true;
    },
    stop: (id: string) => {
      stopping = id;
    },
  };
}
async function grade(t: TestContext, task: Task) {
  delete process.env.BENCHMARK_DISABLE_JUDGE;
  assert.equal(task.basis.spec.route.kind, "fixture");
  const frozen = await prepareGrading(() => task);
  const root = clean(t, frozen);
  const result = await executeGrading(() => task, frozen, "run");
  assert.equal(result.cursor, result.planned);
  const { digest } = await sealFormal(frozen.spec.plan.run, frozen.freeze);
  process.env.BENCHMARK_DISABLE_JUDGE = "1";
  const seal = { root, digest };
  return { seal, report: rebuildGrading(task, seal) };
}
test(
  "H5 full ordered admission refuses bad labels and blocks score before work access",
  { skip: !root },
  async (t) => {
    disabled(t);
    const m = materials(root!);
    const s = await server(t, m);
    const { manifest, specs } = fixture(m, s.endpoint);
    const basis = freezeFormal(specs[0]);
    const task = {
      purpose: "calibration" as const,
      profile,
      basis,
      root: root!,
    };
    await assert.rejects(
      prepareGrading(() => task),
      /DISABLED/,
    );
    s.corrupt();
    const { seal, report } = await grade(t, task);
    assert.equal(report.admission.admitted, false);
    assert.throws(
      () => rebuildGrading({ ...task, recheck: seal }, seal),
      /CONTROL_REVIEW_FORBIDDEN/,
    );
    assert(report.admission.checks.some((c) => c.error === "ADMISSION_LABEL"));
    assert.deepEqual(s.calls(), { checked: 36, grades: 0 });
    assert.throws(
      () =>
        rebuildGrading(
          { ...task, purpose: "grade", work: [], manifest, calibration: seal },
          seal,
        ),
      /ADMISSION_REFUSED/,
    );
  },
);
test(
  "H5 pause, proven resume and a single control format recheck preserve first evidence",
  { skip: !root },
  async (t) => {
    disabled(t);
    const m = materials(root!);
    const s = await server(t, m);
    const f = fixture(m, s.endpoint);
    const task = {
      purpose: "calibration" as const,
      profile,
      basis: freezeFormal(f.specs[0]),
      root: root!,
    };
    s.malform();
    delete process.env.BENCHMARK_DISABLE_JUDGE;
    const frozen = await prepareGrading(() => task);
    const dir = clean(t, frozen);
    s.stop(frozen.spec.plan.run);
    const r = await executeGrading(() => task, frozen, "run");
    assert.equal(r.cursor, 1);
    await assert.rejects(
      executeGrading(() => task, frozen, "resume"),
      /RECOVERY_PROOF/,
    );
    const resumed = await executeGrading(() => task, frozen, "resume", {
      recover: async (v) => ({
        domain: v.frozen.spec.bindings.domain,
        cursor: v.cursor,
        head: v.head.digest,
        process: "STOPPED",
        effects: "RECONCILED",
        evidenceSha256: h,
      }),
    });
    assert.equal(resumed.cursor, 36);
    const sealed = await sealFormal(r.id, frozen.freeze);
    const recheck = { root: dir, digest: sealed.digest };
    process.env.BENCHMARK_DISABLE_JUDGE = "1";
    const original = rebuildGrading(task, recheck);
    assert.equal(original.admission.admitted, false);
    assert.equal(original.admission.checks[0].error, "FORMAT_JSON");
    const second = await grade(t, { ...task, recheck });
    assert.equal(second.report.admission.passedItems, 42);
    assert.equal(second.report.admission.admitted, true);
    assert.deepEqual(s.calls(), { checked: 37, grades: 0 });
    assert.equal(rebuildGrading(task, recheck).admission.admitted, false);
  },
);
test(
  "H5 stops on the first returned revision change, retains the failing seal and never retries it",
  { skip: !root },
  async (t) => {
    disabled(t);
    const m = materials(root!);
    const s = await server(t, m);
    const f = fixture(m, s.endpoint);
    const task = {
      purpose: "calibration" as const,
      profile,
      basis: freezeFormal(f.specs[0]),
      root: root!,
    };
    s.drift();
    delete process.env.BENCHMARK_DISABLE_JUDGE;
    const frozen = await prepareGrading(() => task);
    const dir = clean(t, frozen);
    await assert.rejects(
      executeGrading(() => task, frozen, "run"),
      /VERSION_DRIFT/,
    );
    const sealed = await sealFormal(frozen.spec.plan.run, frozen.freeze, {
      incomplete: true,
    });
    const recheck = { root: dir, digest: sealed.digest };
    process.env.BENCHMARK_DISABLE_JUDGE = "1";
    const original = rebuildGrading(task, recheck);
    assert.equal(original.admission.admitted, false);
    assert.equal(original.firstFailure?.reason, "FORMAL_SERVICE_VERSION_DRIFT");
    assert.equal(original.result, "INCOMPLETE");
    assert.throws(
      () => rebuildGrading({ ...task, recheck }, recheck),
      /CONTROL_REVIEW_FORBIDDEN/,
    );
    assert.deepEqual(s.calls(), { checked: 1, grades: 0 });
  },
);
async function workSeals(t: TestContext, f: ReturnType<typeof fixture>) {
  const work: Seal[] = [];
  const { manifest, specs } = f;
  assert(specs.every((s) => s.route.kind === "fixture"));
  delete process.env.BENCHMARK_DISABLE_TARGET;
  for (const [i, s] of specs.entries()) {
    const current = () => s;
    const frozen = await prepareFormal({ current });
    const root = clean(t, frozen);
    const id = s.plan.run;
    await executeFormal(
      { current, id, freeze: frozen.freeze },
      "run",
      async (run) => {
        await run.step("setup", async () => {
          const meta = {
            phase: "fixture",
            sequence: 1,
            kind: "host" as const,
            sourceVersion: version,
          };
          const sample = manifest.observations.filter((k) => k.run === id);
          if (i < 2) {
            const c = await startFormalCapture({
              run,
              position: () => s.actions[0],
              assertWire: () => {},
            });
            try {
              const res = await fetch(c.endpoint, {
                method: "POST",
                headers: {
                  authorization: "Bearer " + c.token,
                  "content-type": "application/json",
                },
                body: JSON.stringify({
                  ...defaults,
                  messages: [{ role: "user", content: "mock input" }],
                  reasoning_effort: "low",
                  max_tokens: 4096,
                }),
              });
              assert.equal(res.status, 200);
              await res.text();
            } finally {
              await c.close();
            }
          }
          for (const [j, k] of sample.entries()) {
            const active = i < 2 && j === 0;
            const outcome: Observation = {
              key: k.key,
              conditionSha256: k.conditionSha256,
              rolling: active ? 0 : null,
              executed: active,
              observable: active,
              evidence: [],
            };
            if (active) {
              outcome.answer = "mock answer";
              outcome.evidence = [
                run.record(
                  { ...meta, source: "mock.answer" },
                  { answer: outcome.answer },
                ),
              ];
              run.record(
                { ...meta, source: "formal.call" },
                {
                  seq: 1,
                  transition: "stable_append",
                  repeatedMaintenance: null,
                  evidence: outcome.evidence,
                },
              );
            } else {
              outcome.unavailable = {
                status: "NOT_TESTED",
                reason: "UNSENT_FIXTURE",
              };
              outcome.interruption = "PAUSED";
            }
            run.record({ ...meta, source: "formal.observation" }, outcome);
          }
          return { state: { done: true } };
        });
      },
    );
    const { digest } = await sealFormal(id, frozen.freeze);
    work.push({ root, digest });
  }
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  return work;
}
test(
  "H5 complete 216-source inventory, two synthetic answers, one append-only format review, offline rebuild",
  { skip: !root },
  async (t) => {
    disabled(t);
    const m = materials(root!);
    const s = await server(t, m);
    const f = fixture(m, s.endpoint);
    const basis = freezeFormal(f.specs[0]);
    const setup = {
      purpose: "calibration" as const,
      profile,
      basis,
      root: root!,
    };
    const cal = await grade(t, setup);
    assert.equal(cal.report.admission.admitted, true);
    const work = await workSeals(t, f);
    const task = {
      ...setup,
      purpose: "grade" as const,
      calibration: cal.seal,
      manifest: f.manifest,
      work,
    };
    assert.throws(
      () => rebuildGrading({ ...task, work: work.slice(1) }, cal.seal),
      /PAIR_MANIFEST/,
    );
    assert.throws(
      () =>
        rebuildGrading(
          { ...task, work: [work[1], ...work.slice(1)] },
          cal.seal,
        ),
      /WORK_DRIFT/,
    );
    const first = await grade(t, task);
    const a = first.report;
    assert("rows" in a);
    assert.equal(a.rows.length, 810);
    assert.equal(a.rows.filter((r) => r.gradingMissing).length, 1);
    assert.equal(a.analysis.paired[0].planned, 405);
    assert.equal(
      a.analysis.paired.find((p) => p.label === "within")?.paired,
      0,
    );
    assert.equal(
      a.rows.filter((r) => r.qid === "LD-M4-04" && r.status === "PASS").length,
      6,
    );
    assert.equal(
      a.rows.filter((r) => r.qid === "TRK-SEP" && r.status === "UNRESOLVED")
        .length,
      6,
    );
    const regrade = {
      ...task,
      purpose: "regrade" as const,
      original: first.seal,
    };
    const reviewed = await grade(t, regrade);
    const b = reviewed.report;
    assert("rows" in b);
    assert.equal(b.rows.filter((r) => !r.inherited).length, 1);
    assert.equal(b.rows.filter((r) => r.attempts.length === 2).length, 1);
    assert.equal(b.rows.filter((r) => r.gradingMissing).length, 0);
    assert.equal(
      b.analysis.paired.find((p) => p.label === "within")?.paired,
      1,
    );
    assert.equal(b.analysis.paired[0].unknownVersion, 1);
    assert.equal(b.analysis.versionConfirmed[0].paired, 0);
    assert.equal(b.usage.calls.length, 41);
    assert.equal(b.usage.calls[0].cached, 12);
    assert.equal(b.usage.calls[0].output, 8);
    assert.equal(b.usage.calls[0].reasoning, 2);
    assert.equal(b.usage.calls[0].uncached, 10);
    assert.equal(
      sha(JSON.stringify(rebuildGrading(regrade, reviewed.seal))),
      sha(JSON.stringify(b)),
    );
    assert.equal(
      sha(JSON.stringify(rebuildGrading(task, first.seal))),
      sha(JSON.stringify(a)),
    );
    assert.throws(
      () =>
        rebuildGrading({ ...regrade, original: reviewed.seal }, reviewed.seal),
      /INPUT_DRIFT/,
    );
    assert.deepEqual(s.calls(), { checked: 36, grades: 3 });
    assert.throws(
      () => rebuildGrading(task, { ...first.seal, digest: h }),
      /SEAL_DIGEST/,
    );
  },
);
