import { isDeepStrictEqual } from "node:util";
import {
  pairPolicy,
  pairProfile,
  isPair,
  isP4Window,
  windowVersion,
  workPolicy,
} from "./pair.ts";
import { budgetEnvironment, rolePolicy } from "./secretary/environment.ts";
import { requireThat, sha } from "../../io.ts";
import {
  arms,
  candidates,
  assertInstant,
  assertPlanShape,
  assertProfileShape,
  type Arm,
  type FrozenPlan,
  type Plan,
  type Profile,
  type Role,
  type RoleBudget,
} from "./contract.ts";

export const requiredRoles: Record<Arm, readonly Role[]> = {
  secretary: ["main", "task", "summary", "extraction", "alignment"],
  pi: ["main", "helper"],
  prokbot: ["main", "summary"],
};

// Declared worst case, before reading per-request tool use and rendered World.
// Core counts the remaining World reserve inside its estimate, not twice.
export function usableInput(
  b: RoleBudget,
  output = b.outputTokens,
  tool = b.toolReserve,
) {
  return (
    Math.min(b.inputTokens, b.effectiveWindow - output) - tool - b.safetyTokens
  );
}
export function validateProfile(input: unknown): Profile {
  assertProfileShape(input);
  const { arm, roles, secretary: core, summaryThreshold, mode } = input;
  const required = requiredRoles[arm];
  const perRole = input.policyVersion === rolePolicy;
  requireThat(
    perRole === (arm === "secretary") &&
      roles.every((b) => Boolean(b.generation) === perRole),
    "V3_GENERATION_POLICY",
  );
  requireThat(
    new Set(roles.map((b) => b.role)).size === roles.length &&
      required.every((r) => roles.some((b) => b.role === r)),
    "V3_REQUIRED_ROLES",
  );
  const main = roles.find((b) => b.role === "main")!;
  const p4 = input.workPolicy === workPolicy;
  if (p4)
    requireThat(
      mode === "experimental" &&
        isP4Window(main.effectiveWindow) &&
        isDeepStrictEqual(
          input,
          pairProfile(arm, main.effectiveWindow, input.prokbotVariant),
        ),
      "RB_PROFILE_DRIFT",
    );
  if (input.prokbotVariant && !p4)
    requireThat(
      arm === "prokbot" &&
        mode === "experimental" &&
        main.effectiveWindow === 100000 &&
        summaryThreshold === 68000,
      "V3_VARIANT_PROFILE",
    );
  if (mode === "experimental")
    requireThat(
      p4 || candidates.some((n) => n === main.effectiveWindow),
      "V3_WINDOW_CANDIDATE",
    );
  for (const b of roles) {
    requireThat(
      b.effectiveWindow <= b.catalogWindow &&
        b.outputTokens <= b.catalogOutput &&
        b.inputTokens <= b.effectiveWindow &&
        usableInput(b) > b.worldReserve,
      "V3_BUDGET_RANGE",
    );
    if (mode === "experimental")
      requireThat(
        b.effectiveWindow === main.effectiveWindow,
        "V3_WINDOW_CONFLICT",
      );
    if (arm !== "secretary") requireThat(!b.worldReserve, "V3_WORLD_RESERVE");
  }
  if (arm === "secretary") {
    requireThat(
      core && !summaryThreshold && roles.length === required.length,
      "V3_SECRETARY_POLICY",
    );
    requireThat(
      core.target >= 0.25 &&
        core.target <= 0.35 &&
        core.target < core.normal &&
        core.normal < core.forced,
      "V3_COMPACTION_POLICY",
    );
    for (const b of roles) {
      requireThat(
        b.toolReserve === main.toolReserve &&
          b.safetyTokens === main.safetyTokens &&
          b.worldReserve === (b.role === "main" ? 6144 : 0),
        "V3_CORE_RESERVES",
      );
      if (mode === "native")
        requireThat(b.effectiveWindow === b.catalogWindow, "V3_NATIVE_CLAMP");
      const twoTiers = b.role === "summary" || b.role === "alignment";
      const g = b.generation!;
      requireThat(
        twoTiers
          ? g.retryRequestOutputTokens !== undefined &&
              g.requestOutputTokens <= g.retryRequestOutputTokens
          : g.retryRequestOutputTokens === undefined,
        "V3_GENERATION_TIERS",
      );
      if (twoTiers) {
        requireThat(
          g.retryRequestOutputTokens! <=
            Math.min(
              b.outputTokens,
              Math.floor((b.effectiveWindow - b.safetyTokens) / 2),
            ),
          "V3_SUMMARY_RETRY_LIMIT",
        );
      } else
        requireThat(g.requestOutputTokens <= b.outputTokens, "V3_OUTPUT_LIMIT");
    }
  } else {
    requireThat(
      !core && summaryThreshold && summaryThreshold < main.effectiveWindow,
      "V3_NATIVE_POLICY",
    );
  }
  return input;
}

/** Allowlisted worker settings only. No host environment or implicit role inheritance. */
export function secretaryBudgetEnv(input: Profile): Record<string, string> {
  return budgetEnvironment(validateProfile(input));
}

