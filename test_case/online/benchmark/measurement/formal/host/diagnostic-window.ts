import { windowScope, requireWindowScope } from "./sizing.ts";
/** W handoff is a new controller, never a retry of the sealed strict domain.
 * The input seed belongs to the original W. New E1/E2 stages get new seeds. */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { lease, read, sha, requireThat as check } from "../../../io.ts";
import { formalDigest, type FrozenFormal } from "../contract.ts";
import { formalRoot } from "../journal.ts";
import { nativeEvidence } from "../secretary/native-store.ts";
import { sourceFingerprint } from "../../v3/source.ts";
import {
  area,
  singleHeader,
  create,
  disabled,
  external,
  fields,
  folder,
  pin,
  privateJSON,
  safe,
} from "./store.ts";
import {
  exists,
  readPin,
  stage,
  summary,
  stop,
  work,
  type ReadArms,
} from "./work.ts";
import {
  admission,
  ids,
  load,
  phaseOptions,
  readWindow,
  requireUnretiredWindow,
  stopped,
} from "./window.ts";
import { diagnostic, link, openBatch, untouched } from "./registry.ts";
import { capacities, core } from "./core.ts";
import { coreGap } from "./diagnostic-core.ts";
import { freezeChoices } from "./choices.ts";
import { contained, reconcile } from "./continuation.ts";
import { windowSchedule, version } from "../schedule/index.ts";
import { offline } from "./campaign.ts";
import { auditArm } from "./audit.ts";
import { runClock, type FilePin } from "./gate.ts";

type Input = {
  version: typeof diagnostic;
  purpose: "diagnostic-window";
  batch: string;
  parent: {
    batch: string;
    header: string;
    stock: string;
    arms: string[];
    verdict: string;
    rCore?: FilePin;
  };
};
export type Parent = { batch: string; digest: string };
export function digest(value: string) {
  check(
    typeof value === "string" && /^[a-f0-9]{64}$/.test(value),
    "FORMAL_HOST_DIGEST",
  );
}
export function parent(p: Parent) {
  fields(p, ["batch", "digest"]);
  folder(p.batch);
  digest(p.digest);
}
export function input(file: string) {
  const c = privateJSON<Input>(file);
  fields(c, ["version", "purpose", "batch", "parent"]);
  check(
    c.version === diagnostic && c.purpose === "diagnostic-window",
    "DIAGNOSTIC_SCOPE",
  );
  folder(c.batch);
  const p = c.parent;
  fields(p, [
    "batch",
    "header",
    "stock",
    "arms",
    "verdict",
    ...("rCore" in p ? ["rCore"] : []),
  ]);
  folder(p.batch);
  check(
    p.batch !== c.batch &&
      Array.isArray(p.arms) &&
      [1, 2].includes(p.arms.length),
    "DIAGNOSTIC_PARENT",
  );
  [p.header, p.stock, p.verdict, ...p.arms].forEach(digest);
  return c;
}
export function workLane() {
  check(
    process.env.BENCHMARK_DISABLE_JUDGE === "1" &&
      !process.env.BENCHMARK_DISABLE_TARGET,
    "FORMAL_HOST_LANE",
  );
}
export function freshDeadline(deadline: string) {
  check(Date.parse(deadline) > Date.now(), "FORMAL_EXPIRED");
}
export function projectWindowArm(
  result: ReturnType<typeof reconcile>,
  s: ReturnType<typeof windowSchedule>,
  origin: "strict" | "diagnostic",
) {
  const { v, audit } = result;
  const { calls, ...rest } = audit;
  const complete = v.seal.result === "COMPLETE";
  const arm = complete ? auditArm(v, s) : null;
  const issues = arm?.issues ?? [v.failure!.reason];
  return {
    origin,
    arm: v.frozen.spec.plan.arm,
    id: v.frozen.spec.plan.run,
    digest: v.digest,
    result: v.seal.result,
    actions: v.cursor,
    total: v.frozen.spec.actions.length,
    first: v.failure,
    recovery: v.seal.recovery,
    status: issues.length ? "FAIL" : "PASS",
    issues,
    ...(arm?.exit ? { exit: arm.exit } : {}),
    ...runClock(v),
    ...rest,
    calls: calls.length,
  };
}
/** A sealed arm owns its slot permanently, even if every observation failed.
 * An unfinished strict arm must have been the final strict attempt. */
