export const NATIVE_MEMORY_OBSERVER_SCHEMA = "prok-native-memory-observer-v1" as const;
export const NATIVE_MEMORY_OBSERVER_CONTAINER_PATH = "/opt/prok-observer/native-memory-observer.mjs" as const;
export const NATIVE_MEMORY_WRAPPER_CONTAINER_PATH = "/opt/grokbot/runtime/host-capabilities.mjs" as const;

export interface NativeMemoryFileDigest { path: string; sha256: string | null; error?: string }
export interface NativeMemoryObserverDigests {
  /** Actual in-container files hashed by the read-only reader. */
  wrapper: NativeMemoryFileDigest;
  observer: NativeMemoryFileDigest;
  library: NativeMemoryFileDigest;
  /** Captured inside the Host process at attachment, not reader import. */
  loadedWrapperSha256: string | null;
  loadedObserverSha256: string | null;
}
export interface NativeMemoryObserverReadiness {
  attached: boolean;
  attachedAt: string | null;
  currentService: "absent" | "observed" | "unobserved";
  serviceGeneration: number;
  attachError?: string;
}
export interface NativeMemoryReceipt {
  kind: "report";
  /** Strictly increasing per boot; only actual native reports are ordinalled. */
  ordinal: number;
  bootId: string;
  generation: number | null;
  binding: "invocation" | "unbound";
  invocation: number | null;
  bot: string | null;
  /** IDs from the last successful finish before this report; never clock-attributed. */
  evidenceIds: string[];
  finishObserved: boolean;
  finishCount: number;
  outcome: string;
  evidenceCount: number | null;
  inputMemoryCount: number | null;
  changeCount: number | null;
  durationMs: number | null;
  reportedAt: string;
  forwarded: boolean;
}
export interface NativeMemoryObservation {
  schema: typeof NATIVE_MEMORY_OBSERVER_SCHEMA;
  bootId: string;
  pid: number;
  processStartedAt: string;
  pidAlive: boolean;
  readiness: NativeMemoryObserverReadiness;
  digests: NativeMemoryObserverDigests;
  records: NativeMemoryReceipt[];
  writeErrors: number;
  readError?: string;
}

/** Structural only: completion certification belongs to the evidence classifier. */
export function assertNativeMemoryObservation(value: unknown): asserts value is NativeMemoryObservation {
  function check(ok: unknown, at: string): asserts ok {
    if (!ok) throw Error(`PROKBOT_MEMORY_OBSERVER_SHAPE:${at}`);
  }
  const object = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
  const number = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const integer = (v: unknown) => number(v) && Number.isSafeInteger(v) && (v as number) >= 0;
  const nullableString = (v: unknown) => v === null || typeof v === "string";
  const digest = (v: unknown) => v === null || (typeof v === "string" && /^[a-f0-9]{64}$/.test(v));
  check(object(value), "observation");
  check(value.schema === NATIVE_MEMORY_OBSERVER_SCHEMA, "schema");
  for (const k of ["bootId", "processStartedAt"]) check(typeof value[k] === "string", k);
  check(integer(value.pid) && value.pid > 0, "pid");
  check(typeof value.pidAlive === "boolean", "pidAlive");
  check(integer(value.writeErrors), "writeErrors");
  check(value.readError === undefined || typeof value.readError === "string", "readError");
  const r = value.readiness;
  check(object(r), "readiness");
  check(typeof r.attached === "boolean" && nullableString(r.attachedAt), "readiness.attached");
  check(["absent", "observed", "unobserved"].includes(r.currentService), "readiness.currentService");
  check(integer(r.serviceGeneration), "readiness.serviceGeneration");
  check(r.attachError === undefined || typeof r.attachError === "string", "readiness.attachError");
  const d = value.digests;
  check(object(d), "digests");
  for (const k of ["wrapper", "observer", "library"]) {
    check(object(d[k]) && typeof d[k].path === "string" && digest(d[k].sha256), `digests.${k}`);
    check(d[k].error === undefined || typeof d[k].error === "string", `digests.${k}.error`);
  }
  for (const k of ["loadedWrapperSha256", "loadedObserverSha256"]) check(digest(d[k]), `digests.${k}`);
  check(Array.isArray(value.records), "records");
  for (const [i, rec] of value.records.entries()) {
    const at = `records[${i}]`;
    check(object(rec) && rec.kind === "report", at);
    check(integer(rec.ordinal) && rec.ordinal > 0, `${at}.ordinal`);
    check(["invocation", "unbound"].includes(rec.binding), `${at}.binding`);
    for (const k of ["generation", "invocation"]) check(rec[k] === null || integer(rec[k]), `${at}.${k}`);
    check(nullableString(rec.bot), `${at}.bot`);
    for (const k of ["bootId", "outcome", "reportedAt"]) check(typeof rec[k] === "string", `${at}.${k}`);
    check(Array.isArray(rec.evidenceIds) && rec.evidenceIds.every((id: unknown) => typeof id === "string"), `${at}.evidenceIds`);
    for (const k of ["finishObserved", "forwarded"]) check(typeof rec[k] === "boolean", `${at}.${k}`);
    check(integer(rec.finishCount), `${at}.finishCount`);
    for (const k of ["evidenceCount", "inputMemoryCount", "changeCount", "durationMs"]) check(rec[k] === null || number(rec[k]), `${at}.${k}`);
  }
}
