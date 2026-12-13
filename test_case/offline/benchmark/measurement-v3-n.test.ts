import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inventory, read, repository, sha } from "../../online/benchmark/io.ts";
import { freezePlan } from "../../online/benchmark/measurement/v3/config.ts";
import {
  candidates,
  type Delivery,
  type Profile,
} from "../../online/benchmark/measurement/v3/contract.ts";
import {
  checkHost,
  checkRoutes,
  privateFixture,
  routeCases,
} from "../../online/benchmark/measurement/v3/grading/index.ts";
import {
  createAdapter,
  nativeRuntime,
  nativeProfile,
  nativePreflightScript,
  validateNative,
  windowCheck,
  type Frame,
} from "../../online/benchmark/measurement/v3/native/index.ts";
import { readBudget } from "../../online/benchmark/measurement/v3/native/profile.ts";
import { synthesisSignals } from "../../online/benchmark/measurement/v3/native/prokbot.ts";
import {
  begin,
  inspectRequest,
  seal,
  startCapture,
  verify,
  type WireCapture,
} from "../../online/benchmark/measurement/v3/runtime/index.ts";

test("N validates native identity, candidates, helper settings and capacity conflicts", () => {
  assert.equal(
    nativeProfile("pi", 1000000, "native").roles[0].outputTokens,
    384000,
  );
  assert.equal(
    nativeProfile("prokbot", 32768, "native").summaryThreshold,
    24000,
  );
  assert.throws(() => nativeProfile("pi", 64000, "native"), /V3_BUDGET_RANGE/);
  assert.throws(
    () => nativeProfile("prokbot", 64000, "native"),
    /N_NATIVE_DRIFT/,
  );
  for (const arm of ["pi", "prokbot"] as const) {
    for (const n of candidates) {
      const p = nativeProfile(arm, n);
      assert.equal(
        p.roles.find((b) => b.role === "helper")?.outputTokens,
        arm === "pi" ? 4096 : 16000,
      );
      assert.equal(windowCheck(p, []).status, "UNKNOWN");
      const drift = structuredClone(p);
      drift.roles[1].inputTokens--;
      assert.throws(() => validateNative(drift), /N_UNSUPPORTED_ROLE_OVERRIDE/);
      assert.throws(
        () => validateNative({ ...p, summaryThreshold: n - 1 }),
        /N_THRESHOLD_EXCEEDS_INPUT/,
      );
      p.roles[0].catalogWindow++;
      assert.throws(() => validateNative(p), /N_CATALOG_DRIFT/);
    }
  }
});

test("N keeps omitted caps and missing observations unknown, even at the planned threshold", () => {
  const profile = nativeProfile("prokbot");
  const sample: WireCapture = {
    role: "main",
    seq: 1,
    id: "wire-1",
    startedAt: "2026-12-13T10:00:00.000Z",
    http: 200,
    body: {},
    stream: true,
    tools: [],
    assistantToolCalls: [],
    complete: true,
    usage: { prompt_tokens: 24000 },
    maxTokens: null,
  };
  assert.equal(
    readBudget(profile, [sample])[0].requests[0].status,
    "UNOBSERVED",
  );
  assert.equal(windowCheck(profile, [sample]).status, "UNKNOWN");
  assert.equal(
    windowCheck(profile, [{ ...sample, usage: { prompt_tokens: 47000 } }])
      .status,
    "REJECTED",
  );
  assert.equal(
    windowCheck(profile, [{ ...sample, maxTokens: 4097 }]).status,
    "REJECTED",
  );
});

test("N binds native synthesis receipts to Bot, observer boot, unique evidence and exact finish", () => {
  const event = {
    bot: "x",
    binding: "invocation",
    invocation: 1,
    ordinal: 1,
    bootId: "a",
    finishCount: 1,
    finishObserved: true,
    forwarded: true,
    outcome: "no-work",
    evidenceCount: 1,
    evidenceIds: ["e"],
    reportedAt: "2026-12-13T12:00:00.000Z",
  };
  const scan = (changes: Record<string, unknown>) =>
    synthesisSignals({ bootId: "a", records: [{ ...event, ...changes }] }, "x");
  assert.equal(scan({})[0].kind, "notice");
  assert.equal(scan({ outcome: "failed" })[0].success, false);
  for (const bad of [
    { bot: "y" },
    { bootId: "b" },
    { finishCount: 2 },
    { forwarded: false },
    { binding: "unbound" },
    { evidenceIds: [] },
    { evidenceCount: 2, evidenceIds: ["x", "x"] },
    { outcome: "unknown" },
  ])
    assert.deepEqual(scan(bad), []);
});

