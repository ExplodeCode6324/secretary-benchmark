import { freezeChoices, verifyChoice, checkDigest } from "./choices.ts";
import { contained, isolationReport, reconcile } from "./continuation.ts";
import { inspectIsolation } from "./isolation.ts";
import { openBatch, untouchedSuffix } from "./registry.ts";
import { selected, candidates } from "./core.ts";
import {
  workPolicy,
  approvalPolicy,
  opportunityPolicy,
} from "../../v3/pair.ts";
import { compareWSource } from "./lineage.ts";
import fs from "node:fs";
import { formalRoot, replay, verifyFormal } from "../journal.ts";
import type { FrozenFormal } from "../contract.ts";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import {
  lease,
  read,
  repository,
  requireThat as check,
  sha,
  type LeaseContext,
} from "../../../io.ts";
import { sourceFingerprint } from "../../v3/source.ts";
import { formalDigest } from "../contract.ts";
import {
  disabledJudge,
  windowSchedule,
  windowVersion,
  version,
  type WindowOptions,
  type Schedule,
} from "../schedule/index.ts";
import { capacities, checkSelection, core } from "./core.ts";
import {
  area,
  singleHeader,
  create,
  disabled,
  external,
  folder,
  pin,
  safe,
  validate,
} from "./store.ts";
import {
  conditions,
  controls,
  exists,
  readPin,
  recorded,
  stage,
  stop,
  summary,
  work,
  type Context,
  type ReadArms,
  type Variant,
} from "./work.ts";
import { auditArm, stockExclusion } from "./audit.ts";

