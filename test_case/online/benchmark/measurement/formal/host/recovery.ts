/** Offline replay of a local, unsent capacity refusal. This uses the original
 * worker and diagnostic observations, never a fresh request or a new clock. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { Frame } from "../../v3/secretary/index.ts";
import type { First, Retry } from "../../v3/secretary/native.ts";
import type { SourceRequest } from "../../v3/secretary/observer.ts";
import { eligibility, verifyRetry } from "../../v3/secretary/opportunity.ts";
import type { verifyFormal } from "../journal.ts";
import { resident } from "./sizing.ts";

const stages = [
  "block",
  "block-frame",
  "native-first",
  "backoff",
  "native-result",
  "recovery",
];
type Verified = ReturnType<typeof verifyFormal>;
type Call = { seq: number; step: number; role: unknown; request: string };

export function recoveredBlocks(v: Verified, calls: Call[]) {
  const { plan } = v.frozen.spec;
  const markers = v.refs.filter(
    (r) =>
      r.source.startsWith("secretary.") &&
      [...stages, "recovery-failure"].includes(r.source.slice(10)),
  );
  const firstSteps = markers
    .filter((r) => r.source === "secretary.block")
    .map((r) => r.sequence);
  check(
    (!markers.length || plan.arm === "secretary") &&
      new Set(firstSteps).size === firstSteps.length &&
      markers.length === firstSteps.length * stages.length,
    "FORMAL_RECOVERY_ORPHAN",
  );
  return firstSteps.map((step) => {
    const marked = markers.filter((r) => r.sequence === step);
    check(
      equal(
        marked.map((r) => r.source),
        stages.map((n) => "secretary." + n),
      ),
      "FORMAL_RECOVERY_ORDER",
    );
    const datum = <T>(ref: (typeof marked)[number]) => {
      check("value" in ref.content, "FORMAL_RECOVERY_EVIDENCE");
      return v.json(ref.content.value) as T;
    };
    const block = datum<{
      delivery: string;
      state: string;
      watermark: unknown;
      evidence: unknown;
    }>(marked[0]);
    const prior = datum<Frame>(marked[1]);
    const { first, input, owner, generation } = datum<{
      first: First;
      input: SourceRequest;
      owner: string;
      generation: number;
    }>(marked[2]);
    const wait = datum<{ start: number; end: number; elapsedMs: number }>(
      marked[3],
    );
    const result = datum<Retry>(marked[4]);
    const receipt = datum<{ request: number }>(marked[5]);
    const done = v.checkpoints.filter(
      (c) => c.sequence === step && c.dispatch === "COMPLETED",
    );
    check(done.length === 1, "FORMAL_RECOVERY_CHECKPOINT");
    const final = v.json(done[0].state) as Frame;
    check(
      prior.snapshot &&
        final.snapshot &&
        !prior.receipt &&
        final.receipt &&
        prior.sequence === step &&
        final.sequence === step &&
        prior.phase === final.phase &&
        prior.generation === generation &&
        final.generation === generation &&
        prior.snapshot.identity.data_domain_id === owner &&
        block.state === first.state &&
        block.delivery === input.source &&
        final.received?.id === input.source &&
        equal(block.watermark, prior.watermark) &&
        equal(block.evidence, prior.evidence) &&
        marked.every((r) => final.evidence.some((e) => equal(e, r))),
      "FORMAL_RECOVERY_DOMAIN",
    );
    const expected = eligibility(first, prior.snapshot, input);
    const deadline = Math.min(
      ...plan.opportunities.map((o) => Date.parse(o.deadline)),
    );
    const waited = {
      start: wait.start,
      end: wait.end,
      elapsedMs: wait.elapsedMs,
    };
    check(
      equal(wait, { ...expected, ...waited, deadline }) &&
        waited.start >= expected.blocked &&
        waited.start <= waited.end &&
        waited.end >= expected.due &&
        waited.end <= result.started &&
        Number.isFinite(waited.elapsedMs) &&
        waited.elapsedMs >= 0 &&
        result.started < deadline,
      "FORMAL_RECOVERY_WAIT",
    );
    const proof = verifyRetry(
      first,
      prior.snapshot,
      input,
      result,
      final.snapshot,
      final,
    );
    const call = calls.find((c) => c.step === step && c.role === "main");
    const routes = v.refs.filter(
      (r) => r.sequence === step && r.source === "formal.route",
    );
    check(
      routes.length === 1 && call && call.seq === receipt.request,
      "FORMAL_RECOVERY_REQUEST",
    );
    const route = datum<{
      delivery: string;
      status: string;
      request: string;
      wireId: string;
    }>(routes[0]);
    check(
      route.delivery === input.source &&
        route.status === "BOUND" &&
        route.request === call.request &&
        route.wireId === "wire-" + call.seq &&
        final.core?.links?.some(
          (l) => l.seq === call.seq && l.callId === proof.successor,
        ) &&
        equal(receipt, {
          ...proof,
          hostGeneration: generation,
          hostOwner: owner,
          delivery: input.source,
          request: call.seq,
          watermark: final.watermark,
          waited,
        }),
      "FORMAL_RECOVERY_ROUTE",
    );
    const b = first.block!.payload.request_budget!;
    const pressure = resident({
      arm: "secretary",
      window: b.effective_context_window,
      native: b.estimated_tokens,
      assembly: null,
      serialized: null,
      prompt: null,
      cap: b.effective_output_tokens,
      tools: b.tool_reserve_tokens,
    });
    check(
      pressure.window === plan.profile.roles[0].effectiveWindow &&
        pressure.safety === b.safety_margin_tokens &&
        pressure.headroom === b.usable_input_tokens - b.estimated_tokens &&
        b.count_method &&
        b.count_source,
      "FORMAL_RECOVERY_BUDGET",
    );
    return {
      step,
      sent: false,
      recovered: true,
      pressure,
      method: b.count_method,
      source: b.count_source,
      world: b.world_reserve_tokens ?? null,
      blocker: proof.block,
      owner: proof.owner,
      cycle: proof.cycle,
      generation: proof.generation,
      round: proof.round,
      failure: proof.failure,
      blocked: proof.blocked,
      due: proof.due,
      waited,
      started: proof.started,
      finished: proof.finished,
      successor: call.seq,
      handled: proof.handled.length,
      crops: proof.crops.length,
    };
  });
}
