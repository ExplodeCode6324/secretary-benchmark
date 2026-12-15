import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  inventory,
  readJSON,
  repository,
  requireThat as check,
  sha,
} from "../../../io.ts";
import { pgRunning, controlID, type Database } from "../../../postgres.ts";
import { SandboxLedger } from "../../v2/sandbox-ledger.ts";
import { createFormalAdapter, type Frame } from "../../v3/secretary/index.ts";
import { executeFormal, host, type ExecutionOptions } from "../run.ts";
import { formalDigest } from "../contract.ts";
import { formalRoot, load, replay, type verifyFormal } from "../journal.ts";
import { auditCall, evidence } from "../host/audit.ts";
import { pairPolicy } from "../../v3/pair.ts";
import { checkSecretaryPrefix } from "../host/isolation.ts";
import type { WorkStep } from "../schedule/workload.ts";
import { replayNative } from "./native-proof.ts";
import type { FormalWire } from "../transport.ts";
import { startFormalCapture } from "../capture.ts";
import type { Schedule } from "../schedule/batch.ts";
import { version } from "../schedule/workload.ts";
import { bindWorkload } from "../schedule/execute.ts";
import { publish } from "./witness.ts";
import { secretarySettings } from "./settings.ts";
export { secretarySettings };
export { secretaryEvidence } from "./lifecycle.ts";

// capture.close() closes only the endpoint. executeFormal appends PAUSED
// after the callback (including finally) exits. Verify here and on recovery.
function checkPausedPrefix(
  run: string,
  freeze: string,
  steps: WorkStep[],
  closing: boolean,
) {
  const timeline: ReturnType<typeof verifyFormal>["timeline"] = [];
  const root = formalRoot(run);
  const h = replay(root, false, timeline);
  check(
    !h.failure && !h.pending && !h.owners.size && h.frozen.freeze === freeze,
    "FORMAL_SECRETARY_PREFIX",
  );
  const source = {
    ...h,
    timeline,
    load: (ref: Parameters<typeof load>[1]) => load(root, ref),
    json: (ref: Parameters<typeof load>[1]) =>
      JSON.parse(load(root, ref).toString()),
  };
  const { bytes } = evidence(source);
  const wires = h.refs
    .filter((r) => r.source === "capture.receipt")
    .map((receipt) => {
      const w = JSON.parse(bytes(receipt).toString()) as FormalWire;
      check(w.request, "FORMAL_SECRETARY_WIRE");
      return { ...w, receipt, body: JSON.parse(bytes(w.request).toString()) };
    })
    .sort((a, b) => a.seq - b.seq);
  check(wires.length === h.wire.size, "FORMAL_SECRETARY_WIRE");
  wires.forEach((w, i) => auditCall(source, w, i, bytes));
  if (h.frozen.spec.plan.lifecyclePolicy === pairPolicy)
    checkSecretaryPrefix(source, steps, wires, closing);
  if (!h.cursor) return;
  const proof = replayNative(source, wires);
  check(proof.complete, "FORMAL_SECRETARY_PROOF");
}

function recovery(
  root: string,
  schedule: Schedule,
): NonNullable<ExecutionOptions["recover"]> {
  return async ({ frozen, head, cursor, refs }) => {
    const { spec } = frozen,
      { domain } = spec.bindings;
    const { workload } = schedule.select(spec.plan.run);
    const evidence = (source: string) => {
      const ref = refs.findLast((r) => r.source === source);
      check(ref && "value" in ref.content, "FORMAL_SECRETARY_RECOVERY");
      const pin = ref.content.value;
      return {
        pin,
        value: JSON.parse(load(formalRoot(spec.plan.run), pin).toString()),
      };
    };
    checkPausedPrefix(spec.plan.run, frozen.freeze, workload.steps, false);
    if (cursor) {
      const stop = evidence("secretary.stopped");
      const ledger = evidence("secretary.ledger");
      const boot = evidence("secretary.boot");
      const closed = evidence("secretary.termination").value;
      const endpoint = evidence("formal.endpoint-stopped").value;
      const final = evidence("secretary.final-native").value;
      const last = evidence("secretary.snapshot").value;
      check(
        refs.at(-1)?.source === "formal.endpoint-stopped" &&
          endpoint.domain === domain &&
          endpoint.listening === false &&
          endpoint.active === 0 &&
          endpoint.tunnel === "ABSENT" &&
          endpoint.calls.every(
            (c: { complete: boolean; error?: string }) =>
              c.complete && !c.error,
          ) &&
          final.domain === domain &&
          final.generation === closed.generation &&
          final.owner === closed.owner &&
          final.native.session === stop.value.session &&
          final.native.sequence === last.cursor.sequence &&
          final.native.digest === last.cursor.digest &&
          !final.native.active.length &&
          !final.native.unresolved.length &&
          closed.confirmed === true &&
          closed.graceful === true &&
          closed.quarantined === false &&
          closed.owner === boot.value.owner &&
          closed.generation === boot.value.generation &&
          closed.process?.state === "STOPPED" &&
          closed.process.acknowledged === true &&
          closed.process.forced === false &&
          closed.process.group === boot.value.group &&
          Number.isSafeInteger(boot.value.group) &&
          boot.value.group > 1 &&
          closed.tools?.state === "STOPPED" &&
          closed.pg?.state === "STOPPED",
        "FORMAL_SECRETARY_TERMINATION",
      );
      const effects = evidence("secretary.effects");
      check(
        stop.value.generation === boot.value.generation &&
          stop.value.owner === boot.value.owner &&
          stop.value.tree === sha(JSON.stringify(inventory(root))),
        "FORMAL_SECRETARY_TREE",
      );
      const db = readJSON<Database>(path.join(root, "database-private.json"));
      check(
        db.directory === path.join(root, "pg") &&
          !pgRunning(db) &&
          db.systemID === controlID(db) &&
          boot.value.db === sha(String(db.systemID)),
        "FORMAL_SECRETARY_PG",
      );
      for (const id of [boot.value.pid, -boot.value.group]) {
        try {
          process.kill(id, 0);
          throw Error("FORMAL_SECRETARY_PROCESS");
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
        }
      }
      const host = new SandboxLedger(
        workload.fixtures,
        () => {
          throw Error("FORMAL_SECRETARY_REPLAY");
        },
        undefined,
        domain,
        "resource-pages-v2",
      );
      host.restore(ledger.value, ledger.pin.sha256);
      check(
        equal(
          JSON.parse(JSON.stringify(host.snapshotState())),
          effects.value,
        ) &&
          equal(
            ledger.value.resources,
            workload.steps
              .slice(0, cursor)
              .flatMap((s) =>
                s.action === "resource" ? [[s.resource.id, s.resource]] : [],
              ),
          ),
        "FORMAL_SECRETARY_EFFECTS",
      );
    } else check(!fs.existsSync(root), "FORMAL_SECRETARY_REUSE");
    return {
      cursor,
      domain,
      head: head.digest,
      process: "STOPPED",
      effects: "RECONCILED",
      evidenceSha256: formalDigest({ domain, cursor, head, refs }),
    };
  };
}

