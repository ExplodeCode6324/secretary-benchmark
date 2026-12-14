import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, repository, sha } from "../../online/benchmark/io.ts";
import {
  parseConfig,
  schedule,
  digest,
  freezeBatch,
  type Sample,
  type Inputs,
  type Config,
} from "../../online/benchmark/measurement/v3/runner.ts";
import {
  freezePlan,
  verifyPlan,
} from "../../online/benchmark/measurement/v3/config.ts";
import { maintenance } from "../../online/benchmark/measurement/v3/lifecycle/maintenance.ts";
import { reserve } from "../../online/benchmark/measurement/v3/runtime/reserve.ts";
import {
  begin,
  resume,
  inspectRequest,
  startCapture,
  seal,
  verify,
  type Capture,
  type WireCapture,
} from "../../online/benchmark/measurement/v3/runtime/index.ts";
import { estimate } from "../../online/benchmark/measurement/v3/runtime/script.ts";
import { interrupted } from "../../online/benchmark/measurement/v3/native/prefix.ts";
import {
  checkReadback,
  type Resolver,
} from "../../online/benchmark/measurement/v3/native/variant.ts";
import {
  budgetSummary,
  withoutBatch,
} from "../../online/benchmark/measurement/v3/native/wire-audit.ts";
import {
  intervals,
  clipped,
  synthesis,
  retained,
  durable,
} from "../../online/benchmark/measurement/v3/native/synthesis.ts";
import {
  nativeTurn,
  verifiedFinish,
  recovery,
} from "../../online/benchmark/measurement/v3/native/observe.ts";
import {
  decodeCheckpoint,
  compactions,
  naturalExits,
  scanMain,
} from "../../online/benchmark/measurement/v3/native/archives.ts";

const at = "2026-12-13T01:00:00.000Z";
const base: Sample = {
  arm: "prokbot",
  scenario: "lifecycle",
  window: 100000,
  summaryThreshold: 68000,
  pressureTurns: 16,
  rowsPerTurn: 1000,
  maxSteps: 26,
  maxDurationMs: 26000,
  lifecyclePolicy: "paired-v1",
};
const revised: Sample = { ...base, prokbotVariant: "native-budget-v1" };
const short: Sample = {
  ...revised,
  lifecyclePolicy: "synthesis-check-v1",
  pressureTurns: 1,
  rowsPerTurn: 32,
  maxSteps: 90,
  maxDurationMs: 90000,
};
const ultra: Sample = {
  ...base,
  lifecyclePolicy: "ultra-v1",
  pressureTurns: 4,
  rowsPerTurn: 3000,
};
const config = (...samples: Sample[]): Config =>
  parseConfig({
    schema: "measurement-v3-preflight-1",
    transport: "scripted",
    runtime: "pinned-local",
    semanticTime: at,
    deadline: "2030-01-01T00:00:00.000Z",
    samples,
  });
const runInputs = (s: Sample) =>
  ({
    run: randomUUID(),
    source: { sha256: sha("source") },
    config: config(s),
  }) as Inputs;
const resolver: Resolver = (v) => ({
  executor: { mode: "lima" },
  fingerprint: sha(v),
  hostImageId: "sha256:" + sha("image-" + v),
  manifestSha256: sha("manifest-" + v),
});
const script = (s: Sample) => schedule(config(s), s);
const frozen = (s: Sample) => freezeBatch(runInputs(s), resolver)[0].frozen!;
const model = "deepseek-flash";
const home = path.join(repository, ".local/benchmark/issue125-x2-tests");
mkdir(home);

test("paired schedule retains the exact E table, phases and original delivery clock across arms", () => {
  const { lifecyclePolicy, ...legacy } = base;
  const old = script(legacy),
    next = script(base);
  assert.equal(
    digest(old.trajectory),
    "1b08505ae6c3969f00cd5fcac4b2def10dad2b5c164c06a5739cf328008224db",
  );
  assert.equal(Buffer.byteLength(JSON.stringify(next.deliveries)), 238957);
  assert.equal(
    digest(next.deliveries),
    "9fcdf7ada3e8e44181a5ea8ae14b271ce19e8077223fa695cb338355fe4c4dd8",
  );
  assert.deepEqual(old.deliveries, next.deliveries);
  for (const arm of ["secretary", "pi", "prokbot"] as const) {
    const s =
      arm === "prokbot"
        ? base
        : arm === "pi"
          ? { ...base, arm, maxSteps: 2, maxDurationMs: 5000 }
          : {
              ...base,
              arm,
              maxSteps: 3,
              maxDurationMs: 90000,
              summaryThreshold: undefined,
            };
    assert.deepEqual(script(s).trajectory, next.trajectory);
  }
  assert.deepEqual(
    intervals(next.trajectory!).map((g) => [g.phase, g.group.length]),
    [
      ["maintenance-1", 12],
      ["maintenance-2", 8],
    ],
  );
  assert.equal(next.trajectory!.targets[1].source, "c16-13");
  const u = script(ultra);
  assert.equal(u.deliveries.length, 10);
  assert.equal(u.trajectory!.targets[1].source, "c16-7");
  assert.deepEqual(
    u.deliveries.slice(4, 8).map((d) => Buffer.byteLength(d.text)),
    [38890, 39995, 39994, 41996],
  );
  assert.deepEqual(
    intervals(u.trajectory!).map((g) => g.group.length),
    [6, 2],
  );
  assert.deepEqual(
    intervals(script(short).trajectory!).map((g) => g.group.length),
    [5],
  );
  const wait = {
    phase: "maintenance-1",
    at,
    sequence: 1,
    evidence: [],
    advance: { startedAt: at, steps: 1 },
  };
  assert.throws(
    () => maintenance(frozen(base), [wait, wait]),
    /M_OPPORTUNITY_REPLAY/,
  );
});

