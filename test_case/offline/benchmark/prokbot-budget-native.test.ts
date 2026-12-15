import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { inventory, read, repository, sha } from "../../online/benchmark/io.ts";
import { freezePlan } from "../../online/benchmark/measurement/v3/config.ts";
import { nativeProfile } from "../../online/benchmark/measurement/v3/native/profile.ts";
import {
  begin,
  seal,
  startCapture,
  verify,
} from "../../online/benchmark/measurement/v3/runtime/index.ts";
import {
  inspectProkBotResources,
  ProkBotRuntimeSession,
} from "../../online/benchmark/prokbot/runtime.ts";
import { resolveProkBotRuntime } from "../../online/benchmark/prokbot/variant.ts";

import {
  pairPolicy,
  pairProfile,
  windowVersion,
} from "../../online/benchmark/measurement/v3/pair.ts";
import { checkReadback } from "../../online/benchmark/measurement/v3/native/variant.ts";
import { preSend } from "../../online/benchmark/measurement/formal/prokbot/evidence.ts";
import { category } from "../../online/benchmark/measurement/v3/runtime/reserve.ts";
import { inspectRequest } from "../../online/benchmark/measurement/v3/runtime/script.ts";

const p4 = process.env.BENCHMARK_PROKBOT_P4_LOAD === "1";
const enabled = p4 || process.env.BENCHMARK_PROKBOT_X1 === "1";
const here = fileURLToPath(import.meta.url);
const fixture = "The test catalog uses prefix ZT.";
const lines = p4 ? 1700 : 1200;
const messages = [
  fixture,
  ...[0, 1].map((group) =>
    Array.from(
      { length: lines },
      (_, i) =>
        "ZT-" +
        (100000 + group * lines + i) +
        " | aisle " +
        (i % 9) +
        " | blue",
    ).join("\n"),
  ),
  "End of test catalog.",
];

// This is a transport and loading test only, with no answers, grading, real
// provider or manual maintenance. X3 owns the frozen lifecycle trajectories.
const variants = p4
  ? (["original", "native-budget-v1"] as const)
  : (["native-budget-v1"] as const);
for (const variant of variants)
  test(
    (p4 ? "P4 " + variant : "X1") +
      " isolated Host, native wire, checkpoint and same-store restart",
    { skip: !enabled },
    loadingTest(variant),
  );

