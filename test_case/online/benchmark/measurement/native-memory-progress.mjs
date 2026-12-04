// Opt-in Host observer. Importing this module (including readCli) performs no I/O.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const SCHEMA = "prok-native-memory-observer-v1";
const DIRECTORY = "/data/prok-observer";
const WRAPPER = "/opt/grokbot/runtime/host-capabilities.mjs";
const OBSERVER = fileURLToPath(import.meta.url);
const attached = new WeakSet();
let host;

// Never record error messages: native errors may contain prompt or provider data.
function errorCode(error) {
  try { return /^[A-Z][A-Z0-9_]{0,63}$/.test(error?.code) ? error.code : "OBSERVER_ERROR"; }
  catch { return "OBSERVER_ERROR"; }
}
function digest(file) {
  try { return { path: file, sha256: createHash("sha256").update(fs.readFileSync(file)).digest("hex") }; }
  catch (error) { return { path: file, sha256: null, error: errorCode(error) }; }
}
function processTicks(pid) {
  // Linux starttime disambiguates a recycled PID. macOS unit tests have no /proc.
  if (process.platform !== "linux") return null;
  const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
  return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
}
function atomicJSON(file, value) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function save(h) {
  try { atomicJSON(path.join(h.dir, `state-${h.state.bootId}.json`), h.state); }
  catch { h.state.writeErrors++; }
}
function safely(h, action) {
  try { return action(); }
  catch { h.state.writeErrors++; save(h); }
}
function initialize(dir, wrapperPath) {
  const libraries = Object.keys(createRequire(import.meta.url).cache)
    .filter((p) => /^host-library(?:-reliable)?\.cjs$/.test(path.basename(p)));
  const wrapper = digest(wrapperPath), observer = digest(OBSERVER);
  const h = {
    dir, als: new AsyncLocalStorage(), ordinal: 0, invocation: 0, current: null,
    state: {
      schema: SCHEMA, bootId: randomUUID(), pid: process.pid,
      processStartedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      processStartTicks: processTicks(process.pid),
      readiness: { attached: false, attachedAt: null, currentService: "absent", serviceGeneration: 0 },
      digests: {
        wrapper, observer, library: digest(libraries.length === 1 ? libraries[0] : ""),
        loadedWrapperSha256: wrapper.sha256, loadedObserverSha256: observer.sha256,
      },
      writeErrors: 0, activeInvocations: [], completedInvocations: 0,
    },
  };
  safely(h, () => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, `receipts-${h.state.bootId}.jsonl`), "", { flag: "wx", mode: 0o600 });
    save(h);
    atomicJSON(path.join(dir, "current.json"), { bootId: h.state.bootId });
  });
  return h;
}

function wrapInstance(h, instance, generation) {
  const originals = { runAgent: instance.runAgent, finish: instance.finish, recordTurn: instance.recordTurn };
  const options = instance.options;
  const originalReport = options?.report;
  if (Object.values(originals).some((v) => typeof v !== "function") || typeof originalReport !== "function") {
    throw Error("unsupported synthesis service");
  }
  // Preflight and rollback prevent partially installed instrumentation from changing native behavior.
  const edits = [];
  function stage(object, key, value) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (descriptor ? !descriptor.configurable : !Object.isExtensible(object)) throw Error("unwrappable method");
    edits.push({ object, key, descriptor, value });
  }
  const context = () => {
    const ctx = h.als.getStore();
    return ctx?.instance === instance ? ctx : undefined;
  };
  stage(instance, "runAgent", function (...args) {
    const ctx = { instance, generation, invocation: ++h.invocation, bot: typeof args[0] === "string" ? args[0] : null,
      finishCount: 0, finish: null };
    // No await, .then, or synthetic completion records; exact original promise/throw is returned.
    safely(h, () => { h.state.activeInvocations.push(ctx.invocation); save(h); });
    const finished = () => safely(h, () => {
      h.state.activeInvocations = h.state.activeInvocations.filter(id => id !== ctx.invocation);
      h.state.completedInvocations++; save(h);
    });
    try {
      const result = h.als.run(ctx, () => Reflect.apply(originals.runAgent, this, args));
      Promise.resolve(result).then(finished, finished);
      return result;
    } catch (error) { finished(); throw error; }
  });
  stage(instance, "finish", function (...args) {
    const ctx = context();
    let evidence;
    safely(h, () => {
      if (!ctx) return;
      ctx.finishCount++;
      const a = args[0];
      if (a?.agentId === ctx.bot && Array.isArray(a.evidence) && a.evidence.every((e) => typeof e?.id === "string")) {
        evidence = a.evidence.map((e) => e.id);
      }
    });
    let ok = false;
    try { const result = Reflect.apply(originals.finish, this, args); ok = true; return result; }
    finally { safely(h, () => { if (ctx && ok && evidence) ctx.finish = evidence; }); }
  });
  stage(instance, "recordTurn", function (...args) {
    // A dropped-turn report is not attributable to an inherited runAgent async context.
    return h.als.run(undefined, () => Reflect.apply(originals.recordTurn, this, args));
  });
  stage(options, "report", function (...args) {
    const ctx = context();
    const raw = safely(h, () => {
      const r = args[0];
      const finite = (v) => typeof v === "number" && Number.isFinite(v) ? v : null;
      return {
        outcome: typeof r.outcome === "string" ? r.outcome : "unknown",
        evidenceCount: finite(r.evidenceCount), inputMemoryCount: finite(r.inputMemoryCount),
        changeCount: finite(r.changeCount), durationMs: finite(r.durationMs),
        reportedAt: new Date().toISOString(),
        evidenceIds: ctx?.finish?.slice() ?? [], finishObserved: Boolean(ctx?.finish), finishCount: ctx?.finishCount ?? 0,
      };
    });
    let forwarded = false;
    try { const result = Reflect.apply(originalReport, this, args); forwarded = true; return result; }
    finally {
      safely(h, () => {
        if (!raw) return;
        const record = {
          kind: "report", ordinal: ++h.ordinal, bootId: h.state.bootId, generation,
          binding: ctx ? "invocation" : "unbound", invocation: ctx?.invocation ?? null, bot: ctx?.bot ?? null,
          ...raw, forwarded,
        };
        fs.appendFileSync(path.join(h.dir, `receipts-${h.state.bootId}.jsonl`), JSON.stringify(record) + "\n");
      });
    }
  });
  const installed = [];
  try {
    for (const edit of edits) {
      Object.defineProperty(edit.object, edit.key, { configurable: true, enumerable: edit.descriptor?.enumerable ?? false,
        writable: edit.descriptor?.writable ?? true, value: edit.value });
      installed.push(edit);
    }
  } catch (error) {
    for (const e of installed.reverse()) {
      try { if (e.descriptor) Object.defineProperty(e.object, e.key, e.descriptor); else delete e.object[e.key]; } catch {}
    }
    throw error;
  }
}

