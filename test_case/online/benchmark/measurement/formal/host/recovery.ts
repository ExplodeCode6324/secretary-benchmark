/** Offline replay of a local, unsent capacity refusal. This uses the original
 * worker and diagnostic observations, never a fresh request or a new clock. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { Frame } from "../../v3/secretary/index.ts";
import { pairPolicy } from "../../v3/pair.ts";
import type { RetryTiming } from "../../v3/secretary/retry-timing.ts";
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

type Timing = ReturnType<RetryTiming["snapshot"]>;
type Wait = { start: number; end: number; elapsedMs: number };
type Due = ReturnType<typeof eligibility>;

export function checkBackoff(
  wait: Wait,
  expected: Due,
  at: number,
  deadline: number,
) {
  const { start, end, elapsedMs } = wait;
  check(
    equal(wait, { ...expected, start, end, elapsedMs, deadline }) &&
      [at, start, end, deadline].every(Number.isSafeInteger) &&
      expected.blocked <= at &&
      at <= start &&
      start <= end &&
      expected.due <= end &&
      end <= expected.due + 5000 &&
      end < deadline &&
      Number.isFinite(elapsedMs) &&
      elapsedMs >= 0 &&
      elapsedMs <= Math.max(0, expected.due - start) + 5000,
    "FORMAL_RECOVERY_WAIT",
  );
}

// Actual worker and persisted native times are independent of the host clock
// used to issue the command. Neither a zero-filled anonymous map nor a command
// timestamp is proof that a worker started a single native retry.
export function checkLaunch(
  t: Timing,
  wait: Wait,
  due: number,
  deadline: number,
  result: Retry | null,
) {
  const { commandAt, workerAt, settleAt, nativeAt } = t;
  check(
    t.due === due &&
      t.deadline === deadline &&
      t.reaped === 1 &&
      commandAt !== null &&
      workerAt !== null &&
      Number.isSafeInteger(commandAt) &&
      Number.isSafeInteger(workerAt) &&
      wait.end <= commandAt &&
      commandAt <= workerAt &&
      workerAt < deadline &&
      equal(t.rejected, {
        observation: 0,
        count: 0,
        state: 0,
        unresolved: 0,
        active: 0,
        backlog: 0,
        sent: 0,
        owner: 0,
        due: 0,
        early: 0,
        late: Number(workerAt > due + 5000),
        expired: 0,
      }),
    "FORMAL_ISOLATION_RETRY_CLOCK",
  );
  if (result === null) {
    check(
      t.stage === "monitor" &&
        workerAt > due + 5000 &&
        t.starts === 0 &&
        settleAt === null &&
        nativeAt === null,
      "FORMAL_ISOLATION_RETRY_CLOCK",
    );
    return null;
  }
  check(
    t.stage === null &&
      t.starts === 1 &&
      result.started === workerAt &&
      settleAt !== null &&
      nativeAt !== null &&
      [settleAt, nativeAt, result.finished].every(Number.isSafeInteger) &&
      workerAt <= settleAt &&
      settleAt <= nativeAt &&
      nativeAt <= due + 5000 &&
      nativeAt <= result.finished &&
      result.finished < deadline,
    "FORMAL_ISOLATION_RETRY_CLOCK",
  );
  return nativeAt - due;
}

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
  const timing = v.refs.filter((r) => r.source === "secretary.native-timing");
  const current = plan.lifecyclePolicy === pairPolicy;
  check(
    !current || timing.every((r) => firstSteps.includes(r.sequence)),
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
    const { first, input, owner, generation, at } = datum<{
      at: number;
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
    if (current) {
      const times = timing.filter((r) => r.sequence === step);
      check(
        times.length === 1 &&
          times[0].phase === prior.phase &&
          v.refs.indexOf(marked[3]) < v.refs.indexOf(times[0]) &&
          v.refs.indexOf(times[0]) + 1 === v.refs.indexOf(marked[4]) &&
          final.evidence.some((e) => equal(e, times[0])),
        "FORMAL_RECOVERY_TIMING",
      );
      checkBackoff(wait, expected, at, deadline);
      checkLaunch(
        datum<Timing>(times[0]),
        wait,
        expected.due,
        deadline,
        result,
      );
    }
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
