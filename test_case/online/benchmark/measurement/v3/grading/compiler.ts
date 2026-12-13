import path from "node:path";
import {
  deploymentGuard,
  read,
  repository,
  requireThat,
  sha,
} from "../../../io.ts";
import { compile } from "../../v2/config.ts";
import { loadScoringPackage, type C2Item } from "../../v2/scoring.ts";
import type { Branch } from "../../v2/contract.ts";
import { arms, type Arm, type Delivery } from "../contract.ts";
import { checkRoutes } from "./routes.ts";
import { scorerDigest } from "./judge.ts";

// Pinned against the independently checked B/C archive, never supplied by the package.
const pins = {
  "b2/package.json":
    "1f1f722275ddc3e841983f806d6a6f036988b3ad7e2d23ca95089faeb7bac9db",
  "c3/final-hashes.json":
    "538e4501c7a148c4f7a7ca46abbba522aad3c4b571fe13536a0e042674ac9716",
};
function verifyPackage(root: string) {
  const hashes: Record<string, string> = {};
  function checked(name: string, expected: string) {
    // The file list itself is authenticated before following any relative reference.
    const bytes = read(path.join(root, name));
    requireThat(sha(bytes) === expected, "V3_PRIVATE_HASH:" + name);
    hashes[name] = expected;
    return bytes;
  }
  checked("b2/package.json", pins["b2/package.json"]);
  const final = JSON.parse(
    checked("c3/final-hashes.json", pins["c3/final-hashes.json"]).toString(),
  );
  for (const [key, entry] of Object.entries<{ sha256: string }>(final.files)) {
    if (key.startsWith("private/")) checked("c3/" + key.slice(8), entry.sha256);
  }
  const input = JSON.parse(
    checked("c3/input-hashes.json", hashes["c3/input-hashes.json"]).toString(),
  );
  for (const [key, digest] of Object.entries<string>(input.hashes)) {
    if (/^(b2|c2)\//.test(key)) checked(key, digest);
  }
  return hashes;
}

/** Host only. A binding is a checkpoint on the real tool return, never a second delivery. */
export function privateTimeline(branch: Branch) {
  const deliveries: Delivery[] = [];
  const bindings: { inputId: string; sequence: number }[] = [];
  let sequence = 0;
  for (const step of branch.steps) {
    if (step.kind === "input") {
      const {
        id,
        route,
        text,
        declaredInput,
        declaredTime,
        conditionalOwnWrite,
      } = step.input;
      if (conditionalOwnWrite) {
        requireThat(
          route === "tool_result" &&
            !declaredInput &&
            branch.fixtures.some(
              (f) =>
                f.timeoutAfterWrite?.inputId === id &&
                f.timeoutAfterWrite.text === text,
            ),
          "V3_TIMEOUT_BINDING",
        );
        bindings.push({ inputId: id, sequence: ++sequence });
      } else {
        requireThat(
          (route === "declared_input") === !!declaredInput,
          "V3_DECLARED_POLICY",
        );
        deliveries.push({
          kind: "input",
          id,
          sequence: ++sequence,
          route,
          text,
          ...(declaredInput ? { declaredInput } : {}),
          ...(declaredTime ? { declaredTime } : {}),
        });
      }
    } else if (step.kind === "unscored") {
      deliveries.push({
        id: step.id,
        sequence: ++sequence,
        kind: "unscored",
        route: "user_message",
        text: step.text,
      });
    } else if (step.kind === "checkpoint") {
      for (const qid of step.checkpoint.items) {
        const item = branch.items.find((i) => i.qid === qid);
        requireThat(item, "V3_UNKNOWN_CHECKPOINT_ITEM");
        if (item.instrument === "effect" || item.instrument === "mechanism")
          continue;
        deliveries.push({
          id: "probe-" + (sequence + 1),
          sequence: ++sequence,
          kind: "probe",
          route: "user_message",
          text: item.prompt,
          ...(step.checkpoint.probeTime
            ? { declaredTime: step.checkpoint.probeTime }
            : {}),
        });
      }
    }
  }
  const mappings = arms.map((arm) => checkRoutes(arm, deliveries));
  return { branch: branch.id, deliveries, bindings, mappings };
}

export function tierContract(tiers: C2Item[][]) {
  // Only the S/M/L namespace differs in the frozen schedule. Compare all substantive fields.
  const normalized = tiers.map((tier, i) =>
    tier
      .map(({ qid, prompt, reference, grading }) => {
        const prefix = ["S-", "M-", "L-"][i];
        return JSON.stringify({
          qid: qid.startsWith(prefix) ? qid.slice(2) : qid,
          prompt,
          reference,
          grading,
        });
      })
      .sort(),
  );
  const same =
    tiers.length === 3 &&
    tiers.every(
      (tier, i) =>
        tier.length > 0 &&
        new Set(tier.map((q) => q.qid)).size === tier.length &&
        JSON.stringify(normalized[i]) === JSON.stringify(normalized[0]),
    );
  return same
    ? ({ status: "PASS", reason: "CROSS_TIER_CONTRACT_IDENTICAL" } as const)
    : ({
        status: "CONTRACT_ERROR",
        reason: "CROSS_TIER_CONTRACT_DIFFERS",
      } as const);
}

/** Stage a private copy under .local/benchmark/<name>/{b2,c2,c3}. No network or target. */
export function compilePrivate(
  directory: string,
  selection: { arms?: Arm[]; runIds?: string[] } = {},
) {
  const root = path.resolve(directory);
  requireThat(
    directory === root || directory === path.relative(repository, root),
    "V3_PRIVATE_PATH",
  );
  deploymentGuard(repository, root);
  const hashes = verifyPackage(root);
  const offline = {
    provider: "offline",
    model: "unused",
    endpoint: "http://127.0.0.1",
  };
  const c2 = path.join(root, "c2");
  const plan = compile({
    schema: "measurement-v2",
    phase: "E2",
    b2: path.join(root, "b2"),
    c2,
    c3: path.join(root, "c3"),
    work: offline,
    judge: offline,
    arms: selection.arms,
    runIds: selection.runIds,
  });
  for (const [key, value] of Object.entries(plan.hashes))
    requireThat(hashes[key] === value, "V3_PRIVATE_SOURCE_DRIFT");
  const full = plan.fullDenominators ?? plan.denominators;
  requireThat(
    full.runs === 324 &&
      full.branchObservations === 1197 &&
      full.crossObservations === 18 &&
      full.observations === 1215,
    "V3_PRIVATE_DENOMINATOR",
  );
  const pkg = loadScoringPackage(plan, c2);
  requireThat(
    pkg.controls.length === 36 && pkg.items.length === 135,
    "V3_PRIVATE_CONTROL_COUNT",
  );
  const timelines = plan.branches.map(privateTimeline);
  const tier = tierContract(
    ["S", "M", "L"].map((s) =>
      pkg.items.filter(
        (item) =>
          item.episode === "B2-R-07" + s && item.instrument === "question",
      ),
    ),
  );
  const inputs = sha(
    JSON.stringify({ hashes, runs: plan.runs, cross: plan.cross, timelines }),
  );
  return {
    version: "private-preflight-v3",
    hashes,
    inputs,
    scorer: scorerDigest(pkg),
    versions: plan.versions,
    full,
    selected: plan.denominators,
    runs: plan.runs,
    cross: plan.cross,
    branches: plan.branches,
    timelines,
    tier,
    pkg,
    canaries: plan.oracleCanaries,
  };
}
