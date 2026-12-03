// Synthetic first-wire experiment. Two fresh pinned B sessions, both use C in
// matched/refusal mode. No opt-ins for plugins, connectors, or external actions.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { repository } from "../../../online/benchmark/io.ts";
import { ProkBotRuntimeSession, inspectProkBotResources } from "../../../online/benchmark/prokbot/runtime.ts";
import { resolveProkBotExecutor } from "../../../online/benchmark/prokbot/guest.ts";
import { isolatedLima, reverseBroker } from "../../../online/benchmark/operator/prok-tunnel.ts";
import { verifiedNative } from "../../../online/benchmark/operator/native-runtime.ts";
import { comparisonProfile } from "../../../online/benchmark/operator/native-profile.ts";
import { deepSeekGateway } from "../../../online/benchmark/operator/deepseek.ts";
import { dir, load, seal } from "../../../online/benchmark/operator/files.ts";
import { syntheticWork } from "./d-rehearsal.ts";

const parent = path.join(repository, ".local", "qa");
dir(parent);
const root = fs.mkdtempSync(path.join(parent, "d-prok-context-"));
console.log(root);
const fixture = await syntheticWork("prokbot");
try {
  const executor = resolveProkBotExecutor();
  const vm = isolatedLima(executor);
  const installed = verifiedNative("prokbot");
  assert.equal(installed.native, "prokbot");
  const receipts = [];
  for (const [context, threshold] of [[32768, 24000], [16384, 12000]]) {
    const out = path.join(root, String(context));
    dir(out);
    const config = comparisonProfile({ system: "prokbot", phase: "smoke", endpoint: fixture.endpoint,
      cohort: "local-context-readback", runtimeDigest: installed.digest });
    const signal = AbortSignal.timeout(110_000);
    const gate = await deepSeekGateway(out, { config, maxWireBytes: 524288 }, signal);
    const session = new ProkBotRuntimeSession(executor);
    const project = "prokb-d-context-" + randomUUID().replaceAll("-", "").slice(0, 24);
    let tunnel: Awaited<ReturnType<typeof reverseBroker>> | undefined;
    let started = false;
    try {
      const cap = gate.roles.native;
      const host = new URL(cap.baseUrl);
      tunnel = await reverseBroker(vm, Number(host.port), signal);
      const receipt = await session.start({ project, operatorOwner: randomUUID().replaceAll("-", ""),
        preVerifiedRuntime: installed.runtime, brokerMode: "external", externalBrokerCapability: cap.token,
        externalBrokerUrl: `http://127.0.0.1:${tunnel.guestPort}${host.pathname}`,
        contextWindowTokens: context, summaryThresholdTokens: threshold, startupTimeoutSec: 55 });
      started = true;
      assert.equal(receipt.operatorSettings?.contextWindowTokens, context);
      assert.equal(receipt.operatorSettings?.summaryThresholdTokens, threshold);
      seal(path.join(out, "public-settings.json"), receipt.operatorSettings);
      gate.begin(1, []);
      await session.deliver({ sequence: 1, id: randomUUID(), text: "Synthetic test of the first post-settings request. Do not execute anything.", timeoutSec: 25 });
      const rejection = fs.readdirSync(path.join(out, "rejected-work")).map((f) => load(path.join(out, "rejected-work", f)))
        .find((r) => r.observed);
      assert.ok(rejection);
      assert.equal(rejection.reason, "Unapproved DeepSeek wire settings");
      assert.equal(rejection.role, "main_chat");
      assert.ok(!rejection.observed.fields.includes("max_tokens") && !rejection.observed.fields.includes("max_completion_tokens"));
      assert.equal(fixture.requests.length, 0);
      receipts.push({ context, threshold, settings: receipt.operatorSettings, ...rejection });
    } finally {
      try {
        if (started) {
          await session.stop();
          const stopped = inspectProkBotResources(executor, { project });
          assert.equal(stopped.containers.length + stopped.networks.length + stopped.volumes.length, 0);
          seal(path.join(out, "stopped.json"), { at: new Date().toISOString(), project });
        }
      } finally {
        await tunnel?.close();
        await gate.close();
      }
    }
  }
  const [before, after] = receipts;
  assert.equal(before.observed.declarationSha256, after.observed.declarationSha256);
  const removed: string[] = before.observed.tools.filter((name: string) => !after.observed.tools.includes(name));
  const added: string[] = after.observed.tools.filter((name: string) => !before.observed.tools.includes(name));
  seal(path.join(root, "delta.json"), { before, after, removed, added, preserved: after.observed.tools, syntheticUpstreamCalls: 0 });
  console.log(JSON.stringify({ removed, added, preserved: after.observed.tools.length, syntheticUpstreamCalls: 0 }));
} finally {
  await fixture.close();
}
