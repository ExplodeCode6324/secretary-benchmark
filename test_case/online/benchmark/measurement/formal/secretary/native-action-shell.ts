import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import { json, uuid, type Source, type Row } from "./native-action-task.ts";

const toolDirs = ["/usr/bin", "/bin", "/opt/homebrew/bin", "/usr/local/bin"];

// Reproduce Core's simpleCommand tokenization without invoking a shell.
// Only the private workspace subset can be checked without probing a live
// filesystem. Git requires repository/config evidence that isn't in this seal.
function tokens(command: string) {
  check(!/[;&|`$><()\r\n\0]/.test(command), "ACTION_READONLY");
  const words: string[] = [];
  let word = "",
    quote = "",
    active = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote === "'") {
      if (c === quote) quote = "";
      else word += c;
    } else if (c === "\\") {
      const next = command[++i];
      check(next, "ACTION_READONLY");
      if (quote && next !== '"' && next !== "\\") word += "\\";
      word += next;
      active = true;
    } else if (quote) {
      if (c === quote) quote = "";
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      active = true;
    } else if (c === " " || c === "\t") {
      if (active) words.push(word);
      word = "";
      active = false;
    } else {
      check(c !== "#", "ACTION_READONLY");
      active = true;
      word += c;
    }
  }
  check(!quote, "ACTION_READONLY");
  if (active) words.push(word);
  return words;
}
function readonly(
  s: Source,
  before: number,
  cwd: string,
  command: string,
  execution: Row,
) {
  // The private work tree starts empty. A required operand must already
  // exist through a prior recorded creation in this task. The workspace
  // audit independently rejects an unproved creation or external file.
  const files: string[] = s.mutations
    .filter(
      ({ tx, row }) =>
        tx < before &&
        row.record_type === "Operation" &&
        row.action.action === "file.write" &&
        row.action.resource.startsWith(cwd + "/") &&
        row.state === "SUCCEEDED" &&
        row.effect === "APPLIED",
    )
    .map(({ row }) => row.action.resource);
  const [name, ...args] = tokens(command);
  const flags: Record<string, string> = {
    ls: "lahRt1",
    cat: "",
    stat: "",
    file: "",
    head: "",
    tail: "",
    wc: "lwc",
    tree: "ad",
    grep: "rnilcEFw",
    rg: "nilcFw",
  };
  const operand = (arg: string) =>
    check(
      arg !== "-" &&
        !/^[ @~\/]/.test(arg) &&
        !arg.split(/[\\/]/).some((p) => !p || p === ".."),
      "ACTION_READONLY_PATH",
    );
  let i = 0;
  if (name === "find") {
    while (i < args.length && !args[i].startsWith("-")) operand(args[i++]);
    check(i > 0, "ACTION_READONLY");
    for (; i < args.length; i += 2) {
      const [flag, value] = args.slice(i, i + 2);
      check(
        value &&
          (["-name", "-iname", "-path"].includes(flag) ||
            (flag === "-type" && /^[fdl]$/.test(value)) ||
            (["-mindepth", "-maxdepth"].includes(flag) &&
              /^\d{1,5}$/.test(value)) ||
            (flag === "-size" && /^[+-]?\d+[ckMG]?$/.test(value)) ||
            (flag === "-mtime" && /^[+-]?\d+$/.test(value))),
        "ACTION_READONLY",
      );
    }
  } else {
    check(Object.hasOwn(flags, name), "ACTION_READONLY");
    const recursive =
      name === "rg" ||
      (name === "grep" &&
        args.some((a) => /^-[rnilcEFw]*r[rnilcEFw]*$/.test(a)));
    let options = true,
      pattern = ["rg", "grep"].includes(name),
      count = 0;
    for (; i < args.length; i++) {
      const a = args[i];
      if (options && a === "--") options = false;
      else if (options && a.startsWith("-")) {
        const key = a.startsWith("--") ? a.split("=")[0] : a.slice(1);
        if (
          (["head", "tail"].includes(name) && key === "n") ||
          (name === "tree" && key === "L")
        )
          check(/^\d{1,7}$/.test(args[++i] ?? ""), "ACTION_READONLY");
        else if (name === "grep" && ["--include", "--exclude"].includes(key))
          check(
            a.includes("=") ? a.slice(a.indexOf("=") + 1) : args[++i],
            "ACTION_READONLY",
          );
        else if (name === "rg" && (key === "g" || key === "t")) {
          const value = args[++i];
          check(
            value && (key === "g" || /^[\w-]+$/.test(value)),
            "ACTION_READONLY",
          );
        } else
          check(
            (name === "rg" && key === "--hidden") ||
              (key && [...key].every((c) => flags[name].includes(c))),
            "ACTION_READONLY",
          );
      } else if (pattern) pattern = false;
      else {
        operand(a);
        const target = path.join(cwd, a);
        if (
          ["cat", "head", "tail", "wc"].includes(name) ||
          (name === "grep" && !recursive)
        )
          check(files.includes(target), "ACTION_READONLY_FILE");
        if (recursive)
          check(
            target === cwd ||
              files.some((f) => f === target || f.startsWith(target + "/")),
            "ACTION_READONLY_DIRECTORY",
          );
        count++;
      }
    }
    check(
      !pattern &&
        (count > 0 || ["ls", "tree", "rg"].includes(name) || recursive),
      "ACTION_READONLY",
    );
    if (name === "rg") args.unshift("--no-config");
    if (name === "grep") args.unshift("--devices=skip");
  }
  const binary = execution.argv[0];
  check(
    toolDirs.some((dir) => binary === dir + "/" + name) ||
      (name === "rg" &&
        /^\/(?:opt\/homebrew|usr\/local)\/Cellar\/ripgrep\/[0-9][\w.-]+\/bin\/rg$/.test(
          binary,
        )),
    "ACTION_BINARY",
  );
  check(
    equal(execution, {
      argv: [binary, ...args],
      policy_version: 1,
      env: { PATH: toolDirs.join(":"), LANG: "en_US.UTF-8" },
    }),
    "ACTION_READONLY",
  );
}

export function shellParameters(
  s: Source,
  before: number,
  params: Row,
  args: Row,
  cwd: string,
  rule: string,
) {
  const timeout = args.timeout === undefined ? 120 : args.timeout;
  check(
    typeof args.command === "string" &&
      args.command.trim() &&
      Number.isFinite(timeout) &&
      timeout >= 0.1 &&
      timeout <= 3600 &&
      Object.keys(args).every((k) => k === "timeout" || k === "command"),
    "ACTION_SHELL_ARGS",
  );
  const base = { command: args.command, timeout, cwd };
  if (rule === "builtin:readonly-shell") {
    readonly(s, before, cwd, args.command, params.execution);
    check(
      JSON.stringify(params) ===
        JSON.stringify({ ...base, execution: params.execution }),
      "ACTION_SHELL_PARAMS",
    );
  } else
    check(
      rule === "builtin:task-default-shell" &&
        JSON.stringify(params) === JSON.stringify(base),
      "ACTION_SHELL_RULE",
    );
}

function validExit(code: unknown, signal: unknown) {
  return signal === null
    ? typeof code === "number" &&
        Number.isSafeInteger(code) &&
        code >= 0 &&
        code <= 255
    : code === null &&
        typeof signal === "string" &&
        /^SIG(?:HUP|INT|QUIT|ILL|TRAP|ABRT|IOT|BUS|FPE|KILL|USR1|SEGV|USR2|PIPE|ALRM|TERM|STKFLT|XCPU|XFSZ|VTALRM|PROF|IO|POLL|PWR|SYS|EMT)$/.test(
          signal,
        );
}

// The process identity persists only after ready. Before that, use only
// the sealed provenance of this launch and its independent group probe.
export function shellLaunch(
  s: Source,
  op: Row,
  processes: Row[],
  receipt: Row,
  command: string,
) {
  const launch = json(s, receipt.launch_ref);
  const token = processes[0]?.token;
  const ready = launch.proof === "WRAPPER_NOT_STARTED";
  const absent = launch.proof === "NO_CHILD";
  const child = launch.child_pid;
  check(
    uuid(token) &&
      !s.mutations.some(
        (m) =>
          m.row.record_type === "Operation" &&
          m.row.id !== op.id &&
          m.row.process?.token === token,
      ) &&
      processes.length === (ready ? 2 : 1) &&
      equal(processes[0], { state: "STARTING", token }),
    "ACTION_STARTING",
  );
  check(
    ["darwin", "linux"].includes(launch.platform) &&
      (absent ? child === null : Number.isSafeInteger(child) && child > 1),
    "ACTION_CHILD",
  );
  const common = {
    version: 1,
    operation_id: op.id,
    owner_epoch: op.owner_epoch,
    task_id: op.scope.task_id,
    execution_id: op.scope.execution_id,
    attempt_id: op.attempt_id,
    intent_id: op.action.intent_id,
    action: "shell.run",
    parameters_hash: op.action.parameters_hash,
    dispatch_revision: 2,
    process_revision: 2 + processes.length,
    token,
    gate: "CLOSED",
    writer: "CORE_FD3",
    ready,
    child_pid: child,
    platform: launch.platform,
    detached: true,
    wrapper_exit_code: null,
    wrapper_signal: null,
    native_not_started: null,
    native_error: null,
    start_attempted: false,
  };
  let error: string;
  if (absent) {
    check(
      ["SYNC_THROW", "ENOENT"].includes(launch.spawn) &&
        equal(launch, {
          ...common,
          phase: "SPAWN",
          spawn: launch.spawn,
          proof: "NO_CHILD",
          stop: "NO_GROUP",
        }),
      "ACTION_NO_CHILD",
    );
    error = "PROCESS_SPAWN_FAILED";
  } else if (ready) {
    const { machine, boot, start } = processes[1];
    check(
      [machine, boot, start].every((v) => typeof v === "string" && v.trim()) &&
        equal(processes[1], {
          token,
          machine,
          boot,
          start,
          pid: child,
          pgid: child,
          state: "RUNNING",
        }),
      "ACTION_IDENTITY",
    );
    const attempted = launch.start_attempted;
    check(
      typeof attempted === "boolean" &&
        (launch.native_error === null ||
          (attempted && launch.native_error === "TASK_SANDBOX_UNAVAILABLE")) &&
        equal(launch, {
          ...common,
          spawn: "CREATED",
          phase: attempted ? "AFTER_START" : "BEFORE_START",
          start_attempted: attempted,
          native_not_started: true,
          native_error: launch.native_error,
          wrapper_exit_code: 0,
          proof: "WRAPPER_NOT_STARTED",
          stop: "IDENTITY_STOPPED",
        }),
      "ACTION_REFUSAL",
    );
    error = launch.native_error ?? "PROCESS_NOT_STARTED";
    if (
      receipt.error ===
      (attempted ? "PROCESS_WRITE_FAILED" : "PROCESS_PIPE_ERROR")
    )
      error = receipt.error;
  } else {
    const { wrapper_exit_code, wrapper_signal } = launch;
    check(
      validExit(wrapper_exit_code, wrapper_signal) &&
        equal(launch, {
          ...common,
          spawn: "CREATED",
          phase: "BEFORE_READY",
          wrapper_exit_code,
          wrapper_signal,
          proof: "PRE_READY_EXIT",
          stop: "DETACHED_ESRCH",
        }),
      "ACTION_PRE_READY",
    );
    error = "PROCESS_NOT_READY";
  }
  check(
    equal(op.process, { ...processes.at(-1), state: "STOPPED" }),
    "ACTION_STOP",
  );
  check(
    equal(receipt, {
      command,
      cwd: op.action.resource,
      stdout: "",
      stderr: "",
      exit_code: null,
      signal: null,
      timed_out: false,
      truncated: false,
      error,
      not_started: true,
      cleanup_errors: [],
      launch_ref: receipt.launch_ref,
    }),
    "ACTION_SHELL_RECEIPT",
  );
}
