import { requireThat as check } from "../../../io.ts";
import type { Status } from "../../v3/contract.ts";
import { formalDigest as hash } from "../contract.ts";
import { version } from "./profile.ts";
import type { Arm } from "./source.ts";

type Result = {
  version: string;
  run: string;
  batch: string;
  arm: Arm;
  key: string;
  conditionSha256: string;
  batchIdentity: string | null;
  returnedVersion: string;
  qid: string;
  repeat: number;
  episode: string;
  branch: string;
  instrument: string;
  track: string;
  load: string;
  order: string;
  position: string;
  rolling: string;
  capabilities: string[];
  taskMode?: "default" | "strict";
  family: string;
  status: Status;
  executed: boolean;
  observable: boolean;
  gradingMissing: boolean;
  interruption: string | null;
};
const judged = (r: Result) => r.status === "FAIL" || r.status === "PASS";
const ratio = (n: number, d: number) => ({
  numerator: n,
  denominator: d,
  value: d ? n / d : null,
});
function groups<T>(rows: T[], labels: (x: T) => string[]) {
  const table = new Map<string, T[]>();
  for (const row of rows)
    for (const label of new Set(labels(row))) {
      const values = table.get(label) ?? [];
      values.push(row);
      table.set(label, values);
    }
  return table;
}
const statistics = [
  "PASS",
  "FAIL",
  "UNRESOLVED",
  "NOT_TESTED",
  "UNADAPTED",
  "PREREQUISITE_NOT_MET",
  "CONTRACT_ERROR",
  "INFRASTRUCTURE_FAILURE",
];
function absolute(rows: Result[]) {
  const planned = rows.length,
    adjudicable = rows.filter(judged).length,
    pass = rows.filter((r) => r.status === "PASS").length;
  const executed = rows.filter((r) => r.executed).length;
  return {
    planned,
    executed,
    observable: rows.filter((r) => r.observable).length,
    adjudicable,
    executionMissing: planned - executed,
    gradingMissing: rows.filter((r) => r.gradingMissing).length,
    counts: Object.fromEntries(
      statistics.map((s) => [s, rows.filter((r) => r.status === s).length]),
    ),
    interruptions: Object.fromEntries(
      ["PROVIDER", "PAUSED", "FACILITY"].map((s) => [
        s,
        rows.filter((r) => r.interruption === s).length,
      ]),
    ),
    passAmongAdjudicable: ratio(pass, adjudicable),
    coverage: ratio(adjudicable, planned),
    passAmongPlanned: ratio(pass, planned),
  };
}
function repeatStability(rows: Result[]) {
  const entries = [...groups(rows, (r) => [r.qid]).values()].map((group) => {
    const statuses = [1, 2, 3].map(
      (i) => group.find((r) => r.repeat === i)?.status ?? null,
    );
    const n = group.filter(judged).length;
    return {
      version,
      run: group[0].batch,
      arm: group[0].arm,
      qid: group[0].qid,
      statuses,
      complete: n === 3,
      missing: 3 - n,
      flipped: statuses.includes("PASS") && statuses.includes("FAIL"),
    };
  });
  return {
    planned: entries.length,
    complete: entries.filter((e) => e.complete).length,
    flips: entries.filter((e) => e.flipped).length,
    missingRepeats: entries.reduce((n, e) => n + e.missing, 0),
    entries,
  };
}
type Pair = {
  a: Result;
  b: Result;
  eligible: boolean;
  difference: number;
  exclusion: string | null;
};
const seed = 8121401;
/** Resample whole scenarios with replacement. Every repeat stays in its scenario. */
function interval(pairs: Pair[]) {
  const clusters = [...groups(pairs, (p) => [p.a.episode]).values()].map(
    (ps) => ({
      count: ps.length,
      delta: ps.reduce((n, p) => n + p.difference, 0),
    }),
  );
  const n = clusters.length;
  const values: number[] = [];
  let x = seed;
  if (n > 1)
    for (let i = 0; i < 2000; i++) {
      let size = 0,
        diff = 0;
      for (let j = 0; j < n; j++) {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        const c = clusters[Math.floor((x * n) / 4294967296)];
        size += c.count;
        diff += c.delta;
      }
      values.push((100 * diff) / size);
    }
  values.sort((a, b) => a - b);
  return {
    seed,
    clusters: n,
    draws: values.length,
    unit: "percentage_points",
    lower95: values[49] ?? null,
    upper95: values[1949] ?? null,
    limitation:
      "Few scenarios. An interval including zero does not establish equivalence.",
  };
}
function relative(rows: Pair[]) {
  const eligible = rows.filter((p) => p.eligible);
  const n = eligible.length;
  const wins = eligible.filter((p) => p.difference > 0).length,
    losses = eligible.filter((p) => p.difference < 0).length;
  return {
    planned: rows.length,
    paired: n,
    unknownVersion: eligible.filter((p) => p.a.returnedVersion === "UNKNOWN")
      .length,
    missing: rows.length - n,
    wins,
    losses,
    ties: n - wins - losses,
    secretary: ratio(eligible.filter((p) => p.a.status === "PASS").length, n),
    prokbot: ratio(eligible.filter((p) => p.b.status === "PASS").length, n),
    secretaryMinusProkbotPP: n ? (100 * (wins - losses)) / n : null,
    interval: interval(eligible),
    excluded: Object.fromEntries(
      [...groups(rows, (p) => (p.exclusion ? [p.exclusion] : []))].map(
        ([k, ps]) => [k, ps.length],
      ),
    ),
  };
}
export function aggregate(rows: Result[], run: string) {
  check(
    new Set(rows.map((r) => r.key)).size === rows.length &&
      rows.every((r) => r.version === version && !!r.run && run === r.batch),
    "FORMAL_TABLE_SCOPE",
  );
  const pairKeys = groups(rows, (r) => [
    hash([r.qid, r.branch, r.repeat, r.episode, r.track, r.load]),
  ]);
  const pairs: Pair[] = [...pairKeys.values()].map((ps) => {
    const a = ps.find((p) => p.arm === "secretary"),
      b = ps.find((p) => p.arm === "prokbot");
    check(ps.length === 2 && a && b, "FORMAL_PAIR_KEY");
    const exclusion =
      a.conditionSha256 !== b.conditionSha256
        ? "CONDITION_CHANGED"
        : !judged(a) || !judged(b)
          ? "NOT_ADJUDICABLE"
          : !a.batchIdentity || a.batchIdentity !== b.batchIdentity
            ? "SERVICE_UNVERIFIED"
            : a.returnedVersion !== b.returnedVersion
              ? "VERSION_MISMATCH"
              : null;
    return {
      a,
      b,
      exclusion,
      eligible: !exclusion,
      difference: Number(a.status === "PASS") - Number(b.status === "PASS"),
    };
  });
  const strata = (r: Result) => [
    "all",
    r.branch === "cross" ? "cross" : "within",
    "track/" + r.track,
    "load/" + r.load,
    "instrument/" + r.instrument,
    "family/" + r.family,
    "order/" + r.order,
    "repeat/" + r.repeat,
    "branch/" + r.branch,
    "version/" + r.returnedVersion,
    "mode/" + (r.taskMode ?? "default"),
    ...r.capabilities.flatMap((c) =>
      /^(M[1-6]|C16)-/.test(c) ? ["module/" + c.split("-")[0]] : [],
    ),
    ...(r.branch === "cross"
      ? []
      : r.capabilities.map((c) => "capability/" + c)),
  ];
  const arms = (["secretary", "prokbot"] as const).map((arm) => {
    const own = rows.filter((r) => r.arm === arm);
    return {
      version,
      run,
      arm,
      stability: repeatStability(own),
      strata: [
        ...groups(own, (r) => [
          ...strata(r),
          "position/" + r.position,
          "rolling/" + r.rolling,
        ]),
      ].map(([label, rs]) => ({ version, run, arm, label, ...absolute(rs) })),
    };
  });
  function table(scope: "SAME_BATCH" | "VERSION_CONFIRMED") {
    const selected =
      scope === "SAME_BATCH"
        ? pairs
        : pairs.map((p) =>
            p.eligible && p.a.returnedVersion === "UNKNOWN"
              ? { ...p, eligible: false, exclusion: "VERSION_UNVERIFIED" }
              : p,
          );
    return [
      ...groups(selected, (p) => [
        ...strata(p.a),
        "positions/" + p.a.position + "-" + p.b.position,
        "rolling/" + p.a.rolling + "-" + p.b.rolling,
      ]),
    ].map(([label, ps]) => ({ version, run, scope, label, ...relative(ps) }));
  }
  return {
    version,
    run,
    absolute: arms,
    paired: table("SAME_BATCH"),
    versionConfirmed: table("VERSION_CONFIRMED"),
    versionCaveat:
      "UNKNOWN pairs describe this frozen batch only. Neither a shared serving revision nor cross-period comparability is established.",
    matches: pairs.map(({ a, b, eligible, exclusion, difference }) => ({
      version,
      run,
      secretary: a.key,
      prokbot: b.key,
      returnedVersion:
        a.returnedVersion === b.returnedVersion
          ? a.returnedVersion
          : "CONFLICT",
      versionConfirmed: eligible && a.returnedVersion !== "UNKNOWN",
      eligible,
      exclusion,
      delta: eligible ? difference : null,
    })),
    orderCaveat:
      "Secretary first in 72 of 108 branch pairs. SP, PS, SP is confounded with repeat. Cross checks have no position.",
  };
}
