import path from "node:path";
import {
  deploymentGuard,
  lease,
  repository,
  requireThat as check,
} from "../../../io.ts";
import { area, disabled, fields, safe } from "./store.ts";
import { runWindow, windowStatus, readWindow } from "./window.ts";

export async function formalCommand(argv: string[]) {
  process.umask(0o077);
  deploymentGuard(repository);
  check(
    process.cwd() === repository &&
      (!process.env.PWD || process.env.PWD === repository),
    "FORMAL_HOST_CWD",
  );
  const [command, ...args] = argv;
  const opts: Record<string, string> = Object.create(null);
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i],
      value = args[i + 1];
    check(
      /^--[a-z][a-z0-9-]*$/.test(key) &&
        value &&
        !value.startsWith("--") &&
        !Object.hasOwn(opts, key),
      "FORMAL_HOST_ARGS",
    );
    opts[key] = value;
  }
  if (command === "window" || command === "stock") {
    fields(opts, ["--config"]);
    return runWindow({
      file: path.resolve(opts["--config"]),
      stockOnly: command === "stock",
    });
  }
  const batch = opts["--run"];
  if (command === "window-report") {
    fields(opts, ["--run", "--sha256"]);
    check(/^[a-f0-9]{64}$/.test(opts["--sha256"]), "FORMAL_HOST_DIGEST");
    disabled();
    return lease(area, async () => readWindow(batch, opts["--sha256"]));
  }
  fields(opts, ["--run"]);
  if (command === "status" || command === "stop")
    return windowStatus(batch, command === "stop");
  if (command === "resume") return runWindow({ resume: batch });
  throw Error("FORMAL_HOST_COMMAND");
}
export { safe };