function begin(file: string) {
  const input = external(file);
  requireUnretiredWindow(input.config.batch);
  check(Date.parse(input.config.deadline) > Date.now(), "FORMAL_EXPIRED");
  const source = sourceFingerprint();
  check(source.v3.commit === core, "FORMAL_HOST_CORE");
  const capacity = capacities(input.config.coreRoot);
  const choices = freezeChoices();
  checkDigest(choices, input.config);
  const dir = create(input.config.batch);
  const header = {
    ...input,
    choices,
    source,
    capacity,
    seed: randomBytes(32).toString("hex"),
  };
  pin(dir, "window", header);
  return header;
}
export type WindowHeader = ReturnType<typeof begin>;
export function load(batch: string) {
  const dir = folder(batch);
  singleHeader(dir, "window");
  const header = readPin<WindowHeader>(dir, "window");
  const cfg = validate(header.config);
  if (header.choices) checkDigest(header.choices, cfg);
  check(
    cfg.batch === batch &&
      header.digest === formalDigest(cfg) &&
      (header.source.v3.commit === core ||
        (!header.choices &&
          legacy.has(batch) &&
          header.source.v3.commit ===
            "bc3dd949ab000e43e23d4339ffe3e0b3f53b4e81")),
    "FORMAL_HOST_HEADER",
  );
  return header;
}
export function ids(batch: string) {
  folder(batch);
  return [
    batch + "-stock.window.W-prokbot",
    batch + "-pair.window.W-secretary",
    batch + "-pair.window.W-prokbot",
  ];
}
export function phaseOptions(
  h: WindowHeader,
  name: "stock" | "pair",
  variant: Variant,
  evidence: string | null,
  readArms?: ReadArms,
): WindowOptions {
  const { batch, route, semanticTime, deadline } = h.config;
  const bound = conditions(
    h.source.sha256,
    variant,
    {
      name,
      evidence,
      input: h.digest,
      capacity: h.capacity,
      choices: h.choices.digest,
    },
    disabledJudge,
    readArms,
  );
  verifyChoice(h.choices, variant, bound.arms.prokbot);
  return {
    batch: batch + "-" + name,
    purpose: "window",
    route,
    seed: h.seed,
    semanticTime,
    deadline,
    ...controls,
    conditions: bound,
  };
}
export function contract(s: Schedule, variant: Variant, h: WindowHeader) {
  const m = s.manifest,
    p = m.conditions.arms.prokbot;
  if (h.choices) verifyChoice(h.choices, variant, p);
  check(
    !m.diagnostic &&
      m.version === version &&
      m.windowVersion === windowVersion &&
      m.purpose === "window" &&
      m.conditions.source === h.source.sha256 &&
      m.conditions.judge === disabledJudge &&
      equal(m.route, h.config.route) &&
      p.prokbotBuild?.variant === variant &&
      p.permissions.includes("resource-pages-v2") &&
      m.workPolicy === workPolicy &&
      m.approvalPolicy === approvalPolicy &&
      m.opportunityPolicy === opportunityPolicy &&
      m.timing.deadline === h.config.deadline &&
      m.timing.maxDurationMs === controls.maxDurationMs &&
      m.timing.maxSteps === controls.maxSteps &&
      p.profile.roles[0].effectiveWindow === selected.window &&
      m.runs.every(
        (r) =>
          r.actions.length === 34 &&
          r.inputs === s.materials &&
          r.cuts.length === 2 &&
          r.cuts.every((c) => c.sources.length === 12),
      ),
    "FORMAL_W_CONTRACT",
  );
}
export function stopped(
  dir: string,
  name: string,
  h: WindowHeader,
  variant: Variant,
) {
  const saved = readPin<{
    options: WindowOptions;
    manifest: unknown;
    schedule: string;
  }>(dir, name + "-manifest");
  const s = windowSchedule(saved.options);
  check(
    saved.schedule === s.schedule &&
      equal(saved.manifest, s.manifest) &&
      saved.options.seed === h.seed &&
      saved.options.batch === h.config.batch + "-" + name &&
      saved.options.semanticTime === h.config.semanticTime &&
      saved.options.deadline === h.config.deadline,
    "FORMAL_W_MANIFEST",
  );
  contract(s, variant, h);
  return s;
}
export function admission(h: WindowHeader, dir: string, stock: Schedule) {
  const [id] = ids(h.config.batch);
  const v = recorded(dir, id, stock);
  const receipt = (name: string) => {
    const ref = v.refs.findLast((r) => r.source === "prokbot." + name);
    check(ref && "value" in ref.content, "FORMAL_STOCK_STOP");
    return v.json(ref.content.value) as {
      project: string;
      stopped?: boolean;
      counts?: { containers: number; networks: number };
    };
  };
  const boot = receipt("start"),
    shutdown = receipt("stop"),
    closed = receipt("closed");
  check(
    boot.project &&
      shutdown.project === boot.project &&
      closed.project === boot.project &&
      shutdown.stopped === true &&
      closed.stopped === true &&
      shutdown.counts?.containers === 0 &&
      shutdown.counts.networks === 0,
    "FORMAL_STOCK_STOP",
  );
  const rejection = stockExclusion(v);
  const variant: Variant = rejection ? "native-budget-v1" : "original";
  const excluded: { window: number; reason: string; evidence: string }[] =
    selected.expansion
      ? [
          {
            window: candidates[0],
            reason: selected.expansion.reason,
            evidence: selected.expansion.evidence,
          },
        ]
      : [];
  if (rejection) {
    check(
      rejection.sent === 0 && rejection.window === selected.window,
      "FORMAL_STOCK_WINDOW",
    );
    excluded.push({
      window: rejection.window,
      reason: rejection.reason,
      evidence: rejection.evidence,
    });
  }
  return { variant, excluded, rejection, digest: v.digest };
}
function snapshot<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
/** Both fake and live runs use this reader. The fixture has no selection output. */
export function windowReport(
  batch: string,
  expected?: string,
  historical = false,
) {
  disabled();
  const dir = folder(batch),
    h = load(batch);
  const sourceNow = sourceFingerprint();
  if (historical) {
    check(expected, "FORMAL_W_PIN");
    compareWSource(h.source, sourceNow);
  }
  check(
    (historical || equal(sourceNow, h.source)) &&
      equal(capacities(h.config.coreRoot), h.capacity),
    "FORMAL_W_SOURCE",
  );
  const stock = stopped(dir, "stock", h, "original");
  const first = admission(h, dir, stock);
  check(equal(first, readPin(dir, "admission")), "FORMAL_W_ORDER");
  const pair = stopped(dir, "pair", h, first.variant);
  check(
    pair.materials === stock.materials &&
      equal(pair.manifest.timing, stock.manifest.timing),
    "FORMAL_W_PAIR_DRIFT",
  );
  const { config, source } = h;
  const verified = pair.manifest.runs.map((row) =>
    recorded(dir, row.run, pair),
  );
  const live = config.route.kind === "go";
  const account = readPin<{ auth: FrozenFormal["auth"] }>(
    dir,
    "work-account",
  ).auth;
  check(
    !!account === live &&
      verified.every((v) => equal(v.frozen.auth, account)) &&
      equal(recorded(dir, ids(batch)[0], stock).frozen.auth, account),
    "FORMAL_W_ACCOUNT",
  );
  if (h.choices) {
    const idsSeen = new Set<string>();
    for (const [i, id] of ids(batch).entries())
      contained(reconcile(dir, id, i ? pair : stock, account, idsSeen).audit);
  }
  const arms = verified.map((v) => auditArm(v, pair));
  const issues = arms.flatMap((a) =>
    a.issues.map((issue) => a.arm + "." + issue),
  );
  const servedVersion = arms[0].returned;
  check(
    arms[1].returned === servedVersion &&
      readPin<{ returned: string }>(dir, "work-version").returned ===
        servedVersion,
    "FORMAL_SERVICE_VERSION_DRIFT",
  );
  const decision = snapshot({
    version,
    workload: windowVersion,
    workPolicy,
    approvalPolicy,
    opportunityPolicy,
    candidates,
    expansion: selected.expansion,
    deadline: config.deadline,
    batch,
    source,
    live,
    capacity: h.capacity,
    stock: stock.schedule,
    pair: pair.schedule,
    admission: first,
    servedVersion,
    issues,
    arms,
  });
  const digest = formalDigest(decision);
  if (expected) check(digest === expected, "FORMAL_W_DECISION_DRIFT");
  if (historical)
    check(equal(readPin(dir, "decision"), decision), "FORMAL_W_DECISION_DRIFT");
  else pin(dir, "decision", decision);
  const accepted = live && !issues.length;
  const result = {
    batch,
    status: issues.length ? "INCOMPLETE" : live ? "SELECTED" : "FIXTURE_ONLY",
    decision: digest,
    variant: first.variant,
    servedVersion,
    live,
    window: selected.window,
    candidates,
    workPolicy,
    approvalPolicy,
    opportunityPolicy,
    issues,
    arms: arms.map((a) => ({
      arm: a.arm,
      digest: a.digest,
      routes: a.routes,
      calls: a.calls.length,
      approvals: a.approvals,
      peak: a.capacity.peak,
      missing: a.capacity.missing,
      roles: a.roles,
    })),
  };
  if (!accepted) return result;
  const { label, closed, configuration } = h.capacity.at(-1)!;
  const selection = {
    version,
    purpose: "W",
    track: "private",
    run: batch,
    core,
    benchmark: source.benchmark,
    configuration,
    window: selected.window,
    workload: windowVersion,
    workPolicy,
    opportunityPolicy,
    identity: account!.identity,
    deadline: config.deadline,
    candidates,
    expansion: selected.expansion,
    variant: first.variant,
    servedVersion,
    materials: pair.materials,
    opportunities: formalDigest(pair.manifest.runs[0].opportunities),
    decision: digest,
    evidence: { secretary: arms[0].digest, prokbot: arms[1].digest },
    excluded: first.excluded,
    coreCapacity: { label, closed },
  };
  const selectionHash = checkSelection(selection);
  if (historical)
    check(
      equal(readPin(dir, "selection"), selection),
      "FORMAL_W_SELECTION_DRIFT",
    );
  else pin(dir, "selection", selection);
  return {
    ...result,
    selectionHash,
    selectionFile: path.relative(repository, path.join(dir, "selection.json")),
  };
}
/** Both paths require a separate expected digest, including an immediate
 * dispatch stop. A self-verified seal cannot mint a window verdict. */
