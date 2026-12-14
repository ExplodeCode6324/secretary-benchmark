// Scripted endpoint and sealed-prefix checks for H6 recovery only.
// The CLI, native service and measurement adapters never import this module.
import assert from "node:assert/strict";
import path from "node:path";
import {
  deploymentGuard,
  read,
  repository,
  sha,
} from "../../online/benchmark/io.ts";
import {
  formalRoot,
  verifyFormal,
} from "../../online/benchmark/measurement/formal/journal.ts";
import { wireAudit } from "../../online/benchmark/measurement/formal/host/audit.ts";
import { recoveredBlocks } from "../../online/benchmark/measurement/formal/host/recovery.ts";
import { eligibility } from "../../online/benchmark/measurement/v3/secretary/opportunity.ts";
import type {
  First,
  Retry,
} from "../../online/benchmark/measurement/v3/secretary/native.ts";
import type { SourceRequest } from "../../online/benchmark/measurement/v3/secretary/observer.ts";
import type {
  ScriptReply,
  ScriptRequest,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";

export function summaryFault() {
  let source = "";
  return {
    fault: 0,
    feedback: 0,
    successor: 0,
    responses: [] as string[],
    respond(r: ScriptRequest, normal: ScriptReply) {
      assert.equal(r.arm, "secretary");
      if (r.role === "summary") {
        const q = JSON.parse(r.lastUser);
        const key = sha(
          JSON.stringify([r.system, q.chunk, q.total, q.source_chunk]),
        );
        if (!this.fault) {
          assert.equal(q.previous_error, null);
          assert.equal(q.candidate_byte_limit, 4096);
          source = key;
          this.fault = r.seq;
          // A valid JSON reply with the same aggregate overrun as W04.
          const { items } = JSON.parse(normal.text!);
          items[0].summary += "x".repeat(
            4122 - Buffer.byteLength(JSON.stringify(items)),
          );
          return { text: JSON.stringify({ items }) };
        }
        if (q.previous_error) {
          assert.equal(this.feedback, 0);
          assert.equal(key, source);
          assert.equal(q.candidate_byte_limit, 3276);
          this.feedback = r.seq;
        }
      }
      if (r.role === "main" && this.feedback && !this.successor)
        this.successor = r.seq;
      return normal;
    },
  };
}

type Row = Record<string, any>;
// Fixed expectations for the receipt, independent of the emitting worker.
type Timing = {
  due: number;
  deadline: number;
  commandAt: number | null;
  workerAt: number | null;
  settleAt: number | null;
  nativeAt: number | null;
  starts: number | null;
  rejected: Record<string, number> | null;
};

// Anchor the actual retry to the journal, independently of the worker clock.
function nativeStarts(
  domain: string,
  first: First,
  final: { sequence: number; digest: string },
) {
  assert.match(domain, /^[0-9a-f]{64}$/);
  const dir = path.join(
    repository,
    ".local/benchmark/secretary-formal",
    domain,
  );
  deploymentGuard(repository, dir);
  const core = path.join(dir, "home/core");
  const starts: number[] = [];
  let previous = "0".repeat(64);
  const lines = read(path.join(core, "journal.jsonl"))
    .toString()
    .trimEnd()
    .split("\n");
  assert.ok(lines.length >= final.sequence && final.sequence >= first.sequence);
  for (const [i, line] of lines.entries()) {
    const wrapper = JSON.parse(line);
    const bytes = Buffer.from(wrapper.payload_b64, "base64");
    assert.equal(sha(bytes), wrapper.sha256);
    const tx = JSON.parse(bytes.toString());
    assert.equal(tx.sequence, i + 1);
    assert.equal(tx.previous_digest, previous);
    previous = wrapper.sha256;
    if (tx.sequence === first.sequence) assert.equal(previous, first.digest);
    if (tx.sequence === final.sequence) assert.equal(previous, final.digest);
    for (const e of tx.log_records) {
      if (
        e.event_type !== "consciousness.started" ||
        e.sequence <= first.block!.sequence
      )
        continue;
      const ref = e.payload;
      assert.match(ref.sha256, /^[0-9a-f]{64}$/);
      assert.equal(ref.path, "objects/" + ref.sha256);
      const data = read(path.join(core, ref.path));
      assert.equal(data.length, ref.bytes);
      assert.equal(sha(data), ref.sha256);
      if (JSON.parse(data.toString()).job_id === first.jobs[0].id) {
        assert.ok(
          tx.sequence > first.sequence && tx.sequence <= final.sequence,
        );
        starts.push(Date.parse(e.occurred_at));
      }
    }
  }
  return { dir, starts, transactions: lines.length };
}

export function checkTiming(timing: Timing, starts: number[], late: boolean) {
  const { due, deadline, commandAt, workerAt, settleAt, nativeAt } = timing;
  assert.deepEqual(timing.rejected, {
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
    late: Number(late),
    expired: 0,
  });
  assert.equal(timing.starts, starts.length);
  for (const at of [
    due,
    deadline,
    commandAt,
    workerAt,
    ...(late ? [] : [settleAt, nativeAt]),
  ])
    assert.ok(Number.isSafeInteger(at));
  assert.ok(commandAt !== null && commandAt >= due);
  assert.ok(workerAt !== null && workerAt >= commandAt && workerAt < deadline);
  if (late) {
    assert.ok(workerAt > due + 5000);
    assert.equal(settleAt, null);
    assert.equal(nativeAt, null);
    assert.deepEqual(starts, []);
  } else {
    assert.ok(settleAt !== null && settleAt >= workerAt);
    assert.ok(nativeAt !== null && nativeAt >= settleAt && nativeAt < deadline);
    assert.deepEqual(starts, [nativeAt]);
    // Acceptance only. Neither 250 ms nor a command timestamp controls the worker.
    assert.ok(due + 5000 - nativeAt >= 250, "H6_NATIVE_MARGIN");
  }
}

export function auditFault(
  id: string,
  digest: string,
  script: ReturnType<typeof summaryFault>,
  received: number,
  late: boolean,
  report: (value: unknown) => void,
) {
  assert.equal(process.env.BENCHMARK_DISABLE_TARGET, "1");
  assert.equal(process.env.BENCHMARK_DISABLE_JUDGE, "1");
  const v = verifyFormal(formalRoot(id), digest);
  const { spec } = v.frozen;
  assert.equal(spec.plan.run, id);
  assert.equal(spec.route.kind, "fixture");
  assert.equal(spec.actions.length, 34);
  assert.equal(v.starts, 1);
  assert.equal(v.owners.size, 0);
  assert.equal(v.state, late ? "FAILED" : "PAUSED");
  assert.equal(v.seal.result, "INCOMPLETE");
  const rows = (name: string) =>
    v.refs.flatMap((r) =>
      r.source === name && "value" in r.content
        ? [v.json(r.content.value) as Row]
        : [],
    );
  const one = (name: string) => {
    const entries = rows("secretary." + name);
    assert.equal(entries.length, 1, name);
    return entries[0];
  };
  const stop = one("termination");
  assert.ok(stop.confirmed && stop.graceful);
  assert.equal(stop.quarantined, late);
  for (const key of ["process", "tools", "pg"])
    assert.equal(stop[key].state, "STOPPED");
  assert.equal(rows("secretary.stopped").length, late ? 0 : 1);
  const { calls } = wireAudit(v);
  assert.equal(calls.length, received);
  assert.deepEqual(
    calls.map((c) => c.response),
    script.responses,
  );
  const fault = calls[script.fault - 1];
  assert.equal(fault?.role, "summary");
  const prior = one("block-frame");
  const { first, input } = one("native-first") as {
    first: First;
    input: SourceRequest;
  };
  const opportunity = eligibility(first, prior.snapshot, input);
  const step = prior.sequence;
  assert.equal(v.cursor, late ? step - 1 : step);
  assert.ok(step > fault.step && step < 34);
  const routes = rows("formal.route");
  const inputs = rows("secretary.delivery");
  assert.equal(inputs.length, routes.length + Number(late));
  assert.equal(inputs.at(-1)!.input.inputId, input.inputId);
  assert.equal(first.backlog.length, 1);
  assert.ok(
    routes.every(
      (r, i) => r.status === "BOUND" && r.delivery === inputs[i].input.source,
    ),
  );
  assert.equal(new Set(inputs.map((r) => r.input.inputId)).size, inputs.length);
  assert.match(
    first.jobs[0].validation_errors.join(" "),
    /SUMMARY_AGGREGATE_LIMIT: items_bytes=4122, candidate_byte_limit=4096/,
  );
  const budget = first.block!.payload.request_budget!;
  assert.ok(budget.estimated_tokens > budget.usable_input_tokens);
  const wait = one("backoff");
  const { start, end, elapsedMs } = wait;
  const deadline = Math.min(
    ...spec.plan.opportunities.map((o) => Date.parse(o.deadline)),
  );
  assert.deepEqual(wait, { ...opportunity, start, end, elapsedMs, deadline });
  const { due, failure, blocked } = opportunity;
  // Native retryNow and the job's updated_at are separate clock reads.
  assert.equal(opportunity.round, 0);
  assert.ok(Date.parse(fault.at) <= due - 300000 && due - 300000 <= failure);
  assert.ok(blocked <= start && start < due && due <= end && elapsedMs > 0);
  const timing = one("native-timing") as Timing & Row;
  assert.equal(timing.due, due);
  assert.equal(timing.deadline, deadline);
  assert.ok(timing.thread?.entries && timing.reaped === 1);
  assert.ok(
    timing.costMs >= 0 &&
      timing.workerCostMs !== null &&
      timing.workerCostMs >= 0,
  );
  for (const phase of [
    "backoff",
    "parallel",
    "secretary",
    "prokbot",
    "join",
    "compile",
    "source",
    "manifest",
    "route",
    "freeze",
    "monitor",
  ] as const) {
    const span = timing.spans[phase];
    assert.ok(
      span && span[0] >= 0 && span[1] !== null && span[1] >= span[0],
      phase,
    );
  }
  assert.ok(wait.end <= timing.commandAt!);
  assert.ok(timing.spans.backoff[1] <= timing.spans.parallel[0]);
  assert.ok(timing.spans.parallel[1] <= timing.spans.monitor[0]);
  const result = late ? undefined : (one("native-result") as Retry);
  const native = nativeStarts(
    spec.bindings.domain,
    first,
    result?.after ?? first,
  );
  const offset = (t: number | null) => (t === null ? null : t - due);
  const spare = (t: number | null) => (t === null ? null : due + 5000 - t);
  report({
    timing,
    commandMs: offset(timing.commandAt),
    workerMs: offset(timing.workerAt),
    settleMs: offset(timing.settleAt),
    nativeMs: offset(native.starts[0] ?? null),
    commandSpareMs: spare(timing.commandAt),
    nativeSpareMs: spare(native.starts[0] ?? null),
    due,
    failure,
    start,
    end,
    elapsedMs,
    fault: script.fault,
    feedback: script.feedback,
    successor: script.successor,
    accepted: inputs.length,
    bound: routes.length,
    planned: 29,
    estimate: budget.estimated_tokens,
    budget: budget.usable_input_tokens,
  });
  checkTiming(timing, native.starts, late);
  const waits = rows("secretary.wait");
  assert.ok(waits.every((w) => !w.expired));
  const retries = waits.filter((w) => w.command === "retry");
  assert.equal(retries.length, 1);
  if (late) {
    const failed = one("recovery-failure");
    assert.equal(failed.reason, "UNRESOLVED");
    assert.equal(failed.digest, sha("S_WORKER_retry_FAILED"));
    assert.equal(v.failure?.reason, "FORMAL_SECRETARY_CAPACITY_BLOCKED");
    const stderr = read(path.join(native.dir, "target-1.stderr")).toString();
    assert.ok(
      stderr.includes("Error: S_NATIVE_DRIFT") && stderr.includes("pumpRetry"),
    );
    assert.equal(native.transactions, first.sequence);
    assert.equal(script.feedback, 0);
    assert.equal(script.successor, 0);
    assert.equal(rows("secretary.native-result").length, 0);
    assert.equal(rows("secretary.recovery").length, 0);
    assert.equal(v.pending, spec.actions[step - 1].key);
    assert.equal(v.actions.get(v.pending!)?.dispatch, "UNKNOWN");
    const index = v.refs.findIndex((r) => r.source === "secretary.block");
    assert.ok(index >= 0);
    assert.ok(
      v.refs.slice(index).every((r) => !r.source.startsWith("capture.")),
    );
    assert.ok(
      calls.every(
        (c) => c.step < step || (c.step === step && c.role !== "main"),
      ),
    );
    assert.equal(retries[0].from, first.sequence);
    assert.equal(retries[0].through, first.sequence);
    assert.equal(retries[0].cursorChanges, 0);
    assert.equal(retries[0].wireEvents, 0);
    return;
  }
  assert.equal(v.pending, null);
  assert.equal(v.failure, null);
  const recovered = recoveredBlocks(v, calls);
  assert.equal(recovered.length, 1);
  const [proof] = recovered;
  assert.equal(proof.step, step);
  assert.equal(proof.handled, 1);
  assert.ok(result && result.extractions.length && proof.crops);
  assert.equal(proof.started, timing.workerAt);
  assert.equal(proof.successor, script.successor);
  assert.equal(calls[script.feedback - 1]?.step, step);
  assert.ok(script.feedback < script.successor);
  report({
    handled: proof.handled,
    crops: proof.crops,
    extractions: result.extractions.length,
    round: result.job.retry_round,
    from: first.prefix,
    through: result.after.prefix,
  });
}
