import { firstFault, classify } from "./fault.ts";
import { directLane, directAnswer } from "./direct.ts";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual as equal } from "node:util";
import {
  deploymentGuard,
  read,
  repository,
  requireThat as check,
  sha,
  writeJSON,
} from "../../io.ts";
import { formalDigest as hash } from "../formal/contract.ts";
import { serviceVersion } from "../formal/service-version.ts";
import { formalRoot, verifyFormal, load as blob } from "../formal/journal.ts";
import { privateJSON, safe } from "../formal/host/store.ts";
import { charges, aggregateCharges } from "./meter.ts";
import type { FormalWire } from "../formal/transport.ts";
import { load, project } from "./plan.ts";
import { runId, schedule, type End } from "./work.ts";
type Batch = ReturnType<typeof load>;
type Prediction = { question_id: string; hypothesis: string };
type Label = Prediction & { autoeval_label: { model: string; label: boolean } };

export function labels(text: string, predictions: Prediction[]) {
  const allowed = new Map(
    predictions.map((p) => [p.question_id, p.hypothesis]),
  );
  const result = new Map<string, boolean>();
  let judge: string | null = null;
  for (const line of text.split(/\r?\n/).filter((s) => s.trim())) {
    const q = JSON.parse(line) as Label;
    const j = q.autoeval_label;
    check(
      typeof q.hypothesis === "string" &&
        allowed.get(q.question_id) === q.hypothesis &&
        !result.has(q.question_id),
      "LONGMEM_UNBOUND_LABEL",
    );
    check(
      typeof j?.model === "string" &&
        j.model.trim() &&
        (!judge || judge === j.model) &&
        typeof j.label === "boolean",
      "LONGMEM_JUDGE",
    );
    judge = j.model;
    result.set(q.question_id, j.label);
  }
  return { judge, result };
}
type Reading = Pick<
  FormalWire,
  "usage" | "role" | "complete" | "servedModel" | "startedAt" | "finishedAt"
