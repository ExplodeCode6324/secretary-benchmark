import { spawn, execFileSync } from "node:child_process";
import { requireThat } from "../io.ts";
import type { ProkBotExecutorConfig } from "../prokbot/guest.ts";

export function isolatedLima(executor: ProkBotExecutorConfig) {
  requireThat(executor.mode === "lima" && executor.limaInstance && executor.limaHome,
    "Comparison ProkBot requires an explicitly scoped dedicated Lima VM");
  const raw = execFileSync(executor.limactlPath ?? "limactl", ["list", executor.limaInstance!, "--json"], {
    env: { ...process.env, LIMA_HOME: executor.limaHome }, encoding: "utf8", timeout: 15_000,
  });
  const vm = JSON.parse(raw);
  const c = vm.config;
  requireThat(vm.name === executor.limaInstance && vm.status === "Running" && vm.sshAddress === "127.0.0.1" &&
    typeof vm.sshConfigFile === "string" && Number.isSafeInteger(vm.sshLocalPort) &&
    (!c.mounts || c.mounts.length === 0) && (!c.networks || c.networks.length === 0) &&
    !c.ssh.forwardAgent && !c.ssh.forwardX11 && Array.isArray(c.portForwards) && c.portForwards.length === 1 &&
    c.portForwards[0].ignore === true && String(c.portForwards[0].guestPortRange) === "1,65535" && c.portForwards[0].proto === "any",
    "ProkBot Lima must be running with no host mounts, additional networks, SSH agent or automatic forwarding");
  return { name: vm.name as string, arch: vm.arch as string, version: vm.limaVersion as string, port: vm.sshLocalPort as number,
    sshConfig: vm.sshConfigFile as string, imageDigests: c.images.map((i: any) => i.digest ?? null) as (string | null)[] };
}

// No master-socket control commands or shared forwards. Parent death closes the
// stdin pipe; the remote read returns, ending SSH and the owned listener. The
// guest command also has an independent absolute deadline.
export async function reverseBroker(vm: ReturnType<typeof isolatedLima>, brokerPort: number, signal: AbortSignal, progressManaged = false) {
  signal.throwIfAborted();
  const args = ["-F", vm.sshConfig, "-T", "-a", "-x", "-o", "BatchMode=yes", "-o", "ControlPath=none", "-o", "ControlMaster=no",
    "-o", "ExitOnForwardFailure=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=10", "-o", "ServerAliveCountMax=2",
    "-o", "HostName=127.0.0.1", "-p", String(vm.port), "-R", `127.0.0.1:0:127.0.0.1:${brokerPort}`,
    `lima-${vm.name}`, progressManaged ? "sh -c 'IFS= read -r line'" : "timeout 5400 sh -c 'IFS= read -r line'" ];
  const proc = spawn("/usr/bin/ssh", args, {
    env: { PATH: "/usr/bin:/bin", HOME: process.env.HOME, LANG: "C" }, stdio: ["pipe", "ignore", "pipe"],
  });
  proc.stdin!.on("error", () => {});
  const closed = new Promise<void>((resolve) => proc.once("close", () => resolve()));
  let stderr = "";
  const close = async () => {
    proc.stdin!.end();
    const timer = setTimeout(() => proc.kill("SIGKILL"), 2500);
    try { await closed; } finally { clearTimeout(timer); signal.removeEventListener("abort", abort); }
  };
  const abort = () => { void close(); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const guestPort = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("PROKBOT_REVERSE_TUNNEL_TIMEOUT")), 15_000);
      const settle = (error: Error | null, port = 0) => {
        clearTimeout(timer);
        if (error) reject(error); else resolve(port);
      };
      proc.once("error", (error) => settle(error));
      proc.once("close", () => settle(Error("PROKBOT_REVERSE_TUNNEL_EXITED: " + stderr.trim().slice(-400))));
      proc.stderr!.on("data", (data) => {
        stderr = (stderr + data.toString()).slice(-4096);
        const hit = /Allocated port (\d+) for remote forward to 127\.0\.0\.1:([0-9]+)/.exec(stderr);
        if (hit && Number(hit[2]) === brokerPort) settle(null, Number(hit[1]));
      });
    });
    signal.throwIfAborted();
    requireThat(guestPort > 0 && guestPort <= 65535, "Invalid allocated reverse tunnel port");
    return { guestPort, alive: () => proc.exitCode === null && proc.signalCode === null, close };
  } catch (error) { await close(); throw error; }
}
