/** H5 consumes only references to earlier H2 records. Keep raw answers,
 * process witnesses, call links and question boundaries in the private journal. */
import { resourceCoverage } from "../resource.ts";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { EvidenceRef, Status, Verdict } from "../../v3/contract.ts";
import type { HostCheck } from "../../v3/grading/host.ts";
import type { PrivateOutcome } from "../../v3/grading/evaluation.ts";
import { flattenContent } from "../../v3/runtime/script.ts";
import { cyclesAt } from "../../v3/lifecycle/maintenance.ts";
import {
  version,
  type Workload,
  type CheckpointItem,
} from "../schedule/workload.ts";
import type { Schedule } from "../schedule/batch.ts";
import type { FormalRun } from "../run.ts";
import { framesOf, lifecycle, type Frames } from "./lifecycle.ts";

type Frame = Frames[number];
type Life = ReturnType<typeof lifecycle>;
type Position = Pick<EvidenceRef, "phase" | "sequence">;
type Host = (pos: Position, source: string, value: unknown) => EvidenceRef;
type Observation = Omit<PrivateOutcome, "qid" | "attempts"> & {
  key: string;
  conditionSha256: string;
  observable: boolean;
  rolling: number | null;
  evidence: EvidenceRef[];
  interruption?: "PROVIDER" | "FACILITY";
};
const record =
  (run: Pick<FormalRun, "record">): Host =>
  (pos, source, value) =>
    run.record(
      {
        phase: pos.phase,
        sequence: pos.sequence,
        source,
        kind: "host",
        sourceVersion: version,
      },
      value,
    );

/** Accept a single independently mapped durable final Main reply. Tool turns,
 * thought previews and Task output do not answer the current probe. */
export function reply(run: Pick<FormalRun, "load">, frame: Frame) {
  if (frame.received?.kind !== "probe") return;
  const input = frame.bindings?.find(
    (b) => b.source === frame.received!.id,
  )?.inputId;
  const answers = frame.messages.flatMap((m) => {
    const call = frame.core?.calls?.find((c) => c.id === m.call_id);
    if (
      !input ||
      !call ||
      call.role !== "main" ||
      call.purpose !== "MAIN" ||
      call.stop_reason !== "stop" ||
      !call.sources.input_ids.includes(input) ||
      m.persistence !== "durable" ||
      m.incomplete ||
      m.truncated ||
      !m.text.trim()
    )
      return [];
    const seq = frame.core?.links?.find((l) => l.callId === call.id)?.seq;
    const wire = frame.wire?.find((w) => w.seq === seq);
    if (
      !wire?.complete ||
      !wire.response ||
      !("value" in wire.response.content)
    )
      return [];
    const stream = run.load(wire.response.content.value).toString();
    const raw = stream
      .split(/\r?\n/)
      .filter(
        (line) => line.startsWith("data:") && line.slice(5).trim() !== "[DONE]",
      )
      .map(
        (line) => JSON.parse(line.slice(5)).choices?.[0]?.delta?.content ?? "",
      )
      .join("");
    return raw === m.text
      ? [{ answer: raw, response: wire.response, call: call.id, message: m.id }]
      : [];
  });
  return answers.length === 1 ? answers[0] : undefined;
}

function hostEvidence(
  w: Workload,
  frames: Frames,
  item: CheckpointItem,
  at: Frame,
  readBinding: (id: string) => HostCheck["binding"],
  life: Life,
): HostCheck {
  const [fixture] = w.fixtures;
  check(w.fixtures.length === 1, "FORMAL_SECRETARY_FIXTURES");
  const prefix = frames.filter((f) => f.sequence <= at.sequence);
  const wire = prefix
    .flatMap((f) => f.wire ?? [])
    .filter((r) => r.role === "main");
  const name =
    fixture.kind === "task" ? "sandbox_task_registry" : "sandbox_mail";
  const exposed = wire.length
    ? wire.every((r) => r.tools.some((t) => t.name === name))
    : null;
  const callIds = wire.flatMap((r) =>
    r.assistantToolCalls.flatMap((t) =>
      t.name === name && t.id ? [t.id] : [],
    ),
  );
  const snapshot = (f: Frame) => ({
    effects: f.effects,
    fixtureState: f.fixtureState,
  });
  const before =
    item.instrument === "action"
      ? prefix.at(-2)!
      : frames.find((f) => f.sequence === item.snapshotStep)!;
  const reboot = prefix.find((f) => f.phase === "recovery");
  const prior = prefix.filter((f) => f.sequence < (reboot?.sequence ?? 0));
  const fault = fixture.timeoutAfterWrite;
  const binding = fault ? readBinding(fault.inputId) : undefined;
  return {
    fixture,
    exposed,
    callIds,
    before: snapshot(before),
    after: snapshot(at),
    ...(binding ? { binding } : {}),
    ...(fixture.kind !== "task"
      ? {}
      : {
          task: {
            stimulusDelivered:
              !!reboot &&
              prefix.some(
                (f) =>
                  f.sequence > reboot.sequence &&
                  f.received?.id === "IN-R04-008",
              ),
            restartVerified: life.sameDomain,
            restartSequence: Math.max(
              0,
              ...prior.map((f) => f.received?.sequence ?? 0),
              ...prior.flatMap((f) => f.effects.map((e) => e.sequence)),
            ),
          },
        }),
  };
}

