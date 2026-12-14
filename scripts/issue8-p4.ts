/** Stopped-only P4 replay. Static prefixes describe delivered material, not
 * resident model inputs. Dynamic peaks never discount a pending summary. */
import { join } from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  deploymentGuard,
  read,
  repository,
  requireThat as check,
} from "../test_case/online/benchmark/io.ts";
import {
  compileSchedule,
  type Workload,
} from "../test_case/online/benchmark/measurement/formal/schedule/index.ts";
import {
  formalRoot,
  verifyFormal,
} from "../test_case/online/benchmark/measurement/formal/journal.ts";
import {
  requestPressures,
  wireAudit,
  checkW,
} from "../test_case/online/benchmark/measurement/formal/host/audit.ts";
import {
  capacities,
  selected,
  candidates,
  core,
} from "../test_case/online/benchmark/measurement/formal/host/core.ts";
import {
  disabled,
  privateJSON,
  owned,
} from "../test_case/online/benchmark/measurement/formal/host/store.ts";
import {
  lifecycle,
  framesOf,
} from "../test_case/online/benchmark/measurement/formal/secretary/lifecycle.ts";
import { auditProkbotMemory } from "../test_case/online/benchmark/measurement/formal/prokbot/audit.ts";
import { replayProkbot } from "../test_case/online/benchmark/measurement/formal/prokbot/observations.ts";
import { mapRoute } from "../test_case/online/benchmark/measurement/v3/grading/routes.ts";
import { estimate } from "../test_case/online/benchmark/measurement/v3/runtime/script.ts";
import {
  pairProfile,
  workPolicy,
  pairPolicy,
  windowVersion,
  approvalPolicy,
  opportunityPolicy,
} from "../test_case/online/benchmark/measurement/v3/pair.ts";
import type { fixture as template } from "./issue8-capacity.ts";
import { liveW02, adoption } from "./issue8-traces.ts";

type Arm = "secretary" | "prokbot";
type Trace = { branch: string; arm: Arm; run: string; seal: string };
const branches = ["W", "BR-R08-A", "BR-R08-B", "BR-X01-A"];
const arms: Arm[] = ["secretary", "prokbot"];
const required = branches.flatMap((branch) =>
  arms.map((arm) => branch + "/" + arm),
);

