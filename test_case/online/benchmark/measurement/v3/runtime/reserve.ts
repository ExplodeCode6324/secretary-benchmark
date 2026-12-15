import { PROKBOT_NATIVE_MEMORY_TIMERS as pin } from "../../../prokbot/pin.ts";
import { estimate, outputCap, type ScriptRequest } from "./script.ts";

// JSON.parse alone silently removes duplicate members. Count only top-level names,
// including escaped spellings. Nested schema properties are never wire caps.
function capCount(raw: string) {
  let count = 0,
    depth = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '"') {
      const start = i;
      for (i++; i < raw.length && raw[i] !== '"'; i++) if (raw[i] === "\\") i++;
      if (
        depth === 1 &&
        raw
          .slice(i + 1)
          .trimStart()
          .startsWith(":") &&
        ["max_tokens", "max_completion_tokens"].includes(
          JSON.parse(raw.slice(start, i + 1)),
        )
      )
        count++;
    } else if (raw[i] === "{" || raw[i] === "[") depth++;
    else if (raw[i] === "}" || raw[i] === "]") depth--;
  }
  return count;
}
export function category(r: ScriptRequest) {
  switch (r.kind) {
    case "auto_review":
      return "approval";
    case "memory_extraction":
      return r.system.startsWith(pin.synthesisVerificationMarker)
        ? "verification"
        : r.system.startsWith(pin.synthesisPromptMarker)
          ? "extraction"
          : "unknown";
    case "compaction_summary":
      return "summary";
    case "model_test":
    case "dreaming_consolidation":
      return "auxiliary";
    case "main_chat":
      return r.stream && r.tools.some((t) => t.name === "SendToUser")
        ? "main"
        : "unknown";
    default:
      return "unknown";
  }
}
export function reserve(r: ScriptRequest, raw: string, window = 100000) {
  const kind = category(r);
  const expected = kind === "approval" ? 16000 : 4096;
  const input = estimate(JSON.stringify(r.body));
  const total = input + expected;
  let cap: number | null = null,
    conflict = capCount(raw) > 1;
  try {
    cap = outputCap(r.body);
  } catch {
    conflict = true;
  }
  // No known stricter path in this build. Record any smaller value for separate verification.
  const capStatus = conflict
    ? "CONFLICT"
    : cap === null
      ? "UNKNOWN"
      : cap === expected
        ? "MATCH"
        : cap < expected
          ? "LOWER"
          : "HIGHER";
  const reason =
    input > window
      ? "INPUT_OVERFLOW"
      : total > window
        ? "RESERVE_SHORTFALL"
        : null;
  return {
    kind,
    input,
    expected,
    total,
    remaining: window - total,
    cap,
    capStatus,
    reason,
  };
}
