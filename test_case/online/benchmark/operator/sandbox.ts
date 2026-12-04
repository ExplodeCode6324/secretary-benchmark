import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import readline from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { repository, requireThat } from "../io.ts";

// Ownership is already sealed. The caller can resume after the original
// supervisor and all members of its process group have actually exited.
export class OwnedTargetExitPending extends Error {}

export function startTarget(
  work: string,
  ports: number[],
  timeout: number,
  options?: {
    program?: string;
    generation: number;
    progressManaged?: boolean;
    signal: AbortSignal;
    readOnly?: string[];
    project?: string;
  },
) {
  requireThat(
    process.env.BENCHMARK_DISABLE_TARGET !== "1",
    "Target disabled by operator",
  );
  const directory = path.join(
    repository,
    "test_case/online/benchmark/operator",
  );
  const program = options?.program ?? path.join(directory, "target.ts");
  const exe = fs.realpathSync(process.execPath);
  const allowed = [
    program,
    ...(options?.readOnly ?? []),
    ...(options?.program
      ? []
      : [
          path.join(directory, "answer.ts"),
          path.join(directory, "secretary-capacity.ts"),
          path.join(directory, "secretary-drain.ts"),
        ]),
    path.join(repository, "package.json"),
    path.join(repository, "node_modules"),
    ...(options?.program
      ? []
      : [
          path.join(repository, "sut/secretary/src/pi_secretary/src"),
          path.join(repository, "sut/secretary/src/pi_resource/packages"),
          path.join(repository, "sut/secretary/package.json"),
          ...[
            "docs/api/v1/schema.json",
            "src/schema",
            "src/contracts",
            "src/state_machine",
          ].map((d) => path.join(repository, "sut/secretary", d)),
        ]),
    "/usr/bin",
    "/bin",
    "/usr/lib",
    "/usr/share",
    "/lib",
    "/lib64",
    "/usr/lib64",
    exe,
    "/dev/null",
    "/dev/zero",
    "/dev/urandom",
    "/dev/random",
    "/etc/localtime",
  ];
  const env = {
    HOME: work,
    TMPDIR: work,
    PATH: path.dirname(exe),
    TSX_DISABLE_CACHE: "1",
    NODE_NO_WARNINGS: "1",
    LANG: "C",
    OPENSSL_CONF: "/dev/null",
  };
  const token = randomUUID();
  const nodeArgs = [
    exe,
    "--import",
    path.join(repository, "node_modules/tsx/dist/loader.mjs"),
    program,
    "--run",
    token,
  ];
  let launcher: string, args: string[];
  if (process.platform === "darwin") {
    // JS and dynamic libraries come from the local Node installation. No operator profile is mounted.
    allowed.push(
      "/System",
      "/Library/Apple",
      "/private/etc/localtime",
      "/usr/sbin",
      "/opt/homebrew/Cellar",
      "/opt/homebrew/opt",
      "/opt/homebrew/lib",
    );
    const paths = allowed
      .map((p) => "(subpath " + JSON.stringify(p) + ")")
      .join(" ");
    const net = ports
      .map((p) => '(allow network-outbound (remote tcp "localhost:' + p + '"))')
      .join("\n");
    const profile =
      '(version 1)(deny default)(import "system.sb")(allow process-exec*)(allow process-fork)(allow sysctl-read)(allow file-read-metadata)(allow signal (target self) (target children))(allow file-read* ' +
      paths +
      ")(allow file-read* file-write* (subpath " +
      JSON.stringify(work) +
      ")" +
      (options?.project
        ? "(subpath " + JSON.stringify(options.project) + ")"
        : "") +
      ")" +
      net;
    launcher = "/usr/bin/sandbox-exec";
    args = ["-p", profile, ...nodeArgs];
    fs.writeFileSync(
      path.join(
        path.dirname(work),
        options ? `isolation-${options.generation}.sb` : "isolation.sb",
      ),
      profile,
      { mode: 0o600 },
    );
  } else if (process.platform === "linux") {
    launcher = "python3";
    args = [
      path.join(directory, "landlock.py"),
      JSON.stringify(allowed),
      work,
      JSON.stringify(ports),
      ...nodeArgs,
    ];
  } else throw Error("Unsupported target isolation host");
  const log = fs.openSync(
    path.join(
      work,
      options ? `target-${options.generation}.stderr` : "target.stderr",
    ),
    "wx",
    0o600,
  );
  let child;
  try {
    child = spawn(
      exe,
      [
        path.join(directory, "supervisor.mjs"),
        "--run",
        token,
        launcher,
        ...args,
      ],
      {
        detached: true,
        cwd: work,
        env: {
          ...env,
          ...(options?.project
            ? { BENCHMARK_OWNED_PROJECT: options.project }
            : {}),
          PATH: path.dirname(exe) + ":/opt/homebrew/bin:/usr/bin:/bin",
        },
        stdio: ["pipe", "pipe", log, "ipc"],
      },
    );
  } finally {
    fs.closeSync(log);
  }
  const proc = child;
  const replies = readline
    .createInterface({ input: proc.stdout! })
    [Symbol.asyncIterator]();
  let failure: Error | undefined;
  proc.once("error", (e) => {
    failure = e;
  });
  const closed = new Promise<void>((resolve) =>
    proc.once("close", () => resolve()),
  );
  const stopGroup = () => {
    if (proc.connected) proc.send("stop", () => {});
  };
  return {
    token,
    pid: proc.pid,
    async call(command: string, data: unknown = {}, callLimit = timeout) {
      const id = randomUUID();
      let timer: NodeJS.Timeout | undefined;
      const signal = options?.signal;
      let abort: (() => void) | undefined;
      const deadline = new Promise<never>((_, reject) => {
        abort = () => {
          stopGroup();
          reject(Error("Target trajectory deadline: " + command));
        };
        signal?.addEventListener("abort", abort, { once: true });
        timer = options?.progressManaged ? undefined : setTimeout(
          () => {
            stopGroup();
            reject(Error("Target RPC timed out: " + command));
          },
          Math.min(timeout, callLimit),
        );
      });
      try {
        signal?.throwIfAborted();
        requireThat(
          proc.exitCode === null && !proc.stdin!.destroyed,
          "TARGET_EXITED",
        );
        proc.stdin!.write(
          JSON.stringify({ protocol: 1, id, command, data }) + "\n",
        );
        let line = await Promise.race([replies.next(), deadline]);
        while (!line.done && options?.progressManaged && JSON.parse(line.value).progress !== undefined) {
          if(JSON.parse(line.value).progress.waiting)process.stderr.write("WAITING_APPROVAL: Secretary native authorization\n");
          line = await Promise.race([replies.next(), deadline]);
        }
        if (line.done) {
          await Promise.race([closed, deadline]);
          throw Error(
            "TARGET_EXITED " +
              (failure?.message ?? proc.signalCode ?? proc.exitCode) +
              "; see target.stderr",
          );
        }
        const response = JSON.parse(line.value);
        requireThat(
          response.protocol === 1 && response.id === id,
          "INVALID_TARGET_ACK",
        );
        if (response.error) throw Error(response.error);
        return response.result;
      } finally {
        if (abort) signal?.removeEventListener("abort", abort);
        clearTimeout(timer);
      }
    },
    async close() {
      proc.stdin!.end();
      const timer = setTimeout(stopGroup, 3000);
      let watchdog: NodeJS.Timeout | undefined;
      const deadline = new Promise<never>((_, reject) => {
        watchdog = setTimeout(() => {
          proc.stdout!.destroy();
          proc.stdin!.destroy();
          reject(
            new OwnedTargetExitPending(
              "Target supervisor has not confirmed shutdown",
            ),
          );
        }, 8000);
      });
      try {
        await Promise.race([closed, deadline]);
        if (proc.pid) await confirmGroupStopped(proc.pid);
      } finally {
        clearTimeout(watchdog);
        clearTimeout(timer);
      }
    },
  };
}

// Never signal a numeric group ID after the supervisor exits. A new process
// could have claimed that ID. An unconfirmed stop leaves the facility recoverable.
export async function confirmGroupStopped(pgid: number) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      process.kill(-pgid, 0);
    } catch (error: any) {
      if (error.code === "ESRCH") return;
      if (error.code !== "EPERM") throw error;
    }
    await delay(25);
  }
  throw new OwnedTargetExitPending(
    "Target process group has not confirmed exit",
  );
}
