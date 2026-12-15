import { nativeCollector } from "../../formal/secretary/native-collect.ts";
import { setTimeout as delay } from "node:timers/promises";
import { pairPolicy } from "../pair.ts";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  deploymentGuard,
  inventory,
  mkdir,
  read,
  readJSON,
  repository,
  requireThat,
  sha,
  writeJSON,
} from "../../../io.ts";
import * as pg from "../../../postgres.ts";
import type { Fixture, VisibleResource } from "../../v2/contract.ts";
import {
  SandboxLedger,
  startSandboxToolServer,
  UNIFORM_SANDBOX_TOOLS,
  CONTROLLED_RESOURCE_TOOL,
  PAGED_RESOURCE_TOOL_V2,
  type SandboxToolServer,
} from "../../v2/sandbox-ledger.ts";
import {
  assertObservation,
  type Adapter,
  type Cursor,
  type Observation,
  type Plan,
  type Delivery,
  type EvidenceRef,
  type Opportunity,
} from "../contract.ts";
import { secretaryBudgetEnv } from "../config.ts";
import { verifySources } from "../source.ts";
import { mapRoute, type RouteReceipt } from "../grading/routes.ts";
import type { LifecycleFrame } from "../lifecycle/types.ts";
import type {
  Run,
  Capture,
  Position,
  WireCapture,
  ScriptRequest,
} from "../runtime/index.ts";
import type { Context } from "../../../../../../sut/secretary-v3/src/pi_secretary/src/contracts.ts";
import type { CoreEndpoint } from "../../../../../../sut/secretary-v3/src/pi_secretary/src/api-v1.ts";
import { launch, portNumber } from "./sandbox.ts";
import { blockProbe } from "./block-probe.ts";
import { closedTraffic, stableTraffic } from "./block-boundary.ts";
import { eligibility, awaitRetry, verifyRetry } from "./opportunity.ts";
import type { First, Retry } from "./native.ts";
import { RetryTiming } from "./retry-timing.ts";
import { watchProgress } from "./progress.ts";
import { closeWorker, stopDomain } from "./shutdown.ts";
import { host, type FormalRun } from "../../formal/run.ts";
import type { FormalCapture } from "../../formal/capture.ts";
import {
  authorizeCall,
  checkSettings,
  linkRequests,
  type Readback,
} from "./budget.ts";
import {
  observeCore,
  progressCursor,
  requestMemory,
  ownerGet,
  Unavailable,
  type Snapshot,
  type SourceRequest,
} from "./observer.ts";
import { sourceEvidence, taskEvidence, worldEvidence } from "./evidence.ts";
export { secretaryProfile } from "./budget.ts";
export type Options = {
  root: string;
  run: Run;
  capture: Capture;
  position: () => Position;
  signal?: AbortSignal;
  fixtures?: Fixture[];
  pageSize?: number;
  recordOwnWrite?: ConstructorParameters<typeof SandboxLedger>[1];
  /** Resume a stopped private domain only after R has verified the same run. */
  recover?: boolean;
};
type LedgerSnapshot = ReturnType<SandboxLedger["snapshotState"]>;
export type Frame = Observation &
  LifecycleFrame &
  LedgerSnapshot & {
    status: "OBSERVED" | "UNRESOLVED";
    issues: string[];
    receipt?: RouteReceipt;
    received?: Delivery;
    messages: Snapshot["messages"];
    budget: Readback[];
    assembly?: {
      id: string;
      context: string;
      budget: Context["request_budget"];
    }[];
    world?: Snapshot["world"];
    tasks?: Snapshot["tasks"];
    taskModes?: ReturnType<typeof taskEvidence>;
    admissions?: ReturnType<typeof worldEvidence>;
    snapshot?: Snapshot;
    generation: number;
  };
type Saved = {
  session: string;
  owner: string;
  generation: number;
  inputs: SourceRequest[];
  spent: string[];
  tree: string;
  last: number;
};
export function createAdapter(o: Options) {
  return adapter(o);
}

