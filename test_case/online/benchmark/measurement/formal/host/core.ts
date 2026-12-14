/** Use the pinned S reader in its own working directory. It never starts Core. */
import { execFileSync } from "node:child_process";
import path from "node:path";
import {
  deploymentGuard,
  noLinks,
  requireThat as check,
  sha,
} from "../../../io.ts";
import { secretaryRoot } from "../../v3/source.ts";

export const core = "c9b6a988172ec8b435a9ca8bdeaea06734b8b112";
const pins = [
  {
    window: 100000,
    label: "s125-cold",
    closed: "cf2779c7ef47f9ed919e113f5eb00918b2d3d0ebb5daf254d82afad7355c1f2c",
  },
  {
    window: 64000,
    label: "s125-64000",
    closed: "36e3a4eaf78e113d2a4e45a6af4b7e56020b45909b6f58d7e429e2ec7578caf7",
  },
  {
    window: 32768,
    label: "s125-32768",
    closed: "760bb2c24f219c40a59ab395c7465eecccd56c879fbebc7f116651e84e39f38c",
  },
];
export type Capacity = (typeof pins)[number] & {
  configuration: string;
  report: string;
  blocked: string | null;
};
function stoppedReader(script: string, input: unknown) {
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-"],
    {
      cwd: secretaryRoot,
      stdio: ["pipe", "pipe", "pipe"],
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        BENCHMARK_DISABLE_TARGET: "1",
        BENCHMARK_DISABLE_JUDGE: "1",
      },
      input: "const payload = " + JSON.stringify(input) + ";\n" + script,
    },
  );
  return JSON.parse(output);
}
export function capacities(root: string): Capacity[] {
  deploymentGuard(root);
  for (const p of pins) noLinks(path.join(root, ".local/issue125-v2", p.label));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  check(
    git("rev-parse", "HEAD") === core &&
      git("rev-parse", "--show-toplevel") === root &&
      !git(
        "status",
        "--porcelain",
        "--untracked-files=all",
        "--ignore-submodules=none",
      ),
    "FORMAL_CORE_CHECKOUT",
  );
  return stoppedReader(
    `
import {report} from "./test_case/online/issue125/report.ts";
import {matrix} from "./test_case/online/issue125/plan.ts";
import {checkCapacity} from "./test_case/online/issue125/selection.ts";
import {digest} from "./test_case/online/issue145/common.ts";
import assert from "node:assert/strict";
console.log(JSON.stringify(payload.pins.map(p=>{
  const v = report(payload.root+"/.local/issue125-v2/"+p.label,p.closed);
  const configuration = digest(matrix(p.window));
  assert(v.head===payload.core && v.window===p.window && v.configuration===configuration && v.scenario==="cold" && !v.live);
  if(p.window===100000) checkCapacity({...p,configuration,core:payload.core},v);
  else assert(v.status==="INCOMPLETE" && v.interrupted?.includes("CAPACITY_BLOCKED"));
  return {...p,configuration,report:digest(v),blocked:v.interrupted??null};
})));
`,
    { root, pins, core },
  );
}
export function checkSelection(selection: unknown) {
  const digest = stoppedReader(
    `
import {checkSelection} from "./test_case/online/issue125/selection.ts";
import {digest} from "./test_case/online/issue145/common.ts";
checkSelection(payload.selection,payload.core);
console.log(JSON.stringify(digest(payload.selection)));
`,
    { selection, core },
  );
  check(digest === sha(JSON.stringify(selection)), "FORMAL_SELECTION_HASH");
  return digest as string;
}

export function liveCold(
  root: string,
  label: string,
  closed: string,
  selectionHash: string,
  windowRun: string,
  variant: string,
) {
  check(
    /^[a-z0-9][a-z0-9-]{0,48}$/.test(label) && /^[a-f0-9]{64}$/.test(closed),
    "FORMAL_R_CORE_LABEL",
  );
  const location = path.join(root, ".local/issue125-v2", label);
  deploymentGuard(root);
  noLinks(location);
  return stoppedReader(
    `
import {report} from "./test_case/online/issue125/report.ts";
import {matrix} from "./test_case/online/issue125/plan.ts";
import {digest} from "./test_case/online/issue145/common.ts";
import assert from "node:assert/strict";
const v=report(payload.location,payload.closed);
assert(v.status==="REVIEW_REQUIRED"&&v.live===true&&v.head===payload.core&&v.scenario==="cold"&&
  v.windowReceipt===payload.selectionHash&&v.windowRun===payload.windowRun&&v.variant===payload.variant&&v.window===100000&&
  v.configuration===digest(matrix(100000))&&v.starts.length>=2&&v.projection.actualBoundaries.length>=2);
console.log(JSON.stringify({report:digest(v),roles:v.roleTotals,windowReceipt:v.windowReceipt}));
`,
    { location, closed, selectionHash, windowRun, variant, core },
  );
}
