// The journal redacts non-FORMAL_ errors. Use the safe code only when
// both receipts describe the same failure, never an unrelated teardown.
type Fault = { reason: string; digest: string };
export function firstFault(first: Fault | null | undefined, end: Fault | null) {
  if (!first) return end?.reason ?? "INCOMPLETE";
  return first.reason === "FORMAL_RUNTIME_ERROR" &&
    end?.digest === first.digest &&
    end.reason !== "FORMAL_HOST_ERROR"
    ? end.reason
    : first.reason;
}
export function classify(code: string) {
  switch (code) {
    case "FORMAL_SECRETARY_CAPACITY_BLOCKED":
    case "FORMAL_SECRETARY_RECOVERY_BLOCKED":
    case "FORMAL_UNBOUND_DELIVERY":
    case "FORMAL_MISSING_SNAPSHOT":
    case "S_DELIVERY_ACK":
    case "NO_REPLY":
      return { source: "secretary", isolated: true };
    case "FORMAL_PROVIDER_OVERFLOW":
      return { source: "model", isolated: true };
  }
  if (
    /QUOTA|HTTP_|NETWORK|IDLE|TIMEOUT|POSTGRES|PG_|_PG$|NOT_CONNECTED|DISCONNECTED|INTERRUPTED/.test(
      code,
    )
  )
    return { source: "infrastructure", isolated: false };
  if (/MODEL|RESPONSE|SERVICE_IDENTITY|SSE/.test(code))
    return { source: "model", isolated: false };
  return { source: "adapter", isolated: false };
}
export function canContinue(fault: string, unknown: boolean) {
  return !unknown && classify(fault).isolated;
}
