import { inspectInstalledBuild } from "../../../prokbot/variant.ts";
/** The manifest is the denominator. No judge, calibration run, or previous score
 * is consulted here. Each arm consumes its name before the first driver call. */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import {
  assertLease,
  lease,
  repository,
  requireThat as check,
  read,
  sha,
  syncDir,
} from "../../../io.ts";
import {
  sourceFingerprint,
  verifyUnitCore,
  unitCore,
} from "../../v3/source.ts";
import {
  formalDigest as hash,
  validRef,
  go,
  type CredentialRef,
  type FormalSpec,
} from "../contract.ts";
import { workIdentity } from "../authorization.ts";
import { formalRoot, replay } from "../journal.ts";
import {
  compileSchedule,
  type PrivateOptions,
  type Schedule,
} from "../schedule/index.ts";
import { prokbotSettings, settingsForBuild } from "../prokbot/settings.ts";
import { secretarySettings } from "../secretary/settings.ts";
import {
  area,
  folder,
  create,
  fields,
  owned,
  privateJSON,
  pin,
  safe,
} from "./store.ts";
import {
  conditions,
  controls,
  readPin,
  stage,
  work,
  windowSize,
} from "./work.ts";

export const materialsRoot = path.join(
  repository,
  ".local/benchmark/issue8-materials/G",
);
const policy = "issue8-units-v1";
const variant = "native-budget-v1";
// Public build digests of the revised W16 target. The local runtime fingerprint
// also binds the local installation. Its absence leaves just P unavailable.
const image = {
  variant,
  hostImageId:
    "sha256:2e0c06e342fb7a23991f16c48df0a71569cd9ec5812b7253924655aad452cbcd",
  manifestSha256:
    "934bec070dcfd2d62ef5eee09914f812386067b7ffeef927bf633d1000904f6a",
} as const;
type Config = {
  batch: string;
  semanticTime: string;
  deadline: string;
  route: FormalSpec["route"];
  credential?: CredentialRef;
};
function validate(c: Config) {
  const live = c.route.kind === "go";
  fields(c, [
    "batch",
    "semanticTime",
    "deadline",
    "route",
    ...(live ? ["credential"] : []),
  ]);
  fields(c.route, live ? ["kind"] : ["kind", "endpoint"]);
  if (live) validRef(c.credential!);
  check(
    typeof c.batch === "string" &&
      [c.deadline, c.semanticTime].every(
        (x) => typeof x === "string" && new Date(x).toISOString() === x,
      ) &&
      c.deadline > c.semanticTime,
    "UNIT_CONFIG",
  );
  folder(c.batch);
}
function prepare(config: Config) {
  validate(config);
  const source = sourceFingerprint(),
    core = verifyUnitCore();
  const { batch, semanticTime, deadline, route } = config;
  let unavailable: string | null = null;
  let fingerprint: string;
  try {
    fingerprint = build().fingerprint;
  } catch (error) {
    unavailable = safe(error).reason;
    fingerprint = hash({ unavailable });
  }
  const arms = {
    secretary: secretarySettings(windowSize),
    prokbot: settingsForBuild({ ...image, fingerprint }, windowSize),
  };
  const seed = randomBytes(32).toString("hex");
  const settings = conditions(
    source.sha256,
    variant,
    { policy, config: hash(config), core },
    hash({ policy, mode: "offline" }),
    () => arms,
  );
  const options: PrivateOptions = {
    purpose: "formal",
    batch,
    semanticTime,
    deadline,
    seed,
    route,
    root: materialsRoot,
    conditions: settings,
    ...controls,
  };
  const { manifest } = compileSchedule(options);
  const { root, ...portable } = options;
  return {
    policy,
    config,
    source,
    core,
    unavailable,
    options: portable,
    manifest,
  };
}
export function build() {
  const build =
    process.env.BENCHMARK_DISABLE_TARGET === "1"
      ? inspectInstalledBuild(variant)
      : prokbotSettings(variant, windowSize).prokbotBuild!;
  check(
    build.hostImageId === image.hostImageId &&
      build.manifestSha256 === image.manifestSha256,
    "UNIT_P_BUILD",
  );
  return { fingerprint: build.fingerprint };
}
export function plan(file: string) {
  return lease(area, async (owner) => {
    const data = prepare(privateJSON<Config>(path.resolve(file)));
    assertLease(owner, area);
    const batch = data.config.batch;
    const dir = create(batch);
    const digest = pin(dir, "plan", data);
    pin(dir, "identity", { digest });
    return {
      batch,
      digest,
      prokbotUnavailable: data.unavailable,
      core: data.core.commit,
      model: go.announced,
      variant,
      window: windowSize,
      ...data.manifest.denominators,
      fixture: data.config.route.kind === "fixture",
    };
  });
}
export function open(batch: string) {
  const dir = folder(batch);
  const { digest } = readPin<{ digest: string }>(dir, "identity");
  const pathToPlan = path.join(dir, "plan.json");
  const recheck = () =>
    check(sha(read(pathToPlan)) === digest, "UNIT_PLAN_DRIFT");
  const data = readPin<ReturnType<typeof prepare>>(dir, "plan");
  recheck();
  const { config, options, manifest, core, source } = data;
  validate(config);
  const schedule = compileSchedule({ ...options, root: materialsRoot });
  check(
    data.policy === policy &&
      core.commit === unitCore &&
      batch === config.batch &&
      batch === options.batch &&
      options.purpose === "formal" &&
      !options.diagnostic &&
      equal(config.route, options.route) &&
      equal(schedule.manifest, manifest) &&
      manifest.conditions.source === source.sha256 &&
      manifest.runs.length === 216 &&
      manifest.observations.length === 810,
    "UNIT_PLAN_INVALID",
  );
  return {
    dir,
    digest,
    config,
    options,
    schedule,
    recheck,
    source,
    core,
    unavailable: data.unavailable,
  };
}
export type Batch = ReturnType<typeof open>;
export type Slot = Schedule["manifest"]["runs"][number];
export const slotPath = (dir: string, r: Pick<Slot, "run">) =>
  path.join(dir, r.run);
