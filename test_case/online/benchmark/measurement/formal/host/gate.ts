import { windowScope, requireWindowScope } from "./sizing.ts";
import { checkPair } from "./choices.ts";
import { nativeEvidence } from "../secretary/native-store.ts";
import path from "node:path";
import { compareWSource } from "./lineage.ts";
import { isDeepStrictEqual as equal } from "node:util";
import { read, requireThat as check, sha } from "../../../io.ts";
import { sourceFingerprint } from "../../v3/source.ts";
import { formalDigest } from "../contract.ts";
import { version } from "../schedule/index.ts";
import { core, liveCold } from "./core.ts";
import { folder, privateJSON, fields, disabled } from "./store.ts";
import { readPin, type Variant } from "./work.ts";
import { formalRoot, verifyFormal } from "../journal.ts";
import { ids, windowReport, type WindowHeader } from "./window.ts";

export type FilePin = { file: string; sha256: string };
export type Scope = typeof windowScope & {
  version: typeof version;
  core: string;
  benchmark: string;
  selectionHash: string;
};
export type Row = {
  item: number;
  status: "PASS" | "PASS_WITH_GAPS";
  file: string;
  proof: string;
};
export type Matrix = Scope & {
  accepted: true;
  cold: { label: string; closed: string };
  matrix: Row[];
};
type Proof = Scope &
  Pick<Row, "item" | "status"> & {
    coverage: string;
    blocking: string[];
    notTested: string[];
  };
export type Prerequisites = {
  window: { batch: string; decision: string; selectionHash: string };
  rCore: FilePin;
};
export function pinned<T>(p: FilePin) {
  fields(p, ["file", "sha256"]);
  check(
    typeof p.file === "string" &&
      path.isAbsolute(p.file) &&
      path.normalize(p.file) === p.file,
    "FORMAL_EXTERNAL_PATH",
  );
  const data = privateJSON<T>(p.file);
  const bytes = read(p.file);
  check(
    sha(bytes) === p.sha256 && equal(JSON.parse(bytes.toString()), data),
    "FORMAL_EXTERNAL_DIGEST",
  );
  return data;
}
export function matrixProof(ref: FilePin, scope: Scope) {
  requireWindowScope(scope);
  const m = pinned<Matrix>(ref);
  fields(m, [
    "version",
    "windowPolicy",
    "window",
    "core",
    "benchmark",
    "selectionHash",
    "accepted",
    "cold",
    "matrix",
  ]);
  fields(m.cold, ["label", "closed"]);
  const scoped = (r: Scope) =>
    r.version === version &&
    scope.version === version &&
    r.windowPolicy === scope.windowPolicy &&
    r.window === scope.window &&
    scope.core === core &&
    r.core === core &&
    r.benchmark === scope.benchmark &&
    r.selectionHash === scope.selectionHash;
  check(
    m.accepted === true &&
      scoped(m) &&
      Array.isArray(m.matrix) &&
      m.matrix.length === 9,
    "FORMAL_R_CORE_ACCEPTANCE",
  );
  const files = new Set<string>();
  for (const [i, r] of m.matrix.entries()) {
    fields(r, ["item", "status", "file", "proof"]);
    check(
      r.item === i + 1 &&
        ["PASS", "PASS_WITH_GAPS"].includes(r.status) &&
        typeof r.file === "string" &&
        /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.json$/.test(r.file) &&
        !files.has(r.file),
      "FORMAL_R_CORE_ITEM",
    );
    files.add(r.file);
    const p = pinned<Proof>({
      file: path.join(path.dirname(ref.file), r.file),
      sha256: r.proof,
    });
    check(
      scoped(p) &&
        p.item === r.item &&
        p.status === r.status &&
        typeof p.coverage === "string" &&
        p.coverage.trim() &&
        equal(p.blocking, []) &&
        Array.isArray(p.notTested) &&
        p.notTested.every((t) => typeof t === "string" && t.trim()) &&
        (r.status === "PASS") === !p.notTested.length,
      "FORMAL_R_CORE_PROOF",
    );
  }
  return m;
}
/** The sealed H2 log includes startup and stop. An interruption between
 * actions qualifies only after a deliberate pause and reconciled restart. */
