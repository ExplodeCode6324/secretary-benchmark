import { requireThat } from "../../../io.ts";
import { assertDelivery, assertInstant, type Delivery } from "../contract.ts";
import type { Trajectory, Step } from "./types.ts";

/** Synthetic workload only. The answer key and comparison spans stay on the host. */
export function buildTrajectory({
  semanticTime,
  pressureTurns = 0,
  rowsPerTurn = 32,
}: {
  semanticTime: string;
  pressureTurns?: number;
  rowsPerTurn?: number;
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
  return {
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
}
