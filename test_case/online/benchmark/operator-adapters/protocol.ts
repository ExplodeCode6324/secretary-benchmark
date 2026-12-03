import fs from "node:fs";
import readline from "node:readline";

export function need(test: unknown, reason: string): asserts test {
  if (!test) throw Error(reason);
}

export function canaries(control: string, denied: string[]) {
  need(fs.readFileSync("control", "utf8") === control && denied.length > 0,
    "NATIVE_POSITIVE_CANARY_FAILED");
  for (const name of denied) {
    try { fs.readFileSync(name); }
    catch (error) {
      if (["EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) continue;
      throw error;
    }
    throw Error("NATIVE_DENIAL_CANARY_READABLE");
  }
  return denied.length;
}

export function serveNative(target: string, handle: (command: string, data: any) => Promise<unknown>, cleanup: () => Promise<unknown>) {
  const commands = ["start", "deliver", "observe", "drain", "boundary", "export", "stop"];
  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  void (async () => {
    try {
      for await (const line of lines) {
        let id: string | null = null;
        try {
          const request = JSON.parse(line);
          id = request.id;
          need(request.protocol === 1 && typeof id === "string", "TARGET_PROTOCOL_VERSION");
          const result = request.command === "capabilities"
            ? { target, protocol: 1, targetContract: 2, commands }
            : (need(commands.includes(request.command), "TARGET_UNSUPPORTED_COMMAND"), await handle(request.command, request.data));
          process.stdout.write(JSON.stringify({ protocol: 1, id, result }) + "\n");
          if (request.command === "stop") break;
        } catch (error) {
          process.stdout.write(JSON.stringify({ protocol: 1, id, error: String((error as Error).message).slice(0, 480) }) + "\n");
        }
      }
    } finally {
      lines.close();
      await cleanup();
    }
  })().catch((error) => { process.stderr.write(String(error) + "\n"); process.exitCode = 1; });
}
