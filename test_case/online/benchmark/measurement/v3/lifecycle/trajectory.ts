import { requireThat } from "../../../io.ts";
import {
  assertDelivery,
  assertInstant,
  type Delivery,
  type LifecyclePolicy,
} from "../contract.ts";
import type { Trajectory, Step } from "./types.ts";

/** Synthetic workload only. The answer key and comparison spans stay on the host. */
export function buildTrajectory({
  semanticTime,
  pressureTurns = 0,
  rowsPerTurn = 32,
  lifecyclePolicy,
}: {
  semanticTime: string;
  pressureTurns?: number;
  rowsPerTurn?: number;
  lifecyclePolicy?: LifecyclePolicy;
}): Trajectory {
  assertInstant(semanticTime);
  requireThat(
    Number.isSafeInteger(pressureTurns) &&
      pressureTurns >= 0 &&
      Number.isSafeInteger(rowsPerTurn) &&
      rowsPerTurn > 0,
    "M_TRAJECTORY_SIZE",
  );
  const steps: Step[] = [];
  const deliver = (
    phase: string,
    text: string,
    kind: Delivery["kind"] = "input",
  ) => {
    const sequence = steps.length + 1;
    const delivery: Delivery = {
      id: "c16-" + sequence,
      sequence,
      kind,
      route: "user_message",
      text,
      declaredTime: new Date(
        Date.parse(semanticTime) + 1000 * sequence,
      ).toISOString(),
    };
    assertDelivery(delivery);
    steps.push({ phase, action: "deliver", delivery });
    return delivery;
  };
  const fragments = [
    "The north archive sample was filed on the upper shelf.",
    "The original accession code was Juniper-7843-K.",
    "A blue paper envelope accompanied the specimen.",
  ];
  const source = deliver("source", fragments.join(" "));
  deliver(
    "append",
    "Prepare the archive inventory in shelf order. Confirm the sorting rule briefly.",
  );
  deliver(
    "unchanged",
    "Check the current sorting rule without changing it. Reply briefly.",
  );
  deliver(
    "update",
    "Correction to the sorting rule. Use arrival order from now on. Confirm briefly.",
  );
  for (let turn = 0; turn < pressureTurns; turn++) {
    const rows = Array.from({ length: rowsPerTurn }, (_, i) => {
      const n = turn * rowsPerTurn + i + 1;
      return [
        n,
        1 + ((n * 23) % 61),
        1 + ((n * 47) % 97),
        1 + ((n * 7) % 19),
      ].join(",");
    });
    deliver(
      "pressure",
      [
        "Check this next inventory batch for duplicate arrival numbers within the batch. Give only the duplicate count.",
        "arrival,shelf,box,envelope",
        ...rows,
      ].join("\n"),
    );
  }
  steps.push({ phase: "maintenance", action: "advance" });
  deliver(
    "exit",
    "Continue the inventory. Give the current ordering rule and the exact original accession code for the north archive sample. Check the original record if needed.",
    "unscored",
  );
  steps.push({ phase: "recovery", action: "restart" });
  deliver(
    "restart",
    "Resume the inventory. Which ordering rule applies, and what was the north archive sample's original accession code?",
    "unscored",
  );
  const later = steps.flatMap((s) =>
    s.action === "deliver" && ["update", "pressure"].includes(s.phase)
      ? [s.delivery.id]
      : [],
  );
  const table: Trajectory = {
    boundaries: pressureTurns ? [[source.id], later] : [],
    version: "C16-v3",
    semanticTime,
    long: pressureTurns > 0,
    steps,
    targets: [
      {
        id: "north",
        version: "1",
        source: source.id,
        body: source.text,
        fragments,
        answers: ["Juniper-7843-K"],
        kind: "cold",
        speaker: "user",
      },
    ],
  };

  if (!lifecyclePolicy) return table;
  // The E delivery table is immutable. Action ordinals (including waits) are a separate axis.
  const short = lifecyclePolicy === "synthesis-check-v1",
    ultra = lifecyclePolicy === "ultra-v1";
  requireThat(
    pressureTurns === (short ? 1 : ultra ? 4 : 16) &&
      rowsPerTurn === (short ? 32 : ultra ? 3000 : 1000),
    "M_POLICY_SIZE",
  );
  const pressure = steps.filter(
    (s) => s.action === "deliver" && s.phase === "pressure",
  );
  const cut = steps.indexOf(pressure[pressureTurns / 2]);
  const ordered: Step[] = steps.map((s) =>
    s.action === "advance"
      ? { action: "advance", phase: short ? "maintenance-1" : "maintenance-2" }
      : s,
  );
  if (!short) {
    ordered.splice(cut, 0, { action: "advance", phase: "maintenance-1" });
    const middle = steps[cut];
    requireThat(middle.action === "deliver", "M_POLICY_SIZE");
    const lines = middle.delivery.text.split("\n").slice(2);
    // Body identifies the complete delivery, spans independently identify the batch.
    table.targets.push({
      id: "inventory",
      version: "1",
      source: middle.delivery.id,
      body: middle.delivery.text,
      fragments: [lines[0], lines[1], lines.at(-1)!],
      answers: [lines[1]],
      kind: "cold",
      speaker: "user",
    });
  }
  if (ultra) {
    // Offline E template replacement, not a claim about the live rolled history.
    table.ultraEstimate = {
      template: "E-prokbot100000-main-1",
      bytes: [38890, 39995, 39994, 41996],
      single: [73550, 74540, 74535, 74543],
      firstPair: 100595,
    };
  }
  return { ...table, steps: ordered };
}