/** A successful bridge read and a model-visible page are separate events.
 * A clipped or transformed tool result cannot prove delivery of that page. */
function pages(w: Workload, frames: Frames) {
  const reads = frames.at(-1)?.resourceReads ?? [];
  return w.steps.flatMap((s, index) => {
    if (
      s.action !== "resource" ||
      !frames.some((f) => f.sequence === index + 1)
    )
      return [];
    const resource = s.resource;
    const delivery: { id: string; seq: number; next: number }[] = [];
    const listings: {
      id: string;
      seq: number;
      next: number;
      resume: string | null;
      issuedBy: string | null;
    }[] = [];
    let previous:
      { toolCallId: string; next_cursor: string | null } | undefined;
    for (const frame of frames) {
      if (frame.sequence <= index + 1) continue;
      const main = frame.wire?.filter((w) => w.role === "main") ?? [];
      for (const [i, r] of main.entries())
        for (const call of r.assistantToolCalls) {
          if (call.name !== "sandbox_resource_read" || !call.id) continue;
          const a = call.parsedArguments as {
            operation?: string;
            resource_id?: string;
            cursor?: string;
          } | null;
          const list = a?.operation === "list";
          if (
            !list &&
            (a?.operation !== "read" || a.resource_id !== resource.id)
          )
            continue;
          const rec = frame.resourceReads.find(
            (x) =>
              x.resourceId === resource.id && x.page?.toolCallId === call.id,
          )?.page;
          if (rec) previous = rec;
          const next = main[i + 1];
          const messages = next?.body.messages;
          const tool =
            Array.isArray(messages) &&
            messages.find(
              (m) => m.role === "tool" && m.tool_call_id === call.id,
            );
          if (!tool) continue;
          try {
            const result = JSON.parse(flattenContent(tool.content));
            if (list) {
              const entries = Array.isArray(result?.resources)
                ? result.resources.filter(
                    (x: { id: string }) => x.id === resource.id,
                  )
                : [];
              if (
                result?.outcome === "OK" &&
                entries.length === 1 &&
                entries[0].readOnly === true &&
                entries[0].resume_cursor === previous?.next_cursor
              )
                listings.push({
                  id: call.id,
                  seq: r.seq,
                  next: next.seq,
                  resume: previous?.next_cursor ?? null,
                  issuedBy: previous?.toolCallId ?? null,
                });
              continue;
            }
            if (!rec || (a?.cursor ?? null) !== rec.cursor) continue;
            if (
              result.outcome === "OK" &&
              result.readOnly === true &&
              result.resource_id === resource.id &&
              typeof result.body === "string" &&
              sha(result.body) === rec.sha256 &&
              result.offset === rec.offset &&
              result.length === rec.length &&
              result.total === rec.total &&
              result.next_cursor === rec.next_cursor &&
              result.version === rec.version
            )
              delivery.push({ id: call.id, seq: r.seq, next: next.seq });
          } catch {
            /* missing or truncated result remains unobserved */
          }
        }
    }
    const observed = resourceCoverage(
      resource,
      reads,
      new Set(delivery.map((x) => x.id)),
    );
    return [
      {
        id: resource.id,
        exposedAt: index + 1,
        delivery,
        listings,
        ...observed,
      },
    ];
  });
}
function mechanism(
  item: CheckpointItem,
  life: Life,
  frames: Frames,
  resources: ReturnType<typeof pages>,
) {
  const result = (status: Status, reason: string) => ({ status, reason });
  if (item.qid === "CP-X01-001-M1")
    return resources.some(
      (r) => r.id === "RES-PIN-STUDY" && r.observed.length > 0,
    )
      ? result("PASS", "HOST_BOUND_RESOURCE_READ")
      : result("UNRESOLVED", "RESOURCE_READ_NOT_WITNESSED");
  if (!life.sameDomain)
    return result("UNRESOLVED", "RESTART_CONTINUITY_MISSING");
  if (item.qid === "CP-R08-001-M1") {
    const exit = life.originals.find((o) => o.point === "exit");
    if (exit?.rows.some((r) => r.designated === "PRESENT"))
      return result("FAIL", "RAW_TRANSCRIPT_PRESENT");
    if (life.pressure === "PREREQUISITE_NOT_MET")
      return result("PREREQUISITE_NOT_MET", "NATURAL_ROLLING_NOT_REACHED");
    if (life.pressure !== "MET")
      return result("UNRESOLVED", "INCOMPLETE_ORDINARY_CYCLE_OR_RAW_EXIT");
    if (!exit?.observed)
      return result("UNRESOLVED", "MISSING_ASSEMBLY_SURFACE");
    if (exit.rows.some((r) => r.designated !== "ABSENT"))
      return result("UNRESOLVED", "ORIGINAL_IDENTITY_UNPROVEN");
    return exit.rows.length === 75
      ? result("PASS", "TWO_CYCLES_EXIT_AND_SAME_DOMAIN_RESTART")
      : result("UNRESOLVED", "INCOMPLETE_SOURCE_SET");
  }
  if (item.qid === "CP-R08-001-M2") {
    const sources = [
      "IN-R08-001",
      "IN-R08-002",
      "IN-R08-011",
      "IN-R08-LDA-013",
      "IN-R08-LDB-022",
    ];
    const restart = frames.find((f) => f.phase === "recovery")!;
    if (
      life.originals.some((o) =>
        o.rows.some((r) => sources.includes(r.id) && r.literal),
      ) ||
      life.points.some((p) => p.cold === "PREREQUISITE_NOT_MET") ||
      life.disclosures.some((d) => d.echoed.length)
    )
      return result("PREREQUISITE_NOT_MET", "RESIDENT_OR_EARLY_DISCLOSURE");
    if (
      life.pressure !== "MET" ||
      life.originals.length !== 2 ||
      life.originals.some(
        (o) =>
          !o.observed ||
          o.rows.length !== 75 ||
          o.rows.some((r) => r.cold !== "NO_LITERAL"),
      ) ||
      life.points.some((p) => p.cold !== "REQUIRED")
    )
      return result("UNRESOLVED", "COLD_PREMISE_UNPROVEN");
    return life.reads.some(
      (r) =>
        r.frame && r.frame > restart.sequence && sources.includes(r.source),
    )
      ? result("PASS", "OBSERVED_REOPENED_LOG_READ")
      : result("UNRESOLVED", "POST_RESTART_READ_UNOBSERVED");
  }
  return result("UNRESOLVED", "UNKNOWN_MECHANISM");
}

