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
  const diagnostic = argv[0] === "diagnostic";
  const [command, ...args] = diagnostic ? argv.slice(1) : argv;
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
  const batch = opts["--run"];
  if (diagnostic) {
    const { diagnosticWindow, diagnosticWindowStatus, checkedWindow, digest } =
      await import("./diagnostic-window.ts");
    const { readInput, runDiagnostic, diagnosticStatus } =
      await import("./diagnostic-campaign.ts");
    const { exists } = await import("./work.ts");
    if (
      command === "window" ||
      command === "preflight" ||
      command === "prepare" ||
      command === "transfer"
    ) {
      fields(opts, ["--config"]);
      const file = path.resolve(opts["--config"]);
      return command === "window"
        ? diagnosticWindow({ file })
        : runDiagnostic(command, file);
    }
    if (command === "window-report") {
      fields(opts, ["--run", "--sha256"]);
      disabled();
      digest(opts["--sha256"]);
      return lease(
        area,
        async () => checkedWindow({ batch, digest: opts["--sha256"] }).result,
      );
    }
    if (
      command === "status" ||
      command === "stop" ||
      command === "run" ||
      command === "resume"
    ) {
      const window = exists(folder(batch), "diagnostic-window");
      fields(opts, [
        "--run",
        ...(command === "resume" && !window && "--ack" in opts
          ? ["--ack"]
          : []),
      ]);
      if (command === "status" || command === "stop")
        return window
          ? diagnosticWindowStatus(batch, command === "stop")
          : diagnosticStatus(batch, command === "stop");
      if (window) {
        check(command === "resume", "DIAGNOSTIC_PHASE");
        return diagnosticWindow({ batch });
      }
      if (opts["--ack"]) digest(opts["--ack"]);
      return runDiagnostic(command, batch, opts["--ack"]);
    }
    check(
      ["grade", "reader-check", "export", "report"].includes(command),
      "DIAGNOSTIC_COMMAND",
    );
    if (command === "reader-check") {
      fields(opts, ["--config"]);
      disabled();
      const input = readInput(path.resolve(opts["--config"]));
      check(
        input.purpose === "diagnostic-preflight" && input.judge,
        "DIAGNOSTIC_READER",
      );
    }
  }
  if (command === "variants") {
    fields(opts, []);
    disabled();
    const { freezeChoices } = await import("./choices.ts");
    const { formalDigest } = await import("../contract.ts");
    return lease(area, async () => {
      const { inspectInstalledBuild } =
        await import("../../../prokbot/variant.ts");
      const { settingsForBuild } = await import("../prokbot/settings.ts");
      const { selected } = await import("./core.ts");
      const choices = freezeChoices((variant) =>
        settingsForBuild(inspectInstalledBuild(variant), selected.window),
      );
      return {
        status: "PREFROZEN",
        digest: choices.digest,
        original: formalDigest(choices.original),
        revised: formalDigest(choices["native-budget-v1"]),
        rule: formalDigest(choices.rule),
      };
    });
  }
  if (command === "window" || command === "stock") {
    fields(opts, ["--config"]);
    return runWindow({
      file: path.resolve(opts["--config"]),
      stockOnly: command === "stock",
    });
  }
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
    return grade(batch, phase, opts["--resume-grade"], diagnostic);
  }
  if (command === "export") {
    fields(opts, ["--run", "--out", ...("--grade" in opts ? ["--grade"] : [])]);
    const { exportBatch } = await import("./bundle.ts");
    return exportBatch(
      batch,
      path.resolve(opts["--out"]),
      opts["--grade"],
      diagnostic,
    );
  }
  if (command === "report") {
    fields(opts, ["--bundle", "--sha256"]);
    const { bundleReport } = await import("./bundle.ts");
    return bundleReport(
      path.resolve(opts["--bundle"]),
      opts["--sha256"],
      diagnostic,
    );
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
