import fs from "node:fs";
import path from "node:path";
import { inventory, read, repository, sha } from "../../../io.ts";
import { pgBinary } from "../../../postgres.ts";
import {
  UNIFORM_SANDBOX_TOOLS,
  PAGED_RESOURCE_TOOL_V2,
} from "../../v2/sandbox-ledger.ts";
import { pairProfile } from "../../v3/pair.ts";
import { secretaryBudgetEnv } from "../../v3/config.ts";
import { secretaryRoot } from "../../v3/source.ts";
import { dependencies } from "./inventory.ts";
import { formalDigest } from "../contract.ts";
import type { Conditions } from "../schedule/batch.ts";

/** Recompute on the host, including the actual installed dependencies and
 * executable files. The fixture uses the same settings as the live path. */
export function secretarySettings(
  window: number,
): Conditions["arms"]["secretary"] {
  return secretaryInputs(window)(dependencies());
}

/** The join always hashes the complete entries, in their original position. */
export function secretaryInputs(window: number) {
  const profile = pairProfile("secretary", window);
  const tools = [...UNIFORM_SANDBOX_TOOLS, PAGED_RESOURCE_TOOL_V2];
  const base = path.join(repository, "test_case/online/benchmark/measurement");
  const product = inventory(path.join(secretaryRoot, "src/pi_secretary/src"));
  const settings = {
    profile,
    tools: tools.map((t) => t.name),
    permissions: [
      "isolated",
      "loopback-only",
      "main-only-sandbox",
      "host-only-ledger",
      "task-default",
    ],
    initial: formalDigest({
      env: secretaryBudgetEnv(profile),
      domain: "fresh",
      resourcePolicy: "resource-pages-v2",
      pump: false,
      tools,
    }),
    prompts: formalDigest({ product, tools }),
    adapter: formalDigest([
      ...[
        "formal/secretary",
        "v3/secretary",
        "v3/runtime",
        "v3/lifecycle",
        "formal/schedule",
      ].map((p) => inventory(path.join(base, p))),
      ...[
        "v2/sandbox-ledger.ts",
        "formal/resource.ts",
        "v2/routes.ts",
        "v3/config.ts",
        "v3/pair.ts",
        "v3/grading/routes.ts",
        "../operator/supervisor.mjs",
        "../postgres.ts",
        "native-state.ts",
      ].map((p) => sha(read(path.join(base, p)))),
    ]),
  };
  const node = [
    process.version,
    process.platform,
    process.arch,
    sha(read(fs.realpathSync(process.execPath))),
  ];
  const pg = ["postgres", "initdb", "pg_ctl", "pg_controldata"].map((name) =>
    sha(read(pgBinary(name))),
  );
  return (dependencies: ReturnType<typeof inventory>) => ({
    ...settings,
    runtime: formalDigest({ node, pg, dependencies, product }),
  });
}
