import { interruptedObservations } from "./observations.ts";
import { verifyPause } from "./recovery.ts";
import path from "node:path";
import {
  deploymentGuard,
  repository,
  requireThat as check,
} from "../../../io.ts";
import { prokbot } from "../../v3/native/prokbot.ts";
import type { Context, Driver } from "../../v3/native/types.ts";
import { formalDigest } from "../contract.ts";
import { executeFormal, host, type ExecutionOptions } from "../run.ts";
import { startFormalCapture } from "../capture.ts";
import { bindWorkload } from "../schedule/execute.ts";
import { windowVersion } from "../schedule/window.ts";
import type { Schedule } from "../schedule/batch.ts";
import { version } from "../schedule/workload.ts";
import { preSend } from "./evidence.ts";
import { verifySettings } from "./settings.ts";
import { session } from "./session.ts";
export { replayProkbot } from "./observations.ts";
export { prokbotSettings } from "./settings.ts";

type Mode = "run" | "resume";
export function executeProkbot(
  options: ExecutionOptions,
  mode: Mode,
  schedule: Schedule,
  signal?: AbortSignal,
) {
  return execute(options, mode, schedule, prokbot, signal);
}
/** Loopback-only adapter harness. A fixture driver never receives a live lease. */
export function fixtureProkbot(
  options: ExecutionOptions,
  mode: Mode,
  schedule: Schedule,
  factory: (context: Context) => Driver,
  signal?: AbortSignal,
) {
  check(
    !options.credential &&
      schedule.manifest.route.kind === "fixture" &&
      options.current().route.kind === "fixture",
    "FORMAL_PROK_FIXTURE",
  );
  return execute(options, mode, schedule, factory, signal);
}
async function execute(
  options: ExecutionOptions,
  mode: Mode,
  schedule: Schedule,
  factory: (context: Context) => Driver,
  signal = new AbortController().signal,
) {
  const selected = schedule.select(options.id);
  const { spec, workload } = selected;
  verifySettings(spec);
  check(
    schedule.manifest.version === version &&
      (spec.purpose !== "window" ||
        schedule.manifest.windowVersion === windowVersion) &&
      schedule.schedule === formalDigest(schedule.manifest) &&
      (spec.purpose !== "window" ||
        (workload.cuts.length === 2 &&
          workload.cuts.every((c) => c.sources.length === 12))),
    "FORMAL_PROK_SCHEDULE",
  );
  const root = path.join(
    repository,
    ".local/benchmark/formal-prokbot",
    spec.bindings.domain,
  );
  deploymentGuard(repository, root);
  const proof = verifyPause(selected, root, factory !== prokbot);
  return executeFormal(
    {
      ...options,
      recover: async (prefix) => {
        const own = await proof(prefix);
        if (!options.recover) return own;
        const external = await options.recover(prefix);
        return { ...external, evidenceSha256: formalDigest([own, external]) };
      },
    },
    mode,
    async (run) => {
      check(
        factory === prokbot || run.spec.route.kind === "fixture",
        "FORMAL_PROK_FIXTURE",
      );
      const h = bindWorkload(run, schedule);
      const capture = await startFormalCapture({
        run,
        position: h.position,
        assertWire: h.assertWire,
        signal,
        onProgress: (active) => a.progress(active),
        async onRequest(req) {
          const ref = run.refs.findLast(
            (r) =>
              r.source === "capture.request" &&
              "value" in r.call &&
              r.call.value === "wire-" + req.seq,
          );
          check(ref && "value" in ref.content, "FORMAL_PROK_REQUEST");
          const policy = preSend(
            spec.plan.profile,
            req,
            run.load(ref.content.value).toString(),
          );
          await a.guard();
          run.record(
            {
              ...h.position(),
              source: "prokbot.policy",
              sourceVersion: version,
              kind: "host",
              call: ref.call,
            },
            { request: ref, policy },
          );
        },
      });
      const a = session(
        run,
        h,
        workload,
        schedule,
        capture,
        root,
        factory,
        signal,
      );
      let first: unknown;
      try {
        const total = spec.actions.length;
        if (run.cursor()) await a.resume();
        while (run.cursor() < total && !run.stopping()) {
          signal.throwIfAborted();
          try {
            await h.step(a);
          } catch (error) {
            if (!(
              error instanceof Error &&
              error.message === "FORMAL_STOP_REQUESTED" &&
              run.stopping()
            ))
              throw error;
            break;
          }
        }
        if (run.cursor() && run.cursor() < total) await a.suspend();
        return { cursor: run.cursor(), total, paused: run.cursor() < total };
      } catch (e) {
        first = e;
        // The rejected request records the cause before the driver observes
        // closure. H2 already saved that secondary error in the UNKNOWN
        // checkpoint. Surface the first refusal for exact host reconciliation.
        if (
          e instanceof Error &&
          e.message === "FORMAL_CAPTURE_CLOSED" &&
          spec.purpose === "window" &&
          spec.plan.prokbotBuild?.variant === "original"
        ) {
          const { failure, wire } = host(run).h;
          const { captures } = capture.state();
          if (
            failure?.reason === "FORMAL_CAP_UNKNOWN" &&
            !wire.size &&
            captures.length === 1 &&
            captures[0].error === failure.reason
          )
            throw Error(failure.reason, { cause: e });
        }
        throw e;
      } finally {
        const errors: unknown[] = [];
        try {
          await a.stop();
        } catch (e) {
          errors.push(e);
        }
        try {
          await capture.close();
        } catch (e) {
          errors.push(e);
        }
        if (first || errors.length) {
          try {
            interruptedObservations(run, schedule, workload);
          } catch (e) {
            errors.push(e);
          }
        }
        if (!first && errors.length) throw errors[0];
      }
    },
  );
}
