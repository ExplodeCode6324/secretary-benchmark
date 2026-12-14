import { isDeepStrictEqual } from "node:util";
import { checkReadback, resolveBuild } from "./variant.ts";
import { randomUUID } from "node:crypto";
import { requireThat, writeJSON } from "../../../io.ts";
import {
  inspectProkBotResources,
  ProkBotRuntimeSession,
  type ProkBotStartReceipt,
  type ProkBotRestartReceipt,
} from "../../../prokbot/runtime.ts";
import { extractRelayedMcpToolSchemas } from "../../v2/prokbot-adapter.ts";
import type { NativeSignal } from "../lifecycle/types.ts";
import { executor } from "./profile.ts";
import type { Context, Driver } from "./types.ts";
import { mcp } from "./mcp.ts";

/** Do not turn a running counter, an empty model reply or a changed digest into a completion. */
export function synthesisSignals(observer: any, bot: string): NativeSignal[] {
  const out: NativeSignal[] = [];
  for (const r of observer.records) {
    if (
      r.bot !== bot ||
      !r.forwarded ||
      r.bootId !== observer.bootId ||
      r.binding !== "invocation" ||
      !r.invocation ||
      !r.finishObserved ||
      r.finishCount !== 1 ||
      !Array.isArray(r.evidenceIds) ||
      !r.evidenceIds.length ||
      r.evidenceIds.length !== r.evidenceCount ||
      new Set(r.evidenceIds).size !== r.evidenceCount
    )
      continue;
    const operation = "synth-" + r.bootId + "-" + r.invocation;
    const failure = ["failed", "invalid-output", "rejected"].includes(
      r.outcome,
    );
    if (failure || ["no-work", "committed"].includes(r.outcome))
      out.push({
        id: operation + "-" + r.ordinal,
        operation,
        at: r.reportedAt,
        kind: failure
          ? "failed"
          : r.outcome === "committed"
            ? "committed"
            : "notice",
        success: !failure,
      });
  }
  return out;
}

