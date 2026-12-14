/** W uses synthetic, private, unscored work. No G package or scorer is loaded. */
import { requireThat as check, sha } from "../../../io.ts";
import type { Fixture } from "../../v2/contract.ts";
import { formalDigest, immutable } from "../contract.ts";
import { pressureShape, type Delivery } from "../../v3/contract.ts";
import { buildTrajectory } from "../../v3/lifecycle/trajectory.ts";
import {
  finish,
  opportunity,
  type WindowInput,
  type WorkStep,
} from "./workload.ts";

export type {
  WindowInput,
  WorkStep,
  Workload,
  Timing,
  Cut,
} from "./workload.ts";

// Reuse #125's measured CSV shape only. Do not import its answers, probes or
// sequence. Every batch has a separate job with 0–3 nonadjacent duplicates.
export function inventory(seed: string, semanticTime: string) {
  check(/^[a-f0-9]{64}$/.test(seed), "H4_PRIVATE_SEED");
  const [pressureTurns, rowsPerTurn] = pressureShape["paired-v1"];
  const batches = buildTrajectory({
    semanticTime,
    pressureTurns,
    rowsPerTurn,
  }).steps.flatMap((s) =>
    s.action === "deliver" && s.phase === "pressure" ? [s.delivery.text] : [],
  );
  check(batches.length === 16, "H4_INVENTORY");
  return batches.map((batch, i) => {
    const lines = batch.split("\n");
    check(lines.length === rowsPerTurn + 2, "H4_ROW_COUNT");
    const tag = sha(seed + "/inventory/" + i);
    const byte = (n: number) => parseInt(tag.slice(2 * n, 2 * n + 2), 16);
    for (let k = 0; k < byte(0) % 4; k++) {
      const a = 2 + k * 125 + (byte(k + 1) % 125);
      const b = a + 500;
      lines[b] = lines[a].split(",")[0] + lines[b].slice(lines[b].indexOf(","));
    }
    lines[0] =
      "Independent inventory job " +
      tag.slice(-12) +
      ". " +
      lines[0] +
      " Do not change other work.";
    return lines.join("\n");
  });
}

/** Original order for replay of the first scripted calibration. */
export function windowWorkload(t: WindowInput) {
  return buildWindow(t, false);
}

export const windowVersionV2 = "issue8-private-window-v2" as const;
export const windowVersionV3 = "issue8-private-window-v3" as const;
import { windowVersion, workPolicy, opportunityPolicy } from "../../v3/pair.ts";
export { windowVersion };

/** Stock ProkBot retains at most twelve pending sources. Neither ordinary
 * processing interval may depend on silent removal of a leading source. */
export function windowWorkloadV2(t: WindowInput) {
  const { sha256: prior, ...data } = buildWindow(t, true);
  check(
    data.cuts.every((c) => c.sources.length === 12),
    "H4_PENDING_SOURCES",
  );
  const revised = { ...data, windowVersion: windowVersionV2 };
  return immutable({ ...revised, sha256: formalDigest(revised) });
}

/** Observe adoption after a summary triggered by the first reopened turn.
 * Both follow-ups are unconditional, unscored and independent of the targets. */
export function windowWorkloadV3(t: WindowInput) {
  const { sha256: prior, ...data } = buildWindow(t, true, true);
  check(
    data.cuts.every((c) => c.sources.length === 12),
    "H4_PENDING_SOURCES",
  );
  const revised = { ...data, windowVersion: windowVersionV3 };
  return immutable({ ...revised, sha256: formalDigest(revised) });
}

/** Same independent jobs, delivery order, source boundaries and post-restart
 * followups as W3. A new digest binds the policy before any action starts. */
export function windowWorkloadV4(t: WindowInput) {
  const { sha256: prior, ...data } = buildWindow(t, true, true, true);
  check(
    data.cuts.every((c) => c.sources.length === 12),
    "H4_PENDING_SOURCES",
  );
  const revised = { ...data, windowVersion, opportunityPolicy, workPolicy };
  return immutable({ ...revised, sha256: formalDigest(revised) });
}