>;
export function usage(wires: Reading[]) {
  let prompt = 0,
    completion = 0,
    cached = 0,
    metered = 0,
    unknownCache = 0,
    latencyMs = 0;
  for (const w of wires) {
    const u = w.usage,
      p = u?.prompt_tokens,
      c = u?.completion_tokens;
    if (w.finishedAt)
      latencyMs += Date.parse(w.finishedAt) - Date.parse(w.startedAt);
    if (typeof p !== "number" || typeof c !== "number") continue;
    metered++;
    prompt += p;
    completion += c;
    const hit =
      (u?.prompt_tokens_details as { cached_tokens?: number })?.cached_tokens ??
      u?.prompt_cache_hit_tokens;
    if (typeof hit === "number") cached += hit;
    else unknownCache++;
  }
  return {
    calls: wires.length,
    completed: wires.filter((w) => w.complete).length,
    metered,
    prompt,
    completion,
    cached,
    unknownCache,
    latencyMs,
    costsUSD: charges(wires),
    served: [
      ...new Set(wires.flatMap((w) => (w.servedModel ? [w.servedModel] : []))),
    ],
  };
}
export function meteredRun(
  end: End,
  first: End["error"],
  wires: Reading[],
  effects: { status: string }[],
) {
  const wireUnknown = effects.filter((w) => w.status === "UNKNOWN").length;
  const wireReserved = effects.filter((w) => w.status === "RESERVED").length;
  return {
    ...end,
    first,
    usage: usage(wires),
    byRole: Object.fromEntries(
      [...new Set(wires.map((w) => w.role ?? "unknown"))].map((role) => [
        role,
        usage(wires.filter((w) => (w.role ?? "unknown") === role)),
      ]),
    ),
    accepted: 0,
    wireUnknown,
    wireReserved,
    unresolvedEffect: wireUnknown + wireReserved > 0,
  };
}
export function evidenceFailure(
  record: ReturnType<typeof meteredRun> | null,
  fault: string,
) {
  return {
    record,
    fault,
    source: record?.unresolvedEffect ? "unresolved-effect" : "adapter",
    hypothesis: null,
  };
}
export function inspect(b: Batch, i: number, direct = false) {
  const run = runId(b.plan.config.batch, i, direct),
    root = formalRoot(run),
    dir = path.join(b.dir, String(i + 1)),
    file = path.join(dir, "end.json");
  if (!fs.existsSync(file))
    return {
      fault:
        fs.existsSync(root) || fs.existsSync(dir) ? "INCOMPLETE" : "NOT_RUN",
      source: "unmeasured",
      hypothesis: null,
      record: null,
    };
  let record: ReturnType<typeof meteredRun> | null = null;
  try {
    const end = privateJSON<End>(file);
    check(end.digest === b.digest && end.run === run, "LONGMEM_END");
    const h = verifyFormal(root, end.seal),
      { spec, body } = schedule(b, i, direct);
    check(
      equal(h.frozen.spec, spec) &&
        (!h.frozen.auth
          ? b.plan.work === null
          : hash(h.frozen.auth) === b.plan.work) &&
        !h.owners.size,
      "LONGMEM_BINDING",
    );
    const rows = <T>(source: string) =>
      h.refs
        .filter((r) => r.source === source)
        .map((r) => {
          check("value" in r.content, "LONGMEM_EVIDENCE");
          return h.json(r.content.value) as T;
        });
    // Account for verified requests even if subsequent product evidence is incomplete.
    const wires = rows<FormalWire>("capture.receipt");
    record = meteredRun(end, h.failure ?? null, wires, [...h.wire.values()]);
    if (record.unresolvedEffect)
      return evidenceFailure(record, firstFault(h.failure, end.error));
    const derivedVersions = wires
      .filter((w) => w.complete)
      .map((w) => {
        check(w.response && "value" in w.response.content, "LONGMEM_RESPONSE");
        return serviceVersion(
          blob(root, w.response.content.value).toString(),
          w.stream,
        );
      });
    record.models = [...new Set(derivedVersions)];
    const receipts = rows<{
      sha256: string;
      reply: string | null;
      order: number;
      bound: { status: string };
    }>("longmem.delivery");
    record.accepted = receipts.length;
    const deliveries = project(b.all[i]).deliveries;
    check(
      receipts.every(
        (r, n) =>
          r.order === n + 1 &&
          r.sha256 === hash(deliveries[n]) &&
          r.bound.status === "BOUND",
      ),
      "LONGMEM_RECEIPTS",
    );
    if (h.seal.result !== "COMPLETE") {
      const fault = firstFault(h.failure, end.error);
      return {
        fault,
        source: classify(fault).source,
        record,
        hypothesis: null,
      };
    }
    if (body) {
      const hypothesis = directAnswer(root, body, wires);
      return {
        record: { ...record, accepted: deliveries.length },
        fault: hypothesis ? null : "NO_DIRECT_REPLY",
        source: hypothesis ? null : "model",
        hypothesis,
      };
    }
    const stop = rows<{ confirmed: boolean; graceful: boolean }>(
      "secretary.termination",
    );
    const boot = rows<{
      sources: { activeCore: unknown };
      containment: boolean;
    }>("secretary.boot");
    check(
      stop.length === 1 &&
        stop[0].confirmed &&
        stop[0].graceful &&
        boot.length === 1 &&
        boot[0].containment &&
        equal(boot[0].sources.activeCore, b.plan.source.core),
      "LONGMEM_ISOLATION",
    );
    check(
      receipts.length === deliveries.length &&
        wires.length > 0 &&
        wires.every((w) => w.complete && w.channel === "target"),
      "LONGMEM_RECEIPTS",
    );
    const hypothesis = receipts.at(-1)!.reply;
    return hypothesis
      ? { record, fault: null, source: null, hypothesis }
      : { record, fault: "NO_REPLY", source: "secretary", hypothesis: null };
  } catch (e) {
    return evidenceFailure(record, safe(e).reason);
  }
}
type Observation = ReturnType<typeof inspect>;
type ScoreRow = {
  hypothesis: string | null;
  label: boolean | null;
  type: string;
  cutoff: string | null;
  abstention: boolean;
};
export function summarize(rows: ScoreRow[]) {
  const planned = rows.length,
    answered = rows.filter((r) => r.hypothesis).length,
    judged = rows.filter((r) => r.label !== null).length,
    correct = rows.filter((r) => r.label === true).length;
  return {
    planned,
    answered,
    judged,
    correct,
    incorrect: judged - correct,
    missing: planned - answered,
    unjudged: answered - judged,
    coverage: planned ? answered / planned : null,
    accuracyJudged: judged ? correct / judged : null,
    correctOverPlan: planned ? correct / planned : null,
  };
}
export function snapshot(
  b: Batch,
  obs: Observation[],
  input?:
    | string
    | {
        judge: string | null;
        settings: string | null;
        pack: string;
        digest: string | null;
        result: Map<string, boolean>;
      },
  direct = false,
) {
  const predictions = obs.flatMap((r, i) =>
    r.hypothesis
      ? [{ question_id: b.plan.items[i].question_id, hypothesis: r.hypothesis }]
      : [],
  );
  const jsonl = predictions.map((p) => JSON.stringify(p) + "\n").join("");
  const blind = typeof input === "object" ? input : null;
  const raw = typeof input === "string" ? read(input).toString() : "";
  check(!input || !!blind || !!raw.trim(), "LONGMEM_EMPTY_LABELS");
  const { judge, result } = blind ?? labels(raw, predictions);
  const table = obs.map((r, i) => {
    const item = b.plan.items[i],
      label = result.get(item.question_id) ?? null;
    return {
      ...item,
      ...r,
      label,
      ...(r.hypothesis && label === null
        ? { source: "judge", fault: "UNJUDGED" }
        : {}),
    };
  });
  const groups = (key: (r: (typeof table)[number]) => string) =>
    Object.fromEntries(
      [...new Set(table.map(key))].map((k) => [
        k,
        summarize(table.filter((r) => key(r) === k)),
      ]),
    );
  const records = table.flatMap((r) => (r.record ? [r.record] : []));
  const sum = (fn: (r: (typeof records)[number]) => number) =>
    records.reduce((n, r) => n + fn(r), 0);
  const totals = summarize(table);
  const summary = {
    arm: direct ? "direct" : "secretary",
    batch: b.plan.config.batch,
    split: b.plan.config.split,
    fixture: b.plan.config.route.kind === "fixture",
    digest: b.digest,
    judge,
    benchmark: b.plan.source.benchmark,
    core: direct ? null : b.plan.source.core.commit,
    evidenceVersion: b.plan.version,
    data: b.plan.data,
    model: b.plan.model,
    effectiveWindow: b.plan.settings.profile.roles[0].effectiveWindow,
    developmentExposed: b.plan.config.split === "full" ? 6 : null,
    scoreVariant: judge
      ? blind
        ? "internal-blind"
        : "internal-import"
      : "ungraded",
    judgeSettings: blind?.settings ?? null,
    packetDigest: blind?.pack ?? null,
    predictionDigest: sha(jsonl),
    labelProvenance: judge ? "external-file-unverified" : null,
    labelDigest: blind ? blind.digest : input ? sha(raw) : null,
    status: totals.judged === totals.planned ? "GRADED" : "PARTIAL",
    totals,
    strict: summarize(table.filter((r) => !r.cutoff)),
    strictByType: Object.fromEntries(
      [...new Set(table.map((r) => r.type))].map((t) => [
        t,
        summarize(table.filter((r) => !r.cutoff && r.type === t)),
      ]),
    ),
    timeConflicts: summarize(table.filter((r) => !!r.cutoff)),
    abstention: summarize(table.filter((r) => r.abstention)),
    byType: groups((r) => r.type),
    bySource: groups((r) => r.source ?? "graded"),
    usage: {
      runs: records.length,
      elapsedMs: sum((r) => r.ms),
      requestMs: sum((r) => r.usage.latencyMs),
      calls: sum((r) => r.usage.calls),
      metered: sum((r) => r.usage.metered),
      unknown: sum((r) => r.wireUnknown),
      reserved: sum((r) => r.wireReserved),
      unresolvedEffects: sum((r) => r.wireUnknown + r.wireReserved),
      unverified: table.filter((r) => !r.record && r.fault !== "NOT_RUN")
        .length,
      prompt: sum((r) => r.usage.prompt),
      completion: sum((r) => r.usage.completion),
      cached: sum((r) => r.usage.cached),
      unknownCache: sum((r) => r.usage.unknownCache),
      costsUSD: aggregateCharges(records.map((r) => r.usage.costsUSD)),
      byRole: Object.fromEntries(
        [...new Set(records.flatMap((r) => Object.keys(r.byRole)))].map(
          (role) => {
            const us = records.flatMap((r) =>
              r.byRole[role] ? [r.byRole[role]] : [],
            );
            return [
              role,
              {
                calls: us.reduce((n, r) => n + r.calls, 0),
                prompt: us.reduce((n, r) => n + r.prompt, 0),
                completion: us.reduce((n, r) => n + r.completion, 0),
                costsUSD: aggregateCharges(us.map((r) => r.costsUSD)),
              },
            ];
          },
        ),
      ),
      served: [...new Set(records.flatMap((r) => r.usage.served))],
      versions: [...new Set(records.flatMap((r) => r.models))],
    },
  };
  const output = { ...summary, table };
  const id = hash(output),
    prefix = path.join(b.dir, id);
  const preds = prefix + ".jsonl",
    report = prefix + ".json";
  if (!fs.existsSync(preds)) {
    const tmp = preds + "." + process.pid;
    fs.writeFileSync(tmp, jsonl, { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, preds);
  }
  check(read(preds).toString() === jsonl, "LONGMEM_EXPORT_CHANGED");
  writeJSON(report, output);
  return { ...summary, predictions: preds, report };
}
export async function report(
  batch: string,
  watch: boolean,
  labelsFile?: string,
  direct = false,
) {
  const b = direct ? directLane(load(batch)) : load(batch);
  const input = labelsFile ? path.resolve(labelsFile) : undefined;
  if (input) deploymentGuard(repository, input);
  const done = new Map<number, Observation>();
  let prior = -1;
  for (;;) {
    const obs = b.plan.items.map(({ index: i }) => {
      if (done.has(i)) return done.get(i)!;
      const r = inspect(b, i, direct);
      if (r.source !== "unmeasured" && r.fault !== "ATOMIC_READ_CONTENTION")
        done.set(i, r);
      return r;
    });
    if (!watch || done.size === obs.length)
      return snapshot(b, obs, input, direct);
    if (prior !== done.size) {
      console.log(JSON.stringify(snapshot(b, obs, undefined, direct)));
      prior = done.size;
    }
    await delay(5000);
  }
}