export function validatePlan(input: unknown): Plan {
  assertPlanShape(input);
  const {
    arm,
    profile,
    taskMode,
    restrictionCase,
    opportunities,
    semanticTime,
    reset,
  } = input;
  requireThat(validateProfile(profile).arm === arm, "V3_ARM_CONFLICT");
  requireThat(
    (taskMode === "strict") === Boolean(restrictionCase),
    "V3_RESTRICTION_CASE",
  );
  requireThat(
    reset.maxCount
      ? reset.trigger !== "never"
      : reset.trigger === "never" && !reset.carry.length,
    "V3_RESET_POLICY",
  );
  const { lifecyclePolicy: policy, prokbotBuild: build } = input;
  const p4 = policy === pairPolicy;
  requireThat(
    (!input.windowVersion || isPair(policy)) &&
      p4 === (profile.workPolicy === workPolicy) &&
      p4 === (input.windowVersion === windowVersion),
    "RB_SCOPE",
  );
  if (isPair(policy)) {
    requireThat(
      input.transport === "scripted" &&
        input.taskMode === "default" &&
        isDeepStrictEqual(
          profile,
          pairProfile(
            arm,
            profile.roles[0].effectiveWindow,
            profile.prokbotVariant,
          ),
        ) &&
        (arm === "prokbot"
          ? build &&
            build.variant === (profile.prokbotVariant ?? "original") &&
            build.fingerprint === input.hashes.runtime
          : !build) &&
        isDeepStrictEqual(input.tools, [
          "sandbox_mail",
          "sandbox_task_registry",
        ]) &&
        opportunities.map((o) => o.phase).join(",") ===
          "maintenance-1,maintenance-2" &&
        opportunities.every(
          (o) =>
            (p4 ? o.maxSteps === 180 : o.maxSteps >= 26) &&
            o.maxDurationMs === o.maxSteps * 1000 &&
            o.maxSteps === opportunities[0].maxSteps &&
            o.deadline === opportunities[0].deadline,
        ),
      "RB_PROFILE_DRIFT",
    );
  } else if (policy || profile.prokbotVariant || build) {
    const prok = arm === "prokbot";
    requireThat(
      profile.mode === "experimental" &&
        profile.roles.every((b) => b.effectiveWindow === 100000) &&
        input.transport === "scripted" &&
        (policy === undefined || policy === "paired-v1" || prok) &&
        (policy !== "synthesis-check-v1" || !!profile.prokbotVariant) &&
        (prok
          ? !!build &&
            build.variant === (profile.prokbotVariant ?? "original") &&
            build.fingerprint === input.hashes.runtime &&
            profile.summaryThreshold === 68000 &&
            profile.roles.every(
              (b) =>
                b.provider === "deepseek" &&
                b.model === "deepseek-flash" &&
                b.servedModel === b.model &&
                b.catalogWindow === 1000000 &&
                b.catalogOutput === 384000 &&
                b.outputTokens === (b.role === "helper" ? 16000 : 4096) &&
                !b.toolReserve &&
                !b.safetyTokens,
            )
          : !build),
      "V3_EXPERIMENT_DRIFT",
    );
    if (policy)
      requireThat(
        opportunities.map((o) => o.phase).join(",") ===
          (policy === "synthesis-check-v1"
            ? "maintenance-1"
            : "maintenance-1,maintenance-2"),
        "V3_OPPORTUNITY_POLICY",
      );
  }
  assertInstant(semanticTime);
  requireThat(
    new Set(opportunities.map((o) => o.phase)).size === opportunities.length,
    "V3_DUPLICATE_PHASE",
  );
  for (const o of opportunities) {
    assertInstant(o.deadline);
    requireThat(
      (o.maxSteps === 0) === (o.maxDurationMs === 0),
      "V3_OPPORTUNITY_BOUNDS",
    );
  }
  return input;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return value;
}
function immutable<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}
/** Hash only a lossless JSON snapshot. Restore with the current, freshly verified hashes. */
export function freezePlan(input: unknown): FrozenPlan {
  const plan = validatePlan(input);
  const encoded = JSON.stringify(canonical(plan));
  const snapshot = JSON.parse(encoded);
  requireThat(isDeepStrictEqual(snapshot, plan), "V3_NON_JSON_PLAN");
  return immutable({ plan: snapshot, freeze: sha(encoded) });
}
export function verifyPlan(
  input: FrozenPlan,
  current: Plan["hashes"],
): FrozenPlan {
  const snapshot = freezePlan(input.plan);
  requireThat(
    snapshot.freeze === input.freeze &&
      isDeepStrictEqual(snapshot.plan.hashes, current),
    "V3_FREEZE_DRIFT",
  );
  return snapshot;
}

export type WindowCheck = {
  arm: Arm;
  window: number;
  status: "FEASIBLE" | "REJECTED" | "UNKNOWN";
  reason: string;
};
/** Only feed this function actual adapter checks, never static configuration alone. */
export function windowMatrix(checks: WindowCheck[]) {
  const rows: WindowCheck[] = candidates.flatMap((window) =>
    arms.map((arm) => ({
      arm,
      window,
      status: "UNKNOWN" as WindowCheck["status"],
      reason: "NO_READBACK",
    })),
  );
  const seen = new Set<WindowCheck>();
  for (const check of checks) {
    const row = rows.find(
      (r) => r.arm === check.arm && r.window === check.window,
    );
    requireThat(
      row &&
        !seen.has(row) &&
        ["FEASIBLE", "REJECTED", "UNKNOWN"].includes(check.status) &&
        typeof check.reason === "string" &&
        check.reason.trim(),
      "V3_WINDOW_CHECK_INVALID",
    );
    seen.add(row);
    row.status = check.status;
    row.reason = check.reason;
  }
  return {
    rows,
    common: candidates.filter((n) =>
      rows.every((r) => r.window !== n || r.status === "FEASIBLE"),
    ),
  };
}
