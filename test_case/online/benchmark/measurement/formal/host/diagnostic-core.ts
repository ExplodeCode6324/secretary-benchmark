import { windowScope, requireWindowScope } from "./sizing.ts";
import { version } from "../schedule/index.ts";
/** A selected W may enter diagnostics only via an explicitly frozen R-Core gap.
 * The input references the original assessment. It cannot mint acceptance. */
import { requireThat as check } from "../../../io.ts";
import { formalDigest } from "../contract.ts";
import { pinned, type FilePin, type Scope } from "./gate.ts";
import { fields } from "./store.ts";
import { diagnostic } from "./registry.ts";
import { core, liveCold } from "./core.ts";
type Item = {
  item: number;
  status: "PASS" | "PASS_WITH_GAPS" | "FAIL" | "NOT_TESTED" | "BLOCKED";
  proof: FilePin | null;
};
type Gap = typeof windowScope & {
  version: typeof diagnostic;
  purpose: "diagnostic-r-core-gap";
  batch: string;
  selectionHash: string;
  matrix: Item[];
  cold:
    | { status: "NOT_TESTED" | "BLOCKED" }
    | { status: "PASS"; label: string; closed: string };
};
type Proof = Scope &
  Pick<Item, "status" | "item"> & {
    coverage: string;
    blocking: string[];
    notTested: string[];
  };

export function coreGap(
  ref: FilePin | undefined,
  batch: string,
  scope: Scope,
  coreRoot: string,
  variant: string,
) {
  check(ref, "DIAGNOSTIC_CORE_GAP_REQUIRED");
  requireWindowScope(scope);
  const gap = pinned<Gap>(ref);
  fields(gap, [
    "version",
    "purpose",
    "windowPolicy",
    "window",
    "batch",
    "selectionHash",
    "matrix",
    "cold",
  ]);
  check(
    gap.version === diagnostic &&
      scope.core === core &&
      scope.version === version &&
      gap.windowPolicy === scope.windowPolicy &&
      gap.window === scope.window &&
      gap.purpose === "diagnostic-r-core-gap" &&
      gap.batch === batch &&
      gap.selectionHash === scope.selectionHash &&
      Array.isArray(gap.matrix) &&
      gap.matrix.length === 9,
    "DIAGNOSTIC_CORE_SCOPE",
  );
  const gates = gap.matrix.map((row, i) => {
    fields(row, ["item", "status", "proof"]);
    const { item, status, proof } = row;
    check(item === i + 1, "DIAGNOSTIC_CORE_ITEM");
    if (status === "NOT_TESTED" || status === "BLOCKED") {
      check(proof === null, "DIAGNOSTIC_CORE_ITEM");
    } else {
      check(
        proof && ["PASS", "PASS_WITH_GAPS", "FAIL"].includes(status),
        "DIAGNOSTIC_CORE_ITEM",
      );
      const p = pinned<Proof>(proof);
      fields(p, [
        "version",
        "windowPolicy",
        "window",
        "core",
        "benchmark",
        "selectionHash",
        "item",
        "status",
        "coverage",
        "blocking",
        "notTested",
      ]);
      check(
        p.version === scope.version &&
          p.windowPolicy === scope.windowPolicy &&
          p.window === scope.window &&
          p.core === scope.core &&
          p.benchmark === scope.benchmark &&
          p.selectionHash === scope.selectionHash &&
          p.item === item &&
          p.status === status &&
          typeof p.coverage === "string" &&
          p.coverage.trim() &&
          Array.isArray(p.blocking) &&
          p.blocking.length === 0 &&
          Array.isArray(p.notTested) &&
          p.notTested.every((x) => typeof x === "string" && x.trim()) &&
          (status === "FAIL" ||
            (status === "PASS") === (p.notTested.length === 0)),
        "DIAGNOSTIC_CORE_PROOF",
      );
    }
    return { gate: "R-Core-" + item, status, evidence: proof?.sha256 ?? null };
  });
  const { cold } = gap;
  fields(
    cold,
    cold.status === "PASS" ? ["status", "label", "closed"] : ["status"],
  );
  check(
    ["PASS", "BLOCKED", "NOT_TESTED"].includes(cold.status),
    "DIAGNOSTIC_CORE_COLD",
  );
  const evidence =
    cold.status === "PASS"
      ? formalDigest(
          liveCold(
            coreRoot,
            cold.label,
            cold.closed,
            scope.selectionHash,
            batch,
            variant,
          ),
        )
      : null;
  check(
    cold.status !== "PASS" ||
      gates.some((x) => ["BLOCKED", "FAIL", "NOT_TESTED"].includes(x.status)),
    "DIAGNOSTIC_NO_CAPABILITY_GAP",
  );
  return [...gates, { gate: "liveCold", status: cold.status, evidence }];
}