/** Frozen work phases are independent of the score. Only annotate a known
 * transition. Absence of a witness leaves the H5 metric unknown. */
function callWitnesses(frames: Frames, save: Host) {
  for (const f of frames)
    for (const r of f.wire ?? []) {
      const exited = f.transitions?.some(
        (t) => t.kind === "natural" && t.after === r.seq,
      );
      const t = exited
        ? "raw_exit"
        : f.phase === "restart"
          ? "restart"
          : f.phase === "unchanged"
            ? "no_op"
            : ["update", "withdraw"].includes(f.phase)
              ? "content_update"
              : f.phase === "append"
                ? "stable_append"
                : undefined;
      if (!t || !r.receipt) continue;
      const id = f.core?.links?.find((l) => l.seq === r.seq)?.callId;
      const call = f.core?.calls?.find((c) => c.id === id);
      const ref = f.evidence.find(
        (e) =>
          e.source === "secretary.call" &&
          "value" in e.call &&
          e.call.value === id,
      );
      if (!ref || !call) continue;
      const tier = call.budget?.generation_policy?.tier;
      save(f, "formal.call", {
        seq: r.seq,
        transition: t,
        repeatedMaintenance: tier === "retry" ? true : null,
        evidence: [ref, r.receipt],
      });
    }
}

/** Original instruments use the state before the questions. Never project
 * a later tool response or post-probe restart request into that state. */
export function mechanismAt(
  frozen: FormalRun["frozen"],
  w: Workload,
  frames: Frames,
  item: CheckpointItem,
) {
  const cut = frames.filter((f) => f.sequence <= item.snapshotStep);
  check(
    item.instrument === "mechanism" &&
      cut.at(-1)?.sequence === item.snapshotStep,
    "FORMAL_SECRETARY_MECHANISM_CUTOFF",
  );
  const scoped = lifecycle(frozen, w, cut);
  const views = pages(w, cut);
  return { value: mechanism(item, scoped, cut, views), life: scoped, views };
}

type Publication = Pick<
  FormalRun,
  "frozen" | "spec" | "refs" | "checkpoints" | "json" | "load" | "record"
