// Detached process-group leader for sandboxed pi --mode rpc processes.
// Preserves the exact target exit code on clean exit, while ensuring SIGKILL of
// the entire process group on controller disconnect or explicit "stop" command.
import { spawn } from "node:child_process";

if (process.argv[2] !== "--run" || !process.send) {
  throw new Error("Missing pi supervisor control channel");
}
const [launcher, ...args] = process.argv.slice(4);

let emergencyStop = false;

function killGroup() {
  emergencyStop = true;
  try {
    process.kill(-process.pid, "SIGKILL");
  } catch {
    process.exit(137);
  }
}

process.on("disconnect", killGroup);
process.on("message", (message) => {
  if (message === "stop") killGroup();
});

const target = spawn(launcher, args, { stdio: "inherit" });

target.once("error", (error) => {
  process.stderr.write(`pi-supervisor: ${String(error)}\n`);
  killGroup();
});

target.once("exit", (code, signal) => {
  if (emergencyStop) {
    process.exit(137);
  }
  const reportedCode = typeof code === "number" ? code : signal === "SIGTERM" ? 143 : 1;
  try {
    process.send({
      type: "target_exit",
      code,
      signal: signal ?? null,
      childPid: target.pid ?? null,
    });
  } catch {
    /* ignore */
  }
  // Reap any stray descendants inside our process group before exiting cleanly.
  setTimeout(() => {
    try {
      process.kill(-process.pid, "SIGKILL");
    } catch {
      /* already empty */
    }
    process.exit(reportedCode);
  }, 50).unref();
  // Allow IPC flush, then exit with exact target exit code.
  setImmediate(() => {
    process.exit(reportedCode);
  });
});
