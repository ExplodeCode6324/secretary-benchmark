import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { FrozenPlan, Checkpoint, ContentRef } from "../../v3/contract.ts";
import type { Frame } from "../../v3/secretary/index.ts";
import { cyclesAt, maintenance } from "../../v3/lifecycle/maintenance.ts";
import { requests } from "../../v3/lifecycle/requests.ts";
import { binding, auditPoint } from "../../v3/lifecycle/exit.ts";
import type { Trajectory } from "../../v3/lifecycle/types.ts";
import { estimate, flattenContent } from "../../v3/runtime/script.ts";
import { mapRoute } from "../../v3/grading/routes.ts";
import type { Workload } from "../schedule/workload.ts";
import type { Schedule } from "../schedule/batch.ts";
import type { FormalWire } from "../transport.ts";
import { verifyFormal } from "../journal.ts";
import { originals } from "./originals.ts";

export function framesOf(source: {
  checkpoints: Checkpoint[];
  json: (ref: ContentRef) => unknown;
}) {
  return source.checkpoints.flatMap((c) => {
    if (c.dispatch !== "COMPLETED" || c.phase === "stop") return [];
    const f = source.json(c.state) as Frame;
    check(
      f.sequence === c.sequence &&
        f.phase === c.phase &&
        f.freeze === c.freeze &&
        f.snapshot &&
        f.core &&
        equal(f.watermark, c.watermark),
      "FORMAL_SECRETARY_FRAME",
    );
    // Keep current call diagnostics and the identity, not an in-memory copy of
    // every previous timeline, request and full snapshot at every checkpoint.
    const identity = f.snapshot.identity;
    delete f.snapshot;
    const current = new Set(f.wire?.map((w) => w.seq));
    f.core.links = f.core.links?.filter((x) => current.has(x.seq));
    const ids = new Set(f.core.links?.map((x) => x.callId));
    f.core.calls = f.core.calls?.filter((x) => ids.has(x.id));
    return [{ ...f, identity }];
  });
}
export type Frames = ReturnType<typeof framesOf>;

function trajectory(w: Workload): Trajectory {
  const deliveries = w.steps.flatMap((s) =>
    s.action === "deliver" ? [s] : [],
  );
  return {
    version: "C16-v3",
    semanticTime: w.semanticTime,
    long: !!w.cuts.length,
    steps: deliveries,
    boundaries: w.cuts.map((c) => c.sources),
    targets: w.cuts.map(({ source }) => {
      const d = deliveries.find((s) => s.delivery.id === source)!.delivery;
      const body = d.text,
        tag = /accession ([a-f0-9]{12})\./.exec(body)?.[1];
      return {
        id: source,
        version: "1",
        source,
        body,
        fragments: tag
          ? [tag, body.split(". ")[1]]
          : [body.slice(0, 32), body.slice(-32)],
        answers: tag ? [tag] : [body],
        kind: "cold",
        speaker: "user",
      };
    }),
  };
}

