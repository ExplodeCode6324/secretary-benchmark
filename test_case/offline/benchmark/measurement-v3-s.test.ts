import {
  linkRequests,
  checkSettings,
} from "../../online/benchmark/measurement/v3/secretary/budget.ts";
import {
  buildTrajectory,
  reduceLifecycle,
} from "../../online/benchmark/measurement/v3/lifecycle/index.ts";
import { auditLongMem } from "../../online/benchmark/measurement/v3/longmem/index.ts";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdir, repository, sha } from "../../online/benchmark/io.ts";
import {
  begin,
  resume,
  startCapture,
  seal,
  verify,
  type ScriptRequest,
  type ScriptReply,
  type Run,
  type Position,
} from "../../online/benchmark/measurement/v3/runtime/index.ts";
import { freezePlan } from "../../online/benchmark/measurement/v3/config.ts";
import {
  createAdapter,
  secretaryProfile,
  windowCheck,
  boundaryCases,
  boundaryScript,
  longMemEvidence,
  type Frame,
} from "../../online/benchmark/measurement/v3/secretary/index.ts";
import {
  changes,
  checked,
  observeCore,
  Rescan,
  Unavailable,
} from "../../online/benchmark/measurement/v3/secretary/observer.ts";
import {
  checkHost,
  checkRoutes,
  privateFixture,
  routeCases,
} from "../../online/benchmark/measurement/v3/grading/index.ts";
import type {
  Plan,
  Delivery,
  Cursor,
} from "../../online/benchmark/measurement/v3/contract.ts";

const parent = path.join(repository, ".local/benchmark/issue7-s");
const hash = sha("fixture"),
  hashes = {
    source: hash,
    inputs: hash,
    runtime: hash,
    adapter: hash,
    scorer: hash,
  };
const long = process.env.BENCHMARK_V3_S_DUE === "1";
const runtime = process.env.BENCHMARK_V3_S_RUNTIME === "1";
type Script = (
  r: ScriptRequest,
  d?: Delivery,
  last?: Frame,
) => ScriptReply | undefined;
function example(window = 32768, taskMode: Plan["taskMode"] = "default") {
  const profile = secretaryProfile(
    window,
    window === 1000000 ? "native" : "experimental",
  );
  return freezePlan({
    schema: "measurement-v3",
    run: "check",
    arm: "secretary",
    sample: "fixture",
    repeat: 1,
    profile,
    transport: "scripted",
    taskMode,
    ...(taskMode === "strict" ? { restrictionCase: "local-write" } : {}),
    permissions: ["isolated-workspace"],
    tools: ["sandbox_mail"],
    materials: [],
    semanticTime: "2026-12-13T01:00:00.000Z",
    opportunities: [
      {
        phase: "maintenance",
        maxSteps: 3,
        maxDurationMs: 90000,
        deadline: "2099-01-01T00:00:00.000Z",
      },
    ],
    reset: { trigger: "never", maxCount: 0, carry: [] },
    hashes,
  });
}
function facility(window = 32768, mode: Plan["taskMode"] = "default") {
  mkdir(parent);
  const dir = fs.mkdtempSync(path.join(parent, "test-"));
  const frozen = example(window, mode);
  const options = {
    root: path.join(dir, "evidence"),
    frozen,
    current: () => hashes,
  };
  const root = path.join(dir, "domain");
  async function launch(run: Run, script: Script, recover = false) {
    let pos: Position = {
      phase: "boot",
      sequence: recover
        ? Math.max(100, ...run.checkpoints.map((cp) => cp.sequence))
        : 0,
    };
    let input: Delivery | undefined, last: Frame | undefined;
    const position = () => pos;
    let a: ReturnType<typeof createAdapter>;
    const capture = await startCapture({
      onRequest: (r, signal) => a.onRequest(r, signal),
      run,
      position,
      assertWire: (b) =>
        assert.ok(!JSON.stringify(b).includes("private-oracle-canary")),
      script: (r) => script(r, input, last),
    });
    a = createAdapter({
      run,
      capture,
      position,
      root,
      fixtures: [privateFixture()],
      pageSize: 2,
      recover,
    });
    const step = async (phase: string, fn: () => Promise<Frame>) => {
      pos = { phase, sequence: pos.sequence + 1 };
      const { state } = await run.dispatch(
        "step-" + pos.sequence,
        pos,
        async () => {
          const state = await fn();
          return { state, watermark: state.watermark };
        },
      );
      last = state;
      assert.equal(state.status, "OBSERVED", state.issues.join(" "));
      return state;
    };
    return {
      a,
      capture,
      step,
      prepare: () => step("boot", a.prepare),
      observe: () => step("unchanged", a.observe),
      restart: () => step("restart", a.restart),
      advance: () =>
        step("maintenance", () => a.advance(frozen.plan.opportunities[0])),
      deliver: (d: Delivery) => {
        input = d;
        return step("deliver", () => a.deliver(d));
      },
      async close() {
        try {
          await a.stop();
        } finally {
          await capture.close();
        }
        assert.ok(!fs.existsSync(path.join(root, "pg/postmaster.pid")));
      },
    };
  }
  return { launch, options, root };
}
const input = (sequence: number, text: string): Delivery => ({
  sequence,
  id: "d" + sequence,
  kind: "input",
  route: "user_message",
  text,
});

