import { selected } from "../formal/host/core.ts";
/** Scripted complete-system preflights only. No live transport, smoke dispatch or external judge. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { Type as T, type Static } from "typebox";
import { Check } from "typebox/value";
import {
  deploymentGuard,
  inventory,
  read,
  repository,
  requireThat,
  sha,
} from "../../io.ts";
import { prokBotMemoryObserverSourceDigests } from "../../prokbot/runtime.ts";
import { pgBinary } from "../../postgres.ts";
import {
  arms,
  candidates,
  policies,
  pressureShape,
  assertInstant,
  type Arm,
  type Delivery,
  type Plan,
} from "./contract.ts";
import {
  windowVersion,
  windowVersionV2,
  windowVersionV3,
} from "../formal/schedule/window.ts";
import {
  pairProfile,
  pairPolicy,
  priorPairPolicy,
  isP4Window,
  firstWindow,
} from "./pair.ts";
import { pairReply, pairWorkload } from "./pair-workload.ts";
import { freezePlan } from "./config.ts";
import { sourceFingerprint } from "./source.ts";
import {
  checkRoutes,
  compilePrivate,
  privateFixture,
  privatePreflight,
  routeCases,
} from "./grading/index.ts";
import {
  compileLongMem,
  loadLongMem,
  longMemScorer,
  prepareLongMemScore,
  type LongMemCorpus,
} from "./longmem/index.ts";
import { buildTrajectory, type Step } from "./lifecycle/index.ts";
import { readbackScript } from "./secretary/readback.ts";
import * as S from "./secretary/index.ts";
import * as N from "./native/index.ts";
import { synthesis } from "./native/synthesis.ts";
import { resolveBuild, type Build, type Resolver } from "./native/variant.ts";
import {
  startCapture,
  type Run,
  type Position,
  type ScriptRequest,
} from "./runtime/index.ts";

const sample = T.Object(
  {
    arm: T.Enum(arms),
    lifecyclePolicy: T.Optional(T.Enum(policies)),
    prokbotVariant: T.Optional(T.Literal("native-budget-v1")),
    scenario: T.Enum([
      "pair",
      "window",
      "routes",
      "default",
      "strict",
      "dev",
      "lifecycle",
    ]),
    window: T.Union([
      T.Enum(candidates),
      T.Integer({ minimum: firstWindow, maximum: 1000000 }),
      T.Literal("native"),
    ]),
    summaryThreshold: T.Optional(T.Integer({ minimum: 1 })),
    restartRead: T.Optional(T.Literal(true)),
    pressureTurns: T.Optional(T.Integer({ minimum: 0 })),
    rowsPerTurn: T.Optional(T.Integer({ minimum: 1 })),
    maxSteps: T.Integer({ minimum: 0 }),
    maxDurationMs: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
const schema = T.Object(
  {
    schema: T.Literal("measurement-v3-preflight-1"),
    transport: T.Literal("scripted"),
    runtime: T.Literal("pinned-local"),
    semanticTime: T.String(),
    deadline: T.String(),
    windowVersion: T.Optional(
      T.Union([
        T.Literal(windowVersionV2),
        T.Literal(windowVersionV3),
        T.Literal(windowVersion),
      ]),
    ),
    pairSeed: T.Optional(T.String({ pattern: "^[a-f0-9]{64}$" })),
    privateRoot: T.Optional(T.String()),
    longMemRoot: T.Optional(T.String()),
    samples: T.Array(sample, { minItems: 1, uniqueItems: true }),
  },
  { additionalProperties: false },
);
export type Config = Static<typeof schema>;
export type Sample = Static<typeof sample>;
export type Frame = S.Frame | N.Frame;
export const digest = (value: unknown) => sha(JSON.stringify(value));
export function local(input: string) {
  const full = path.resolve(repository, input);
  requireThat(
    input === full || input === path.relative(repository, full),
    "V3_PATH_ALIAS",
  );
  deploymentGuard(repository, full);
  requireThat(
    full !== path.join(repository, ".local/benchmark"),
    "V3_DEDICATED_ROOT",
  );
  return full;
}
export function profile(s: Sample) {
  const mode = s.window === "native" ? "native" : "experimental";
  const window =
    s.window === "native" ? (s.arm === "prokbot" ? 32768 : 1000000) : s.window;
  if (s.scenario === "pair") {
    const p = pairProfile(s.arm, window, s.prokbotVariant);
    return s.arm === "prokbot" ? N.validateNative(p) : p;
  }
  const p =
    s.arm === "secretary"
      ? S.secretaryProfile(window, mode)
      : N.nativeProfile(s.arm, window, mode);
  if (s.summaryThreshold !== undefined) {
    requireThat(
      p.arm !== "secretary" && mode === "experimental",
      "V3_THRESHOLD_OVERRIDE",
    );
    p.summaryThreshold = s.summaryThreshold;
    N.validateNative(p);
  }
  if (s.prokbotVariant) {
    p.prokbotVariant = s.prokbotVariant;
    N.validateNative(p);
  }
  return p;
}
/** Only a new W4 pair template may omit the ProkBot window. Materialize
 * before freezing so replay always reads an explicit value. Old scenarios
 * retain their own settings and "native" continues to mean native. */