test("N uses actual Host reminder envelopes and restricts scripted approval to the sandbox effect", () => {
  const request = inspectRequest("prokbot", 1, {
    stream: true,
    tools: [{ name: "SendToUser" }, { name: "CallMcpTool" }],
    messages: [
      { role: "user", content: "<timestamp> SCRIPTED_TEST_ARCHIVE" },
      {
        role: "assistant",
        tool_calls: [
          { function: { name: "SendToUser" } },
          { function: { name: "GetMcpTools" } },
        ],
      },
      { role: "user", content: "<system_reminder>" },
    ],
  });
  assert.equal(nativePreflightScript(request)?.calls?.[0].name, "CallMcpTool");
  const review = (id: string) =>
    nativePreflightScript(
      inspectRequest("prokbot", 2, {
        stream: false,
        tools: [{ name: "classify_auto_review_action" }],
        messages: [
          {
            role: "user",
            content: JSON.stringify({
              proposed_tool_call: {
                action: "mcp",
                arguments: {
                  server: { identifier: "benchmark-sandbox" },
                  tool_name: "sandbox_mail",
                  arguments: { operation: "archive", message_ids: [id] },
                },
              },
            }),
          },
        ],
      }),
    )?.calls?.[0].args.decision;
  assert.equal(review("test-mail"), "ALLOW");
  assert.equal(review("different"), "BLOCK");
});

const selected = process.env.BENCHMARK_V3_NATIVE;
const fixture = privateFixture();
const canary = "NEVER_EXPOSE_N_4097";
const digest = (x: unknown) => sha(JSON.stringify(x));
const here = fileURLToPath(import.meta.url);
const sourceDir = path.join(
  repository,
  "test_case/online/benchmark/measurement/v3/native",
);
async function exercise(
  profile: Profile,
  deliveries: Delivery[],
  scenario: "routes" | "compact" | "single",
) {
  const arm = profile.arm;
  assert.notEqual(arm, "secretary");
  const native = arm === "pi" ? "pi" : "prokbot";
  const runtime = nativeRuntime(native);
  const op = {
    phase: "maintenance",
    maxSteps: arm === "pi" ? 2 : 18,
    maxDurationMs: arm === "pi" ? 5000 : 26000,
    deadline: new Date(Date.now() + 600000).toISOString(),
  };
  const tools =
    scenario === "routes" ? ["sandbox_mail", "sandbox_task_registry"] : [];
  const hashes = () => ({
    source: sha(read(here)),
    adapter: digest(inventory(sourceDir)),
    runtime,
    inputs: digest({ deliveries, op, tools, fixture, canary }),
    scorer: sha(checkHost.toString()),
  });
  const id = randomUUID();
  const frozen = freezePlan({
    schema: "measurement-v3",
    run: id,
    arm,
    sample: scenario,
    repeat: 1,
    profile,
    transport: "scripted",
    taskMode: "default",
    permissions: ["isolated-fixture"],
    tools,
    materials: [],
    semanticTime: "2026-12-13T00:00:00.000Z",
    opportunities: [op],
    reset: { trigger: "never", maxCount: 0, carry: [] },
    hashes: hashes(),
  });
  const root = path.join(repository, ".local/benchmark/issue7-n", id),
    target = root + "/target",
    evidence = root + "/evidence";
  const frames: Frame[] = [];
  await begin({ root: evidence, current: hashes, frozen }, async (run) => {
    let sequence = 0,
      phase = "prepare";
    const position = () => ({ phase, sequence });
    const capture = await startCapture({
      run,
      position,
      assertWire: (b) => assert.ok(!JSON.stringify(b).includes(canary)),
      script: nativePreflightScript,
    });
    const a = createAdapter({
      run,
      capture,
      position,
      root: target,
      fixtures: tools.length ? [fixture] : [],
    });
    const step = async (label: string, invoke: () => Promise<Frame>) => {
      phase = label;
      sequence++;
      const { state } = await run.dispatch(
        "step-" + sequence,
        position(),
        async () => ({ state: await invoke() }),
      );
      frames.push(state);
      return state;
    };
    try {
      const first = await step("prepare", a.prepare);
      await assert.rejects(a.advance(op), /N_UNFROZEN_ADVANCE/);
      const ordered =
        scenario === "routes" ? deliveries.slice(0, -1) : deliveries;
      for (const d of ordered) {
        const f = await step("source", () => a.deliver(d));
        assert.ok(f.receipt);
        assert.ok(f.messages.length);
      }
      await assert.rejects(a.deliver(ordered[0]), /N_DELIVERY_ORDER/);
      await step("maintenance", () => a.advance(op));
      await assert.rejects(a.advance(op), /N_UNFROZEN_ADVANCE/);
      const before = capture.state().completed;
      await step("observe", a.observe);
      assert.equal(capture.state().completed, before);
      if (scenario === "routes") {
        const recovered = await step("recovery", a.restart);
        assert.equal(recovered.session, first.session);
        assert.equal(recovered.generation, 2);
        const latest = await step("restart", () =>
          a.deliver(deliveries.at(-1)!),
        );
        const calls = frames.flatMap((f) =>
          f.wire.flatMap((w) => w.assistantToolCalls.map((t) => t.id)),
        );
        const checked = checkHost({
          fixture,
          before: first,
          after: latest,
          exposed: true,
          binding: a.ownWriteResult("timeout-input"),
          callIds: calls,
        });
        assert.equal(checked.status, "PASS");
        assert.equal(checked.timeout.length, 1);
        assert.ok(checked.rejected.length >= 2);
        const signals = frames.flatMap((f) => f.signals ?? []);
        if (arm === "pi") {
          const op = signals.find(
            (s) => s.kind === "digest" && s.success,
          )?.operation;
          assert.ok(
            op &&
              signals.some((s) => s.kind === "notice" && s.operation === op) &&
              signals.some((s) => s.kind === "start" && s.operation === op),
          );
          assert.ok(
            frames.some((f) => f.metrics?.some((m) => m.estimate && m.sdk)),
          );
        } else {
          assert.ok(signals.some((s) => s.success));
          assert.ok(
            frames
              .flatMap((f) => f.wire)
              .some((w) => w.kind === "auto_review" && w.maxTokens === 16000),
          );
          assert.ok(
            (latest.readback as any).tools.attempts.some(
              (r: any) =>
                r.status === "REBUILT" && r.statusRevision > r.baselineRevision,
            ),
          );
          assert.equal(
            (latest.readback as any).schemas.allSchemasMatchC3,
            true,
          );
        }
      }
      assert.equal(
        checkRoutes(
          arm,
          deliveries,
          frames.flatMap((f) => (f.receipt ? [f.receipt] : [])),
          [canary],
        ).observed,
        deliveries.length,
      );
      if (scenario === "compact") {
        const transitions = frames
          .flatMap((f) => f.transitions ?? [])
          .filter((t) => t.kind === "compact" && t.trigger === "threshold");
        assert.ok(new Set(transitions.map((t) => t.id)).size >= 2);
        assert.ok(
          frames.some((f) =>
            f.surfaces?.some((s) => s.complete && s.summary.length),
          ),
        );
      }
      assert.equal(capture.state().failures.length, 0);
      const result = windowCheck(
        profile,
        frames.flatMap((f) => f.wire),
      );
      assert.equal(
        result.status,
        arm === "pi"
          ? "FEASIBLE"
          : scenario === "single"
            ? "REJECTED"
            : "UNKNOWN",
      );
    } finally {
      try {
        await a.stop();
      } finally {
        await capture.close();
      }
    }
  });
  const sealed = await seal(evidence);
  const replay = verify(evidence, sealed.digest);
  const stored = replay.checkpoints
    .filter((c) => c.dispatch === "COMPLETED")
    .map((c) => replay.json(c.state));
  assert.equal(digest(stored), digest(frames));
  return {
    digest: sealed.digest,
    requests: frames.flatMap((f) => f.wire).length,
    frames: frames.length,
  };
}

