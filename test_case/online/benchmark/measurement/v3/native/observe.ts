import { isDeepStrictEqual as equal } from "node:util";
import { sha, requireThat } from "../../../io.ts";
import { PROKBOT_NATIVE_MEMORY_TIMERS as timers } from "../../../prokbot/pin.ts";
import {
  assertNativeMemoryObservation,
  type NativeMemoryObservation,
  type NativeMemoryReceipt,
} from "../../../prokbot/maintenance-receipt.ts";
import { prokBotMemoryObserverSourceDigests } from "../../../prokbot/runtime.ts";
import type { Schedule } from "../runner.ts";
import type { Trajectory } from "../lifecycle/types.ts";
import type { WireCapture } from "../runtime/index.ts";
import { checkReadback } from "./variant.ts";
import {
  durable,
  retained,
  intervals,
  type Proposal,
  type Store,
} from "./synthesis.ts";
import { compactions, naturalExits } from "./archives.ts";
import { events, wireAudit, type Evidence } from "./wire-audit.ts";
import type { Frame } from "./types.ts";

type Sample = {
  step: number;
  at: string;
  bot: string;
  memory: Store;
  observer: NativeMemoryObservation & { activeInvocations?: unknown[] };
  transcript: any[];
};
function pinned(obs: Sample["observer"], header: any) {
  const pin = prokBotMemoryObserverSourceDigests(false, true);
  try {
    assertNativeMemoryObservation(obs);
  } catch {
    return false;
  }
  return (
    obs.pidAlive &&
    !obs.readError &&
    !obs.writeErrors &&
    !!obs.bootId &&
    obs.bootId === header?.bootId &&
    obs.pid === header.pid &&
    obs.processStartedAt === header.processStartedAt &&
    obs.readiness.attached &&
    obs.readiness.currentService === "observed" &&
    !obs.readiness.attachError &&
    obs.readiness.serviceGeneration > 0 &&
    equal(obs.digests, header.digests) &&
    obs.digests.observer.sha256 === pin.observerSha256 &&
    obs.digests.loadedObserverSha256 === pin.observerSha256 &&
    obs.digests.wrapper.sha256 === pin.overlaySha256 &&
    obs.digests.loadedWrapperSha256 === pin.overlaySha256 &&
    obs.digests.library.sha256 === pin.librarySha256
  );
}
function transcriptIds(items: any[]) {
  const ids = items.map((m) => m.id);
  return {
    length: ids.length,
    hash: sha("[" + ids.map((id) => JSON.stringify(id)).join(", ") + "]"),
  };
}
export function recovery(start: any, r: any, pre: Sample, post: Sample) {
  const stop = r?.stoppedHost,
    a = r?.beforeHost,
    b = r?.afterHost;
  if (!a || !b || !stop || !pre.transcript || !post.transcript) return false;
  const first = transcriptIds(pre.transcript),
    second = transcriptIds(post.transcript);
  return (
    a.containerId === start.hostContainer.containerId &&
    a.pid === start.hostContainer.pid &&
    a.startedAt === start.hostContainer.startedAt &&
    a.pid > 0 &&
    b.pid > 0 &&
    b.pid !== a.pid &&
    a.containerId === b.containerId &&
    stop.containerId === a.containerId &&
    stop.previousPid === a.pid &&
    stop.pid === 0 &&
    stop.status === "exited" &&
    stop.previousPidAlive === false &&
    Date.parse(stop.finishedAt) >= Date.parse(a.startedAt) &&
    Date.parse(b.startedAt) >= Date.parse(stop.finishedAt) &&
    r.deviceId === start.device.deviceId &&
    !!r.deviceId &&
    r.agentId === start.bot.agentId &&
    pre.bot === post.bot &&
    pre.bot === r.agentId &&
    pre.observer.bootId !== post.observer.bootId &&
    pre.observer.processStartedAt !== post.observer.processStartedAt &&
    first.length > 0 &&
    first.length === r.transcriptEntriesBefore &&
    second.length === r.transcriptEntriesAfter &&
    first.hash === r.transcriptIdDigestBefore &&
    second.hash === r.transcriptIdDigestAfter &&
    equal(post.transcript.slice(0, first.length), pre.transcript) &&
    pre.memory.digest === r.memoryDigestBefore &&
    post.memory.digest === r.memoryDigestAfter &&
    equal(pre.memory, post.memory)
  );
}
type Finish = { report: NativeMemoryReceipt; before: Sample; after: Sample };
export function verifiedFinish(
  f: Finish,
  p: Proposal,
  proposals: Proposal[],
  wire: WireCapture[],
  records: NativeMemoryReceipt[],
  fact: string,
) {
  const { report: r, before, after } = f;
  const ids = p.input.newEvidence.map((e) => e.id);
  const extraction = wire.find((w) => w.seq === p.seq),
    verification = wire.find((w) => w.seq === p.verification);
  if (
    !extraction?.complete ||
    !verification?.complete ||
    !p.approved ||
    p.changes.length !== 1 ||
    p.changes[0].content !== fact ||
    verification.seq <= extraction.seq ||
    proposals.some((x) => x !== p && x.seq > p.seq && x.seq < verification.seq)
  )
    return false;
  const current = p.input.currentMemories;
  const delay =
    Date.parse(verification.finishedAt!) - Date.parse(extraction.startedAt);
  return (
    r.binding === "invocation" &&
    !!r.invocation &&
    r.invocation > 0 &&
    r.bot === before.bot &&
    after.bot === before.bot &&
    r.bootId === after.observer.bootId &&
    r.bootId === before.observer.bootId &&
    r.generation === before.observer.readiness.serviceGeneration &&
    r.generation === after.observer.readiness.serviceGeneration &&
    r.outcome === "committed" &&
    r.forwarded &&
    r.finishObserved &&
    r.finishCount === 1 &&
    r.changeCount === 1 &&
    r.evidenceCount === ids.length &&
    r.inputMemoryCount === current.length &&
    current.length === before.memory.apiMemories.length &&
    current.every((m) =>
      before.memory.apiMemories.some(
        (a) => a.id === m.id && a.kind === m.kind && a.content === m.content,
      ),
    ) &&
    equal(r.evidenceIds, ids) &&
    new Set(ids).size === ids.length &&
    records.filter(
      (x) =>
        (x.bootId === r.bootId && x.invocation === r.invocation) ||
        x.evidenceIds.some((id) => ids.includes(id)),
    ).length === 1 &&
    delay >= 0 &&
    delay <= timers.memorySynthesisDeadlineMs &&
    Number.isFinite(Date.parse(r.reportedAt)) &&
    Date.parse(r.reportedAt) >=
      Math.max(...p.input.newEvidence.map((e) => e.occurredAt)) &&
    before.step <= extraction.request!.sequence &&
    verification.request!.sequence <= after.step &&
    durable(before.memory, after.memory, fact)
  );
}
function finishes(samples: Sample[]) {
  const all: Finish[] = [];
  let valid = true;
  for (let i = 1; i < samples.length; i++) {
    const before = samples[i - 1],
      after = samples[i];
    const old =
      before.observer.bootId === after.observer.bootId
        ? before.observer.records
        : [];
    const list = after.observer.records;
    if (
      !equal(list.slice(0, old.length), old) ||
      list.some((r, j) => r.ordinal !== j + 1)
    )
      valid = false;
    for (const report of list.slice(old.length))
      all.push({ report, before, after });
  }
  return { all, valid };
}
function synthesisAudit(
  v: Evidence,
  t: Trajectory,
  samples: Sample[],
  proposals: Proposal[],
  wire: WireCapture[],
  recovered: boolean,
  trusted: boolean,
) {
  const { all, valid } = finishes(samples);
  const records = all.map((f) => f.report);
  const inputs = events(v, "prokbot.input");
  const waits = events(v, "prokbot.wait");
  const restart = samples.find(
    (s) => s.observer.bootId !== samples[0].observer.bootId,
  );
  const last = samples.at(-1)!;
  const used = new Set<string>();
  const rows = intervals(t).map((group) => {
    const events = waits.filter((e) => e.ref.phase === group.phase);
    const final = events.find((e) => e.data.timing.kind === "deadline");
    const bound = inputs.filter((e) => e.data.id === group.target.id);
    const cutoff = final?.data.timing;
    const at = samples.find((s) => s.step === final?.ref.sequence);
    const limit = v.frozen.plan.opportunities.find(
      (o) => o.phase === group.phase,
    )!;
    const waitVerified =
      !!at &&
      !!cutoff &&
      events.filter((e) => e.data.timing.kind === "deadline").length === 1 &&
      bound.length === 1 &&
      equal(cutoff.inputAt, bound[0].data) &&
      equal(final!.data.state.storage.memory, at.memory) &&
      equal(final!.data.state.storage.state.observer, at.observer) &&
      cutoff.steps <= limit.maxSteps &&
      cutoff.elapsedMs <= limit.maxDurationMs &&
      cutoff.at <= limit.deadline &&
      cutoff.tick - cutoff.inputAt.tick === cutoff.sinceInputMs &&
      cutoff.sinceInputMs >= cutoff.elapsedMs;
    const attempts = proposals.filter((p) => p.phase === group.phase);
    const matches = attempts.flatMap((p) => {
      if (
        !equal(
          p.sources,
          group.group.map((d) => d.id),
        )
      )
        return [];
      const prior = attempts.filter(
        (a) => a.seq > p.seq && equal(a.input, p.input),
      );
      if (prior.length) return [];
      const active = all.filter((f) =>
        verifiedFinish(f, p, proposals, wire, records, group.fact),
      );
      return active.map((f) => ({ f, p }));
    });
    const only = matches.length === 1 ? matches[0] : undefined;
    const finished = only?.f,
      proposal = only?.p;
    const trigger = attempts.length
      ? wire.find((w) => w.seq === attempts[0].seq)
      : undefined;
    const ids = proposal?.input.newEvidence.map((e) => e.id) ?? [];
    const lastTime = (proposal ?? attempts[0])?.input.newEvidence.at(
      -1,
    )?.occurredAt;
    const sources = proposal?.input.newEvidence.every((e, i) => {
      const turn = last.transcript?.filter(
        (m) => m.role === "user" && m.content === group.group[i].text,
      );
      return (
        turn?.length === 1 &&
        turn[0].timestampMs <= e.occurredAt &&
        !used.has(e.id)
      );
    });
    const eligible = !!(
      finished &&
      trusted &&
      valid &&
      sources &&
      finished.after.observer.bootId === samples[0].observer.bootId
    );
    const proof = eligible
      ? events.find(
          (e) =>
            equal(e.data.timing.inputAt, cutoff?.inputAt) &&
            e.data.timing.tick - e.data.timing.inputAt.tick ===
              e.data.timing.sinceInputMs &&
            e.data.state.storage.state.observer.records.some((r: any) =>
              equal(r, finished!.report),
            ) &&
            retained(e.data.state.storage.memory, group.fact),
        )
      : undefined;
    const byDeadline = !!(
      eligible &&
      waitVerified &&
      proof &&
      finished!.after.step <= at!.step &&
      proof.data.timing.tick <= cutoff.tick &&
      retained(at!.memory, group.fact)
    );
    const persisted = !!(
      eligible &&
      recovered &&
      restart &&
      retained(restart.memory, group.fact) &&
      retained(last.memory, group.fact)
    );
    if (eligible) ids.forEach((id) => used.add(id));
    const committed = byDeadline && persisted;
    const durationMs = byDeadline ? proof!.data.timing.sinceInputMs : null;
    const linked = records.filter((r) =>
      attempts.some((p) =>
        equal(
          r.evidenceIds,
          p.input.newEvidence.map((e) => e.id),
        ),
      ),
    );
    return {
      phase: group.phase,
      status: committed
        ? "COMMITTED"
        : eligible && !byDeadline
          ? "LATE_OR_UNCONFIRMED_AT_CUTOFF"
          : !attempts.length
            ? "MISSED"
            : linked[0]?.outcome === "no-work"
              ? "NO_WORK"
              : linked[0]?.outcome === "rejected"
                ? "REJECTED"
                : ["failed", "invalid-output"].includes(
                      linked[0]?.outcome ?? "",
                    )
                  ? "FAILED"
                  : "UNRESOLVED",
      planned: group.group.length,
      observed: attempts.map((p) => p.sources.length),
      sourceCount: ids.length,
      lastInput: bound[0]?.data.at ?? null,
      lastEvidenceMs: lastTime ?? null,
      firstRequest: trigger?.startedAt ?? null,
      earliestDebounceMs: lastTime
        ? lastTime + timers.memorySynthesisDebounceMs
        : null,
      trigger: "UNOBSERVED",
      debounceMs:
        lastTime && finished?.report.durationMs != null
          ? Date.parse(finished.report.reportedAt) -
            finished.report.durationMs -
            lastTime
          : null,
      attempts: attempts.map((p) => ({
        extraction: p.seq,
        verification: p.verification ?? null,
        approved: p.approved ?? null,
        proposalCount: p.changes.length,
      })),
      retryCandidates: attempts
        .filter((p, i) =>
          attempts.slice(0, i).some((a) => equal(a.input, p.input)),
        )
        .map((p) => p.seq),
      inFlight: at?.observer.activeInvocations?.length ?? null,
      backlog: null,
      deadline: cutoff ?? null,
      check26:
        events.find((e) => e.data.timing.kind === "26s")?.data.timing ?? null,
      reportedAt: finished?.report.reportedAt ?? null,
      invocation: finished?.report.invocation ?? null,
      observedAt: proof?.data.timing.at ?? null,
      durationMs,
      firstEffective:
        wire.find(
          (w) =>
            w.kind === "main_chat" &&
            JSON.stringify(w.body).includes(group.fact),
        )?.seq ?? null,
      waitVerified,
      byDeadline,
      persisted,
      committed,
    };
  });
  const T = rows[0]?.durationMs;
  return {
    rows,
    commits: rows.filter((r) => r.committed).length,
    successRate: null,
    starts: "UNOBSERVED",
    timers,
    nextWaitSeconds:
      v.frozen.plan.lifecyclePolicy === "synthesis-check-v1" &&
      T !== null &&
      rows[0].committed
        ? T <= 26000
          ? 26
          : Math.min(90, Math.ceil(T / 1000) + 5)
        : null,
    reports: records.map(
      ({
        ordinal,
        outcome,
        generation,
        invocation,
        reportedAt,
        evidenceCount,
        finishCount,
        forwarded,
        durationMs,
      }) => ({
        ordinal,
        outcome,
        generation,
        invocation,
        reportedAt,
        evidenceCount,
        finishCount,
        forwarded,
        durationMs,
      }),
    ),
    unresolvedSources: proposals
      .filter(
        (p) => !p.phase || p.sources.length !== p.input.newEvidence.length,
      )
      .map((p) => p.seq),
  };
}
// The daemon synthesizes inputId from the Bot and delivery ordinal. The
// native requestId instead joins a transcript input to its sent replies.
export function nativeTurn(
  transcript: any[],
  index: number,
  text: string,
  main: unknown,
  ack: { agentId: string; inputId: string; messages?: { id?: string }[] },
) {
  const users = transcript.filter((m) => m.role === "user");
  const turn = users[index];
  if (
    !turn?.id ||
    !turn.requestId ||
    turn.content !== text ||
    typeof main !== "string" ||
    !main.includes("[" + turn.id + "]") ||
    !main.includes(text) ||
    users.filter((m) => m.requestId === turn.requestId).length !== 1 ||
    transcript.filter((m) => m.id === turn.id).length !== 1 ||
    ack.inputId !== "prokbot-" + ack.agentId + "-seq-" + (index + 1) ||
    !ack.messages?.length
  )
    return false;
  const replies = transcript.filter(
    (m) => m.kind === "send-message" && m.requestId === turn.requestId,
  );
  return (
    replies.every(
      (r) => r.id && transcript.filter((m) => m.id === r.id).length === 1,
    ) &&
    equal(
      replies.map((r) => r.id),
      ack.messages.map((m) => m.id),
    )
  );
}