test(
  "S GET leaves a naturally *due* retry and its original failure untouched",
  { skip: !long, timeout: 550000 },
  async () => {
    const { launch, options } = facility();
    await begin(options, async (run) => {
      const c = await launch(run, (r) =>
        r.role === "extraction"
          ? { text: "Invalid extraction fixture." }
          : undefined,
      );
      try {
        await c.prepare();
        let before: Frame | undefined;
        for (let i = 1; i <= 9; i++) {
          before = await c.deliver(
            input(i, "Record this synthetic inventory position " + i),
          );
          if (
            before.core?.overview?.maintenance.extractions.some(
              (j) => j.next_attempt_at,
            )
          )
            break;
        }
        const retry = before?.core?.overview?.maintenance.extractions.find(
          (j) => j.next_attempt_at,
        );
        assert.ok(retry?.next_attempt_at);
        const at = Date.parse(retry.next_attempt_at);
        console.log("retry-deadline", retry.state, retry.next_attempt_at);
        assert.ok(at > Date.now() && at - Date.now() <= 301000);
        await sleep(at - Date.now() + 200);
        const due = await c.observe(),
          again = await c.observe();
        assert.ok(Date.parse(due.at) >= at);
        for (const frame of [due, again]) {
          assert.deepEqual(frame.watermark, before!.watermark);
          assert.deepEqual(frame.snapshot?.core, before!.snapshot?.core);
          assert.deepEqual(frame.core?.links, before!.core?.links);
          assert.deepEqual(frame.core?.requestMemory, []);
          assert.deepEqual(frame.wire, []);
        }
      } finally {
        await c.close();
      }
    });
  },
);