test("continuous profile fixes two natural opportunities, ten consecutive batches and just the current body cost", () => {
  const v: Sample = {
    ...base,
    lifecyclePolicy: "continuous-v1",
    pressureTurns: 10,
    rowsPerTurn: 2000,
  };
  const run = script(v);
  assert.deepEqual(run, script({ ...v, prokbotVariant: "native-budget-v1" }));
  assert.equal(run.deliveries.length, 16);
  assert.equal(
    digest(run.deliveries),
    "b28f0c3699c0ee4cb651f855028abe257c712d33f29b609818ee2fdc0c8ee915",
  );
  assert.deepEqual(
    intervals(run.trajectory!).map((g) => g.group.length),
    [9, 5],
  );
  assert.equal(run.trajectory!.targets[1].source, "c16-10");
  assert.equal(frozen(v).plan.opportunities.length, 2);
  assert.throws(() =>
    config({ ...v, arm: "pi", maxSteps: 2, maxDurationMs: 5000 }),
  );
  assert.throws(() => config({ ...v, pressureTurns: 8 }));
  assert.throws(() => config({ ...v, rowsPerTurn: 1999 }));
  const withText = (s: string) => ({
    messages: [
      { role: "user", content: "batch" },
      { role: "user", content: "[pointer] " + s + " tail" },
    ],
    tools: [{ id: "batch" }],
  });
  const body = withText("batch");
  assert.equal(
    withoutBatch(body, "batch"),
    estimate(JSON.stringify(withText(""))),
  );
  assert.deepEqual(body, withText("batch"));
  assert.equal(withoutBatch(withText("batch batch"), "batch"), null);
  assert.equal(withoutBatch(body, "missing"), null);
});

test("variant, policy, frozen hashes and per-boot readback reject drift and fallback", () => {
  assert.throws(() => config(base, revised), /V3_MIXED_BUILDS/);
  for (const s of [
    { ...short, prokbotVariant: undefined },
    { ...revised, window: 64000 },
    { ...ultra, arm: "pi" },
    { ...base, maxSteps: 27 },
    { ...revised, summaryThreshold: 61000 },
    { ...revised, scenario: "window" },
  ])
    assert.throws(() => config(s as Sample));
  const original = frozen(base),
    v = frozen(revised),
    build = v.plan.prokbotBuild!;
  assert.equal(original.plan.prokbotBuild!.variant, "original");
  assert.notEqual(original.plan.hashes.runtime, v.plan.hashes.runtime);
  assert.throws(() =>
    freezePlan({ ...v.plan, prokbotBuild: original.plan.prokbotBuild }),
  );
  assert.throws(
    () => verifyPlan(v, { ...v.plan.hashes, runtime: sha("drift") }),
    /V3_FREEZE_DRIFT/,
  );
  assert.match(
    freezeBatch(runInputs(revised), () => {
      throw Error("MISSING");
    })[0].blocked!,
    /MISSING/,
  );
  const read = {
    operatorContext: {
      contextWindowTokens: 100000,
      summaryThresholdTokens: 68000,
      maxOutputTokens: 4096,
      sandMultitask: "0",
    },
    nativeBudget: {
      ...build,
      maxOutputTokens: 4096,
      runtimeFilesSha256: sha("files"),
    },
  };
  checkReadback(build, read, true);
  assert.throws(() => checkReadback(original.plan.prokbotBuild!, read, true));
  assert.throws(() =>
    checkReadback(
      build,
      { ...read, nativeBudget: { ...read.nativeBudget, hostImageId: "wrong" } },
      true,
    ),
  );
  const counts = budgetSummary(v.plan, [
    { kind: "main", status: "FEASIBLE", capStatus: "MATCH" },
  ]);
  assert.equal(counts.window.status, "UNKNOWN");
  assert.equal(
    counts.counts.find((r) => r.kind === "verification")?.status,
    "NOT_TESTED",
  );
});
function body(cap?: number, approval = false) {
  return {
    model,
    stream: !approval,
    reasoning_effort: "low",
    thinking: { type: "enabled" },
    ...(cap !== undefined ? { max_tokens: cap } : {}),
    tools: [
      {
        function: {
          name: approval ? "classify_auto_review_action" : "SendToUser",
        },
      },
    ],
    messages: [{ role: "user", content: "x" }],
  };
}
function measured(n: number, cap?: number, approval = false) {
  const b = body(cap, approval);
  let size = n - 50;
  for (let i = 0; i < 10; i++) {
    b.messages[0].content = " a".repeat(size);
    const delta = n - estimate(JSON.stringify(b));
    if (!delta) return b;
    size += delta;
  }
  throw Error("TOKEN_BOUNDARY");
}
function send(c: Capture, b: unknown) {
  return fetch(c.endpoint, {
    method: "POST",
    headers: { authorization: "Bearer " + c.token },
    body: JSON.stringify(b),
  }).then(async (r) => {
    await r.text();
    return r.status;
  });
}
function disabled<T>(fn: () => T) {
  const saved = process.env;
  process.env = {
    ...saved,
    BENCHMARK_DISABLE_TARGET: "1",
    BENCHMARK_DISABLE_JUDGE: "1",
  };
  try {
    return fn();
  } finally {
    process.env = saved;
  }
}

