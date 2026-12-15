import { isDeepStrictEqual as equal } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { mkdir, requireThat as check } from "../../../io.ts";
import { SandboxLedger } from "../../v2/sandbox-ledger.ts";
import type { VisibleResource } from "../../v2/contract.ts";
import { mapRoute, type RouteReceipt } from "../../v3/grading/routes.ts";
import type { Observation, Delivery, Opportunity } from "../../v3/contract.ts";
import type { LifecycleFrame } from "../../v3/lifecycle/types.ts";
import type { Pause } from "./recovery.ts";
import {
  ProkbotExportIncomplete,
  type FormalDriver,
} from "../../v3/native/prokbot.ts";
import { recovery } from "../../v3/native/observe.ts";
import type {
  Context,
  Driver,
  Message,
  NativeState,
} from "../../v3/native/types.ts";
import { inspectRequest } from "../../v3/runtime/script.ts";
import type { FormalCapture } from "../capture.ts";
import { now } from "../journal.ts";
import type { FormalRun } from "../run.ts";
import { finishObservations } from "./observations.ts";
import type { Schedule } from "../schedule/batch.ts";
import type { Workload } from "../schedule/workload.ts";
import { version } from "../schedule/workload.ts";
import type { bindWorkload } from "../schedule/execute.ts";
import {
  beforeStep,
  checkpoint,
  coverage,
  deliveryReceipt,
  postSend,
  sources,
} from "./evidence.ts";

export type Frame = Observation &
  LifecycleFrame & {
    receipt?: RouteReceipt;
    messages: Message[];
    generation: number;
    session: string;
    quiescent: boolean;
    host: ReturnType<SandboxLedger["snapshotState"]>;
    archive: ReturnType<typeof checkpoint>;
  };