/** H6 owns prepare and seal. Only H2 opens the upstream connection. */
export async function executeSecretary(
  options: ExecutionOptions,
  mode: "run" | "resume",
  schedule: Schedule,
  signal?: AbortSignal,
) {
  const { spec, workload } = schedule.select(options.id);
  check(
    spec.plan.arm === "secretary" &&
      equal(
        schedule.manifest.conditions.arms.secretary,
        secretarySettings(spec.plan.profile.roles[0].effectiveWindow),
      ),
    "FORMAL_SECRETARY_SETTINGS",
  );
  const root = path.join(
    repository,
    ".local/benchmark/secretary-formal",
    spec.bindings.domain,
  );
  const witness = recovery(root, schedule);
  return executeFormal(
    {
      ...options,
      recover: async (prefix) => {
        const own = await witness(prefix);
        if (!options.recover) return own;
        const external = await options.recover(prefix);
        return { ...external, evidenceSha256: formalDigest([own, external]) };
      },
    },
    mode,
    async (run) => {
      const h = bindWorkload(run, schedule);
      const total = spec.actions.length;
      let a: ReturnType<typeof createFormalAdapter> | undefined;
      const capture = await startFormalCapture({
        run,
        signal,
        position: h.position,
        assertWire: h.assertWire,
        onProgress: (active) => a?.onProgress(active),
        onRequest: (r, s) => a!.onRequest(r, s),
        requestKey: (r) => a!.requestKey(r),
      });
      try {
        const resume = mode === "resume" && run.cursor() > 0;
        a = createFormalAdapter({
          run,
          capture,
          root,
          signal,
          position: h.position,
          fixtures: h.fixtures,
          recordOwnWrite: h.recordOwnWrite,
          recover: resume,
        });
        if (resume) {
          const restored = await a.prepare();
          check(restored.snapshot, "FORMAL_SECRETARY_RESUME");
        }
        const final = {
          ...a,
          stop: async () => {
            await a!.stop();
            publish(run, schedule);
          },
        };
        while (run.cursor() < total && !signal?.aborted && !run.stopping()) {
          await h.step(final, (f: Frame, s) => {
            capture.assertOpen();
            check(f.snapshot, "FORMAL_SECRETARY_SNAPSHOT");
            // The owner API still accepts new inputs after a product block.
            // Stop at the first observed state before the next delivery.
            const state = f.core?.overview?.session?.state;
            if (state === "CAPACITY_BLOCKED" || state === "RECOVERY_BLOCKED") {
              check(
                f.snapshot.identity.state === state,
                "FORMAL_SECRETARY_STATE",
              );
              run.record(
                {
                  ...h.position(),
                  source: "secretary.block",
                  kind: "host",
                  sourceVersion: version,
                },
                {
                  state,
                  delivery: f.received?.id ?? null,
                  watermark: f.watermark,
                  evidence: f.evidence,
                },
              );
              throw Error("FORMAL_SECRETARY_" + state);
            }
            if (s.action === "deliver")
              check(equal(f.received, s.delivery), "FORMAL_SECRETARY_INPUT");
          });
        }
        return { cursor: run.cursor(), total, paused: run.cursor() < total };
      } catch (error) {
        // An action failure is terminal in H2. A requested pause must leave
        // every still-unsent observation available for the same domain.
        if (!(
          error instanceof Error && error.message === "FORMAL_STOP_REQUESTED"
        )) {
          try {
            publish(run, schedule, true);
          } catch (e) {
            throw new AggregateError([error, e], "FORMAL_SECRETARY_EVIDENCE");
          }
        }
        throw error;
      } finally {
        try {
          await a?.stop();
        } finally {
          await capture.close();
        }
        if (
          run.cursor() < total &&
          !host(run).h.failure &&
          (run.cursor() || spec.plan.lifecyclePolicy === pairPolicy)
        )
          checkPausedPrefix(
            spec.plan.run,
            run.frozen.freeze,
            workload.steps,
            true,
          );
      }
    },
  );
}
