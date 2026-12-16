import { nativeEvidence } from "../secretary/native-store.ts";

export const windowSize = 300000;
import {
  workPolicy,
  approvalPolicy,
  opportunityPolicy,
} from "../../v3/pair.ts";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  assertLease,
  inventory,
  read,
  repository,
  requireThat as check,
  sha,
  type LeaseContext,
} from "../../../io.ts";

import {
  PAGED_RESOURCE_TOOL_V2,
  UNIFORM_SANDBOX_TOOLS,
} from "../../v2/sandbox-ledger.ts";
import {
  formalDigest,
  go,
  type CredentialRef,
  type FrozenFormal,
} from "../contract.ts";
import { parseObject } from "../wire.ts";
import { formalRoot, replay, sealFormal, verifyFormal } from "../journal.ts";
import { prepareFormal, type ExecutionOptions } from "../run.ts";
import { dependencies, parallelInventory } from "../secretary/inventory.ts";
import { secretaryInputs } from "../secretary/settings.ts";
import { timed, type RetryTiming } from "../../v3/secretary/retry-timing.ts";
import { executeSecretary } from "../secretary/index.ts";
import { executeProkbot, prokbotSettings } from "../prokbot/index.ts";
import { type Schedule, type Conditions, version } from "../schedule/index.ts";
import { area, privateJSON, pin, safe, fields } from "./store.ts";

