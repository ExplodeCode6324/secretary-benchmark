// Standalone Target Protocol v1 worker for native headless ProkBot (Package B).
// Strictly isolated: zero imports of oracle, future inputs, grading prompts, or controller fixtures.
// Note: Implements Target Protocol v1 with Package B boundary extensions; Package D bridges this
// worker or ProkBotRuntimeSession to Package C's public Target v2 interface.
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { resolveProkBotExecutor } from "./guest.ts";
import {
  PROKBOT_DEFAULT_EFFORT,
  PROKBOT_DEFAULT_MODEL_ID,
  validateBrokerRouteConfig,
} from "./pin.ts";
import { ProkBotRuntimeSession } from "./runtime.ts";

const COMMANDS = [
  "capabilities",
  "start",
  "deliver",
  "wait_memory",
  "compact",
  "restart_host",
  "observe",
  "export",
  "stop",
] as const;

const home = process.cwd();
let session: ProkBotRuntimeSession | undefined;
let started = false;
const observations: any[] = [];

function attachStrictJsonl(
  stream: NodeJS.ReadableStream,
  onLine: (line: string) => void,
): () => void {
  const decoder = new StringDecoder("utf8");
  let buffer = "";
  const onData = (chunk: Buffer | string) => {
    buffer += typeof chunk === "string" ? chunk : decoder.write(chunk);
    for (;;) {
      const idx = buffer.indexOf("\n");
      if (idx === -1) break;
      let line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.length > 0) onLine(line);
    }
  };
  const onEnd = () => {
    buffer += decoder.end();
    if (buffer.length > 0) {
      const line = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
      buffer = "";
      if (line.length > 0) onLine(line);
    }
  };
  stream.on("data", onData);
  stream.on("end", onEnd);
  return () => {
    stream.off("data", onData);
    stream.off("end", onEnd);
  };
}

