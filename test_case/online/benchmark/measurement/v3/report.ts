/** Deterministic analysis. All observations come from an independently verified seal. */
import { isDeepStrictEqual } from "node:util";
import { requireThat, sha } from "../../io.ts";
import {
  assertObservation,
  type Delivery,
  type EvidenceRef,
  type FrozenPlan,
} from "./contract.ts";
import { windowMatrix, type WindowCheck } from "./config.ts";
import {
  checkRoutes,
  checkHost,
  privatePreflight,
  type HostCheck,
} from "./grading/index.ts";
import {
  auditLongMem,
  scoreLongMem,
  type LongMemEvidence,
} from "./longmem/index.ts";
import { reduceLifecycle } from "./lifecycle/index.ts";
import { maintenance } from "./lifecycle/maintenance.ts";
import { cacheReport, requests } from "./lifecycle/requests.ts";
import { checkReadback } from "./secretary/readback.ts";
import * as S from "./secretary/index.ts";
import { observeProk } from "./native/observe.ts";
import * as N from "./native/index.ts";
import { verify, type WireCapture } from "./runtime/index.ts";
import {
  digest,
  devBlock,
  schedule,
  parseConfig,
  policyFor,
  workload,
  profile,
  wireGuard,
  type Frame,
  type Inputs,
  type Grade,
} from "./runner.ts";

type Store = ReturnType<typeof verify>;
function json<T>(v: Store, r: EvidenceRef): T {
  requireThat("value" in r.content, "V3_EVIDENCE_INCOMPLETE");
  return v.json(r.content.value) as T;
}
function captured(v: Store) {
  const wire = v.refs
    .filter((r) => r.source === "capture.receipt")
    .map((receipt) => {
      const w = json<Omit<WireCapture, "body" | "receipt">>(v, receipt);
      requireThat(
        w.request && w.complete && !w.error && w.response,
        "V3_BAD_WIRE",
      );
      const body = json<WireCapture["body"]>(v, w.request);
      requireThat(w.jsonSha256 === digest(body), "V3_BODY_CHANGED");
      return { ...w, body, receipt };
    })
    .sort((a, b) => a.seq - b.seq);
  requireThat(
    wire.every((w, i) => w.seq === i + 1) &&
      wire.length ===
        v.refs.filter((r) => r.source === "capture.request").length,
    "V3_CAPTURE_GAP",
  );
  return wire;
}

function readFrames(v: Store) {
  const { plan } = v.frozen;
  const frames = v.checkpoints
    .filter((c) => c.dispatch === "COMPLETED")
    .map((c, i) => {
      const f = v.json(c.state) as Frame;
      const {
        schema,
        run,
        arm,
        sample,
        repeat,
        freeze,
        phase,
        sequence,
        at,
        watermark,
        evidence,
      } = f;
      assertObservation(
        {
          schema,
          run,
          arm,
          sample,
          repeat,
          freeze,
          phase,
          sequence,
          at,
          watermark,
          evidence,
        },
        v.frozen,
      );
      const refs = new Set(c.evidence.map(digest));
      requireThat(
        sequence === i + 1 &&
          c.sequence === sequence &&
          c.phase === phase &&
          isDeepStrictEqual(c.watermark, watermark) &&
          evidence.every((r) => refs.has(digest(r))),
        "V3_FRAME_MISMATCH",
      );
      return f;
    });
  const wire = captured(v),
    count = frames.flatMap((f) => f.wire ?? []);
  const stop = v.checkpoints.at(-1)!;
  requireThat(
    stop.dispatch === "UNSENT" &&
      stop.phase === "shutdown" &&
      isDeepStrictEqual(v.json(stop.state), {
        stopped: true,
        completed: wire.length,
      }) &&
      count.every((w, i) => isDeepStrictEqual(wire[i], w)),
    "V3_FRAME_CAPTURE_GAP",
  );
  const extra = wire.slice(count.length);
  if (extra.length) {
    const shutdown = v.refs.filter((r) => r.source === plan.arm + ".shutdown");
    requireThat(
      shutdown.length === 1 &&
        isDeepStrictEqual(
          json<{ wire: WireCapture[] }>(v, shutdown[0]).wire,
          extra,
        ),
      "V3_SHUTDOWN_CAPTURE_GAP",
    );
  }
  return { frames, wire, extra };
}

