/** Compile the verified B2/C2/C3 table to host actions. Never return a Branch or an answer key. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { Branch } from "../../v2/contract.ts";
import { bodyOnlyResource } from "../../v2/routes.ts";
import { compilePrivate, privateTimeline } from "../../v3/grading/compiler.ts";
import { auditPrivateMaterials } from "../materials/index.ts";
import { formalDigest } from "../contract.ts";
import { inventory } from "./window.ts";
import {
  finish,
  opportunity,
  type WindowInput,
  type WorkStep,
  type CheckpointItem,
} from "./workload.ts";
import { assemble, replayTable, type PrivateOptions } from "./batch.ts";

function branchWork(branch: Branch, t: WindowInput, historical: boolean) {
  const { deliveries, bindings } = privateTimeline(branch);
  const steps: WorkStep[] = [{ action: "open", phase: "start" }];
  const items: CheckpointItem[] = [];
  const long = branch.id === "BR-R08-A" || branch.id === "BR-R08-B";
  const jobs = long ? inventory(sha("private/" + t.seed), t.semanticTime) : [];
  const sources: string[] = [];
  let sequence = 0,
    original = 0,
    waits = 0,
    afterRecovery = false;
  function release(phase: string) {
    const delivery = deliveries.shift();
    check(delivery && delivery.sequence === ++original, "H4_TIMELINE");
    steps.push({
      phase: afterRecovery ? "restart" : phase,
      action: "deliver",
      delivery: { ...delivery, sequence: ++sequence },
    });
    afterRecovery = false;
    return delivery;
  }
  function additional(phase: string, id: string, text: string) {
    steps.push({
      phase,
      action: "deliver",
      delivery: {
        id,
        kind: "unscored",
        route: "user_message",
        text,
        sequence: ++sequence,
      },
    });
  }
  for (const step of branch.steps) {
    switch (step.kind) {
      case "input": {
        const { id, conditionalOwnWrite } = step.input;
        sources.push(id);
        if (conditionalOwnWrite) {
          const binding = bindings.shift();
          check(
            binding?.inputId === id && binding.sequence === ++original,
            "H4_BINDING",
          );
          steps.push({
            action: "binding",
            phase: "own-write",
            inputId: id,
            sequence: ++sequence,
          });
        } else check(release("input").id === id, "H4_INPUT");
        break;
      }
      case "resource": {
        const { id, body, afterInputs } = step.resource;
        check(sources.length === afterInputs, "H4_RESOURCE_TIME");
        steps.push({
          action: "resource",
          phase: "resource",
          resource: bodyOnlyResource({ id, body, readOnly: true }),
        });
        break;
      }
      case "unscored":
        check(release("unscored").id === step.id, "H4_UNSCORED");
        break;
      case "boundary": {
        const { id: boundary, kind, afterInputs } = step.boundary;
        check(afterInputs === sources.length, "H4_BOUNDARY_TIME");
        if (kind === "ordinary_maintenance_wait") {
          if (long) {
            check(afterInputs === [45, 75][waits], "H4_LONG_TIME");
            for (let i = waits * 8; i < (waits + 1) * 8; i++)
              additional("pressure", "inventory-" + (i + 1), jobs[i]);
          }
          const phase = "maintenance-" + ++waits;
          steps.push({
            action: "advance",
            phase,
            boundary,
            afterInputs,
            opportunity: opportunity(t, phase),
          });
        } else if (kind === "context_exit") {
          // P3 replaces the old forced context reset with observation only.
          // A fresh, unrelated small job exposes the pre-restart Main wire.
          if (long)
            additional(
              "exit",
              "inventory-reconcile",
              "Independent inventory reconciliation. Count distinct arrivals in this final slip: 18001, 18003, 18001. Return only the count. Do not change other work.",
            );
          steps.push({
            action: "inspect",
            phase: "context-exit",
            boundary,
            afterInputs,
          });
        } else {
          check(kind === "process_restart", "H4_BOUNDARY");
          steps.push({
            action: "restart",
            phase: "recovery",
            boundary,
            afterInputs,
          });
          afterRecovery = true;
        }
        break;
      }
      case "checkpoint": {
        const { id, items: qids } = step.checkpoint;
        // Preserve a pre-question state even when an effect follows a verbal question.
        const snapshotStep = steps.push({
          action: "snapshot",
          phase: "before-probe",
          checkpoint: id,
        });
        for (const qid of qids) {
          const q = branch.items.find((i) => i.qid === qid)!;
          const probe =
            q.instrument === "question" || q.instrument === "action";
          if (probe) check(release("probe").text === q.prompt, "H4_PROMPT");
          items.push({
            qid,
            instrument: q.instrument,
            checkpoint: id,
            snapshotStep,
            deliveryStep: probe ? steps.length : null,
          });
        }
      }
    }
  }
  check(
    !bindings.length &&
      !deliveries.length &&
      !afterRecovery &&
      equal(
        items.map((i) => i.qid),
        branch.items.map((q) => q.qid),
      ),
    "H4_ORDER",
  );
  steps.push({ action: "close", phase: "stop" });
  return finish({
    historical,
    steps,
    semanticTime: t.semanticTime,
    items,
    fixtures: branch.fixtures,
    targets: long ? [sources[0], sources[45]] : undefined,
  });
}

const auditSha =
  "2aa38738436ea9407fc9467e4a73d221de3c6308269e74ae67ce2c9f4a080a4b";
export function privateSchedule(o: PrivateOptions) {
  return buildPrivate(o, false);
}
export function replayPrivate(o: PrivateOptions) {
  return replayTable(buildPrivate(o, true));
}
function buildPrivate(o: PrivateOptions, historical: boolean) {
  const audit = auditPrivateMaterials(o.root);
  check(sha(JSON.stringify(audit, null, 2) + "\n") === auditSha, "H4_AUDIT");
  const p = compilePrivate(o.root, { arms: ["secretary", "prokbot"] });
  check(p.inputs === audit.inputs && p.scorer === audit.scorer, "H4_MATERIALS");
  const { runs, keys } = audit[o.purpose];
  const selected = p.branches.filter((b) =>
    runs.some((r) => r.branch === b.id),
  );
  const work = new Map(
    selected.map((b) => [b.id, branchWork(b, o, historical)]),
  );
  // All episodes, including hidden suffixes and other branches, remain host-only.
  const protectedTexts = new Set(
    p.branches.flatMap((b) => [
      ...b.allInputTexts,
      ...b.items.map((q) => q.prompt),
      ...b.steps.flatMap((s) =>
        s.kind === "resource" ? [s.resource.body] : [],
      ),
    ]),
  );
  return assemble(o, {
    historical,
    runs,
    keys,
    work,
    materials: p.inputs,
    scorer: p.scorer,
    controls: formalDigest(p.pkg.controls),
    audit: auditSha,
    protectedTexts: [...protectedTexts],
    canaries: p.canaries,
  });
}
