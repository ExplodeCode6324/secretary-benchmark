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

export const core = "0cf1b6f703485298998689cb74fd36e6f7c4058a";
import { candidateOrder, type Expansion } from "./sizing.ts";
import {
  firstWindow,
  workPolicy,
  opportunityPolicy,
  pairPolicy,
  windowVersion,
} from "../../v3/pair.ts";

// A candidate is a measured S pin, never a caller-supplied window override.
// Append at most one newly sealed cold and its independently checked cause.
type ColdPin = {
  window: number;
  label: string;
  closed: string;
  configuration: string;
  report: string;
  expansion: Expansion | null;
};
const pins: ColdPin[] = [
  {
    window: firstWindow,
    label: "s125-p8-cold",
    closed: "a93ea41edc8097fe927299a27e6301ef24d30ff919ce558e963974402549b5f1",
    configuration:
      "f919e231360ed1b2ebc0824992dffa671f7f6d8772039e42be6d2f5d56192a10",
    report: "e646e45dae2f5ce4bf2abd2dd46856aaceccb51cb8108ecdc4a3e2617ad90d7f",
    expansion: null,
  },
];
export const selected = pins.at(-1)!;
export const candidates = candidateOrder(selected.expansion);
check(
  pins.length === candidates.length &&
    pins.every((p, i) => p.window === candidates[i]),
  "FORMAL_W_CANDIDATE_ORDER",
);
export type Capacity = ColdPin & {
  peak: { headroom: number; lowerBound: number; x: number };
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
  for (const p of pins) noLinks(path.join(root, ".local/issue125-v3", p.label));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  check(
    git("rev-parse", "HEAD") === core &&
      git("branch", "--show-current") === "codex/benchmark8-p8-operations" &&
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
import {checkCapacity,checkCandidates} from "./test_case/online/issue125/selection.ts";
import {digest} from "./test_case/online/issue145/common.ts";
import assert from "node:assert/strict";
console.log(JSON.stringify(payload.pins.map(p=>{
  const v = report(payload.root+"/.local/issue125-v3/"+p.label,p.closed);
  const configuration = digest(matrix(p.window));
  assert(v.head===payload.core && v.window===p.window && v.configuration===configuration && v.scenario==="cold" && !v.live);
  const m=matrix(p.window);
  checkCandidates({...p,candidates:payload.candidates.slice(0,payload.pins.indexOf(p)+1)});
  checkCapacity({...p,configuration,core:payload.core},v);
  assert(configuration===p.configuration && digest(v)===p.report);
  assert(m.workPolicy===payload.workPolicy && m.opportunityPolicy===payload.opportunityPolicy &&
    m.campaign===payload.pairPolicy && m.workload===payload.windowVersion);
  const {headroom,lowerBound,x}=v.pressure.peak;
  assert(headroom===p.window-m.safety-x && headroom>0);
  return {...p,peak:{headroom,lowerBound,x}};
})));
`,
    {
      root,
      pins,
      core,
      candidates,
      workPolicy,
      opportunityPolicy,
      pairPolicy,
      windowVersion,
    },
  );
}
export function checkSelection(selection: unknown) {
  const digest = stoppedReader(
    `
import {checkSelection} from "./test_case/online/issue125/selection.ts";
import {digest} from "./test_case/online/issue145/common.ts";
import assert from "node:assert/strict";
checkSelection(payload.selection,payload.core);
assert.deepEqual(payload.selection.coreCapacity,payload.cold);
console.log(JSON.stringify(digest(payload.selection)));
`,
    {
      selection,
      core,
      cold: { label: selected.label, closed: selected.closed },
    },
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
  const location = path.join(root, ".local/issue125-v3", label);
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
  v.windowReceipt===payload.selectionHash&&v.windowRun===payload.windowRun&&v.variant===payload.variant&&v.window===payload.window&&v.workPolicy===payload.workPolicy&&
  v.pressure?.peak?.headroom>0&&!v.pressure.blocked.some(b=>!b.recovered)&&
  v.configuration===digest(matrix(payload.window))&&v.starts.length>=2&&v.projection.actualBoundaries.length>=2);
console.log(JSON.stringify({report:digest(v),roles:v.roleTotals,windowReceipt:v.windowReceipt}));
`,
    {
      location,
      closed,
      selectionHash,
      windowRun,
      variant,
      core,
      window: selected.window,
      workPolicy,
    },
  );
}