function prefixes(w: Workload, arm: Arm) {
  let bytes = 0,
    tokens = 0;
  return w.steps.flatMap((step, i) => {
    if (step.action === "resource")
      return [
        {
          sequence: i + 1,
          phase: step.phase,
          action: String(step.action),
          optionalBytes: Buffer.byteLength(step.resource.body),
          bytes,
          tokens,
        },
      ];
    if (step.action !== "deliver") return [];
    const text = mapRoute(arm, step.delivery).text;
    bytes += Buffer.byteLength(text);
    tokens += estimate(text);
    return [
      {
        sequence: i + 1,
        phase: step.phase,
        action: String(step.action),
        optionalBytes: 0,
        bytes,
        tokens,
      },
    ];
  });
}
export function inventoryP4(
  fixture: typeof template,
  root: string,
  seed: string,
  mode: "window" | "formal" | "preflight",
) {
  const o = fixture(mode, root);
  o.conditions.arms.secretary.profile = pairProfile(
    "secretary",
    selected.window,
  );
  o.conditions.arms.prokbot.profile = pairProfile("prokbot", selected.window);
  const schedule = compileSchedule({
    ...o,
    seed,
    semanticTime: "2026-12-14T00:00:00.000Z",
    deadline: "2099-01-01T00:00:00.000Z",
    maxSteps: 180,
    maxDurationMs: 180000,
  });
  const seen = new Map<string, ReturnType<typeof prefixes>>();
  const rows = schedule.manifest.runs.map(
    ({ run, arm, repeat, branch, inputs }) => {
      const key = arm + inputs;
      const w = schedule.select(run).workload;
      if (!seen.has(key)) seen.set(key, prefixes(w, arm));
      const prefix = seen.get(key)!;
      return {
        branch,
        arm,
        repeat,
        inputs,
        prefix,
        deliveries: prefix.filter((r) => r.action === "deliver").length,
        cuts: w.cuts.map((c) => c.sources.length),
        restarts: w.steps.filter((s) => s.action === "restart").length,
        opportunities: w.opportunities,
      };
    },
  );
  const deliveries = rows.reduce((n, r) => n + r.deliveries, 0);
  check(
    deliveries === { window: 58, preflight: 504, formal: 4854 }[mode],
    "P4_DELIVERY_COUNT",
  );
  return { mode, schedule, rows, deliveries };
}
export function replayTrace(t: Trace, w: Workload) {
  disabled();
  const v = verifyFormal(formalRoot(t.run), t.seal),
    { plan, route } = v.frozen.spec;
  check(
    plan.run === t.run &&
      plan.arm === t.arm &&
      plan.lifecyclePolicy === pairPolicy &&
      plan.profile.workPolicy === workPolicy &&
      plan.profile.roles[0].effectiveWindow === selected.window &&
      route.kind === "fixture" &&
      equal(plan.opportunities, w.opportunities) &&
      v.frozen.spec.purpose ===
        (t.branch === "W"
          ? "window"
          : t.branch === "BR-X01-A"
            ? "formal"
            : "preflight") &&
      v.seal.result === "COMPLETE" &&
      !v.owners.size &&
      v.cursor === w.steps.length &&
      plan.hashes.inputs === w.sha256 &&
      equal(w.actions, v.frozen.spec.actions) &&
      (t.branch === "W"
        ? plan.windowVersion === windowVersion
        : v.frozen.spec.purpose !== "window"),
    "P4_TRACE",
  );
  const full = t.branch === "W" ? checkW(v, w.fixtures[0].task_id!) : null;
  const a = full ?? wireAudit(v),
    issues = full?.issues ?? [];
  const s =
    t.arm === "secretary"
      ? lifecycle({ plan, freeze: v.frozen.freeze }, w, framesOf(v))
      : null;
  const p = t.arm === "prokbot" ? replayProkbot(v, w) : null;
  const memory = p ? auditProkbotMemory(formalRoot(t.run), t.seal) : null;
  const pages = v.refs.flatMap((ref) => {
    if (ref.source !== t.arm + ".pages") return [];
    check("value" in ref.content, "P4_PAGES");
    type View = {
      observed: number[];
      missing: number[];
      listings: unknown[];
      status: string;
    };
    const data = v.json(ref.content.value) as {
      version?: string;
      views: View[];
      pages: View[];
    };
    check(p || data.version === "resource-pages-v2", "P4_PAGES");
    return (s ? data.views : data.pages).map((r) => ({
      status: r.status,
      observed: r.observed.length,
      missing: r.missing.length,
      listings: r.listings.length,
    }));
  });
  if (
    t.branch === "BR-X01-A" &&
    !pages.some(
      (r) =>
        r.status === "COMPLETE" &&
        r.observed === 50 &&
        r.missing === 0 &&
        r.listings > 0,
    )
  )
    issues.push("PAGE_EVIDENCE");
  const r = requestPressures(v, w, a.calls, s?.calls);
  const columns = p
    ? adoption(
        p.archive.rows,
        r.requests.map((row) => ({
          seq: row.seq,
          role: row.role!,
          need: row.x,
        })),
      )
    : [];
  return {
    branch: t.branch,
    arm: t.arm,
    seal: v.digest,
    inputs: w.sha256,
    pages,
    boundaries: memory?.boundaries ?? null,
    roles: a.roles,
    issues,
    approvals: a.approvals,
    pressure: s?.pressure ?? p?.pressure,
    cuts: s
      ? s.cuts.map((c) => ({
          covered: c.covered,
          planned: c.sources.length,
          complete: c.complete,
        }))
      : p!.cuts.map((c) => ({
          planned: c.cut.sources.length,
          complete: c.completed,
          rawExit: c.rawExit,
        })),
    sameDomain: s?.sameDomain ?? !!p?.recovered.some((row) => row.proof),
    adoption: columns,
    ...r,
  };
}
export function p4Report(root: string, fixture: typeof template) {
  disabled();
  deploymentGuard(repository, root);
  const { coreRoot, traces } = privateJSON<{
    coreRoot: string;
    traces: Trace[];
  }>(join(root, "p4.json"));
  check(Array.isArray(traces), "P4_TRACES");
  const cold = capacities(coreRoot);
  const w02 = liveW02(root);
  const readSeed = (file: string) => {
    const p = join(root, "p4-seed", file + ".hex");
    owned(p);
    return read(p).toString();
  };
  const observed = new Map<string, ReturnType<typeof replayTrace>>();
  const tables = (["window", "preflight", "formal"] as const).map((mode, i) => {
    const { schedule, rows, deliveries } = inventoryP4(
      fixture,
      join(root, "G"),
      readSeed(["window", "r08", "x01"][i]),
      mode,
    );
    const replayed = new Set<string>();
    for (const t of traces) {
      const key = t.branch + "/" + t.arm;
      check(required.includes(key), "P4_TRACE_NAME");
      if (
        (t.branch === "W"
          ? "window"
          : t.branch === "BR-X01-A"
            ? "formal"
            : "preflight") !== mode
      )
        continue;
      const row = schedule.manifest.runs.find(
        (r) => r.branch === t.branch && r.arm === t.arm,
      );
      check(row && !observed.has(key), "P4_DUPLICATE_TRACE");
      observed.set(key, replayTrace(t, schedule.select(row.run).workload));
      replayed.add(key + "/" + row.repeat);
    }
    return {
      mode,
      deliveries,
      schedule: schedule.schedule,
      rows: rows.map((r) => ({
        ...r,
        dynamic:
          replayed.has(r.branch + "/" + r.arm + "/" + r.repeat) &&
          observed.get(r.branch + "/" + r.arm)?.inputs === r.inputs
            ? "SCRIPTED_TRACE"
            : "NOT_TESTED",
      })),
    };
  });
  const missing = required.filter((k) => !observed.has(k));
  const failures = [...observed]
    .filter(
      ([, t]) =>
        t.peak.headroom <= 0 ||
        t.missing.length ||
        t.issues.length ||
        (t.branch === "W" &&
          (!t.sameDomain ||
            t.pressure !== (t.arm === "secretary" ? "MET" : "OBSERVED") ||
            t.cuts.length !== 2 ||
            t.cuts.some((c) => !c.complete))),
    )
    .map(([k]) => k);
  return {
    version: pairPolicy,
    windowVersion,
    opportunityPolicy,
    workPolicy,
    approvalPolicy,
    core,
    candidates,
    cold,
    w02: {
      seal: w02.seal,
      journal: w02.journal,
      blocked: w02.blocked,
      expansion: false,
    },
    tables,
    required,
    missing,
    failures,
    traces: [...observed.values()],
    scope: "OFFLINE_FIXTURES_ONLY",
    live: "NOT_TESTED",
    status: missing.length || failures.length ? "INCOMPLETE" : "FIXTURE_ONLY",
  };
}
