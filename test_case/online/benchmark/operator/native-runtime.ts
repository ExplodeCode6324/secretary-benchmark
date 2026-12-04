import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { requireThat, repository, sha } from "../io.ts";
import { assertOutsideGitTree } from "../pi/adapter.ts";
import { resolveInstallPrefixOrDefault, runtimeDirForPrefix, verifyPiRuntime } from "../pi/install.ts";
import { resolveProkBotExecutor } from "../prokbot/guest.ts";
import { verifyProkBotRuntime } from "../prokbot/install.ts";
import { PROKBOT_DEFAULT_CONTEXT_WINDOW, PROKBOT_DEFAULT_SUMMARY_THRESHOLD, PROKBOT_FROZEN_HARNESS_SETTINGS, PROKBOT_NATIVE_MEMORY_TIMERS } from "../prokbot/pin.ts";
import { prokBotMemoryObserverSourceDigests } from "../prokbot/runtime.ts";
import { bound } from "./files.ts";
import { isolatedLima } from "./prok-tunnel.ts";
import { isProkReceiptCondition, prokV9Condition } from "./prok-zero-reasoning.ts";

export type ProkObserverPin = ReturnType<typeof prokBotMemoryObserverSourceDigests>;
export const prokObserverSource = "prokbot/native-memory-observer.mjs";
export const prokReceiptSource = "prokbot/maintenance-receipt.ts";

export function nativeSourceDigests(native: "pi" | "prokbot", condition?: unknown) {
  const base = "test_case/online/benchmark/";
  const files = ["operator-adapters/protocol.ts", `operator-adapters/${native}.ts`,
    ...(native === "pi" ? ["pi/target.ts", "pi/launcher.mjs", "pi/drain.ts", "pi/pin.ts", "pi/broker.ts", "pi/install.ts", "pi/store.ts"]
      : ["prokbot/run_daemon.py", "prokbot/runtime.ts", "prokbot/broker.ts", "prokbot/pin.ts", "prokbot/install.ts", "prokbot/guest.ts",
        ...(isProkReceiptCondition(condition) ? [prokObserverSource, prokReceiptSource] : []),
        ...(condition === prokV9Condition ? ["prokbot/native-shell-guard.mjs", "prokbot/native-shell-attestation.mjs"] : [])])];
  return Object.fromEntries(files.map((f) => [f, sha(fs.readFileSync(path.join(repository, base, f)))]));
}

export function verifiedNative(native: "pi" | "prokbot", condition?: unknown) {
  if (native === "pi") {
    const runtime = verifyPiRuntime(runtimeDirForPrefix(resolveInstallPrefixOrDefault()));
    const m = runtime.manifest;
    const pin = { kind: native, pi: m.pi, piAi: m.piAi, extension: m.extension, sqlite: m.sqlite,
      node: { version: runtime.observedNodeVersion, abi: runtime.observedNodeModules, platform: runtime.observedPlatform, arch: runtime.observedArch },
      lockfileSha256: m.lockfileSha256, settings: { thinking: "low", retry: false, skills: false, context: 32768,
        maxTokens: 4096, compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000,
          triggerAboveContextTokens: 16384, basis: "pinned stock pi default; no threshold crossing in D rehearsal" },
        background: { turns: 10, tools: 15, minUserMessages: 3 }, shutdownFlushUserMessages: 6 } };
    return { native, runtime, pin, digest: bound(pin) } as const;
  }
  const executor = resolveProkBotExecutor();
  const vm = isolatedLima(executor);
  const runtime = verifyProkBotRuntime(executor);
  const memoryObserver = isProkReceiptCondition(condition) ? prokBotMemoryObserverSourceDigests(condition === prokV9Condition) : undefined;
  const pin = { kind: native, upstream: runtime.upstream, images: runtime.images, emulation: runtime.emulation, docker: runtime.docker,
    ...(memoryObserver ? { memoryObserver } : {}),
    ...(condition === prokV9Condition ? { shellGuard: {
      schema: "prok-native-shell-guard-v1", guardSourceSha256: sha(fs.readFileSync(path.join(repository,"test_case/online/benchmark/prokbot/native-shell-guard.mjs"))),
      attestationSourceSha256: sha(fs.readFileSync(path.join(repository,"test_case/online/benchmark/prokbot/native-shell-attestation.mjs"))),
      policySha256: sha(fs.readFileSync(path.join(repository,"test_case/online/benchmark/operator/prok-v9-shell.json"))),
      overlaySha256: memoryObserver!.overlaySha256,
    } } : {}),
    vm: { arch: vm.arch, imageDigests: vm.imageDigests, lima: vm.version },
    settings: { harness: PROKBOT_FROZEN_HARNESS_SETTINGS, timers: PROKBOT_NATIVE_MEMORY_TIMERS, context: PROKBOT_DEFAULT_CONTEXT_WINDOW,
      summaryThreshold: PROKBOT_DEFAULT_SUMMARY_THRESHOLD, fallback: false, tz: "UTC", mounts: "package-b-scoped-read-only" } };
  return { native, runtime, pin, digest: bound(pin) } as const;
}

export function prepareNativeProject() {
  const parent = fs.realpathSync(os.tmpdir());
  assertOutsideGitTree(parent);
  const pathName = fs.mkdtempSync(path.join(parent, "secretary-d-pi-"));
  requireThat((fs.statSync(pathName).mode & 0o777) === 0o700, "pi project not private");
  // Intentionally preserve unexpected contents instead of recursively deleting.
  const release = () => fs.rmdirSync(pathName);
  return { path: pathName, release };
}
