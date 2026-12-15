import type { RetryTiming } from "./retry-timing.ts";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { noLinks, repository, requireThat } from "../../../io.ts";
import { confirmGroupStopped } from "../../../operator/sandbox.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
export async function portNumber() {
  const socket = net.createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address() as net.AddressInfo;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

// operator/sandbox.ts is outbound-only. Retain its detached supervisor, no host
// environment and narrow mounts. Permit exactly one additional local listen port.
export function launch(
  home: string,
  generation: number,
  port: number,
  outbound: number[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  noLinks(home);
  const exe = fs.realpathSync(process.execPath);
  const operator = path.join(repository, "test_case/online/benchmark/operator");
  const program = path.join(here, "worker.ts");
  const mounts = [
    program,
    path.join(here, "environment.ts"),
    path.join(here, "native.ts"),
    path.join(here, "native-schedule.ts"),
    exe,
    "/usr/bin",
    "/bin",
    "/usr/lib",
    "/usr/share",
    "/lib",
    "/lib64",
    "/usr/lib64",
    "/dev/null",
    "/dev/zero",
    "/dev/urandom",
    "/dev/random",
    "/etc/localtime",
    path.join(repository, "package.json"),
    path.join(repository, "node_modules"),
    path.join(
      repository,
      "test_case/online/benchmark/measurement/native-state.ts",
    ),
    ...[
      "src/pi_secretary/src",
      "src/pi_resource/packages",
      "src/schema",
      "src/contracts",
      "src/state_machine",
      "package.json",
      "docs/api/v1/schema.json",
    ].map((p) => path.join(repository, "sut/secretary-v3", p)),
  ];
  for (const file of mounts) if (file.startsWith(repository)) noLinks(file);
  let args: string[];
  if (process.platform === "darwin") {
    mounts.push(
      "/System",
      "/Library/Apple",
      "/private/etc/localtime",
      "/usr/sbin",
      "/opt/homebrew/Cellar",
      "/opt/homebrew/opt",
      "/opt/homebrew/lib",
    );
    const profile = [
      '(version 1)(deny default)(import "system.sb")',
      "(allow process-exec*)(allow process-fork)(allow sysctl-read)(allow file-read-metadata)(allow signal (target self) (target children))",
      "(allow file-read* " +
        mounts.map((p) => "(subpath " + JSON.stringify(p) + ")").join(" ") +
        ")",
      "(allow file-read* file-write* (subpath " + JSON.stringify(home) + "))",
      ...outbound.map(
        (p) => '(allow network-outbound (remote tcp "localhost:' + p + '"))',
      ),
      '(allow network-bind network-inbound (local tcp "localhost:' +
        port +
        '"))',
    ].join("\n");
    args = ["/usr/bin/sandbox-exec", "-p", profile];
  } else {
    requireThat(process.platform === "linux", "S_UNSUPPORTED_OS");
    args = [
      "python3",
      "-I",
      path.join(here, "landlock.py"),
      JSON.stringify(mounts),
      home,
      JSON.stringify(outbound),
      String(port),
    ];
  }
  const err = fs.openSync(
    path.join(path.dirname(home), "target-" + generation + ".stderr"),
    "wx",
    0o600,
  );
  const run = () => {
    try {
      return spawn(
        exe,
        [
          path.join(operator, "supervisor.mjs"),
          "--run",
          randomUUID(),
          ...args,
          exe,
          "--import",
          path.join(repository, "node_modules/tsx/dist/loader.mjs"),
          program,
        ],
        {
          detached: true,
          cwd: home,
          env: {
            HOME: home,
            TMPDIR: home,
            PATH: path.dirname(exe) + ":/opt/homebrew/bin:/usr/bin:/bin",
            TSX_DISABLE_CACHE: "1",
            NODE_NO_WARNINGS: "1",
            LANG: "C",
            OPENSSL_CONF: "/dev/null",
          },
          stdio: ["pipe", "pipe", err, "ipc"],
        },
      );
    } finally {
      fs.closeSync(err);
    }
  };
  const child = run();
  const lines = readline
    .createInterface({ input: child.stdout! })
    [Symbol.asyncIterator]();
  const closed = new Promise<void>((resolve) =>
    child.once("close", () => resolve()),
  );
  let failed = false;
  child.on("error", () => {
    failed = true;
  });
  child.stdin!.on("error", () => {
    failed = true;
  });
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    if (child.connected) child.send("stop", () => {});
  };
  async function call(
    command: string,
    data: unknown,
    limit: AbortSignal,
    timing?: RetryTiming,
  ) {
    const deadline = AbortSignal.any([signal, limit]);
    deadline.throwIfAborted();
    let abort: () => void;
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => {
        interrupt();
        reject(deadline.reason);
      };
      deadline.addEventListener("abort", abort, { once: true });
    });
    try {
      requireThat(
        !interrupted &&
          !failed &&
          child.exitCode === null &&
          !child.stdin!.destroyed,
        "S_WORKER_STOPPED",
      );
      const id = randomUUID();
      const lineOut = JSON.stringify({ id, command, data }) + "\n";
      if (timing) timing.commandAt = Date.now();
      child.stdin!.write(lineOut);
      const line = await Promise.race([lines.next(), cancelled]);
      deadline.throwIfAborted();
      requireThat(!line.done, "S_WORKER_EXIT");
      const result = JSON.parse(line.value);
      requireThat(result.id === id, "S_WORKER_PROTOCOL");
      timing?.receive(result.timing);
      requireThat(!result.failure, "S_WORKER_" + command + "_FAILED");
      return result.data;
    } finally {
      deadline.removeEventListener("abort", abort!);
    }
  }
  return {
    call,
    pid: child.pid,
    get running() {
      return (
        !interrupted &&
        !failed &&
        child.connected &&
        child.exitCode === null &&
        child.signalCode === null &&
        !child.stdin!.destroyed
      );
    },
    get interrupted() {
      return interrupted || signal.aborted;
    },
    async close() {
      child.stdin!.end();
      const timer = setTimeout(interrupt, 3000);
      try {
        await Promise.race([
          closed,
          once(AbortSignal.timeout(9000), "abort").then(() => {
            throw Error("S_STOP_UNCONFIRMED");
          }),
        ]);
        if (child.pid) await confirmGroupStopped(child.pid);
        return { forced: interrupted };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
