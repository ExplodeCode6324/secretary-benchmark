import path from "node:path";
import { requireThat, writeJSON } from "../io.ts";
import { resolveProkBotExecutor, type ProkBotTransportMode } from "./guest.ts";
import {
  inspectProkBotEnvironment,
  prepareProkBotRuntime,
  verifyProkBotRuntime,
} from "./install.ts";
import {
  cleanupProkBotProject,
  inspectProkBotResources,
  runProkBotNativeSmoke,
} from "./runtime.ts";
import {
  runProkBotFullAcceptance,
  type ProkBotAcceptanceSuite,
} from "./acceptance.ts";

function parseOptions(args: string[]): Record<string, string | boolean> {
  const opts: Record<string, string | boolean> = {};
  const boolFlags = new Set([
    "--force",
    "--offline",
    "--skip-emulation-probe",
    "--keep-orphan-volumes",
  ]);
  const valueFlags = new Set([
    "--transport",
    "--config",
    "--guest-wrapper",
    "--lima-instance",
    "--lima-home",
    "--limactl",
    "--cache-dir",
    "--project",
    "--owner",
    "--runs-root",
    "--smoke-token",
    "--prefix",
    "--suite",
    "--output",
  ]);
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (boolFlags.has(key)) {
      opts[key] = true;
      continue;
    }
    requireThat(
      valueFlags.has(key) && typeof args[i + 1] === "string" && args[i + 1].length > 0,
      `INVALID_PROKBOT_CLI_OPTION: ${key}`,
    );
    opts[key] = args[++i];
  }
  return opts;
}

export async function runProkBotRuntimeCli(argv: string[]) {
  const [command, ...rest] = argv;
  const opts = parseOptions(rest);

  const executor = resolveProkBotExecutor({
    mode: typeof opts["--transport"] === "string" ? (opts["--transport"] as ProkBotTransportMode) : undefined,
    configPath: typeof opts["--config"] === "string" ? opts["--config"] : undefined,
    guestWrapperPath: typeof opts["--guest-wrapper"] === "string" ? opts["--guest-wrapper"] : undefined,
    limaInstance: typeof opts["--lima-instance"] === "string" ? opts["--lima-instance"] : undefined,
    limaHome: typeof opts["--lima-home"] === "string" ? opts["--lima-home"] : undefined,
    limactlPath: typeof opts["--limactl"] === "string" ? opts["--limactl"] : undefined,
    cacheDir: typeof opts["--cache-dir"] === "string" ? opts["--cache-dir"] : undefined,
  });

  let result: unknown;

  if (command === "prepare") {
    const res = prepareProkBotRuntime(executor, {
      cacheDir: executor.cacheDir,
      force: opts["--force"] === true,
      offline: opts["--offline"] === true,
    });
    result = {
      command: "prepare",
      status: res.status,
      verification: res.verification,
    };
  } else if (command === "verify") {
    const verification = verifyProkBotRuntime(executor, {
      cacheDir: executor.cacheDir,
      skipEmulationProbe: opts["--skip-emulation-probe"] === true,
    });
    result = {
      command: "verify",
      valid: true,
      verification,
    };
  } else if (command === "status") {
    const env = inspectProkBotEnvironment(executor, {
      cacheDir: executor.cacheDir,
      skipEmulationProbe: opts["--skip-emulation-probe"] === true,
    });
    try {
      const verification = verifyProkBotRuntime(executor, {
        cacheDir: executor.cacheDir,
        skipEmulationProbe: opts["--skip-emulation-probe"] === true,
      });
      result = {
        command: "status",
        installed: true,
        valid: true,
        transport: executor.mode,
        verification,
      };
    } catch (error: any) {
      result = {
        command: "status",
        installed: Boolean(env.hostImage || env.boxImage || env.repoHead),
        valid: false,
        transport: executor.mode,
        error: error instanceof Error ? error.message : String(error),
        disk: env.disk,
        docker: env.docker,
      };
    }
  } else if (command === "smoke") {
    result = await runProkBotNativeSmoke(executor, {
      project: typeof opts["--project"] === "string" ? opts["--project"] : undefined,
      smokeToken: typeof opts["--smoke-token"] === "string" ? opts["--smoke-token"] : undefined,
    });
  } else if (command === "acceptance") {
    const suiteRaw = typeof opts["--suite"] === "string" ? opts["--suite"] : "all";
    requireThat(
      suiteRaw === "all" || suiteRaw === "core" || suiteRaw === "ownership",
      `INVALID_ACCEPTANCE_SUITE: expected all|core|ownership, got ${suiteRaw}`,
    );
    result = await runProkBotFullAcceptance(executor, {
      suite: suiteRaw as ProkBotAcceptanceSuite,
    });
  } else if (command === "inventory") {
    result = {
      command: "inventory",
      ...inspectProkBotResources(executor, {
        project: typeof opts["--project"] === "string" ? opts["--project"] : undefined,
        projectPrefix: typeof opts["--prefix"] === "string" ? opts["--prefix"] : undefined,
        runsRoot: typeof opts["--runs-root"] === "string" ? opts["--runs-root"] : undefined,
      }),
    };
  } else if (command === "cleanup") {
    requireThat(
      typeof opts["--project"] === "string" && typeof opts["--owner"] === "string",
      "PROKBOT_CLEANUP_EXACT_OWNERSHIP_REQUIRED: cleanup requires both --project <PROJECT> and --owner <OWNER_TOKEN> (use 'inventory' for read-only inspection)",
    );
    result = {
      command: "cleanup",
      ...cleanupProkBotProject(executor, {
        project: opts["--project"] as string,
        ownerToken: opts["--owner"] as string,
        runsRoot: typeof opts["--runs-root"] === "string" ? opts["--runs-root"] : undefined,
        removeOrphanVolumes: opts["--keep-orphan-volumes"] !== true,
      }),
    };
  } else {
    throw Error(
      "Usage: tsx test_case/online/benchmark/prokbot/cli.ts <prepare|verify|status|smoke|acceptance|inventory|cleanup> [--suite all|core|ownership] [--project NAME] [--owner HEX] [--runs-root DIR] [--prefix PREFIX] [--config FILE] [--guest-wrapper PATH] [--lima-instance NAME] [--cache-dir DIR] [--force] [--offline] [--output FILE]",
    );
  }

  if (typeof opts["--output"] === "string") {
    writeJSON(path.resolve(opts["--output"]), result);
  }
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runProkBotRuntimeCli(process.argv.slice(2))
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