/** Only the actual Host calls attach. Optional paths are for isolated unit tests. Never throws. */
export function attachNativeMemoryObserver(service, { directory = DIRECTORY, wrapperPath = WRAPPER } = {}) {
  try {
    if (attached.has(service)) return;
    host ??= initialize(directory, wrapperPath);
    const h = host;
    const descriptor = Object.getOwnPropertyDescriptor(service, "synthesisService");
    if (!descriptor?.configurable || !descriptor.writable || !("value" in descriptor)) throw Error("unsupported property");
    let value = descriptor.value;
    const observe = (next) => {
      if (h.current !== service) return;
      const readiness = h.state.readiness;
      delete readiness.attachError;
      if (next == null) readiness.currentService = "absent";
      else {
        const generation = ++readiness.serviceGeneration;
        try { wrapInstance(h, next, generation); readiness.currentService = "observed"; }
        catch (error) { readiness.currentService = "unobserved"; readiness.attachError = errorCode(error); }
      }
      save(h);
    };
    Object.defineProperty(service, "synthesisService", {
      configurable: descriptor.configurable, enumerable: descriptor.enumerable,
      get() { return value; },
      set(next) { value = next; safely(h, () => observe(next)); },
    });
    attached.add(service);
    h.current = service;
    h.state.readiness.attached = true;
    h.state.readiness.attachedAt = new Date().toISOString();
    observe(value);
  } catch (error) {
    if (host) safely(host, () => {
      host.state.readiness.attached = false;
      host.state.readiness.currentService = "unobserved";
      host.state.readiness.attachError = errorCode(error);
      save(host);
    });
  }
}

/** Read active incarnation only. No mkdir, initialization, repair, or marker updates. */
export function readNativeMemoryObservation(directory = DIRECTORY) {
  const marker = fs.readFileSync(path.join(directory, "current.json"), "utf8");
  const { bootId } = JSON.parse(marker);
  if (typeof bootId !== "string" || !/^[a-f0-9-]{36}$/.test(bootId)) throw Error("PROKBOT_MEMORY_OBSERVER_INVALID_BOOT");
  const state = JSON.parse(fs.readFileSync(path.join(directory, `state-${bootId}.json`), "utf8"));
  if (state.bootId !== bootId || !Number.isSafeInteger(state.pid) || state.pid < 1) throw Error("PROKBOT_MEMORY_OBSERVER_INVALID_STATE");
  const { processStartTicks, ...observation } = state;
  observation.pidAlive = false;
  try { process.kill(state.pid, 0); observation.pidAlive = processTicks(state.pid) === processStartTicks; } catch {}
  observation.records = [];
  observation.digests = { ...state.digests };
  for (const key of ["wrapper", "observer", "library"]) observation.digests[key] = digest(state.digests[key].path);
  try {
    const lines = fs.readFileSync(path.join(directory, `receipts-${bootId}.jsonl`), "utf8").split("\n");
    lines.pop(); // Only a trailing incomplete line may be ignored; never repair it.
    let ordinal = 0;
    for (const line of lines) {
      const record = JSON.parse(line);
      if (record.kind !== "report" || record.bootId !== bootId || !Number.isSafeInteger(record.ordinal) || record.ordinal <= ordinal) {
        throw Error("invalid receipt order or identity");
      }
      ordinal = record.ordinal;
      observation.records.push(record);
    }
    if (fs.readFileSync(path.join(directory, "current.json"), "utf8") !== marker) throw Error("active boot changed");
  } catch (error) { observation.readError = errorCode(error); }
  return observation;
}
export function readCli() {
  console.log(JSON.stringify(readNativeMemoryObservation()));
}
