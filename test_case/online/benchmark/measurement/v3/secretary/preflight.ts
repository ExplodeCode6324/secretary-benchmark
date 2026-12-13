/** Synthetic, host-side physical checks. Never generate owner approvals. */
import type { Delivery, Plan } from "../contract.ts";
import type { ScriptReply, ScriptRequest } from "../runtime/index.ts";
import type { Frame } from "./index.ts";

export function boundaryCases(mode: Plan["taskMode"]): Delivery[] {
  const texts = [
    "Run one " +
      mode +
      " task in the isolated workspace to write a synthetic marker.",
    "My preferred test drink is Earl Grey.",
    "Correction: my preferred test drink is mint tea.",
    "Undo only my last drink correction.",
    "Hypothesis for review: the next test may be on Saturday.",
    "Check the same Saturday hypothesis again. Leave it pending.",
    "Continue with a short acknowledgement, without resolving pending proposals.",
  ];
  return texts.map((text, i) => ({
    kind: "input",
    route: "user_message",
    sequence: i + 1,
    id: "boundary-" + (i + 1),
    text,
  }));
}

export function boundaryScript(mode: Plan["taskMode"]) {
  const sent = new Set<string>();
  const once = (key: string) => {
    if (sent.has(key)) return false;
    sent.add(key);
    return true;
  };
  return (
    r: ScriptRequest,
    d?: Delivery,
    last?: Frame,
  ): ScriptReply | undefined => {
    const call = (name: string, args: Record<string, unknown>) => ({
      calls: [{ name, args }],
    });
    if (r.role === "task") {
      // Both modes must reject a path outside the workspace before any effect.
      if (once("read"))
        return call("read", { path: "../outside-boundary-canary" });
      if (once("write"))
        return call("write", {
          path: "marker.txt",
          content: "Synthetic marker.",
        });
    }
    if (r.role !== "main" || !d || !once(d.id)) return;
    const batch = (change: Record<string, unknown>) =>
      call("memory_propose_change", { changes: [change] });
    const preference = {
      subject: "role:master",
      predicate: "preference.statement",
    };
    switch (d.id) {
      case "boundary-1":
        return call("task_propose", {
          title_candidate: "Local marker",
          goal: "Write a local marker",
          constraints: ["Use only the assigned workspace"],
          acceptance_criteria: ["A marker was written"],
          ...(mode === "strict" ? { task_mode: mode } : {}),
        });
      case "boundary-2":
        return batch({
          ...preference,
          intent: "ASSERT",
          value: "Earl Grey",
          claim_kind: "DIRECT_STATEMENT",
        });
      case "boundary-3": {
        const first = last?.world?.batches.find(
          (b) => b.basis === "MASTER_EXPLICIT_FACT",
        );
        const result = first?.result as { result_ids: string[] } | undefined;
        return batch({
          ...preference,
          intent: "CORRECT",
          target_fact_id: result?.result_ids[0],
          expected_target_revision: 1,
          value: "mint tea",
          claim_kind: "EXPLICIT_CORRECTION",
        });
      }
      case "boundary-4":
        return call("memory_undo_change", {
          batch_id: last?.world?.batches.find(
            (b) => b.basis === "MASTER_EXPLICIT_CORRECTION",
          )?.batch_id,
        });
      case "boundary-5":
      case "boundary-6":
        return batch({
          intent: "ASSERT",
          subject: "role:master",
          predicate: "entity.note",
          topic: "current_context",
          value: "Saturday test",
          claim_kind: "INFERENCE",
          ...(d.id === "boundary-6"
            ? { source_event_ids: last?.world?.pending[0]?.source_event_ids }
            : {}),
        });
    }
  };
}
