import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { EvidenceRef, Cursor } from "../contract.ts";
import type { WireCapture, Position } from "../runtime/index.ts";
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

export type Startup = Readonly<{
  generation: number;
  owner: string;
  instance: string;
  pid: number;
  group: number | undefined;
  timer: boolean | null;
}>;

type AdapterState = {
  position: Position;
  generation: number;
  owner?: string;
  session?: string;
  cursor?: Cursor;
  instance?: string;
  pid?: number;
  group?: number;
  projections: number[];
  last: number;
  ready: boolean;
};

// Compare only data. The caller checks the lease, signal and open capture
// on each side of the worker RPC before taking this independent snapshot.
export function readBoundary(
  h: History,
  captures: ReturnType<typeof closedTraffic>,
  host: Pick<Frame, "effects" | "fixtureState" | "resourceReads">,
  startup: Startup | undefined,
  frame: Frame,
  adapter: AdapterState,
) {
  const action = h.frozen.spec.actions[h.cursor];
  const { position, generation, owner, session, cursor } = adapter;
  const snapshot = frame.snapshot;
  check(
    h.state === "ACTIVE" &&
      !h.failure &&
      h.pending &&
      action?.key === h.pending &&
      h.actions.get(h.pending)?.dispatch === "RESERVED" &&
      h.owners.has("secretary-domain") &&
      h.owners.has("formal-endpoint") &&
      action.phase === position.phase &&
      action.sequence === position.sequence &&
      frame.phase === action.phase &&
      frame.sequence === action.sequence &&
      frame.freeze === h.frozen.freeze &&
      frame.run === h.frozen.spec.plan.run &&
      adapter.ready &&
      startup &&
      startup.group === adapter.group &&
      startup.pid === adapter.pid &&
      startup.generation === generation &&
      startup.owner === owner &&
      startup.instance === adapter.instance &&
      snapshot &&
      startup.instance === snapshot.identity.instance_id &&
      owner === snapshot.identity.data_domain_id &&
      generation === frame.generation &&
      session === snapshot.identity.session_id &&
      cursor &&
      cursor.owner === owner &&
      equal(cursor, snapshot.cursor) &&
      equal(host.effects, frame.effects) &&
      equal(host.fixtureState, frame.fixtureState) &&
      equal(host.resourceReads, frame.resourceReads),
    "FORMAL_SECRETARY_NATIVE_STATE",
  );
  return {
    head: h.head,
    starts: h.starts,
    owners: h.owners,
    pending: h.pending,
    action,
    index: h.cursor,
    wire: h.wire,
    captures,
    host,
    adapter,
    startup,
  };
}