export function lifecycle(frozen: FrozenPlan, w: Workload, frames: Frames) {
  const ordered = requests(frozen, frames);
  const upkeep = maintenance(frozen, frames);
  const t = trajectory(w);
  const pre = frames.filter(
    (f) =>
      f.sequence <
      (frames.find((f) => f.phase === "exit")?.sequence ?? Infinity),
  );
  const ordinary = cyclesAt(pre);
  const cuts = w.cuts.map((c) => {
    const before = frames.filter((f) => f.sequence <= c.sequence);
    const atCut = cyclesAt(before);
    const sources = c.sources.map((source) => {
      const b = binding(before, source);
      const f = before.find((f) => f.received?.id === source);
      const cycle = atCut.cycles.find(
        (x) =>
          atCut.distinct.includes(x.id) &&
          x.latest.sources.items.some(
            (i) => i.id === b?.eventId && !i.withdrawn,
          ),
      );
      return {
        source,
        delivered: f?.sequence ?? null,
        input: b?.inputId ?? null,
        event: b?.eventId ?? null,
        handled: b?.handled ?? null,
        cycle: cycle?.id ?? null,
        range: cycle?.latest.source_boundary ?? null,
        extraction: cycle?.latest.stages.extraction.state ?? null,
        merge: cycle?.latest.stages.merge.state ?? null,
      };
    });
    const upper = sources.at(-1)!;
    const following = frames.find((f) => f.received?.id === c.following);
    const covered = sources.filter(
      (x) => x.cycle && x.input && x.event && x.handled && x.delivered,
    ).length;
    return {
      ...c,
      sources,
      covered,
      upperBound: upper.range?.end_sequence ?? null,
      followingStep: following?.sequence ?? null,
      followingWire:
        following?.wire?.find((r) => r.role === "main")?.seq ?? null,
      complete:
        atCut.coverage === "observed" &&
        atCut.unresolved === 0 &&
        covered === sources.length &&
        new Set(sources.map((s) => s.event)).size === covered &&
        sources.every(
          (s) =>
            s.range &&
            upper.range &&
            s.range.end_sequence <= upper.range.end_sequence,
        ) &&
        !!following?.receipt &&
        following.sequence > c.sequence,
    };
  });
  const points = t.targets.flatMap((target) =>
    (["exit", "restart"] as const).map((point) =>
      auditPoint(t, frames, ordered, true, target, point),
    ),
  );
  const exits = points.filter((p) => p.point === "exit");
  const distinct =
    cuts.length === 2 &&
    cuts.every((c) => c.complete && c.upperBound !== null) &&
    cuts[1].upperBound! > cuts[0].upperBound! &&
    cuts[0].sources.at(-1)!.cycle !== cuts[1].sources.at(-1)!.cycle;
  const pressure =
    cuts.length === 0
      ? "NOT_APPLICABLE"
      : ordinary.coverage !== "observed" ||
          ordinary.unresolved ||
          !distinct ||
          exits.some((p) => p.rawExit === "UNRESOLVED") ||
          !upkeep.resetConforms ||
          upkeep.opportunities.some((o) => o.status !== "WITHIN")
        ? "UNRESOLVED"
        : exits.every(
              (p) =>
                p.natural && p.cycle && p.eligibility === "OBSERVED_ELIGIBLE",
            ) && ordinary.distinct.length >= 2
          ? "MET"
          : "PREREQUISITE_NOT_MET";
  const reboot = frames.find((f) => f.phase === "recovery");
  const prior = reboot && frames.findLast((f) => f.sequence < reboot.sequence);
  const sameDomain = !!(
    prior &&
    reboot &&
    reboot.generation === prior.generation + 1 &&
    prior.identity.instance_id !== reboot.identity.instance_id &&
    prior.identity.session_id === reboot.identity.session_id &&
    prior.identity.data_domain_id === reboot.identity.data_domain_id &&
    reboot.transitions?.some((x) => x.kind === "restart")
  );
  const calls = ordered.map(({ wire, call, phase, frame }) => {
    const w = wire as FormalWire,
      b = call?.budget,
      policy = b?.generation_policy;
    const prompt = w.usage?.prompt_tokens;
    const blocks =
      call?.request_evidence.semantic?.blocks.map((x) => x.kind) ?? [];
    const memory = blocks.indexOf("working_memory"),
      turn = blocks.indexOf("dynamic_turn_context");
    const observed = frames.find((f) => f.sequence === frame);
    const first = observed?.received;
    const assembly = observed?.assembly?.find(
      (a) => a.id === call?.id && a.context === call?.context_id,
    )?.budget;
    const layout =
      call?.role !== "main"
        ? null
        : {
            version: policy?.memory_layout_version ?? null,
            memory,
            turn,
            projection: call.projected_consciousness_revision ?? null,
            observed: !!(
              policy?.memory_layout_version === 2 &&
              turn >= 0 &&
              turn === blocks.lastIndexOf("dynamic_turn_context") &&
              (call.projected_consciousness_revision == null
                ? memory === -1
                : memory >= 0 &&
                  memory < turn &&
                  memory === blocks.lastIndexOf("working_memory")) &&
              frames
                .find((f) => f.sequence === frame)
                ?.core?.requestMemory?.some((r) => r.seq === wire.seq)
            ),
          };
    return {
      seq: w.seq,
      phase,
      frame,
      role: w.role,
      call: call?.id ?? null,
      stop: call?.stop_reason ?? null,
      finish: w.finish ?? null,
      source: first?.id ?? null,
      layout,
      policy,
      method: b?.count_method ?? null,
      countSource: b?.count_source ?? null,
      window: b?.effective_context_window ?? null,
      usable: b?.usable_input_tokens ?? null,
      world: b?.world_reserve_tokens ?? null,
      nativeEstimate: b?.estimated_tokens ?? null,
      assemblyEstimate: assembly?.estimated_tokens ?? null,
      assemblyMethod: assembly?.count_method ?? null,
      assemblySource: assembly?.count_source ?? null,
      toolReserve: b?.tool_reserve_tokens ?? null,
      serializedCl100k: w.body ? estimate(JSON.stringify(w.body)) : null,
      remainingEstimate: b ? b.usable_input_tokens - b.estimated_tokens : null,
      remainingPrompt:
        b && typeof prompt === "number" ? b.usable_input_tokens - prompt : null,
      cap: w.maxTokens ?? null,
      requestBytes:
        w.request && "value" in w.request.content
          ? w.request.content.value.bytes
          : null,
      budget: w.liveBudget ?? null,
      usage: call?.usage ?? null,
    };
  });
  const roles = frozen.plan.profile.roles.map((b) => ({
    role: b.role,
    requests: calls.filter((c) => c.role === b.role).length,
  }));
  const boundaries = frozen.plan.profile.roles.flatMap((b) => {
    const tiers = [
      b.generation!.requestOutputTokens,
      b.generation!.retryRequestOutputTokens,
    ];
    return tiers.flatMap((cap, i) =>
      cap
        ? [
            {
              role: b.role,
              tier: i ? "retry" : "initial",
              cap,
              allowed: b.outputTokens,
              usableWithoutTools: b.effectiveWindow - b.safetyTokens - cap,
              usableWithTools:
                b.effectiveWindow - b.safetyTokens - cap - b.toolReserve,
              observed: calls.filter(
                (c) =>
                  c.role === b.role &&
                  c.policy?.tier === (i ? "retry" : "initial"),
              ).length,
            },
          ]
        : [],
    );
  });
  const reads = originalReads(w, frames);
  const disclosures = t.targets.map((target) => {
    const echoed = frames
      .filter(
        (f) =>
          f.sequence < (reboot?.sequence ?? Infinity) &&
          f.messages.some((m) =>
            target.answers.some((a) => m.text.includes(a)),
          ),
      )
      .map((f) => f.sequence);
    return { target: target.id, echoed };
  });
  return {
    cuts,
    originals: originals(frames, ordered),
    pressure,
    points,
    disclosures,
    sameDomain,
    roles,
    boundaries,
    calls,
    reads,
    upkeep,
    issues: frames
      .filter((f) => f.issues.length)
      .map((f) => ({ sequence: f.sequence, issues: f.issues })),
  };
}