export function remainingWindow(
  batch: string,
  rows: { result: string; status: string; digest: string }[],
  verdict: string,
) {
  const runs = ids(batch).slice(1);
  check(rows.length === 1 || rows.length === 2, "DIAGNOSTIC_PARENT");
  const failed = rows.find((r) => r.result !== "COMPLETE");
  check(
    failed
      ? failed.result === "INCOMPLETE" &&
          failed.status === "FAIL" &&
          failed === rows.at(-1) &&
          failed.digest === verdict
      : rows.length === runs.length,
    "DIAGNOSTIC_STOP",
  );
  return runs.slice(rows.length);
}
function strict(c: Input, initial: boolean) {
  disabled();
  requireUnretiredWindow(c.parent.batch);
  requireUnretiredWindow(c.batch);
  const p = c.parent,
    dir = folder(p.batch);
  check(
    sha(read(path.join(dir, "window.json"))) === p.header &&
      !exists(dir, "first-error"),
    "DIAGNOSTIC_PARENT",
  );
  const h = load(p.batch);
  check(
    h.choices &&
      equal(external(h.file).config, h.config) &&
      equal(sourceFingerprint(), h.source) &&
      equal(capacities(h.config.coreRoot), h.capacity),
    "DIAGNOSTIC_SOURCE",
  );
  const stock = stopped(dir, "stock", h, "original");
  const first = admission(h, dir, stock);
  check(
    first.digest === p.stock && equal(first, readPin(dir, "admission")),
    "DIAGNOSTIC_STOCK",
  );
  const pair = stopped(dir, "pair", h, first.variant);
  // Stock is ProkBot-only, so Secretary's native replay cannot detect a
  // superseded evidence contract there. Require both independent freezes.
  check(
    stock.manifest.conditions.windowPolicy === windowScope.windowPolicy &&
      pair.manifest.conditions.windowPolicy === windowScope.windowPolicy &&
      stock.manifest.conditions.evidence === nativeEvidence &&
      pair.manifest.conditions.evidence === nativeEvidence,
    "DIAGNOSTIC_EVIDENCE",
  );
  const [stockId, ...runs] = ids(p.batch);
  const { auth } = readPin<{ auth: FrozenFormal["auth"] }>(dir, "work-account");
  check(
    !!auth === (h.config.route.kind === "go") &&
      pair.materials === stock.materials &&
      equal(pair.manifest.timing, stock.manifest.timing),
    "DIAGNOSTIC_IDENTITY",
  );
  const arrivals = new Set<string>();
  contained(reconcile(dir, stockId, stock, auth, arrivals).audit);
  const rows = p.arms.map((expected, i) => {
    const verified = reconcile(dir, runs[i], pair, auth, arrivals);
    check(verified.v.digest === expected, "DIAGNOSTIC_ARM_SEAL");
    contained(verified.audit);
    return projectWindowArm(verified, pair, "strict");
  });
  const missing = remainingWindow(p.batch, rows, p.verdict);
  for (const id of missing) {
    if (initial) untouched(dir, id);
    check(
      !fs.existsSync(formalRoot(id)) &&
        !fs.readdirSync(dir).some((n) => n.startsWith(id + "-")),
      "DIAGNOSTIC_PARENT_SENT",
    );
  }
  const failed = rows.find((r) => r.result !== "COMPLETE");
  if (failed)
    check(
      failed === rows.at(-1) &&
        !exists(dir, "selection") &&
        !exists(dir, "decision") &&
        failed.digest === p.verdict,
      "DIAGNOSTIC_STOP",
    );
  else
    check(
      !missing.length &&
        exists(dir, "decision") &&
        (h.config.route.kind === "fixture" ||
          rows.some((r) => r.issues.length) ||
          exists(dir, "selection")),
      "DIAGNOSTIC_DECISION",
    );
  const verdict = readWindow(p.batch, p.verdict);
  check(
    verdict.status === "INCOMPLETE" || verdict.status === "SELECTED",
    "DIAGNOSTIC_STRICT_GATE",
  );
  const selected = verdict.status === "SELECTED";
  check(selected || !("rCore" in p), "DIAGNOSTIC_CORE_SCOPE");
  const gates =
    selected &&
    "selectionHash" in verdict &&
    typeof verdict.selectionHash === "string"
      ? coreGap(
          p.rCore,
          p.batch,
          {
            version,
            ...windowScope,
            core,
            benchmark: h.source.benchmark,
            selectionHash: verdict.selectionHash,
          },
          h.config.coreRoot,
          first.variant,
        )
      : null;
  check(!selected || gates, "DIAGNOSTIC_CORE_GAP_REQUIRED");
  const served = readPin<{ returned: string }>(dir, "work-version").returned;
  check(
    typeof served === "string" &&
      served.trim() &&
      rows.every((r) => r.returned === null || r.returned === served),
    "DIAGNOSTIC_VERSION",
  );
  const basis = {
    ...windowScope,
    version: diagnostic,
    purpose: c.purpose,
    batch: c.batch,
    parent: p,
    source: h.source,
    seed: h.seed,
    capacity: h.capacity,
    route: h.config.route,
    auth,
    served,
    semanticTime: h.config.semanticTime,
    deadline: h.config.deadline,
    variant: first.variant,
    choices: h.choices.digest,
    decision: formalDigest(first),
    materials: pair.materials,
    conditions: pair.manifest.conditions,
    schedule: pair.schedule,
    rows,
    missing,
    gates: [
      { gate: "W", status: selected ? "PASS" : "FAIL", evidence: p.verdict },
      ...(gates ??
        Array.from({ length: 10 }, (_, i) => ({
          gate: i === 9 ? "liveCold" : "R-Core-" + (i + 1),
          status: "BLOCKED",
          evidence: null,
        }))),
      { gate: "formal-ready", status: "BLOCKED", evidence: null },
    ],
  };
  return { basis, h, arrivals, pair };
}
type Basis = ReturnType<typeof strict>["basis"];
type Header = { file: string; config: Input; basis: Basis };
export function windowHeader(batch: string) {
  const dir = folder(batch);
  singleHeader(dir, "diagnostic-window");
  const header = readPin<Header>(dir, "diagnostic-window");
  fields(header, ["file", "config", "basis"]);
  requireWindowScope(header.basis);
  check(
    header.config.batch === batch && equal(input(header.file), header.config),
    "DIAGNOSTIC_DRIFT",
  );
  link(header.config.parent.batch, batch, diagnostic, header);
  return header;
}
function state(h: Header) {
  const now = offline(() => strict(h.config, false));
  check(equal(now.basis, h.basis), "DIAGNOSTIC_PARENT_DRIFT");
  const rebuild = (readArms?: ReadArms) => {
    const base = phaseOptions(
      now.h,
      "pair",
      h.basis.variant,
      h.basis.decision,
      readArms,
    );
    check(equal(base.conditions, h.basis.conditions), "DIAGNOSTIC_CONDITIONS");
    return { ...base, batch: h.config.batch + "-diag", diagnostic } as const;
  };
  const id = h.config.batch + "-diag.window.W-prokbot";
  const origin = h.basis.missing[0];
  return { ...now, rebuild, id, origin };
}
function terminal(h: Header, now: ReturnType<typeof state>) {
  disabled();
  const { basis, id, origin, arrivals } = now;
  const dir = folder(h.config.batch);
  const rows = [...basis.rows];
  if (origin) {
    const { options, schedule, manifest } = readPin<{
      options: ReturnType<typeof now.rebuild>;
      schedule: string;
      manifest: unknown;
    }>(dir, "diagnostic-manifest");
    const s = windowSchedule(options);
    check(
      equal(
        options,
        now.rebuild(() => basis.conditions.arms),
      ) &&
        s.schedule === schedule &&
        equal(s.manifest, manifest) &&
        s.materials === basis.materials &&
        s.select(id).row.domain !== now.pair.select(origin).row.domain,
      "DIAGNOSTIC_WINDOW_DRIFT",
    );
    const arm = reconcile(dir, id, s, basis.auth, arrivals, origin);
    rows.push(projectWindowArm(arm, s, "diagnostic"));
  }
  check(
    rows.length === 2 &&
      rows.every((r) => r.returned === null || r.returned === basis.served),
    "DIAGNOSTIC_VERSION",
  );
  const safe = rows.every((r) => r.safe && !r.blockers.length);
  return {
    version: diagnostic,
    purpose: h.config.purpose,
    batch: h.config.batch,
    fixture: basis.route.kind === "fixture",
    header: formalDigest(h),
    gates: basis.gates,
    rows,
    dispatched: origin ? 1 : 0,
    safe,
    status: safe ? "DIAGNOSTIC_ONLY" : "INCOMPLETE",
  };
}
export function checkedWindow(p: Parent) {
  disabled();
  parent(p);
  const h = windowHeader(p.batch);
  const result = terminal(h, state(h));
  check(
    formalDigest(result) === p.digest &&
      equal(readPin(folder(p.batch), "diagnostic-result"), result),
    "DIAGNOSTIC_WINDOW_DIGEST",
  );
  return { h, result };
}
export function diagnosticWindowStatus(batch: string, requestStop: boolean) {
  const h = windowHeader(batch),
    dir = folder(batch);
  const id = batch + "-diag.window.W-prokbot";
  if (requestStop) {
    openBatch(batch);
    return stop(h.basis.missing.length ? [id] : []);
  }
  return {
    version: diagnostic,
    batch,
    purpose: h.config.purpose,
    parent: h.config.parent,
    strict: h.basis.rows,
    pending: h.basis.missing.length ? summary(id) : null,
    first: exists(dir, "first-error") ? readPin(dir, "first-error") : null,
    digest: exists(dir, "diagnostic-result")
      ? formalDigest(readPin(dir, "diagnostic-result"))
      : null,
  };
}
/** Read-only initial admission. Dispatch must still hold the exclusive lease,
 * check freshness and reserve the independent slot before sending. */
