import path from "node:path";
import {
  deploymentGuard,
  lease,
  repository,
  requireThat as check,
} from "../../../io.ts";
import { area, disabled, fields, safe, folder } from "./store.ts";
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
  if (command === "reader-check") {
    fields(opts, ["--config"]);
    const { discover } = await import("./reader.ts");
    return discover(path.resolve(opts["--config"]));
  }
  if (command === "preflight" || command === "prepare") {
    fields(opts, ["--config"]);
    const { campaign } = await import("./campaign.ts");
    return campaign(command, path.resolve(opts["--config"]));
  }
  if (command === "grade") {
    fields(opts, [
      "--run",
      ...["--phase", "--resume-grade", "--regrades"].filter((k) => k in opts),
    ]);
    const { grade, phases } = await import("./judge.ts");
    check(
      opts["--phase"] !== "regrade" &&
        (!opts["--regrades"] ||
          (opts["--regrades"] === "eligible" && !opts["--phase"])),
      "FORMAL_GRADE_MODE",
    );
    const phase = (
      opts["--regrades"] ? "regrade" : (opts["--phase"] ?? "grade")
    ) as (typeof phases)[number];
    return grade(batch, phase, opts["--resume-grade"]);
  }
  if (command === "export") {
    fields(opts, ["--run", "--out", ...("--grade" in opts ? ["--grade"] : [])]);
    const { exportBatch } = await import("./bundle.ts");
    return exportBatch(batch, path.resolve(opts["--out"]), opts["--grade"]);
  }
  if (command === "report") {
    fields(opts, ["--bundle", "--sha256"]);
    const { bundleReport } = await import("./bundle.ts");
    return bundleReport(path.resolve(opts["--bundle"]), opts["--sha256"]);
  }
  fields(opts, ["--run"]);
  const { exists } = await import("./work.ts");
  if (exists(folder(batch), "campaign")) {
    const { campaign, campaignStatus } = await import("./campaign.ts");
    if (command === "status" || command === "stop")
      return campaignStatus(batch, command === "stop");
    if (command === "run" || command === "resume")
      return campaign(command, batch);
    throw Error("FORMAL_HOST_COMMAND");
  }
  if (command === "status" || command === "stop")
    return windowStatus(batch, command === "stop");
  if (command === "resume") return runWindow({ resume: batch });
  throw Error("FORMAL_HOST_COMMAND");
}
export { safe };
