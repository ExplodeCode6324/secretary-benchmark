/** Host-only H1. Nothing returned by this module is a target delivery. */
import { lstatSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  deploymentGuard,
  inventory,
  readJSON,
  repository,
  requireThat as check,
  sha,
} from "../../../io.ts";
import { compile } from "../../v2/config.ts";
import type {
  Branch,
  ScheduledRun,
  CrossObservation,
} from "../../v2/contract.ts";
import { compilePrivate } from "../../v3/grading/compiler.ts";

const selected = ["secretary", "prokbot"] as const;
// #7 G full commitments. The subset preserves the original C3 rotation as a subsequence.
const fullInputs =
  "a61fa04fbbfa2af8ac5ceda8e83eccc5f3c4869e0ff8592bc297e58360607b04";
const pairInputs =
  "58a73c1f194aa03a4a3f61875c93b7255ec80a5eaee4872fa489c9adf0e2d005";
const scorer =
  "59f72fc7e9f597175f9fbdc47910d3167956738eae29ae8ed1b9385b82a63845";
// Secretary 9e58f19, A1 coverage.json, SHA-256(JSON.stringify(items.map(i=>i.id))).
const a1Ids =
  "6abd90a8b3fd2eec379dc6a32d2b9828907fadceb10f69f813b2d999452a4dc7";

type Id = { id: string };
type Source = {
  episode: string;
  input_id: string;
  route: string;
  source: unknown;
};
type Episode = {
  public_code: string;
  timeline: (Id & { kind: string; route: string; source: unknown })[];
  grounding: { assertions: Id[] };
  effects?: Id[];
};
type Revision = {
  qid: string;
  c1_prompt: string;
  c2_prompt: string;
  prompt_changed: boolean;
  c1_det_count: number;
  c2_det_count: number;
  c1_branch: string;
  c2_branch: string;
  grounding_status: string;
  disposition: string;
};
type Coverage = Id & { type: string; items: string[]; rule?: string };
const ids = (rows: Id[]) => rows.map((r) => r.id);
const sameIds = (a: string[], b: string[]) =>
  equal([...a].sort(), [...b].sort());
function counts(labels: string[]) {
  return Object.fromEntries(
    [...new Set(labels)]
      .sort()
      .map((k) => [k, labels.filter((v) => v === k).length]),
  );
}

function authenticate(root: string) {
  deploymentGuard(repository, root);
  const files = inventory(root);
  for (const name of ["", ...files.map((f) => f.path)]) {
    const st = lstatSync(join(root, name));
    check(
      st.uid === process.getuid?.() &&
        (st.mode & 0o7777) === (st.isDirectory() ? 0o700 : 0o600),
      "H1_PRIVATE_MODE",
    );
  }
  const full = compilePrivate(root);
  const members = files.filter((f) => f.kind === "file");
  check(
    members.length === 74 &&
      Object.keys(full.hashes).length === 74 &&
      members.every((m) => full.hashes[m.path] === m.sha256),
    "H1_INVENTORY",
  );
  check(
    full.inputs === fullInputs &&
      full.scorer === scorer &&
      full.versions.c2 === "v2-c2-r2" &&
      full.versions.c3 === "v1-c3-r5",
    "H1_PACKAGE_DRIFT",
  );
  check(full.tier.status === "PASS", "H1_M4_CONTRACT");
  const pair = compilePrivate(root, { arms: [...selected] });
  check(
    pair.inputs === pairInputs &&
      pair.scorer === scorer &&
      equal(
        pair.runs,
        full.runs.filter((r) => r.arm !== "pi"),
      ) &&
      equal(
        pair.cross,
        full.cross.filter((c) => c.arm !== "pi"),
      ),
    "H1_SUBSET_DRIFT",
  );
  return { pair, members };
}

