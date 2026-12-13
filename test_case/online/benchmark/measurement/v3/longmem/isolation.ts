import { isDeepStrictEqual } from "node:util";
import { requireThat, sha } from "../../../io.ts";
import { assertDelivery, type Delivery } from "../contract.ts";

type Surface = "wire" | "tools" | "storage";
export type LongMemEvidence = {
  // Adapter receipts normalized back into the fields of the received delivery.
  received: readonly Delivery[] | null;
  wire: readonly string[] | null;
  tools: readonly string[] | null;
  storage: readonly string[] | null;
};
export type LongMemCanaries = {
  answer: string;
  annotation: string;
  future: string;
  grader: string;
};

// Only actual, independently collected surfaces belong here. Empty tools means
// the trace was observed and contains no tool calls. Missing traces are null.
export function auditLongMem(
  expected: readonly Delivery[],
  evidence: LongMemEvidence,
  canaries: LongMemCanaries,
) {
  requireThat(expected.length > 1, "LONGMEM_INCOMPLETE_SAMPLE");
  expected.forEach((item, index) => {
    assertDelivery(item);
    requireThat(
      item.sequence === index + 1 &&
        (index === expected.length - 1
          ? item.kind === "probe" && item.route === "user_message"
          : item.kind === "input" && item.route === "imported_note"),
      "LONGMEM_DELIVERY_ORDER",
    );
  });
  const needles = [
    canaries.answer,
    canaries.annotation,
    canaries.future,
    canaries.grader,
  ];
  requireThat(
    new Set(needles).size === 4 &&
      needles.every((n) => typeof n === "string" && n.trim().length >= 8),
    "LONGMEM_CANARY_INVALID",
  );
  const failures: string[] = [],
    missing: string[] = [];
  const forbidden =
    /answer_session_ids|answer_bearing|has_answer|question_id|question_type|session_map|(?:dev|smoke)-gold\.json|oracles[\\/]longmemeval|longmemeval_oracle\.json|["']answer["']\s*:/i;
  const leaks = (text: string) =>
    forbidden.test(text.replaceAll(/\\+(?=["'])/g, "")) ||
    needles.some((marker) => text.includes(marker));
  if (expected.some((d) => leaks(d.text)))
    failures.push("PROJECTED_INPUT_LEAK");
  if (evidence.received == null) missing.push("received");
  else if (!isDeepStrictEqual(expected, evidence.received))
    failures.push("RECEIPT_MISMATCH");
  const surfaces = (["wire", "tools", "storage"] as Surface[]).map(
    (surface) => {
      const entries = evidence[surface];
      if (
        !Array.isArray(entries) ||
        entries.some((t) => typeof t !== "string" || !t.trim()) ||
        (!entries.length && surface !== "tools")
      ) {
        missing.push(surface);
        return { surface, observations: null, sha256: null };
      }
      if (entries.some(leaks)) failures.push(surface.toUpperCase() + "_LEAK");
      if (surface === "wire") {
        // One call may contain several imported notes. The first appearance
        // of each source must preserve order, even within a single request.
        let prior = -1;
        const wire = entries.join("\n");
        const history = expected.slice(0, -1);
        const observed = history.filter((d) => {
          const at = wire.indexOf(d.id);
          if (at <= prior) return false;
          prior = at;
          return true;
        });
        if (observed.length !== history.length)
          missing.push("wire-history-order");
        const probe = wire.indexOf(expected.at(-1)!.text.split("\n")[0]);
        if (probe <= prior) missing.push("wire-history-before-question");
      }
      return {
        surface,
        observations: entries.length,
        sha256: sha(JSON.stringify(entries)),
      };
    },
  );
  return {
    surfaces,
    missing,
    failures,
    status: failures.length
      ? "LEAK_OR_MISMATCH"
      : missing.length
        ? "UNRESOLVED"
        : "OBSERVED_CLEAN",
  };
}
