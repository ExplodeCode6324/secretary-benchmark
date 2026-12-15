import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import { formalDigest } from "../../formal/contract.ts";
import { feedbackVersion } from "../../formal/secretary/native-store.ts";
import type { EvidenceRef } from "../contract.ts";
import type { Frame } from "./index.ts";
import type { InitialBlock } from "./native.ts";
import type { SourceRequest } from "./observer.ts";

const reasons = {
  GUARD: "FORMAL_SECRETARY_FEEDBACK_UNSTABLE",
  READ: "FORMAL_SECRETARY_FEEDBACK_READ_FAILED",
  VERIFY: "FORMAL_SECRETARY_FEEDBACK_DRIFT",
  RECORD: "FORMAL_SECRETARY_FEEDBACK_RECORD_FAILED",
  OBSERVED: "FORMAL_SECRETARY_FEEDBACK_OBSERVED",
} as const;

type Probe = {
  frame: Frame;
  input: SourceRequest;
  owner: string;
  timer: boolean | null;
  refs: [EvidenceRef, EvidenceRef, EvidenceRef];
  boundary: () => unknown;
  read: () => Promise<InitialBlock>;
  record: (row: unknown) => EvidenceRef;
};

export function retryFailure(delivery: string, error: unknown) {
  const reason = error instanceof Error ? error.message : "unknown";
  return {
    state: "CAPACITY_BLOCKED",
    delivery,
    reason: /^(S_NATIVE|FORMAL_SECRETARY)_[A-Z_]+$/.test(reason)
      ? reason
      : "UNRESOLVED",
    digest: sha(reason),
  };
}

// No capability to wait, invoke the retry controller or drive the worker.
// Only a pending, pre-Main original can return to the eligibility check.
export function blockProbe(p: Probe) {
  const { frame, input, owner, timer } = p;
  const snapshot = frame.snapshot!;
  const generation = frame.generation;
  const resources = snapshot.requests
    .filter((r) => r.receipt.request_id === input.request)
    .flatMap((r) =>
      r.resources.filter((x) => x.type === "Input" && x.id === input.inputId),
    );
  const original = resources.length === 1 ? resources[0] : null;
  const observed = {
    main:
      frame.wire?.filter((w) => w.role === "main").map((w) => w.seq) ?? null,
    receipt: !!frame.receipt,
    input: original?.state ?? null,
  };
  const terminal = () =>
    !!observed.main?.length || observed.receipt || observed.input === "HANDLED";
  let stage: keyof typeof reasons = "GUARD";
  let schedule: { digest: string; earliestDue: number } | null = null;
  let proof: EvidenceRef | null = null;
  let started = false;
  async function collect() {
    check(!started, "S_NATIVE_DUPLICATE");
    started = true;
    const before = structuredClone(p.boundary());
    stage = "READ";
    const { native, feedback } = await p.read();
    const { at, ...first } = native;
    check(
      Number.isSafeInteger(at) &&
        Array.isArray(first.jobs) &&
        Array.isArray(first.backlog) &&
        Array.isArray(first.active) &&
        Array.isArray(first.unresolved) &&
        feedback &&
        Object.hasOwn(feedback, "input") &&
        Object.hasOwn(feedback, "schedule"),
      "S_NATIVE_READ",
    );
    const source = feedback.input;
    if (source) {
      check(
        source.id === input.inputId &&
          source.producer === input.producer &&
          source.session_id === first.session &&
          Number.isSafeInteger(source.revision) &&
          source.revision > 0 &&
          ["ACCEPTED", "CLAIMED", "HANDLED", "WITHDRAWN"].includes(
            source.state,
          ),
        "S_NATIVE_READ",
      );
      if (observed.input === null || source.state === "HANDLED")
        observed.input = source.state;
    }
    if (terminal()) {
      const due = feedback.schedule;
      check(
        source &&
          due &&
          Array.isArray(due.rows) &&
          due.rows.length &&
          Number.isSafeInteger(due.earliestDue),
        "S_NATIVE_READ",
      );
      schedule = {
        digest: formalDigest(due.rows),
        earliestDue: due.earliestDue,
      };
    }
    stage = "VERIFY";
    check(
      equal(before, p.boundary()) &&
        first.epoch === generation &&
        first.session === snapshot.identity.session_id &&
        first.state === snapshot.identity.state &&
        first.state === "CAPACITY_BLOCKED" &&
        first.sequence === snapshot.cursor.sequence &&
        first.digest === snapshot.cursor.digest &&
        resources.length <= 1 &&
        (!original ||
          !source ||
          (original.state === source.state &&
            original.revision === String(source.revision))) &&
        (!terminal() || timer === false),
      "S_NATIVE_BOUNDARY",
    );
    stage = "RECORD";
    proof = p.record({
      first,
      at,
      generation,
      owner,
      input,
      ...(terminal() ? { feedback } : {}),
    });
    if (terminal()) {
      stage = "OBSERVED";
      throw Error(reasons.OBSERVED);
    }
    const pending = first.backlog.filter((i) => i.id === input.inputId);
    check(
      source &&
        (input.producer !== "MASTER" || original) &&
        ["ACCEPTED", "CLAIMED"].includes(source.state) &&
        pending.length === 1 &&
        pending[0].producer === source.producer &&
        pending[0].state === source.state &&
        pending[0].revision === source.revision &&
        pending[0].session_id === source.session_id,
      "S_NATIVE_PENDING",
    );
    return { first, proof };
  }
  function failure(error: unknown) {
    if (!terminal()) return retryFailure(input.source, error);
    const reason = reasons[stage];
    return {
      state: "CAPACITY_BLOCKED",
      delivery: input.source,
      reason,
      digest: sha(reason),
      version: feedbackVersion,
      stage,
      refs: [...p.refs.map(formalDigest), proof ? formalDigest(proof) : null],
      observed,
      causeDigest:
        stage === "OBSERVED"
          ? null
          : sha(error instanceof Error ? error.message : String(error)),
      schedule,
      timer,
    };
  }
  return { collect, failure };
}