function sources(root: string) {
  const get = (name: string) => readJSON(join(root, "b2", name + ".json"));
  const b = get("package");
  check(b.version === "v2-r3" && b.episodes.length === 12, "H1_B2_VERSION");
  const source: Source[] = get("source-map").inputs;
  const episodes = new Map<string, Episode>();
  const used = new Set<string>();
  for (const { public_code } of b.episodes) {
    const ep: Episode = get("episodes/" + public_code);
    check(ep.public_code === public_code, "H1_EPISODE");
    episodes.set(public_code, ep);
    for (const input of ep.timeline.filter((s) => s.kind === "input")) {
      const key = public_code + "/" + input.id;
      const row = source.find(
        (s) => s.episode === public_code && s.input_id === input.id,
      );
      check(
        !used.has(key) &&
          row &&
          row.route === input.route &&
          equal(row.source, input.source),
        "H1_SOURCE_MAP",
      );
      used.add(key);
    }
  }
  check(
    episodes.size === 12 && used.size === 275 && source.length === used.size,
    "H1_SOURCE_COUNT",
  );
  const synthetic = get("synthetic-register");
  const registered = new Set<string>(
    [...synthetic.items, ...synthetic.declarations].map((r) => r.synthetic_id),
  );
  const assumptions = ids(get("assumptions").items);
  const checkpoints: {
    episode: string;
    checkpoint: string;
    probe_time: { at: string };
    visibility: {
      visible_inputs: string[];
      hidden_inputs: string[];
      visible_resources: Id[];
      future_guard_hits: unknown[];
    };
  }[] = get("visibility").checkpoints;
  const visited = new Set<string>();
  function inspect(branch: Branch) {
    const ep = episodes.get(branch.episode);
    check(ep, "H1_BRANCH_EPISODE");
    const inputs: string[] = [],
      resources: string[] = [],
      boundaries: string[] = [];
    return branch.steps.flatMap((step) => {
      if (step.kind === "input") inputs.push(step.input.id);
      if (step.kind === "resource") {
        check(
          step.resource.afterInputs === inputs.length,
          "H1_RESOURCE_CUTOFF",
        );
        resources.push(step.resource.id);
      }
      if (step.kind === "boundary") boundaries.push(step.boundary.id);
      if (step.kind !== "checkpoint") return [];
      const cp = step.checkpoint;
      const original = checkpoints.find(
        (c) => c.episode === branch.episode && c.checkpoint === cp.id,
      );
      const v = original?.visibility;
      check(
        v &&
          original.probe_time.at === cp.probeTime &&
          !v.future_guard_hits.length &&
          cp.afterInputs === inputs.length &&
          equal(inputs, v.visible_inputs) &&
          sameIds(resources, ids(v.visible_resources)),
        "H1_VISIBILITY",
      );
      visited.add(cp.id);
      const valid = new Set([
        ...inputs,
        ...resources,
        ...boundaries,
        ...ids(ep.grounding.assertions),
        ...ids(ep.effects ?? []),
        ...registered,
        ...assumptions,
      ]);
      return cp.items.map((qid) => {
        const item = branch.items.find((q) => q.qid === qid);
        check(
          item &&
            item.branch === branch.id &&
            item.checkpoint === cp.id &&
            item.episode === branch.episode &&
            item.probe_time === cp.probeTime &&
            item.visible_inputs === inputs.length &&
            item.hidden_inputs === v.hidden_inputs.length &&
            item.track === branch.track &&
            item.loadTier === branch.loadTier,
          "H1_ITEM_BINDING",
        );
        const refs = item.evidence_refs as string[];
        check(
          refs.every((r) => valid.has(r)) &&
            (item.resources as string[]).every((r) => resources.includes(r)) &&
            (item.reference as { assumptions: string[] }).assumptions.every(
              (r) => assumptions.includes(r) && refs.includes(r),
            ),
          "H1_SOURCE_VISIBILITY",
        );
        return {
          qid,
          branch: branch.id,
          checkpoint: cp.id,
          probeTime: cp.probeTime,
          visibleInputs: inputs.length,
          visibleResources: [...resources],
          evidenceRefs: refs,
        };
      });
    });
  }
  return { inspect, visited };
}