export function prokbot(o: Context): Driver {
  const build = o.run.frozen.plan.prokbotBuild;
  const resolved = build ? resolveBuild(build.variant) : undefined;
  requireThat(isDeepStrictEqual(build, resolved?.build), "N_PROK_BUILD_DRIFT");
  const e = resolved?.executor ?? executor(),
    session = new ProkBotRuntimeSession(e);
  const project = "prokv3-" + randomUUID().replaceAll("-", "").slice(0, 18);
  const owner = randomUUID().replaceAll("-", "");
  const { profile, tools } = o.run.frozen.plan;
  const main = profile.roles.find((b) => b.role === "main")!;
  const bridge = tools.includes("sandbox_mail")
    ? mcp(o, e, project)
    : undefined;
  let start: ProkBotStartReceipt | undefined,
    recovery: ProkBotRestartReceipt | undefined;
  let alive: (() => boolean) | undefined,
    generation = 1,
    n = 0;
  const check = () => requireThat(start && alive?.(), "N_PROK_NOT_RUNNING");
  const record = (source: string, value: unknown) =>
    o.run.record(
      {
        ...o.position(),
        kind: "runtime",
        source: "prokbot." + source,
        sourceVersion: build?.fingerprint ?? "8c358bbc-d0a4baa",
      },
      value,
    );
  return {
    async boot() {
      const tunnel = await o.capture.connectGuest(e);
      alive = tunnel.alive;
      writeJSON(o.root + "/owner.json", { project, owner });
      start = await session.start({
        project,
        operatorOwner: owner,
        measurement: true,
        ...(build ? { observeCheckpoints: true } : {}),
        ...(build?.variant === "native-budget-v1"
          ? {
              prokbotVariant: build.variant,
              maxOutputTokens: 4096,
              manifestSha256: build.manifestSha256,
            }
          : {}),
        observeMemoryCompletion: true,
        disableMultitask: true,
        model: main.model,
        effort: "low",
        contextWindowTokens: main.effectiveWindow,
        summaryThresholdTokens: profile.summaryThreshold,
        brokerMode: "external",
        externalBrokerUrl: tunnel.externalBrokerUrl,
        externalBrokerCapability: tunnel.externalBrokerCapability,
      });
      const { ownerToken, ...receipt } = start;
      record("start", receipt);
      if (build) checkReadback(build, receipt, false, profile);
      const s = start.operatorSettings,
        iso = start.isolation;
      requireThat(
        start.project === project &&
          owner === ownerToken &&
          start.routeMetadata.brokerMode === "external" &&
          start.routeMetadata.model === main.model &&
          iso.boxInternetBlocked &&
          iso.boxBrokerBlocked &&
          iso.hostInternetBlocked &&
          iso.boxNoHostSecretsOrDockerSocket &&
          iso.boxReadOnlyMemoryEnforced &&
          s?.contextWindowTokens === main.effectiveWindow &&
          s.summaryThresholdTokens === profile.summaryThreshold &&
          s.route.fallbacks === 0 &&
          s.route.adaptiveClassifier === false &&
          s.route.effort === "low" &&
          s.sandMultitask === "0" &&
          start.memoryObserver,
        "N_PROK_BOOT",
      );
      await bridge?.open(start.hostContainer.startedAt, generation);
    },
    async deliver(d, text) {
      check();
      await bridge?.begin();
      o.capture.assertOpen();
      const pending = session.deliver({
        id: d.id,
        sequence: ++n,
        text,
        observeWhileRunning: true,
      });
      const guard = AbortSignal.any([o.signal, AbortSignal.timeout(150000)]);
      let abort: () => void;
      const cancelled = new Promise<never>((_, reject) => {
        abort = () => reject(guard.reason);
        guard.addEventListener("abort", abort, { once: true });
      });
      try {
        const ack = await Promise.race([pending, cancelled]);
        requireThat(
          ack.id === d.id &&
            ack.sequence === n &&
            ack.agentId === start!.bot.agentId &&
            ack.idle &&
            !ack.terminalFailure,
          "N_PROK_DELIVERY",
        );
        return {
          ack,
          messages: ack.messages.map((m, i) => ({
            id: m.id ?? d.id + "-" + i,
            role: "assistant" as const,
            text: m.text,
          })),
        };
      } finally {
        guard.removeEventListener("abort", abort!);
        bridge?.end();
      }
    },
    async snapshot(wire) {
      check();
      const state = await session.measurementState();
      const obs = state.observer;
      requireThat(
        state.agent?.id === start!.bot.agentId &&
          obs?.pidAlive &&
          obs.writeErrors === 0 &&
          !obs.readError &&
          Array.isArray(obs.activeInvocations) &&
          Array.isArray(obs.records) &&
          obs.readiness?.currentService === "observed" &&
          obs.digests.loadedObserverSha256 === obs.digests.observer.sha256 &&
          obs.digests.loadedWrapperSha256 === obs.digests.wrapper.sha256,
        "N_PROK_OBSERVER",
      );
      const memory = (await session.operatorState()).memory;
      const tools = await bridge?.audit();
      return {
        session: start!.bot.agentId,
        generation,
        storage: { state, memory },
        quiescent: state.idle && !obs.activeInvocations.length,
        readback: {
          settings: start!.operatorSettings,
          device: start!.device.deviceId,
          recovery,
          tools,
          schemas: extractRelayedMcpToolSchemas(wire.map((w) => w.body)),
        },
        signals: synthesisSignals(obs, start!.bot.agentId),
      };
    },
    async restart() {
      check();
      bridge?.beforeRestart();
      recovery = await session.restartHost({ inspectOperatorContext: true });
      record("restart", recovery);
      const r = recovery;
      if (build) {
        checkReadback(build, r, true, profile);
        requireThat(
          isDeepStrictEqual(
            (r as any).nativeBudget,
            (start as any).nativeBudget,
          ),
          "N_PROK_RECOVERY_DRIFT",
        );
      }
      requireThat(
        r.operatorContext?.contextWindowTokens === main.effectiveWindow &&
          r.operatorContext.summaryThresholdTokens ===
            profile.summaryThreshold &&
          r.operatorContext.sandMultitask === "0" &&
          r.sameDeviceId &&
          r.deviceId === start!.device.deviceId &&
          r.sameBotId &&
          r.agentId === start!.bot.agentId &&
          r.distinctHostStartTime &&
          r.memoryRetained &&
          (!n || r.transcriptPrefixRetained) &&
          r.memoryObserver,
        "N_PROK_RECOVERY",
      );
      generation++;
      await bridge?.open(r.afterHost.startedAt, generation);
    },
    async stop() {
      const errors: unknown[] = [];
      try {
        await bridge?.stop();
      } catch (err) {
        errors.push(err);
      }
      if (start) {
        try {
          const {
            partialTranscript,
            partialTranscriptError,
            readOnlyDiagnostics,
            observations,
          } = await session.exportRun();
          record("export", {
            partialTranscript,
            partialTranscriptError,
            readOnlyDiagnostics,
            observations,
          });
          requireThat(
            Array.isArray(partialTranscript) && observations?.length === n,
            "N_PROK_EXPORT_INCOMPLETE",
          );
        } catch (err) {
          errors.push(err);
        }
      }
      const stopped = await session.stop();
      const inv = inspectProkBotResources(e, { project });
      requireThat(
        !inv.containers.length &&
          !inv.volumes.length &&
          !inv.networks.length &&
          !inv.projectLocks[project] &&
          (!start ||
            (stopped.project === project &&
              stopped.cleanup &&
              stopped.runDirRemoved)),
        "N_PROK_STOP_UNCONFIRMED",
      );
      record("stop", { stopped, inv });
      if (errors.length) throw new AggregateError(errors, "N_PROK_STOP");
      return { project, stopped: true };
    },
  };
}
