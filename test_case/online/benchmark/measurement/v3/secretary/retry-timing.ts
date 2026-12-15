// Process-private observations only. No input, paths, worker IDs or free-form
// error messages in this record. Durations are on the monotonic timebase.
import { requireThat as check } from "../../../io.ts";
import type { WorkerTiming } from "./native.ts";

type Phase =
  | "backoff"
  | "before"
  | "hostBefore"
  | "hostAfter"
  | "journalAfter"
  | "launch"
  | "validation"
  | "parallel"
  | "dependencies"
  | "secretary"
  | "prokbot"
  | "join"
  | "conditions"
  | "compile"
  | "source"
  | "manifest"
  | "route"
  | "identity"
  | "freeze"
  | "after"
  | "monitor";
const flags = [
  "observation",
  "count",
  "state",
  "unresolved",
  "active",
  "backlog",
  "sent",
  "owner",
  "due",
  "early",
  "late",
  "expired",
] as const;

function instant(n: unknown) {
  return n === null || (Number.isSafeInteger(n) && Number(n) >= 0);
}

export class RetryTiming {
  private readonly start = performance.now();
  private readonly spans: Partial<Record<Phase, [number, number | null]>> = {};
  private cost = 0;
  private failed: Phase | null = null;
  private worker: WorkerTiming | null = null;
  commandAt: number | null = null;
  thread: {
    startupMs: number;
    readMs: number;
    checksumMs: number;
    deliveryMs: number;
    exitMs: number;
    entries: number;
  } | null = null;
  reaped: number | null = null;

  constructor(
    readonly due: number,
    readonly deadline: number,
  ) {}
  begin(name: Phase) {
    const now = performance.now();
    this.spans[name] = [now - this.start, null];
    this.cost += performance.now() - now;
  }
  end(name: Phase, failed = false) {
    const now = performance.now();
    this.spans[name]![1] = now - this.start;
    if (failed) this.failed ??= name;
    this.cost += performance.now() - now;
  }
  time<T>(name: Phase, fn: () => T): T {
    this.begin(name);
    try {
      const result = fn();
      this.end(name);
      return result;
    } catch (error) {
      this.end(name, true);
      throw error;
    }
  }
  // Only accept the fixed numeric projection of an authenticated command reply.
  receive(data: WorkerTiming) {
    const now = performance.now();
    check(
      data &&
        !this.worker &&
        instant(data.workerAt) &&
        instant(data.settleAt) &&
        instant(data.nativeAt) &&
        instant(data.starts) &&
        typeof data.costMs === "number" &&
        Number.isFinite(data.costMs) &&
        data.costMs >= 0,
      "S_NATIVE_TIMING",
    );
    const { workerAt, settleAt, nativeAt, starts, costMs } = data;
    const rejected =
      data.rejected === null
        ? null
        : (Object.fromEntries(
            flags.map((key) => {
              const value = data.rejected?.[key];
              check(value === 0 || value === 1, "S_NATIVE_TIMING");
              return [key, value];
            }),
          ) as NonNullable<WorkerTiming["rejected"]>);
    this.worker = { workerAt, settleAt, nativeAt, starts, rejected, costMs };
    this.cost += performance.now() - now;
  }
  snapshot() {
    const now = performance.now();
    const w = this.worker;
    const spans = { ...this.spans };
    return {
      due: this.due,
      deadline: this.deadline,
      commandAt: this.commandAt,
      workerAt: w?.workerAt ?? null,
      settleAt: w?.settleAt ?? null,
      nativeAt: w?.nativeAt ?? null,
      starts: w?.starts ?? null,
      rejected: w?.rejected ?? null,
      stage: this.failed,
      thread: this.thread,
      reaped: this.reaped,
      spans,
      workerCostMs: w?.costMs ?? null,
      costMs: this.cost + performance.now() - now,
    };
  }
}
export function timed<T>(
  trace: RetryTiming | undefined,
  name: Phase,
  fn: () => T,
): T {
  return trace ? trace.time(name, fn) : fn();
}
