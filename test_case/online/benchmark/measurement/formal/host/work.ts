import { reserve, registered } from "./registry.ts";
import { selected } from "./core.ts";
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
import { sourceFingerprint } from "../../v3/source.ts";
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
import {
  formalRoot,
  replay,
  sealFormal,
  stopFormal,
  verifyFormal,
} from "../journal.ts";
import { prepareFormal, type ExecutionOptions } from "../run.ts";
import { dependencies, parallelInventory } from "../secretary/inventory.ts";
import { secretaryInputs } from "../secretary/settings.ts";
import { timed, type RetryTiming } from "../../v3/secretary/retry-timing.ts";
import { executeSecretary } from "../secretary/index.ts";
import { executeProkbot, prokbotSettings } from "../prokbot/index.ts";
import {
  type Schedule,
  type Conditions,
  type ScheduleOptions,
  compileSchedule,
  version,
} from "../schedule/index.ts";
import { area, privateJSON, pin, safe, fields } from "./store.ts";

export type Variant = "original" | "native-budget-v1";
export type Context = {
  dir: string;
  lease: LeaseContext;
  credential?: CredentialRef;
  recheck: () => void;
  pausePreflight?: boolean;
  origin?: (id: string) => string;
};
export const controls = {
  maxSteps: 180,
  maxDurationMs: 180000,
  idleMs: 120000,
  backoffMs: 1000,
};
export function settings(variant: Variant, trace?: RetryTiming) {
  const finish = timed(trace, "secretary", () =>
    secretaryInputs(selected.window),
  );
  const list = timed(trace, "dependencies", dependencies);
  const secretary = timed(trace, "join", () => finish(list));
  const prokbot = timed(trace, "prokbot", () =>
    prokbotSettings(variant, selected.window),
  );
  return checkedArms(secretary, prokbot);
}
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
  readArms: ReadArms = settings,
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
    evidence: formalDigest({
      version,
      schema: "formal-seal-v1",
      receipts: [
        "capture",
        "formal.route",
        "formal.opportunity",
        "formal.observation",
        "formal.call",
      ],
      page: "resource-pages-v2",
    }),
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
export function summary(id: string) {
  const root = formalRoot(id);
  if (!fs.existsSync(root)) return { id, state: "UNSENT" };
  const h = replay(root, true);
  const counts: Record<string, number> = {};
  for (const w of h.wire.values())
    counts[w.status] = (counts[w.status] ?? 0) + 1;
  return {
    id,
    state: h.state,
    head: h.head.digest,
    events: h.head.count,
    domain: h.frozen.spec.bindings.domain,
    starts: h.starts,
    lastCheckpoint: h.checkpoints.at(-1)?.at ?? null,
    action: h.frozen.spec.actions[h.cursor]?.phase ?? null,
    freeze: h.frozen.freeze,
    cursor: h.cursor,
    total: h.frozen.spec.actions.length,
    owners: [...h.owners],
    pending: h.pending,
    wire: counts,
    first: h.failure,
    seal: exists(root, "seal") ? sha(read(path.join(root, "seal.json"))) : null,
  };
}
export function stop(ids: string[]) {
  const running = ids.filter(
    (id) =>
      fs.existsSync(formalRoot(id)) &&
      replay(formalRoot(id), true).state === "ACTIVE",
  );
  check(running.length === 1, "FORMAL_NOT_ACTIVE");
  return { id: running[0], ...stopFormal(running[0]) };
}
export function stage(
  c: Context,
  name: string,
  rebuild: (readArms?: ReadArms) => ScheduleOptions,
) {
  active(c);
  const options = rebuild(),
    schedule = compileSchedule(options),
    filename = name + "-manifest";
  const manifest = {
    options,
    schedule: schedule.schedule,
    manifest: schedule.manifest,
  };
  pin(c.dir, filename, manifest);
  const hash = sha(read(path.join(c.dir, filename + ".json")));
  const checkManifest = () =>
    check(
      sha(read(path.join(c.dir, filename + ".json"))) === hash,
      "FORMAL_HOST_SCHEDULE",
    );
  // Both paths rebuild from the identical closure, including admission, policy
  // and tool inventory. A prepared pair may be consumed once, at this join only.
  const current = (id: string, readArms?: ReadArms, trace?: RetryTiming) => {
    timed(trace, "hostAfter", () => active(c));
    const inputs = timed(trace, "conditions", () => rebuild(readArms));
    const fresh = timed(trace, "compile", () => compileSchedule(inputs));
    // Live H2 independently recomputes the recursive source fingerprint on each refresh.
    if (options.route.kind === "fixture")
      timed(trace, "source", () =>
        check(
          sourceFingerprint().sha256 === fresh.manifest.conditions.source,
          "FORMAL_CHECKOUT",
        ),
      );
    timed(trace, "manifest", () => {
      check(fresh.schedule === schedule.schedule, "FORMAL_HOST_SCHEDULE");
      checkManifest();
    });
    return fresh.select(id).spec;
  };

  async function retryCurrent(
    id: string,
    signal: AbortSignal,
    trace: RetryTiming,
  ) {
    trace.time("hostBefore", () => {
      active(c);
      checkManifest();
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
          finish: trace.time("secretary", () =>
            secretaryInputs(selected.window),
          ),
          prokbot: trace.time("prokbot", () =>
            prokbotSettings(variant, selected.window),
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
      current(id, (variant) => settings(variant, trace), trace),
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
export async function work(
  c: Context,
  s: Stage,
  id: string,
  resuming: boolean,
) {
  active(c);
  const origin = c.origin?.(id) ?? id;
  reserve(c.dir, s.schedule, id, origin);
  const root = formalRoot(id);
  const options = {
    id,
    current: () => {
      registered(c.dir, s.schedule, id, origin);
      return s.current(id);
    },
    retryCurrent: (signal: AbortSignal, trace: RetryTiming) => {
      registered(c.dir, s.schedule, id, origin);
      return s.retryCurrent(id, signal, trace);
    },
    credential: c.credential,
  };
  if (!fs.existsSync(root)) {
    check(
      !exists(c.dir, id + "-freeze") && !exists(c.dir, id + "-seal"),
      "FORMAL_HOST_MISSING_RUN",
    );
    const frozen = await prepareFormal(options);
    pin(c.dir, id + "-freeze", frozen);
  }
  const h = replay(root),
    freeze = h.frozen.freeze;
  const { plan } = h.frozen.spec;
  check(equal(h.frozen.spec, s.schedule.select(id).spec), "FORMAL_HOST_RUN");
  // Abort/crash before publishing a freeze is recoverable only for a pristine READY domain.
  if (h.state === "READY" && h.head.count === 0)
    pin(c.dir, id + "-freeze", h.frozen);
  check(equal(h.frozen, readPin(c.dir, id + "-freeze")), "FORMAL_HOST_FREEZE");
  pin(c.dir, "work-account", { auth: h.frozen.auth });
  if (exists(c.dir, id + "-seal")) return recorded(c.dir, id, s.schedule);
  if (
    !exists(root, "seal") &&
    ["READY", "PAUSED", "ACTIVE"].includes(h.state)
  ) {
    const mode = h.state === "READY" ? "run" : "resume";
    check(mode === "run" || resuming, "FORMAL_HOST_RESUME_REQUIRED");
    const execute =
      plan.arm === "secretary" ? executeSecretary : executeProkbot;
    const call: ExecutionOptions = {
      ...options,
      pausePreflight: c.pausePreflight,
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
