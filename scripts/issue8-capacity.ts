/** Read-only sizing for P3. No runner, target, transport or judge is opened. */
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deploymentGuard,
  repository,
  requireThat as check,
  sha,
} from "../test_case/online/benchmark/io.ts";
import { go } from "../test_case/online/benchmark/measurement/formal/contract.ts";
import {
  replayP3,
  disabledJudge,
  type ScheduleOptions,
  type Workload,
} from "../test_case/online/benchmark/measurement/formal/schedule/index.ts";
import { auditPrivateMaterials } from "../test_case/online/benchmark/measurement/formal/materials/index.ts";
import { secretaryProfile } from "../test_case/online/benchmark/measurement/v3/secretary/budget.ts";
import { nativeProfile } from "../test_case/online/benchmark/measurement/v3/native/profile.ts";
import { mapRoute } from "../test_case/online/benchmark/measurement/v3/grading/routes.ts";
import { pairProfile } from "../test_case/online/benchmark/measurement/v3/pair.ts";
import { candidates } from "../test_case/online/benchmark/measurement/v3/contract.ts";
import { estimate } from "../test_case/online/benchmark/measurement/v3/runtime/script.ts";
import { liveW02, traces } from "./issue8-traces.ts";

const pins = {
  window: "390f568a7fa04e8a8528638bd2a787f2b0b9f7299c8a70e494c3b85b7288a91f",
  preflight: "35c70bb60420bd26fa61c92a8b91ef485a45b4162c0a33ba3bd268b6acbd23a2",
  formal: "fb09bdf9ef10720fe3f171e31fbc48fb4a853075966e9ca37f158bf7c1333268",
};

// Reproduce H4's offline manifests exactly. Their synthetic profile is never
// used for any capacity decision. Only pairProfile and the sealed calls are.
export function fixture(purpose: ScheduleOptions["purpose"], root: string): ScheduleOptions {
  const h = "e".repeat(64),
    secretary = secretaryProfile(100000),
    prokbot = nativeProfile("prokbot", 100000);
  prokbot.summaryThreshold = 68000;
  for (const r of [...secretary.roles, ...prokbot.roles])
    Object.assign(r, { provider: go.provider, model: go.model, servedModel: go.served });
  const w = purpose === "window";
  const settings = {
    runtime: h,
    adapter: h,
    initial: h,
    prompts: h,
    tools: ["sandbox_mail", "sandbox_task_registry", ...(w ? [] : ["sandbox_resource_read"])],
    permissions: ["isolated"],
  };
  return {
    batch: "h4-fixture",
    ...(purpose === "window" ? { purpose } : { purpose, root }),
    seed: "a".repeat(64),
    conditions: {
      source: h,
      tooling: h,
      policy: h,
      evidence: h,
      judge: w ? disabledJudge : h,
      arms: {
        secretary: { ...settings, profile: secretary },
        prokbot: {
          ...settings,
          profile: prokbot,
          prokbotBuild: {
            variant: "original",
            manifestSha256: h,
            hostImageId: "sha256:" + h,
            fingerprint: h,
          },
        },
      },
    },
    route: { kind: "fixture", endpoint: "http://127.0.0.1:1/v1/chat/completions" },
    idleMs: 30000,
    backoffMs: 100,
    semanticTime: "2026-01-01T00:00:00.000Z",
    deadline: "2030-01-01T00:00:00.000Z",
    maxDurationMs: 90000,
    maxSteps: 90,
  };
}
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const bytes = (s: string) => Buffer.byteLength(s);
function describe(work: Workload, arm: "secretary" | "prokbot") {
  const routed = work.steps.flatMap((s) =>
    s.action === "deliver" ? [mapRoute(arm, s.delivery).text] : [],
  );
  const delivery = work.steps.flatMap((s) => (s.action === "deliver" ? [s.delivery.text] : []));
  const resources = work.steps.flatMap((s) => (s.action === "resource" ? [s.resource.body] : []));
  const loads = delivery.map(bytes),
    tokens = delivery.map(estimate);
  return {
    deliveries: loads.length,
    bytes: sum(loads),
    routedBytes: sum(routed.map(bytes)),
    routedCl100k: sum(routed.map(estimate)),
    maxBytes: Math.max(...loads),
    cl100k: sum(tokens),
    maxCl100k: Math.max(...tokens),
    resources: resources.length,
    optionalBytes: sum(resources.map(bytes)),
    optionalCl100k: sum(resources.map(estimate)),
    waits: work.opportunities.length,
    restarts: work.steps.filter((s) => s.action === "restart").length,
    bindings: work.steps.filter((s) => s.action === "binding").length,
    checks: work.items.length,
    cuts: work.cuts.map((c) => c.sources.length),
  };
}

export function workload(root: string) {
  const audit = sha(JSON.stringify(auditPrivateMaterials(root), null, 2) + "\n");
  check(audit === "2aa38738436ea9407fc9467e4a73d221de3c6308269e74ae67ce2c9f4a080a4b", "CAPACITY_G");
  let resource = "";
  const known = new Map<string, ReturnType<typeof describe>>();
  const tables = (["window", "preflight", "formal"] as const).map((purpose) => {
    const schedule = replayP3(fixture(purpose, root));
    check(schedule.schedule === pins[purpose], "CAPACITY_H4");
    const rows = schedule.manifest.runs.map(({ run, arm, branch, repeat, inputs }) => {
      const w = schedule.work(run);
      check(inputs === w.sha256, "CAPACITY_INPUTS");
      if (branch.startsWith("BR-X01-")) {
        const r = w.steps.find((s) => s.action === "resource");
        check(r && (!resource || resource === r.resource.body), "CAPACITY_X01");
        resource = r.resource.body;
      }
      const key = arm + inputs;
      if (!known.has(key)) known.set(key, describe(w, arm));
      return { arm, branch, repeat, ...known.get(key)! };
    });
    return {
      purpose,
      schedule: schedule.schedule,
      denominators: schedule.manifest.denominators,
      deliveries: sum(rows.map((r) => r.deliveries)),
      rows,
    };
  });
  check(resource && Array.from(resource).length === 101286, "CAPACITY_X01_SIZE");
  return { audit, tables, resource };
}

