import { isDeepStrictEqual as equal } from "node:util";
import { requireThat, sha } from "../../../io.ts";
import { prefixEvidence } from "../runtime/store.ts";
import type { Inputs } from "../runner.ts";
import {
  schedule,
  digest,
  parseConfig,
  profile,
  policyFor,
} from "../runner.ts";
import { events, wireAudit } from "./wire-audit.ts";

export function interrupted(
  dir: string,
  inputs: Inputs,
  index: number,
  freeze: string,
  hashes: { state: string; inputs: string; failure: string },
  expected?: string,
) {
  const v = prefixEvidence(dir),
    { plan } = v.frozen;
  const s = parseConfig(inputs.config).samples[index];
  const script = schedule(inputs.config, s);
  requireThat(
    plan.arm === "prokbot" &&
      plan.prokbotBuild &&
      plan.lifecyclePolicy === policyFor(s) &&
      plan.windowVersion === inputs.config.windowVersion &&
      v.frozen.freeze === freeze &&
      plan.run === inputs.run &&
      plan.hashes.source === inputs.source.sha256 &&
      plan.hashes.inputs === digest([inputs, index, script]) &&
      equal(plan.profile, profile(s)) &&
      v.checkpoints[0]?.dispatch === "UNSENT" &&
      equal(v.json(v.checkpoints[0].state), {
        inputs: hashes.inputs,
        idx: index,
      }),
    "X_INTERRUPTED_SCOPE",
  );
  const proof = digest({ hashes, freeze, head: v.head });
  requireThat(!expected || expected === proof, "X_PREFIX_DIGEST");
  const { budget, captures } = wireAudit(v, script);
  const states = events(v, "prokbot.state");
  const ds = events(v, "prokbot.delivery");
  let attempts = 0;
  const confirmed: string[] = [],
    unknown: string[] = [];
  const steps = [...v.dispatches].map(([key, checkpoint], i) => {
    const step = script.actions[i];
    const { dispatch, sequence, phase } = checkpoint;
    requireThat(
      step.phase === phase && sequence === i + 1 && key === "step-" + sequence,
      "X_PREFIX_ORDER",
    );
    const reservations = v.checkpoints.filter(
      (c) => c.sequence === sequence && c.dispatch === "RESERVED",
    );
    requireThat(
      reservations.length === 1 &&
        equal(v.json(reservations[0].state), { key }),
      "X_PREFIX_RESERVATION",
    );
    const frame =
      dispatch === "COMPLETED" ? (v.json(checkpoint.state) as any) : null;
    if (frame) {
      const st = states.filter((x) => x.ref.sequence === sequence);
      requireThat(
        frame.sequence === sequence &&
          frame.phase === phase &&
          frame.freeze === freeze &&
          st.length === 1 &&
          equal(st[0].data.storage, frame.storage) &&
          frame.wire.every((w: any) => equal(w, captures[w.seq - 1])),
        "X_PREFIX_FRAME",
      );
    } else requireThat(i === v.dispatches.size - 1, "X_PREFIX_REDISPATCH");
    if (step.action === "deliver") {
      const d = step.delivery;
      const record = ds.filter((x) => x.ref.sequence === sequence);
      const ack = record[0]?.data;
      attempts++;
      const request = captures.find(
        (w) => w.request?.sequence === sequence && w.kind === "main_chat",
      );
      const messages = request?.body.messages as any[] | undefined;
      const bound =
        frame &&
        record.length === 1 &&
        equal(ack.d, d) &&
        ack.ack.id === d.id &&
        ack.ack.sequence === attempts &&
        ack.ack.agentId === frame.session &&
        ack.ack.idle &&
        !ack.ack.terminalFailure &&
        request?.complete &&
        equal(ack.wire, request.request) &&
        frame.receipt?.id === d.id &&
        messages?.findLast((m) => m.role === "user")?.content?.includes(d.text);
      (bound ? confirmed : unknown).push(d.id);
    }
    return {
      key,
      phase,
      reserved: reservations[0].at,
      dispatch,
      at: checkpoint.at,
    };
  });
  const first = budget.rows.find((x) => x.error);
  requireThat(
    !first ||
      !steps.some(
        (x, i) => i + 1 > first.step && script.actions[i].action === "deliver",
      ),
    "X_AFTER_FAILURE",
  );
  const stop = events(v, "prokbot.stop")
    .map((x) => x.data)
    .find((x) => x.inv);
  const inv = stop?.inv;
  const cleaned =
    !!inv &&
    stop.stopped.runDirRemoved &&
    !inv.volumes.length &&
    !inv.networks.length &&
    !inv.containers.length &&
    !inv.projectLocks[stop.stopped.project] &&
    !v.open.size;
  return {
    status: "INTERRUPTED",
    sealed: false,
    proof,
    hashes,
    head: v.head,
    freeze,
    build: plan.prokbotBuild,
    planned: script.deliveries.length,
    attempted: attempts,
    confirmed,
    unknown,
    unsent: script.deliveries.slice(attempts).map((x) => x.id),
    steps,
    first: first ?? null,
    budget,
    batches: script.deliveries
      .filter((d) =>
        script.actions.some(
          (a) =>
            a.action === "deliver" &&
            a.phase === "pressure" &&
            a.delivery.id === d.id,
        ),
      )
      .map((d) => ({
        id: d.id,
        bytes: Buffer.byteLength(d.text),
        sha256: sha(d.text),
        status: confirmed.includes(d.id)
          ? "CONFIRMED"
          : unknown.includes(d.id)
            ? "UNKNOWN"
            : "UNSENT",
      })),
    opportunities: events(v, "prokbot.wait").map((e) => e.data.timing),
    nativeReports:
      states
        .at(-1)
        ?.data.storage.state.observer.records.map((r: any) => r.outcome) ?? [],
    observedPhases: steps
      .filter((x) => x.dispatch === "COMPLETED")
      .map((x) => x.phase),
    unclosed: [...v.open],
    cleaned,
    fullReplay: "NOT_TESTED",
  };
}
