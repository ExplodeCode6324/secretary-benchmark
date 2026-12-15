import {
  priorPairPolicy,
  approvalPolicy,
  workPolicy,
  opportunityPolicy,
} from "../../v3/pair.ts";
/** Independent serial manifest for one private batch. Never send this object to a target. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { ScheduledRun } from "../../v2/contract.ts";
import type { Plan } from "../../v3/contract.ts";
import {
  assertFormalSpec,
  fixedWindowPolicy,
  formalDigest,
  immutable,
  type FormalSpec,
} from "../contract.ts";
import {
  opportunity,
  version,
  type WindowInput,
  type Workload,
} from "./workload.ts";
import {
  windowVersion,
  windowVersionV2,
  windowVersionV3,
  windowWorkloadV4,
  windowWorkload,
  windowWorkloadV2,
  windowWorkloadV3,
} from "./window.ts";
import { wireGuard } from "./guard.ts";

type Arm = "secretary" | "prokbot";
type ArmSettings = Pick<
  Plan,
  "tools" | "permissions" | "profile" | "prokbotBuild"
> & {
  runtime: string;
  adapter: string;
  initial: string;
  prompts: string;
};
export type Conditions = {
  /** W only. This also enters the immutable experiment and schedule digests. */
  windowPolicy?: typeof fixedWindowPolicy;
  source: string;
  tooling: string;
  judge: string;
  policy: string;
  evidence: string;
  arms: Record<Arm, ArmSettings>;
};
type Shared = WindowInput &
  Pick<FormalSpec, "route" | "backoffMs" | "idleMs"> & {
    diagnostic?: "issue8-diagnostic-v1";
    batch: string;
    conditions: Conditions;
  };
export type PrivateOptions = Shared & {
  purpose: "preflight" | "formal";
  root: string;
};
export type WindowOptions = Shared & { purpose: "window" };
export type ScheduleOptions = PrivateOptions | WindowOptions;
type Table = {
  historical?: boolean;
  windowVersion?:
    typeof windowVersion | typeof windowVersionV2 | typeof windowVersionV3;
  runs: ScheduledRun[];
  keys: {
    run: string | null;
    arm: ScheduledRun["arm"];
    repeat: number;
    qid: string;
  }[];
  work: Map<string, Workload>;
  audit: string | null;
  materials: string;
  controls: string;
  scorer: string;
  protectedTexts: string[];
  canaries: string[];
};
export const disabledJudge = formalDigest({ version, judge: "DISABLED" });
export function windowSchedule(o: WindowOptions) {
  return buildWindowSchedule(o, 4);
}

/** No spec or dispatch handle is returned for the superseded workload. */
export function replayWindowV1(o: WindowOptions) {
  const { manifest, schedule, batch } = buildWindowSchedule(o, 1);
  return { manifest, schedule, batch };
}
export function replayWindowV2(o: WindowOptions) {
  const { manifest, schedule, batch } = buildWindowSchedule(o, 2);
  return { manifest, schedule, batch };
}
export function replayTable(s: Schedule) {
  const { manifest, schedule, batch } = s;
  return {
    manifest,
    schedule,
    batch,
    work: (run: string) => s.select(run).workload,
  };
}
export function replayWindowV3(o: WindowOptions) {
  return replayTable(buildWindowSchedule(o, 3));
}
export const priorDisabledJudge = formalDigest({
  version: priorPairPolicy,
  judge: "DISABLED",
});
function buildWindowSchedule(o: WindowOptions, revision: 1 | 2 | 3 | 4) {
  const judge = revision === 4 ? disabledJudge : priorDisabledJudge;
  if (revision !== 4 && o.conditions.judge === disabledJudge)
    o = { ...o, conditions: { ...o.conditions, judge } };
  check(
    o.purpose === "window" && !("root" in o) && o.conditions.judge === judge,
    "H4_WINDOW_ONLY",
  );
  const w =
    revision === 1
      ? windowWorkload(o)
      : revision === 2
        ? windowWorkloadV2(o)
        : revision === 3
          ? windowWorkloadV3(o)
          : windowWorkloadV4(o);
  const runs = (["secretary", "prokbot"] as const).map((arm) => ({
    id: "W-" + arm,
    block: "W",
    branch: "W",
    arm,
    repeat: 1,
  }));
  return assemble(o, {
    historical: revision !== 4,
    ...(revision === 1
      ? {}
      : {
          windowVersion:
            revision === 2
              ? windowVersionV2
              : revision === 3
                ? windowVersionV3
                : windowVersion,
        }),
    runs,
    keys: [],
    work: new Map([["W", w]]),
    audit: null,
    materials: w.sha256,
    controls: judge,
    scorer: judge,
    protectedTexts: [],
    canaries: [],
  });
}

