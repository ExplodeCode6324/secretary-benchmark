import { requireThat as check } from "../../../io.ts";
import { firstWindow, isP4Window } from "../../v3/pair.ts";
import { fixedWindow, fixedWindowPolicy } from "../contract.ts";

export const windowScope = Object.freeze({
  window: fixedWindow,
  windowPolicy: fixedWindowPolicy,
});

export function requireWindowScope(row: {
  window?: unknown;
  windowPolicy?: unknown;
}) {
  check(
    row.windowPolicy === fixedWindowPolicy && row.window === fixedWindow,
    "FORMAL_W_SCOPE",
  );
}

// Historical P4 math only. A D9 execution cannot consume an expansion.
export type Expansion = {
  reason: "HEALTHY_CAPACITY_OVERFLOW";
  arm: "secretary" | "prokbot";
  x: number;
  limit: number;
  evidence: string;
};
export function minimum(arm: Expansion["arm"], x: number) {
  check(Number.isSafeInteger(x) && x > 0, "FORMAL_W_SIZE");
  return arm === "secretary" ? Math.max(x + 2048, Math.ceil((20 * x) / 19)) : x;
}
/** Only closed traces with healthy native adoption can justify a new
 * candidate. A pre-adoption peak keeps the entire protected history. */
export function candidateOrder(expansion: Expansion | null) {
  if (expansion === null) return [firstWindow];
  const { reason, arm, x, limit, evidence } = expansion;
  const w = minimum(arm, x);
  check(
    reason === "HEALTHY_CAPACITY_OVERFLOW" &&
      ["secretary", "prokbot"].includes(arm) &&
      /^[a-f0-9]{64}$/.test(evidence) &&
      isP4Window(limit) &&
      w > firstWindow &&
      w <= limit,
    "FORMAL_W_CAUSE",
  );
  return [firstWindow, w];
}

export type ResidentInput = {
  arm: Expansion["arm"];
  window: number;
  assembly: number | null;
  native: number | null;
  serialized: number | null;
  prompt: number | null;
  cap: number;
  tools: number;
};
export function resident(r: ResidentInput) {
  const { arm, window, assembly, native, serialized, prompt, cap, tools } = r;
  const values = [assembly, native, serialized, prompt].filter(
    (n): n is number => n !== null,
  );
  check(
    isP4Window(window) &&
      values.length &&
      values.every((n) => Number.isSafeInteger(n) && n > 0) &&
      Number.isSafeInteger(cap) &&
      cap > 0 &&
      Number.isSafeInteger(tools) &&
      tools >= 0 &&
      (arm === "secretary" || !tools),
    "FORMAL_W_SIZE",
  );
  // The native value includes any unrendered World allowance. The serialized
  // and provider views already cover the full tool schemas and rendered context.
  const input = Math.max(...values),
    x = input + cap + tools;
  const safety =
    arm === "secretary" ? Math.max(2048, Math.ceil(window / 20)) : 0;
  return {
    ...r,
    input,
    x,
    safety,
    headroom: window - x - safety,
    lowerBound: minimum(arm, x),
  };
}