export function runClock(
  v: ReturnType<typeof verifyFormal>,
  root = formalRoot(v.frozen.spec.plan.run),
) {
  const { run } = v.frozen.spec.plan;
  const events = v.seal.members.filter((m) => /^event-\d+\.json$/.test(m.name));
  function event(i: number) {
    const m = events[i];
    const raw = read(path.join(root, m.name));
    check(sha(raw) === m.sha256, "FORMAL_HOST_TIMELINE");
    return JSON.parse(raw.toString()) as {
      at: string;
      entry: {
        type: string;
        state?: string;
        recovery?: { cursor: number } | null;
      };
    };
  }
  const started = events.length ? event(0).at : null;
  const ended = events.length ? event(events.length - 1).at : null;
  const wallMs =
    started && ended ? Date.parse(ended) - Date.parse(started) : null;
  const interventions: {
    cursor: number;
    paused: string;
    restarted: string;
    pauseMs: number;
    restartMs: number | null;
  }[] = [];
  if (v.starts > 1)
    for (let i = 1; i < events.length; i++) {
      const next = event(i).entry;
      const cursor = next.recovery?.cursor ?? 0;
      if (
        next.type !== "start" ||
        cursor <= 0 ||
        cursor >= v.frozen.spec.actions.length
      )
        continue;
      const prior = event(i - 1).entry;
      if (prior.type === "exit" && prior.state === "PAUSED") {
        const paused = event(i - 1).at,
          restarted = event(i).at;
        const first = v.checkpoints.find(
          (c) => c.sequence === cursor + 1 && c.dispatch === "RESERVED",
        );
        const pauseMs = Date.parse(restarted) - Date.parse(paused);
        const restartMs = first
          ? Date.parse(first.at) - Date.parse(restarted)
          : null;
        check(
          pauseMs >= 0 && (restartMs === null || restartMs >= 0),
          "FORMAL_HOST_TIMELINE",
        );
        interventions.push({ cursor, paused, restarted, pauseMs, restartMs });
      }
    }
  return {
    started,
    ended,
    wallMs: wallMs !== null && wallMs >= 0 ? wallMs : null,
    resumed: interventions.length > 0,
    interventions,
  };
}
export function historical(batch: string, prior: Prerequisites) {
  disabled();
  const w = prior.window;
  fields(w, ["batch", "decision", "selectionHash"]);
  const dir = folder(w.batch);
  const h = readPin<WindowHeader>(dir, "window");
  const source = sourceFingerprint();
  const diff = compareWSource(h.source, source);
  const result = windowReport(w.batch, w.decision, true);
  check(
    "selectionHash" in result &&
      result.selectionHash === w.selectionHash &&
      result.status === "SELECTED" &&
      batch !== w.batch,
    "FORMAL_W_NOT_ACCEPTED",
  );
  requireWindowScope(result);
  const scope = {
    ...windowScope,
    version,
    core,
    benchmark: h.source.benchmark,
    selectionHash: w.selectionHash,
  } as const;
  const m = matrixProof(prior.rCore, scope);
  const cold = liveCold(
    h.config.coreRoot,
    m.cold.label,
    m.cold.closed,
    w.selectionHash,
    w.batch,
    result.variant,
  );
  const pair = readPin<{
    options: import("../schedule/batch.ts").WindowOptions;
  }>(dir, "pair-manifest");
  check(
    pair.options.conditions.windowPolicy === scope.windowPolicy &&
      pair.options.conditions.evidence === nativeEvidence,
    "FORMAL_W_HANDOFF",
  );
  checkPair(pair.options.conditions.arms, result.variant);
  const windowTimes = ids(w.batch).map((id, i) => {
    const r = readPin<{ id: string; digest: string }>(dir, id + "-seal");
    const v = verifyFormal(formalRoot(id), r.digest);
    check(
      r.id === id &&
        v.frozen.spec.plan.run === id &&
        v.frozen.spec.windowPolicy === scope.windowPolicy &&
        v.frozen.spec.bindings.evidence === nativeEvidence,
      "FORMAL_W_SEAL",
    );
    return {
      stage: i ? "pair" : "stock",
      arm: v.frozen.spec.plan.arm,
      digest: v.digest,
      ...runClock(v),
      calls: v.wire.size,
    };
  });
  return {
    source,
    windowTimes,
    diff,
    scope,
    variant: result.variant as Variant,
    served: result.servedVersion,
    arms: pair.options.conditions.arms,
    auth: readPin<{
      auth: NonNullable<import("../contract.ts").FrozenFormal["auth"]>;
    }>(dir, "work-account").auth,
    deadline: h.config.deadline,
    semanticTime: h.config.semanticTime,
    cold,
    matrix: formalDigest(m),
    decision: w.decision,
  };
}