export function matrix() {
  return candidates.map((window) => {
    const core = pairProfile("secretary", window),
      stock = pairProfile("prokbot", window);
    const roles = core.roles.flatMap((r) => {
      const g = r.generation!;
      return [g.requestOutputTokens, g.retryRequestOutputTokens].flatMap((output, i) => {
        if (!output) return [];
        const tools = ["main", "task"].includes(r.role) ? r.toolReserve : 0;
        const usable = window - output - tools - r.safetyTokens;
        const { target, normal, forced } = core.secretary!;
        return [
          {
            role: r.role,
            retry: !!i,
            usable,
            output,
            tools,
            safety: r.safetyTokens,
            target: Math.floor(target * usable),
            normal: Math.ceil(normal * usable),
            forced: Math.ceil(forced * usable),
          },
        ];
      });
    });
    return { window, roles, threshold: stock.summaryThreshold, revised: window === 100000 };
  });
}

// A sizing candidate only. In particular, W1/W2 and the legacy adapter do
// not establish pressure, cap or deployment eligibility for a newer build.
export function selectWindow({ checks, reports, h3runs }: ReturnType<typeof traces>) {
  const cold = checks.find((c) => c.window === 100000);
  check(cold && "peak" in cold && cold.peak, "CAPACITY_125");
  const all = [...reports, ...h3runs].filter(
    (r) => !r.name.endsWith("-old") && !r.name.endsWith("-prefix"),
  );
  const absent = ["S-W3", "P-W3", "S-R08-A", "P-R08-A", "S-R08-B", "P-R08-B"].filter(
    (name) => !all.some((r) => r.name === name),
  );
  const peak = (rows: { name: string; peak: { need: number }; floor: number }[]) => {
    check(rows.length, "CAPACITY_EMPTY");
    const r = rows.reduce((x, y) => (y.peak.need > x.peak.need ? y : x));
    return { run: r.name, peak: r.peak, floor: Math.max(...rows.map((x) => x.floor)) };
  };
  const secretary = peak([
    ...all.filter((r) => r.arm === "secretary"),
    { name: "cold", peak: cold.peak, floor: cold.floor },
  ]);
  const p = all.filter((r) => r.arm === "prokbot"),
    stock = p.filter((r) => !r.variant),
    revision = p.filter((r) => r.variant === "native-budget-v1");
  const alternatives = [stock, revision].map((runs, i) => {
    const prokbot = peak(runs),
      floor = Math.max(secretary.floor, prokbot.floor);
    const missing = runs.reduce((n, x) => n + x.missing, 0);
    const tiers = matrix().map(({ window, revised }) => {
      const stopped = checks.some((x) => x.window === window && "deficit" in x);
      if (i && !revised) return { window, reason: "UNSUPPORTED" };
      if (stopped) return { window, reason: "COLD_BLOCKED" };
      if (missing) return { window, reason: "CAP_UNKNOWN" };
      if (window < floor) return { window, reason: "INSUFFICIENT" };
      return { window, reason: window === 100000 ? "SCRIPTED_FIT" : "RETEST" };
    });
    return { variant: i ? "native-budget-v1" : "original", prokbot, floor, missing, tiers };
  });
  const candidate = alternatives.find((x) => x.tiers.some((t) => t.reason === "SCRIPTED_FIT"));
  return {
    secretary,
    alternatives,
    missingTraces: absent,
    scriptedCandidate:
      candidate && !absent.length ? { variant: candidate.variant, window: 100000 } : null,
    live: "NOT_TESTED",
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  check(
    process.env.BENCHMARK_DISABLE_TARGET === "1" && process.env.BENCHMARK_DISABLE_JUDGE === "1",
    "CAPACITY_DISABLE",
  );
  const root = resolve(process.argv[2] ?? ".local/benchmark");
  deploymentGuard(repository, root);
  check(
    process.argv[3] === undefined || ["--w02", "--p4"].includes(process.argv[3]),
    "CAPACITY_MODE",
  );
  if (process.argv[3] === "--p4") {
    const { p4Report } = await import("./issue8-p4.ts");
    const report = p4Report(root, fixture);
    console.log(JSON.stringify(report, null, 2));
    if (report.status === "INCOMPLETE") process.exitCode = 1;
  } else if (process.argv[3] === "--w02") {
    console.log(JSON.stringify({ scope: "LIVE_W02_INCOMPLETE", ...liveW02(root) }, null, 2));
  } else {
    const { audit, tables, resource } = workload(join(root, "G"));
    const evidence = traces(root, resource);
    const summary = {
      campaign: "issue8-private-pair-v1",
      version: "capacity-v1",
      scope: "SCRIPTED_ONLY",
      audit,
      tables,
      matrix: matrix(),
      ...evidence,
      selection: selectWindow(evidence),
    };
    console.log(JSON.stringify(summary, null, 2));
  }
}