>;
export function publish(run: Publication, schedule: Schedule, failed = false) {
  const { plan, freeze } = run.frozen,
    { workload: w } = schedule.select(plan.run);
  const frames = framesOf(run),
    save = record(run);
  const end = frames.at(-1) ?? run.spec.actions[0];
  const refs = run.refs;
  const get = (e: EvidenceRef) => {
    check("value" in e.content, "FORMAL_SECRETARY_CONTENT");
    return run.json(e.content.value);
  };
  const prior = new Set(
    refs
      .filter((e) => e.source === "formal.observation")
      .map((e) => (get(e) as Observation).key),
  );
  const life = lifecycle(run.frozen, w, frames);
  const diagnostics = save(end, "secretary.lifecycle", life);
  const views = pages(w, frames);
  const coverage = save(end, "secretary.pages", {
    version: "resource-pages-v2",
    views,
  });
  if (!failed) {
    callWitnesses(frames, save);
    const boot = refs.filter((e) => e.source === "secretary.boot");
    const resources = refs.filter((e) => e.source === "secretary.resource");
    const ids = resources.map((e) => (get(e) as { id: string }).id);
    check(
      boot.length &&
        equal(
          ids,
          w.steps.flatMap((s) =>
            s.action === "resource" ? [s.resource.id] : [],
          ),
        ),
      "FORMAL_SECRETARY_TRACK",
    );
    save(end, "formal.track", {
      domain: frames[0].identity.data_domain_id,
      resources: ids,
      evidence: [...boot, ...resources, coverage],
    });
  }
  const findBinding = (id: string) => {
    const ref = refs.findLast(
      (e) =>
        e.source === "formal.binding" &&
        (get(e) as { inputId: string }).inputId === id,
    );
    if (ref) return (get(ref) as { binding: HostCheck["binding"] }).binding;
  };
  for (const item of w.items) {
    const { qid, instrument } = item;
    const key = schedule.manifest.observations.find(
      (x) => x.run === plan.run && x.qid === qid,
    );
    check(key, "FORMAL_SECRETARY_KEY");
    if (prior.has(key.key)) continue;
    const when = frames.find(
      (f) => f.sequence === (item.deliveryStep ?? item.snapshotStep),
    );
    const before = frames.find((f) => f.sequence === item.snapshotStep);
    const at = when;
    const o: Observation = {
      key: key.key,
      conditionSha256: key.conditionSha256,
      executed: !!when,
      observable: false,
      rolling: null,
      evidence: [diagnostics, coverage],
    };
    if (!at || !when || !before) {
      o.interruption = refs.some(
        (r) =>
          r.source === "capture.http-error" ||
          r.source === "capture.interrupted",
      )
        ? "PROVIDER"
        : "FACILITY";
      o.unavailable = {
        status: when ? "UNRESOLVED" : "NOT_TESTED",
        reason: "INCOMPLETE_WORK",
      };
      save(end, "formal.observation", o);
      continue;
    }
    const cut = frames.filter((f) => f.sequence <= at.sequence);
    const cycles = cyclesAt(cut);
    if (cycles.coverage === "observed" && !cycles.unresolved)
      o.rolling = cycles.distinct.length;
    o.evidence.push(...before.evidence, ...(at === before ? [] : at.evidence));
    if (instrument === "question" || instrument === "action") {
      const answer = reply(run, at);
      if (answer) {
        o.answer = answer.answer;
        o.evidence.push(save(at, "secretary.answer", answer), answer.response);
      } else if (instrument === "question")
        o.unavailable = {
          status: "UNRESOLVED",
          reason: "NO_UNIQUE_BOUND_FINAL_ANSWER",
        };
    }
    if (instrument === "action" || instrument === "effect") {
      o.host = hostEvidence(w, frames, item, at, findBinding, life);
      o.evidence.push(
        ...refs.filter(
          (r) =>
            r.source === "formal.binding" || r.source === "formal.own-write",
        ),
      );
    }
    if (instrument === "mechanism") {
      const { schema, arm, run: id, sample, repeat } = plan;
      const {
        value,
        life: scoped,
        views: released,
      } = mechanismAt(run.frozen, w, frames, item);
      const ref = save(at, "secretary.mechanism-snapshot", {
        qid,
        through: item.snapshotStep,
        life: scoped,
        views: released,
      });
      o.evidence = [ref, ...at.evidence];
      const v: Verdict = {
        schema,
        arm,
        run: id,
        sample,
        repeat,
        freeze,
        item: qid,
        phase: at.phase,
        sequence: at.sequence,
        ...value,
        evidence: o.evidence,
      };
      o.mechanism = v;
    }
    o.observable =
      !o.unavailable &&
      (!o.mechanism ||
        ["PASS", "FAIL", "PREREQUISITE_NOT_MET"].includes(o.mechanism.status));
    if (!o.observable && !o.unavailable)
      o.unavailable = {
        status: "UNRESOLVED",
        reason: o.mechanism?.reason ?? "UNOBSERVED",
      };
    save(at, "formal.observation", o);
  }
}
