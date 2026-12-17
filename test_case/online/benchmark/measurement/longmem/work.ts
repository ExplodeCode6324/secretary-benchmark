import { firstFault, canContinue } from "./fault.ts";
import { directLane, directBody, directSpec, readDirect } from "./direct.ts";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  assertLease,
  lease,
  repository,
  requireThat as check,
  writeJSON,
} from "../../io.ts";
import { formalDigest as hash, type FormalSpec } from "../formal/contract.ts";
import { executeFormal, prepareFormal, type FormalRun } from "../formal/run.ts";
import { formalRoot, sealFormal, replay } from "../formal/journal.ts";
import { startFormalCapture } from "../formal/capture.ts";
import { secretarySettings } from "../formal/secretary/settings.ts";
import { nativeEvidence } from "../formal/secretary/native-store.ts";
import { routeEvidence } from "../formal/schedule/route.ts";
import { wireGuard } from "../formal/schedule/guard.ts";
import { finish, type WorkStep } from "../formal/schedule/workload.ts";
import { safe } from "../formal/host/store.ts";
import { workIdentity } from "../formal/authorization.ts";
import { serviceVersion } from "../formal/service-version.ts";
import { pairPolicy } from "../v3/pair.ts";
import { longMemSource } from "../v3/source.ts";
import { createFormalAdapter, type Frame } from "../v3/secretary/index.ts";
import { area, load, project, windowSize, version } from "./plan.ts";

type Batch = ReturnType<typeof load>;
export function runId(batch: string, i: number, direct = false) {
  return (direct ? "ld-" : "lm-") + batch + "." + (i + 1);
}
export function schedule(b: Batch, i: number, direct = false) {
  const { settings, source, config, items, data } = b.plan;
  const { deliveries } = project(b.all[i]);
  const steps: WorkStep[] = [
    { action: "open", phase: "open" },
    ...deliveries.map((delivery) => ({
      action: "deliver" as const,
      phase: delivery.kind,
      delivery,
    })),
    { action: "close", phase: "close" },
  ];
  const semanticTime = deliveries.at(-1)!.declaredTime!;
  const run = runId(config.batch, i, direct);
  const workload = finish({ semanticTime, steps, fixtures: [], items: [] });
  const { runtime, adapter, initial, prompts, ...rest } = settings;
  const spec: FormalSpec = {
    schema: "formal-v1",
    purpose: "formal",
    track: "longmem",
    route: config.route,
    idleMs: 120000,
    backoffMs: 1000,
    plan: {
      schema: "measurement-v3",
      ...rest,
      lifecyclePolicy: pairPolicy,
      arm: "secretary",
      sample: deliveries.at(-1)!.id,
      run,
      repeat: 1,
      transport: "live",
      taskMode: "default",
      semanticTime,
      materials: [data],
      opportunities: [
        {
          phase: "none",
          deadline: config.deadline,
          maxSteps: 0,
          maxDurationMs: 0,
        },
      ],
      reset: { trigger: "never", maxCount: 0, carry: [] },
      hashes: {
        source: source.sha256,
        inputs: items[i].inputs,
        runtime,
        adapter,
        scorer: hash("external-qa-v1"),
      },
    },
    actions: workload.actions,
    bindings: {
      batch: b.digest,
      domain: hash({ run, digest: b.digest }),
      initial,
      prompts,
      materials: data,
      schedule: workload.sha256,
      controls: hash("no-online-judge"),
      evidence: nativeEvidence,
      policy: hash(version),
    },
  };
  const body = direct ? directBody(deliveries) : null;
  return {
    workload,
    spec: body ? directSpec(spec, body) : spec,
    body,
    question: b.all[i].question,
  };
}

