import { requireThat as check } from "../../../io.ts";
import { isP4Window } from "../../v3/pair.ts";
export function minimum(arm: "secretary" | "prokbot", x: number) {
  check(Number.isSafeInteger(x) && x > 0, "FORMAL_W_SIZE");
  return arm === "secretary" ? Math.max(x + 2048, Math.ceil((20 * x) / 19)) : x;
}
export type ResidentInput = {
  arm: "secretary" | "prokbot";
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