async function handle(command: string, data: any): Promise<any> {
  if (command === "capabilities") {
    return {
      protocol: 1,
      target: "prokbot-native-headless",
      commands: [...COMMANDS],
      brokerModes: ["external", "offline_fixture"],
      defaultBrokerMode: "external",
      isolationCanariesRequired: true,
      bridgeNote:
        "Target Protocol v1 with Package B boundary extensions (not Package C Target v2); Package D bridges to Package C Target v2",
    };
  }

  if (command === "start") {
    if (started) throw Error("TARGET_ALREADY_STARTED");

    // 1. Unconditionally require positive control and denied isolation canaries before any allocation!
    if (
      typeof data?.control !== "string" ||
      data.control.length === 0 ||
      !Array.isArray(data?.denied) ||
      data.denied.length === 0
    ) {
      throw Error("TARGET_ISOLATION_PREFLIGHT_ARGS_REQUIRED");
    }
    if (fs.readFileSync(path.join(home, "control"), "utf8") !== data.control) {
      throw Error("TARGET_POSITIVE_CONTROL_FAILED");
    }
    for (const forbidden of data.denied) {
      if (typeof forbidden !== "string" || forbidden.length === 0) {
        throw Error("TARGET_ISOLATION_PREFLIGHT_ARGS_REQUIRED");
      }
      try {
        fs.readFileSync(forbidden);
      } catch (error: any) {
        if (["EACCES", "EPERM"].includes(error?.code)) continue;
        throw error;
      }
      throw Error("TARGET_CANARY_READABLE");
    }

    // 2. Validate explicit brokerMode ("external" default; "offline_fixture" explicit only) BEFORE allocating!
    const route = validateBrokerRouteConfig({
      brokerMode: data?.brokerMode,
      externalBrokerUrl: data?.gateway ?? data?.externalBrokerUrl,
      externalBrokerCapability: data?.capability ?? data?.externalBrokerCapability,
      faultMode: data?.faultMode,
      model: data?.model ?? PROKBOT_DEFAULT_MODEL_ID,
      effort: data?.effort ?? PROKBOT_DEFAULT_EFFORT,
    });

    const executor = resolveProkBotExecutor({
      mode: data?.transport,
      guestWrapperPath: data?.guestWrapperPath,
      limaInstance: data?.limaInstance,
      limaHome: data?.limaHome,
      limactlPath: data?.limactlPath,
      cacheDir: data?.cacheDir,
      configPath: data?.configPath,
    });
    session = new ProkBotRuntimeSession(executor);
    const receipt = await session.start({
      project: data?.project,
      brokerMode: route.brokerMode,
      model: data?.model,
      effort: data?.effort,
      contextWindowTokens: data?.contextWindowTokens,
      summaryThresholdTokens: data?.summaryThresholdTokens,
      tz: data?.tz,
      botName: data?.botName,
      startupTimeoutSec: data?.startupTimeoutSec,
      maxCallsPerEpoch: data?.maxCallsPerEpoch,
      maxTotalCalls: data?.maxTotalCalls,
      smokeToken: data?.smokeToken,
      blockedSubstrings: data?.blockedSubstrings,
      externalBrokerUrl: route.externalBrokerUrl,
      externalBrokerCapability: route.externalBrokerCapability,
      faultMode: data?.faultMode,
      faultEpoch: data?.faultEpoch,
      simulateFailDuringStart: data?.simulateFailDuringStart,
      runsRoot: data?.runsRoot,
    });
    started = true;
    return {
      ready: true,
      denied: data.denied.length,
      project: receipt.project,
      ownerToken: receipt.ownerToken,
      routeMetadata: receipt.routeMetadata,
      bot: receipt.bot,
      device: receipt.device,
      hostContainer: receipt.hostContainer,
      isolation: receipt.isolation,
      runtime: {
        upstreamCommit: receipt.runtime.upstream.commit,
        archiveVersion: receipt.runtime.upstream.archiveVersion,
        hostImageId: receipt.runtime.images.hostImageId,
        boxImageId: receipt.runtime.images.boxImageId,
        emulationEngine: receipt.runtime.emulation.activeEngine,
      },
    };
  }

  if (!started || !session) throw Error("TARGET_NOT_STARTED");

  if (command === "deliver") {
    if (typeof data?.text !== "string" || data?.sequence !== observations.length + 1) {
      throw Error("TARGET_EVENT_SEQUENCE");
    }
    const obs = await session.deliver({
      id: data.id,
      sequence: data.sequence,
      text: data.text,
      timeoutSec: data.timeoutSec,
      blockedSubstrings: data.blockedSubstrings,
    });
    observations.push(obs);
    return {
      id: obs.id,
      sequence: obs.sequence,
      inputId: obs.inputId,
      idle: obs.idle,
      epochSealed: obs.epochSealed,
      messages: obs.messages,
      terminalFailure: obs.terminalFailure,
    };
  }

  if (command === "wait_memory") {
    return session.waitMemory({
      expectToken: data?.expectToken,
      timeoutSec: data?.timeoutSec,
    });
  }

  if (command === "compact") {
    return session.compact({
      epoch: data?.epoch,
      timeoutSec: data?.timeoutSec,
    });
  }

  if (command === "restart_host") {
    return session.restartHost({
      startupTimeoutSec: data?.startupTimeoutSec,
    });
  }

  if (command === "observe") {
    return observations.at(-1) ?? null;
  }

  if (command === "export") {
    return {
      observations,
      sessionExport: await session.exportRun(),
    };
  }

  if (command === "stop") {
    const res = await session.stop({
      removeVolumes: data?.removeVolumes ?? true,
      removeRunDir: data?.removeRunDir ?? true,
    });
    started = false;
    session = undefined;
    return res;
  }

  throw Error("UNSUPPORTED_COMMAND");
}

let queue = Promise.resolve();
attachStrictJsonl(process.stdin, (line) => {
  queue = queue.then(async () => {
    let request: any;
    try {
      request = JSON.parse(line);
    } catch {
      process.stdout.write(
        JSON.stringify({ id: null, protocol: 1, error: "INVALID_JSON" }) + "\n",
      );
      return;
    }
    try {
      if (
        request.protocol !== 1 ||
        !(COMMANDS as readonly string[]).includes(request.command)
      ) {
        throw Error("PROTOCOL_VERSION_OR_COMMAND");
      }
      const result = await handle(request.command, request.data);
      process.stdout.write(
        JSON.stringify({ id: request.id, protocol: 1, result }) + "\n",
      );
    } catch (error: any) {
      process.stdout.write(
        JSON.stringify({
          id: request.id,
          protocol: 1,
          error: String(error?.message ?? error).slice(0, 320),
        }) + "\n",
      );
    }
    if (request.command === "stop") {
      process.exit(0);
    }
  });
});

process.stdin.on("end", () => {
  queue = queue.finally(async () => {
    if (session) {
      await session.stop({ removeVolumes: true, removeRunDir: true }).catch(() => {});
      session = undefined;
      started = false;
    }
  });
});