function keyList(
  runs: ScheduledRun[],
  branches: Branch[],
  cross: CrossObservation[],
  repeats: number,
) {
  const rows = runs.flatMap((run) =>
    branches
      .find((b) => b.id === run.branch)!
      .items.map(({ qid }) => ({
        qid,
        arm: run.arm,
        repeat: run.repeat,
        run: run.id,
      })),
  );
  const keys = [
    ...rows,
    ...cross.map(({ qid, arm, repeat }) => ({ qid, arm, repeat, run: null })),
  ];
  check(
    new Set(keys.map((k) => JSON.stringify([k.arm, k.repeat, k.qid]))).size ===
      keys.length,
    "H1_DUPLICATE_OBSERVATION",
  );
  for (const branch of new Set(runs.map((r) => r.branch))) {
    const order = runs
      .filter((r) => r.branch === branch)
      .map((r) => [r.arm, r.repeat]);
    check(
      equal(
        order,
        repeats === 1
          ? [
              ["secretary", 1],
              ["prokbot", 1],
            ]
          : [
              ["secretary", 1],
              ["prokbot", 1],
              ["prokbot", 2],
              ["secretary", 2],
              ["secretary", 3],
              ["prokbot", 3],
            ],
      ),
      "H1_ROTATION",
    );
  }
  return keys;
}