function newPairDefaults(input: unknown) {
  if (
    !input ||
    typeof input !== "object" ||
    !("windowVersion" in input) ||
    input.windowVersion !== windowVersion ||
    !("samples" in input) ||
    !Array.isArray(input.samples)
  )
    return input;
  return {
    ...input,
    samples: input.samples.map((s) =>
      s?.arm === "prokbot" &&
      s.scenario === "pair" &&
      !Object.hasOwn(s, "window")
        ? { ...s, window: firstWindow }
        : s,
    ),
  };
}
export function parseConfig(input: unknown): Config {
  const value = newPairDefaults(input);
  requireThat(Check(schema, value), "V3_PREFLIGHT_CONFIG");
  assertInstant(value.semanticTime);
  assertInstant(value.deadline);
  if (value.privateRoot) local(value.privateRoot);
  if (value.longMemRoot) local(value.longMemRoot);
  const variants = new Set(
    value.samples
      .filter((s) => s.arm === "prokbot")
      .map((s) => s.prokbotVariant ?? "original"),
  );
  requireThat(variants.size <= 1, "V3_MIXED_BUILDS");
  if (
    value.pairSeed !== undefined ||
    value.windowVersion !== undefined ||
    value.samples.some((s) => s.scenario === "pair")
  ) {
    const first = value.samples[0];
    requireThat(
      value.pairSeed &&
        value.privateRoot === undefined &&
        value.longMemRoot === undefined &&
        value.samples.every(
          (s) =>
            s.scenario === "pair" &&
            s.window !== "native" &&
            s.window === first.window &&
            isP4Window(s.window) === (value.windowVersion === windowVersion) &&
            (!isP4Window(s.window) || s.maxSteps === 180) &&
            s.maxSteps === first.maxSteps &&
            s.maxSteps >= 26 &&
            s.maxDurationMs === s.maxSteps * 1000 &&
            !s.lifecyclePolicy &&
            !s.restartRead &&
            s.rowsPerTurn === undefined &&
            s.pressureTurns === undefined &&
            s.summaryThreshold === undefined,
        ) &&
        new Set(value.samples.map((s) => s.arm)).size === value.samples.length,
      "RB_CONFIG",
    );
    value.samples.forEach(profile);
    return value;
  }
  for (const s of value.samples) {
    requireThat(
      s.window === "native" || !isP4Window(s.window),
      "V3_WINDOW_CANDIDATE",
    );
    const policy = s.lifecyclePolicy;
    if (policy || s.prokbotVariant) {
      requireThat(
        s.window === 100000 &&
          (s.arm === "secretary" || s.summaryThreshold === 68000) &&
          (!s.prokbotVariant ||
            (s.arm === "prokbot" &&
              (policy || s.scenario === "window" || s.scenario === "routes"))),
        "V3_VARIANT_SCOPE",
      );
    }
    if (policy) {
      const short = policy === "synthesis-check-v1",
        [turns, rows] = pressureShape[policy];
      requireThat(
        s.scenario === "lifecycle" &&
          (s.arm === "prokbot" || policy === "paired-v1") &&
          (!short || !!s.prokbotVariant) &&
          value.semanticTime === "2026-12-13T01:00:00.000Z" &&
          value.deadline === "2030-01-01T00:00:00.000Z" &&
          s.pressureTurns === turns &&
          s.rowsPerTurn === rows &&
          (s.arm === "prokbot"
            ? s.maxSteps >= (short ? 90 : 26) &&
              s.maxSteps <= 90 &&
              s.maxDurationMs === s.maxSteps * 1000
            : s.arm === "pi"
              ? s.maxSteps === 2 && s.maxDurationMs === 5000
              : s.maxSteps === 3 && s.maxDurationMs === 90000),
        "V3_POLICY_SCOPE",
      );
    }
    profile(s);
    requireThat(
      (!["default", "strict"].includes(s.scenario) || s.arm === "secretary") &&
        (s.scenario !== "routes" || !!value.privateRoot) &&
        (s.scenario !== "dev" || !!value.longMemRoot) &&
        (!s.restartRead || (s.scenario === "dev" && s.arm === "secretary")) &&
        (s.scenario === "lifecycle" ||
          (s.pressureTurns === undefined && s.rowsPerTurn === undefined)) &&
        (s.maxSteps === 0) === (s.maxDurationMs === 0),
      "V3_SCENARIO",
    );
  }
  return value;
}
export function safeReason(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  return /^[A-Z][A-Z0-9_]{1,90}$/.test(message)
    ? message
    : "V3_RUNTIME_FAILURE";
}