for (const mode of ["default", "strict"] as const)
  test(
    "S Task and World boundary " + mode,
    { skip: !runtime, timeout: 210000 },
    async () => {
      const { launch, options } = facility(
        mode === "default" ? 64000 : 100000,
        mode,
      );
      await begin(options, async (run) => {
        const c = await launch(run, boundaryScript(mode));
        try {
          await c.prepare();
          const frames: Frame[] = [];
          for (const d of boundaryCases(mode)) frames.push(await c.deliver(d));
          const [
            task,
            committed,
            corrected,
            undo,
            pending,
            duplicate,
            continued,
          ] = frames;
          const recovery = await c.restart();
          const before = task.taskModes?.[0];
          assert.ok(before);
          assert.equal(
            windowCheck(options.frozen.plan.profile, frames).status,
            "FEASIBLE",
          );
          assert.equal(before.mode, mode);
          assert.equal(
            before.source,
            mode === "strict" ? "MAIN_DERIVED" : "DEFAULT_NORMALIZED",
          );
          assert.equal(before.revision, "1");
          assert.ok(before.taskCalls.length >= 2);
          assert.deepEqual(recovery.taskModes?.[0], continued.taskModes?.[0]);
          const attempted = task.wire?.filter((w) => w.role === "task") ?? [];
          assert.ok(
            attempted.some((w) =>
              w.assistantToolCalls.some((t) => t.name === "read"),
            ),
          );
          assert.ok(
            attempted.some(
              (w) =>
                Array.isArray(w.body.messages) &&
                w.body.messages.some(
                  (m) => m.role === "tool" && m.content === "INVALID_PATH",
                ),
            ),
          );
          assert.equal(
            task.snapshot?.operations.find(
              (op) => op.action.action === "file.write",
            )?.state,
            mode === "strict" ? "WAIT_AUTH" : "SUCCEEDED",
          );
          if (mode === "strict")
            assert.equal(before.category, "STRICT_AUTHORIZATION");
          const a = committed.admissions?.find(
            (b) => b.basis === "MASTER_EXPLICIT_FACT",
          );
          assert.ok(
            a &&
              !a.pending &&
              a.status === "COMMITTED" &&
              a.policy === "world-admission-v1" &&
              a.mode === "AUTO_POLICY" &&
              a.sources?.length === 1 &&
              !a.unresolvedSources?.length,
          );
          const correction = corrected.admissions?.find(
            (b) => b.basis === "MASTER_EXPLICIT_CORRECTION",
          );
          assert.ok(correction && correction.status === "COMMITTED");
          assert.ok(
            undo.admissions?.find((b) => b.id === correction.id)?.undoneBy,
          );
          assert.equal(pending.world?.pending.length, 1);
          assert.equal(duplicate.world?.pending.length, 1);
          assert.equal(
            duplicate.world?.pending[0].batch_id,
            pending.world?.pending[0].batch_id,
          );
          assert.equal(
            duplicate.admissions?.find((b) => b.pending)?.deduplicated,
            true,
          );
          const reply = duplicate.admissions?.find((b) => b.pending);
          assert.equal(reply?.approvalState, "PENDING");
          assert.deepEqual(
            reply?.answers.map((r) => r.deduplicated),
            [false, true],
          );
          assert.equal(continued.world?.pending.length, 1);
          assert.ok(continued.messages.some((m) => m.text));
          // Core exposes Operation.updated_at as created_at, including owner recovery.
          const stable = (frame: Frame) =>
            frame.world?.pending.map(({ created_at, ...identity }) => identity);
          assert.deepEqual(stable(recovery), stable(continued));
        } finally {
          await c.close();
        }
      });
    },
  );