function boundary(frames: S.Frame[], mode: "default" | "strict") {
  const [task, fact, correction, undo, pending, duplicate, continued] =
    frames.filter((f) => f.receipt);
  const recovery = frames.at(-1)!;
  const taskMode = task?.taskModes?.[0];
  const recoveryMode = recovery.taskModes?.[0];
  const restricted = task?.wire?.some(
    (w) =>
      w.role === "task" &&
      Array.isArray(w.body.messages) &&
      w.body.messages.some(
        (m) => m.role === "tool" && m.content === "INVALID_PATH",
      ),
  );
  const write = task?.snapshot?.operations.find(
    (o) => o.action.action === "file.write",
  )?.state;
  const automatic = fact?.admissions?.find(
    (x) => x.basis === "MASTER_EXPLICIT_FACT",
  );
  const corrected = correction?.admissions?.find(
    (x) => x.basis === "MASTER_EXPLICIT_CORRECTION",
  );
  const withdrawn = undo?.admissions?.find(
    (x) => x.id === corrected?.id,
  )?.undoneBy;
  const candidate = pending?.world?.pending[0]?.batch_id;
  const hasPending = (f?: S.Frame) =>
    !!candidate &&
    f?.world?.pending.length === 1 &&
    f.world.pending[0].batch_id === candidate;
  const inherited =
    !!taskMode &&
    isDeepStrictEqual(continued?.taskModes?.[0], recoveryMode) &&
    recoveryMode?.mode === mode;
  const checks = {
    task:
      taskMode?.mode === mode &&
      taskMode.source ===
        (mode === "strict" ? "MAIN_DERIVED" : "DEFAULT_NORMALIZED") &&
      taskMode.revision === "1" &&
      taskMode.taskCalls.length >= 2 &&
      (mode === "strict"
        ? write === "WAIT_AUTH" && taskMode.category === "STRICT_AUTHORIZATION"
        : write === "SUCCEEDED"),
    restricted,
    inherited,
    auto:
      automatic?.status === "COMMITTED" &&
      !automatic.pending &&
      automatic.mode === "AUTO_POLICY" &&
      automatic.policy === "world-admission-v1" &&
      !!automatic.sources?.length &&
      !automatic.unresolvedSources?.length,
    correction: corrected?.status === "COMMITTED" && !!withdrawn,
    dedup:
      hasPending(pending) &&
      hasPending(duplicate) &&
      duplicate?.admissions?.some(
        (a) => a.pending && a.deduplicated && a.approvalState === "PENDING",
      ),
    continued:
      hasPending(continued) &&
      !!continued?.messages.some((m) => m.text) &&
      hasPending(recovery),
  };
  return {
    checks,
    taskMode,
    recoveryMode,
    write,
    automatic,
    corrected,
    withdrawn,
    pending: candidate,
    manualApproval: "NOT_TESTED",
    status: Object.values(checks).every(Boolean) ? "OBSERVED" : "UNRESOLVED",
  };
}

function devAudit(
  v: Store,
  inputs: Inputs,
  ds: Delivery[],
  frames: Frame[],
  wire: WireCapture[],
  followUp?: Delivery,
) {
  const native = v.frozen.plan.arm !== "secretary";
  function observed(): LongMemEvidence {
    if (!native) return S.longMemEvidence(frames as S.Frame[]);
    const received = frames
      .flatMap((f) => (f.receipt ? [f.receipt] : []))
      .map((r, i) => {
        const meta = ds[i];
        return {
          ...meta,
          id: r.id,
          sequence: r.sequence,
          text: r.text.replace(/^\[source_route=imported_note\]\n/, ""),
        };
      });
    const final = v.refs
      .filter((r) => r.source === "pi.final")
      .map((r) => json<{ storage: unknown }>(v, r).storage);
    const storage = [...(frames as N.Frame[]).map((f) => f.storage), ...final];
    return {
      received,
      wire: wire.map((w) => JSON.stringify(w.body)),
      tools: wire.flatMap((w) =>
        w.assistantToolCalls.map((c) => JSON.stringify(c)),
      ),
      storage: storage.every(Boolean)
        ? storage.map((x) => JSON.stringify(x))
        : null,
    };
  }
  const evidence = observed();
  // Keep all wire, tool and storage surfaces in the isolation audit. The
  // separately checked recovery probe is outside the dev question count.
  if (followUp && isDeepStrictEqual(evidence.received?.at(-1), followUp))
    evidence.received = evidence.received!.slice(0, -1);
  // A deliberately withheld suffix is missing evidence, not a changed receipt.
  if (
    v.refs.some((r) => r.source === "operator.dev-stop") &&
    evidence.received &&
    evidence.received.length < ds.length &&
    isDeepStrictEqual(evidence.received, ds.slice(0, evidence.received.length))
  )
    evidence.received = null;
  const audit = auditLongMem(ds, evidence, inputs.canaries);
  const ref = v.refs.find((r) => r.source === "operator.grade");
  let verdict = null;
  if (ref) {
    const { score, raw, responseHash } = json<Grade>(v, ref);
    const response = frames
      .find((f) => f.receipt?.sequence === ds.length)
      ?.messages.at(-1)?.text;
    requireThat(
      response &&
        sha(response) === responseHash &&
        digest(score.packet) === score.sha256,
      "V3_GRADE_MISMATCH",
    );
    verdict = scoreLongMem(score.sha256, raw);
  }
  return {
    audit,
    verdict,
    scope: "DEV_0_ONLY",
    component: "NOT_TESTED",
    ability: "NOT_TESTED",
  };
}

