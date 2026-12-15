import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { EvidenceRef } from "../contract.ts";
import type { WireCapture } from "../runtime/index.ts";
import type { FormalCapture } from "../../formal/capture.ts";
import type { History } from "../../formal/journal.ts";
import type { FormalWire } from "../../formal/transport.ts";
import type { Frame } from "./index.ts";

const unstable = "FORMAL_SECRETARY_NATIVE_UNKNOWN";

// The launch check also uses this after the attempt, when new captures are
// expected. Only initial collection binds the closed set to the blocked frame.
export function stableTraffic(
  h: History,
  capture: FormalCapture,
  previous: WireCapture[],
  frame: Frame,
) {
  capture.assertOpen();
  const state = capture.state();
  check(
    [...h.wire.values()].every((w) => w.status === "COMPLETED") &&
      !state.inFlight &&
      !state.failures.length &&
      previous.length + state.captures.length === h.wire.size &&
      state.captures.every((w) => w.complete && w.receipt) &&
      !frame.issues.some(
        (x) => x === "WIRE_PENDING" || x.startsWith("UNBOUND_HOST_EFFECT"),
      ),
    unstable,
  );
  return state;
}

export function closedTraffic(
  h: History,
  capture: FormalCapture,
  previous: WireCapture[],
  frame: Frame,
) {
  const state = stableTraffic(h, capture, previous, frame);
  const wires: (WireCapture &
    Pick<FormalWire, "requestKey" | "responseIDs">)[] = [
    ...previous,
    ...state.captures,
  ];
  const reserved = new Map(h.wire);
  const members = new Map<string, EvidenceRef>();
  const key = (r: EvidenceRef) =>
    r.source + ":" + ("value" in r.call ? r.call.value : "");
  for (const ref of h.refs) {
    if (ref.source.startsWith("capture.")) {
      check(!members.has(key(ref)), unstable);
      members.set(key(ref), ref);
    }
  }
  const current = [];
  // Restored receipts can be in completion order. Their IDs must still form
  // one contiguous set, with one request/response/receipt per reservation.
  for (const w of wires) {
    const item = w.requestKey ? reserved.get(w.requestKey) : undefined;
    const action = h.frozen.spec.actions.find((a) => a.key === item?.action);
    check(
      w.complete &&
        !w.error &&
        Number.isSafeInteger(w.seq) &&
        w.seq > 0 &&
        w.seq <= wires.length &&
        w.id === "wire-" + w.seq &&
        item &&
        action &&
        w.request &&
        "value" in w.request.content &&
        item.request === w.request.content.value.sha256 &&
        equal(item.ids, w.responseIDs),
      unstable,
    );
    for (const [source, ref] of [
      ["request", w.request],
      ["response", w.response],
      ["receipt", w.receipt],
    ] as const) {
      check(
        ref &&
          ref.source === "capture." + source &&
          equal(ref.call, { value: w.id }) &&
          ref.sequence === action.sequence &&
          ref.phase === action.phase &&
          equal(members.get(key(ref)), ref),
        unstable,
      );
      members.delete(key(ref));
    }
    reserved.delete(item.key);
    if (item.action === h.pending) current.push(w);
  }
  check(
    !reserved.size && !members.size && equal(frame.wire, current),
    unstable,
  );
  return state;
}