function stopped(run: string) {
  const root = formalRoot(run);
  if (!fs.existsSync(root)) return true;
  const state = replay(root, true);
  return !state.owners.size && state.state !== "ACTIVE";
}
type Terminal = {
  state: "COMPLETE" | "INCOMPLETE" | "INTERRUPTED";
  seal: string | null;
  first: string | null;
};
export async function dispatch(
  dir: string,
  runs: readonly Pick<Slot, "run">[],
  limit: number,
  invoke: (id: string, dir: string) => Promise<Terminal>,
  before: () => void,
  safeToAdvance = stopped,
) {
  check(Number.isSafeInteger(limit) && limit > 0, "UNIT_LIMIT");
  const results = [];
  for (const r of runs) {
    const d = slotPath(dir, r);
    if (fs.existsSync(d)) {
      if (!fs.existsSync(path.join(d, "end.json")))
        check(safeToAdvance(r.run), "UNIT_OWNER_UNCERTAIN");
      continue;
    }
    if (results.length >= limit) break;
    before();
    fs.mkdirSync(d, { mode: 0o700 });
    syncDir(dir);
    let terminal: Terminal;
    try {
      terminal = await invoke(r.run, d);
    } catch (error) {
      const failure = safe(error);
      pin(d, "failure", failure);
      check(safeToAdvance(r.run), "UNIT_OWNER_UNCERTAIN");
      terminal = { state: "INTERRUPTED", seal: null, first: failure.reason };
    }
    pin(d, "end", terminal);
    results.push({ run: r.run, ...terminal });
    if (terminal.first === "FORMAL_QUOTA_BLOCKED") break;
  }
  return results;
}

export async function run(batch: string, limit: number) {
  return lease(area, async (owner) => {
    const b = open(batch);
    const { config, dir, schedule, digest } = b;
    check(
      process.env.BENCHMARK_DISABLE_JUDGE === "1" &&
        !process.env.BENCHMARK_DISABLE_TARGET,
      "UNIT_WORK_LANE",
    );
    check(equal(sourceFingerprint(), b.source), "UNIT_SOURCE_DRIFT");
    const auth = () =>
      config.credential ? workIdentity(config.credential) : null;
    const account = auth();
    pin(dir, "account", { account });
    const recheck = () => {
      assertLease(owner, area);
      b.recheck();
      check(Date.now() < Date.parse(config.deadline), "UNIT_EXPIRED");
      check(account === auth(), "UNIT_ACCOUNT_DRIFT");
    };
    const deferred: Record<string, string> = {};
    const pending = schedule.manifest.runs;
    for (const arm of ["secretary", "prokbot"] as const) {
      if (
        !pending.some((r) => r.arm === arm && !fs.existsSync(slotPath(dir, r)))
      )
        continue;
      try {
        if (arm === "secretary")
          check(
            equal(verifyUnitCore(), b.core) &&
              equal(
                secretarySettings(windowSize),
                schedule.manifest.conditions.arms.secretary,
              ),
            "UNIT_CORE_DRIFT",
          );
        else
          check(
            !b.unavailable &&
              schedule.manifest.conditions.arms.prokbot.runtime ===
                build().fingerprint,
            "UNIT_P_BUILD",
          );
      } catch (e) {
        deferred[arm] = safe(e).reason;
      }
    }
    const results = await dispatch(
      dir,
      pending.filter((r) => !deferred[r.arm]),
      limit,
      async (id, slot) => {
        if (schedule.select(id).spec.plan.arm === "secretary")
          check(equal(verifyUnitCore(), b.core), "UNIT_CORE_DRIFT");
        const c = {
          dir: slot,
          lease: owner,
          credential: config.credential,
          recheck,
        };
        const v = await work(c, stage(c, schedule), id);
        if (!v) return { state: "INTERRUPTED", first: "PAUSED", seal: null };
        return {
          state: v.seal.result === "COMPLETE" ? "COMPLETE" : "INCOMPLETE",
          seal: v.digest,
          first: v.failure?.reason ?? null,
        };
      },
      recheck,
    );
    return {
      batch,
      digest,
      fixture: config.route.kind === "fixture",
      attempted: results.length,
      deferred,
      results,
    };
  });
}
