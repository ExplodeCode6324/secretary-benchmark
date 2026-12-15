import { requireWindowScope } from "./sizing.ts";
import { checkPair } from "./choices.ts";
/** Independent diagnostics. Only the H4/H2 schedule survives a mid-stage handoff.
 * The controller, parent ledger, calibration and result always belong to this child. */
import path from "node:path";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import {
  lease,
  repository,
  requireThat as check,
  type LeaseContext,
} from "../../../io.ts";
import {
  formalDigest,
  validRef,
  type CredentialRef,
  type FrozenFormal,
} from "../contract.ts";
import { formalRoot } from "../journal.ts";
import { sourceFingerprint } from "../../v3/source.ts";
import {
  checkProfile,
  inspectReader,
  profileFor,
  syntheticReader,
  type JudgeProfile,
} from "../grading/profile.ts";
import {
  compileSchedule,
  type PrivateOptions,
  type Schedule,
} from "../schedule/index.ts";
import {
  area,
  singleHeader,
  create,
  disabled,
  fields,
  folder,
  pin,
  privateJSON,
  safe,
} from "./store.ts";
import {
  controls,
  conditions,
  exists,
  readPin,
  stage,
  work,
  type ReadArms,
} from "./work.ts";
import {
  diagnostic,
  link,
  openBatch,
  untouched,
  untouchedSuffix,
} from "./registry.ts";
import { contained, reconcile } from "./continuation.ts";
import {
  checkedWindow,
  parent,
  digest,
  workLane,
  freshDeadline,
  type Parent,
} from "./diagnostic-window.ts";
import {
  campaignStatus,
  loadBatch,
  savedWork,
  measure,
  offline,
  options as strictOptions,
  type Config,
  type Header,
} from "./campaign.ts";
import { historical } from "./gate.ts";
import { rebuildGrading } from "../grading/index.ts";
import { task, ref, prefix } from "./judge.ts";

type Input = {
  version: typeof diagnostic;
  batch: string;
  parent: Parent;
} & (
  | { purpose: "diagnostic-preflight"; judge: Config["judge"] | null }
  | { purpose: "diagnostic-formal" }
  | { purpose: "diagnostic-transfer"; prefix: string[] }
);
type W = ReturnType<typeof checkedWindow>["h"]["basis"];
type Gate = Pick<
  W,
  | "window"
  | "windowPolicy"
  | "auth"
  | "source"
  | "route"
  | "gates"
  | "served"
  | "variant"
  | "semanticTime"
  | "deadline"
