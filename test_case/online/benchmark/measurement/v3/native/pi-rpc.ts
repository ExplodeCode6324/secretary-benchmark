import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { requireThat } from "../../../io.ts";
import { now } from "./types.ts";

/** Independent process group, no shell, UTF-8 JSONL and bounded RPC waits. */
export function launch(
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  log: number,
) {
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    detached: true,
    stdio: ["pipe", "pipe", log],
  });
  const events: any[] = [];
  const listeners = new Set<(e: any) => void>();
  const closed = new Promise<void>((resolve) =>
    child.once("close", () => resolve()),
  );
  const controller = new AbortController();
  const killed = AbortSignal.any([signal, controller.signal]);
  function failed(e: Error) {
    controller.abort(e);
  }
  child.on("error", failed);
  child.stdin!.on("error", failed);
  child.once("close", () => failed(Error("N_PI_CLOSED")));
  createInterface({ input: child.stdout!, crlfDelay: Infinity }).on(
    "line",
    (line) => {
      if (!line.trim()) return;
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        failed(Error("N_PI_JSON"));
        return;
      }
      if (
        [
          "extension_ui_request",
          "message_end",
          "tool_execution_end",
          "auto_compaction_end",
          "agent_end",
        ].includes(event.type)
      )
        events.push({ ...event, at: now() });
      for (const fn of listeners) fn(event);
    },
  );
  function rpc(
    type: string,
    params: Record<string, unknown> = {},
  ): Promise<any> {
    killed.throwIfAborted();
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      let accepted = false;
      const fail = () => end(killed.reason);
      const timer = setTimeout(
        () => end(Error("N_PI_RPC_TIMEOUT_" + type)),
        type === "prompt" ? 120000 : 30000,
      );
      function end(error?: Error, value?: unknown) {
        clearTimeout(timer);
        listeners.delete(receive);
        killed.removeEventListener("abort", fail);
        if (error) reject(error);
        else resolve(value);
      }
      function receive(e: any) {
        if (e.type === "response" && e.id === id) {
          if (!e.success) return end(Error("N_PI_RPC_" + type + ":" + e.error));
          if (type !== "prompt") return end(undefined, e.data);
          accepted = true;
        }
        if (accepted && e.type === "agent_end") end(undefined, { id });
      }
      killed.addEventListener("abort", fail, { once: true });
      listeners.add(receive);
      child.stdin!.write(JSON.stringify({ id, type, ...params }) + "\n");
    });
  }
  async function shutdown() {
    child.stdin!.end();
    const pid = child.pid;
    if (!pid) {
      await closed;
      return;
    }
    const alive = () => {
      try {
        process.kill(-pid, 0);
        return true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ESRCH") return false;
        // Darwin can report EPERM between child exit and reaping. Only
        // accept a second, independent inventory proving the group empty.
        if (code === "EPERM" && process.platform === "darwin") {
          const groups = execFileSync("/bin/ps", ["-axo", "pgid="], {
            encoding: "utf8",
            timeout: 3000,
          })
            .trim()
            .split(/\s+/);
          if (
            groups.length > 0 &&
            groups.every((g) => /^\d+$/.test(g)) &&
            !groups.includes(String(pid))
          )
            return false;
          return true;
        }
        throw err;
      }
    };
    const until = async (ms: number) => {
      const limit = Date.now() + ms;
      while (alive() && Date.now() < limit) await delay(50);
    };
    await until(12000);
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      if (!alive()) break;
      process.kill(-pid, signal);
      await until(3000);
    }
    requireThat(!alive(), "N_PI_GROUP_STILL_RUNNING");
    await closed;
    return { pid, code: child.exitCode, signal: child.signalCode };
  }
  return { pid: child.pid, rpc, shutdown, events };
}