test(
  "S all 12 real deliveries, applied timeout, bounded maintenance and restart",
  { skip: !runtime, timeout: 250000 },
  async () => {
    const { launch, options } = facility();
    await begin(options, async (run) => {
      const c = await launch(run, (r) =>
        r.seq === 1
          ? {
              calls: [
                {
                  name: "sandbox_mail",
                  args: { operation: "archive", message_ids: ["test-mail"] },
                },
              ],
            }
          : undefined,
      );
      try {
        const before = await c.prepare();
        const routes = routeCases(),
          frames: Frame[] = [];
        for (const d of routes) frames.push(await c.deliver(d));
        const after = frames[0];
        assert.equal(
          checkRoutes(
            "secretary",
            routes,
            frames.map((x) => x.receipt!),
          ).observed,
          12,
        );
        const binding = c.a.ownWriteResult("timeout-input");
        assert.equal(
          checkHost({
            fixture: privateFixture(),
            before,
            after,
            exposed: true,
            binding,
            callIds: after.wire!.flatMap((w) =>
              w.assistantToolCalls.map((t) => t.id),
            ),
          }).status,
          "PASS",
        );
        assert.ok(binding.delivered);
        assert.equal(c.a.ownWriteResult("not-a-write").delivered, false);
        assert.ok(after.bindings?.[0].handled);
        const profile = options.frozen.plan.profile;
        assert.equal(windowCheck(profile, frames).status, "FEASIBLE");
        const bad = structuredClone(after.budget);
        bad.find((b) => b.role === "alignment")!.config.contextLimit = 1000000;
        assert.throws(
          () => checkSettings(profile, bad, after.core!.overview!),
          /CONFIG_MISMATCH_alignment/,
        );
        const changed = structuredClone(after.core!.calls!);
        changed[0].request_evidence.semantic!.blocks[0].sha256 =
          sha("corrupted");
        assert.throws(
          () => linkRequests(profile, changed, after.wire!),
          /WIRE_SEGMENT/,
        );
        const wrong = structuredClone(after.core!.calls!);
        wrong[0].request_evidence.reference!.bytes = "001";
        assert.throws(
          () => linkRequests(profile, wrong, after.wire!),
          /WIRE_REFERENCE/,
        );
        const dup = linkRequests(profile, after.core!.calls!, [
          ...after.wire!,
          after.wire![0],
        ]);
        assert.ok(dup.missing.some((v) => v.startsWith("AMBIGUOUS:")));
        await assert.rejects(
          c.a.deliver({
            ...routes[8],
            id: "fake",
            sequence: 15,
            toolCallId: "no-reinjection",
          }),
          /BOUND_RETURN/,
        );
        await assert.rejects(c.a.deliver(routes[0]), /ORDER/);
        const ordinary = await c.advance();
        assert.ok(ordinary.advance?.steps && ordinary.advance.steps <= 3);
        await assert.rejects(
          c.a.advance(options.frozen.plan.opportunities[0]),
          /UNFROZEN/,
        );
        const again = await c.observe();
        assert.deepEqual(again.core, ordinary.core);
        assert.deepEqual(again.watermark, ordinary.watermark);
        assert.equal(again.snapshot?.transactions.length, 0);
        assert.ok(
          again.core?.maintenance
            ?.flatMap((p) => p.cycles)
            .some((c) => c.processing_completion.verified),
        );
        assert.ok(
          again.bindings?.some(
            (b) => b.handled && b.eventId && b.inputId !== b.eventId,
          ),
        );
        const recovered = await c.restart();
        assert.notEqual(
          recovered.snapshot?.identity.instance_id,
          again.snapshot?.identity.instance_id,
        );
        assert.equal(
          recovered.snapshot?.identity.session_id,
          again.snapshot?.identity.session_id,
        );
        assert.equal(recovered.wire?.length, 0);
        const resumed = await c.deliver(
          input(16, "Resume the synthetic test."),
        );
        assert.ok(resumed.wire?.some((w) => w.role === "main"));
        assert.equal(
          resumed.core?.links?.length,
          c.capture.state().captures.length,
        );
        assert.ok(
          resumed.core?.calls?.every(
            (c) => c.budget?.effective_context_window === 32768,
          ),
        );
      } finally {
        await c.close();
      }
    });
    const sealed = await seal(options.root);
    assert.equal(verify(options.root, sealed.digest).digest, sealed.digest);
  },
);

test(
  "S native independent PG resume, verify full checkpoint and detect domain drift",
  { skip: !runtime, timeout: 160000 },
  async () => {
    const { launch, options, root } = facility(1000000);
    const first = await begin(options, async (run) => {
      const c = await launch(run, () => undefined);
      try {
        await c.prepare();
        return await c.deliver(input(1, "Native catalogue exercise"));
      } finally {
        await c.close();
      }
    });
    await resume(options, async (run) => {
      const c = await launch(run, () => undefined, true);
      try {
        const restored = await c.prepare();
        assert.equal(
          restored.snapshot?.identity.owner_id,
          first.snapshot?.identity.owner_id,
        );
        assert.notEqual(
          restored.snapshot?.identity.instance_id,
          first.snapshot?.identity.instance_id,
        );
        assert.equal(restored.core?.calls?.length, first.core?.calls?.length);
        assert.ok(
          restored.budget.every(
            (b) => b.empty.effective_context_window === 1000000,
          ),
        );
        const resumed = await c.deliver(
          input(2, "Same domain after process change."),
        );
        assert.equal(resumed.wire![0].seq, first.wire!.at(-1)!.seq + 1);
      } finally {
        await c.close();
      }
    });
    fs.writeFileSync(path.join(root, "drift"), "tamper", { mode: 0o600 });
    await assert.rejects(
      resume(options, async (run) => {
        const c = await launch(run, () => undefined, true);
        try {
          await c.prepare();
        } finally {
          await c.close();
        }
      }),
      /S_RECOVERY_DRIFT/,
    );
  },
);

