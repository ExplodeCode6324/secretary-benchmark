import fs from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { readJSON, requireThat as check, sha } from "../../../io.ts";
import {
  inspectProkBotResources,
  type FormalSuspend,
  type ProkBotResourceInventory,
} from "../../../prokbot/runtime.ts";
import { SandboxLedger } from "../../v2/sandbox-ledger.ts";
import type { EvidenceRef } from "../../v3/contract.ts";
import { resolveBuild } from "../../v3/native/variant.ts";
import { formalDigest } from "../contract.ts";
import { formalRoot, load } from "../journal.ts";
import type { ExecutionOptions } from "../run.ts";
import type { Selected } from "../schedule/batch.ts";
import type { Frame } from "./session.ts";
import { beforeStep } from "./evidence.ts";

export type Pause = {
  guest: FormalSuspend;
  cursor: number;
  ledger: EvidenceRef;
  returnedVersion: string | null;
  group: string[];
};
export function checkGuest(
  inv: ProkBotResourceInventory,
  guest: FormalSuspend,
  owner: string,
) {
  const project = guest.project;
  check(
    /^[0-9a-f]{32}$/.test(owner) &&
      /^prokv3-[0-9a-f]{18}$/.test(project) &&
      !inv.projectLocks[project] &&
      inv.containers.length === 2 &&
      inv.networks.length === 2 &&
      inv.volumes.length === 3 &&
      inv.containers.every((c) => c.status === "exited" && !c.running) &&
      inv.containers.some(
        (c) =>
          c.name === project + "-host" &&
          c.id === guest.stoppedHost.containerId,
      ) &&
      [...inv.containers, ...inv.networks, ...inv.volumes].every(
        (x) => x.managed && x.project === project && x.ownerToken === owner,
      ),
    "FORMAL_PROK_NOT_STOPPED",
  );
}
// The upstream route (including a loopback fixture) does not select a driver.
// Native boot and resume always connect the Lima guest. Only fixtureProkbot's
// injected test double and a pause before boot have no guest tunnel.
export function stoppedTunnel(
  started: boolean,
  driver: "native" | "simulated",
) {
  return started && driver === "native" ? "STOPPED" : "ABSENT";
}
export function verifyPause(
  selected: Selected,
  root: string,
  simulatedDriver: boolean,
): NonNullable<ExecutionOptions["recover"]> {
  return async ({ cursor, head, refs, checkpoints, frozen }) => {
    const { spec, workload } = selected;
    const domain = spec.bindings.domain;
    check(equal(frozen.spec, spec), "FORMAL_PROK_FREEZE");
    const read = (ref: EvidenceRef) => {
      check(
        ref && "value" in ref.content && refs.some((r) => equal(r, ref)),
        "FORMAL_PROK_PAUSE_REF",
      );
      return JSON.parse(
        load(formalRoot(spec.plan.run), ref.content.value).toString(),
      );
    };
    let evidenceSha256 = formalDigest({ cursor, empty: true });
    const endpoint = refs.at(-1);
    const closed = endpoint?.source === "formal.endpoint-stopped";
    check(closed, "FORMAL_PROK_PAUSE_CAPTURE");
    if (closed) {
      const stopped = read(endpoint);
      check(
        stopped.domain === domain &&
          stopped.listening === false &&
          stopped.active === 0 &&
          stopped.calls.every(
            (c: { complete: boolean; error?: string }) =>
              c.complete && !c.error,
          ) &&
          stopped.tunnel ===
            stoppedTunnel(!!cursor, simulatedDriver ? "simulated" : "native"),
        "FORMAL_PROK_PAUSE_CAPTURE",
      );
    }
    if (!cursor)
      check(
        refs.length === 1 && !checkpoints.length && !fs.existsSync(root),
        "FORMAL_PROK_RECOVERY_REQUIRED",
      );
    else {
      const last = refs.at(-2);
      check(
        last?.source === "prokbot.pause" && last.sequence === cursor + 1,
        "FORMAL_PROK_PAUSE_REQUIRED",
      );
      const witness: Pause = read(last);
      const { guest } = witness;
      check(
        witness.cursor === cursor &&
          guest.delivered === beforeStep(workload, cursor).length &&
          guest.domain === domain &&
          /^[0-9a-f]{64}$/.test(guest.sha256) &&
          guest.stoppedHost.previousPidAlive === false &&
          guest.stoppedHost.pid === 0 &&
          guest.stoppedHost.status === "exited" &&
          witness.ledger.source === "prokbot.ledger" &&
          "value" in witness.ledger.content,
        "FORMAL_PROK_PAUSE_DRIFT",
      );
      const completed = checkpoints.filter((c) => c.dispatch === "COMPLETED");
      check(completed.length === cursor, "FORMAL_PROK_CURSOR");
      const frame: Frame = JSON.parse(
        load(formalRoot(spec.plan.run), completed.at(-1)!.state).toString(),
      );
      const ledger = new SandboxLedger(
        workload.fixtures,
        () => {
          throw Error("FORMAL_PROK_REPLAY");
        },
        undefined,
        domain,
        "resource-pages-v2",
      );
      ledger.restore(read(witness.ledger), witness.ledger.content.value.sha256);
      check(
        frame.session === guest.bot &&
          frame.quiescent &&
          equal(
            frame.host,
            JSON.parse(JSON.stringify(ledger.snapshotState())),
          ) &&
          equal(
            ledger.archive().resources,
            workload.steps
              .slice(0, cursor)
              .flatMap((s) =>
                s.action === "resource" ? [[s.resource.id, s.resource]] : [],
              ),
          ),
        "FORMAL_PROK_EFFECTS",
      );
      const calls = refs
        .filter((r) => r.source === "capture.receipt")
        .flatMap((r) => read(r).assistantToolCalls);
      check(
        frame.host.effects.every(
          (e) =>
            !e.model_performed ||
            calls.filter(
              (c) => c.id === e.toolCallId && c.name === "CallMcpTool",
            ).length === 1,
        ),
        "FORMAL_PROK_EFFECT_CALL",
      );
      if (!simulatedDriver) {
        const { project, owner } = readJSON(root + "/owner.json");
        const { executor, build } = resolveBuild(
          spec.plan.prokbotBuild!.variant,
        );
        check(
          project === guest.project && equal(build, spec.plan.prokbotBuild),
          "FORMAL_PROK_OWNER",
        );
        checkGuest(
          inspectProkBotResources(executor, { project }),
          guest,
          owner,
        );
      }
      evidenceSha256 = sha(JSON.stringify(witness));
    }
    return {
      cursor,
      head: head.digest,
      domain,
      process: "STOPPED",
      effects: "RECONCILED",
      evidenceSha256,
    };
  };
}