type Bridge = ReturnType<typeof bindWorkload>;
const sample = (s: NativeState) => {
  const { state, memory } = s.storage as any;
  return {
    step: 0,
    at: now(),
    bot: s.session,
    memory,
    observer: state.observer,
    transcript: state.transcript,
  };
};
export function session(
  run: FormalRun,
  h: Bridge,
  w: Workload,
  schedule: Schedule,
  capture: FormalCapture,
  root: string,
  driverFactory: (context: Context) => Driver,
  signal: AbortSignal,
) {
  const { plan, freeze } = run.frozen;
  const { schema, arm, run: id, sample: label, repeat } = plan;
  const ledger = new SandboxLedger(
    structuredClone(h.fixtures),
    h.recordOwnWrite,
    undefined,
    run.spec.bindings.domain,
    "resource-pages-v2",
  );
  let driver: FormalDriver | undefined;
  let delivering: number | undefined;
  let latestCall = 0;
  let release: (() => void) | undefined;
  let last = run.refs.filter((r) => r.source === "capture.receipt").length;
  let stopped = false,
    prior: NativeState | undefined;
  const attempts: NonNullable<ReturnType<typeof sources>>[] = [];
  let group: string[] = [];
  let returnedVersion: string | undefined;
  const pendingReceipts = new Map<number, ReturnType<typeof postSend>>();
  function checkedReceipt(wire: Parameters<typeof postSend>[1]) {
    const receipt = pendingReceipts.get(wire.seq) ?? postSend(run, wire);
    check(
      !returnedVersion || returnedVersion === receipt.returnedVersion,
      "FORMAL_PROK_SERVICE_DRIFT",
    );
    returnedVersion = receipt.returnedVersion;
    pendingReceipts.set(wire.seq, receipt);
    return receipt;
  }
  const record = (source: string, value: unknown) =>
    run.record(
      { ...h.position(), source, kind: "host", sourceVersion: version },
      value,
    );
  function read(source: string) {
    const ref = run.refs.findLast((r) => r.source === source);
    check(ref && "value" in ref.content, "FORMAL_PROK_MISSING_RECEIPT");
    return run.json(ref.content.value) as any;
  }
  async function observe(delivery?: {
    d: Delivery;
    ack: unknown;
    messages: Message[];
  }): Promise<Frame> {
    signal.throwIfAborted();
    check(driver && !stopped, "FORMAL_PROK_DOMAIN");
    const pos = h.position(),
      step = w.steps[pos.sequence - 1];
    let state = await driver.snapshot(capture.capturesSince(last));
    capture.assertOpen();
    // The native timer can start an extraction while the host reads the transcript.
    // Never checkpoint in-flight bytes, and never dispatch a new action to hide them.
    let wire = capture.capturesSince(last);
    // H2 supervises each stream. A foreground ack may precede completion of a
    // same-action summary or synthesis. Preserve the first frame, wait for
    // those calls without sending anything, then sample the same owner again.
    const pending = wire.filter((x) => !x.receipt);
    if (pending.length) {
      const first = state;
      const calls = pending.map((x) => x.seq);
      const startedAt = now();
      record("prokbot.inflight", { startedAt, calls, state: first });
      check(
        pending.every(
          (x) =>
            x.request?.sequence === pos.sequence &&
            (x.kind === "compaction_summary" || x.kind === "memory_extraction"),
        ),
        "FORMAL_PROK_INFLIGHT_UNBOUND",
      );
      while (wire.some((x) => !x.receipt)) {
        await delay(25, undefined, { signal });
        capture.assertOpen();
        wire = capture.capturesSince(last);
      }
      state = await driver.snapshot(wire);
      capture.assertOpen();
      const priorState = (first.storage as any).state;
      const afterState = (state.storage as any).state;
      check(
        state.session === first.session &&
          state.generation === first.generation &&
          priorState.observer.bootId === afterState.observer.bootId &&
          equal(priorState.transcript, afterState.transcript) &&
          wire.every(
            (x) =>
              x.complete && !x.error && x.request?.sequence === pos.sequence,
          ) &&
          capture.capturesSince(last).length === wire.length,
        "FORMAL_PROK_INFLIGHT_DRIFT",
      );
      record("prokbot.settled", {
        startedAt,
        finishedAt: now(),
        calls,
        generation: state.generation,
        session: state.session,
        quiescent: state.quiescent,
      });
    }
    const host = ledger.snapshotState();
    const archive = checkpoint(state);
    const evidence = [
      record("prokbot.state", state),
      record("prokbot.effects", host),
    ];
    const delivered = beforeStep(w, pos.sequence);
    for (const x of wire) {
      check(x.seq === last + 1, "FORMAL_PROK_CALL_ORDER");
      const receipt = checkedReceipt(x);
      pendingReceipts.delete(x.seq);
      const ref = record("prokbot.call", receipt);
      evidence.push(ref);
      const source = sources(
        inspectRequest("prokbot", x.seq, x.body),
        delivered,
      );
      if (source) {
        attempts.push(source);
        evidence.push(record("prokbot.sources", source));
      }
      last = x.seq;
    }
    let receipt: RouteReceipt | undefined;
    if (delivery) {
      const { d, ack } = delivery;
      receipt = deliveryReceipt(d, wire);
      evidence.push(
        record("prokbot.delivery", { d, ack, route: mapRoute("prokbot", d) }),
      );
      group.push(d.id);
    }
    if (step.action === "advance") {
      const cut = w.cuts.find((c) => c.sequence === pos.sequence);
      if (cut) check(equal(group, cut.sources), "FORMAL_PROK_BOUNDARY");
      evidence.push(
        record("prokbot.coverage", {
          cut: cut ?? null,
          ...coverage(group, attempts, state),
        }),
      );
      attempts.length = 0;
      group = [];
    }
    if (step.action === "restart") {
      check(
        prior &&
          state.generation === prior.generation + 1 &&
          prior.session === state.session,
        "FORMAL_PROK_RESTART",
      );
      const initial = read("prokbot.start");
      const latest = run.refs.findLast(
        (r) =>
          r.source === "prokbot.resume" ||
          (r.source === "prokbot.restart" && r.sequence < pos.sequence),
      );
      const previous =
        latest && "value" in latest.content
          ? (run.json(latest.content.value) as any).afterHost
          : initial.hostContainer;
      const proof = recovery(
        { ...initial, hostContainer: previous },
        read("prokbot.restart"),
        sample(prior),
        sample(state),
      );
      evidence.push(
        record("prokbot.restore", {
          proof,
          device: (state.readback as any).device,
          session: state.session,
          generation: state.generation,
        }),
      );
      check(proof, "FORMAL_PROK_RESTART");
    }
    prior = state;
    return {
      schema,
      arm,
      run: id,
      sample: label,
      repeat,
      freeze,
      ...pos,
      at: now(),
      evidence,
      watermark: {
        reason: "NOT_APPLICABLE",
        detail: "No Core transaction cursor in ProkBot",
      },
      session: state.session,
      generation: state.generation,
      quiescent: state.quiescent,
      host,
      archive,
      messages: delivery?.messages ?? [],
      ...(receipt ? { receipt } : {}),
    };
  }
  async function stop() {
    if (!stopped && driver) {
      stopped = true;
      let result: unknown;
      try {
        result = await driver.stop();
      } catch (error) {
        if (error instanceof ProkbotExportIncomplete) {
          release!();
          record("prokbot.closed", {
            project: error.project,
            stopped: true,
            export: "INCOMPLETE",
          });
        }
        throw error;
      }
      release!();
      record("prokbot.closed", result);
      record("prokbot.final-ledger", ledger.archive());
      capture.assertOpen();
      check(!capture.capturesSince(last).length, "FORMAL_PROK_SHUTDOWN_CALL");
      if (w.steps[run.cursor()]?.action === "close")
        finishObservations(run, schedule, w);
    }
  }
  return {
    progress(active: { sequence: number; seq: number; kind?: string }) {
      if (
        stopped ||
        signal.aborted ||
        delivering !== active.sequence ||
        active.seq <= last ||
        active.seq < latestCall ||
        !["main_chat", "compaction_summary", "auto_review"].includes(
          active.kind ?? "",
        )
      )
        return;
      // Background extraction and late events from older calls are not turn progress.
      latestCall = active.seq;
      driver?.progress?.();
    },
    async guard() {
      check(driver && !stopped, "FORMAL_PROK_DOMAIN");
      await driver.guard?.();
      // Same-turn tool continuations can precede the next delivery checkpoint.
      // Block dispatch if any already completed reply changed serving identity.
      for (const x of capture.capturesSince(last))
        if (x.complete && x.receipt) checkedReceipt(x);
    },
    async suspend() {
      check(
        driver?.suspend && prior?.quiescent && release && !stopped,
        "FORMAL_PROK_BUSY",
      );
      const guest = await driver.suspend();
      stopped = true;
      capture.assertOpen();
      check(
        !capture.capturesSince(last).length &&
          guest.domain === run.spec.bindings.domain &&
          guest.bot === prior.session,
        "FORMAL_PROK_PAUSE_DRIFT",
      );
      const ledgerRef = record("prokbot.ledger", ledger.archive());
      record("prokbot.pause", {
        guest,
        cursor: run.cursor(),
        ledger: ledgerRef,
        group,
        returnedVersion: returnedVersion ?? null,
      } satisfies Pause);
      release();
    },
    async resume() {
      const p: Pause = read("prokbot.pause");
      check(
        "value" in p.ledger.content && p.cursor === run.cursor(),
        "FORMAL_PROK_PAUSE_DRIFT",
      );
      ledger.restore(
        run.json(p.ledger.content.value),
        p.ledger.content.value.sha256,
      );
      group = p.group;
      returnedVersion = p.returnedVersion ?? undefined;
      const from =
        run.refs.findLast((r) => r.source === "prokbot.coverage")?.sequence ??
        0;
      for (const ref of run.refs)
        if (
          ref.sequence > from &&
          ref.source === "prokbot.sources" &&
          "value" in ref.content
        )
          attempts.push(
            run.json(ref.content.value) as (typeof attempts)[number],
          );
      const original = read("prokbot.start"),
        before: NativeState = read("prokbot.state");
      driver = driverFactory({
        root,
        run,
        position: h.position,
        capture,
        ledger,
        signal,
      });
      check(driver.resume, "FORMAL_PROK_CANNOT_ATTACH");
      release = run.own("prokbot-domain");
      const r = await driver.resume(p.guest, original, before.generation);
      prior = await driver.snapshot([]);
      check(
        prior.session === before.session &&
          prior.generation === before.generation + 1 &&
          prior.session === p.guest.bot &&
          equal(sample(before).memory, sample(prior).memory) &&
          equal(sample(before).transcript, sample(prior).transcript) &&
          r.memoryRetained &&
          r.distinctHostStartTime &&
          r.sameDeviceId &&
          r.sameBotId &&
          !capture.capturesSince(last).length,
        "FORMAL_PROK_RESUME_DRIFT",
      );
      record("prokbot.attached", {
        cursor: p.cursor,
        state: prior,
        guest: p.guest,
        receipt: r,
      });
    },
    async prepare() {
      check(!driver && run.cursor() === 0, "FORMAL_PROK_OPEN");
      mkdir(path.dirname(root));
      fs.mkdirSync(root, { mode: 0o700 });
      driver = driverFactory({
        root,
        run,
        position: h.position,
        capture,
        ledger,
        signal,
      });
      release = run.own("prokbot-domain");
      await driver.boot();
      return await observe();
    },
    async deliver(d: Delivery) {
      check(driver && prior && !stopped, "FORMAL_PROK_DOMAIN");
      ledger.onInputDelivered(d.id, d.sequence);
      const route = mapRoute("prokbot", d);
      record("prokbot.input", {
        id: d.id,
        at: now(),
        tick: performance.now(),
        channel: route.channel,
        producer: route.producer,
      });
      delivering = h.position().sequence;
      try {
        const response = await driver.deliver(d, route.text);
        return observe({ d, ...response });
      } finally {
        delivering = undefined;
      }
    },
    async advance(op: Opportunity) {
      const startedAt = now(),
        start = performance.now();
      const remaining = () =>
        Math.min(
          Date.parse(op.deadline) - Date.now(),
          op.maxDurationMs - (performance.now() - start),
          op.maxDurationMs - (Date.now() - Date.parse(startedAt)),
        );
      let steps = 0;
      // One native timer tick per second, reserving time for the terminal read.
      while (steps < op.maxSteps && remaining() > 1200) {
        await delay(Math.min(1000, remaining() - 1200), undefined, { signal });
        capture.assertOpen();
        steps++;
      }
      const frame = await observe();
      frame.advance = {
        startedAt,
        steps,
        elapsedMs: performance.now() - start,
        quiescent: frame.quiescent,
      };
      return frame;
    },
    observe: () => observe(),
    async restart() {
      check(driver && prior && !stopped, "FORMAL_PROK_DOMAIN");
      await driver.restart();
      return await observe();
    },
    exposeResource: (r: VisibleResource) => {
      check(
        plan.tools.includes("sandbox_resource_read") &&
          plan.materials.includes(r.id),
        "FORMAL_PROK_RESOURCE",
      );
      const clean = ledger.exposeResource(r);
      record("prokbot.resource", {
        id: r.id,
        readOnly: clean.readOnly,
        resources: ledger.listResources(),
      });
      return clean;
    },
    ownWriteResult: (id: string) => ledger.ownWriteResult(id),
    stop,
  };
}