const here = fileURLToPath(new URL(".", import.meta.url));
function adapterHash(arm: Arm) {
  return digest([
    inventory(path.join(here, arm === "secretary" ? "secretary" : "native")),
    inventory(path.join(here, "runtime")),
    inventory(path.join(here, "lifecycle")),
    ...(arm === "prokbot"
      ? [
          prokBotMemoryObserverSourceDigests(false, true),
          ...["prokbot", "operator", "measurement/v2"].map((dir) =>
            inventory(path.join(here, "../..", dir)),
          ),
        ]
      : []),
    ...[
      "runner.ts",
      "pair.ts",
      "pair-workload.ts",
      "../formal/schedule/window.ts",
      "../formal/schedule/workload.ts",
      "contract.ts",
      "config.ts",
      "operator.ts",
      "report.ts",
    ].map((name) => sha(read(path.join(here, name)))),
  ]);
}
function runtimeHash(arm: Arm) {
  return arm === "secretary"
    ? digest([
        process.version,
        process.platform,
        process.arch,
        ...["postgres", "initdb", "pg_ctl"].map((n) => sha(read(pgBinary(n)))),
      ])
    : N.nativeRuntime(arm);
}
function privateInputs(directory: string) {
  const {
    inputs,
    hashes,
    versions,
    full,
    selected,
    tier,
    pkg,
    scorer,
    canaries,
  } = compilePrivate(local(directory));
  return {
    inputs,
    hashes,
    versions,
    full,
    selected,
    tier,
    pkg,
    scorer,
    canaries,
    controls: privatePreflight(pkg),
  };
}
export function compileInputs(config: Config, run: string) {
  // Keep old manifests readable. No dispatch or resume on a retired workload.
  requireThat(
    !config.pairSeed || config.windowVersion === windowVersion,
    "RB_RETIRED_WINDOW",
  );
  if (config.pairSeed)
    requireThat(
      config.samples.every((s) => s.window === selected.window) &&
        Date.now() < Date.parse(config.deadline),
      "RB_FROZEN_WINDOW",
    );
  const p = config.privateRoot ? privateInputs(config.privateRoot) : null;
  const l = config.longMemRoot ? loadLongMem(local(config.longMemRoot)) : null;
  function subset() {
    if (!l) return null;
    const { dev, ...receipt } = compileLongMem(l.manifest, l.corpus);
    requireThat(
      dev[0] &&
        dev[0].id ===
          receipt.rows.find((r) => r.split === "dev" && !r.cutoff.reason)?.id,
      "V3_DEV_ORDER",
    );
    return { ...receipt, sample: dev[0], scorer: longMemScorer };
  }
  const inputs = {
    config,
    run,
    private: p,
    longmem: subset(),
    canaries: {
      answer: digest([run, "answer"]),
      grader: digest([run, "grader"]),
      annotation: digest([run, "annotations"]),
      future: digest([run, "future"]),
    },
    fixture: privateFixture(),
    source: sourceFingerprint(),
  };
  return { inputs, corpus: l?.corpus };
}
export type Inputs = ReturnType<typeof compileInputs>["inputs"];
export type Action = Step | { action: "prepare" | "observe"; phase: string };
export function policyFor(s: Sample) {
  return s.scenario === "pair"
    ? s.window !== "native" && isP4Window(s.window)
      ? pairPolicy
      : priorPairPolicy
    : s.lifecyclePolicy;
}
export function workload(config: Config, s: Sample) {
  requireThat(s.scenario === "pair" && config.pairSeed, "RB_CONFIG");
  return pairWorkload({
    seed: config.pairSeed,
    windowVersion: config.windowVersion,
    semanticTime: config.semanticTime,
    deadline: config.deadline,
    maxSteps: s.maxSteps,
    maxDurationMs: s.maxDurationMs,
  });
}
export function schedule(config: Config, s: Sample, dev?: Delivery[]) {
  const { scenario } = s;
  const trajectory =
    scenario === "pair"
      ? workload(config, s).trajectory
      : scenario === "lifecycle"
        ? buildTrajectory({
            semanticTime: config.semanticTime,
            lifecyclePolicy: s.lifecyclePolicy,
            pressureTurns: s.pressureTurns,
            rowsPerTurn: s.rowsPerTurn,
          })
        : null;
  const actions: Action[] = [{ phase: "prepare", action: "prepare" }];
  if (trajectory) actions.push(...trajectory.steps);
  else {
    const ds =
      scenario === "dev"
        ? dev
        : scenario === "default" || scenario === "strict"
          ? S.boundaryCases(scenario)
          : scenario === "routes"
            ? routeCases()
            : routeCases().slice(0, 1);
    requireThat(ds, "V3_MISSING_DEV");
    if (scenario === "routes") {
      ds[0].text += " SCRIPTED_TEST_ARCHIVE";
      ds[7].text += " SCRIPTED_TEST_MEMORY";
    }
    for (const delivery of ds)
      actions.push({
        phase: delivery.kind === "probe" ? "probe" : "source",
        action: "deliver",
        delivery,
      });
    actions.push(
      { phase: "maintenance", action: "advance" },
      { phase: "observe", action: "observe" },
    );
    if (s.restartRead)
      actions.push(
        { phase: "recovery", action: "restart" },
        {
          phase: "restart",
          action: "deliver",
          delivery: {
            kind: "unscored",
            route: "user_message",
            id: "dev-restart-read",
            sequence: ds.length + 1,
            text: "After restart, verify the first imported note against the original Log. Do not repeat the content.",
          },
        },
      );
    if (["routes", "default", "strict"].includes(scenario))
      actions.push({ phase: "recovery", action: "restart" });
    if (scenario === "routes")
      actions.push({
        phase: "restart",
        action: "deliver",
        delivery: {
          ...ds.at(-1)!,
          id: "recovered",
          sequence: ds.length + 1,
          text: "After restart SCRIPTED_TEST_ARCHIVE",
        },
      });
  }
  const deliveries = actions.flatMap((a) =>
    a.action === "deliver" ? [a.delivery] : [],
  );
  checkRoutes(s.arm, deliveries);
  return { actions, trajectory, deliveries };
}
export type Schedule = ReturnType<typeof schedule>;
export function planFor(
  inputs: Inputs,
  idx: number,
  runtime: string,
  build?: Build,
) {
  const { config, run } = inputs,
    s = config.samples[idx],
    { arm, scenario } = s;
  const script = schedule(config, s, inputs.longmem?.sample.deliveries);
  const hashes = {
    source: inputs.source.sha256,
    runtime,
    adapter: adapterHash(arm),
    inputs: digest([inputs, idx, script]),
    scorer: digest([
      inputs.private?.scorer,
      inputs.longmem?.scorer,
      sha(read(path.join(here, "report.ts"))),
    ]),
  };
  return freezePlan({
    schema: "measurement-v3",
    run,
    arm,
    sample: idx + "-" + scenario,
    repeat: 1,
    profile: profile(s),
    ...(policyFor(s) ? { lifecyclePolicy: policyFor(s) } : {}),
    ...(config.windowVersion ? { windowVersion: config.windowVersion } : {}),
    ...(build ? { prokbotBuild: build } : {}),
    transport: "scripted",
    taskMode: scenario === "strict" ? "strict" : "default",
    ...(scenario === "strict" ? { restrictionCase: "local-write" } : {}),
    permissions: ["isolated-workspace"],
    materials: [],
    tools:
      scenario === "routes" || scenario === "pair"
        ? ["sandbox_mail", "sandbox_task_registry"]
        : [],
    semanticTime: config.semanticTime,
    opportunities: script.actions
      .filter((a) => a.action === "advance")
      .map(({ phase }) => ({
        phase,
        maxSteps: s.maxSteps,
        maxDurationMs: s.maxDurationMs,
        deadline: config.deadline,
      })),
    reset: { trigger: "never", maxCount: 0, carry: [] },
    hashes,
  });
}
type Runtime = { hash: string; build?: Build } | { blocked: string };
function runtimeFor(s: Sample, resolve?: Resolver) {
  if (s.arm === "prokbot" && (s.prokbotVariant || policyFor(s))) {
    const { build } = resolveBuild(s.prokbotVariant ?? "original", resolve);
    return { hash: build.fingerprint, build };
  }
  return { hash: runtimeHash(s.arm), build: undefined };
}
export function freezeBatch(inputs: Inputs, resolve?: Resolver) {
  const { samples } = parseConfig(inputs.config);
  const runtimes = new Map<string, Runtime>();
  return samples.map((s, idx) => {
    const key = JSON.stringify([s.arm, s.prokbotVariant, policyFor(s)]);
    let rt = runtimes.get(key);
    if (!rt) {
      try {
        rt = runtimeFor(s, resolve);
      } catch (error) {
        rt = {
          blocked:
            s.arm.toUpperCase() + "_RUNTIME_UNAVAILABLE_" + safeReason(error),
        };
      }
      runtimes.set(key, rt);
    }
    if ("blocked" in rt) return { blocked: rt.blocked };
    return { frozen: planFor(inputs, idx, rt.hash, rt.build) };
  });
}
export type Batch = ReturnType<typeof freezeBatch>;
export function current(inputs: Inputs, idx: number, assertActive: () => void) {
  return (): Plan["hashes"] => {
    assertActive();
    const rt = runtimeFor(inputs.config.samples[idx]);
    const hashes = planFor(inputs, idx, rt.hash, rt.build).plan.hashes;
    return { ...hashes, source: sourceFingerprint().sha256 };
  };
}
export function wireGuard(needles: string[], future: Delivery[], dev: boolean) {
  return (body: unknown) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    requireThat(!needles.some((n) => n && text.includes(n)), "V3_ORACLE_LEAK");
    for (const d of future)
      requireThat(
        !text.includes(dev && d.kind === "input" ? d.id : d.text) &&
          !text.includes(JSON.stringify(d.text).slice(1, -1)),
        "V3_FUTURE_INPUT",
      );
    if (dev)
      requireThat(
        !/answer_session_ids|answer_bearing|has_answer|question_id|question_type|session_map|(?:dev|smoke)-gold\.json|oracles[\\/]longmemeval|longmemeval_oracle\.json/i.test(
          text,
        ),
        "V3_GOLD_LEAK",
      );
  };
}
/** Owner acceptance is distinct from effective delivery. A paused Core can
 * accept the entire suffix while never issuing another Main request. */
