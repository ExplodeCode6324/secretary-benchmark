import fs from "node:fs";
import { verifyPause } from "./recovery.ts";
import path from "node:path";
import {
  deploymentGuard,
  mkdir,
  repository,
  requireThat as check,
} from "../../../io.ts";
import { prokbot } from "../../v3/native/prokbot.ts";
import type { Context, Driver } from "../../v3/native/types.ts";
import { formalDigest } from "../contract.ts";
import { executeFormal, type ExecutionOptions } from "../run.ts";
import { startFormalCapture } from "../capture.ts";
import { bindWorkload } from "../schedule/execute.ts";
import { windowVersion } from "../schedule/window.ts";
import type { Schedule } from "../schedule/batch.ts";
import { version } from "../schedule/workload.ts";
import { preSend } from "./evidence.ts";
import { verifySettings } from "./settings.ts";
import { session } from "./session.ts";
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
      schedule.manifest.windowVersion === windowVersion &&
      schedule.schedule === formalDigest(schedule.manifest) &&
      workload.cuts.length === 2 &&
      workload.cuts.every((c) => c.sources.length === 12),
    "FORMAL_PROK_W2",
  );
  const root = path.join(
    repository,
    ".local/benchmark/formal-prokbot",
    spec.bindings.domain,
  );
  deploymentGuard(repository, root);
  return executeFormal(
    { ...options, recover: verifyPause(selected, root, factory !== prokbot) },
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
      const a = session(run, h, workload, capture, root, factory, signal);
      let first: unknown;
      try {
        const total = spec.actions.length;
        if (run.cursor()) await a.resume();
        while (run.cursor() < total && !run.stopping()) {
          if (run.cursor() === 0) {
            mkdir(path.dirname(root));
            fs.mkdirSync(root, { mode: 0o700 });
          }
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
        if (!first && errors.length) throw errors[0];
      }
    },
  );
}
