import { core } from "./core.ts";
import { requireWindowScope } from "./sizing.ts";
import { checkPair } from "./choices.ts";
import { reply } from "../secretary/witness.ts";
import { framesOf } from "../secretary/lifecycle.ts";
import { link, openBatch, untouchedSuffix } from "./registry.ts";
import { inspectIsolation } from "./isolation.ts";
import { contained, isolationReport, reconcile } from "./continuation.ts";
/** Private work lanes. The W entry point never imports this module. */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import {
  lease,
  repository,
  requireThat as check,
  type LeaseContext,
} from "../../../io.ts";
import {
  formalDigest,
  validRef,
  type CredentialRef,
  type FrozenFormal,
} from "../contract.ts";
import { sourceFingerprint } from "../../v3/source.ts";
import {
  version,
  compileSchedule,
  type PrivateOptions,
  type Schedule,
} from "../schedule/index.ts";
import {
  inspectReader,
  profileFor,
  type ReaderPaths,
  type JudgeProfile,
} from "../grading/profile.ts";
import { formalRoot, verifyFormal, replay } from "../journal.ts";
import type { Observation } from "../grading/source.ts";
import {
  historical,
  matrixProof,
  runClock,
  type Prerequisites,
} from "./gate.ts";
import {
  area,
  singleHeader,
  create,
  disabled,
  fields,
  folder,
  owned,
  pin,
  privateJSON,
  safe,
} from "./store.ts";
import {
  conditions,
  controls,
  exists,
  readPin,
  recorded,
  stage,
  stop,
  summary,
  work,
  type Context,
  type ReadArms,
} from "./work.ts";
import { wireAudit, requestPressures } from "./audit.ts";

