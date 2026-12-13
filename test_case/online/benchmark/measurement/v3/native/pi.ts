import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import {
  inside,
  read,
  readJSON,
  writeJSON,
  requireThat,
  mkdir,
} from "../../../io.ts";
import {
  PI_CHILD_ALLOWED_TOOLS_CSV,
  PI_CHILD_EXCLUDE_TOOLS,
  PI_EXPECTED_MAIN_TOOLS,
} from "../../../pi/pin.ts";
import { snapshotPiStore } from "../../../pi/store.ts";
import {
  startSandboxToolServer,
  type SandboxToolServer,
} from "../../v2/sandbox-ledger.ts";
import type { NativeSignal, Transition } from "../lifecycle/types.ts";
import { flattenContent, type WireCapture } from "../runtime/index.ts";
import { launch } from "./pi-rpc.ts";
import { piRuntime } from "./profile.ts";
import { now, type Context, type Driver } from "./types.ts";

function lines(file: string): any[] {
  return read(file)
    .toString()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}
const local = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export function pi(o: Context): Driver {
  const runtime = piRuntime();
  const { profile, tools } = o.run.frozen.plan;
  const main = profile.roles.find((b) => b.role === "main")!;
  const {
    provider,
    model,
    effectiveWindow: window,
    outputTokens: output,
  } = main;
  const home = o.root + "/home",
    agent = o.root + "/agent",
    tmp = o.root + "/tmp",
    cwd = home + "/work",
    bin = o.root + "/bin";
  const policy = o.root + "/policy.json",
    trace = o.root + "/helpers.jsonl",
    observer = o.root + "/observer.jsonl";
  const settings = agent + "/settings.json",
    models = agent + "/models.json",
    hermes = agent + "/hermes-memory-config.json";
  const modelRef = provider + "/" + model;
  const compaction = {
    enabled: true,
    reserveTokens: window - profile.summaryThreshold!,
    keepRecentTokens:
      profile.mode === "native"
        ? 20000
        : Math.min(20000, Math.floor(window / 4)),
  };
  const review = {
    skillsEnabled: false,
    llmModelOverride: modelRef,
    llmThinkingOverride: "low",
    reviewTransport: "direct",
    ...(profile.mode === "experimental"
      ? { reviewRecentMessages: 4, flushRecentMessages: 4 }
      : {}),
  };
  let server: SandboxToolServer | undefined,
    proc: ReturnType<typeof launch> | undefined;
  let session = "",
    sessionFile = "",
    generation = 0,
    digest: string | undefined;
  let traceOffset = 0,
    observerOffset = 0,
    events: any[] = [],
    previousHelper: string | undefined,
    helperCursor = 0;
  const log = (source: string, value: unknown) =>
    o.run.record(
      {
        ...o.position(),
        kind: "runtime",
        source: "pi." + source,
        sourceVersion: "0.87.0+0.11.0",
        ...(session ? { session: { value: session } } : {}),
      },
      value,
    );
  async function state() {
    const s = await proc!.rpc("get_state");
    requireThat(
      s.model?.id === model &&
        s.model.provider === provider &&
        s.model.baseUrl === o.capture.baseUrl &&
        s.model.contextWindow === window &&
        s.model.maxTokens === output &&
        s.thinkingLevel === "low" &&
        s.autoCompactionEnabled &&
        s.sessionId &&
        (!session || s.sessionId === session) &&
        s.sessionFile &&
        inside(agent, s.sessionFile) &&
        (!sessionFile || sessionFile === s.sessionFile) &&
        isDeepStrictEqual(readJSON(settings).compaction, compaction) &&
        isDeepStrictEqual(readJSON(hermes), review),
      "N_PI_READBACK",
    );
    session = s.sessionId;
    sessionFile = s.sessionFile;
    return {
      session,
      sessionFile,
      pid: proc!.pid,
      model,
      provider,
      window,
      output,
      thinking: s.thinkingLevel,
      compaction,
      review,
      streaming: s.isStreaming,
      compacting: s.isCompacting,
      messages: s.messageCount,
    };
  }
  async function open() {
    const args = [
      runtime.piCliPath,
      "--mode",
      "rpc",
      "--offline",
      "--no-context-files",
      "--no-skills",
      "--no-prompt-templates",
      "--no-themes",
      "--no-builtin-tools",
      "--no-extensions",
      "-e",
      runtime.hermesEntryPath,
      "-e",
      local("./pi-observer.mjs"),
      "--provider",
      provider,
      "--model",
      modelRef,
      "--thinking",
      "low",
    ];
    if (server) args.push("-e", local("../../v2/pi-sandbox-extension.mjs"));
    if (sessionFile) args.push("--session", sessionFile);
    const fd = fs.openSync(
      o.root + "/pi-" + ++generation + ".log",
      "wx",
      0o600,
    );
    try {
      proc = launch(
        args,
        cwd,
        {
          HOME: home,
          TMPDIR: tmp,
          PATH: bin,
          PI_CODING_AGENT_DIR: agent,
          PI_BENCHMARK_LAUNCHER_POLICY: policy,
          NATIVE_OBSERVATIONS: observer,
          PI_OFFLINE: "1",
          PI_SKIP_VERSION_CHECK: "1",
          PI_TELEMETRY: "0",
          PI_V2_TOOL_SERVER_URL: server?.baseUrl,
          PI_V2_TOOL_SERVER_TOKEN: server?.token,
          PI_V2_RESOURCE_TOOL_ENABLED: tools.includes("sandbox_resource_read")
            ? "1"
            : "0",
          LANG: "C.UTF-8",
          TZ: "UTC",
          NODE_NO_WARNINGS: "1",
          OPENSSL_CONF: "/dev/null",
        },
        o.signal,
        fd,
      );
    } finally {
      fs.closeSync(fd);
    }
    log("boot", await state());
  }
  async function shutdown() {
    if (!proc) return;
    const closed = await proc.shutdown();
    events.push(...proc.events.splice(0));
    proc = undefined;
    log("closed", { closed, generation });
    requireThat(closed?.code === 0, "N_PI_ABNORMAL_EXIT");
  }
  function collect(wire: WireCapture[]) {
    const entries = lines(observer).slice(observerOffset);
    observerOffset += entries.length;
    const traces = lines(trace).slice(traceOffset);
    traceOffset += traces.length;
    const recent = [...events, ...(proc?.events.splice(0) ?? [])];
    events = [];
    const notices = recent.filter(
      (e) => e.type === "extension_ui_request" && e.method === "notify",
    );
    const signals: NativeSignal[] = [];
    const store = snapshotPiStore(agent, runtime.runtimeDir);
    // Background completion may land during the GET. Bind the digest/notice to
    // the helper already captured at this instant, even if its receipt is in the next frame.
    const candidates = o.capture.capturesSince(helperCursor);
    const pending = candidates.findIndex((w) => !w.receipt);
    const completed = pending < 0 ? candidates : candidates.slice(0, pending);
    helperCursor = completed.at(-1)?.seq ?? helperCursor;
    const helpers = completed.filter((w) => w.role === "helper");
    const children = traces.filter((t) => t.event === "child_start");
    for (const w of helpers) {
      const op =
        w.kind === "child_helper" && children.length === 1
          ? "child-" + children[0].invocationId
          : w.id;
      signals.push({
        id: "start-" + w.id,
        operation: op,
        kind: "start",
        at: w.startedAt,
      });
      if (!w.complete)
        signals.push({
          id: "failed-" + w.id,
          operation: op,
          kind: "failed",
          at: w.finishedAt ?? now(),
          success: false,
        });
    }
    for (const t of traces) {
      const op = "child-" + t.invocationId;
      if (t.event === "child_start")
        signals.push({
          id: "launch-" + op,
          operation: op,
          kind: "start",
          at: t.startedAt,
        });
      else
        signals.push({
          id: "exit-" + op,
          operation: op,
          kind: "helper-exit",
          at: t.endedAt,
          success: t.exitCode === 0,
        });
    }
    const operations = new Set(signals.map((s) => s.operation));
    const operation =
      operations.size === 1
        ? [...operations][0]
        : operations.size === 0
          ? previousHelper
          : undefined;
    const changed = digest !== undefined && digest !== store.curatedDigest;
    const writes = recent.some(
      (e) =>
        e.type === "tool_execution_end" &&
        /^memory_(add|replace|remove)$/.test(e.toolName),
    );
    if (changed)
      signals.push({
        id: "digest-" + store.at + "-" + store.curatedDigest,
        kind: "digest",
        at: store.at,
        ...(!writes && operation ? { operation, success: true } : {}),
      });
    digest = store.curatedDigest;
    for (const n of notices) {
      if (
        /(reviewed and updated|memory updated|memory.*saved|memory.*consolidated)/i.test(
          n.message,
        )
      )
        signals.push({
          id: "notice-" + n.at + "-" + signals.length,
          operation,
          kind: "notice",
          at: n.at,
          ...(operation ? { success: true } : {}),
        });
      else if (/memory.*failed/i.test(n.message))
        signals.push({
          id: "failure-" + n.at + "-" + signals.length,
          operation,
          kind: "failed",
          at: n.at,
          success: false,
        });
    }
    previousHelper =
      !changed && !notices.length && operations.size === 1
        ? operation
        : undefined;
    const transitions: Transition[] = entries
      .filter((e) => e.event === "session_compact")
      .map((e) => ({ id: e.entry.id, kind: "compact", trigger: e.reason }));
    for (const e of entries) {
      requireThat(
        e.session === session &&
          e.window === window &&
          e.model === model &&
          e.output === output,
        "N_PI_EXTENSION_DRIFT",
      );
      if (e.settings)
        requireThat(
          e.settings.reserveTokens === compaction.reserveTokens &&
            e.settings.keepRecentTokens === compaction.keepRecentTokens,
          "N_PI_COMPACTION",
        );
    }
    const assistant = recent.filter(
      (e) => e.type === "message_end" && e.message?.role === "assistant",
    );
    const mains = wire.filter((w) => w.role === "main");
    const surfaces = mains.map((w) => {
      const match = entries.filter((e) => e.digest === w.jsonSha256);
      const messages = w.body.messages;
      const incomplete = { seq: w.seq, complete: false, tail: [], summary: [] };
      if (match.length !== 1 || !Array.isArray(messages)) return incomplete;
      const recent = match[0].recent;
      if (recent === null) return { ...incomplete, complete: true };
      const text =
        "The conversation history before this point was compacted into the following summary:\n\n<summary>\n" +
        recent.summary +
        "\n</summary>";
      const summary = messages.flatMap((m, i) =>
        m.role === "user" && flattenContent(m.content) === text ? [i] : [],
      );
      if (summary.length !== 1 || !Array.isArray(recent.retained))
        return incomplete;
      const tail = recent.retained.map(
        (_: unknown, i: number) => summary[0] + 1 + i,
      );
      if (
        !tail.every(
          (idx: number, i: number) =>
            messages[idx]?.role ===
            (recent.retained[i] === "toolResult" ? "tool" : recent.retained[i]),
        )
      )
        return incomplete;
      return { seq: w.seq, complete: true, summary, tail };
    });
    const metrics = mains.map((w, i) => {
      const names = w.tools.map((t) => t.name).sort();
      requireThat(
        isDeepStrictEqual(names, [...PI_EXPECTED_MAIN_TOOLS, ...tools].sort()),
        "N_PI_TOOLS",
      );
      const match = entries.filter((e) => e.digest === w.jsonSha256);
      const estimate = match.length === 1 ? match[0].usage?.tokens : undefined;
      const sdk =
        assistant.length === mains.length
          ? assistant[i].message.usage
          : undefined;
      return {
        seq: w.seq,
        ...(Number.isSafeInteger(estimate)
          ? { estimate, method: "pi.getContextUsage" }
          : {}),
        ...(sdk?.input + sdk?.cacheRead + sdk?.cacheWrite ===
        w.usage?.prompt_tokens
          ? { sdk }
          : {}),
      };
    });
    return {
      storage: {
        store,
        entries,
        traces,
        notices,
        events: recent.filter((e) => e.type !== "agent_end"),
      },
      signals,
      transitions,
      metrics,
      surfaces,
    };
  }
  return {
    async boot() {
      for (const dir of [agent, cwd, tmp, bin]) mkdir(dir);
      for (const f of [trace, observer])
        fs.writeFileSync(f, "", { flag: "wx", mode: 0o600 });
      writeJSON(settings, {
        defaultProvider: provider,
        defaultModel: model,
        defaultThinkingLevel: "low",
        compaction,
        retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } },
        enableInstallTelemetry: false,
        enableAnalytics: false,
        enableSkillCommands: false,
        quietStartup: true,
      });
      writeJSON(models, {
        providers: {
          [provider]: {
            baseUrl: o.capture.baseUrl,
            apiKey: o.capture.token,
            ...(profile.mode === "experimental"
              ? {
                  modelOverrides: {
                    [model]: { contextWindow: window, maxTokens: output },
                  },
                }
              : {}),
          },
        },
      });
      writeJSON(hermes, review);
      const nodePath = fs.realpathSync(process.execPath);
      writeJSON(policy, {
        nodePath,
        piCliPath: runtime.piCliPath,
        extensionEntryPath: runtime.hermesEntryPath,
        expectedModel: modelRef,
        expectedThinking: "low",
        allowedTools: PI_CHILD_ALLOWED_TOOLS_CSV,
        expectedExcludeTools: PI_CHILD_EXCLUDE_TOOLS,
        expectedCwd: cwd,
        expectedAgentDir: agent,
        expectedHome: home,
        expectedTmpDir: tmp,
        traceLogPath: trace,
      });
      fs.chmodSync(policy, 0o400);
      fs.writeFileSync(
        bin + "/pi",
        "#!/bin/sh\nexec " +
          JSON.stringify(nodePath) +
          " " +
          JSON.stringify(local("../../../pi/launcher.mjs")) +
          ' "$@"\n',
        { mode: 0o700, flag: "wx" },
      );
      if (tools.length) server = await startSandboxToolServer(o.ledger);
      await open();
    },
    async deliver(d, text) {
      const begin = proc!.events.length;
      const ack = await proc!.rpc("prompt", { message: text });
      // agent_end can precede the automatic threshold compaction.
      for (let i = 0; i < 300; i++) {
        const s = await proc!.rpc("get_state");
        if (!s.isStreaming && !s.isCompacting) break;
        requireThat(i < 299, "N_PI_NOT_SETTLED");
        await delay(50, undefined, { signal: o.signal });
      }
      const messages = proc!.events
        .slice(begin)
        .filter(
          (e) => e.type === "message_end" && e.message?.role === "assistant",
        )
        .map((e, i) => ({
          id: ack.id + "-" + i,
          role: "assistant" as const,
          text: flattenContent(
            e.message.content?.filter((v: any) => v.type === "text"),
          ).trim(),
        }))
        .filter((m) => m.text);
      return { ack, messages };
    },
    async snapshot(wire) {
      const readback = await state();
      return {
        session,
        generation,
        readback,
        quiescent: !readback.streaming && !readback.compacting,
        ...collect(wire),
      };
    },
    async restart() {
      const before = await state();
      await shutdown();
      const retained = read(sessionFile);
      requireThat(retained.length > 0, "N_PI_NO_SESSION");
      await open();
      const after = await state();
      requireThat(
        before.pid !== after.pid &&
          before.messages === after.messages &&
          read(sessionFile).subarray(0, retained.length).equals(retained),
        "N_PI_RECOVERY",
      );
    },
    async stop() {
      try {
        const last = o.capture.capturesSince(0).at(-1)?.seq ?? 0;
        await shutdown();
        if (fs.existsSync(observer))
          log("final", collect(o.capture.capturesSince(last)));
      } finally {
        await server?.close();
        if (fs.existsSync(models)) fs.unlinkSync(models);
      }
      return { generation, session, stopped: true };
    },
  };
}