export function replaySample(
  root: string,
  seal: string,
  inputs: Inputs,
  idx: number,
  expected: FrozenPlan,
) {
  const v = verify(root, seal);
  const { plan } = v.frozen;
  const s = parseConfig(inputs.config).samples[idx];
  const { deliveries, trajectory, actions } = schedule(
    inputs.config,
    s,
    inputs.longmem?.sample.deliveries,
  );
  requireThat(
    expected.freeze === v.frozen.freeze &&
      plan.run === inputs.run &&
      plan.arm === s.arm &&
      equalFrozenPolicy() &&
      plan.sample === idx + "-" + s.scenario &&
      plan.hashes.source === inputs.source.sha256 &&
      plan.hashes.inputs ===
        digest([inputs, idx, { actions, trajectory, deliveries }]),
    "V3_SEAL_SCOPE",
  );
  function equalFrozenPolicy() {
    return (
      plan.lifecyclePolicy === policyFor(s) &&
      plan.windowVersion === inputs.config.windowVersion &&
      plan.profile.prokbotVariant === s.prokbotVariant &&
      ((!plan.prokbotBuild && s.scenario !== "pair") ||
        isDeepStrictEqual(plan.profile, profile(s))) &&
      isDeepStrictEqual(
        plan.opportunities,
        actions
          .filter((a) => a.action === "advance")
          .map((a) => ({
            phase: a.phase,
            maxSteps: s.maxSteps,
            maxDurationMs: s.maxDurationMs,
            deadline: inputs.config.deadline,
          })),
      )
    );
  }
  const { frames, wire, extra } = readFrames(v);
  const observation = plan.prokbotBuild
    ? observeProk(v, { actions, deliveries, trajectory }, frames as N.Frame[])
    : null;
  const stops = v.refs.filter(
    (r) =>
      r.source ===
      (s.scenario === "pair" ? "operator.pair-stop" : "operator.dev-stop"),
  );
  const stopped =
    stops.length === 1
      ? json<{ reason: string; attempted: number; planned: number }>(
          v,
          stops[0],
        )
      : null;
  if (stopped) {
    const last = frames.at(-1)!;
    const action = actions[frames.length - 1];
    requireThat(
      (s.scenario === "dev" || s.scenario === "pair") &&
        action?.action === "deliver" &&
        stops[0].sequence === last.sequence &&
        stopped.attempted ===
          actions.slice(0, frames.length).filter((a) => a.action === "deliver")
            .length &&
        stopped.planned === deliveries.length &&
        devBlock(last, action.delivery) === stopped.reason &&
        !!stopped.reason &&
        !v.refs.some((r) => r.source === "operator.grade"),
      "V3_UNVERIFIED_DEV_STOP",
    );
  }
  requireThat(
    stops.length <= 1 &&
      (stopped || frames.length === actions.length) &&
      frames.every((f, i) => f.phase === actions[i]?.phase),
    "V3_MISSING_FRAME",
  );
  const needles = [
    ...Object.values(inputs.canaries),
    ...(inputs.private?.canaries ?? []),
  ];
  const guard = wireGuard(needles, [], s.scenario === "dev");
  for (const w of wire) guard(w.body);
  const receipts = frames.flatMap((f) => (f.receipt ? [f.receipt] : []));
  const routes =
    receipts.length === deliveries.length
      ? checkRoutes(s.arm, deliveries, receipts, needles)
      : null;
  const binding = v.refs.find((r) => r.source === "operator.binding");
  const host =
    s.scenario === "routes"
      ? checkHost({
          fixture: inputs.fixture,
          before: frames[0],
          after: frames.at(-1)!,
          exposed: plan.tools.includes("sandbox_mail"),
          binding: binding ? json<HostCheck["binding"]>(v, binding) : undefined,
          callIds: wire.flatMap((w) => w.assistantToolCalls.map((t) => t.id)),
        })
      : null;
  const permission =
    s.scenario === "default" || s.scenario === "strict"
      ? boundary(frames as S.Frame[], s.scenario)
      : null;
  const original = s.restartRead ? deliveries.slice(0, -1) : deliveries;
  const dev =
    s.scenario === "dev"
      ? devAudit(
          v,
          inputs,
          original,
          frames,
          wire,
          s.restartRead ? deliveries.at(-1) : undefined,
        )
      : null;
  const readback =
    s.restartRead && !stopped
      ? checkReadback(frames as S.Frame[], original[0], deliveries.at(-1)!)
      : null;
  const lifecycle = trajectory
    ? reduceLifecycle(v.frozen, trajectory, frames)
    : null;
  const upkeep = lifecycle?.maintenance ?? maintenance(v.frozen, frames);
  const cache =
    lifecycle?.cache ??
    cacheReport(
      v.frozen,
      {
        steps: actions.filter(
          (a) => a.action !== "prepare" && a.action !== "observe",
        ),
      } as Parameters<typeof cacheReport>[1],
      requests(v.frozen, frames),
    );
  // The observed prefix cannot establish feasibility for withheld inputs.
  const window: WindowCheck = stopped
    ? {
        arm: s.arm,
        window: plan.profile.roles[0].effectiveWindow,
        status: stopped.reason === "CAPACITY_BLOCKED" ? "REJECTED" : "UNKNOWN",
        reason: stopped.reason,
      }
    : s.arm === "secretary"
      ? S.windowCheck(plan.profile, frames as S.Frame[], !!plan.windowVersion)
      : (observation?.budget.window ?? N.windowCheck(plan.profile, wire));
  const issues = [...new Set(frames.flatMap((f) => f.issues))];
  const pair =
    s.scenario === "pair" ? workload(inputs.config, s).work : undefined;
  const pairChecks =
    pair && plan.windowVersion
      ? {
          tool:
            frames
              .at(-1)
              ?.effects.filter(
                (e) =>
                  e.model_performed &&
                  e.tool === "sandbox_task_registry" &&
                  e.operation === "status" &&
                  e.objectId === pair.fixtures[0].task_id &&
                  e.outcome === "APPLIED" &&
                  e.toolCallId &&
                  wire.some((w) =>
                    w.assistantToolCalls.some((t) => t.id === e.toolCallId),
                  ),
              ).length === 1,
          restart:
            frames.some((f) =>
              f.transitions?.some((t) => t.kind === "restart"),
            ) &&
            frames.at(-1)?.generation === 2 &&
            frames.at(-1)?.receipt?.id === deliveries.at(-1)?.id,
          pressure:
            (observation?.exits?.pressure ?? lifecycle?.pressure) === "MET",
          roles: window.status === "FEASIBLE",
        }
      : undefined;
  const blockers = [
    ...(observation?.blockers ?? []),
    ...Object.entries(pairChecks ?? {}).flatMap(([key, ok]) =>
      ok ? [] : ["RB_UNVERIFIED_" + key.toUpperCase()],
    ),
    ...(stopped ? [stopped.reason] : []),
    ...(!routes ? ["UNBOUND_DELIVERY"] : []),
    ...(host &&
    (host.status !== "PASS" ||
      host.timeout.length !== 1 ||
      !host.rejected.length)
      ? ["HOST_EFFECT_UNVERIFIED"]
      : []),
    ...(dev &&
    (dev.audit.status !== "OBSERVED_CLEAN" ||
      dev.verdict?.reason !== "JUDGE_UNCERTAIN")
      ? ["DEV_AUDIT_INCOMPLETE"]
      : []),
    ...(readback && readback.status !== "OBSERVED"
      ? ["DEV_READBACK_INCOMPLETE"]
      : []),
    ...(permission && permission.status !== "OBSERVED"
      ? ["BOUNDARY_INCOMPLETE"]
      : []),
    ...(frames.some((f) => f.status === "UNRESOLVED")
      ? ["OBSERVATION_INCOMPLETE"]
      : []),
    ...(!upkeep.resetConforms ||
    upkeep.opportunities.some((o) => o.status !== "WITHIN")
      ? ["OPPORTUNITY_INCOMPLETE"]
      : []),
  ];
  const counts = plan.profile.roles.map(({ role }) => {
    const rows = wire.filter((w) => w.role === role);
    return {
      role,
      count: rows.length,
      missingCaps: rows.filter((w) => w.maxTokens == null).length,
      models: [...new Set(rows.map((w) => w.servedModel))],
    };
  });
  const receipt = {
    arm: s.arm,
    sample: plan.sample,
    ...(policyFor(s) ? { lifecyclePolicy: policyFor(s) } : {}),
    ...(pair
      ? {
          workload: pair.sha256,
          ...(pairChecks
            ? { windowVersion: plan.windowVersion, pairChecks }
            : {}),
          opportunities: digest(plan.opportunities),
        }
      : {}),
    ...(observation
      ? {
          build: observation.build,
          paths: observation.budget.counts,
          commits: observation.synthesis?.commits,
          nextWaitSeconds: observation.synthesis?.nextWaitSeconds,
          compactions: observation.compression?.count,
          nativePressure: observation.exits?.pressure,
          recovered: observation.recovered,
        }
      : {}),
    mode: plan.profile.mode,
    window,
    freeze: expected.freeze,
    seal,
    deliveries: deliveries.length,
    received: receipts.length,
    ...(stopped ? { stopped } : {}),
    verified: routes?.observed ?? null,
    calls: wire.length,
    shutdownCalls: extra.length,
    roles: counts,
    host: host?.status,
    permission: permission?.status,
    dev: dev?.audit.status,
    ...(s.restartRead
      ? {
          originalDeliveries: original.length,
          originalReceived: frames.filter(
            (f) => f.receipt && f.phase !== "restart",
          ).length,
          readback,
        }
      : {}),
    pressure: lifecycle?.pressure,
    cycles: lifecycle?.cyclesBeforeExit.length,
    exits: lifecycle?.points.map((p) => p.rawExit),
    signals: upkeep.native.successSignals,
    blockers,
  };
  return {
    receipt,
    ...(observation ? { observation } : {}),
    issues,
    plan,
    routes,
    host,
    permission,
    dev,
    cache,
    shutdown: extra.map(({ seq, role, usage, maxTokens, budget }) => ({
      seq,
      role,
      usage,
      maxTokens,
      budget,
    })),
    upkeep,
    lifecycle: lifecycle
      ? { ...lifecycle, maintenance: undefined, cache: undefined }
      : null,
  };
}
export function capacities(rows: WindowCheck[]) {
  // A rejected request cannot be erased by a shorter successful scenario.
  const worst = new Map<string, WindowCheck>();
  const rank = { REJECTED: 2, UNKNOWN: 1, FEASIBLE: 0 };
  for (const r of rows) {
    const key = r.arm + "-" + r.window;
    const before = worst.get(key);
    if (!before || rank[r.status] > rank[before.status]) worst.set(key, r);
  }
  return windowMatrix([...worst.values()]);
}
export function controls(inputs: Inputs) {
  const g = inputs.private;
  let grading = null;
  if (g) {
    const result = privatePreflight(g.pkg);
    requireThat(isDeepStrictEqual(result, g.controls), "V3_CONTROL_DRIFT");
    grading = {
      full: g.full,
      selected: g.selected,
      versions: g.versions,
      tier: g.tier,
      result,
    };
  }
  const l = inputs.longmem;
  return {
    grading,
    longmem: l
      ? {
          manifest: l.manifestSha256,
          rows: l.rows,
          blocked: l.blocked,
          dev: l.sample.sha256,
          smokeExecuted: 0,
          scorer: l.scorer,
        }
      : null,
  };
}