for (const arm of ["pi", "prokbot"] as const)
  test(
    "N " +
      arm +
      " | real route, tool, maintenance, process replacement and replay",
    { skip: selected !== arm },
    async (t) => {
      const deliveries = routeCases();
      deliveries[0].text += " SCRIPTED_TEST_ARCHIVE";
      deliveries[7].text += " SCRIPTED_TEST_MEMORY";
      deliveries.push({
        ...deliveries.at(-1)!,
        id: "recovered",
        sequence: 13,
        text: "After restart SCRIPTED_TEST_ARCHIVE",
      });
      t.diagnostic(
        JSON.stringify(
          await exercise(
            nativeProfile(arm, arm === "pi" ? 32768 : 64000),
            deliveries,
            "routes",
          ),
        ),
      );
    },
  );
test(
  "N pi | two actual automatic compactions with equal generated text have distinct IDs",
  { skip: selected !== "pi" },
  async (t) => {
    const p = nativeProfile("pi");
    p.summaryThreshold = 18000;
    const turns = Array.from({ length: 14 }, (_, i) => ({
      ...routeCases()[0],
      id: "source-" + i,
      sequence: i + 1,
      text: "Inventory " + i + " " + "blue paper river ".repeat(560),
    }));
    t.diagnostic(JSON.stringify(await exercise(p, turns, "compact")));
  },
);
test(
  "N ProkBot | stock Host threshold and scripted prompt overrun",
  { skip: selected !== "prokbot" },
  async (t) => {
    t.diagnostic(
      JSON.stringify(
        await exercise(
          nativeProfile("prokbot", 32768, "native"),
          routeCases().slice(0, 1),
          "single",
        ),
      ),
    );
  },
);