/** Separate from the v3 script entry. Requires a live H2 host lease. */
export function createFormalAdapter(
  o: Options & { run: FormalRun; capture: FormalCapture },
) {
  host(o.run).verify();
  requireThat(o.run.frozen.plan.transport === "live", "FORMAL_LIVE_PLAN");
  return adapter(
    o,
    o.run.spec.route.kind === "go" ? "WITHIN_PROVIDER" : "WITHIN_FIXTURE",
    o.run.spec.purpose === "window",
    o.run.spec.bindings.domain,
  );
}
function adapter(
  o: Options,
  formal?: "WITHIN_PROVIDER" | "WITHIN_FIXTURE",
  windowProbe = false,
  pageDomain?: string,
) {
  const { root, run, capture } = o;
  deploymentGuard(repository, root);
  const { plan, freeze } = run.frozen;
  const h2 = formal ? host(run as FormalRun) : undefined;
  const nativeStore = h2 ? nativeCollector(h2.run, root) : undefined;
  const idleMs = h2?.run.spec.idleMs ?? 150_000;
  let progress: ReturnType<typeof watchProgress> | undefined;
  if (!formal) requireThat(plan.transport === "scripted", "S_SCRIPTED_DOMAIN");
  const signal = o.signal ?? new AbortController().signal;
  requireThat(
    plan.arm === "secretary" &&
      !process.env.BENCHMARK_DISABLE_TARGET &&
      capture.baseUrl === "http://127.0.0.1:" + capture.port + "/v1" &&
      capture.endpoint === capture.baseUrl + "/chat/completions" &&
      !plan.reset.maxCount,
    "S_SCRIPTED_DOMAIN",
  );
  const env = secretaryBudgetEnv(plan.profile);
  if (o.pageSize !== undefined)
    requireThat(
      Number.isInteger(o.pageSize) && o.pageSize >= 1 && o.pageSize <= 20,
      "S_PAGE_SIZE",
    );
  const dir = path.join(root, "home");
  const dbFile = path.join(root, "database-private.json");
  const forbidden = path.join(root, "canary");
  const enabled = (name: string) => plan.tools.includes(name);
  const tools = [
    ...UNIFORM_SANDBOX_TOOLS,
    pageDomain ? PAGED_RESOURCE_TOOL_V2 : CONTROLLED_RESOURCE_TOOL,
  ].filter((t) => enabled(t.name));
  requireThat(tools.length === plan.tools.length, "S_TOOL_SET");
  // Keep exact bridge results, including reads, rejections and timeout-after-
  // write. A final snapshot alone cannot identify calls without mutations.
  class ObservedLedger extends SandboxLedger {
    override execute(tool: string, args: unknown, toolCallId: string) {
      const result = super.execute(tool, args, toolCallId);
      if (formal) record("tool", { tool, args, toolCallId, result }, "host");
      return result;
    }
  }
  const ledger = new ObservedLedger(
    structuredClone(o.fixtures ?? []),
    o.recordOwnWrite ?? (() => {}),
    {
      sandbox_mail: enabled("sandbox_mail"),
      sandbox_task_registry: enabled("sandbox_task_registry"),
    },
    pageDomain,
    pageDomain ? "resource-pages-v2" : undefined,
  );
  const inputs: SourceRequest[] = [];
  const spent = new Set<string>();
  let child: ReturnType<typeof launch> | undefined;
  let db: pg.Database | undefined, bridge: SandboxToolServer | undefined;
  let release: (() => void) | undefined;
  let endpoint: CoreEndpoint | undefined;
  let cursor: Cursor | undefined,
    session: string | undefined,
    owner: string | undefined;
  let generation = 0,
    last = 0,
    stopped = false,
    active = false,
    prepared = false;
  let budget: Readback[] = [];
  const previous: WireCapture[] = [];
  const now = () => new Date().toISOString();
  const watermark = (): Observation["watermark"] =>
    cursor
      ? { value: cursor }
      : { reason: "UNOBSERVED", detail: "No stable GET boundary" };
  function record(
    source: string,
    value: unknown,
    kind: "runtime" | "diagnostic" | "delivery" | "host" = "runtime",
  ) {
    return run.record(
      {
        ...o.position(),
        kind,
        source: "secretary." + source,
        sourceVersion: "core-v4",
        watermark: watermark(),
        ...(session ? { session: { value: session } } : {}),
      },
      value,
    );
  }
  const projections = new Map<
    number,
    {
      read?: Awaited<ReturnType<typeof requestMemory>>;
      ref: ReturnType<typeof record>;
    }
  >();
  let retrying: First | undefined;
  let commandStart = 0;
  async function work(
    command: "advance" | "deliver" | "retry",
    data: unknown = {},
    timing?: RetryTiming,
  ) {
    const target = child,
      e = endpoint;
    requireThat(target && e && cursor && !progress, "S_NOT_READY");
    // A retry cannot gain time from unrelated transactions. Its model
    // streams have independent H2 idle guards in addition to this clock.
    const boundary = cursor;
    commandStart = Math.max(last, ...projections.keys());
    timing?.begin("monitor");
    const watch = watchProgress(idleMs, boundary, (s) =>
      formal && plan.lifecyclePolicy === pairPolicy
        ? Promise.resolve(boundary)
        : progressCursor(ownerGet(e, s), e.data_domain_id, e.instance_id),
    );
    progress = watch;
    let failed = true;
    try {
      const value = await target.call(command, data, watch.signal, timing);
      failed = false;
      return value;
    } finally {
      progress = undefined;
      const activity = watch.finish();
      timing?.end("monitor", failed);
      if (formal) record("wait", { command, generation, ...activity });
    }
  }
  async function onRequest(r: ScriptRequest, observing: AbortSignal) {
    if (!formal) progress?.wire();
    if (!formal && r.role !== "main") return;
    requireThat(
      r.arm === "secretary" &&
        endpoint &&
        session &&
        cursor &&
        !stopped &&
        !projections.has(r.seq),
      "S_REQUEST_OBSERVER",
    );
    const hash = sha(JSON.stringify(r.body));
    try {
      const read = await requestMemory(
        ownerGet(endpoint, AbortSignal.any([signal, observing])),
        {
          owner: endpoint.data_domain_id,
          instance: endpoint.instance_id,
          previous: cursor,
          session,
          requests: [],
          pageSize: o.pageSize,
        },
        hash,
        r.role === "helper" ? "unknown" : r.role,
      );
      const ref = run.record(
        {
          ...o.position(),
          kind: "diagnostic",
          source:
            r.role === "main"
              ? "secretary.request-memory"
              : "secretary.request-budget",
          sourceVersion: "core-v4",
          session: { value: session },
          watermark: { value: read.cursor },
          ...(read.call ? { call: { value: read.call.id } } : {}),
        },
        { seq: r.seq, ...read },
      );
      projections.set(r.seq, { read, ref });
      if (formal) {
        authorizeCall(plan.profile, read.call, r);
        const names = r.tools.map((t) => t.name);
        if (r.role === "main")
          requireThat(
            plan.tools.every((t) => names.filter((n) => n === t).length === 1),
            "FORMAL_SECRETARY_TOOLS",
          );
        else
          requireThat(
            !names.some((n) =>
              /^(world|diagnostic|memory|sandbox|admin|scope_import)/i.test(n),
            ),
            "FORMAL_SECRETARY_EXPOSURE",
          );
      }
    } catch (e) {
      if (!(e instanceof Unavailable)) throw e;
      const ref = record(
        "request-memory-missing",
        { seq: r.seq, hash, reason: e.message },
        "diagnostic",
      );
      projections.set(r.seq, { ref });
      if (formal) throw Error("FORMAL_SECRETARY_DIAGNOSTICS");
    }
  }
  let startup:
    | Readonly<{
        generation: number;
        owner: string;
        instance: string;
        pid: number;
        group: number | undefined;
        timer: boolean | null;
      }>
    | undefined;
  async function boot() {
    requireThat(db && bridge, "S_NEED_PG");
    const sources = verifySources();
    const port = await portNumber();
    const prior = endpoint;
    if (nativeStore)
      record(
        "native-initial",
        nativeStore.initial(generation + 1),
        "diagnostic",
      );
    child = launch(
      dir,
      ++generation,
      port,
      [db.port, capture.port, bridge.port],
      signal,
    );
    const ack = await child.call(
      "start",
      {
        port,
        control: read(path.join(dir, "control")).toString(),
        denied: forbidden,
        deniedPort: await portNumber(),
        profile: plan.profile,
        env,
        dsn: pg.coreDSN(db),
        endpoint: capture.baseUrl,
        token: capture.token,
        tools,
        bridge: { baseUrl: bridge.baseUrl, token: bridge.token },
      },
      AbortSignal.timeout(idleMs),
    );
    const e = ack.endpoint as CoreEndpoint;
    requireThat(
      ack.containment &&
        e.api_version === "1" &&
        e.url === "http://127.0.0.1:" + port &&
        e.token &&
        (!owner || e.data_domain_id === owner) &&
        (!prior ||
          (prior.pid !== e.pid &&
            prior.instance_id !== e.instance_id &&
            prior.token !== e.token)),
      "S_BOOT_IDENTITY",
    );
    // Confirm the genuine loopback service denies non-owner diagnostics.
    const denied = await fetch(e.url + "/api/v1/diagnostics/overview", {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    await denied.arrayBuffer();
    requireThat(denied.status === 401, "S_OWNER_GATE");
    endpoint = e;
    owner = e.data_domain_id;
    budget = ack.budgets;
    startup = Object.freeze({
      generation,
      owner,
      instance: e.instance_id,
      pid: e.pid,
      group: child.pid,
      timer: typeof ack.timer === "boolean" ? ack.timer : null,
    });
    record("boot", {
      sources,
      generation,
      owner,
      instance: e.instance_id,
      pid: e.pid,
      ...(formal ? { group: child.pid, timer: startup.timer } : {}),
      budget,
      containment: ack.containment,
      unauthenticated: denied.status,
      tools: tools.map((t) => t.name),
      db: sha(String(db.systemID)),
    });
  }
  function context() {
    requireThat(owner && session && cursor && endpoint, "S_NATIVE_IDENTITY");
    return {
      owner,
      session,
      generation,
      cursor,
      instance: endpoint.instance_id,
    };
  }
  // Read failures may invalidate a witness, never skip stop. Keep the
  // original H2 error and retain only a digest of secondary private errors.
  async function beforeStop(restart: boolean) {
    if (!nativeStore) return;
    try {
      const c = context();
      requireThat(prepared && child && !child.interrupted, "S_NATIVE_WORKER");
      const { native, inventory } = await child.call(
        "blocked",
        { inventory: true },
        AbortSignal.timeout(15000),
      );
      requireThat(
        native.epoch === generation &&
          native.session === session &&
          native.sequence === cursor!.sequence &&
          native.digest === cursor!.digest,
        "S_NATIVE_WATERMARK",
      );
      record(
        "native-store",
        { ...nativeStore.before(c), inventory },
        "diagnostic",
      );
      record(
        restart ? "restart-native" : "final-native",
        { generation, owner, domain: pageDomain, native },
        "diagnostic",
      );
      if (!h2!.h.failure && (native.active.length || native.unresolved.length))
        throw Error("S_NATIVE_UNKNOWN");
    } catch (error) {
      return error ?? Error("S_NATIVE_READ");
    }
  }
  function nativeError(error: unknown, stage: "capture" | "closed") {
    record(
      "native-error",
      { generation, stage, digest: sha(String(error)) },
      "diagnostic",
    );
    if (!h2!.h.failure)
      h2!.fail(Error("FORMAL_SECRETARY_NATIVE_PROOF", { cause: error }));
  }
  function afterStop() {
    if (!nativeStore) return;
    try {
      const closed = nativeStore.after(context());
      record("native-closed", closed, "diagnostic");
    } catch (error) {
      const first = !h2!.h.failure;
      nativeError(error, "closed");
      if (first) throw Error("FORMAL_SECRETARY_NATIVE_PROOF", { cause: error });
    }
  }
  async function shutdown() {
    const error = await beforeStop(true);
    const result = await closeWorker(child);
    if (formal) record("restart-stop", { owner, generation, ...result });
    // A failed group close must not discard the earlier capture failure.
    if (error) nativeError(error, "capture");
    if (result.state === "STOPPED") {
      child = undefined;
      afterStop();
    }
    if (error) throw Error("FORMAL_SECRETARY_NATIVE_PROOF", { cause: error });
    requireThat(
      result.state === "STOPPED" && result.graceful,
      "S_RESTART_UNCONFIRMED",
    );
  }
  let cleanup: Promise<void> | undefined;
  function stop() {
    return (cleanup ??= finishStop());
  }
  async function finishStop() {
    stopped = true;
    const captureError = release ? await beforeStop(false) : undefined;
    const tools = bridge,
      database = db;
    const report = await stopDomain(
      child,
      tools ? () => tools.close() : undefined,
      database?.systemID
        ? async () => {
            await pg.stopDatabase(database);
            requireThat(
              !pg.pgRunning(database) &&
                pg.controlID(database) === database.systemID,
              "S_PG_NOT_STOPPED",
            );
          }
        : undefined,
    );
    const quarantined = !!h2?.h.failure || !!captureError;
    if (formal && release)
      record("termination", { owner, generation, quarantined, ...report });
    if (captureError) nativeError(captureError, "capture");
    requireThat(report.confirmed, "S_STOP_UNCONFIRMED");
    if (!release) return;
    try {
      afterStop();
      if (!report.graceful && !quarantined) throw Error("S_STOP_NOT_GRACEFUL");
      // Never mint a PAUSED / resume witness for a failed run.
      if (formal && quarantined && prepared && owner && session && cursor && db)
        record("final-ledger", ledger.archive(), "host");
      if (!quarantined && prepared && owner && session && cursor && db) {
        const saved: Saved = {
          owner,
          session,
          generation,
          inputs,
          spent: [...spent],
          last,
          tree: sha(JSON.stringify(inventory(root))),
        };
        if (formal) record("ledger", ledger.archive(), "host");
        record("stopped", saved);
      }
    } finally {
      release();
      release = undefined;
    }
  }
  async function start() {
    requireThat(!release && !stopped, "S_ALREADY_OPEN");
    for (let d = root; d !== repository; d = path.dirname(d)) {
      requireThat(
        !fs.existsSync(path.join(d, "frozen.json")),
        "S_EVIDENCE_OVERLAP",
      );
      if (fs.existsSync(d))
        requireThat(fs.realpathSync(d) === d, "S_PATH_ALIAS");
    }
    release = run.own("secretary-domain");
    if (!o.recover) {
      requireThat(
        !run.refs.some((r) => r.source === "secretary.boot"),
        "S_FRESH_RUN_REQUIRED",
      );
      mkdir(path.dirname(root));
      fs.mkdirSync(root, { mode: 0o700 });
      mkdir(dir);
      for (const file of [forbidden, path.join(dir, "control")])
        fs.writeFileSync(file, randomUUID(), { flag: "wx", mode: 0o600 });
      db = await pg.newDatabase(path.join(root, "pg"));
      pg.initializeDatabase(db);
      pg.startDatabase(db);
      await pg.createDatabase(db);
      writeJSON(dbFile, db);
    } else {
      const refs = run.refs;
      const saved = refs.findLast((r) => r.source === "secretary.stopped");
      requireThat(
        saved &&
          "value" in saved.content &&
          "value" in saved.watermark &&
          refs.findLast((r) => r.source.startsWith("secretary.")) === saved,
        "S_RECOVERY_MISSING",
      );
      const state = run.json(saved.content.value) as Saved;
      requireThat(
        state.tree === sha(JSON.stringify(inventory(root))),
        "S_RECOVERY_DRIFT",
      );
      cursor = saved.watermark.value;
      ({ session, owner, generation, last } = state);
      for (const phase of state.spent) spent.add(phase);
      for (const input of state.inputs) {
        inputs.push(input);
        if (!formal) ledger.onInputDelivered(input.source, input.sequence);
      }
      if (formal) {
        const ref = refs.findLast((r) => r.source === "secretary.ledger");
        requireThat(ref && "value" in ref.content, "S_RECOVERY_LEDGER");
        ledger.restore(run.json(ref.content.value), ref.content.value.sha256);
      }
      for (const ref of refs)
        if (ref.source === "capture.receipt" && "value" in ref.content) {
          const w = run.json(ref.content.value) as WireCapture;
          requireThat(
            w.request && "value" in w.request.content && w.complete,
            "S_RECOVERY_WIRE",
          );
          w.body = run.json(w.request.content.value) as WireCapture["body"];
          w.receipt = ref;
          requireThat(
            formal || !w.assistantToolCalls.some((t) => enabled(t.name)),
            "S_LEDGER_RECOVERY_UNAVAILABLE",
          );
          previous.push(w);
        }
      const recovered = readJSON<pg.Database>(dbFile);
      requireThat(
        recovered.directory === path.join(root, "pg") &&
          recovered.systemID &&
          !pg.pgRunning(recovered),
        "S_RECOVERY_PG",
      );
      db = recovered;
      pg.startDatabase(db);
    }
    await pg.verifyDatabase(db);
    bridge = await startSandboxToolServer(ledger);
    await boot();
  }
  async function observe(
    extra: Pick<LifecycleFrame, "transitions" | "advance"> = {},
    delivered?: SourceRequest,
  ): Promise<Frame> {
    requireThat(endpoint && child && !stopped, "S_NOT_READY");
    const { phase, sequence } = o.position();
    const { schema, arm, run: runId, sample, repeat } = plan;
    const host = ledger.snapshotState();
    const base = {
      phase,
      sequence,
      schema,
      arm,
      run: runId,
      sample,
      repeat,
      freeze,
      generation,
      budget,
      ...host,
      ...extra,
    };
    const evidence = [record("effects", host, "host")];
    let snapshot: Snapshot;
    try {
      snapshot = await observeCore(ownerGet(endpoint, signal), {
        previous: cursor,
        owner: endpoint.data_domain_id,
        instance: endpoint.instance_id,
        session,
        requests: inputs,
        pageSize: o.pageSize,
      });
    } catch (e) {
      if (!(e instanceof Unavailable)) throw e;
      evidence.push(record("unresolved", { reason: e.message }, "diagnostic"));
      return {
        ...base,
        at: now(),
        status: "UNRESOLVED",
        issues: [e.message],
        watermark: { reason: "UNAVAILABLE", detail: e.message },
        evidence,
        messages: [],
      };
    }
    cursor = snapshot.cursor;
    session = snapshot.identity.session_id;
    const pending = [...previous, ...capture.capturesSince(0)];
    const cut = pending.findIndex((w) => !w.receipt);
    const all = cut < 0 ? pending : pending.slice(0, cut);
    const wire = all.filter((w) => w.seq > last);
    for (const w of wire)
      if (w.request && "value" in w.request.content) {
        const raw = run.load(w.request.content.value);
        requireThat(
          JSON.stringify(JSON.parse(raw.toString())) === JSON.stringify(w.body),
          "S_WIRE_REPARSE",
        );
      }
    evidence.push(record("snapshot", snapshot, "diagnostic"));
    checkSettings(plan.profile, budget, snapshot.core.overview);
    const { links, missing } = linkRequests(
      plan.profile,
      snapshot.core.calls,
      all,
      formal,
    );
    const facts = sourceEvidence(snapshot, inputs, all, links);
    const taskModes = taskEvidence(snapshot, plan, all, links);
    const admissions = worldEvidence(snapshot, all);
    if (cut >= 0) missing.push("WIRE_PENDING");
    for (const e of host.effects.filter((e) => e.model_performed)) {
      if (
        !e.toolCallId ||
        all
          .flatMap((w) => w.assistantToolCalls)
          .filter((t) => t.id === e.toolCallId && t.name === e.tool).length !==
          1
      )
        missing.push("UNBOUND_HOST_EFFECT:" + e.id);
    }
    const issues = [...snapshot.issues, ...missing];
    const requestMemory = wire
      .filter((w) => w.role === "main")
      .flatMap((w) => {
        const observed = projections.get(w.seq);
        if (observed) evidence.push(observed.ref);
        const read = observed?.read;
        const id = links.find((l) => l.seq === w.seq)?.callId;
        const call = snapshot.core.calls.find((c) => c.id === id);
        if (
          !read?.call ||
          !call ||
          !read.memory.length ||
          read.call.id !== call.id ||
          read.digest !== w.jsonSha256 ||
          read.call.state !== "IN_FLIGHT" ||
          read.call.purpose !== "MAIN" ||
          read.memory.some(
            (page) =>
              page.consciousness_revision !==
              read.memory[0].consciousness_revision,
          ) ||
          (read.call.projected_consciousness_revision == null
            ? read.memory.some((page) =>
                page.targets.some((t) => t.projected),
              ) ||
              read.call.request_evidence.semantic?.blocks.some(
                (b) => b.kind === "working_memory",
              )
            : read.call.projected_consciousness_revision !==
              read.memory[0].consciousness_revision) ||
          read.call.projected_consciousness_revision !==
            call.projected_consciousness_revision
        ) {
          issues.push("UNOBSERVED:request-memory:" + w.seq);
          return [];
        }
        const { sequence, digest } = read.cursor;
        const ancestor =
          sequence === snapshot.cursor.sequence
            ? snapshot.cursor.token
            : snapshot.transactions.find(
                (tx) => tx.cursor === read.cursor.token,
              )?.cursor;
        requireThat(
          ancestor === read.cursor.token &&
            digest === read.memory[0].watermark.journal_digest,
          "S_PROJECTION_ANCESTRY",
        );
        issues.push(...read.issues);
        return [{ seq: w.seq, pages: read.memory }];
      });
    const core = {
      ...snapshot.core,
      requestMemory,
      links: links.map(({ seq, callId }) => ({ seq, callId })),
    };
    const newCalls = new Set(
      links.filter((l) => l.seq > last).map((l) => l.callId),
    );
    // Context.request_budget is the immutable assembly estimate. v4 exposes
    // the estimate after Pi serialization, which can differ from assembly.
    let assembly: Frame["assembly"];
    if (formal && plan.lifecyclePolicy === pairPolicy && newCalls.size) {
      assembly = (await child.call(
        "assembly",
        { ...cursor, ids: [...newCalls] },
        AbortSignal.timeout(idleMs),
      )) as NonNullable<Frame["assembly"]>;
      requireThat(
        assembly.length === newCalls.size &&
          [...newCalls].every((id) => {
            const rows = assembly!.filter((a) => a.id === id);
            const call = core.calls.find((c) => c.id === id);
            const b = rows[0]?.budget;
            return (
              rows.length === 1 &&
              b &&
              call?.budget &&
              rows[0].context === call.context_id &&
              b.role === call.role &&
              b.effective_context_window ===
                call.budget.effective_context_window &&
              b.tool_reserve_tokens === call.budget.tool_reserve_tokens &&
              b.effective_output_tokens ===
                call.budget.effective_output_tokens &&
              b.estimated_tokens > 0 &&
              b.estimated_tokens <= b.usable_input_tokens
            );
          }),
        "S_ASSEMBLY",
      );
      evidence.push(record("assembly", assembly, "diagnostic"));
    }
    const messages = snapshot.messages.filter(
      (m) => m.role === "assistant" && m.call_id && newCalls.has(m.call_id),
    );
    let receipt: RouteReceipt | undefined;
    if (delivered) {
      const w = wire.find((w) => w.role === "main");
      const id = links.find((l) => l.seq === w?.seq)?.callId;
      const call = core.calls.find((c) => c.id === id);
      if (
        w &&
        call?.sources.input_ids.includes(delivered.inputId) &&
        Array.isArray(w.body.messages) &&
        w.body.messages.some(
          (m) =>
            m.role === "user" &&
            JSON.stringify(m.content).includes(
              JSON.stringify(delivered.text).slice(1, -1),
            ),
        )
      ) {
        receipt = {
          id: delivered.source,
          sequence: delivered.sequence,
          channel: delivered.channel,
          producer: delivered.producer,
          text: delivered.text,
          wire: w.body,
        };
      } else issues.push("UNBOUND_DELIVERY");
    }
    for (const w of wire) {
      const link = links.find((l) => l.seq === w.seq);
      const call = core.calls.find((c) => c.id === link?.callId);
      if (!call || !link) continue;
      const ids = (id: string | null) =>
        id
          ? { value: id }
          : { reason: "NOT_APPLICABLE" as const, detail: "No scoped ID" };
      evidence.push(
        run.record(
          {
            phase,
            sequence,
            kind: "diagnostic",
            source: "secretary.call",
            sourceVersion: "core-v4",
            session: { value: session },
            watermark: watermark(),
            call: ids(call.id),
            task: ids(call.task_id),
            execution: ids(call.execution_id),
          },
          {
            link,
            call,
            request: w.request,
            tools: w.assistantToolCalls,
            effects: host.effects.filter(
              (e) =>
                e.toolCallId &&
                w.assistantToolCalls.some((t) => t.id === e.toolCallId),
            ),
          },
        ),
      );
    }
    last = wire.at(-1)?.seq ?? last;
    const result: Frame = {
      ...base,
      ...facts,
      ...(assembly ? { assembly } : {}),
      transitions: [...facts.transitions, ...(extra.transitions ?? [])],
      evidence,
      wire,
      core,
      snapshot,
      world: snapshot.world,
      tasks: snapshot.tasks,
      taskModes,
      admissions,
      messages,
      ...(receipt ? { receipt } : {}),
      at: now(),
      watermark: watermark(),
      issues,
      status:
        missing.length || issues.includes("UNBOUND_DELIVERY")
          ? "UNRESOLVED"
          : "OBSERVED",
    };
    assertObservation(
      {
        schema,
        arm,
        run: runId,
        sample,
        repeat,
        freeze,
        phase,
        sequence,
        at: result.at,
        watermark: result.watermark,
        evidence,
      },
      run.frozen,
    );
    return result;
  }
  async function recoverBlocked(
    frame: Frame,
    input: SourceRequest,
    delivery: EvidenceRef,
  ) {
    const state = frame.snapshot?.identity.state;
    if (
      !h2 ||
      plan.lifecyclePolicy !== pairPolicy ||
      state !== "CAPACITY_BLOCKED"
    )
      return frame;
    const snapshot = frame.snapshot;
    requireThat(
      snapshot && child && !retrying,
      "FORMAL_SECRETARY_NATIVE_STATE",
    );
    const blocked = record(
      "block",
      {
        state,
        delivery: input.source,
        watermark: frame.watermark,
        evidence: frame.evidence,
      },
      "host",
    );
    const initial = record("block-frame", frame, "diagnostic");
    const stable = () => {
      const state = stableTraffic(
        h2.h,
        capture as FormalCapture,
        previous,
        frame,
      );
      requireThat(
        !frame.receipt && !frame.wire?.some((w) => w.role === "main"),
        "FORMAL_SECRETARY_NATIVE_UNKNOWN",
      );
      return state;
    };
    const settled = () => {
      h2.verify();
      stable();
    };
    const worker = child;
    const probe = blockProbe({
      frame,
      input,
      owner: snapshot.identity.data_domain_id,
      timer: startup?.timer ?? null,
      refs: [delivery, blocked, initial],
      boundary: () => {
        signal.throwIfAborted();
        h2.verify();
        const { h } = h2;
        const action = h.frozen.spec.actions[h.cursor];
        const position = o.position();
        const host = ledger.snapshotState();
        requireThat(
          h.state === "ACTIVE" &&
            !h.failure &&
            h.pending &&
            action?.key === h.pending &&
            h.actions.get(h.pending)?.dispatch === "RESERVED" &&
            h.owners.has("secretary-domain") &&
            h.owners.has("formal-endpoint") &&
            !h2.run.stopping() &&
            action.phase === position.phase &&
            action.sequence === position.sequence &&
            frame.phase === action.phase &&
            frame.sequence === action.sequence &&
            frame.freeze === h.frozen.freeze &&
            frame.run === plan.run &&
            active &&
            prepared &&
            !stopped &&
            !progress &&
            !retrying &&
            inputs.at(-1) === input &&
            child === worker &&
            worker.running &&
            !worker.interrupted &&
            startup &&
            startup.group === worker.pid &&
            startup.pid === endpoint?.pid &&
            startup.generation === generation &&
            startup.owner === owner &&
            startup.instance === endpoint.instance_id &&
            startup.instance === snapshot.identity.instance_id &&
            owner === snapshot.identity.data_domain_id &&
            generation === frame.generation &&
            session === snapshot.identity.session_id &&
            cursor &&
            cursor.owner === owner &&
            isDeepStrictEqual(cursor, snapshot.cursor) &&
            isDeepStrictEqual(host.effects, frame.effects) &&
            isDeepStrictEqual(host.fixtureState, frame.fixtureState) &&
            isDeepStrictEqual(host.resourceReads, frame.resourceReads),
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
          captures: closedTraffic(h, capture as FormalCapture, previous, frame),
          host,
          position,
          startup,
          session,
          cursor,
          last,
          projections: [...projections.keys()],
        };
      },
      read: () =>
        worker.call(
          "blocked",
          { inputId: input.inputId },
          AbortSignal.timeout(idleMs),
        ),
      record: (row) => record("native-first", row, "diagnostic"),
    });
    try {
      const { first, proof } = await probe.collect();
      const opportunity = eligibility(first, snapshot, input);
      const deadline = Math.min(
        ...plan.opportunities.map((o) => Date.parse(o.deadline)),
      );
      const proofHead = h2.h.head;
      const waited = await awaitRetry(opportunity.due, deadline, signal);
      const timing = new RetryTiming(opportunity.due, deadline);
      const wait = timing.time("backoff", () =>
        record("backoff", { ...opportunity, ...waited, deadline }, "runtime"),
      );
      const boundary = () => {
        const host = ledger.snapshotState();
        requireThat(
          h2.h.head.count === proofHead.count + 1 &&
            generation === frame.generation &&
            owner === snapshot.identity.data_domain_id &&
            session === first.session &&
            isDeepStrictEqual(host.effects, frame.effects) &&
            isDeepStrictEqual(host.fixtureState, frame.fixtureState) &&
            isDeepStrictEqual(host.resourceReads, frame.resourceReads) &&
            child &&
            !child.interrupted &&
            active &&
            !stopped &&
            !progress &&
            !retrying &&
            cursor?.sequence === first.sequence &&
            cursor.digest === first.digest,
          "FORMAL_SECRETARY_NATIVE_STATE",
        );
        return {
          captures: stable(),
          host,
          cursor: structuredClone(cursor),
          owner,
          generation,
          session,
          pid: child.pid,
          last,
          position: o.position(),
          projections: [...projections.keys()],
        };
      };
      let result: Retry;
      let measured;
      try {
        result = await h2.checkRetry(signal, timing, boundary, async () => {
          retrying = first;
          try {
            return await work("retry", { first, deadline }, timing);
          } finally {
            retrying = undefined;
          }
        });
      } finally {
        // The existing wait receipt has already closed, even on worker refusal.
        measured = record("native-timing", timing.snapshot(), "diagnostic");
      }
      const next = record("native-result", result, "diagnostic");
      const fresh = await observe({}, input);
      requireThat(fresh.snapshot, "FORMAL_SECRETARY_NATIVE_SNAPSHOT");
      settled();
      const recovered = verifyRetry(
        first,
        snapshot,
        input,
        result,
        fresh.snapshot,
        fresh,
      );
      const successor = fresh.wire?.find((w) => w.role === "main");
      requireThat(
        fresh.receipt &&
          successor?.complete &&
          fresh.core?.links?.some(
            (l) => l.seq === successor.seq && l.callId === recovered.successor,
          ) &&
          fresh.generation === frame.generation &&
          fresh.sequence === frame.sequence &&
          fresh.phase === frame.phase,
        "FORMAL_SECRETARY_NATIVE_ROUTE",
      );
      const confirmation = record(
        "recovery",
        {
          ...recovered,
          hostGeneration: generation,
          hostOwner: owner,
          delivery: input.source,
          request: successor.seq,
          watermark: fresh.watermark,
          waited,
        },
        "host",
      );
      fresh.evidence.unshift(
        ...frame.evidence,
        blocked,
        initial,
        proof,
        wait,
        measured,
        next,
        confirmation,
      );
      fresh.wire = [...(frame.wire ?? []), ...(fresh.wire ?? [])];
      fresh.assembly = [...(frame.assembly ?? []), ...(fresh.assembly ?? [])];
      fresh.messages.unshift(...frame.messages);
      if (fresh.core?.requestMemory)
        fresh.core.requestMemory.unshift(...(frame.core?.requestMemory ?? []));
      return fresh;
    } catch (error) {
      try {
        record("recovery-failure", probe.failure(error), "host");
      } catch (secondary) {
        throw Error("FORMAL_SECRETARY_CAPACITY_BLOCKED", {
          cause: new AggregateError([error, secondary]),
        });
      }
      throw Error("FORMAL_SECRETARY_CAPACITY_BLOCKED", { cause: error });
    }
  }

  async function serial<T>(fn: () => Promise<T>) {
    requireThat(!active && !stopped, "S_BUSY_OR_STOPPED");
    active = true;
    try {
      signal.throwIfAborted();
      return await fn();
    } finally {
      active = false;
    }
  }
  return {
    prepare: () =>
      serial(async () => {
        try {
          await start();
          const first = await observe();
          prepared = !!first.snapshot;
          return first;
        } catch (e) {
          if (h2) h2.fail(e);
          await stop();
          throw e;
        }
      }),
    observe: () => serial(() => observe()),
    deliver: (d: Delivery) =>
      serial(async () => {
        const route = mapRoute("secretary", d);
        requireThat(
          child &&
            prepared &&
            !inputs.some((x) => x.source === d.id || x.sequence >= d.sequence),
          "S_DELIVERY_ORDER",
        );
        ledger.onInputDelivered(d.id, d.sequence);
        const request = randomUUID();
        const ack = await work("deliver", {
          request,
          producer: route.producer,
          text: route.text,
          route: d.route,
          kind: d.kind,
        });
        requireThat(
          ack.request === request &&
            ack.inputId &&
            !inputs.some((x) => x.inputId === ack.inputId) &&
            ack.channel === route.channel &&
            ack.text === route.text &&
            ack.producer === route.producer,
          "S_DELIVERY_ACK",
        );
        const input: SourceRequest = {
          ...ack,
          source: d.id,
          sequence: d.sequence,
        };
        inputs.push(input);
        const delivery = record("delivery", { delivery: d, input }, "delivery");
        const result = await recoverBlocked(
          await observe({}, input),
          input,
          delivery,
        );
        result.evidence.unshift(delivery);
        const accepted = result.snapshot?.messages.findLast(
          (m) =>
            m.text === ack.text &&
            m.persistence === "durable" &&
            (ack.producer === "MASTER"
              ? m.source_kind === "master_input" && m.request_id === request
              : m.source_kind === "system_input"),
        );
        if (result.receipt && accepted) {
          const prefix = route.text.slice(0, route.text.length - d.text.length);
          result.received = { ...d, text: accepted.text.slice(prefix.length) };
        } else {
          result.issues.push("UNOBSERVED:accepted_input");
          result.status = "UNRESOLVED";
        }
        return result;
      }),
    advance: (op: Opportunity) =>
      serial(async () => {
        requireThat(
          child &&
            prepared &&
            !spent.has(op.phase) &&
            o.position().phase === op.phase &&
            plan.opportunities.some((x) => isDeepStrictEqual(x, op)),
          "S_UNFROZEN_ADVANCE",
        );
        spent.add(op.phase);
        const begin = performance.now();
        const startedAt = now(),
          stopAt = Math.min(
            Date.parse(op.deadline),
            Date.parse(startedAt) + op.maxDurationMs,
          );
        const advance: NonNullable<LifecycleFrame["advance"]> = {
          startedAt,
          steps: 0,
        };
        while (advance.steps < op.maxSteps && Date.now() < stopAt) {
          // The frozen opportunity limits new polls. Finish a started
          // native operation and report an overrun through auditOpportunity.
          const result = await work("advance");
          advance.steps++;
          advance.quiescent = result.quiescent;
          if (!result.quiescent) continue;
          // #8 grants both systems the same bounded opportunity. An idle
          // queue is insufficient if no ordinary alignment tick has run.
          if (
            (!windowProbe &&
              (plan.lifecyclePolicy !== pairPolicy || !plan.windowVersion)) ||
            previous.some((w) => w.role === "alignment" && w.complete) ||
            capture
              .capturesSince(0)
              .some((w) => w.role === "alignment" && w.complete) ||
            Date.now() + 3000 >= stopAt
          )
            break;
          await delay(1000, undefined, { signal });
        }
        const end = await observe({ advance });
        if (formal && end.advance)
          end.advance.elapsedMs = performance.now() - begin;
        return end;
      }),
    restart: () =>
      serial(async () => {
        requireThat(prepared && child && db, "S_NOT_READY");
        await shutdown();
        await pg.verifyDatabase(db);
        await boot();
        return observe({
          transitions: [{ id: "restart-" + generation, kind: "restart" }],
        });
      }),
    stop,
    onRequest,
    onProgress: ({ sequence, seq }: { sequence: number; seq: number }) => {
      if (
        !progress ||
        o.position().sequence !== sequence ||
        seq <= commandStart
      )
        return;
      const call = projections.get(seq)?.read?.call;
      if (!call || call.state !== "IN_FLIGHT") return;
      if (
        retrying &&
        (call.session_id !== retrying.session ||
          !["summary", "main", "extraction"].includes(call.role))
      )
        return;
      progress.wire();
    },
    requestKey: (r: ScriptRequest) => {
      const id = projections.get(r.seq)?.read?.call?.id;
      requireThat(formal && id, "FORMAL_SECRETARY_SLOT");
      return id;
    },
    ownWriteResult: (id: string) => ledger.ownWriteResult(id),
    exposeResource: (r: VisibleResource) => {
      requireThat(
        prepared &&
          !active &&
          !stopped &&
          enabled("sandbox_resource_read") &&
          plan.materials.includes(r.id),
        "S_RESOURCE_NOT_FROZEN",
      );
      const result = ledger.exposeResource(r);
      if (formal)
        record(
          "resource",
          { id: result.id, readOnly: result.readOnly, body: sha(result.body) },
          "host",
        );
      return result;
    },
  } satisfies Adapter<Frame> & {
    onRequest: typeof onRequest;
    onProgress: (active: { sequence: number; seq: number }) => void;
    requestKey: (r: ScriptRequest) => string;
    ownWriteResult: (id: string) => unknown;
    exposeResource: (r: VisibleResource) => unknown;
  };
}
export { boundaryCases, boundaryScript } from "./preflight.ts";

/** Readback of durable API-visible storage only. Keep role boundaries in the
 * history body and preserve the adapter envelope's semantic timestamp. */
export function longMemEvidence(frames: Frame[]) {
  const receiptFrames = frames.filter((f) => f.receipt || f.received);
  const requests = frames.flatMap((f) => f.wire ?? []);
  const messages = frames.at(-1)?.snapshot?.messages;
  return {
    received: receiptFrames.every((f) => f.received)
      ? receiptFrames.map((f) => f.received!)
      : null,
    // Keep the full raw payload in R. The static task tool schema includes a
    // literal property named answer, so audit message bodies here.
    wire: requests.map((w) => JSON.stringify(w.body.messages)),
    tools:
      requests.length && requests.every((w) => w.complete)
        ? requests.flatMap((w) =>
            w.assistantToolCalls.map((t) => JSON.stringify(t)),
          )
        : null,
    storage: messages
      ? messages
          .filter((m) => m.persistence === "durable")
          .map((m) => JSON.stringify(m))
      : null,
  };
}

/** Classify the observed candidate only. Inactive roles still need their
 * actual Core readback. The maintenance path must have reached the endpoint. */
export function windowCheck(
  profile: Plan["profile"],
  frames: Frame[],
  requireAllRoles = false,
): import("../config.ts").WindowCheck {
  secretaryBudgetEnv(profile);
  const window = profile.roles.find((r) => r.role === "main")!.effectiveWindow;
  const arm = "secretary" as const;
  const wire = frames.flatMap((f) => f.wire ?? []);
  if (
    wire.some(
      (w) =>
        w.error === "V3_SCRIPT_BUDGET_EXCEEDED" ||
        w.budget?.status === "EXCEEDED",
    )
  )
    return { arm, window, status: "REJECTED", reason: "S_REQUEST_EXCEEDED" };
  const unknown = {
    arm,
    window,
    status: "UNKNOWN" as const,
    reason: "S_UNVERIFIED_REQUEST_OR_READBACK",
  };
  if (
    frames.some(
      (f) =>
        f.status !== "OBSERVED" ||
        !f.core?.overview ||
        f.freeze !== frames[0].freeze ||
        f.arm !== arm,
    ) ||
    !(
      requireAllRoles
        ? profile.roles.map((b) => b.role)
        : ["main", "summary", "extraction"]
    ).every((role) => wire.some((w) => w.role === role))
  )
    return unknown;
  for (const f of frames) checkSettings(profile, f.budget, f.core!.overview!);
  const { links, missing } = linkRequests(
    profile,
    frames.at(-1)?.core?.calls ?? [],
    wire,
  );
  if (missing.length || links.length !== wire.length) return unknown;
  return {
    arm,
    window,
    status: "FEASIBLE",
    reason: "S_CORE_CONFIG_AND_OBSERVED_SCRIPTED_ROLES",
  };
}