test("native limits count entire JSON and distinguish approval, unknown, duplicate and wrong caps", () => {
  const check = (b: object, raw = JSON.stringify(b)) =>
    reserve(inspectRequest("prokbot", 1, b as any), raw);
  const normal = body(4096),
    other = body();
  assert.equal(check(other).capStatus, "UNKNOWN");
  assert.equal(
    check({ ...normal, max_completion_tokens: 4096 }).capStatus,
    "CONFLICT",
  );
  assert.equal(
    check(normal, JSON.stringify(normal).replace("{", '{"max_tokens":12,'))
      .capStatus,
    "CONFLICT",
  );
  for (const bad of [null, 0, -1, 3.5, "4096"])
    assert.equal(check({ ...normal, max_tokens: bad }).capStatus, "CONFLICT");
  assert.equal(check(body(16000)).capStatus, "HIGHER");
  assert.equal(check(body(4096, true)).capStatus, "LOWER");
  assert.equal(
    check({
      ...normal,
      tools: [
        {
          function: {
            name: "SendToUser",
            parameters: { description: " tool".repeat(200) },
          },
        },
      ],
    }).input >
      check(normal).input + 150,
    true,
  );
  for (const cap of [undefined, 16000]) {
    assert.equal(check(measured(84000, cap, true)).remaining, 0);
    assert.equal(check(measured(84001, cap, true)).reason, "RESERVE_SHORTFALL");
  }
  assert.equal(check(measured(100001)).reason, "INPUT_OVERFLOW");
  const h = check({
    model,
    messages: [{ role: "system", content: "dreaming memory" }],
  });
  assert.equal(h.kind, "auxiliary");
  assert.equal(h.expected, 4096);
});

for (const variant of [base, revised]) {
  test(
    "sticky 422 before script, unsealed prefix and disabled replay " +
      (variant.prokbotVariant ?? "original"),
    async () => {
      const inputs = runInputs(variant);
      const frozen = freezeBatch(inputs, resolver)[0].frozen!;
      const cap = variant.prokbotVariant ? 4096 : undefined;
      const root = path.join(home, inputs.run);
      const opts = { root, frozen, current: () => frozen.plan.hashes };
      const hashes = {
        state: sha("state"),
        failure: sha("failure"),
        inputs: digest(inputs),
      };
      let responses = 0;
      const pos = { sequence: 1, phase: "prepare" };
      await assert.rejects(
        begin(opts, async (run) => {
          run.checkpoint(
            { sequence: 0, phase: "ready" },
            { state: { idx: 0, inputs: hashes.inputs } },
          );
          await run.dispatch("step-1", pos, async () => {
            const capture = await startCapture({
              position: () => pos,
              run,
              assertWire: () => {},
              script: () => {
                responses++;
                return undefined;
              },
            });
            try {
              assert.equal(await send(capture, measured(95904, cap)), 200);
              assert.equal(await send(capture, measured(95905, cap)), 422);
              assert.equal(await send(capture, body(cap)), 422);
              assert.throws(capture.assertOpen, /LOCKED/);
              assert.equal(responses, 1);
              assert.deepEqual(
                capture.state().failures.map((w) => w.error),
                ["V3_SCRIPT_BUDGET_EXCEEDED", "V3_SCRIPT_LOCKED"],
              );
            } finally {
              await capture.close();
            }
            throw Error("AFTER_422");
          });
        }),
        /AFTER_422/,
      );
      await assert.rejects(
        resume(opts, async () => {}),
        /V3_DISPATCH_UNKNOWN/,
      );
      const replay = (proof?: string) =>
        interrupted(root, inputs, 0, frozen.freeze, hashes, proof);
      assert.throws(() => replay(), /V3_DISABLE_DISPATCH/);
      const r = disabled(() => replay());
      assert.equal(r.first?.input, 95905);
      assert.equal(r.first?.cap, cap ?? null);
      assert.equal(r.budget.window.status, "REJECTED");
      assert.equal(r.unsent.length, 22);
      assert.equal(r.steps[0].dispatch, "UNKNOWN");
      assert.deepEqual(
        disabled(() => replay(r.proof)),
        r,
      );
      assert.throws(
        () => disabled(() => replay(sha("altered"))),
        /X_PREFIX_DIGEST/,
      );
      const blob = fs.readdirSync(root).find((s) => s.endsWith(".blob"))!;
      fs.appendFileSync(path.join(root, blob), "!");
      assert.throws(() => disabled(() => replay()), /V3_BLOB_CHANGED/);
    },
  );
}