export function stoppedIsolation(
  v: ReturnType<typeof verifyFormal>,
  s: Schedule,
) {
  check(v.pinned && v.seal.result === "INCOMPLETE", "FORMAL_W_FAILED_PIN");
  return isolationReport(inspectIsolation(v, s));
}
async function dispatch(
  h: WindowHeader,
  owner: LeaseContext,
  resuming: boolean,
  stockOnly: boolean,
) {
  const { config } = h;
  check(Date.parse(config.deadline) > Date.now(), "FORMAL_EXPIRED");
  const dir = folder(config.batch);
  const c: Context = {
    dir,
    lease: owner,
    credential: config.credential,
    recheck() {
      check(
        equal(h, load(config.batch)) && external(h.file).digest === h.digest,
        "FORMAL_HOST_INPUT_DRIFT",
      );
    },
  };
  check(
    equal(h.source, sourceFingerprint()) &&
      equal(h.capacity, capacities(config.coreRoot)),
    "FORMAL_W_SOURCE",
  );
  check(equal(h.choices, freezeChoices()), "FORMAL_VARIANT_DRIFT");
  const [stockId, ...pairIds] = ids(config.batch);
  const stock = stage(c, "stock", (readArms) =>
    phaseOptions(h, "stock", "original", null, readArms),
  );
  contract(stock.schedule, "original", h);
  if (!exists(dir, stockId + "-seal")) untouchedSuffix(dir, pairIds);
  const status = await work(c, stock, stockId, resuming);
  if (!status) return { batch: config.batch, status: "PAUSED", id: stockId };
  if (status.failure?.reason === "FORMAL_QUOTA_BLOCKED")
    return { batch: config.batch, status: "INCOMPLETE", ...summary(stockId) };
  const arrivals = new Set<string>();
  contained(
    reconcile(dir, stockId, stock.schedule, status.frozen.auth, arrivals).audit,
  );
  const first = admission(h, dir, stock.schedule);
  pin(dir, "admission", first);
  if (stockOnly)
    return {
      batch: config.batch,
      status: "STOCK_CHECKED",
      next: "resume",
      ...first,
    };
  // A fresh schedule and two untouched domains, even if the original probe happens to pass.
  const pair = stage(c, "pair", (readArms) =>
    phaseOptions(
      h,
      "pair",
      first.variant,
      formalDigest(readPin(dir, "admission")),
      readArms,
    ),
  );
  contract(pair.schedule, first.variant, h);
  check(
    pair.schedule.materials === stock.schedule.materials,
    "FORMAL_W_MATERIALS",
  );
  for (const [i, id] of pairIds.entries()) {
    if (!exists(dir, id + "-seal")) untouchedSuffix(dir, pairIds.slice(i + 1));
    const sealed = await work(c, pair, id, resuming);
    if (!sealed) return { batch: config.batch, status: "PAUSED", id };
    if (sealed.seal.result !== "COMPLETE")
      return {
        batch: config.batch,
        status: "INCOMPLETE",
        ...summary(id),
        ...stoppedIsolation(sealed, pair.schedule),
        resumable: false,
      };
    contained(
      reconcile(dir, id, pair.schedule, status.frozen.auth, arrivals).audit,
    );
  }
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  try {
    return windowReport(config.batch);
  } finally {
    delete process.env.BENCHMARK_DISABLE_TARGET;
  }
}
/** The two abandoned W3 domains have independently published stock and
 * failed-pair seal pins. No private config, credential, controller or S
 * checkout is needed to inspect them. No manifest or dispatch handle escapes. */