export function auditPrivateMaterials(directory: string) {
  const root = resolve(directory);
  check(
    directory === root || directory === relative(repository, root),
    "H1_NONCANONICAL",
  );
  const { pair: p, members } = authenticate(root);
  const get = (name: string) => readJSON(join(root, name + ".json"));
  const offline = {
    provider: "offline",
    model: "unused",
    endpoint: "http://127.0.0.1",
  };
  const pilot = compile({
    schema: "measurement-v2",
    phase: "E1",
    work: offline,
    judge: offline,
    b2: join(root, "b2"),
    c2: join(root, "c2"),
    c3: join(root, "c3"),
    arms: [...selected],
  });
  const { inspect, visited } = sources(root);
  const bindings = p.branches.flatMap(inspect);
  const { items, controls } = p.pkg;
  const cross = p.cross.filter((c) => c.arm === "secretary" && c.repeat === 1);
  const qids = [...bindings, ...cross].map((b) => b.qid);
  check(
    p.branches.length === 36 &&
      visited.size === 51 &&
      bindings.length === 133 &&
      cross.length === 2 &&
      new Set(qids).size === 135 &&
      sameIds(
        qids,
        items.map((i) => i.qid),
      ),
    "H1_PARTITION",
  );
  check(
    controls.flatMap((c) => c.expected_item_outcomes).length === 42 &&
      equal(
        counts(
          items.flatMap((i) => i.grading.deterministic.map((d) => d.kind)),
        ),
        { exact_token: 67, effect: 5 },
      ),
    "H1_CONTROLS",
  );
  const instruments = counts(items.map((q) => q.instrument));
  const tracks = counts(items.map((q) => q.track)),
    loads = counts(items.map((q) => String(q.load_tier)));
  const denominators = get("c3/denominators");
  check(
    equal(instruments, { question: 127, action: 1, effect: 2, mechanism: 5 }) &&
      equal(tracks, denominators.by_track) &&
      equal(loads, denominators.by_load),
    "H1_COUNTS",
  );
  const entries: Coverage[] = get("c2/coverage").entries;
  check(
    sha(JSON.stringify(ids(entries))) === a1Ids &&
      items.every((q) => q.capabilities.every((a) => ids(entries).includes(a))),
    "H1_A1",
  );
  const coverage = entries.map(({ id, type, items: declared, rule }) => {
    const tagged = items
      .filter((q) => q.capabilities.includes(id))
      .map((q) => q.qid);
    // C2 TRK-R rule indexes the R partition. Its literal tag occurs on TRK-SEP.
    const indexed =
      id === "TRK-R"
        ? items.filter((i) => i.track === "R").map((i) => i.qid)
        : tagged;
    const c3 = denominators.capability_entries[id];
    check(
      sameIds(indexed, declared) &&
        equal(declared, c3.items) &&
        c3.type === type &&
        c3.observations_per_arm_repeat === indexed.length,
      "H1_TAG_BINDING",
    );
    return { id, type, tagged, indexed, hasRule: !!rule };
  });
  const changes = get("c2/item-dispositions"),
    prior: Revision[] = changes.items;
  const revisions = items.map((q) => {
    const d = prior.find((r) => r.qid === q.qid);
    check(
      d &&
        d.c2_prompt === q.prompt &&
        d.c2_branch === q.branch &&
        d.c2_det_count === q.grading.deterministic.length &&
        d.prompt_changed === (d.c1_prompt !== q.prompt),
      "H1_C2_REVISION",
    );
    return {
      qid: q.qid,
      promptChanged: d.prompt_changed,
      branchChanged: d.c1_branch !== d.c2_branch,
      checksBefore: d.c1_det_count,
      checksAfter: d.c2_det_count,
      grounding: d.grounding_status,
      disposition: d.disposition,
    };
  });
  const decisions = get("c2/r1-dispositions").findings.map(
    (d: { finding_id: string; status: string }) => ({
      id: d.finding_id,
      status: d.status,
    }),
  );
  const sync = get("c3/manifest").c2_contract_sync.map(
    (d: { id: string; status: string }) => ({ id: d.id, status: d.status }),
  );
  check(
    prior.length === 135 &&
      revisions.filter((r) => r.promptChanged).length ===
        changes.summary.prompts_revised &&
      changes.summary.unresolved_material_disputes === 0 &&
      decisions.length === 11 &&
      sync.length === 5,
    "H1_REVISION_COUNT",
  );
  const conditions = items.map((q) => {
    const local = bindings.find((b) => b.qid === q.qid),
      across = cross.find((c) => c.qid === q.qid);
    if (across)
      check(equal(across.computedOver, q.evidence_refs), "H1_CROSS_SOURCES");
    return {
      qid: q.qid,
      episode: q.episode,
      track: q.track,
      load: q.load_tier,
      instrument: q.instrument,
      capabilities: q.capabilities,
      binding: local ?? null,
      computedOver: across?.computedOver ?? null,
      contractSha256: sha(JSON.stringify([q.prompt, q.reference, q.grading])),
    };
  });
  const frozen = get("c3/block-schedule").blocks.flatMap(
    (block: { runs: unknown[] }) => block.runs,
  );
  check(
    frozen.length === 324 &&
      frozen.every(
        (r: { fresh_state: boolean; score_visible: boolean }) =>
          r.fresh_state === true && r.score_visible === false,
      ) &&
      get("c3/e1-plan").runs.every(
        (r: { fresh_state: boolean }) => r.fresh_state === true,
      ),
    "H1_FRESH_STATE",
  );
  const preflight = keyList(pilot.runs, pilot.branches, pilot.cross, 1);
  const formal = keyList(p.runs, p.branches, p.cross, 3);
  check(
    preflight.length === 56 &&
      pilot.runs.length === 12 &&
      formal.length === 810 &&
      p.runs.length === 216 &&
      p.cross.length === 12,
    "H1_PLAN",
  );
  return {
    version: "issue8-private-materials-pair-v1",
    inputs: p.inputs,
    scorer: p.scorer,
    fullInputs,
    versions: { b2: "v2-r3", ...p.versions },
    selected: [...selected],
    members,
    coverage,
    conditions,
    instruments,
    tracks,
    loads,
    revisions,
    decisions,
    sync,
    weakSourceCount: changes.summary.explicit_weak_source_gaps.length,
    preflight: { runs: pilot.runs, keys: preflight },
    formal: { runs: p.runs, keys: formal },
  };
}
