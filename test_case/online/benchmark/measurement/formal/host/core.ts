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

import { windowScope } from "./sizing.ts";
import {
  prokbotThreshold,
  workPolicy,
  opportunityPolicy,
  pairPolicy,
  windowVersion,
} from "../../v3/pair.ts";

export const core = "2c2cd4426512918b0ab364f63b34e61cc62a61a5";
// One measured S pin. Historical P4 sizing cannot change this policy.
const branch = "codex/benchmark8-p9-window";
type ColdPin = typeof windowScope & {
  label: string;
  closed: string;
  configuration: string;
  report: string;
  expansion: null;
};
export const selected: ColdPin = Object.freeze({
  ...windowScope,
  label: "s125-p9-exit-r2-cold",
  closed: "cffc120bae35d47d0ae5a289ae4f6200615a3c18fd96573333cc8a44a3790120",
  configuration:
    "052827124c6b1f40edf58e7cad803be4606f22b34d6b47c9700120ec04c88721",
  report: "03ac1e4b080fec53fcb0494118e035ac34269a12845a5d34c7a81ef7e98346f3",
  expansion: null,
});
export const candidates = Object.freeze([selected.window]);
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
// Both stopped readers run inside the pinned Core module. Bind the public
// announcement separately from request and returned service identities.
const coldScope = {
  core,
  branch,
  selected,
  candidates,
  workPolicy,
  opportunityPolicy,
  pairPolicy,
  windowVersion,
  announced: "DeepSeek V4.1 Flash 1214",
  threshold: prokbotThreshold(selected.window),
};
const coldReader = `
import {report} from "./test_case/online/issue125/report.ts";
import {matrix,branch} from "./test_case/online/issue125/plan.ts";
import {checkCapacity,checkCandidates,checkColdExit} from "./test_case/online/issue125/selection.ts";
import {digest} from "./test_case/online/issue145/common.ts";
import assert from "node:assert/strict";
const p=payload.selected;
const m=matrix(p.window);
const record={...p,candidates:payload.candidates,core:payload.core};
checkCandidates(record);
assert(branch===payload.branch && digest(m)===p.configuration &&
  m.windowPolicy===p.windowPolicy && m.window===p.window && m.announced===payload.announced &&
  m.workPolicy===payload.workPolicy && m.opportunityPolicy===payload.opportunityPolicy &&
  m.campaign===payload.pairPolicy && m.workload===payload.windowVersion &&
  m.prokbotThreshold===payload.threshold);
const v=report(payload.location,payload.closed);
checkCandidates(v);
assert(v.head===payload.core && v.branch===branch && v.window===p.window &&
  v.configuration===p.configuration &&
  v.scenario==="cold" && v.profile===m.profile && v.announced===m.announced &&
  v.campaign===m.campaign && v.workload===m.workload && v.workPolicy===m.workPolicy &&
  v.opportunityPolicy===m.opportunityPolicy);
`;

export function capacities(root: string): Capacity[] {
  deploymentGuard(root);
  noLinks(path.join(root, ".local/issue125-v3", selected.label));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  check(
    git("rev-parse", "HEAD") === core &&
      git("branch", "--show-current") === branch &&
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
    coldReader +
      `
checkCapacity(record,v);
assert(digest(v)===p.report);
const {headroom,lowerBound,x}=v.pressure.peak;
assert(headroom===p.window-m.safety-x && headroom>0);
console.log(JSON.stringify([{...p,peak:{headroom,lowerBound,x}}]));
`,
    {
      ...coldScope,
      location: path.join(root, ".local/issue125-v3", selected.label),
      closed: selected.closed,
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
    coldReader +
      `
assert(v.status==="REVIEW_REQUIRED" && v.live===true &&
  v.windowReceipt===payload.selectionHash && v.windowRun===payload.windowRun &&
  v.variant===payload.variant && v.starts.length>=2 && !v.gap.length &&
  v.pressure?.peak?.headroom>0);
const {blocked,requests}=v.pressure;
assert(blocked.every(b=>b.recovered===true && b.successor && b.crops?.length &&
  requests.filter(q=>q.id===b.successor).length===1) &&
  new Set(blocked.map(b=>b.successor)).size===blocked.length);
checkColdExit(v);
console.log(JSON.stringify({report:digest(v),roles:v.roleTotals,windowReceipt:v.windowReceipt}));
`,
    {
      ...coldScope,
      location,
      closed,
      selectionHash,
      windowRun,
      variant,
    },
  );
}