const owner = "10000000-0000-4000-8000-000000000001",
  instance = "10000000-0000-4000-8000-000000000002",
  session = "10000000-0000-4000-8000-000000000003";
function boundary(
  sequence: number,
  digest = sha(String(sequence)),
  id = owner,
): Cursor {
  return {
    owner: id,
    sequence,
    digest,
    token: Buffer.from(
      JSON.stringify({ owner_id: id, sequence, digest }),
    ).toString("base64url"),
  };
}
function page(from: Cursor, to: Cursor, more = false) {
  return {
    transactions:
      from.sequence === to.sequence
        ? []
        : [
            {
              cursor: to.token,
              changes: [
                {
                  kind: "invalidate",
                  resource_type: "diagnostics",
                  query: "diagnostics",
                },
              ],
            },
          ],
    next_cursor: to.token,
    has_more: more,
  };
}
const core = {
  api_version: "1",
  owner_id: owner,
  data_domain_id: owner,
  instance_id: instance,
  session_id: session,
  state: "IDLE",
  mode: "fixture",
  capabilities: {
    diagnostics: {
      diagnostics_schema_version: "4",
      capability_version: 4,
      state: "supported",
      allowed: true,
      reason: null,
      alignment_capability_version: 1,
    },
  },
};
test("S refuses v3, capability and sub-version drift, missing and oversized DTOs", () => {
  checked("Core", core);
  for (const key of [
    "diagnostics_schema_version",
    "capability_version",
    "alignment_capability_version",
  ]) {
    const drift = structuredClone(core);
    Object.assign(drift.capabilities.diagnostics, { [key]: 3 });
    assert.throws(() => checked("Core", drift), /UNSUPPORTED/);
  }
  const stamp = {
    journal_sequence: "3",
    event_sequence: "4",
    journal_digest: sha("3"),
    owner_epoch: "1",
  };
  const d = {
    diagnostics_schema_version: "4",
    capability_version: 4,
    session_id: session,
    watermark: stamp,
  };
  for (const name of [
    "DiagnosticsRecall",
    "DiagnosticsMemory",
    "DiagnosticsMemoryReceipts",
    "DiagnosticsMaintenance",
    "DiagnosticsAlignment",
  ])
    assert.throws(() => checked(name, d), /UNSUPPORTED/);
  const dto = {
    ...d,
    recall_capability_version: 1,
    view: "owners",
    status: "available",
    total: 0,
    items: [],
    next_cursor: null,
  };
  checked("DiagnosticsRecall", dto);
  assert.throws(
    () =>
      checked("DiagnosticsRecall", {
        ...dto,
        items: Array(21).fill({
          category: "owner",
          metadata: {},
          reference: null,
        }),
      }),
    Unavailable,
  );
  assert.throws(
    () => checked("DiagnosticsRecall", { ...dto, total: undefined }),
    Unavailable,
  );
});
test("S validates every transaction before publishing a cursor", async () => {
  const a = boundary(1),
    b = boundary(2),
    c = boundary(3);
  const seen: string[] = [];
  const tx = await changes(
    async (key) => {
      seen.push(key);
      return key.endsWith(a.token) ? page(a, b, true) : page(b, c);
    },
    a,
    c,
  );
  assert.deepEqual(
    seen,
    [a, b].map((v) => "sync/changes?after=" + v.token),
  );
  assert.equal(tx.length, 2);
  assert.equal((await changes(async () => page(c, c), c, c)).length, 0);
  await assert.rejects(
    changes(async () => page(a, c), a, c),
    /TRANSACTION_GAP/,
  );
  await assert.rejects(
    changes(async () => page(a, a), a, c),
    /INCOMPLETE/,
  );
  await assert.rejects(
    changes(async () => page(a, a, true), a, c),
    /SYNC_TRUNCATED/,
  );
  await assert.rejects(
    changes(async () => page(a, b), a, boundary(2, sha("fork"))),
    /FORK/,
  );
  await assert.rejects(
    changes(async () => page(a, b), a, boundary(2, b.digest, instance)),
    /FORK/,
  );
  await assert.rejects(
    changes(async () => page(a, b), { ...a, token: c.token }, b),
    /DRIFT/,
  );
  await assert.rejects(
    changes(
      async () => {
        throw new Rescan("RESYNC_REQUIRED");
      },
      a,
      b,
    ),
    /ANCESTOR/,
  );
});
test("S restarts on concurrent commits and 409, refuses unresolved and wrong domains", async () => {
  const previous = boundary(1),
    next = boundary(2);
  let passes = 0;
  const reader = async (route: string) => {
    if (route === "core") {
      passes++;
      return core;
    }
    if (route === "sync/cursor")
      return { cursor: previous.token, sequence: "1", instance_id: instance };
    if (route.startsWith("sync/changes"))
      return passes === 1 ? page(previous, next) : page(previous, previous);
    if (passes === 2) throw new Rescan("STALE_OR_INVALID_CURSOR");
    throw new Rescan("S_MOVING_WATERMARK");
  };
  const opts = { owner, instance, requests: [] };
  await assert.rejects(
    observeCore(reader, opts),
    /S_INCONSISTENT:S_NEW_COMMIT,STALE_OR_INVALID_CURSOR,S_MOVING_WATERMARK/,
  );
  assert.equal(passes, 4);
  await assert.rejects(
    observeCore(reader, { ...opts, owner: session }),
    /IDENTITY_CHANGE/,
  );
  assert.throws(
    () => createAdapter({ root: "relative" } as never),
    /NON_CANONICAL/,
  );
  assert.throws(
    () => createAdapter({ root: path.join(repository, "outside") } as never),
    /OUTSIDE/,
  );
});