function loadingTest(variant: (typeof variants)[number]) {
  return async (t: import("node:test").TestContext) => {
    const revised = variant === "native-budget-v1";
    const { executor, manifestSha256, hostImageId, fingerprint } =
      resolveProkBotRuntime(variant);
    const old = resolveProkBotRuntime("original");
    assert.equal(old.hostImageId !== hostImageId, revised);
    assert.equal(old.fingerprint !== fingerprint, revised);
    assert.equal(resolveProkBotRuntime(variant).fingerprint, fingerprint);
    const id = randomUUID();
    const project = "prokx1-" + id.slice(0, 8);
    const root = path.join(
      repository,
      p4 ? ".local/benchmark/issue8/p4" : ".local/benchmark/issue125/x1",
      id,
    );
    const build = { variant, manifestSha256, hostImageId, fingerprint };
    const profile = p4
      ? pairProfile("prokbot", 128000, revised ? variant : undefined)
      : {
          ...nativeProfile("prokbot", 100000),
          summaryThreshold: 68000,
        };
    const current = () => ({
      source: sha(read(here)),
      adapter: sha(
        JSON.stringify(
          inventory(
            path.join(repository, "test_case/online/benchmark/prokbot"),
          ),
        ),
      ),
      runtime: fingerprint,
      inputs: sha(JSON.stringify(messages)),
      scorer: sha("X1 no grading"),
    });
    const frozen = freezePlan({
      schema: "measurement-v3",
      run: id,
      arm: "prokbot",
      sample: p4 ? "p4-loading-only" : "x1",
      ...(p4
        ? { lifecyclePolicy: pairPolicy, windowVersion, prokbotBuild: build }
        : {}),
      repeat: 1,
      profile,
      transport: "scripted",
      taskMode: "default",
      permissions: ["isolated-fixture"],
      tools: p4 ? ["sandbox_mail", "sandbox_task_registry"] : [],
      materials: [],
      semanticTime: "2026-12-13T01:00:00.000Z",
      opportunities: p4
        ? ["maintenance-1", "maintenance-2"].map((phase) => ({
            phase,
            maxSteps: 180,
            maxDurationMs: 180000,
            deadline: "2030-01-01T00:00:00.000Z",
          }))
        : [
            {
              phase: "maintenance",
              maxSteps: 26,
              maxDurationMs: 26000,
              deadline: "2030-01-01T00:00:00.000Z",
            },
          ],
      reset: { trigger: "never", maxCount: 0, carry: [] },
      hashes: current(),
    });
    t.diagnostic("private run " + id);
    await begin({ root, current, frozen }, async (run) => {
      const session = new ProkBotRuntimeSession(executor);
      let sequence = 0,
        expected: unknown;
      const position = () => ({ phase: "x1", sequence });
      const capture = await startCapture({
        run,
        position,
        assertWire: () => {},
        script(r) {
          if (p4) {
            assert.equal(r.body.reasoning_effort, "none");
            assert.deepEqual(r.body.thinking, { type: "disabled" });
          }
          // A stock body without a cap never receives a synthetic completion.
          assert.equal(r.body.max_tokens, 4096);
          assert.equal(r.body.max_completion_tokens, undefined);
          if (r.kind === "auto_review") throw Error("UNEXPECTED_REVIEW");
          if (r.kind !== "memory_extraction") return;
          const input = JSON.parse(r.lastUser);
          if (r.system.includes("<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>")) {
            const approved = !!expected && isDeepStrictEqual(input, expected);
            return { text: JSON.stringify({ approved }) };
          }
          const match = input.newEvidence.filter(
            (e: any) => e.user === fixture,
          );
          const authorized =
            match.length === 1 &&
            /^[a-f0-9-]{36}$/.test(match[0].id) &&
            new Set(input.newEvidence.map((e: any) => e.id)).size ===
              input.newEvidence.length;
          const changes = authorized
            ? [
                {
                  action: "create",
                  content: fixture,
                  kind: "profile",
                  sourceEvidenceIds: [match[0].id],
                },
              ]
            : [];
          expected = changes.length
            ? {
                today: input.today,
                currentMemories: input.currentMemories,
                evidence: input.newEvidence,
                proposedChanges: changes,
              }
            : undefined;
          return { text: JSON.stringify({ changes }) };
        },
      });
      const step = async <T>(fn: () => Promise<T>) =>
        (
          await run.dispatch("step-" + ++sequence, position(), async () => ({
            state: await fn(),
          }))
        ).state;
      try {
        const tunnel = await capture.connectGuest(executor);
        const start = await step(async () => {
          const { ownerToken, ...receipt } = await session.start({
            project,
            operatorOwner: randomUUID().replaceAll("-", ""),
            measurement: true,
            observeCheckpoints: true,
            observeMemoryCompletion: true,
            disableMultitask: true,
            model: profile.roles[0].model,
            effort: p4 ? "none" : "low",
            contextWindowTokens: profile.roles[0].effectiveWindow,
            summaryThresholdTokens: profile.summaryThreshold,
            brokerMode: "external",
            externalBrokerUrl: tunnel.externalBrokerUrl,
            externalBrokerCapability: tunnel.externalBrokerCapability,
            ...(revised
              ? {
                  prokbotVariant: variant,
                  manifestSha256,
                  maxOutputTokens: 4096,
                }
              : {}),
          });
          return receipt;
        });
        checkReadback(build, start, false, profile);
        assert.ok(
          start.isolation.boxInternetBlocked &&
            start.isolation.boxBrokerBlocked &&
            start.isolation.hostInternetBlocked &&
            start.isolation.boxReadOnlyMemoryEnforced &&
            start.isolation.boxNoHostSecretsOrDockerSocket,
        );
        const state = () => step(() => session.measurementState());
        const initial = await state();
        assert.ok(!initial.checkpoint.error, "initial checkpoint unavailable");
        if (!revised) {
          const restarted = await step(() =>
            session.restartHost({ inspectOperatorContext: true }),
          );
          checkReadback(build, restarted, true, profile);
          assert.ok(
            restarted.sameBotId &&
              restarted.sameDeviceId &&
              restarted.stoppedHost?.previousPidAlive === false,
          );
          await step(() => session.deliver({ sequence: 1, text: fixture }));
          const wires = capture.state().captures;
          assert.equal(wires.length, 1);
          assert.equal(wires[0].kind, "main_chat");
          assert.equal(wires[0].body.reasoning_effort, "none");
          assert.deepEqual(wires[0].body.thinking, { type: "disabled" });
          assert.equal(wires[0].reserve?.capStatus, "UNKNOWN");
          assert.equal(wires[0].response, undefined);
          assert.equal(wires[0].error, "V3_SCRIPT_FAILED");
          return;
        }
        for (const [i, text] of messages.entries()) {
          const ack = await step(() =>
            session.deliver({ sequence: i + 1, text }),
          );
          assert.ok(ack.idle && !ack.terminalFailure);
        }
        const deadline = Date.now() + 26000;
        let observed = await state();
        for (
          let i = 0;
          i < 26 &&
          !observed.observer.records.length &&
          Date.now() < deadline - 1000;
          i++
        ) {
          await sleep(900);
          observed = await state();
        }
        const reports = observed.observer.records;
        t.diagnostic(
          JSON.stringify({
            reports: reports.map((r: any) => [
              r.outcome,
              r.evidenceCount,
              r.finishCount,
            ]),
            archives: observed.checkpoint.archives?.length,
          }),
        );
        assert.ok(
          reports.some(
            (r: any) =>
              r.outcome === "committed" && r.finishCount === 1 && r.forwarded,
          ),
        );
        const before = await step(() => session.operatorState());
        const restarted = await step(() =>
          session.restartHost({ inspectOperatorContext: true }),
        );
        assert.equal(restarted.stoppedHost?.previousPidAlive, false);
        assert.equal(
          restarted.stoppedHost?.previousPid,
          restarted.beforeHost.pid,
        );
        assert.ok(
          restarted.sameBotId &&
            restarted.sameDeviceId &&
            restarted.memoryRetained &&
            restarted.transcriptPrefixRetained,
        );
        assert.notEqual(
          start.memoryObserver?.bootId,
          restarted.memoryObserver?.bootId,
        );
        checkReadback(build, restarted, true, profile);
        assert.deepEqual(restarted.nativeBudget, start.nativeBudget);
        const recovered = await state();
        const after = await step(() => session.operatorState());
        assert.equal(before.memory.digest, after.memory.digest);
        assert.ok(
          after.memory.agentMemoryFiles.some(
            (f: any) => f.rel === "profile.md" && f.preview.includes(fixture),
          ),
        );
        assert.equal(observed.checkpoint.error, undefined);
        assert.ok(observed.checkpoint.archives.length > 0);
        assert.equal(
          observed.checkpoint.rootId,
          sha(Buffer.from(observed.checkpoint.rootBase64, "base64")),
        );
        for (const archive of observed.checkpoint.archives) {
          for (const blob of [
            archive,
            archive.summaryMessage,
            ...archive.messages,
          ])
            assert.equal(blob.id, sha(Buffer.from(blob.base64, "base64")));
        }
        assert.deepEqual(
          observed.checkpoint.archives,
          recovered.checkpoint.archives,
        );
        const quiet = await state();
        assert.equal(
          quiet.checkpoint.rootBase64,
          recovered.checkpoint.rootBase64,
        );
        assert.deepEqual(quiet.observer.records, recovered.observer.records);
        assert.equal(quiet.transcriptDigest, recovered.transcriptDigest);
        assert.equal(observed.transcriptDigest, recovered.transcriptDigest);
        assert.ok(
          capture
            .state()
            .captures.every((r) => r.complete && r.maxTokens === 4096),
        );
        assert.equal(capture.state().failures.length, 0);
        if (p4) {
          const wires = capture.state().captures;
          assert.deepEqual(
            new Set(
              wires.map((r) =>
                category(inspectRequest("prokbot", r.seq, r.body)),
              ),
            ),
            new Set(["main", "summary", "extraction", "verification"]),
          );
          assert.ok(
            wires.every(
              (r) => r.reserve?.capStatus === "MATCH" && !r.reserve.reason,
            ),
          );
        }
      } finally {
        try {
          await session.stop();
        } finally {
          await capture.close();
        }
        const inv = inspectProkBotResources(executor, { project });
        assert.ok(
          !inv.containers.length &&
            !inv.volumes.length &&
            !inv.networks.length &&
            !inv.projectLocks[project],
        );
        t.diagnostic(
          JSON.stringify(
            capture
              .state()
              .captures.map((r) => [
                category(inspectRequest("prokbot", r.seq, r.body)),
                r.body.reasoning_effort,
                r.body.thinking,
                r.maxTokens,
                r.usage?.prompt_tokens,
                r.error,
              ]),
          ),
        );
      }
    });
    const sealed = await seal(root);
    const replay = verify(root, sealed.digest);
    if (p4) {
      const requests = replay.refs.filter((r) => r.source === "capture.request");
      assert.ok(requests.length);
      if (!revised) assert.equal(requests.length, 1);
      for (const [i, ref] of requests.entries()) {
        assert.ok("value" in ref.content);
        const raw = replay.load(ref.content.value).toString();
        const request = inspectRequest("prokbot", i + 1, JSON.parse(raw));
        const check = () => preSend(replay.frozen.plan.profile, request, raw);
        if (revised) assert.equal(check().budget.cap, 4096);
        else assert.throws(check, /FORMAL_PROK_RESERVE/);
      }
    }
    t.diagnostic("seal " + sealed.digest);
  };
}