function validate(o: ScheduleOptions, historical = false) {
  check(
    /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(o.batch) &&
      /^[a-f0-9]{64}$/.test(o.seed),
    "H4_BATCH_ID",
  );
  const timing = opportunity(o, "frozen");
  const c = o.conditions;
  if ("windowPolicy" in c)
    check(
      !historical &&
        o.purpose === "window" &&
        c.windowPolicy === fixedWindowPolicy,
      "H4_WINDOW_POLICY",
    );
  const digest = (v: string) =>
    check(typeof v === "string" && /^[a-f0-9]{64}$/.test(v), "H4_CONDITIONS");
  [c.source, c.tooling, c.judge, c.policy, c.evidence].forEach(digest);
  check(
    (o.purpose === "window") ===
      (c.judge === (historical ? priorDisabledJudge : disabledJudge)) &&
      equal(Object.keys(c.arms).sort(), ["prokbot", "secretary"]),
    "H4_ARMS",
  );
  const { secretary, prokbot } = c.arms;
  check(
    secretary.profile.roles[0].effectiveWindow ===
      prokbot.profile.roles[0].effectiveWindow,
    "H4_SHARED_WINDOW",
  );
  for (const arm of ["secretary", "prokbot"] as const) {
    const a = c.arms[arm];
    [a.runtime, a.adapter, a.initial, a.prompts].forEach(digest);
    check(
      a.profile.arm === arm &&
        ["sandbox_mail", "sandbox_task_registry"].every((name) =>
          a.tools.includes(name),
        ),
      "H4_SANDBOX",
    );
  }
  const { maxDurationMs, maxSteps, deadline } = timing;
  check(
    [secretary, prokbot].every(
      (a) => (a.profile.workPolicy === workPolicy) === !historical,
    ) &&
      (historical ||
        o.route.kind === "fixture" ||
        (maxSteps === 180 && maxDurationMs === 180000)),
    "H4_POLICY_DRIFT",
  );
  return {
    conditions: structuredClone(c),
    timing: { maxDurationMs, maxSteps, deadline },
    route: structuredClone(o.route),
    idleMs: o.idleMs,
    backoffMs: o.backoffMs,
  };
}
const expected = {
  window: { runs: 2, within: 0, cross: 0, observations: 0 },
  preflight: { runs: 12, within: 56, cross: 0, observations: 56 },
  formal: { runs: 216, within: 798, cross: 12, observations: 810 },
};