const abandoned = new Map([
  [
    "issue8-w-20261214-01",
    [
      "49d5140afde31ad63b48485a779f3d98b88eefeac39dff2c4586c39e47da8802",
      "51df4f976f3ddbaf2db76551aa15803dd1f67a01c47c422c500e2b35750b594b",
      "a236e2ba8b40e59654a6550e6aa29547b6ebd05a",
    ],
  ],
  [
    "issue8-w-20261214-02",
    [
      "3322664be5d1fffcc683ccdef454df9c6f13aa315e39a6b18f2d183766c8d992",
      "c7ececcee1c7c7b2f437ae70f600c846f415582ee7b6e8c5ca8eeaf04dbef8e5",
      "2653e9f59f5cf44bf445612e130d6510e602d43f",
    ],
  ],
]);
// W03 and W04 remain readable on their P4 and P5 checkouts respectively.
const legacy = new Set([
  ...abandoned.keys(),
  "issue8-w-20261214-03",
  "issue8-w-20261215-04",
  "issue8-w-20261215-05",
  "issue8-w-20261215-06",
]);
// Retirement is independent of local folders. Keep W07 and W08 private
// names out of source and their digests out of legacy reader exceptions.
const retired = new Set([
  ...Array.from(legacy, sha),
  "0f93cf72dc1f8c90db17c376d8069e952da77f4ce498b93ce0855e0a06895c9f",
  "890ac061de5cbfdba75104c1139ddbd41dcc6a9a59726fb1d578842696e46889",
]);
export function requireUnretiredWindow(batch: string) {
  check(!retired.has(sha(batch)), "FORMAL_RETIRED_CAMPAIGN");
}

/** A quarantined failed pair can never mint a selection. Verify the original
 * source and independent seal only, without touching or updating host pins. */