// routeEvidence binds the first Main call of this delivery to the actual
// Input id. Follow only that loop through any tool continuations.
export function finalReply(f: Pick<Frame, "messages" | "wire" | "core">) {
  const calls = (f.wire ?? [])
    .filter((w) => w.complete && w.role === "main")
    .map((w) => {
      const link = f.core?.links?.find((l) => l.seq === w.seq);
      return f.core?.calls?.find((c) => c.id === link?.callId);
    });
  const first = calls[0];
  if (!first) return null;
  const last = first.loop_id
    ? calls.findLast((c) => c?.loop_id === first.loop_id)
    : first;
  return (
    f.messages.findLast(
      (m) =>
        m.call_id === last?.id &&
        m.role === "assistant" &&
        m.source_kind === "assistant_response" &&
        m.persistence === "durable" &&
        m.outcome === "completed" &&
        !m.incomplete &&
        !m.truncated &&
        m.text.trim(),
    )?.text ?? null
  );
}
export function guardHistory(
  workload: ReturnType<typeof finish>,
  question: string,
) {
  const sentinels = [
    "has_answer",
    "answer_session_ids",
    "haystack_session_ids",
  ].filter(
    (key) =>
      !workload.steps.some(
        (s) => s.action === "deliver" && s.delivery.text.includes(key),
      ),
  );
  return wireGuard(workload, [question], sentinels).guard;
}
async function ingest(run: FormalRun, s: ReturnType<typeof schedule>) {
  const { spec, workload } = s;
  const root = path.join(
    repository,
    ".local/benchmark/secretary-formal",
    spec.bindings.domain,
  );
  const position = () => {
    const { sequence, phase } = spec.actions[run.cursor()];
    return { sequence, phase };
  };
  const guard = guardHistory(workload, s.question);
  let adapter: ReturnType<typeof createFormalAdapter> | undefined;
  const capture = await startFormalCapture({
    run,
    position,
    assertWire: (body) => guard(position().sequence, body),
    onProgress: (x) => adapter?.onProgress(x),
    onRequest: (r, signal) => adapter!.onRequest(r, signal),
    requestKey: (r) => adapter!.requestKey(r),
  });
  try {
    const a = (adapter = createFormalAdapter({ root, run, capture, position }));
    for (const step of workload.steps) {
      await run.step(step, async () => {
        if (step.action === "close") {
          await a.stop();
          return { state: { stopped: true } };
        }
        check(
          step.action === "open" || step.action === "deliver",
          "LONGMEM_ACTION",
        );
        const f =
          step.action === "deliver"
            ? await a.deliver(step.delivery)
            : await a.prepare();
        const state = f.snapshot?.identity.state;
        check(f.snapshot, "FORMAL_MISSING_SNAPSHOT");
        if (state === "CAPACITY_BLOCKED" || state === "RECOVERY_BLOCKED")
          throw Error("FORMAL_SECRETARY_" + state);
        if (step.action === "deliver") {
          const d = step.delivery;
          const bound = routeEvidence(
            run,
            "secretary",
            position().sequence,
            d,
            f.receipt,
          );
          check(
            equal(f.received, d) && bound.status === "BOUND",
            "FORMAL_UNBOUND_DELIVERY",
          );
          const reply = d.kind === "probe" ? finalReply(f) : null;
          run.record(
            {
              ...position(),
              source: "longmem.delivery",
              kind: "host",
              sourceVersion: version,
            },
            {
              id: d.id,
              order: d.sequence,
              sha256: hash(d),
              bound,
              reply,
              issues: f.issues,
            },
          );
          console.log(
            JSON.stringify({
              run: spec.plan.run,
              accepted: d.sequence,
              total: workload.steps.length - 2,
            }),
          );
        }
        return { state: { state, issues: f.issues }, watermark: f.watermark };
      });
    }
  } finally {
    try {
      await adapter?.stop();
    } finally {
      await capture.close();
    }
  }
}

export type End = {
  run: string;
  digest: string;
  seal: string;
  ms: number;
  error: ReturnType<typeof safe> | null;
  models: string[];
};
export async function work(batch: string, choice?: string, direct = false) {
  check(!process.env.BENCHMARK_DISABLE_TARGET, "LONGMEM_DISABLED");
  return lease(area, async (lease) => {
    const b = direct ? directLane(load(batch), true) : load(batch),
      { plan } = b,
      { config } = plan;
    const indices =
      choice === undefined
        ? plan.items.map((r) => r.index)
        : choice.split(",").map((n) => Number(n) - 1);
    check(
      indices.length &&
        new Set(indices).size === indices.length &&
        indices.every((n) => Number.isSafeInteger(n) && !!plan.items[n]),
      "LONGMEM_INDICES",
    );
    check(equal(longMemSource(), plan.source), "LONGMEM_SOURCE_DRIFT");
    check(
      !config.credential || workIdentity(config.credential) === plan.work,
      "LONGMEM_IDENTITY",
    );
    check(Date.parse(config.deadline) > Date.now(), "LONGMEM_EXPIRED");
    const runs = [];
    for (const i of indices) {
      const s = schedule(b, i, direct),
        id = s.spec.plan.run,
        root = formalRoot(id),
        dir = path.join(b.dir, String(i + 1));
      if (fs.existsSync(dir) || fs.existsSync(root)) continue;
      const begin = Date.now(),
        models = new Set<string>();
      check(
        direct || equal(secretarySettings(windowSize), plan.settings),
        "LONGMEM_SETTINGS",
      );
      const options = {
        id,
        credential: config.credential,
        current: () => {
          assertLease(lease, area);
          return s.spec;
        },
      };
      const { freeze, auth } = await prepareFormal(options);
      check((auth ? hash(auth) : null) === plan.work, "LONGMEM_IDENTITY");
      fs.mkdirSync(dir, { mode: 0o700 });
      let error = null;
      try {
        await executeFormal(
          {
            ...options,
            freeze,
            checkResponse: (raw, stream) => {
              models.add(serviceVersion(raw, stream));
            },
          },
          "run",
          (run) => (s.body ? readDirect(run, s.body) : ingest(run, s)),
        );
      } catch (e) {
        error = safe(e);
      }
      const h = replay(root);
      check(
        ["FINISHED", "FAILED"].includes(h.state) && !h.owners.size,
        "LONGMEM_STOP_UNCONFIRMED",
      );
      const sealed = await sealFormal(
        id,
        freeze,
        h.state === "FAILED" ? { incomplete: true } : undefined,
      );
      const end: End = {
        run: id,
        digest: b.digest,
        seal: sealed.digest,
        ms: Date.now() - begin,
        error,
        models: [...models],
      };
      writeJSON(path.join(dir, "end.json"), end);
      const result = {
        index: i + 1,
        ...end,
        first: h.failure,
        result: sealed.seal.result,
      };
      runs.push(result);
      console.log(JSON.stringify(result));
      if (
        h.failure &&
        !canContinue(
          firstFault(h.failure, error),
          [...h.wire.values()].some(
            (w) => w.status === "UNKNOWN" || w.status === "RESERVED",
          ),
        )
      )
        break;
    }
    return { batch, runs, planned: plan.items.length };
  });
}