export function assemble(o: ScheduleOptions, t: Table) {
  const { purpose, batch: label, seed } = o;
  const common = validate(o, t.historical);
  const campaign = t.historical ? priorPairPolicy : version;
  const { conditions, route, idleMs, backoffMs } = common;
  const { audit, materials, controls, scorer } = t;
  check(
    o.diagnostic === undefined ||
      (!t.historical && o.diagnostic === "issue8-diagnostic-v1"),
    "H4_TRACK",
  );
  const contract = {
    ...(o.diagnostic ? { diagnostic: o.diagnostic } : {}),
    version: campaign,
    ...(t.historical ? {} : { opportunityPolicy, workPolicy, approvalPolicy }),
    ...(t.windowVersion ? { windowVersion: t.windowVersion } : {}),
    purpose,
    ...common,
    audit,
    materials,
    controls,
    scorer,
  };
  const experiment = formalDigest(contract);
  const runs = t.runs.map(({ id, arm, repeat, branch, block }, index) => {
    const position = (index % 2) + 1;
    const order = repeat === 2 ? "PS" : "SP";
    const peer = t.runs[index % 2 ? index - 1 : index + 1];
    const w = t.work.get(branch);
    check(
      w &&
        arm !== "pi" &&
        order[position - 1] === (arm === "secretary" ? "S" : "P") &&
        peer.repeat === repeat &&
        peer.branch === branch,
      "H4_ROTATION",
    );
    const run = [label, purpose, id].join(".");
    const keys = w.items.map((q) => id + ":" + q.qid);
    const conditionSha256 = formalDigest({
      experiment,
      branch,
      repeat,
      order,
      work: w.sha256,
    });
    const domain = formalDigest({
      version: campaign,
      purpose,
      batch: label,
      run,
      arm,
      branch,
      repeat,
    });
    return {
      version: campaign,
      id,
      run,
      arm,
      branch,
      repeat,
      block,
      position,
      order,
      domain,
      keys,
      conditionSha256,
      inputs: w.sha256,
      actions: w.actions,
      opportunities: w.opportunities,
      cuts: w.cuts,
    };
  });
  const observations = t.keys.map(({ run: id, qid, arm, repeat }) => {
    check(arm !== "pi", "H4_ARM");
    if (!id) {
      check(
        purpose === "formal" && ["LD-M4-04", "TRK-SEP"].includes(qid),
        "H4_CROSS",
      );
      const key = ["cross", arm, repeat, qid].join(":");
      const bases = runs
        .filter((r) => r.arm === arm && r.repeat === repeat)
        .map((r) => r.conditionSha256);
      return {
        version: campaign,
        key,
        id: null,
        run: null,
        qid,
        arm,
        repeat,
        conditionSha256: formalDigest({ experiment, bases, qid, repeat }),
      };
    }
    const key = id + ":" + qid;
    const r = runs.find((x) => x.id === id);
    check(
      r && r.arm === arm && r.repeat === repeat && r.keys.includes(key),
      "H4_UNPLANNED",
    );
    return {
      version: campaign,
      key,
      id,
      run: r.run,
      qid,
      arm,
      repeat,
      conditionSha256: formalDigest({ condition: r.conditionSha256, qid }),
    };
  });
  const within = runs.flatMap((r) => r.keys);
  const denominators = {
    runs: runs.length,
    within: within.length,
    cross: observations.filter((r) => !r.run).length,
    observations: observations.length,
  };
  check(
    equal(denominators, expected[purpose]) &&
      equal(
        within,
        observations.filter((q) => q.run).map((q) => q.key),
      ) &&
      new Set(observations.map((q) => q.key)).size === observations.length &&
      new Set(runs.map((r) => r.run)).size === runs.length &&
      new Set(runs.map((r) => r.domain)).size === runs.length,
    "H4_DENOMINATORS",
  );
  const manifest = immutable({
    ...contract,
    batch: label,
    runs,
    observations,
    denominators,
  });
  const schedule = formalDigest(manifest);
  const batch = formalDigest({
    version: campaign,
    purpose,
    batch: label,
    schedule,
  });
  const lookup = new Map(runs.map((r) => [r.run, r]));
  const specs = new Map<string, FormalSpec>();
  for (const r of runs) {
    const w = t.work.get(r.branch)!;
    const { runtime, adapter, initial, prompts, ...settings } =
      conditions.arms[r.arm];
    const spec: FormalSpec = {
      schema: "formal-v1",
      ...("windowPolicy" in conditions
        ? { windowPolicy: conditions.windowPolicy }
        : {}),
      purpose,
      track: o.diagnostic ? "diagnostic" : "private",
      route,
      idleMs,
      backoffMs,
      plan: {
        schema: "measurement-v3",
        ...settings,
        ...(t.historical
          ? {}
          : {
              lifecyclePolicy: version,
              ...(t.windowVersion ? { windowVersion: t.windowVersion } : {}),
            }),
        arm: r.arm,
        sample: r.id,
        run: r.run,
        repeat: r.repeat,
        transport: "live",
        taskMode: "default",
        semanticTime: w.semanticTime,
        materials: [
          materials,
          ...w.steps.flatMap((s) =>
            s.action === "resource" ? [s.resource.id] : [],
          ),
        ],
        opportunities: w.opportunities.length
          ? w.opportunities
          : [
              {
                phase: "none",
                deadline: common.timing.deadline,
                maxSteps: 0,
                maxDurationMs: 0,
              },
            ],
        reset: { trigger: "never", maxCount: 0, carry: [] },
        hashes: {
          source: conditions.source,
          inputs: r.inputs,
          runtime,
          adapter,
          scorer,
        },
      },
      actions: r.actions,
      bindings: {
        batch,
        domain: r.domain,
        initial,
        prompts,
        materials,
        schedule,
        controls,
        evidence: conditions.evidence,
        policy: conditions.policy,
      },
    };
    assertFormalSpec(spec);
    specs.set(r.run, immutable(spec));
  }
  function select(run: string) {
    const row = lookup.get(run);
    check(row, "H4_RUN");
    const workload = t.work.get(row.branch)!;
    const spec = specs.get(run)!;
    return {
      row,
      spec,
      workload,
      ...wireGuard(workload, t.protectedTexts, [
        ...t.canaries,
        seed,
        run,
        row.id,
        schedule,
        batch,
      ]),
    };
  }
  return Object.freeze({
    manifest,
    schedule,
    batch,
    materials,
    scorer,
    controls,
    select,
  });
}
export type Schedule = ReturnType<typeof assemble>;
export type Manifest = Schedule["manifest"];
export type Selected = ReturnType<Schedule["select"]>;