test("disabled offline replay refuses sealed object corruption", async () => {
  const root = path.join(home, randomUUID()),
    f = frozen(base);
  await begin({ root, frozen: f, current: () => f.plan.hashes }, async (r) => {
    r.checkpoint({ sequence: 0, phase: "ready" }, { state: { value: 1 } });
  });
  const s = await seal(root);
  fs.appendFileSync(path.join(root, "sealed.json"), " ");
  assert.throws(() => disabled(() => verify(root, s.digest)), /V3_SEAL_DIGEST/);
});

function memoryAPI(fact: string) {
  const id = createHash("sha1")
    .update(fact.toLowerCase())
    .digest("hex")
    .slice(0, 16);
  const file = (rel: string, preview: string) => ({
    rel,
    preview,
    bytes: Buffer.byteLength(preview),
    sha256: sha(preview),
  });
  return {
    digest: sha(fact),
    agentMemoryFiles: [
      file("profile.md", "- (2026-12-13) " + fact + "\n"),
      file(".dreaming/synthesized/" + id + ".memory", ""),
    ],
    apiMemories: [{ id, kind: "profile", content: fact }],
  };
}
function conversation() {
  const t = script(base).trajectory!;
  const [group] = intervals(t);
  const evidence = group.group.map((d, i) => ({
    id: randomUUID(),
    occurredAt: i * 100,
    user: clipped(d.text),
    assistant: "Acknowledged",
  }));
  const extraction = {
    today: "2026-12-13",
    currentMemories: [],
    newEvidence: evidence,
  };
  const request = (payload: any, verification = false) =>
    inspectRequest("prokbot", verification ? 2 : 1, {
      model,
      stream: true,
      messages: [
        {
          role: "system",
          content: verification
            ? "<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>"
            : "<<SAND_MEMORY_SYNTHESIS_V1>>",
        },
        { role: "user", content: JSON.stringify(payload) },
      ],
    });
  const session = synthesis(t);
  const reply = (x: any, v = false) =>
    JSON.parse(session.reply(request(x, v), group.group)!.text);
  const proposal = reply(extraction);
  const validation = {
    today: extraction.today,
    currentMemories: [],
    evidence,
    proposedChanges: proposal.changes,
  };
  return { reply, session, group, proposal, extraction, validation, evidence };
}

test("synthesis binds all twelve items, complete snapshots, proposal and exact source without guessing IDs", () => {
  const { reply, group, proposal, validation, evidence } = conversation();
  assert.equal(evidence.at(-1)!.user.length, 8024);
  assert.deepEqual(proposal.changes, [
    {
      kind: "profile",
      action: "create",
      content: group.fact,
      sourceEvidenceIds: [evidence.at(-1)!.id],
    },
  ]);
  assert.deepEqual(reply(validation, true), { approved: true });
  assert.deepEqual(reply(validation, true), { approved: false });
  for (const patch of [
    { today: "2026-12-14" },
    { currentMemories: [{}] },
    { evidence: evidence.toReversed() },
    { proposedChanges: [] },
    { other: 1 },
  ]) {
    const c = conversation();
    assert.deepEqual(c.reply({ ...c.validation, ...patch }, true), {
      approved: false,
    });
  }
  for (const list of [
    evidence.slice(0, -1),
    [...evidence, evidence[0]],
    evidence.toReversed(),
    [evidence[0], evidence[0]],
    [],
    [{ ...evidence.at(-1), user: "unrelated" }],
  ]) {
    const c = conversation();
    assert.deepEqual(c.reply({ ...c.extraction, newEvidence: list }), {
      changes: [],
    });
  }
  const groups = intervals(script(base).trajectory!);
  assert.notEqual(groups[0].fact, groups[1].fact);
  assert(!groups.some((g) => g.fact.includes("Juniper")));
});

