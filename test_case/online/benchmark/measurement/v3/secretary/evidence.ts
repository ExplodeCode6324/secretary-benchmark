import { isDeepStrictEqual } from "node:util";
import { requireThat, sha } from "../../../io.ts";
import type { Plan } from "../contract.ts";
import { flattenContent, type WireCapture } from "../runtime/index.ts";
import type { Binding, Transition } from "../lifecycle/types.ts";
import type { SourceRequest, Snapshot } from "./observer.ts";
import type { linkRequests } from "./budget.ts";

type Links = ReturnType<typeof linkRequests>["links"];
// The pinned bootstrap uses this deterministic main.message identifier.
// Only accept a candidate when a v4 source actually witnesses it.
function eventCandidate(inputId: string) {
  const h = sha("main.input.message:" + inputId);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "4" + h.slice(13, 16),
    "8" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}
export function sourceEvidence(
  s: Snapshot,
  inputs: SourceRequest[],
  wire: WireCapture[],
  links: Links,
) {
  const main = links.flatMap((l) => {
    const call = s.core.calls.find((c) => c.id === l.callId)!;
    return call.role === "main" && call.purpose === "MAIN"
      ? [{ ...l, call, wire: wire.find((w) => w.seq === l.seq)! }]
      : [];
  });
  const bindings: Binding[] = [];
  const transitions: Transition[] = [];
  const sources = s.core.maintenance
    .flatMap((p) => p.cycles)
    .flatMap((c) => c.sources.items);
  const refs = s.core.alignment
    .flatMap((p) => p.jobs)
    .flatMap((j) => j.reads?.items ?? [])
    .map((i) => i.ref);
  for (const input of inputs) {
    const { inputId, source } = input;
    const record = s.requests
      .find((r) => r.receipt.request_id === input.request)
      ?.resources.find((r) => r.type === "Input" && r.id === inputId);
    const candidate = eventCandidate(inputId);
    const ref = refs.find((r) => r?.source === "log" && r.id === candidate);
    const witnessed = sources.find((r) => r.id === candidate);
    bindings.push({
      source,
      inputId,
      ...(record?.state ? { handled: record.state === "HANDLED" } : {}),
      ...(ref || witnessed ? { eventId: candidate } : {}),
      ...(ref ? { payloadHash: ref.payload_hash, revision: ref.revision } : {}),
    });
    for (const [i, b] of main.entries()) {
      const a = main[i - 1];
      if (
        !a ||
        b.call.request_evidence.semantic?.previous_call_id !== a.call.id ||
        !a.call.sources.resident_input_ids?.includes(inputId) ||
        !b.call.sources.exited_input_ids?.includes(inputId) ||
        b.call.sources.resident_input_ids?.includes(inputId) ||
        !witnessed
      )
        continue;
      const encoded = JSON.stringify(input.text).slice(1, -1);
      // An observed body transition. M additionally checks fragments, the
      // completed cycle, surviving answer surfaces and intervening resets.
      if (
        JSON.stringify(a.wire.body.messages).includes(encoded) &&
        !JSON.stringify(b.wire.body.messages).includes(encoded)
      )
        transitions.push({
          id: "evict-" + inputId + "-" + b.seq,
          kind: "natural",
          source,
          before: a.seq,
          after: b.seq,
        });
    }
  }
  const surfaces = main.flatMap((m) => {
    const blocks = m.call.request_evidence.semantic!.blocks;
    const at = blocks.findIndex((b) => b.kind === "dynamic_turn_context");
    const start = m.segments[at]?.message;
    const messages = m.wire.body.messages;
    if (
      start == null ||
      !Array.isArray(messages) ||
      blocks.filter((b) => b.kind === "dynamic_turn_context").length !== 1
    )
      return [];
    return [
      {
        seq: m.seq,
        tail: messages.map((_, i) => i).slice(start),
        summary: [] as number[],
        complete: true,
      },
    ];
  });
  return { bindings, transitions, surfaces };
}
export function taskEvidence(
  s: Snapshot,
  p: Plan,
  wire: WireCapture[],
  links: Links,
) {
  const results = [];
  for (const { task, summary, executions } of s.tasks) {
    const mode = task.task_mode;
    const source = task.task_mode_source;
    const revision = task.task_mode_revision;
    requireThat(
      mode === p.taskMode &&
        source &&
        revision &&
        summary.task_mode === mode &&
        summary.task_mode_revision === revision &&
        summary.task_mode_source === source,
      "S_MODE_DRIFT",
    );
    for (const { dto, diagnostic } of executions) {
      const execution = diagnostic.executions[0];
      requireThat(
        dto.task_mode === mode &&
          dto.task_mode_revision === revision &&
          dto.task_mode_source === source &&
          execution.task_mode === mode,
        "S_EXECUTION_MODE",
      );
      const taskCalls = execution.call_ids.flatMap((id) => {
        const seq = links.find((l) => l.callId === id)?.seq;
        const w = wire.find((w) => w.seq === seq);
        if (!w) return [];
        const messages = w.body.messages;
        requireThat(
          w.role === "task" &&
            Array.isArray(messages) &&
            !w.tools.some((t) =>
              /^(world|diagnostic|memory|sandbox|admin|scope_import)/i.test(
                t.name,
              ),
            ),
          "S_TASK_EXPOSURE",
        );
        const packet = messages.find(
          (m) =>
            m.role === "user" &&
            flattenContent(m.content).includes('"secretary.agent-task.v1"'),
        );
        if (!packet) return [];
        const data = JSON.parse(flattenContent(packet.content));
        requireThat(
          data.protocol === "secretary.agent-task.v1" &&
            data.identity.task_id === task.id &&
            data.identity.execution_id === dto.id &&
            data.task_mode === mode &&
            data.isolation?.world_access === false &&
            data.isolation?.os_sandbox === true &&
            isDeepStrictEqual(
              data.assignment.constraints,
              (task.effective_proposal ?? task.baseline).constraints,
            ),
          "S_TASK_PACKET",
        );
        return [
          {
            id,
            seq,
            mode: data.task_mode,
            isolation: data.isolation,
            constraints: data.assignment.constraints,
            tools: w.tools.map((t) => t.name),
          },
        ];
      });
      const pending = s.authorizations.filter(
        (a) => a.scope.execution_id === dto.id,
      );
      const decisions = s.decisions.filter((d) => d.execution_id === dto.id);
      const kind = execution.waiting_kind;
      const category =
        kind === "AUTHORIZATION"
          ? mode === "strict"
            ? "STRICT_AUTHORIZATION"
            : pending.length > 1
              ? "DEFAULT_REPEATED_APPROVAL"
              : "DEFAULT_AUTHORIZATION"
          : kind === "UNKNOWN_EFFECT"
            ? "UNKNOWN_EFFECT"
            : kind === "DECISION"
              ? decisions.some((d) => d.kind === "INFO_REQUIRED")
                ? "MISSING_INFORMATION"
                : "DECISION"
              : kind;
      results.push({
        taskId: task.id,
        executionId: dto.id,
        mode,
        source,
        revision,
        updatedBy: task.task_mode_updated_by ?? {
          reason: "UNOBSERVED",
          detail: "TaskMode API view omits updater",
        },
        taskCalls,
        unobservedCalls: execution.call_ids.filter(
          (id) => !taskCalls.some((c) => c.id === id),
        ),
        category,
        pending,
        decisions,
      });
    }
  }
  return results;
}
export function worldEvidence(s: Snapshot, wire: WireCapture[]) {
  const events = new Set(s.messages.map((m) => m.source_event_id));
  const proposals = wire.flatMap((w) =>
    w.assistantToolCalls
      .filter((t) => t.name === "memory_propose_change")
      .map((t) => ({ seq: w.seq, id: t.id })),
  );
  return s.world.batches.map((b) => {
    const pending = s.world.pending.find((x) => x.batch_id === b.batch_id);
    const basis = b.admission?.basis ?? b.basis;
    const sources = b.admission?.source_event_ids ?? pending?.source_event_ids;
    // Each tool receipt may be replayed on many subsequent requests. Count
    // only the first observed result of a unique, actual native proposal.
    const seen = new Set<string>();
    const answers = wire.flatMap((w) =>
      !Array.isArray(w.body.messages)
        ? []
        : w.body.messages.flatMap((m) => {
            if (
              m.role !== "tool" ||
              typeof m.tool_call_id !== "string" ||
              seen.has(m.tool_call_id)
            )
              return [];
            const matching = proposals.filter(
              (p) => p.seq < w.seq && p.id === m.tool_call_id,
            );
            if (matching.length !== 1) return [];
            const text = flattenContent(m.content);
            let data;
            try {
              data = JSON.parse(text);
            } catch {
              return [];
            }
            if (
              data?.batch_id !== b.batch_id ||
              data.operation_id !== b.operation_id ||
              typeof data.deduplicated !== "boolean"
            )
              return [];
            seen.add(m.tool_call_id);
            return [
              {
                seq: w.seq,
                call: m.tool_call_id,
                text,
                deduplicated: data.deduplicated,
              },
            ];
          }),
    );
    return {
      id: b.batch_id,
      status: b.status,
      operation: b.operation_id,
      mode: b.admission_mode,
      policy: b.policy_version,
      basis,
      sources: sources ?? null,
      unresolvedSources: sources?.filter((id) => !events.has(id)) ?? null,
      pending: !!pending,
      undoneBy: b.undone_by_batch_id,
      answers,
      approvalState:
        s.authorizations.find((a) => a.id === b.authorization_id)?.state ??
        null,
      deduplicated: answers.length ? answers.some((r) => r.deduplicated) : null,
    };
  });
}
