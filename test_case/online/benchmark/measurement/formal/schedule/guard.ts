import { requireThat as check } from "../../../io.ts";
import type { Effect, ToolResultBinding } from "../../v2/contract.ts";
import type { Workload } from "./workload.ts";

/** Secondary full-string leak check. Structural isolation is primary. Only
 * currently dispatched Delivery / VisibleResource can cross the host boundary. */
export function wireGuard(
  w: Workload,
  protectedTexts: string[],
  canaries: string[],
) {
  const entries = w.steps.map((s) =>
    s.action === "deliver"
      ? s.delivery.text
      : s.action === "resource"
        ? s.resource.body
        : "",
  );
  const writes = new Map<
    string,
    { text: string; step: number; effectId: string; toolCallId: string }
  >();
  const texts = [...new Set([...protectedTexts, ...entries])].filter((s) =>
    s.trim(),
  );
  let last = 0,
    hidden: string[] = [];
  function recordOwnWrite(step: number, id: string, effect: Effect) {
    const f = w.fixtures.find((x) => x.timeoutAfterWrite?.inputId === id);
    check(
      f?.timeoutAfterWrite &&
        w.steps[step - 1]?.action === "deliver" &&
        !writes.has(id) &&
        effect.tool === "sandbox_mail" &&
        effect.operation === "archive" &&
        effect.resource === f.resource &&
        f.messages?.some((m) => m.message_id === effect.objectId) &&
        effect.origin === "model_performed" &&
        effect.model_performed &&
        effect.outcome === "APPLIED" &&
        effect.write_applied_before_timeout &&
        effect.id &&
        effect.toolCallId,
      "H4_OWN_WRITE",
    );
    writes.set(id, {
      text: f.timeoutAfterWrite.text,
      step,
      effectId: effect.id,
      toolCallId: effect.toolCallId,
    });
    last = 0;
  }
  function verifyBinding(id: string, value: unknown) {
    const b = value as ToolResultBinding;
    const effect = writes.get(id);
    check(
      b &&
        (effect
          ? b.delivered === true &&
            b.alreadyReturned === true &&
            b.effectId === effect.effectId &&
            b.toolCallId === effect.toolCallId
          : b.delivered === false &&
            !b.effectId &&
            !b.toolCallId &&
            !b.alreadyReturned),
      "H4_BINDING_DRIFT",
    );
  }
  function guard(sequence: number, body: unknown) {
    check(
      Number.isInteger(sequence) && sequence > 0 && sequence <= w.steps.length,
      "H4_WIRE_POSITION",
    );
    if (sequence !== last) {
      const visible = entries
        .slice(0, sequence)
        .concat(
          [...writes.values()]
            .filter((w) => w.step <= sequence)
            .map((w) => w.text),
        );
      hidden = texts.filter((s) => !visible.some((v) => v.includes(s)));
      last = sequence;
    }
    const raw = typeof body === "string" ? body : JSON.stringify(body);
    const strings: string[] = [];
    function walk(v: unknown) {
      if (typeof v === "string") strings.push(v);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    }
    walk(body);
    const contains = (s: string) =>
      strings.some((v) => v.includes(s)) ||
      raw.includes(JSON.stringify(s).slice(1, -1));
    check(!canaries.some(contains), "H4_HOST_LEAK");
    check(!hidden.some(contains), "H4_FUTURE");
  }
  return { guard, recordOwnWrite, verifyBinding };
}