/** Require the actual call, Log reference, reply body slice and a later
 * Main request containing that same tool result, not a textual recall claim. */
function originalReads(w: Workload, frames: Frames) {
  const wire = frames
    .flatMap((f) => f.wire ?? [])
    .filter((r) => r.role === "main");
  return wire.flatMap((r, i) =>
    r.assistantToolCalls.flatMap((c) => {
      if (c.name !== "memory_read" || !c.id) return [];
      const a = c.parsedArguments as {
        ref?: { id?: string };
        source?: string;
        offset?: number;
      } | null;
      if (a?.source !== "log" || !a.ref?.id) return [];
      const next = wire[i + 1];
      const result =
        Array.isArray(next?.body.messages) &&
        next.body.messages.find(
          (m) => m.role === "tool" && m.tool_call_id === c.id,
        );
      if (!result) return [];
      let data;
      try {
        data = JSON.parse(flattenContent(result.content));
      } catch {
        return [];
      }
      if (
        !data ||
        data.source !== "log" ||
        data.event_id !== a.ref.id ||
        !equal(data.ref, a.ref) ||
        !["ready", "sliced"].includes(data.status) ||
        !data.body ||
        data.offset !== (a.offset ?? 0)
      )
        return [];
      const matches = w.steps.flatMap((s) => {
        if (s.action !== "deliver") return [];
        const route = mapRoute("secretary", s.delivery),
          b = binding(frames, s.delivery.id);
        return b?.eventId === data.event_id &&
          data.body_hash === sha(route.text) &&
          data.provenance === route.producer &&
          data.total_length === Array.from(route.text).length &&
          Array.from(route.text)
            .slice(data.offset, data.offset + Array.from(data.body).length)
            .join("") === data.body
          ? [s.delivery.id]
          : [];
      });
      return matches.length === 1
        ? [
            {
              source: matches[0],
              request: r.seq,
              result: next.seq,
              id: c.id,
              frame: r.request?.sequence,
            },
          ]
        : [];
    }),
  );
}

/** Offline only. Re-read the pinned H2 chain and derive the pressure and
 * role evidence independently of any stored summary. No target dispatch. */
export function secretaryEvidence(
  root: string,
  digest: string,
  schedule: Schedule,
) {
  const v = verifyFormal(root, digest),
    { plan } = v.frozen.spec;
  const selected = schedule.select(plan.run);
  check(
    plan.arm === "secretary" && equal(selected.spec, v.frozen.spec),
    "FORMAL_SECRETARY_SCOPE",
  );
  const frames = framesOf(v);
  return {
    result: v.seal.result,
    route: v.frozen.spec.route.kind,
    delivered: frames.filter((f) => f.received).length,
    ...lifecycle({ plan, freeze: v.frozen.freeze }, selected.workload, frames),
  };
}
