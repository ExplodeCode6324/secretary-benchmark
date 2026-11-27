import fs from "node:fs";
import path from "node:path";
import { requireThat } from "../io.ts";
import {
  preparePiRuntime,
  resolveInstallPrefixOrDefault,
  runtimeDirForPrefix,
  verifyPiRuntime,
} from "./install.ts";

function parseOptions(args: string[]): Record<string, string | boolean> {
  const opts: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === "--force" || key === "--repair" || key === "--offline") {
      opts[key] = true;
      continue;
    }
    requireThat(
      ["--prefix", "--runtime", "--npm-cache", "--registry", "--error-log"].includes(key) &&
        typeof args[i + 1] === "string" &&
        args[i + 1].length > 0,
      `INVALID_PI_CLI_OPTION: ${key}`,
    );
    opts[key] = args[++i];
  }
  return opts;
}

export async function runPiRuntimeCli(argv: string[]) {
  const [command, ...rest] = argv;
  const opts = parseOptions(rest);

  if (command === "prepare") {
    const installPrefix = resolveInstallPrefixOrDefault(
      typeof opts["--prefix"] === "string" ? opts["--prefix"] : undefined,
    );
    const result = await preparePiRuntime({
      installPrefix,
      npmCacheDir: typeof opts["--npm-cache"] === "string" ? opts["--npm-cache"] : undefined,
      npmRegistry: typeof opts["--registry"] === "string" ? opts["--registry"] : undefined,
      offline: opts["--offline"] === true,
      force: opts["--force"] === true,
      repair: opts["--repair"] === true,
      errorLogPath: typeof opts["--error-log"] === "string" ? opts["--error-log"] : undefined,
    });
    return {
      command: "prepare",
      status: result.status,
      runtimeDir: result.runtimeDir,
      manifestPath: result.manifestPath,
      piVersion: result.verification.observedPiVersion,
      extensionVersion: result.verification.manifest.extension.version,
      sqliteVersion: result.verification.observedSqliteVersion,
      nodeVersion: result.verification.observedNodeVersion,
      nodeModulesAbi: result.verification.observedNodeModules,
      platform: result.verification.observedPlatform,
      arch: result.verification.observedArch,
    };
  }

  if (command === "verify") {
    const runtimeDir =
      typeof opts["--runtime"] === "string"
        ? path.resolve(opts["--runtime"])
        : runtimeDirForPrefix(
            resolveInstallPrefixOrDefault(
              typeof opts["--prefix"] === "string" ? opts["--prefix"] : undefined,
            ),
          );
    const verification = verifyPiRuntime(runtimeDir);
    return {
      command: "verify",
      valid: true,
      runtimeDir: verification.runtimeDir,
      piVersion: verification.observedPiVersion,
      extensionVersion: verification.manifest.extension.version,
      extensionCommit: verification.manifest.extension.commit,
      sqliteVersion: verification.observedSqliteVersion,
      betterSqlite3Version: verification.manifest.sqlite.version,
      bindingRel: verification.manifest.sqlite.bindingRel,
      bindingSha256: verification.manifest.sqlite.bindingSha256,
      nodeVersion: verification.observedNodeVersion,
      nodeModulesAbi: verification.observedNodeModules,
    };
  }

  if (command === "status") {
    const installPrefix = resolveInstallPrefixOrDefault(
      typeof opts["--prefix"] === "string" ? opts["--prefix"] : undefined,
    );
    const runtimeDir = runtimeDirForPrefix(installPrefix);
    if (!fs.existsSync(runtimeDir)) {
      return {
        command: "status",
        installed: false,
        installPrefix,
        expectedRuntimeDir: runtimeDir,
      };
    }
    try {
      const verification = verifyPiRuntime(runtimeDir);
      return {
        command: "status",
        installed: true,
        valid: true,
        runtimeDir,
        piVersion: verification.observedPiVersion,
        extensionVersion: verification.manifest.extension.version,
        sqliteVersion: verification.observedSqliteVersion,
        nodeModulesAbi: verification.observedNodeModules,
      };
    } catch (error: any) {
      return {
        command: "status",
        installed: true,
        valid: false,
        runtimeDir,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  throw Error(
    "Usage: tsx test_case/online/benchmark/pi/cli.ts <prepare|verify|status> [--prefix DIR] [--runtime DIR] [--force] [--repair]",
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runPiRuntimeCli(process.argv.slice(2))
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