export type Config = {
  version: typeof version;
  purpose: "preflight" | "formal";
  batch: string;
  semanticTime: string;
  deadline: string;
  credential: CredentialRef;
  judge: {
    credential: CredentialRef;
    paths: ReaderPaths;
    defaults: JudgeProfile["defaults"];
  };
  prior: Prerequisites;
  preflight?: { batch: string; digest: string };
};
type Gate = ReturnType<typeof historical>;
export type Header = {
  config: Config;
  file: string;
  gate: Gate;
  profile: JudgeProfile;
  seed: string;
  root: string;
};
function config(file: string) {
  const c = privateJSON<Config>(file);
  fields(c, [
    "version",
    "purpose",
    "batch",
    "semanticTime",
    "deadline",
    "credential",
    "judge",
    "prior",
    ...(c.purpose === "formal" ? ["preflight"] : []),
  ]);
  fields(c.judge, ["credential", "paths", "defaults"]);
  fields(c.judge.paths, ["hermes", "python"]);
  fields(c.prior, ["window", "rCore"]);
  folder(c.batch);
  check(
    c.version === version &&
      ["preflight", "formal"].includes(c.purpose) &&
      [c.semanticTime, c.deadline].every(
        (t) => new Date(t).toISOString() === t,
      ) &&
      c.semanticTime < c.deadline,
    "FORMAL_PRIVATE_CONFIG",
  );
  validRef(c.credential);
  validRef(c.judge.credential);
  check(c.credential.key !== c.judge.credential.key, "FORMAL_PRIVATE_LANES");
  check(
    c.purpose === "preflight" || !!c.preflight,
    "FORMAL_PREFLIGHT_REQUIRED",
  );
  if (c.preflight) fields(c.preflight, ["batch", "digest"]);
  return c;
}
export function offline<T>(f: () => T) {
  const env = process.env,
    keys = ["BENCHMARK_DISABLE_TARGET", "BENCHMARK_DISABLE_JUDGE"],
    saved = keys.map((k) => env[k]);
  keys.forEach((k) => (env[k] = "1"));
  try {
    return f();
  } finally {
    keys.forEach((k, i) => {
      if (saved[i] === undefined) delete env[k];
      else env[k] = saved[i];
    });
  }
}
// validate before reproducing a saved schedule or obtaining either arm.
// The full W, R-Core and live-cold readers run independently in historical().
function checkHandoff(h: Header) {
  const { config, gate } = h;
  const w = config.prior.window;
  requireWindowScope(gate.scope);
  check(
    gate.scope.core === core &&
      gate.source.v3.commit === core &&
      gate.scope.version === version &&
      gate.scope.selectionHash === w.selectionHash &&
      gate.cold.windowReceipt === w.selectionHash &&
      gate.decision === w.decision &&
      config.batch !== w.batch,
    "FORMAL_PRIVATE_HANDOFF",
  );
  checkPair(gate.arms, gate.variant);
}
export function loadBatch(batch: string) {
  const dir = folder(batch);
  singleHeader(dir, "campaign");
  const h = readPin<Header>(dir, "campaign");
  checkHandoff(h);
  check(
    h.config.batch === batch &&
      h.root === path.join(repository, ".local/benchmark/issue8-materials/G") &&
      equal(h.config, config(h.file)),
    "FORMAL_PRIVATE_CHANGE",
  );
  link(
    h.config.preflight?.batch ?? h.config.prior.window.batch,
    batch,
    "strict",
    h,
  );
  return h;
}
function fresh(h: Header) {
  const { config: c, gate, root } = h;
  check(
    equal(loadBatch(c.batch), h) &&
      formalDigest(matrixProof(c.prior.rCore, gate.scope)) === gate.matrix,
    "FORMAL_PRIVATE_CHANGE",
  );
  const dir = folder(c.batch);
  if (exists(dir, "work-account"))
    check(
      equal(readPin<{ auth: unknown }>(dir, "work-account").auth, gate.auth),
      "FORMAL_PRIVATE_ACCOUNT",
    );
  check(
    readPin<{ returned: string }>(dir, "work-version").returned === gate.served,
    "FORMAL_SERVICE_VERSION_DRIFT",
  );
  owned(root, true);
  const profile = profileFor(
    inspectReader(c.judge.paths),
    c.judge.defaults,
    gate.served,
  );
  check(equal(h.profile, profile), "FORMAL_READER_CHANGED");
}
export function options(h: Header, readArms?: ReadArms): PrivateOptions {
  const { config: c, gate, seed, root, profile } = h;
  checkHandoff(h);
  const conditionsNow = conditions(
    gate.source.sha256,
    gate.variant,
    { gate: formalDigest(gate), input: formalDigest(c) },
    formalDigest(profile),
    readArms,
  );
  check(equal(conditionsNow.arms, gate.arms), "FORMAL_W_ARM_DRIFT");
  return {
    conditions: conditionsNow,
    root,
    purpose: c.purpose,
    batch: c.batch,
    seed,
    route: { kind: "go" },
    semanticTime: c.semanticTime,
    deadline: c.deadline,
    ...controls,
  };
}
export function savedWork(h: Header) {
  const dir = folder(h.config.batch);
  const p = readPin<{
    options: PrivateOptions;
    manifest: unknown;
    schedule: string;
  }>(dir, "work-manifest");
  const s = compileSchedule(p.options);
  check(
    s.schedule === p.schedule &&
      equal(s.manifest, p.manifest) &&
      !p.options.diagnostic &&
      p.options.root === h.root &&
      p.options.purpose === h.config.purpose &&
      p.options.batch === h.config.batch &&
      p.options.seed === h.seed &&
      p.options.conditions.source === h.gate.source.sha256 &&
      equal(p.options.conditions.arms, h.gate.arms) &&
      p.options.conditions.judge === formalDigest(h.profile) &&
      p.options.route.kind === "go" &&
      equal(
        p.options,
        options(h, () => h.gate.arms),
      ),
    "FORMAL_PRIVATE_MANIFEST",
  );
  return s;
}
export function checkKeys(
  v: ReturnType<typeof verifyFormal>,
  s: Schedule,
  allowPartial = false,
) {
  const { run } = v.frozen.spec.plan;
  const w = s.select(run).workload;
  const planned = s.manifest.observations.filter((o) => o.run === run);
  const refs = v.refs.filter((r) => r.source === "formal.observation");
  const keys = new Map(planned.map((o) => [o.key, o.conditionSha256]));
  check(
    (refs.length === planned.length ||
      (allowPartial && v.seal.result !== "COMPLETE")) &&
      refs.every((ref) => {
        check("value" in ref.content, "FORMAL_PRIVATE_EVIDENCE");
        const row = v.json(ref.content.value) as Observation;
        const cited = new Set(
          v.refs.slice(0, v.refs.indexOf(ref)).map(formalDigest),
        );
        check(
          typeof row.executed === "boolean" &&
            typeof row.observable === "boolean" &&
            (!row.observable || row.executed) &&
            (row.rolling === null ||
              (Number.isSafeInteger(row.rolling) && row.rolling >= 0)) &&
            Array.isArray(row.evidence) &&
            row.evidence.every(
              (e) => "value" in e.content && cited.has(formalDigest(e)),
            ) &&
            (!row.observable || row.evidence.length) &&
            !("attempts" in row) &&
            !("qid" in row) &&
            (row.unavailable
              ? [
                  "NOT_TESTED",
                  "UNRESOLVED",
                  "UNADAPTED",
                  "PREREQUISITE_NOT_MET",
                  "INFRASTRUCTURE_FAILURE",
                  "CONTRACT_ERROR",
                ].includes(row.unavailable.status) &&
                row.unavailable.reason.trim()
              : row.executed && row.observable),
          "FORMAL_PRIVATE_OBSERVATION",
        );
        if (row.answer !== undefined) {
          const k = planned.find((k) => k.key === row.key);
          const step = w.items.find(
            (item) => item.qid === k?.qid,
          )?.deliveryStep;
          const checkpoint = v.checkpoints.find(
            (c) => c.sequence === step && c.dispatch === "COMPLETED",
          );
          const d = step ? w.steps[step - 1] : null;
          check(
            checkpoint &&
              d?.action === "deliver" &&
              d.delivery.kind === "probe",
            "FORMAL_PRIVATE_ANSWER_STEP",
          );
          const arm = v.frozen.spec.plan.arm;
          const answers = row.evidence.filter(
            (e) => e.source === arm + ".answer",
          );
          const a = answers[0];
          check(
            answers.length === 1 &&
              a &&
              "value" in a.content &&
              a.kind === "host",
            "FORMAL_PRIVATE_ANSWER_ORIGIN",
          );
          const value = v.json(a.content.value) as {
            answer: string;
            delivery?: unknown;
            messages?: { text: string }[];
          };
          if (arm === "secretary") {
            const frame = framesOf(v).find((f) => f.sequence === step);
            check(
              frame &&
                equal(frame.received, d.delivery) &&
                equal(reply(v, frame), value),
              "FORMAL_PRIVATE_ANSWER_ORIGIN",
            );
          } else {
            const frame = v.json(checkpoint.state) as {
              messages: { text: string }[];
            };
            const ack = v.refs.filter(
              (e) => e.source === "prokbot.delivery" && e.sequence === step,
            );
            const e = ack[0];
            check(
              ack.length === 1 &&
                "value" in e.content &&
                equal(e, value.delivery) &&
                equal(
                  (v.json(e.content.value) as { ack: { messages: unknown } })
                    .ack.messages,
                  value.messages,
                ) &&
                equal(
                  frame.messages.map((m) => m.text),
                  value.messages?.map((m) => m.text),
                ) &&
                value.answer === frame.messages.map((m) => m.text).join("\n"),
              "FORMAL_PRIVATE_ANSWER_ORIGIN",
            );
          }
          check(value.answer === row.answer, "FORMAL_PRIVATE_ANSWER_ORIGIN");
          check(
            typeof row.answer === "string" &&
              row.executed &&
              row.evidence.some((e) => {
                if (!("value" in e.content)) return false;
                const bytes = v.load(e.content.value).toString();
                if (bytes === row.answer) return true;
                try {
                  const value = JSON.parse(bytes);
                  return value === row.answer || value?.answer === row.answer;
                } catch {
                  return false;
                }
              }),
            "FORMAL_PRIVATE_ANSWER_ORIGIN",
          );
        }
        return (
          ref.kind === "host" &&
          ref.sourceVersion === version &&
          row.conditionSha256 === keys.get(row.key) &&
          keys.delete(row.key)
        );
      }),
    "FORMAL_PRIVATE_KEYS",
  );
  return refs.length;
}
export function measure(
  v: ReturnType<typeof verifyFormal>,
  s: Schedule,
  served: string,
  isolation = inspectIsolation(v, s),
  root?: string,
  prefix = false,
) {
  const keys = checkKeys(v, s, prefix);
  const { arm, run } = v.frozen.spec.plan;
  const deliveries = s
    .select(run)
    .workload.steps.filter((step) => step.action === "deliver");
  const planned = deliveries.length;
  const routes = v.refs.filter((r) => r.source === "formal.route");

  const waits = v.refs.filter((r) => r.source === "formal.opportunity");
  const validWaits =
    waits.length ===
      s.select(run).workload.steps.filter((step) => step.action === "advance")
        .length &&
    waits.every(
      (r) =>
        "value" in r.content &&
        (v.json(r.content.value) as { status: string }).status === "WITHIN",
    );
  const audit = v.seal.result === "COMPLETE" ? wireAudit(v) : null;
  if (audit) check(audit.returned === served, "FORMAL_SERVICE_VERSION_DRIFT");
  const { calls, ...containment } = isolation;
  if (isolation.returned !== null)
    check(isolation.returned === served, "FORMAL_SERVICE_VERSION_DRIFT");
  const capacity = audit
    ? requestPressures(v, s.select(run).workload, calls)
    : null;
  const bound = routes.filter((r, i) => {
    check("value" in r.content, "FORMAL_PRIVATE_ROUTE");
    const row = v.json(r.content.value) as {
      status: string;
      delivery: string;
      wireId: string;
      request: string;
    };
    return (
      row.status === "BOUND" &&
      deliveries[i]?.delivery.id === row.delivery &&
      calls.some(
        (c) =>
          c.role === "main" &&
          c.request === row.request &&
          "wire-" + c.seq === row.wireId &&
          c.step === r.sequence,
      )
    );
  }).length;
  const phases = v.checkpoints
    .filter((c) => c.dispatch === "COMPLETED")
    .map((c) => {
      const start = v.checkpoints.find(
        (e) => e.sequence === c.sequence && e.dispatch === "RESERVED",
      );
      const ms = start ? Date.parse(c.at) - Date.parse(start.at) : -1;
      return { phase: c.phase, ms: ms >= 0 ? ms : null };
    });
  return {
    version,
    run,
    arm,
    planned,
    bound: audit ? bound : isolation.bound,
    containment,
    phases,
    actions: v.cursor,
    keys,
    plannedKeys: s.select(run).row.keys.length,
    blockedAction: v.pending,
    reservationStates: [...v.wire.values()].map((w) => w.status),
    wire: calls.map((c) => ({
      seq: c.seq,
      step: c.step,
      request: c.request,
      response: c.response,
      version: c.version,
      role: c.role,
      used: c.usage,
      cap: c.budget.cap,
      remaining: c.remaining,
      started: c.at,
      ended: c.finished ?? null,
      firstByte: c.firstByte ?? null,
      tools: c.tools.length,
    })),
    cost: null,
    containmentClass: !isolation.safe
      ? "UNRESOLVED"
      : v.failure
        ? "CONTAINED_FAILURE"
        : "STOPPED",
    protection: isolation.feedback
      ? "LOCAL_FEEDBACK_MAIN_REJECTION"
      : isolation.retry
        ? "LOCAL_MAIN_REJECTION"
        : null,
    attribution: v.failure ? "UNKNOWN" : arm,
    digest: v.digest,
    result: v.seal.result,
    validWaits,
    ...runClock(v, root),
    calls: calls.length,
    roles:
      audit?.roles ??
      v.frozen.spec.plan.profile.roles.map(({ role }) => ({
        role,
        calls: calls.filter((c) => c.role === role).length,
      })),
    minimumHeadroom:
      capacity && !capacity.missing.length ? capacity.peak.headroom : null,
    capacity,
    approvals: audit?.approvals ?? calls.filter((c) => c.kind === "approval"),
    tools: calls.reduce((n, c) => n + c.tools.length, 0),
    maintenance: calls.filter((c) =>
      ["summary", "extraction", "alignment"].includes(c.role),
    ).length,
    failure: v.failure,
    unknown: [...v.wire.values()]
      .filter((w) => w.status !== "COMPLETED")
      .map((w) => w.status),
  };
}
export function timing(values: number[]) {
  const sample = values
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);
  const percentile = (p: number) =>
    sample[Math.ceil(p * sample.length) - 1] ?? null;
  return {
    observed: sample.length,
    p50: percentile(0.5),
    p90: percentile(0.9),
  };
}
function estimate(runs: ReturnType<typeof measure>[]) {
  return ["secretary", "prokbot"].map((arm) => {
    const selected = runs.filter(
      (r) => r.arm === arm && r.result === "COMPLETE",
    );
    const wallMs = timing(
      selected.flatMap((r) => (r.wallMs === null ? [] : [r.wallMs])),
    );
    const phases = [
      ...new Set(selected.flatMap((r) => r.phases.map((p) => p.phase))),
    ];
    const actionMs = Object.fromEntries(
      phases.map((phase) => [
        phase,
        timing(
          selected.flatMap((r) =>
            r.phases.flatMap((p) =>
              p.phase === phase && p.ms !== null ? [p.ms] : [],
            ),
          ),
        ),
      ]),
    );
    return {
      arm,
      wallMs,
      actionMs,
      tools: timing(selected.map((r) => r.tools)),
      maintenance: timing(selected.map((r) => r.maintenance)),
      calls: timing(selected.map((r) => r.calls)),
      projected108Ms: {
        p50: wallMs.p50 === null ? null : wallMs.p50 * 108,
        p90: wallMs.p90 === null ? null : wallMs.p90 * 108,
      },
      retryAfterMs: null,
    };
  });
}
export function proof(h: Header, s: Schedule) {
  disabled();
  const { batch, purpose } = h.config,
    dir = folder(batch);
  check(
    !exists(dir, "first-error") &&
      equal(loadBatch(batch), h) &&
      equal(historical(batch, h.config.prior), h.gate) &&
      savedWork(h).schedule === s.schedule,
    "FORMAL_PRIVATE_HANDOFF",
  );
  const identity = readPin<{ auth: FrozenFormal["auth"] }>(dir, "work-account");
  const arrivals = new Set<string>();
  const runs = s.manifest.runs.map((r) => {
    const { v, audit } = reconcile(dir, r.run, s, h.gate.auth, arrivals);
    contained(audit);
    check(
      equal(v.frozen.auth, h.gate.auth) && equal(v.frozen.auth, identity.auth),
      "FORMAL_PRIVATE_ACCOUNT",
    );
    return measure(v, s, h.gate.served, audit);
  });
  const keys = runs.reduce((n, r) => n + r.keys, 0);
  check(keys === s.manifest.denominators.within, "FORMAL_PRIVATE_TERMINALS");
  const summary = {
    version,
    purpose,
    batch,
    schedule: s.schedule,
    profile: formalDigest(h.profile),
    runs,
    keys,
    planned: s.manifest.denominators,
    windowTimes: h.gate.windowTimes,
    estimate: estimate(runs),
  };
  pin(dir, "terminal", summary);
  return summary;
}
export function preflightWork(terminal: {
  purpose: "preflight" | "formal";
  keys: number;
  runs: Pick<
    ReturnType<typeof measure>,
    | "bound"
    | "planned"
    | "validWaits"
    | "minimumHeadroom"
    | "result"
    | "resumed"
  >[];
}) {
  check(
    terminal.purpose === "preflight" &&
      terminal.runs.length === 12 &&
      terminal.keys === 56 &&
      terminal.runs.every(
        (r) =>
          r.result === "COMPLETE" &&
          r.planned === r.bound &&
          r.validWaits &&
          r.minimumHeadroom !== null &&
          r.minimumHeadroom > 0,
      ),
    "FORMAL_PREFLIGHT_BLOCKED",
  );
  check(
    terminal.runs.some((r) => r.resumed),
    "FORMAL_PREFLIGHT_NO_RESUME",
  );
}
export function qualify(
  h: Header,
  admission: { admitted: boolean; items: number; passedItems: number },
  seal: string,
) {
  disabled();
  check(equal(loadBatch(h.config.batch), h), "FORMAL_PRIVATE_CHANGE");
  const terminal = proof(h, savedWork(h));
  preflightWork(terminal);
  check(
    admission.admitted &&
      admission.items === 42 &&
      admission.passedItems === 42,
    "FORMAL_PREFLIGHT_BLOCKED",
  );
  const gate = {
    version,
    terminal: formalDigest(terminal),
    profile: formalDigest(h.profile),
    basis: formalDigest(h.gate),
    seal,
  };
  pin(folder(h.config.batch), "ready", gate);
  return formalDigest(gate);
}
async function begin(file: string, purpose: Config["purpose"]) {
  const c = config(file);
  check(c.purpose === purpose, "FORMAL_PRIVATE_PHASE");
  const gate = offline(() => historical(c.batch, c.prior));
  check(
    gate.deadline === c.deadline &&
      gate.semanticTime === c.semanticTime &&
      Date.parse(c.deadline) > Date.now(),
    "FORMAL_PRIVATE_TIMING",
  );
  const h: Header = {
    config: c,
    file,
    gate,
    seed: randomBytes(32).toString("hex"),
    root: path.join(repository, ".local/benchmark/issue8-materials/G"),
    profile: profileFor(
      inspectReader(c.judge.paths),
      c.judge.defaults,
      gate.served,
    ),
  };
  if (purpose === "formal") {
    const p = c.preflight!;
    const prior = loadBatch(p.batch);
    check(
      prior.config.purpose === "preflight" &&
        equal(prior.gate, h.gate) &&
        equal(prior.profile, h.profile) &&
        equal(prior.config.credential, c.credential) &&
        equal(prior.config.judge, c.judge) &&
        prior.config.deadline === c.deadline &&
        prior.config.semanticTime === c.semanticTime,
      "FORMAL_PREFLIGHT_DRIFT",
    );
    check(
      exists(folder(p.batch), "ready") && exists(folder(p.batch), "terminal"),
      "FORMAL_PREFLIGHT_REQUIRED",
    );
    const { confirmReadiness } = await import("./judge.ts");
    check(
      offline(() => confirmReadiness(prior)) === p.digest,
      "FORMAL_PREFLIGHT_REPLAY",
    );
    const ready = readPin<{
      terminal: string;
      profile: string;
      basis: string;
      seal: string;
    }>(folder(p.batch), "ready");
    check(
      formalDigest(ready) === p.digest &&
        ready.terminal ===
          formalDigest(offline(() => proof(prior, savedWork(prior)))) &&
        ready.basis === formalDigest(gate) &&
        ready.profile === formalDigest(h.profile),
      "FORMAL_PREFLIGHT_REQUIRED",
    );
  }
  const dir = create(c.batch);
  link(c.preflight?.batch ?? c.prior.window.batch, c.batch, "strict", h, true);
  pin(dir, "campaign", h);
  pin(dir, "work-version", { returned: gate.served });
  return h;
}
async function execute(
  h: Header,
  owner: LeaseContext,
  command: "preflight" | "prepare" | "run" | "resume",
) {
  const { config: c } = h;
  const dir = folder(c.batch);
  check(
    equal(
      offline(() => historical(c.batch, c.prior)),
      h.gate,
    ),
    "FORMAL_PRIVATE_HANDOFF",
  );
  const context: Context = {
    dir,
    lease: owner,
    credential: c.credential,
    recheck: () => fresh(h),
  };
  check(equal(sourceFingerprint(), h.gate.source), "FORMAL_PRIVATE_BUILD");
  const st = stage(context, "work", (readArms) => options(h, readArms));
  const { schedule: s } = st;
  if (command === "prepare")
    return {
      batch: c.batch,
      status: "PREPARED",
      schedule: s.schedule,
      planned: s.manifest.denominators,
    };
  if (command === "run")
    check(
      c.purpose === "formal" &&
        !fs.existsSync(formalRoot(s.manifest.runs[0].run)),
      "FORMAL_USE_RESUME",
    );
  const arrivals = new Set<string>();
  for (const [i, r] of s.manifest.runs.entries()) {
    if (!exists(dir, r.run + "-seal"))
      untouchedSuffix(
        dir,
        s.manifest.runs.slice(i + 1).map((later) => later.run),
      );
    const v = await work(context, st, r.run, command === "resume");
    if (!v) return { batch: c.batch, status: "PAUSED", id: r.run };
    const { audit } = reconcile(dir, r.run, s, h.gate.auth, arrivals);
    const row = measure(v, s, h.gate.served, audit);
    pin(dir, r.run + "-metrics", row);
    if (row.result !== "COMPLETE" || !audit.safe)
      return {
        batch: c.batch,
        status: "INCOMPLETE",
        ...summary(r.run),
        ...isolationReport(audit),
      };
    contained(audit);
  }
  const terminal = offline(() => proof(h, s));
  if (c.purpose === "preflight") preflightWork(terminal);
  return {
    batch: c.batch,
    status: "WORK_SEALED",
    digest: formalDigest(terminal),
    planned: terminal.planned,
    keys: terminal.keys,
    windowTimes: terminal.windowTimes,
    estimate: terminal.estimate,
    incomplete: terminal.runs.filter((r) => r.result !== "COMPLETE").length,
  };
}
export function campaign(
  command: "preflight" | "prepare" | "run" | "resume",
  input: string,
) {
  check(
    process.env.BENCHMARK_DISABLE_JUDGE === "1" &&
      !process.env.BENCHMARK_DISABLE_TARGET,
    "FORMAL_HOST_LANE",
  );
  return lease(area, async (owner) => {
    const h =
      command === "preflight" || command === "prepare"
        ? await begin(input, command === "preflight" ? "preflight" : "formal")
        : loadBatch(input);
    const dir = folder(h.config.batch);
    openBatch(h.config.batch);
    check(!exists(dir, "first-error"), "FORMAL_WORK_CLOSED");
    check(!exists(dir, "terminal"), "FORMAL_WORK_CLOSED");
    try {
      return await execute(h, owner, command);
    } catch (error) {
      if (!exists(dir, "first-error")) pin(dir, "first-error", safe(error));
      throw error;
    }
  });
}
export function campaignStatus(
  batch: string,
  requestStop = false,
  diagnosticSchedule?: {
    read: () => Schedule;
    locate: (s: Schedule, id: string) => string;
  },
) {
  const dir = folder(batch);
  const h = diagnosticSchedule ? null : loadBatch(batch);
  if (requestStop) openBatch(batch);
  if (!exists(dir, "work-manifest"))
    return {
      version,
      batch,
      status: "INCOMPLETE",
      first: exists(dir, "first-error") ? readPin(dir, "first-error") : null,
    };
  const saved = diagnosticSchedule ? diagnosticSchedule.read() : savedWork(h!);
  const from = (id: string) => diagnosticSchedule?.locate(saved, id) ?? dir;
  const domains = saved.manifest.runs.map((r) => r.run);
  const judges = fs
    .readdirSync(dir)
    .filter((n) => /^judge-.*-freeze\.json$/.test(n))
    .map((n) => {
      const name = n.slice(0, -"-freeze.json".length);
      const frozen = readPin<FrozenFormal>(dir, n.slice(0, -5));
      const phase = name.slice(6);
      const prefix =
        phase === "controls"
          ? "calibration"
          : phase === "control-review"
            ? "controls-regrade"
            : phase;
      const id = "h5-" + prefix + "-" + saved.batch;
      check(
        ["controls", "control-review", "grade", "regrade"].includes(phase) &&
          frozen.spec.plan.run === id &&
          equal(replay(formalRoot(id), true).frozen, frozen),
        "FORMAL_JUDGE_BASIS",
      );
      return {
        phase,
        id,
        sealed: exists(dir, name + "-seal"),
        reported: exists(dir, name + "-report"),
        first: exists(dir, name + "-failure")
          ? readPin(dir, name + "-failure")
          : null,
      };
    });
  const receipts = new Map<string, string>();
  for (const id of domains) {
    const location = from(id);
    if (exists(location, id + "-seal")) {
      const r = readPin<{ id: string; digest: string }>(location, id + "-seal");
      check(r.id === id && /^[a-f0-9]{64}$/.test(r.digest), "FORMAL_HOST_SEAL");
      receipts.set(id, r.digest);
    }
  }
  const active = [
    ...domains.filter((id) => !receipts.has(id)),
    ...judges.filter((j) => !j.sealed).map((j) => j.id),
  ].filter((id) => fs.existsSync(formalRoot(id)));
  if (requestStop) {
    for (const id of active.filter((id) => domains.includes(id))) {
      const frozen = replay(formalRoot(id), true).frozen;
      check(
        equal(frozen.spec, saved.select(id).spec) &&
          equal(frozen, readPin(from(id), id + "-freeze")),
        "FORMAL_HOST_FREEZE",
      );
    }
    return stop(active);
  }
  return {
    version,
    batch,
    judges,
    purpose: saved.manifest.purpose,
    schedule: formalDigest(saved.manifest),
    prefix: [...receipts.values()],
    planned: saved.manifest.denominators,
    sealed: receipts.size,
    terminal: exists(dir, "terminal"),
    ready: exists(dir, "ready"),
    pending: active.map(summary),
    first: exists(dir, "first-error") ? readPin(dir, "first-error") : null,
  };
}