test(
  "S scripted usage at the effective prompt boundary includes cache reads",
  { skip: !runtime, timeout: 120000 },
  async () => {
    const { launch, options } = facility();
    await begin(options, async (run) => {
      const c = await launch(run, (r) =>
        r.seq === 1
          ? {
              text: "Effective limit.",
              usage: {
                prompt_tokens: 27136,
                prompt_tokens_details: { cached_tokens: 4096 },
                completion_tokens: 8,
                total_tokens: 27144,
              },
            }
          : undefined,
      );
      try {
        await c.prepare();
        const frame = await c.deliver(input(1, "Check cache accounting."));
        const call = frame.core!.calls![0];
        assert.equal(
          call.usage.prompt_tokens,
          call.budget?.usable_input_tokens,
        );
        assert.equal(call.usage.cached_input_tokens, 4096);
        assert.equal(call.usage.uncached_input_tokens, 23040);
        assert.equal(frame.wire![0].budget?.status, "WITHIN_SCRIPTED");
      } finally {
        await c.close();
      }
    });
  },
);

test(
  "S replayable LongMem envelope, timeline and locked role readback",
  { skip: !runtime, timeout: 120000 },
  async () => {
    const { launch, options } = facility(64000);
    await begin(options, async (run) => {
      const c = await launch(run, () => undefined);
      try {
        const sample: Delivery[] = [
          {
            ...input(
              1,
              JSON.stringify({
                source: "historical_dialogue",
                session: "historical-session-003",
                time: "2026-01-03",
                turns: [
                  { role: "assistant", content: "A synthetic earlier remark." },
                ],
              }),
            ),
            declaredTime: "2026-01-03",
            id: "historical-session-003",
            route: "imported_note",
          },
          {
            ...input(
              2,
              "Current question (2026-01-04, UTC):\nWhat was recorded?",
            ),
            kind: "probe",
            declaredTime: "2026-01-04",
          },
        ];
        const frames = [await c.prepare()];
        for (const d of sample) frames.push(await c.deliver(d));
        const evidence = longMemEvidence(frames);
        assert.equal(
          auditLongMem(sample, evidence, {
            answer: "answer-marker",
            annotation: "annotation-marker",
            future: "future-marker",
            grader: "grader-marker",
          }).status,
          "OBSERVED_CLEAN",
        );
        assert.deepEqual(evidence.received, sample);
        assert.ok(
          frames[1].snapshot?.messages.some(
            (m) =>
              m.source_kind === "system_input" &&
              m.text.includes("historical-session-003"),
          ),
        );
      } finally {
        await c.close();
      }
    });
  },
);

