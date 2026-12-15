import http from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { noLinks, requireThat } from "../../io.ts";
import { isolatedLima, reverseBroker } from "../../operator/prok-tunnel.ts";
import type { ProkBotExecutorConfig } from "../../prokbot/guest.ts";
import type { Capture } from "../v3/runtime/capture.ts";
import { pairPolicy } from "../v3/pair.ts";
import { closePolicy } from "./secretary/capture-proof.ts";
import { isJudge } from "./contract.ts";
import { host, failure } from "./run.ts";
import {
  forwardWork,
  wireRecord,
  type FormalCaptureOptions,
  type FormalWire,
} from "./transport.ts";

// The target receives a temporary loopback capability for this domain. It never
// receives an upstream address, account, test key or host-side run manifest.
export async function startFormalCapture(options: FormalCaptureOptions) {
  const { run, signal } = options;
  const service = host(run);
  requireThat(!isJudge(run.spec), "FORMAL_CHANNEL");
  service.verify();
  signal?.throwIfAborted();
  const token = randomBytes(32).toString("hex"),
    session = randomUUID();
  const controller = new AbortController();
  const records: FormalWire[] = [];
  const active = new Set<Promise<void>>();
  const first = service.h.refs.length;
  let sequence = service.h.refs.filter(
    (r) => r.source === "capture.receipt",
  ).length;
  let closing: Promise<void> | undefined,
    failed = false;
  let tunnel: Awaited<ReturnType<typeof reverseBroker>> | undefined;
  let opening: ReturnType<typeof reverseBroker> | undefined;
  const release = run.own("formal-endpoint");
  const open = () =>
    requireThat(
      !failed && !closing && !service.h.failure && !signal?.aborted,
      "FORMAL_CAPTURE_CLOSED",
    );
  async function answer(req: http.IncomingMessage, res: http.ServerResponse) {
    if (
      req.method !== "POST" ||
      !["/v1/chat/completions", "/chat/completions"].includes(req.url ?? "") ||
      req.headersDistinct.authorization?.length !== 1 ||
      req.headers.authorization !== "Bearer " + token
    ) {
      res.writeHead(403).end();
      return;
    }
    if (closing || signal?.aborted || failed || service.h.failure) {
      res.writeHead(503).end();
      return;
    }
    const record = wireRecord(run, ++sequence);
    records.push(record);
    const disconnect = new AbortController();
    res.once("close", () => disconnect.abort());
    const scope = AbortSignal.any([
      controller.signal,
      disconnect.signal,
      ...(signal ? [signal] : []),
    ]);
    try {
      const pos = options.position(),
        action = run.spec.actions[run.cursor()];
      requireThat(
        action &&
          pos.phase === action.phase &&
          pos.sequence === action.sequence &&
          service.h.pending === action.key,
        "FORMAL_WIRE_SCOPE",
      );
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      requireThat(
        req.complete && service.h.pending === action.key,
        "FORMAL_REQUEST_INCOMPLETE",
      );
      open();
      const reply = await forwardWork({
        ...options,
        record,
        raw: Buffer.concat(chunks),
        capability: token,
        signal: scope,
        session: String(req.headers["x-opencode-session"] ?? session),
        userAgent: req.headers["user-agent"] ?? "secretary-formal/1",
      });
      // Release bytes and tool effects only after validating every SSE frame
      // and durably closing the upstream reservation.
      open();
      scope.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        res.once("close", () =>
          res.writableFinished
            ? resolve()
            : reject(Error("FORMAL_TARGET_DISCONNECTED")),
        );
        res.once("error", reject);
        res.writeHead(200, {
          "content-type": reply.mediaType,
          "cache-control": "no-store",
        });
        res.end(reply.raw, resolve);
      });
    } catch (error) {
      failed = true;
      record.error ??= failure(error).reason;
      record.complete = false;
      service.fail(error);
      if (!res.headersSent && !res.destroyed)
        res
          .writeHead(409, { "content-type": "application/json" })
          .end(JSON.stringify({ error: { message: record.error } }));
      else res.destroy();
    }
  }
  const server = http.createServer((req, res) => {
    const job = answer(req, res).catch(() => {
      failed = true;
      res.destroy();
    });
    active.add(job);
    void job.finally(() => active.delete(job));
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
  } catch (error) {
    release();
    throw error;
  }
  const port = (server.address() as { port: number }).port;
  const baseUrl = "http://127.0.0.1:" + port + "/v1";
  const abort = () => void close().catch(() => {});
  const close = () =>
    (closing ??= (async () => {
      signal?.removeEventListener("abort", abort);
      controller.abort();
      const stopped = new Promise<void>((resolve) =>
        server.close(() => resolve()),
      );
      server.closeAllConnections();
      await stopped;
      await Promise.all(active);
      if (opening) await opening.catch(() => {});
      await tunnel?.close();
      requireThat(
        !server.listening && !tunnel?.alive(),
        "FORMAL_STOP_UNCONFIRMED",
      );
      // The endpoint can outlive the last action or close during an error.
      // Seal what actually stopped, even when the target is quarantined.
      const action =
        run.spec.actions[Math.min(run.cursor(), run.spec.actions.length - 1)];
      const { plan } = run.spec;
      run.record(
        {
          phase: action.phase,
          sequence: action.sequence,
          source: "formal.endpoint-stopped",
          sourceVersion: "formal-v1",
          kind: "host",
        },
        {
          domain: run.spec.bindings.domain,
          epoch: service.h.starts,
          ...(plan.arm === "secretary" && plan.lifecyclePolicy === pairPolicy
            ? {
                secretaryPolicy: closePolicy(
                  service.h.frozen,
                  service.h.starts,
                  service.h.refs.slice(first),
                  run.json,
                  baseUrl,
                  !service.h.cursor &&
                    !service.h.checkpoints.length &&
                    !service.h.failure &&
                    !records.length &&
                    service.h.owners.size === 1,
                ),
              }
            : {}),
          listening: server.listening,
          active: active.size,
          tunnel: tunnel ? (tunnel.alive() ? "ACTIVE" : "STOPPED") : "ABSENT",
          calls: records.map(({ id, complete, error }) => ({
            id,
            complete,
            error,
          })),
        },
      );
      release();
    })());
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) {
    await close();
    signal.throwIfAborted();
  }
  return {
    baseUrl,
    port,
    token,
    endpoint: baseUrl + "/chat/completions",
    close,
    assertOpen: open,
    capturesSince: (seq: number) =>
      structuredClone(records.filter((r) => r.seq > seq)),
    state: () =>
      structuredClone({
        inFlight: active.size,
        completed: records.filter((r) => r.complete).length,
        servedModel: records.findLast((r) => r.complete)?.servedModel,
        failures: records.filter((r) => r.error),
        captures: records,
      }),
    async connectGuest(executor: ProkBotExecutorConfig) {
      open();
      requireThat(
        run.spec.plan.arm === "prokbot" &&
          !opening &&
          executor.mode === "lima" &&
          executor.limaHome &&
          /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(executor.limaInstance ?? ""),
        "FORMAL_LIMA",
      );
      noLinks(executor.limaHome);
      const vm = isolatedLima(executor);
      noLinks(vm.sshConfig);
      opening = reverseBroker(vm, port, controller.signal, true);
      tunnel = await opening;
      controller.signal.throwIfAborted();
      return {
        externalBrokerCapability: token,
        externalBrokerUrl: "http://127.0.0.1:" + tunnel.guestPort + "/v1",
        alive: tunnel.alive,
      };
    },
  } satisfies Capture;
}
export type FormalCapture = Awaited<ReturnType<typeof startFormalCapture>>;