test("approval, finish, actual insert and retained memory are independently necessary", () => {
  const c = conversation();
  c.reply(c.validation, true);
  const p = c.session.proposals[0],
    fact = c.group.fact;
  const pre = { digest: sha("empty"), agentMemoryFiles: [], apiMemories: [] };
  const post = memoryAPI(fact);
  const report: any = {
    kind: "report",
    ordinal: 1,
    bot: "b",
    bootId: "a",
    generation: 1,
    invocation: 1,
    binding: "invocation",
    forwarded: true,
    outcome: "committed",
    evidenceIds: c.evidence.map((e) => e.id),
    evidenceCount: 12,
    inputMemoryCount: 0,
    changeCount: 1,
    finishObserved: true,
    finishCount: 1,
    reportedAt: at,
  };
  const observer = { bootId: "a", readiness: { serviceGeneration: 1 } };
  const before: any = { bot: "b", step: 12, memory: pre, observer };
  const after: any = { bot: "b", step: 13, memory: post, observer };
  const f = { report, before, after };
  const calls: any[] = [1, 2].map((seq) => ({
    seq,
    request: { sequence: 13 },
    complete: true,
    startedAt: at,
    finishedAt: at,
  }));
  const verify = (patch: any, records = [patch.report ?? report]) =>
    verifiedFinish({ ...f, ...patch }, p, [p], calls, records, fact);
  assert(verify({}));
  assert(retained(post, fact));
  assert(!retained(pre, fact));
  assert(!verify({}, [report, report]));
  assert(!verify({ after: { ...after, memory: pre } }));
  for (const patch of [
    { bootId: "x" },
    { bot: "x" },
    { generation: 3 },
    { finishCount: 2 },
    { finishObserved: false },
    { evidenceIds: [randomUUID()] },
    { changeCount: 0 },
    { changeCount: 2 },
    { outcome: "no-work" },
    { outcome: "rejected" },
    { forwarded: false },
    { invocation: null },
  ]) {
    assert(!verify({ report: { ...report, ...patch } }));
  }
  assert(
    !durable(
      pre,
      { ...post, agentMemoryFiles: post.agentMemoryFiles.slice(0, 1) },
      fact,
    ),
  );
  assert(!durable(pre, { ...post, apiMemories: [] }, fact));
  assert(!durable(post, post, fact));
  assert(
    !durable(
      pre,
      {
        ...post,
        agentMemoryFiles: post.agentMemoryFiles.map((a) => ({
          ...a,
          bytes: a.bytes + 1,
        })),
      },
      fact,
    ),
  );
});

test("restart requires physical process exit, distinct boot, same device and actual history and memory prefix", () => {
  const containerId = "host",
    a = { containerId, pid: 13, startedAt: at },
    b = { containerId, pid: 14, startedAt: "2026-12-13T02:00:00Z" };
  const start = {
    hostContainer: a,
    bot: { agentId: "b" },
    device: { deviceId: "d" },
  };
  const pre: any = {
    transcript: [{ id: "x", content: "before" }],
    bot: "b",
    memory: memoryAPI("fact"),
    observer: { bootId: "old", processStartedAt: a.startedAt },
  };
  const post: any = {
    ...pre,
    observer: { bootId: "new", processStartedAt: b.startedAt },
  };
  const r = {
    beforeHost: a,
    afterHost: b,
    deviceId: "d",
    agentId: "b",
    stoppedHost: {
      containerId,
      pid: 0,
      previousPid: 13,
      status: "exited",
      previousPidAlive: false,
      finishedAt: "2026-12-13T01:59:00Z",
    },
    transcriptEntriesBefore: 1,
    transcriptEntriesAfter: 1,
    transcriptIdDigestBefore: digest(["x"]),
    transcriptIdDigestAfter: digest(["x"]),
    memoryDigestBefore: pre.memory.digest,
    memoryDigestAfter: pre.memory.digest,
  };
  assert(recovery(start, r, pre, post));
  for (const patch of [
    { afterHost: a },
    { deviceId: "x" },
    { agentId: "x" },
    { stoppedHost: { ...r.stoppedHost, previousPidAlive: true } },
  ])
    assert(!recovery(start, { ...r, ...patch }, pre, post));
  for (const patch of [
    { observer: pre.observer },
    { memory: memoryAPI("other") },
    { transcript: [{ id: "x", content: "changed" }] },
  ])
    assert(!recovery(start, r, pre, { ...post, ...patch }));
});
function blob(bytes: Buffer) {
  return { id: sha(bytes), base64: bytes.toString("base64") };
}
function checkpoint(text: string, ordinal: number) {
  const field = (i: number, b: Buffer) =>
    Buffer.concat([Buffer.from([i * 8 + 2, b.length]), b]);
  const id = (i: number, d: { id: string }) =>
    field(i, Buffer.from(d.id, "hex"));
  const summary = "Synthetic conversation summary.";
  const summaryMessage = blob(
    Buffer.from(
      JSON.stringify({
        role: "user",
        content: summary,
        providerOptions: { cursor: { isSummary: true } },
      }),
    ),
  );
  const message = blob(
    Buffer.from(JSON.stringify({ role: "user", content: text })),
  );
  const archive = {
    ...blob(
      Buffer.concat([
        id(1, message),
        field(2, Buffer.from(summary)),
        id(4, summaryMessage),
      ]),
    ),
    summary,
    summaryMessage,
    windowTail: 0,
    messages: [message],
  };
  const turn = blob(Buffer.from("turn" + ordinal));
  const root = blob(Buffer.concat([id(8, turn), id(13, archive)]));
  return {
    agentId: "bot",
    at,
    rootId: root.id,
    rootBase64: root.base64,
    selfSummaryCount: 0,
    turnIds: [turn.id],
    archives: [archive],
  };
}

