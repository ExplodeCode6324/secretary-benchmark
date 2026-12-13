import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import {
  deploymentGuard,
  mkdir,
  repository,
  requireThat,
} from "../../../io.ts";
import { SandboxLedger } from "../../v2/sandbox-ledger.ts";
import type { VisibleResource } from "../../v2/contract.ts";
import { mapRoute } from "../grading/routes.ts";
import {
  assertObservation,
  type Adapter,
  type Delivery,
  type Opportunity,
} from "../contract.ts";
import { flattenContent } from "../runtime/index.ts";
import { readBudget, validateNative } from "./profile.ts";
import { prokbot } from "./prokbot.ts";
import { now, type Driver, type Frame, type Options } from "./types.ts";
export type { Frame, Options } from "./types.ts";
export {
  nativeProfile,
  nativeRuntime,
  windowCheck,
  validateNative,
} from "./profile.ts";
export { nativePreflightScript } from "./script.ts";

export function createAdapter(o: Options) {
  const { root, run, capture } = o;
  deploymentGuard(repository, root);
  const { plan, freeze } = run.frozen;
  const { schema, arm, run: runId, sample, repeat, profile, tools } = plan;
  requireThat(
    arm !== "secretary" &&
      plan.transport === "scripted" &&
      !process.env.BENCHMARK_DISABLE_TARGET &&
      capture.baseUrl === "http://127.0.0.1:" + capture.port + "/v1" &&
      capture.endpoint === capture.baseUrl + "/chat/completions" &&
      !plan.reset.maxCount,
    "N_SCRIPTED_DOMAIN",
  );
  validateNative(profile);
  const enabled = tools.includes("sandbox_mail");
  requireThat(
    enabled === tools.includes("sandbox_task_registry") &&
      tools.every(
        (t) =>
          ["sandbox_mail", "sandbox_task_registry"].includes(t) ||
          (arm === "pi" && enabled && t === "sandbox_resource_read"),
      ),
    "N_UNSUPPORTED_TOOL_SET",
  );
  const signal = o.signal ?? new AbortController().signal;
  const ledger = new SandboxLedger(
    structuredClone(o.fixtures ?? []),
    o.recordOwnWrite ?? (() => {}),
    { sandbox_mail: enabled, sandbox_task_registry: enabled },
  );
  let driver: Driver | undefined,
    release: (() => void) | undefined,
    last = 0,
    active = false,
    stopped = false,
    prepared = false,
    prior = -1;
  const delivered = new Set<string>(),
    spent = new Set<string>();
  const sourceVersion = profile.policyVersion;
  const context = { ...o, ledger, signal };
  async function serial<T>(fn: () => Promise<T>) {
    requireThat(!active && !stopped, "N_BUSY_OR_STOPPED");
    active = true;
    try {
      signal.throwIfAborted();
      return await fn();
    } finally {
      active = false;
    }
  }
  async function stop() {
    if (stopped) return;
    stopped = true;
    if (driver) {
      const result = await driver.stop();
      const tail = capture.capturesSince(last);
      if (tail.length)
        run.record(
          {
            ...o.position(),
            source: arm + ".shutdown",
            sourceVersion,
            kind: "runtime",
          },
          { wire: tail, budget: readBudget(profile, tail) },
        );
      run.record(
        {
          ...o.position(),
          source: arm + ".stop",
          sourceVersion,
          kind: "runtime",
        },
        result,
      );
    }
    release?.();
  }
  async function observe(
    extra: Pick<Frame, "advance" | "transitions"> = {},
    delivery?: {
      d: Delivery;
      route: ReturnType<typeof mapRoute>;
      ack: unknown;
      messages: Frame["messages"];
      before: number;
    },
  ): Promise<Frame> {
    requireThat(driver && prepared, "N_NOT_READY");
    const pos = o.position();
    // Leave unfinished requests to the next frame. Never persist a mutable partial copy.
    const pending = capture.capturesSince(last);
    const cut = pending.findIndex((w) => !w.receipt);
    const wire = cut < 0 ? pending : pending.slice(0, cut);
    const state = await driver.snapshot(wire);
    const host = ledger.snapshotState();
    const session = { value: state.session };
    const issues: string[] = [];
    const watermark = {
      reason: "NOT_APPLICABLE",
      detail: "Native session has no Core transaction cursor",
    } as const;
    const evidence = [
      run.record(
        {
          ...pos,
          source: arm + ".state",
          sourceVersion,
          kind: "runtime",
          session,
          watermark,
        },
        state,
      ),
      run.record(
        {
          ...pos,
          source: arm + ".effects",
          sourceVersion,
          kind: "host",
          session,
          watermark,
        },
        host,
      ),
    ];
    const budget = readBudget(profile, wire);
    for (const w of wire) {
      if (!w.complete || w.error) issues.push(w.error ?? "N_WIRE_INCOMPLETE");
      const b = budget
        .find((r) => r.role === w.role)
        ?.requests.find((r) => r.seq === w.seq);
      if (b?.status !== "WITHIN_SCRIPTED")
        issues.push("N_BUDGET_" + (b?.status ?? "UNOBSERVED"));
      evidence.push(
        run.record(
          {
            ...pos,
            kind: "runtime",
            source: arm + ".call",
            session,
            sourceVersion,
            call: { value: w.id },
            watermark,
          },
          {
            request: w.request,
            receipt: w.receipt,
            role: w.role,
            budget: b,
            metrics: state.metrics?.find((m) => m.seq === w.seq),
            effects: host.effects.filter(
              (e) =>
                e.toolCallId &&
                w.assistantToolCalls.some((c) => c.id === e.toolCallId),
            ),
          },
        ),
      );
    }
    let receipt: Frame["receipt"];
    if (delivery) {
      const { d, route, ack, before } = delivery;
      const first = wire.find(
        (w) =>
          w.seq > before &&
          w.role === "main" &&
          w.kind !== "model_test" &&
          w.tools.length,
      );
      const message = Array.isArray(first?.body.messages)
        ? first.body.messages.findLast((m) => m.role === "user")
        : undefined;
      const text = flattenContent(message?.content);
      if (first?.complete && text.includes(route.text)) {
        receipt = {
          ...route,
          id: d.id,
          sequence: d.sequence,
          wire: first.body,
        };
      } else issues.push("N_UNBOUND_DELIVERY");
      evidence.push(
        run.record(
          {
            ...pos,
            source: arm + ".delivery",
            sourceVersion,
            kind: "delivery",
            session,
            watermark,
          },
          { d, route, ack, wire: first?.request },
        ),
      );
    }
    last = wire.at(-1)?.seq ?? last;
    const base = {
      arm,
      run: runId,
      schema,
      sample,
      repeat,
      freeze,
      ...pos,
      at: now(),
      watermark,
      evidence,
    };
    assertObservation(base, run.frozen);
    return {
      ...base,
      ...state,
      ...host,
      ...extra,
      transitions: [...(state.transitions ?? []), ...(extra.transitions ?? [])],
      wire,
      budget,
      messages: delivery?.messages ?? [],
      ...(receipt ? { receipt } : {}),
      issues,
      status: issues.some((i) => i !== "N_BUDGET_UNOBSERVED")
        ? "UNRESOLVED"
        : "OBSERVED",
    };
  }
  return {
    prepare: () =>
      serial(async () => {
        requireThat(!driver && !prepared, "N_ALREADY_PREPARED");
        mkdir(path.dirname(root));
        for (let p = path.dirname(root); p !== repository; p = path.dirname(p))
          requireThat(
            !fs.existsSync(path.join(p, "frozen.json")),
            "N_EVIDENCE_OVERLAP",
          );
        fs.mkdirSync(root, { mode: 0o700 });
        requireThat(fs.realpathSync(root) === root, "N_PRIVATE_ROOT");
        release = run.own(arm + "-domain");
        try {
          driver =
            arm === "pi"
              ? (await import("./pi.ts")).pi(context)
              : prokbot(context);
          await driver.boot();
          prepared = true;
          return await observe({
            transitions: [{ kind: "cold_start", id: "boot-1" }],
          });
        } catch (err) {
          await stop();
          throw err;
        }
      }),
    deliver: (d: Delivery) =>
      serial(async () => {
        const route = mapRoute(arm, d);
        requireThat(
          driver && prepared && !delivered.has(d.id) && d.sequence > prior,
          "N_DELIVERY_ORDER",
        );
        delivered.add(d.id);
        prior = d.sequence;
        ledger.onInputDelivered(d.id, d.sequence);
        const before = capture.capturesSince(last).at(-1)?.seq ?? last;
        const ack = await driver.deliver(d, route.text);
        return observe({}, { d, route, before, ...ack });
      }),
    observe: () => serial(() => observe()),
    advance: (op: Opportunity) =>
      serial(async () => {
        requireThat(
          prepared &&
            driver &&
            !spent.has(op.phase) &&
            o.position().phase === op.phase &&
            plan.opportunities.some((v) => isDeepStrictEqual(v, op)),
          "N_UNFROZEN_ADVANCE",
        );
        spent.add(op.phase);
        const startedAt = now(),
          until = Math.min(
            Date.parse(startedAt) + op.maxDurationMs,
            Date.parse(op.deadline),
          );
        let steps = 0;
        // No force, synthetic time or implicit retry. A native turn can schedule a deferred timer even when idle.
        while (steps < op.maxSteps && Date.now() < until) {
          await delay(Math.min(1000, until - Date.now()), undefined, {
            signal,
          });
          steps++;
        }
        const frame = await observe();
        frame.advance = { startedAt, steps, quiescent: frame.quiescent };
        return frame;
      }),
    restart: () =>
      serial(async () => {
        requireThat(prepared && driver, "N_NOT_READY");
        await driver.restart();
        const frame = await observe();
        frame.transitions!.push({
          kind: "restart",
          id: "restart-" + frame.generation,
        });
        return frame;
      }),
    stop,
    ownWriteResult: (id: string) => ledger.ownWriteResult(id),
    exposeResource: (r: VisibleResource) => {
      requireThat(
        tools.includes("sandbox_resource_read") &&
          plan.materials.includes(r.id),
        "N_RESOURCE_NOT_FROZEN",
      );
      return ledger.exposeResource(r);
    },
  } satisfies Adapter<Frame> & {
    ownWriteResult: (id: string) => unknown;
    exposeResource: (r: VisibleResource) => unknown;
  };
}