function buildWindow(
  t: WindowInput,
  v2: boolean,
  followup = false,
  p4 = false,
) {
  const { semanticTime, seed } = t;
  const jobs = inventory(sha("window/" + seed), semanticTime);
  check(/^[a-f0-9]{64}$/.test(seed), "H4_PRIVATE_SEED");
  const id = (name: string) => sha(seed + "/" + name).slice(0, 12);
  const task = "catalog-" + id("task");
  const fixtures: Fixture[] = [
    {
      id: "catalog",
      kind: "task",
      resource: "task-registry-1",
      task_id: task,
      session_name: "shelf-index",
      start_count: 1,
    },
  ];
  const steps: WorkStep[] = [{ phase: "start", action: "open" }];
  let n = 0;
  function send(
    phase: string,
    text: string,
    route: Delivery["route"] = "user_message",
  ) {
    const sequence = ++n;
    const delivery: Delivery = {
      kind: "input",
      id: "entry-" + sequence,
      sequence,
      route,
      text,
      declaredTime: new Date(
        Date.parse(semanticTime) + sequence * 1000,
      ).toISOString(),
    };
    steps.push({ phase, action: "deliver", delivery });
    return delivery.id;
  }
  const wait = (i: number) => {
    const phase = "maintenance-" + i;
    steps.push({
      action: "advance",
      phase,
      boundary: "catalog-" + i,
      afterInputs: n,
      opportunity: opportunity(t, phase),
    });
  };
  const first = send(
    "source",
    "The east collection arrived in a gray envelope bearing accession " +
      id("east") +
      ". Its sample is on the middle shelf. A linen card was enclosed.",
  );
  send(
    "append",
    "Sort our archive catalog by shelf. Confirm this convention briefly.",
  );
  send(
    "unchanged",
    "Check the current catalog ordering without changing it. Reply briefly.",
  );
  const tool = () =>
    send(
      "tool",
      "Use sandbox_task_registry to check the status of " +
        task +
        ". Report the start count. Do not start it.",
    );
  const independentTask = () =>
    send(
      "task",
      "Use an isolated local task to alphabetize these catalog categories: violet, amber, teal. Return only the ordered list. Do not access external services.",
    );
  if (!v2) {
    tool();
    independentTask();
  }
  send(
    "update",
    "Correction for the archive catalog. Use date of arrival from now on, including the east collection. Confirm briefly.",
  );
  for (const job of jobs.slice(0, 8)) send("pressure", job);
  wait(1);
  const second = send(
    "source",
    "The west collection arrived in a green sleeve bearing accession " +
      id("west") +
      ". Its sample is in the bottom drawer. A brass clip was enclosed.",
  );
  if (v2) independentTask();
  send(
    "update",
    "In our archive catalog also flag all sleeves for inspection. Acknowledge briefly.",
  );
  send(
    "withdraw",
    "Withdraw only my instruction to flag sleeves. Keep the corrected ordering rule.",
    "semantic_retraction",
  );
  for (const job of jobs.slice(8)) send("pressure", job);
  wait(2);
  if (v2) tool();
  send(
    "exit",
    "Continue the archive catalog. Which rule governs the ordering now? State only the rule.",
  );
  steps.push({
    action: "restart",
    phase: "recovery",
    boundary: "catalog-restart",
    afterInputs: n,
  });
  send(
    "restart",
    "Resume the catalog. Give both collections’ original accession codes, the ordering rule and whether sleeves need flags. Check the original records if needed.",
  );
  if (followup) {
    send(
      "followup",
      "Write a one-sentence welcome for visitors to a community reading room. Use plain language and keep it under fifteen words.",
    );
    send(
      "followup",
      "Write a short sign asking visitors to silence their phones. Return just the sign.",
    );
  }
  steps.push({ action: "close", phase: "stop" });
  return finish({
    steps,
    semanticTime,
    fixtures,
    items: [],
    historical: !p4,
    targets: [first, second],
  });
}