export function observeProk(v: Evidence, script: Schedule, frames: Frame[]) {
  const { plan } = v.frozen,
    build = plan.prokbotBuild!;
  const { budget, captures, proposals } = wireAudit(v, script);
  const starts = events(v, "prokbot.start"),
    restarts = events(v, "prokbot.restart"),
    exports = events(v, "prokbot.export");
  const start = starts[0]?.data,
    r = restarts[0]?.data;
  requireThat(
    starts.length === 1 &&
      exports.length === 1 &&
      restarts.length ===
        script.actions.filter((a) => a.action === "restart").length,
    "X_BOOT_COUNT",
  );
  checkReadback(build, start, false, plan.profile);
  if (r) {
    checkReadback(build, r, true, plan.profile);
    requireThat(equal(start.nativeBudget, r.nativeBudget), "X_BUILD_CHANGED");
  }
  const bot = start.bot.agentId;
  const states = events(v, "prokbot.state");
  requireThat(states.length === frames.length, "X_STATE_COUNT");
  let trusted = true;
  const recoveryAt = restarts[0]?.ref.sequence ?? Infinity;
  const samples = states.map(({ ref, data }, i): Sample => {
    const frame = frames[i];
    requireThat(
      ref.sequence === frame.sequence &&
        equal(data.storage, frame.storage) &&
        equal(data.readback, frame.readback),
      "X_STATE_BINDING",
    );
    const { state, memory } = data.storage;
    const reboot = ref.sequence >= recoveryAt;
    const header = reboot ? r.memoryObserver : start.memoryObserver;
    if (
      !pinned(state.observer, header) ||
      state.agent.id !== bot ||
      data.session !== bot ||
      data.readback.device !== start.device.deviceId ||
      data.generation !== (reboot ? 2 : 1)
    )
      trusted = false;
    return {
      step: ref.sequence,
      at: ref.at,
      bot: state.agent.id,
      memory,
      observer: state.observer,
      transcript: state.transcript,
    };
  });
  const recovered =
    !!r &&
    trusted &&
    recovery(start, r, samples[recoveryAt - 2], samples[recoveryAt - 1]);
  const transcript = exports[0].data.partialTranscript;
  const ds = events(v, "prokbot.delivery");
  const bound =
    ds.length === script.deliveries.length &&
    Array.isArray(transcript) &&
    equal(samples.at(-1)?.transcript, transcript) &&
    (!plan.lifecyclePolicy ||
      transcript.filter((m) => m.role === "user").length === ds.length) &&
    ds.every(({ ref, data }, i) => {
      const d = script.deliveries[i],
        step = script.actions[ref.sequence - 1];
      const w = captures.find(
        (w) => w.request?.sequence === ref.sequence && w.kind === "main_chat",
      );
      const main = (w?.body.messages as any[] | undefined)?.findLast(
        (m) => m.role === "user",
      )?.content;
      return (
        step?.action === "deliver" &&
        equal(step.delivery, d) &&
        equal(data.d, d) &&
        data.ack.agentId === bot &&
        data.ack.id === d.id &&
        data.ack.sequence === i + 1 &&
        data.ack.idle &&
        !data.ack.terminalFailure &&
        equal(data.ack, exports[0].data.observations[i]) &&
        w &&
        equal(data.wire, w.request) &&
        main?.includes(data.route.text) &&
        (!plan.lifecyclePolicy ||
          nativeTurn(transcript, i, d.text, main, data.ack))
      );
    });
  const reset = frames.some((f) =>
    f.transitions?.some((t) => t.kind === "reset" || t.kind === "new_session"),
  );
  const t = script.trajectory;
  const synthesis = t
    ? synthesisAudit(
        v,
        t,
        samples,
        proposals,
        captures,
        recovered,
        trusted && bound && !reset,
      )
    : null;
  const compression = t
    ? compactions(
        states.slice(1).map(({ data, ref }) => ({
          step: ref.sequence,
          bot,
          checkpoint: data.storage.state.checkpoint,
        })),
        captures,
        script.deliveries,
        transcript,
      )
    : null;
  const exits =
    t && compression && plan.lifecyclePolicy !== "synthesis-check-v1"
      ? naturalExits(
          t,
          captures,
          script.deliveries,
          transcript,
          compression,
          recovered,
          reset || !bound,
        )
      : null;
  const blockers = [
    ...(!bound || !trusted || reset ? ["X_UNBOUND_NATIVE"] : []),
    ...(r && !recovered ? ["X_RECOVERY_UNRESOLVED"] : []),
    ...(budget.rows.some((x) => x.status !== "FEASIBLE")
      ? ["X_REQUEST_UNRESOLVED"]
      : []),
    ...(plan.tools.length && !budget.rows.some((x) => x.kind === "approval")
      ? ["X_APPROVAL_UNOBSERVED"]
      : []),
    ...(synthesis && synthesis.commits !== plan.opportunities.length
      ? ["X_SYNTHESIS_INCOMPLETE"]
      : []),
    ...(exits && exits.pressure !== "MET" ? ["X_EXIT_INCOMPLETE"] : []),
  ];
  return {
    build,
    policy: plan.lifecyclePolicy,
    loaded: start.nativeBudget?.runtimeFilesSha256 ?? null,
    trusted,
    bound,
    recovered,
    reset,
    budget,
    synthesis,
    compression,
    exits,
    blockers,
  };
}
