import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  inventory,
  read,
  repository,
  requireThat as check,
  sha,
  type FileEntry,
} from "../../../io.ts";
import type { RetryTiming } from "../../v3/secretary/retry-timing.ts";

const program = new URL("./inventory-worker.ts", import.meta.url);
const files = [
  fileURLToPath(program),
  path.join(repository, "test_case/online/benchmark/io.ts"),
];
const pin = () => files.map((file) => sha(read(file))).join("");
const loaded = pin();

export function dependencies() {
  return inventory(path.join(repository, "node_modules"), new Set([".bin"]));
}

type Receipt = {
  nonce: string;
  list: FileEntry[];
  checksum: string;
  begin: number;
  end: number;
  posting: number;
};

// inventory() sorts each directory independently and emits the entire subtree
// before the next sibling. A flat lexical comparison of paths is insufficient.
export function validateList(list: FileEntry[], checksum: string) {
  check(Array.isArray(list) && list.length > 0, "FORMAL_INVENTORY_EMPTY");
  const stack: string[] = [];
  const previous = new Map<string, string>();
  for (const entry of list) {
    check(
      entry &&
        Object.keys(entry).sort().join() === "bytes,kind,mode,path,sha256" &&
        typeof entry.path === "string" &&
        entry.path &&
        !entry.path.includes("\0") &&
        Number.isSafeInteger(entry.mode) &&
        entry.mode >= 0 &&
        entry.mode <= 0o777 &&
        (entry.kind === "directory"
          ? entry.sha256 === "" && entry.bytes === 0
          : entry.kind === "file" &&
            Number.isSafeInteger(entry.bytes) &&
            entry.bytes >= 0 &&
            typeof entry.sha256 === "string" &&
            /^[0-9a-f]{64}$/.test(entry.sha256)),
      "FORMAL_INVENTORY_ENTRY",
    );
    const parts = entry.path.split(path.sep);
    const name = parts.pop()!;
    check(
      name &&
        name !== "." &&
        name !== ".." &&
        !(name === ".bin" && !parts.length) &&
        parts.length <= stack.length &&
        parts.every((part, i) => part === stack[i]),
      "FORMAL_INVENTORY_PATH",
    );
    stack.length = parts.length;
    const dir = parts.join(path.sep);
    check((previous.get(dir) ?? "") < name, "FORMAL_INVENTORY_ORDER");
    previous.set(dir, name);
    if (entry.kind === "directory") stack.push(name);
  }
  check(sha(JSON.stringify(list)) === checksum, "FORMAL_INVENTORY_CHECKSUM");
}

// Complete the independent parent reads synchronously, then join the single
// return and actual exit. Never reject before the thread has been reaped.
export async function parallelInventory<T>(
  main: () => T,
  signal: AbortSignal,
  trace: RetryTiming,
) {
  signal.throwIfAborted();
  check(loaded === pin(), "FORMAL_INVENTORY_SOURCE");
  const nonce = randomUUID();
  const start = performance.now();
  const worker = trace.time(
    "launch",
    () =>
      new Worker(program, {
        workerData: nonce,
        env: {},
        argv: [],
        execArgv: ["--experimental-transform-types", "--no-warnings"],
        stdout: true,
        stderr: true,
      }),
  );
  let fault: unknown;
  let failed = false;
  let response: Receipt | undefined;
  let received = 0;
  let exited = 0;
  const stop = (reason: unknown) => {
    if (failed) return;
    failed = true;
    fault = reason;
    void worker.terminate();
  };
  const reject = (code: string) => stop(Error("FORMAL_INVENTORY_" + code));
  const abort = () => reject("ABORTED");
  const timeout = Math.min(5000, Math.max(0, trace.deadline - Date.now()));
  const timer = setTimeout(() => reject("TIMEOUT"), timeout);
  const closed = new Promise<number>((resolve) =>
    worker.once("exit", (code) => {
      exited = performance.now();
      trace.reaped = Number(worker.threadId === -1);
      resolve(code);
    }),
  );
  signal.addEventListener("abort", abort, { once: true });
  worker.on("messageerror", () => reject("MESSAGE"));
  worker.on("error", () => reject("ERROR"));
  worker.stdout.on("data", () => reject("OUTPUT"));
  worker.stderr.on("data", () => reject("OUTPUT"));
  worker.on("message", (message: Receipt) => {
    if (response) return reject("DUPLICATE");
    if (message?.nonce !== nonce) return reject("NONCE");
    received = performance.now();
    response = message;
  });
  let other!: T;
  try {
    other = main();
  } catch (error) {
    stop(error);
  }
  const code = await closed;
  clearTimeout(timer);
  signal.removeEventListener("abort", abort);
  check(trace.reaped, "FORMAL_INVENTORY_REAP");
  if (failed) throw fault;
  signal.throwIfAborted();
  check(code === 0, "FORMAL_INVENTORY_EXIT");
  check(exited - start <= timeout, "FORMAL_INVENTORY_TIMEOUT");
  return trace.time("validation", () => {
    check(
      response &&
        Object.keys(response).sort().join() ===
          "begin,checksum,end,list,nonce,posting",
      "FORMAL_INVENTORY_MISSING",
    );
    const { begin, end, posting, list, checksum } = response;
    check(
      [begin, end, posting].every(Number.isFinite) &&
        start <= begin &&
        begin <= end &&
        end <= posting &&
        posting <= received &&
        received <= exited,
      "FORMAL_INVENTORY_TIMING",
    );
    check(loaded === pin(), "FORMAL_INVENTORY_SOURCE");
    validateList(list, checksum);
    trace.thread = {
      startupMs: begin - start,
      readMs: end - begin,
      checksumMs: posting - end,
      deliveryMs: received - posting,
      exitMs: exited - received,
      entries: list.length,
    };
    return { other, list };
  });
}