export type Variant = "original" | "native-budget-v1";
export type Context = {
  dir: string;
  lease: LeaseContext;
  credential?: CredentialRef;
  recheck: () => void;
};
export const controls = {
  maxSteps: 180,
  maxDurationMs: 180000,
  idleMs: 120000,
  backoffMs: 1000,
};
function checkedArms(
  secretary: Conditions["arms"]["secretary"],
  prokbot: Conditions["arms"]["prokbot"],
) {
  const tools = [...UNIFORM_SANDBOX_TOOLS, PAGED_RESOURCE_TOOL_V2].map(
    (t) => t.name,
  );
  check(
    equal(tools, secretary.tools) &&
      equal(tools, prokbot.tools) &&
      prokbot.permissions.includes("resource-pages-v2") &&
      secretary.permissions.includes("task-default"),
    "FORMAL_HOST_POLICY",
  );
  return { secretary, prokbot };
}
export type ReadArms = (variant: Variant) => Conditions["arms"];
export function conditions(
  source: string,
  variant: Variant,
  policy: unknown,
  judge: string,
  readArms: ReadArms,
): Conditions {
  const base = path.join(repository, "test_case/online/benchmark");
  return {
    source,
    judge,
    arms: readArms(variant),
    tooling: formalDigest({
      host: inventory(path.join(base, "measurement/formal")),
      secretary: inventory(path.join(base, "measurement/v3/secretary")),
      io: sha(read(path.join(base, "io.ts"))),
      cli: sha(read(path.join(base, "cli.ts"))),
    }),
    policy: formalDigest({
      version,
      variant,
      policy,
      go,
      controls,
      resources: "resource-pages-v2",
      workPolicy,
      approvalPolicy,
      opportunityPolicy,
      task: "default",
    }),
    evidence: nativeEvidence,
  };
}
export function serviceVersion(raw: string, stream: boolean) {
  const frames = stream
    ? raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:") && l.slice(5).trim() !== "[DONE]")
        .map((l) => parseObject(l.slice(5)))
    : [parseObject(raw)];
  const versions = new Set<string>();
  for (const f of frames)
    if (f.model_version != null) {
      check(
        typeof f.model_version === "string" && f.model_version.trim(),
        "FORMAL_INVALID_VERSION",
      );
      versions.add(f.model_version);
    }
  check(versions.size <= 1, "FORMAL_SERVICE_VERSION_DRIFT");
  return [...versions][0] ?? "UNKNOWN";
}
export function readPin<T>(dir: string, name: string) {
  return privateJSON<T>(path.join(dir, name + ".json"));
}
export function exists(dir: string, name: string) {
  return fs.existsSync(path.join(dir, name + ".json"));
}
export function active(c: Context) {
  assertLease(c.lease, area);
  check(
    process.env.BENCHMARK_DISABLE_JUDGE === "1" &&
      !process.env.BENCHMARK_DISABLE_TARGET,
    "FORMAL_HOST_LANE",
  );
  c.recheck();
}
export function stage(c: Context, schedule: Schedule) {
  active(c);
  const current = (id: string, readArms: ReadArms, trace?: RetryTiming) => {
    timed(trace, "hostAfter", () => active(c));
    const arms = timed(trace, "conditions", () => readArms("native-budget-v1"));
    timed(trace, "manifest", () =>
      check(
        equal(arms, schedule.manifest.conditions.arms),
        "UNIT_DRIVER_DRIFT",
      ),
    );
    return schedule.select(id).spec;
  };

  async function retryCurrent(
    id: string,
    signal: AbortSignal,
    trace: RetryTiming,
  ) {
    trace.time("hostBefore", () => {
      active(c);
    });
    const variant =
      schedule.manifest.conditions.arms.prokbot.prokbotBuild?.variant;
    check(
      variant === "original" || variant === "native-budget-v1",
      "FORMAL_HOST_VARIANT",
    );
    trace.begin("parallel");
    let joined;
    try {
      joined = await parallelInventory(
        () => ({
          finish: trace.time("secretary", () => secretaryInputs(windowSize)),
          prokbot: trace.time(
            "prokbot",
            () => schedule.manifest.conditions.arms.prokbot,
          ),
        }),
        signal,
        trace,
      );
    } catch (error) {
      trace.end("parallel", true);
      throw error;
    }
    trace.end("parallel");
    const { other, list } = joined;
    const arms = trace.time("join", () =>
      checkedArms(other.finish(list), other.prokbot),
    );
    let used = false;
    return () => {
      const spec = current(
        id,
        (requested) => {
          check(!used && requested === variant, "FORMAL_HOST_VARIANT");
          used = true;
          return arms;
        },
        trace,
      );
      check(used, "FORMAL_HOST_JOIN");
      return spec;
    };
  }
  return {
    schedule,
    current: (id: string, trace?: RetryTiming) =>
      current(
        id,
        (variant) => {
          const arms = schedule.manifest.conditions.arms;
          return schedule.select(id).spec.plan.arm === "secretary"
            ? checkedArms(
                secretaryInputs(windowSize)(dependencies()),
                arms.prokbot,
              )
            : checkedArms(arms.secretary, prokbotSettings(variant, windowSize));
        },
        trace,
      ),
    retryCurrent,
  };
}
export type Stage = ReturnType<typeof stage>;
export type Receipt = {
  id: string;
  freeze: string;
  digest: string;
  result: string;
};
export function recorded(dir: string, id: string, schedule: Schedule) {
  const r = readPin<Receipt>(dir, id + "-seal");
  fields(r, ["id", "digest", "result", "freeze"]);
  check(
    typeof r.digest === "string" && /^[a-f0-9]{64}$/.test(r.digest),
    "FORMAL_HOST_DIGEST",
  );
  const v = verifyFormal(formalRoot(id), r.digest);
  const frozen = readPin<FrozenFormal>(dir, id + "-freeze");
  check(
    r.id === id &&
      frozen.freeze === r.freeze &&
      equal(v.frozen, frozen) &&
      equal(frozen.spec, schedule.select(id).spec) &&
      r.result === v.seal.result,
    "FORMAL_HOST_SEAL",
  );
  return v;
}
export async function work(c: Context, s: Stage, id: string) {
  active(c);
  const root = formalRoot(id);
  check(!fs.existsSync(root), "UNIT_ALREADY_TOUCHED");
  const options = {
    id,
    current: () => {
      return s.current(id);
    },
    retryCurrent: (signal: AbortSignal, trace: RetryTiming) => {
      return s.retryCurrent(id, signal, trace);
    },
    credential: c.credential,
  };
  const prepared = await prepareFormal(options);
  pin(c.dir, id + "-freeze", prepared);
  const h = replay(root),
    freeze = h.frozen.freeze;
  const { plan } = h.frozen.spec;
  check(equal(h.frozen.spec, s.schedule.select(id).spec), "FORMAL_HOST_RUN");
  check(
    h.state === "READY" &&
      h.head.count === 0 &&
      h.frozen.freeze === prepared.freeze,
    "UNIT_ALREADY_TOUCHED",
  );
  {
    const mode = "run";
    const execute =
      plan.arm === "secretary" ? executeSecretary : executeProkbot;
    const call: ExecutionOptions = {
      ...options,

      freeze,
      checkResponse(raw, stream) {
        const returned = serviceVersion(raw, stream);
        if (exists(c.dir, "work-version"))
          check(
            readPin<{ returned: string }>(c.dir, "work-version").returned ===
              returned,
            "FORMAL_SERVICE_VERSION_DRIFT",
          );
        pin(c.dir, "work-version", { returned });
      },
    };
    try {
      const result = await execute(call, mode, s.schedule);
      if (result.paused) {
        const paused = replay(root);
        check(
          paused.state === "PAUSED" &&
            !paused.owners.size &&
            !paused.failure &&
            !paused.pending,
          "FORMAL_STOP_UNCONFIRMED",
        );
        return null;
      }
    } catch (error) {
      const after = replay(root, true);
      if (
        after.state === "PAUSED" &&
        !after.pending &&
        !after.failure &&
        !after.owners.size
      )
        return null;
      if (!exists(c.dir, id + "-failure"))
        pin(c.dir, id + "-failure", {
          ...safe(error),
          first: after.failure,
          head: after.head,
          pending: after.pending,
        });
      if (after.state !== "FAILED" || after.owners.size) throw error;
    }
  }
  const end = replay(root);
  check(["FAILED", "FINISHED"].includes(end.state), "FORMAL_HOST_NOT_STOPPED");
  const seal = exists(root, "seal")
    ? verifyFormal(root)
    : await sealFormal(
        id,
        freeze,
        end.state === "FAILED" ? { incomplete: true } : undefined,
      );
  pin(c.dir, id + "-seal", {
    id,
    freeze,
    digest: seal.digest,
    result: seal.seal.result,
  } satisfies Receipt);
  return recorded(c.dir, id, s.schedule);
}