> & {
  arms: W["conditions"]["arms"];
  credential: CredentialRef | null;
  judge: Config["judge"] | null;
};
export type Diagnostic = {
  file: string;
  input: Input;
  config: { batch: string; purpose: "preflight" | "formal" };
  gate: Gate;
  profile: JudgeProfile;
  root: string;
  seed: string;
};
const root = path.join(repository, ".local/benchmark/issue8-materials/G");
export function readInput(file: string) {
  const c = privateJSON<Input>(file);
  fields(c, [
    "version",
    "batch",
    "purpose",
    "parent",
    ...(c.purpose === "diagnostic-preflight"
      ? ["judge"]
      : c.purpose === "diagnostic-transfer"
        ? ["prefix"]
        : []),
  ]);
  parent(c.parent);
  folder(c.batch);
  check(
    c.version === diagnostic &&
      c.batch !== c.parent.batch &&
      [
        "diagnostic-preflight",
        "diagnostic-formal",
        "diagnostic-transfer",
      ].includes(c.purpose),
    "DIAGNOSTIC_SCOPE",
  );
  if (c.purpose === "diagnostic-preflight" && c.judge !== null) {
    fields(c.judge, ["credential", "defaults", "paths"]);
    fields(c.judge.paths, ["hermes", "python"]);
    validRef(c.judge.credential);
  }
  if (c.purpose === "diagnostic-transfer") {
    check(Array.isArray(c.prefix) && c.prefix.length > 0, "DIAGNOSTIC_PREFIX");
    c.prefix.forEach(digest);
  }
  return c;
}
export function loadDiagnostic(batch: string) {
  const dir = folder(batch);
  singleHeader(dir, "diagnostic-campaign");
  const h = readPin<Diagnostic>(dir, "diagnostic-campaign");
  fields(h, ["file", "input", "config", "gate", "profile", "root", "seed"]);
  check(
    !exists(dir, "campaign") &&
      !exists(dir, "ready") &&
      h.config.batch === batch &&
      h.input.batch === batch &&
      h.root === root &&
      equal(h.input, readInput(h.file)),
    "DIAGNOSTIC_HEADER",
  );
  link(h.input.parent.batch, batch, diagnostic, h);
  return h;
}
function profile(g: Gate) {
  const p = g.judge
    ? profileFor(inspectReader(g.judge.paths), g.judge.defaults, g.served)
    : profileFor(
        syntheticReader,
        {
          model: "deepseek-v4.1-flash",
          stream: true,
          thinking: { type: "enabled" },
        },
        g.served,
      );
  checkProfile(p, g.route);
  check(
    (g.route.kind === "go") === !!g.judge &&
      !!g.judge === !!g.credential &&
      (!g.judge || g.judge.credential.key !== g.credential!.key),
    "DIAGNOSTIC_LANES",
  );
  return p;
}
export function location(
  h: Pick<Diagnostic, "input" | "config"> | Header,
  s: Schedule,
  id: string,
) {
  if ("input" in h && h.input.purpose === "diagnostic-transfer") {
    const index = s.manifest.runs.findIndex((r) => r.run === id);
    check(index >= 0, "DIAGNOSTIC_SLOT");
    if (index < h.input.prefix.length) return folder(h.input.parent.batch);
  }
  return folder(h.config.batch);
}
function transfer(
  c: Extract<Input, { purpose: "diagnostic-transfer" }>,
  initial: boolean,
) {
  const h = loadBatch(c.parent.batch);
  const dir = folder(c.parent.batch);
  const s = savedWork(h);
  check(
    equal(h.gate, historical(h.config.batch, h.config.prior)) &&
      s.schedule === c.parent.digest &&
      equal(
        strictOptions(h, () => h.gate.arms),
        readPin<{ options: PrivateOptions }>(dir, "work-manifest").options,
      ) &&
      c.prefix.length <= s.manifest.runs.length &&
      !exists(dir, "ready") &&
      !fs.readdirSync(dir).some((n) => n.startsWith("judge-")),
    "DIAGNOSTIC_TRANSFER",
  );
  const arrivals = new Set<string>();
  let gap = false;
  for (const [i, { run }] of s.manifest.runs.entries()) {
    if (i >= c.prefix.length) {
      if (initial) untouched(dir, run);
      check(
        !fs.readdirSync(dir).some((name) => name.startsWith(run + "-")),
        "DIAGNOSTIC_PREFIX_CHANGED",
      );
      continue;
    }
    const { v, audit } = reconcile(dir, run, s, h.gate.auth, arrivals);
    contained(audit);
    const row = measure(v, s, h.gate.served, audit);
    check(
      v.digest === c.prefix[i] &&
        equal(row, readPin(dir, run + "-metrics")) &&
        (row.result === "COMPLETE" || i === c.prefix.length - 1),
      "DIAGNOSTIC_PREFIX_CHANGED",
    );
    gap ||=
      row.result !== "COMPLETE" ||
      (h.config.purpose === "preflight" &&
        (row.bound !== row.planned ||
          !row.validWaits ||
          !row.minimumHeadroom ||
          row.minimumHeadroom <= 0));
  }
  check(
    gap &&
      (!exists(dir, "first-error") ||
        (c.prefix.length === 12 &&
          h.config.purpose === "preflight" &&
          exists(dir, "terminal") &&
          equal(
            readPin(dir, "first-error"),
            safe(Error("FORMAL_PREFLIGHT_BLOCKED")),
          ))),
    "DIAGNOSTIC_NO_CAPABILITY_GAP",
  );
  return h;
}
function derive(file: string, seed: string, initial: boolean): Diagnostic {
  disabled();
  const c = readInput(file);
  let purpose: "preflight" | "formal", gate: Gate;
  if (c.purpose === "diagnostic-preflight") {
    const { h, result } = checkedWindow(c.parent);
    check(result.safe, "DIAGNOSTIC_UNSAFE_W");
    const {
      auth,
      source,
      route,
      gates,
      served,
      variant,
      semanticTime,
      deadline,
      conditions,
    } = h.basis;
    const strict = readPin<import("./window.ts").WindowHeader>(
      folder(h.config.parent.batch),
      "window",
    );
    gate = {
      window: h.basis.window,
      windowPolicy: h.basis.windowPolicy,
      auth,
      source,
      route,
      gates,
      served,
      variant,
      semanticTime,
      deadline,
      arms: conditions.arms,
      credential: strict.config.credential ?? null,
      judge: c.judge,
    };
    purpose = "preflight";
  } else if (c.purpose === "diagnostic-transfer") {
    const h = transfer(c, initial);
    const { auth, source, served, variant, semanticTime, deadline, arms } =
      h.gate;
    gate = {
      window: h.gate.scope.window,
      windowPolicy: h.gate.scope.windowPolicy,
      auth,
      source,
      served,
      variant,
      semanticTime,
      deadline,
      arms,
      route: { kind: "go" },
      credential: h.config.credential,
      judge: h.config.judge,
      gates: [
        { gate: "W", status: "PASS", evidence: h.gate.decision },
        ...Array.from({ length: 9 }, (_, i) => ({
          gate: "R-Core-" + (i + 1),
          status: "PASS",
          evidence: h.gate.matrix,
        })),
        {
          gate: "liveCold",
          status: "PASS",
          evidence: formalDigest(h.gate.cold),
        },
        {
          gate: h.config.purpose,
          status: "FAIL",
          evidence: formalDigest(c.prefix),
        },
      ],
    };
    purpose = h.config.purpose;
    seed = h.seed;
  } else {
    const prior = loadDiagnostic(c.parent.batch);
    check(
      prior.config.purpose === "preflight" &&
        prior.input.purpose !== "diagnostic-formal" &&
        prior.seed !== seed,
      "DIAGNOSTIC_PREDECESSOR",
    );
    const evidence = admission(prior);
    check(
      equal(evidence, readPin(folder(c.parent.batch), "diagnostic-receipt")) &&
        formalDigest(evidence) === c.parent.digest,
      "DIAGNOSTIC_RECEIPT",
    );
    gate = prior.gate;
    purpose = "formal";
  }
  check(equal(gate.source, sourceFingerprint()), "DIAGNOSTIC_SOURCE");
  return {
    file,
    seed,
    input: c,
    config: { batch: c.batch, purpose },
    profile: profile(gate),
    gate,
    root,
  };
}
function options(h: Diagnostic, readArms?: ReadArms): PrivateOptions {
  const g = h.gate;
  requireWindowScope(g);
  checkPair(g.arms, g.variant);
  if (h.input.purpose === "diagnostic-transfer")
    return strictOptions(loadBatch(h.input.parent.batch), readArms);
  const current = conditions(
    g.source.sha256,
    g.variant,
    { diagnostic, header: formalDigest(h) },
    formalDigest(h.profile),
    readArms,
  );
  check(equal(current.arms, g.arms), "DIAGNOSTIC_ARM_DRIFT");
  return {
    ...h.config,
    diagnostic,
    seed: h.seed,
    conditions: current,
    root,
    route: g.route,
    semanticTime: g.semanticTime,
    deadline: g.deadline,
    ...controls,
  };
}
export function savedDiagnostic(h: Diagnostic) {
  const saved = readPin<{
    manifest: unknown;
    schedule: string;
    options: PrivateOptions;
  }>(folder(h.config.batch), "work-manifest");
  const s = compileSchedule(saved.options);
  check(
    equal(
      saved.options,
      options(h, () => h.gate.arms),
    ) &&
      s.schedule === saved.schedule &&
      equal(saved.manifest, s.manifest) &&
      (h.input.purpose === "diagnostic-transfer"
        ? s.schedule === h.input.parent.digest
        : s.manifest.diagnostic === diagnostic),
    "DIAGNOSTIC_MANIFEST",
  );
  return s;
}
type Row = ReturnType<typeof measure>;
export function intervention(
  rows: Pick<Row, "resumed" | "run" | "wallMs" | "interventions">[],
) {
  return rows.flatMap((row, i) =>
    row.resumed
      ? [
          {
            run: row.run,
            position: i + 1,
            pair: Math.floor(i / 2) + 1,
            wallMs: row.wallMs,
            intervals: row.interventions,
            includeInUninterrupted: false,
          },
        ]
      : [],
  );
}
export function clusters(
  rows: Pick<
    Row,
    "run" | "result" | "failure" | "actions" | "calls" | "unknown"
  >[],
) {
  const groups = [];
  for (let i = 0; i < rows.length;) {
    if (rows[i].result === "COMPLETE") {
      i++;
      continue;
    }
    const start = i;
    while (i < rows.length && rows[i].result !== "COMPLETE") i++;
    const members = rows.slice(start, i);
    groups.push({
      previous: rows[start - 1]?.run ?? null,
      next: rows[i]?.run ?? null,
      length: members.length,
      reasons: [...new Set(members.map((m) => m.failure?.reason ?? "UNKNOWN"))],
      units: members.map((r) => ({
        run: r.run,
        failedAction: r.actions + 1,
        completedCalls: r.calls,
        pending: r.unknown,
      })),
    });
  }
  return groups;
}
function end(h: Diagnostic, s: Schedule, runs: Row[]) {
  const keys = runs.reduce((n, r) => n + r.keys, 0);
  check(
    runs.length === s.manifest.denominators.runs &&
      keys === s.manifest.denominators.within,
    "DIAGNOSTIC_TERMINALS",
  );
  return {
    version: diagnostic,
    batch: h.config.batch,
    phase: h.config.purpose,
    parent: h.input.parent,
    header: formalDigest(h),
    schedule: s.schedule,
    planned: s.manifest.denominators,
    keys,
    runs,
    gates: h.gate.gates,
    interventions: intervention(runs),
    clusters: clusters(runs),
    gaps: runs
      .filter(
        (r) =>
          r.result !== "COMPLETE" ||
          r.bound !== r.planned ||
          !r.validWaits ||
          r.minimumHeadroom === null ||
          r.minimumHeadroom <= 0,
      )
      .map((r) => r.run),
  };
}
function rowFor(h: Diagnostic, s: Schedule, id: string, arrivals: Set<string>) {
  const dir = location(h, s, id);
  const { v, audit } = reconcile(dir, id, s, h.gate.auth, arrivals);
  const row = measure(v, s, h.gate.served, audit);
  contained(audit);
  return row;
}
export function proofDiagnostic(h: Diagnostic) {
  disabled();
  const dir = folder(h.config.batch);
  check(
    equal(derive(h.file, h.seed, false), h) &&
      equal(h, loadDiagnostic(h.config.batch)) &&
      !exists(dir, "first-error"),
    "DIAGNOSTIC_REPLAY",
  );
  const s = savedDiagnostic(h),
    arrivals = new Set<string>();
  const result = end(
    h,
    s,
    s.manifest.runs.map(({ run }) => rowFor(h, s, run, arrivals)),
  );
  check(equal(readPin(dir, "terminal"), result), "DIAGNOSTIC_TERMINAL_DRIFT");
  return result;
}
export function admission(h: Diagnostic) {
  disabled();
  check(h.config.purpose === "preflight", "DIAGNOSTIC_WRONG_STAGE");
  const dir = folder(h.config.batch);
  const terminal = proofDiagnostic(h);
  check(
    terminal.keys === 56 &&
      terminal.runs.length === 12 &&
      terminal.interventions.length > 0,
    "DIAGNOSTIC_NO_RESUME",
  );
  const phase = exists(dir, prefix("control-review") + "-seal")
    ? "control-review"
    : "controls";
  const seal = ref(dir, phase);
  const report = rebuildGrading(task(h, phase), seal);
  check(
    report.purpose === "calibration" &&
      report.result === "COMPLETE" &&
      report.fixture === (h.gate.route.kind === "fixture") &&
      report.admission.admitted &&
      report.admission.total === 36 &&
      report.admission.items === 42 &&
      report.admission.passedItems === 42 &&
      equal(
        readPin(dir, prefix(phase) + "-report"),
        JSON.parse(JSON.stringify(report)),
      ),
    "DIAGNOSTIC_CONTROLS",
  );
  return {
    version: diagnostic,
    purpose: "diagnostic-receipt",
    batch: h.config.batch,
    header: formalDigest(h),
    parent: h.input.parent,
    fixture: report.fixture,
    terminal: formalDigest(terminal),
    controls: seal.digest,
    profile: formalDigest(h.profile),
    gaps: terminal.gaps,
  };
}
export function statusSchedule(
  h: Pick<Diagnostic, "input" | "config">,
  read: () => Schedule,
) {
  const input = h.input;
  return {
    read,
    locate(s: Schedule, id: string) {
      const from = location(h, s, id);
      if (
        input.purpose === "diagnostic-transfer" &&
        from !== folder(h.config.batch)
      ) {
        const i = s.manifest.runs.findIndex((row) => row.run === id);
        const prefix = readPin<{ id: string; digest: string }>(
          from,
          id + "-seal",
        );
        check(
          prefix.id === id && prefix.digest === input.prefix[i],
          "DIAGNOSTIC_PREFIX_CHANGED",
        );
      }
      return from;
    },
  };
}
export function diagnosticStatus(batch: string, stop: boolean) {
  const h = loadDiagnostic(batch);
  const value = campaignStatus(
    batch,
    stop,
    statusSchedule(h, () => savedDiagnostic(h)),
  );
  const dir = folder(batch);
  if ("ready" in value) {
    const { ready, ...status } = value;
    return {
      ...status,
      purpose: h.input.purpose,
      version: diagnostic,
      parent: h.input.parent,
      receipt: exists(dir, "diagnostic-receipt")
        ? formalDigest(readPin(dir, "diagnostic-receipt"))
        : null,
    };
  }
  return { ...value, version: diagnostic };
}
async function execute(
  h: Diagnostic,
  owner: LeaseContext,
  command: string,
  ack?: string,
) {
  const { batch, purpose } = h.config;
  const dir = folder(batch);
  const fresh = () => {
    freshDeadline(h.gate.deadline);
    check(
      equal(loadDiagnostic(batch), h) &&
        equal(profile(h.gate), h.profile) &&
        equal(readPin(dir, "work-account"), { auth: h.gate.auth }) &&
        equal(readPin(dir, "work-version"), { returned: h.gate.served }),
      "DIAGNOSTIC_CHANGED",
    );
  };
  const c = {
    dir,
    lease: owner,
    credential: h.gate.credential ?? undefined,
    recheck: fresh,
  };
  check(
    equal(
      h,
      offline(() => derive(h.file, h.seed, false)),
    ),
    "DIAGNOSTIC_HEADER",
  );
  const st = stage(c, "work", (read) => options(h, read));
  const s = st.schedule;
  check(savedDiagnostic(h).schedule === s.schedule, "DIAGNOSTIC_SCHEDULE");
  if (command === "prepare")
    return {
      version: diagnostic,
      batch,
      status: "PREPARED",
      schedule: s.schedule,
      planned: s.manifest.denominators,
    };
  const rows: Row[] = [],
    arrivals = new Set<string>();
  for (const { run } of s.manifest.runs) {
    const from = location(h, s, run);
    if (!exists(from, run + "-seal")) {
      check(from === dir, "DIAGNOSTIC_PREFIX_CHANGED");
      // No later execution may predate this slot. A prepared, frozen, active
      // or even already sealed suffix is a conflict, including after restart.
      untouchedSuffix(
        dir,
        s.manifest.runs.slice(rows.length + 1).map((r) => r.run),
      );
      const group = clusters(rows).at(-1);
      if (group && !group.next && group.length > 1) {
        const hash = formalDigest({ batch, group });
        if (ack !== hash && !exists(dir, "ack-" + hash))
          return {
            version: diagnostic,
            batch,
            status: "PAUSED_FOR_REVIEW",
            group,
            sha256: hash,
          };
        pin(dir, "ack-" + hash, group);
      }
      const v = await work(
        {
          ...c,
          pausePreflight:
            purpose === "preflight" && !rows.some((r) => r.resumed),
        },
        st,
        run,
        command === "resume",
      );
      if (!v) return { version: diagnostic, batch, status: "PAUSED", id: run };
    }
    const row = rowFor(h, s, run, arrivals);
    pin(dir, run + "-metrics", row);
    rows.push(row);
  }
  const terminal = end(h, s, rows);
  pin(dir, "terminal", terminal);
  return {
    version: diagnostic,
    batch,
    status: "WORK_SEALED",
    planned: terminal.planned,
    keys: terminal.keys,
    digest: formalDigest(terminal),
    gaps: terminal.gaps,
    interventions: terminal.interventions,
    clusters: terminal.clusters,
  };
}
export function runDiagnostic(
  command: "preflight" | "prepare" | "transfer" | "run" | "resume",
  value: string,
  ack?: string,
) {
  workLane();
  return lease(area, async (owner) => {
    if (command !== "run" && command !== "resume") {
      const h = offline(() =>
        derive(value, randomBytes(32).toString("hex"), true),
      );
      check(
        h.input.purpose ===
          "diagnostic-" + (command === "prepare" ? "formal" : command),
        "DIAGNOSTIC_PHASE",
      );
      freshDeadline(h.gate.deadline);
      openBatch(h.input.parent.batch);
      const dir = create(h.config.batch);
      link(h.input.parent.batch, h.config.batch, diagnostic, h, true);
      pin(dir, "diagnostic-campaign", h);
      pin(dir, "work-account", { auth: h.gate.auth });
      pin(dir, "work-version", { returned: h.gate.served });
      value = h.config.batch;
    }
    const h = loadDiagnostic(value),
      dir = folder(value);
    openBatch(value);
    check(
      !exists(dir, "terminal") &&
        !exists(dir, "first-error") &&
        (command !== "run" ||
          (h.input.purpose === "diagnostic-formal" &&
            !fs.existsSync(
              formalRoot(savedDiagnostic(h).manifest.runs[0].run),
            ))),
      "DIAGNOSTIC_CLOSED",
    );
    try {
      return await execute(h, owner, command, ack);
    } catch (error) {
      if (!exists(dir, "first-error")) pin(dir, "first-error", safe(error));
      throw error;
    }
  });
}