export function readDiagnosticParent(file: string) {
  const config = input(file);
  const { basis } = strict(config, true);
  return { config, basis };
}
export function diagnosticWindow(value: { file: string } | { batch: string }) {
  workLane();
  return lease(area, async (owner) => {
    if ("file" in value) {
      const { config, basis } = offline(() => readDiagnosticParent(value.file));
      freshDeadline(basis.deadline);
      openBatch(config.parent.batch);
      const dir = create(config.batch);
      const header: Header = { file: value.file, config, basis };
      link(config.parent.batch, config.batch, diagnostic, header, true);
      pin(dir, "diagnostic-window", header);
      pin(dir, "work-account", { auth: basis.auth });
      pin(dir, "work-version", { returned: basis.served });
    }
    const batch = "file" in value ? input(value.file).batch : value.batch;
    const dir = folder(batch),
      h = windowHeader(batch);
    openBatch(batch);
    check(
      !exists(dir, "diagnostic-result") && !exists(dir, "first-error"),
      "DIAGNOSTIC_CLOSED",
    );
    try {
      const now = state(h),
        { basis, origin, id } = now;
      freshDeadline(basis.deadline);
      if (origin) {
        check(equal(now.h.choices, freezeChoices()), "FORMAL_VARIANT_DRIFT");
        const c = {
          dir,
          lease: owner,
          credential: now.h.config.credential,
          origin: () => origin,
          recheck() {
            freshDeadline(basis.deadline);
            check(
              equal(h, windowHeader(batch)) &&
                equal(now.h, load(h.config.parent.batch)) &&
                external(now.h.file).digest === now.h.digest,
              "DIAGNOSTIC_DRIFT",
            );
          },
        };
        const st = stage(c, "diagnostic", now.rebuild);
        check(
          st.schedule.materials === basis.materials &&
            st.schedule.select(id).row.domain !==
              now.pair.select(origin).row.domain,
          "DIAGNOSTIC_W_DOMAIN",
        );
        const v = await work(c, st, id, "batch" in value);
        if (!v) return { batch, version: diagnostic, status: "PAUSED", id };
      }
      const result = offline(() => terminal(h, state(h)));
      pin(dir, "diagnostic-result", result);
      return { ...result, digest: formalDigest(result) };
    } catch (error) {
      if (!exists(dir, "first-error")) pin(dir, "first-error", safe(error));
      throw error;
    }
  });
}