test("archive membership, actual adoption and adjacent distinct exits reject false absence, clipping, reappearance and resets", () => {
  const t = script(base).trajectory!,
    ds = script(base).deliveries;
  const [a, b] = t.targets;
  const history = t.targets.map((x) => ({
    id: x.id,
    role: "user",
    content: x.body,
  }));
  const one = "[north] " + a.body;
  const cp = checkpoint(one, 1);
  assert.equal(decodeCheckpoint(cp, "bot").length, 1);
  const broken = structuredClone(cp);
  broken.archives[0].messages[0].base64 = "YQ==";
  assert.throws(() => decodeCheckpoint(broken, "bot"));
  assert.throws(() => decodeCheckpoint({ ...cp, archives: [] }, "bot"));
  function main(
    seq: number,
    phase: string,
    sequence: number,
    content: string,
    kind = "main_chat",
  ): WireCapture {
    const body = { messages: [{ role: "user", content }] };
    return {
      seq,
      phase,
      request: { sequence, phase },
      kind,
      complete: true,
      body,
      jsonSha256: digest(body),
    } as any;
  }
  const summary = "Synthetic conversation summary.";
  const wire = [
    main(1, "source", 2, one),
    main(2, "pressure", 3, one, "compaction_summary"),
    main(3, "pressure", 3, a.body),
    main(4, "pressure", 4, summary),
    main(5, "pressure", 15, "[inventory] " + b.body),
    main(6, "pressure", 16, b.body, "compaction_summary"),
    main(7, "pressure", 17, summary),
    main(8, "exit", 24, summary),
    main(9, "restart", 26, summary),
  ];
  const first = compactions(
    [{ bot: "bot", step: 3, checkpoint: cp }],
    wire.slice(0, 4),
    ds,
    history,
  );
  assert.equal(first.count, 1);
  assert.equal(
    compactions(
      [{ bot: "bot", step: 3, checkpoint: cp }],
      wire.slice(0, 3),
      ds,
      history,
    ).count,
    0,
  );
  const bounds = {
    complete: true,
    count: 2,
    requested: 2,
    rows: [
      ...first.rows,
      {
        ...first.rows[0],
        id: "second",
        request: 6,
        adopted: 7,
        sources: [b.source],
      },
    ],
  };
  const run = (w = wire, d = ds, h = history, reset = false) =>
    naturalExits(t, w, d, h, bounds, true, reset);
  assert.equal(run().pressure, "MET");
  assert.equal(run(wire, ds, history, true).pressure, "UNRESOLVED");
  assert.equal(
    run(wire, ds, [...history, { ...history[0], id: "other" }]).pressure,
    "UNRESOLVED",
  );
  for (const content of [a.body, a.fragments[0]]) {
    const w = wire.with(-1, main(9, "restart", 26, content));
    assert(run(w).points[0].reappears);
    assert.notEqual(run(w).pressure, "MET");
  }
  const echo = scanMain(main(10, "exit", 24, a.answers[0]), a, "ref");
  assert(echo.answer);
  assert(!echo.raw);
  const cut = structuredClone(wire);
  cut[4].body = { messages: [] };
  assert.equal(run(cut).pressure, "UNRESOLVED");
});

test("Host turn binds a separate daemon receipt, Main message ID and same-request native replies", () => {
  const input = {
    id: "turn",
    role: "user",
    requestId: "native",
    content: "batch",
  };
  const reply = { id: "reply", kind: "send-message", requestId: "native" };
  const ack = {
    agentId: "agent",
    inputId: "prokbot-agent-seq-1",
    messages: [{ id: "reply" }],
  };
  const check = (messages: unknown[], receipt = ack, wire = "[turn] batch") =>
    nativeTurn(messages, 0, "batch", wire, receipt);
  assert(check([input, reply]));
  assert(!check([input, reply], { ...ack, inputId: "native" }));
  assert(!check([input, reply], { ...ack, inputId: "prokbot-agent-seq-2" }));
  assert(!check([input, reply], ack, "[other] batch"));
  assert(!check([input, reply, { ...input, id: "other" }]));
  assert(!check([input, { ...reply, requestId: "other" }]));
  assert(!check([input, { ...reply, id: "other" }]));
  assert(!check([input, reply, reply]));
  assert(!check([input], { ...ack, messages: [] }));
});