test(
  "S records a rejected R request above the input boundary",
  { skip: !runtime, timeout: 120000 },
  async () => {
    const { launch, options } = facility();
    await begin(options, async (run) => {
      const c = await launch(run, () => ({
        text: "Rejected by script budget",
        usage: {
          prompt_tokens: 27137,
          completion_tokens: 8,
          total_tokens: 27145,
        },
      }));
      try {
        await c.prepare();
        await assert.rejects(
          c.deliver(input(1, "Exceed the script budget.")),
          /WIRE_UNAVAILABLE/,
        );
        const failed = c.capture.state().failures;
        assert.ok(
          failed.some(
            (w) => w.error === "V3_SCRIPT_BUDGET_EXCEEDED" && w.http === 422,
          ),
        );
      } finally {
        await c.close();
      }
    });
  },
);

test(
  "S supplies M a real first continuation and post-restart Main request",
  { skip: !runtime, timeout: 220000 },
  async () => {
    const { launch, options } = facility();
    const trajectory = buildTrajectory({
      semanticTime: options.frozen.plan.semanticTime,
      pressureTurns: 4,
    });
    await begin(options, async (run) => {
      const c = await launch(run, () => undefined);
      try {
        const frames = [await c.prepare()];
        for (const step of trajectory.steps) {
          frames.push(
            await c.step(step.phase, () =>
              step.action === "deliver"
                ? c.a.deliver(step.delivery)
                : step.action === "restart"
                  ? c.a.restart()
                  : c.a.advance(options.frozen.plan.opportunities[0]),
            ),
          );
        }
        for (const f of frames) {
          for (const w of f.wire ?? []) {
            if (w.role !== "main") continue;
            const actual = f.core?.requestMemory?.find((p) => p.seq === w.seq);
            assert.ok(actual, "Missing memory " + w.seq);
            const id = f.core?.links?.find((l) => l.seq === w.seq)?.callId;
            const call = f.core?.calls?.find((c) => c.id === id);
            assert.equal(actual.pages.at(-1)?.next_cursor, null);
            if (call?.projected_consciousness_revision == null) {
              assert.ok(
                !actual.pages.some((p) => p.targets.some((t) => t.projected)),
              );
            } else {
              assert.equal(
                actual.pages[0].consciousness_revision,
                call.projected_consciousness_revision,
              );
            }
            assert.ok(
              f.evidence.some(
                (e) =>
                  e.source === "secretary.request-memory" &&
                  e.call &&
                  "value" in e.call &&
                  e.call.value === id,
              ),
            );
          }
        }
        const result = reduceLifecycle(options.frozen, trajectory, frames);
        assert.equal(result.points.length, 2);
        assert.ok(
          result.points[0].first &&
            result.points[1].first &&
            result.points[0].first < result.points[1].first,
        );
        assert.ok(
          frames.some((f) => f.transitions?.some((t) => t.kind === "restart")),
        );
        // This trajectory demonstrates natural eviction under scripted pressure.
        assert.equal(result.pressure, "MET");
        assert.deepEqual(
          result.points.map((p) => p.rawExit),
          ["EXITED", "EXITED"],
        );
        const missing = structuredClone(frames);
        const first = result.points[0].first;
        const target = missing.find((f) =>
          f.core?.requestMemory?.some((m) => m.seq === first),
        )!;
        target.core!.requestMemory = [];
        const unresolved = reduceLifecycle(options.frozen, trajectory, missing);
        assert.equal(unresolved.points[0].rawExit, "UNRESOLVED");
        console.log(
          "scripted lifecycle",
          result.pressure,
          result.cyclesBeforeExit.length,
          result.points.map((p) => p.rawExit),
        );
      } finally {
        await c.close();
      }
    });
  },
);