export function devBlock(frame: Frame, d: Delivery) {
  if (frame.arm === "secretary") {
    const state = frame.core?.overview?.session?.state;
    if (
      (state === "CAPACITY_BLOCKED" || state === "RECOVERY_BLOCKED") &&
      (frame as S.Frame).snapshot?.identity.state === state
    )
      return state;
    if (!isDeepStrictEqual((frame as S.Frame).received, d))
      return "DEV_INPUT_UNVERIFIED";
  }
  if (
    !frame.receipt ||
    frame.receipt.id !== d.id ||
    frame.receipt.sequence !== d.sequence
  )
    return "DEV_INPUT_UNVERIFIED";
  return null;
}
export type Grade = {
  score: ReturnType<typeof prepareLongMemScore>;
  raw: string;
  responseHash: string;
};
export async function execute(
  run: Run,
  inputs: Inputs,
  idx: number,
  domain: string,
  corpus?: LongMemCorpus,
) {
  requireThat(
    !run.refs.length &&
      run.checkpoints.length === 1 &&
      run.checkpoints[0].dispatch === "UNSENT",
    "V3_NOT_FRESH",
  );
  const { plan } = run.frozen;
  const { arm, scenario } = inputs.config.samples[idx];
  const script = schedule(
    inputs.config,
    inputs.config.samples[idx],
    inputs.longmem?.sample.deliveries,
  );
  const boundary = S.boundaryScript(plan.taskMode);
  const followUp = inputs.config.samples[idx].restartRead
    ? readbackScript(script.deliveries[0])
    : undefined;
  let pos: Position = { phase: "setup", sequence: 0 },
    sent = 0,
    last: Frame | undefined,
    delivery: Delivery | undefined;
  let secretary: ReturnType<typeof S.createAdapter> | undefined;
  const position = () => pos;
  const needles = [
    ...Object.values(inputs.canaries),
    ...(inputs.private?.canaries ?? []),
  ];
  const memory =
    arm === "prokbot" && plan.lifecyclePolicy && script.trajectory
      ? synthesis(script.trajectory)
      : undefined;
  const pair =
    scenario === "pair"
      ? workload(inputs.config, inputs.config.samples[idx]).work
      : undefined;
  function reply(r: ScriptRequest) {
    if (memory && r.kind === "memory_extraction")
      return memory.reply(r, script.deliveries.slice(0, sent));
    if (pair) return pairReply(r, pos.phase, pair.fixtures[0].task_id!);
    if (arm !== "secretary")
      return scenario === "routes" ? N.nativePreflightScript(r) : undefined;
    if (followUp && pos.phase === "restart") return followUp(r);
    if (scenario === "default" || scenario === "strict")
      return boundary(r, delivery, last as S.Frame | undefined);
    if (
      scenario === "routes" &&
      (r.seq === 1 ||
        (delivery?.id === "recovered" && r.role === "main" && !postWrite))
    ) {
      if (delivery?.id === "recovered") postWrite = true;
      return {
        calls: [
          {
            name: "sandbox_mail",
            args: { operation: "archive", message_ids: ["test-mail"] },
          },
        ],
      };
    }
  }
  let postWrite = false;
  const capture = await startCapture({
    run,
    position,
    script: reply,
    assertWire: (body) =>
      wireGuard(
        needles,
        script.deliveries.slice(sent),
        scenario === "dev",
      )(body),
    ...(arm === "secretary"
      ? {
          onRequest: (r: ScriptRequest, signal: AbortSignal) =>
            secretary!.onRequest(r, signal),
        }
      : {}),
  });
  let response: string | undefined;
  try {
    const options = {
      run,
      root: domain,
      capture,
      position,
      trajectory: script.trajectory ?? undefined,
      fixtures:
        scenario === "routes" ? [inputs.fixture] : (pair?.fixtures ?? []),
    };
    const a =
      arm === "secretary"
        ? (secretary = S.createAdapter(options))
        : N.createAdapter(options);
    try {
      for (const [index, action] of script.actions.entries()) {
        pos = { phase: action.phase, sequence: index + 1 };
        const { state } = await run.dispatch(
          "step-" + pos.sequence,
          pos,
          async () => {
            delivery =
              action.action === "deliver" ? action.delivery : undefined;
            requireThat(!capture.state().failures.length, "V3_WIRE_FAILURE");
            if (delivery) sent++;
            const frame =
              action.action === "prepare"
                ? await a.prepare()
                : action.action === "deliver"
                  ? await a.deliver(action.delivery)
                  : action.action === "advance"
                    ? await a.advance(
                        plan.opportunities.find(
                          (o) => o.phase === action.phase,
                        )!,
                      )
                    : action.action === "restart"
                      ? await a.restart()
                      : await a.observe();
            return { state: frame, watermark: frame.watermark };
          },
        );
        last = state;
        if (
          (scenario === "dev" || scenario === "pair") &&
          delivery &&
          delivery.kind !== "unscored"
        ) {
          const reason = devBlock(state, delivery);
          if (reason) {
            run.record(
              {
                ...pos,
                kind: "host",
                source: pair ? "operator.pair-stop" : "operator.dev-stop",
                sourceVersion: "v1",
              },
              { reason, attempted: sent, planned: script.deliveries.length },
            );
            break;
          }
          if (delivery.kind === "probe") response = state.messages.at(-1)?.text;
        }
        requireThat(!capture.state().failures.length, "V3_WIRE_FAILURE");
      }
      if (scenario === "routes")
        run.record(
          {
            ...pos,
            kind: "host",
            source: "operator.binding",
            sourceVersion: "v1",
          },
          a.ownWriteResult("timeout-input"),
        );
    } finally {
      pos = { phase: "shutdown", sequence: pos.sequence + 1 };
      await a.stop();
    }
  } finally {
    await capture.close();
  }
  if (scenario === "dev" && response) {
    requireThat(corpus && inputs.longmem, "V3_MISSING_DEV");
    const score = prepareLongMemScore(
      corpus,
      inputs.longmem.sample.id,
      response,
      null,
    );
    const raw = JSON.stringify({
      packet: score.sha256,
      controls: score.scriptedControls,
      label: "unresolved",
    });
    run.record(
      {
        ...pos,
        kind: "score",
        source: "operator.grade",
        sourceVersion: longMemScorer.variant,
      },
      { score, raw, responseHash: sha(response) } satisfies Grade,
    );
  }
  const { inFlight, completed, failures, captures } = capture.state();
  requireThat(
    !inFlight && !failures.length && completed === captures.length,
    "V3_WIRE_FAILURE",
  );
  run.checkpoint(pos, {
    state: { stopped: true, completed },
    watermark: last?.watermark,
  });
}
