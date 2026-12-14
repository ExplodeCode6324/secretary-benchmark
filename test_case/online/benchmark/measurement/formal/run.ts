import { isDeepStrictEqual as equal } from "node:util";
import type { RetryTiming } from "../v3/secretary/retry-timing.ts";
import { deploymentGuard, repository, requireThat, sha } from "../../io.ts";
import type { Checkpoint, ContentRef, EvidenceRef } from "../v3/contract.ts";
import type {
  EvidenceMeta,
  Position,
  Run,
  Snapshot,
} from "../v3/runtime/store.ts";
import { formalDigest, immutable, type FormalSpec } from "./contract.ts";
import { refresh, type FormalOptions } from "./authorization.ts";
import {
  exclusive,
  journal,
  replay,
  stopped,
  stopFormal,
  load,
  now,
  recoverable,
  type History,
  type Recovery,
} from "./journal.ts";

export type FormalRun = Run & {
  spec: FormalSpec;
  cursor: () => number;
  stopping: () => boolean;
  /** Dispatch after comparing the actual action with the precommitted per-key digest. */
  step: <T extends Snapshot>(
    input: unknown,
    invoke: () => Promise<T>,
  ) => Promise<T>;
};
export type ExecutionOptions = FormalOptions & {
  id: string;
  freeze: string;
  pausePreflight?: boolean;
  /** H6 joins fresh independent reads and recompiles the same schedule. */
  retryCurrent?: (
    signal: AbortSignal,
    trace: RetryTiming,
  ) => Promise<() => FormalSpec>;
  /** Optional host gate across resumed and paired domains, before reply release. */
  checkResponse?: (raw: string, stream: boolean) => void;
  /** Host-side check of old process, persisted domain and effect ledger. No target calls here. */
  recover?: (
    prefix: Readonly<
      Pick<History, "frozen" | "head" | "refs" | "checkpoints" | "cursor">
    >,
  ) => Promise<Recovery>;
};
export async function prepareFormal(options: FormalOptions) {
  const { frozen } = refresh(options);
  return exclusive(
    frozen.spec.plan.run,
    async (root, check) => {
      const h = replay(root);
      check();
      requireThat(h.frozen.freeze === frozen.freeze, "FORMAL_FREEZE_DRIFT");
      return h.frozen;
    },
    frozen,
  );
}
const unavailable = {
  reason: "UNOBSERVED",
  detail: "No independent binding at collection",
} as const;
export function failure(error: unknown) {
  const msg = error instanceof Error ? error.message : String(error);
  return {
    reason:
      error instanceof Error && error.name === "TimeoutError"
        ? "FORMAL_TIMEOUT"
        : /^FORMAL_[A-Z0-9_]{1,90}$/.test(msg)
          ? msg
          : "FORMAL_RUNTIME_ERROR",
    digest: sha(msg),
  };
}
function controller(
  root: string,
  h: History,
  check: () => void,
  options: ExecutionOptions,
) {
  const { active, append, store } = journal(root, h, check);
  const { spec, freeze } = h.frozen;
  const { plan } = spec;
  const { run: id, schema, arm, sample, repeat } = plan;
  const scope = { run: id, schema, arm, sample, repeat, freeze };
  function fail(error: unknown) {
    if (!h.failure) append({ type: "error", ...failure(error) });
  }
  let checking = false;
  function verify() {
    active();
    requireThat(!h.failure, "FORMAL_QUARANTINED");
    try {
      requireThat(!checking, "FORMAL_RETRY_ACTIVITY");
      const receipt = refresh(options, freeze);
      active();
      return receipt;
    } catch (error) {
      fail(error);
      throw error;
    }
  }
  // A recovery check never returns a dispatch credential. During the only
  // asynchronous gap even a separately arriving transport cannot get one.
  async function checkRetry<T>(
    signal: AbortSignal,
    trace: RetryTiming,
    observe: () => unknown,
    command: () => Promise<T>,
  ): Promise<T> {
    requireThat(!checking, "FORMAL_RETRY_ACTIVITY");
    checking = true;
    const boundary = () => {
      active();
      signal.throwIfAborted();
      requireThat(
        arm === "secretary" &&
          h.state === "ACTIVE" &&
          !h.failure &&
          h.pending &&
          h.pending === spec.actions[h.cursor]?.key &&
          [...h.wire.values()].every((w) => w.status === "COMPLETED"),
        "FORMAL_RETRY_ACTIVITY",
      );
      return {
        journal: structuredClone([
          h.head,
          h.cursor,
          h.pending,
          h.owners,
          h.wire,
        ]),
        adapter: observe(),
      };
    };
    try {
      const before = trace.time("before", boundary);
      if (options.retryCurrent) {
        deploymentGuard(repository);
        const fresh = await options.retryCurrent(signal, trace);
        // Observe cancellations and lease drift before accessing host identity.
        trace.time("journalAfter", () => {
          active();
          signal.throwIfAborted();
          requireThat(
            !h.failure && equal(before.journal[0], h.head),
            "FORMAL_RETRY_ACTIVITY",
          );
        });
        refresh(
          { current: fresh, credential: options.credential },
          freeze,
          trace,
        );
      } else {
        // H3's standalone adapter has only the original synchronous current.
        // A failed H6 check can never reach this path.
        refresh(options, freeze, trace);
      }
      trace.time("after", () =>
        requireThat(equal(before, boundary()), "FORMAL_RETRY_ACTIVITY"),
      );
    } catch (error) {
      fail(error);
      throw error;
    } finally {
      checking = false;
    }
    // No yielding between the final comparison and the retry command write.
    return command();
  }
  function save(
    position: Position,
    snapshot: Snapshot,
    dispatch: Checkpoint["dispatch"],
    key: string | null,
  ) {
    const value: Checkpoint = {
      ...scope,
      phase: position.phase,
      sequence: position.sequence,
      at: now(),
      watermark: snapshot.watermark ?? unavailable,
      evidence: h.refs.slice(h.consumed),
      dispatch,
      state: store(snapshot.state),
    };
    append({ type: "checkpoint", key, value });
    return structuredClone(value);
  }
  const run: FormalRun = {
    spec,
    frozen: immutable({ plan, freeze }),
    get refs() {
      return structuredClone(h.refs);
    },
    get checkpoints() {
      return structuredClone(h.checkpoints);
    },
    load: (ref: ContentRef) => load(root, ref),
    json: (ref: ContentRef): unknown => JSON.parse(load(root, ref).toString()),
    cursor: () => h.cursor,
    status: (key: string) => h.actions.get(key)?.dispatch ?? "UNSENT",
    stopping: () => {
      // Exercise the real controller stop file after the first completed delivery.
      if (
        options.pausePreflight &&
        spec.purpose === "preflight" &&
        h.cursor === 2 &&
        h.starts === 1 &&
        !h.pending &&
        !h.failure &&
        !stopped(id, h)
      )
        stopFormal(id);
      return stopped(id, h);
    },
    own(name: string) {
      active();
      requireThat(!h.failure && !h.owners.has(name), "FORMAL_ALREADY_OPEN");
      append({ type: "open", name });
      let released = false;
      return () => {
        requireThat(!released, "FORMAL_ALREADY_CLOSED");
        append({ type: "closed", name });
        released = true;
      };
    },
    record(meta: EvidenceMeta, value: unknown, mediaType?: string) {
      const ref: EvidenceRef = {
        session: unavailable,
        task: unavailable,
        execution: unavailable,
        call: unavailable,
        watermark: unavailable,
        at: now(),
        ...meta,
        ...scope,
        content: { value: store(value, mediaType) },
      };
      append({ type: "evidence", ref });
      return structuredClone(ref);
    },
    checkpoint(position: Position, snapshot: Snapshot) {
      requireThat(!h.pending, "FORMAL_PENDING");
      return save(position, snapshot, "UNSENT", null);
    },
    async step<T extends Snapshot>(input: unknown, invoke: () => Promise<T>) {
      const a = spec.actions[h.cursor];
      requireThat(
        a && formalDigest(input) === a.inputSha256,
        "FORMAL_ACTION_DRIFT",
      );
      return run.dispatch(
        a.key,
        { phase: a.phase, sequence: a.sequence },
        invoke,
      );
    },
    async dispatch<T extends Snapshot>(
      key: string,
      position: Position,
      invoke: () => Promise<T>,
    ) {
      requireThat(!h.pending && !h.actions.has(key), "FORMAL_DUPLICATE");
      const a = spec.actions[h.cursor];
      requireThat(
        a &&
          key === a.key &&
          position.phase === a.phase &&
          position.sequence === a.sequence,
        "FORMAL_ORDER",
      );
      verify();
      requireThat(!run.stopping(), "FORMAL_STOP_REQUESTED");
      save(a, { state: { key, inputSha256: a.inputSha256 } }, "RESERVED", key);
      try {
        const snapshot = await invoke();
        requireThat(
          !h.failure &&
            [...h.wire.values()].every((w) => w.status === "COMPLETED"),
          "FORMAL_WIRE_PENDING",
        );
        save(a, snapshot, "COMPLETED", key);
        return snapshot;
      } catch (error) {
        fail(error);
        save(a, { state: failure(error) }, "UNKNOWN", key);
        throw error;
      }
    },
  };
  return {
    run: Object.freeze(run),
    verify,
    checkRetry,
    append,
    fail,
    h,
    checkResponse: options.checkResponse,
  };
}
// The transport can only operate inside this callback, with a real, current OS lease.
const hosts = new WeakMap<FormalRun, ReturnType<typeof controller>>();
export function host(run: FormalRun) {
  const bound = hosts.get(run);
  requireThat(bound, "FORMAL_HOST_REQUIRED");
  return bound;
}
export async function executeFormal<T>(
  options: ExecutionOptions,
  mode: "run" | "resume",
  fn: (run: FormalRun) => Promise<T>,
) {
  const { id, freeze } = options;
  return exclusive(id, async (root, check) => {
    const h = replay(root);
    requireThat(
      h.frozen.spec.plan.run === id && h.frozen.freeze === freeze,
      "FORMAL_FREEZE_DRIFT",
    );
    requireThat(
      mode === "run"
        ? h.state === "READY"
        : mode === "resume" && (h.state === "PAUSED" || h.state === "ACTIVE"),
      "FORMAL_WRONG_MODE",
    );
    recoverable(h);
    refresh(options, freeze);
    let recovery: Recovery | null = null;
    if (mode === "resume") {
      requireThat(options.recover, "FORMAL_RECOVERY_PROOF");
      const { frozen, head, refs, checkpoints, cursor } = h;
      recovery = await options.recover(
        structuredClone({ frozen, head, refs, checkpoints, cursor }),
      );
      refresh(options, freeze);
    }
    const service = controller(root, h, check, options);
    const { append, run, fail } = service;
    append({ type: "start", recovery });
    hosts.set(run, service);
    try {
      const result = await fn(run);
      recoverable(h);
      append({
        type: "exit",
        state:
          h.cursor === h.frozen.spec.actions.length ? "FINISHED" : "PAUSED",
      });
      return result;
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "FORMAL_STOP_REQUESTED" &&
        !h.failure &&
        !h.pending &&
        !h.owners.size
      ) {
        append({ type: "exit", state: "PAUSED" });
      } else {
        fail(error);
        append({ type: "exit", state: "FAILED" });
      }
      throw error;
    } finally {
      hosts.delete(run);
    }
  });
}