export function readWindow(batch: string, expected: string) {
  disabled();
  const dir = folder(batch);
  const prior = abandoned.get(batch);
  if (prior) {
    const [stock, id] = ids(batch);
    check(expected === prior[1], "FORMAL_W_PIN");
    const a = verifyFormal(formalRoot(stock), prior[0]),
      b = verifyFormal(formalRoot(id), expected);
    check(
      a.frozen.spec.plan.run === stock &&
        b.frozen.spec.plan.run === id &&
        equal(a.frozen.auth, b.frozen.auth) &&
        stockExclusion(a)?.sent === 0 &&
        b.state === "FAILED" &&
        b.seal.result === "INCOMPLETE" &&
        b.frozen.spec.plan.profile.roles[0].effectiveWindow === 100000,
      "FORMAL_W_FAILED_SCOPE",
    );
    return {
      version: "issue8-private-pair-v1",
      source: prior[2],
      batch,
      status: "INCOMPLETE",
      resumable: false,
      ...summary(id),
      recovery: b.seal.recovery,
    };
  }
  for (const id of ids(batch).slice(1)) {
    const root = formalRoot(id);
    if (!exists(root, "seal")) continue;
    const h = replay(root);
    if (h.state !== "FAILED") continue;
    const v = verifyFormal(root, expected);
    const header = load(batch);
    const { sha256, ...source } = header.source;
    const stock = stopped(dir, "stock", header, "original");
    const first = admission(header, dir, stock);
    const pair = stopped(dir, "pair", header, first.variant);
    const failure = exists(dir, id + "-failure")
      ? readPin<{ first: unknown }>(dir, id + "-failure")
      : null;
    check(
      sha(JSON.stringify(source)) === sha256 &&
        equal(first, readPin(dir, "admission")) &&
        stock.materials === pair.materials &&
        v.seal.result === "INCOMPLETE" &&
        equal(v.frozen, readPin<FrozenFormal>(dir, id + "-freeze")) &&
        equal(v.frozen.spec, pair.select(id).spec) &&
        equal(
          v.frozen.auth,
          readPin<{ auth: unknown }>(dir, "work-account").auth,
        ) &&
        (!failure || equal(failure.first, v.failure)),
      "FORMAL_W_FAILED_SCOPE",
    );
    if (exists(dir, id + "-seal")) recorded(dir, id, pair);
    return {
      version,
      batch,
      source: source.benchmark,
      status: "INCOMPLETE",
      ...stoppedIsolation(v, pair),
      resumable: false,
      ...summary(id),
      recovery: v.seal.recovery,
      host: exists(dir, "first-error") ? readPin(dir, "first-error") : null,
    };
  }
  return windowReport(batch, expected, true);
}
export function windowStatus(batch: string, requestStop = false) {
  const h = load(batch),
    dir = folder(batch);
  const domainIds = ids(batch);
  if (requestStop) {
    requireUnretiredWindow(batch);
    check(h.choices, "FORMAL_RETIRED_CAMPAIGN");
    openBatch(batch);
    return stop(domainIds);
  }
  return {
    batch,
    source: h.source.benchmark,
    route: h.config.route.kind,
    header: sha(read(path.join(dir, "window.json"))),
    switchDigest: h.choices?.digest ?? null,
    runs: domainIds.map(summary),
    decision: exists(dir, "decision")
      ? formalDigest(readPin(dir, "decision"))
      : null,
    selection: exists(dir, "selection")
      ? sha(JSON.stringify(readPin(dir, "selection")))
      : null,
    first: exists(dir, "first-error") ? readPin(dir, "first-error") : null,
  };
}
export function runWindow(
  input: { file: string; stockOnly?: boolean } | { resume: string },
) {
  check(
    process.env.BENCHMARK_DISABLE_JUDGE === "1" &&
      !process.env.BENCHMARK_DISABLE_TARGET,
    "FORMAL_HOST_LANE",
  );
  if ("resume" in input) requireUnretiredWindow(input.resume);
  return lease(area, async (owner) => {
    const h = "file" in input ? begin(input.file) : load(input.resume);
    const dir = folder(h.config.batch);
    openBatch(h.config.batch);
    check(!exists(dir, "decision"), "FORMAL_W_SEALED");
    if ("resume" in input) {
      for (const id of ids(input.resume).slice(1)) {
        const root = formalRoot(id);
        if (fs.existsSync(root))
          check(replay(root, true).state !== "FAILED", "FORMAL_W_QUARANTINED");
      }
    }
    check(h.choices && !exists(dir, "first-error"), "FORMAL_RETIRED_CAMPAIGN");
    try {
      return await dispatch(
        h,
        owner,
        "resume" in input,
        "file" in input && !!input.stockOnly,
      );
    } catch (error) {
      if (!exists(dir, "first-error")) pin(dir, "first-error", safe(error));
      throw error;
    }
  });
}
