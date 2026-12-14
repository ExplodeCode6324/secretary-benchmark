import { randomBytes, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { read, requireThat } from "../../../io.ts";
import {
  execOnRuntimeHost,
  spawnOnRuntimeHost,
  type ProkBotExecutorConfig,
} from "../../../prokbot/guest.ts";
import {
  isFreshHostMcpStatus,
  ProkBotMcpProvenanceMatcher,
  rebuildBridgeWithBoundedAttempts,
  type BridgeRebuildAttemptRecord,
} from "../../v2/prokbot-adapter.ts";
import {
  PAGED_RESOURCE_TOOL,
  PAGED_RESOURCE_TOOL_V2,
  type PageVersion,
} from "../../v2/sandbox-ledger.ts";
import type { Context } from "./types.ts";

const name = "benchmark-sandbox";
const script = "/opt/benchmark-mcp/prokbot-mcp-server.mjs";
const source = fileURLToPath(
  new URL("../../v2/prokbot-mcp-server.mjs", import.meta.url),
);

export function pageArgs(version: PageVersion = "resource-pages-v2") {
  const tool =
    version === "resource-pages-v2"
      ? PAGED_RESOURCE_TOOL_V2
      : PAGED_RESOURCE_TOOL;
  return [
    "--" + version,
    Buffer.from(JSON.stringify(tool)).toString("base64url"),
  ];
}
/** One authenticated bridge per Host generation. Only this turn's replies can authorize effects. */
export function mcp(o: Context, e: ProkBotExecutorConfig, project: string) {
  const resourceRead =
    o.run.frozen.plan.transport === "live" &&
    o.run.frozen.plan.tools.includes("sandbox_resource_read");
  const box = project + "-box",
    host = project + "-host";
  const docker = (args: string[], input?: string, allowNonZero = false) =>
    execOnRuntimeHost(e, "docker", ["exec", ...args], {
      input,
      allowNonZero,
      timeoutMs: 15000,
    });
  let bridge: ReturnType<typeof spawnOnRuntimeHost> | undefined,
    closed: Promise<void> | undefined;
  let token = "",
    dir = "",
    sock = "",
    ready = false,
    started = "",
    previous: string | undefined;
  let status: Record<string, unknown> | undefined;
  let matcher = new ProkBotMcpProvenanceMatcher(resourceRead),
    cursor = 0,
    turn = false;
  const attempts: BridgeRebuildAttemptRecord[] = [];
  const ping = new Map<string, () => void>();
  const mintCredentials = () => {
    token = randomBytes(32).toString("hex");
    dir = "/tmp/.benchmark-mcp-" + randomUUID().slice(0, 12);
    sock = dir + "/bridge.sock";
  };
  const start = async () => {
    docker(
      [
        "-i",
        "-u",
        "0",
        box,
        "sh",
        "-c",
        `mkdir -p /opt/benchmark-mcp && mkdir ${dir} && chown 1000:1000 ${dir} && chmod 0700 ${dir} && cat > ${script} && chmod 0755 ${script}`,
      ],
      read(source).toString(),
    );
    const p = (bridge = spawnOnRuntimeHost(e, "docker", [
      "exec",
      "-i",
      "-u",
      "1000:1000",
      box,
      "/exec-daemon/node",
      script,
      "--bridge",
      sock,
    ]));
    p.stdin!.on("error", () => {
      ready = false;
    });
    p.stderr!.resume();
    closed = new Promise<void>((resolve) =>
      p.once("close", () => {
        ready = false;
        resolve();
      }),
    );
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("N_MCP_TIMEOUT")), 15000);
      p.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      p.once("close", () => {
        clearTimeout(timer);
        reject(Error("N_MCP_CLOSED"));
      });
      createInterface({ input: p.stdout!, crlfDelay: Infinity }).on(
        "line",
        (line) => {
          if (bridge !== p) return;
          try {
            const m = JSON.parse(line);
            if (
              m.event === "bridge_ready" &&
              m.mode === "0600" &&
              m.sockPath === sock
            ) {
              ready = true;
              clearTimeout(timer);
              resolve();
              return;
            }
            if (m.type === "pong") {
              ping.get(m.id)?.();
              return;
            }
            if (m.event === "bridge_auth_rejected") {
              matcher.recordAuthRejection(m.tool, m.at);
              return;
            }
            requireThat(
              ready && turn && m.id && o.run.frozen.plan.tools.includes(m.tool),
              "N_UNAUTHORIZED_MCP",
            );
            for (const w of o.capture.capturesSince(cursor)) {
              requireThat(w.complete && !w.error, "N_MCP_UNCONFIRMED_WIRE");
              matcher.enqueueWireCalls(w.assistantToolCalls);
              cursor = w.seq;
            }
            const matched = matcher.matchNext(m.tool, m.args);
            const payload = matched.matched
              ? {
                  result: o.ledger.execute(
                    m.tool,
                    m.args,
                    matched.wireToolCallId,
                  ),
                }
              : { error: matched.reason };
            if (resourceRead) {
              o.run.record(
                {
                  ...o.position(),
                  kind: "host",
                  source: "prokbot.tool",
                  sourceVersion: "issue8-private-pair-v1",
                },
                {
                  tool: m.tool,
                  args: m.args,
                  matched,
                  payload,
                  effects: o.ledger.snapshotState(),
                },
              );
            }
            p.stdin!.write(JSON.stringify({ id: m.id, ...payload }) + "\n");
          } catch {
            ready = false;
            p.stdin!.end();
          }
        },
      );
      p.stdin!.write(JSON.stringify({ type: "init", token }) + "\n");
    });
  };
  const stop = async () => {
    const p = bridge;
    if (!p) return;
    ready = false;
    turn = false;
    p.stdin!.end();
    const timer = setTimeout(() => p.kill("SIGKILL"), 5000);
    try {
      await closed;
    } finally {
      clearTimeout(timer);
    }
    bridge = undefined;
    requireThat(
      p.exitCode === 0 &&
        docker([box, "test", "!", "-S", sock], undefined, true).status === 0,
      "N_MCP_STOP_UNCONFIRMED",
    );
  };
  const check = async () => {
    requireThat(ready && bridge && bridge.exitCode === null, "N_MCP_NOT_LIVE");
    const id = randomUUID();
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        ping.delete(id);
        reject(Error("N_MCP_NO_PONG"));
      }, 3000);
      ping.set(id, () => {
        clearTimeout(timeout);
        ping.delete(id);
        resolve();
      });
      bridge!.stdin!.write(JSON.stringify({ type: "ping", id }) + "\n");
    });
  };
  const write = () => {
    const mcpServers = {
      [name]: {
        command: "/exec-daemon/node",
        args: [script, "--server", sock, ...(resourceRead ? pageArgs() : [])],
        env: { BENCHMARK_MCP_BRIDGE_TOKEN: token },
      },
    };
    docker(
      [
        "-i",
        "-u",
        "0",
        host,
        "sh",
        "-c",
        "cd /data/runtime && cat > mcp.json.tmp && chown 1000:1000 mcp.json.tmp && chmod 0600 mcp.json.tmp && mv mcp.json.tmp mcp.json",
      ],
      JSON.stringify({ mcpServers }),
    );
  };
  const waitReady = async (minRevision: number) => {
    for (let i = 0; i < 40; i++) {
      o.signal.throwIfAborted();
      const row = docker(
        [host, "cat", "/data/runtime/mcp-status.json"],
        undefined,
        true,
      );
      if (!row.status && row.stdout.trim()) {
        const data = JSON.parse(row.stdout);
        if (
          isFreshHostMcpStatus(data, {
            hostStartedAt: started,
            previousUpdatedAt: previous,
            minRevision,
          }).fresh &&
          docker(
            [host, "sh", "-c", "kill -0 " + Number(data.pid)],
            undefined,
            true,
          ).status === 0
        )
          return data;
      }
      await delay(500, undefined, { signal: o.signal });
    }
    throw Error("N_STALE_MCP_STATUS");
  };
  return {
    async open(at: string, generation: number) {
      started = at;
      previous = status?.updatedAt as string | undefined;
      if (generation === 1) {
        mintCredentials();
        await start();
        write();
        status = await waitReady(1);
      } else {
        status = await rebuildBridgeWithBoundedAttempts(
          "restart-" + generation,
          {
            stop,
            mintCredentials,
            start,
            markAwaiting() {
              status = undefined;
            },
            readBaselineRevision: async () =>
              Number((await waitReady(1)).revision),
            reconfigureHost: write,
            waitReady,
            previousExitReason: () => undefined,
            record(entry) {
              attempts.push(entry);
              o.run.record(
                {
                  ...o.position(),
                  kind: "runtime",
                  source: "prokbot.bridge",
                  sourceVersion: "v3",
                },
                entry,
              );
            },
            throwIfAborted: () => o.signal.throwIfAborted(),
          },
        );
      }
      await check();
    },
    beforeRestart() {
      docker(["-u", "0", host, "rm", "-f", "/data/runtime/mcp-status.json"]);
    },
    async begin() {
      await check();
      matcher = new ProkBotMcpProvenanceMatcher(resourceRead);
      const servers = status?.servers as { id: string; name: string }[];
      matcher.setAllowedServerIds(
        servers.filter((s) => s.name === name).map((s) => s.id),
      );
      cursor = o.capture.capturesSince(0).at(-1)?.seq ?? 0;
      turn = true;
    },
    end() {
      turn = false;
    },
    async audit() {
      await check();
      return {
        status,
        ...(resourceRead
          ? { resourceRead: true, version: "resource-pages-v2" }
          : {}),
        attempts: structuredClone(attempts),
        provenance: matcher.snapshot(),
      };
    },
    stop,
  };
}