test("short synthetic seal independently reconstructs synthesis, retained files, boot and disabled report", async () => {
  const { replaySample } =
    await import("../../online/benchmark/measurement/v3/report.ts");
  const { prokBotMemoryObserverSourceDigests } =
    await import("../../online/benchmark/prokbot/runtime.ts");
  const { mapRoute } =
    await import("../../online/benchmark/measurement/v3/grading/routes.ts");
  const inputs = runInputs(short);
  inputs.canaries = {
    answer: "answer-marker",
    grader: "grader-marker",
    annotation: "annotation-marker",
    future: "future-marker",
  };
  const f = freezeBatch(inputs, resolver)[0].frozen!,
    build = f.plan.prokbotBuild!;
  const root = path.join(home, inputs.run);
  const schedule = script(short);
  const t = schedule.trajectory!,
    synth = synthesis(t);
  const [group] = intervals(t);
  // Use the file loaded by measurement mode, independently of the replay pin.
  const pin = {
    ...prokBotMemoryObserverSourceDigests(),
    observerSha256: sha(
      fs.readFileSync(
        new URL(
          "../../online/benchmark/measurement/native-memory-progress.mjs",
          import.meta.url,
        ),
      ),
    ),
  };
  assert.notEqual(
    pin.observerSha256,
    prokBotMemoryObserverSourceDigests().observerSha256,
  );
  assert.deepEqual(pin, prokBotMemoryObserverSourceDigests(false, true));
  const hostContainer = { containerId: "h", pid: 123, startedAt: at };
  const settings = {
    contextWindowTokens: 100000,
    summaryThresholdTokens: 68000,
    maxOutputTokens: 4096,
    sandMultitask: "0",
    route: { effort: "low", fallbacks: 0, adaptiveClassifier: false },
  };
  const nativeBudget = {
    ...build,
    maxOutputTokens: 4096,
    runtimeFilesSha256: sha("files"),
  };
  const bot = "b",
    device = "d";
  const observations: any[] = [],
    transcript: any[] = [];
  const memory = memoryAPI(group.fact);
  const records: any[] = [];
  let tick = 0,
    lastInput: any,
    sequence = 0,
    phase = "",
    sent = 0,
    generation = 1;
  function observer() {
    const file = (sha256: string) => ({ sha256, path: "fixture" });
    return {
      schema: "prok-native-memory-observer-v1",
      bootId: "boot" + generation,
      pid: 1,
      processStartedAt: generation === 1 ? at : "2026-12-13T02:00:00.000Z",
      readiness: {
        attached: true,
        attachedAt: at,
        currentService: "observed",
        serviceGeneration: 1,
      },
      digests: {
        observer: file(pin.observerSha256),
        wrapper: file(pin.overlaySha256),
        library: file(pin.librarySha256),
        loadedObserverSha256: pin.observerSha256,
        loadedWrapperSha256: pin.overlaySha256,
      },
      activeInvocations: [],
      pidAlive: true,
      writeErrors: 0,
      records: generation === 1 ? records : [],
    };
  }
  const position = () => ({ phase, sequence });
  const watermark = { reason: "NOT_APPLICABLE" as const, detail: "fixture" };
  await begin(
    { root, frozen: f, current: () => f.plan.hashes },
    async (run) => {
      const endpoint = await startCapture({
        run,
        position,
        assertWire: () => {},
        script: (r) => synth.reply(r, schedule.deliveries.slice(0, sent)),
      });
      const record = (source: string, x: unknown) =>
        run.record(
          {
            ...position(),
            kind: source === "delivery" ? "delivery" : "runtime",
            source: "prokbot." + source,
            sourceVersion: "fixture",
          },
          x,
        );
      let n = 0;
      try {
        for (const action of schedule.actions) {
          phase = action.phase;
          sequence++;
          await run.dispatch("step-" + sequence, position(), async () => {
            const evidence = [];
            let receipt, advance;
            if (action.action === "prepare")
              record("start", {
                bot: { agentId: bot },
                device: { deviceId: device },
                hostContainer,
                memoryObserver: observer(),
                runtime: { images: { hostImageId: build.hostImageId } },
                operatorSettings: settings,
                routeMetadata: { model, brokerMode: "external" },
                nativeBudget,
              });
            if (action.action === "deliver") {
              const d = action.delivery,
                route = mapRoute("prokbot", d);
              lastInput = { id: d.id, at, tick: ++tick };
              record("input", lastInput);
              const req = body(4096);
              req.messages[0].content = "[t" + sent + "u] " + d.text;
              transcript.push({
                role: "user",
                id: "t" + sent + "u",
                content: d.text,
                timestampMs: sent,
                requestId: "req-" + d.id,
              });
              const response = {
                id: "reply-" + d.id,
                kind: "send-message",
                requestId: "req-" + d.id,
              };
              transcript.push(response);
              const ack = {
                id: d.id,
                sequence: ++sent,
                agentId: bot,
                messages: [{ id: response.id }],
                inputId: "prokbot-" + bot + "-seq-" + sent,
                idle: true,
              };
              observations.push(ack);
              assert.equal(await send(endpoint, req), 200);
              const w = endpoint.capturesSince(n)[0];
              evidence.push(
                record("delivery", { d, ack, route, wire: w.request }),
              );
              receipt = {
                ...route,
                id: d.id,
                sequence: d.sequence,
                wire: w.body,
              };
            }
            if (action.action === "advance") {
              const evidence = group.group.map((d, i) => ({
                id: randomUUID(),
                occurredAt: i,
                user: d.text,
                assistant: "ok",
              }));
              const extract = {
                today: "2026-12-13",
                currentMemories: [],
                newEvidence: evidence,
              };
              const issue = (x: unknown, check = false) =>
                send(endpoint, {
                  ...body(4096),
                  tools: [],
                  messages: [
                    {
                      role: "system",
                      content: check
                        ? "<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>"
                        : "<<SAND_MEMORY_SYNTHESIS_V1>>",
                    },
                    { role: "user", content: JSON.stringify(x) },
                  ],
                });
              assert.equal(await issue(extract), 200);
              assert.equal(
                await issue(
                  {
                    today: extract.today,
                    evidence,
                    currentMemories: [],
                    proposedChanges: synth.proposals[0].changes,
                  },
                  true,
                ),
                200,
              );
              records.push({
                kind: "report",
                ordinal: 1,
                bootId: "boot1",
                generation: 1,
                binding: "invocation",
                invocation: 1,
                bot,
                outcome: "committed",
                evidenceCount: 5,
                inputMemoryCount: 0,
                changeCount: 1,
                durationMs: 20,
                reportedAt: at,
                evidenceIds: evidence.map((e) => e.id),
                finishObserved: true,
                finishCount: 1,
                forwarded: true,
              });
              advance = {
                startedAt: at,
                steps: 18,
                elapsedMs: 18000,
                quiescent: true,
              };
            }
            if (action.action === "restart") {
              generation++;
              const ids = sha(
                "[" +
                  transcript.map((m) => JSON.stringify(m.id)).join(", ") +
                  "]",
              );
              record("restart", {
                beforeHost: hostContainer,
                afterHost: {
                  ...hostContainer,
                  pid: 124,
                  startedAt: "2026-12-13T02:00:00.000Z",
                },
                stoppedHost: {
                  containerId: "h",
                  previousPid: 123,
                  pid: 0,
                  status: "exited",
                  previousPidAlive: false,
                  finishedAt: "2026-12-13T01:59:59.000Z",
                },
                deviceId: device,
                agentId: bot,
                operatorContext: settings,
                nativeBudget,
                memoryObserver: observer(),
                transcriptEntriesBefore: transcript.length,
                transcriptEntriesAfter: transcript.length,
                transcriptIdDigestBefore: ids,
                transcriptIdDigestAfter: ids,
                memoryDigestBefore: memory.digest,
                memoryDigestAfter: memory.digest,
              });
            }
            const storage = {
              state: { agent: { id: bot }, observer: observer(), transcript },
              memory: records.length
                ? memory
                : {
                    digest: sha("empty"),
                    agentMemoryFiles: [],
                    apiMemories: [],
                  },
            };
            const state = {
              storage,
              readback: { device },
              generation,
              session: bot,
            };
            evidence.push(record("state", state));
            if (advance)
              record("wait", {
                timing: {
                  inputAt: lastInput,
                  at,
                  kind: "deadline",
                  steps: 18,
                  tick: (tick += 19000),
                  elapsedMs: 18000,
                  sinceInputMs: 19000,
                },
                state,
              });
            const wire = endpoint.capturesSince(n);
            n += wire.length;
            return {
              state: {
                ...state,
                ...position(),
                ...f.plan,
                freeze: f.freeze,
                at,
                evidence,
                watermark,
                wire,
                issues: [],
                status: "OBSERVED",
                receipt,
                advance,
              },
              watermark,
            };
          });
        }
        phase = "shutdown";
        sequence++;
        record("export", { partialTranscript: transcript, observations });
      } finally {
        await endpoint.close();
      }
      run.checkpoint(position(), {
        state: { stopped: true, completed: n },
        watermark,
      });
    },
  );
  const { digest: sealHash } = await seal(root);
  const report = disabled(() => replaySample(root, sealHash, inputs, 0, f));
  assert.equal(report.observation?.synthesis?.commits, 1);
  assert.equal(report.receipt.nextWaitSeconds, 26);
  assert.deepEqual(report.receipt.blockers, []);
  assert.equal(report.receipt.window.status, "UNKNOWN");
});
