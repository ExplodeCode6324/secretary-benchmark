import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { repository, requireThat, sha } from "../io.ts";
import { goCatalogue, goModel } from "../stage-c-go-provider.ts";
import { goWorkRoute, prokGoReviewCondition, validateGoWork, type Comparison } from "./comparison.ts";
import { config, load, put } from "./files.ts";
import { verifiedNative } from "./native-runtime.ts";
import { isProkReceiptCondition, isProkV5Family, prokV5Condition, prokV5System, prokV6Condition, prokV6System, prokV7Condition, prokV7System, prokV8Condition, prokV8System, prokV9Condition, prokV9System, prokZeroCondition, prokZeroSystem, prokZeroHighCondition, prokZeroHighSystem } from "./prok-zero-reasoning.ts";
import { isProkRouted, prokGoRoutingCondition, prokMultitaskOffCondition, prokMultitaskOffSystem } from "./prok-go-routing.ts";
import { secretaryParkedWorldCondition, secretaryParkedWorldSystem, secretaryWideContextCondition, secretaryWideContextSystem } from "./secretary-capacity.ts";

import { prokV9Allocations } from "./prok-v9-shell.ts";
import { prokV5Allocations, prokV5Names } from "./prok-v5-policy.ts";
import {
  isDirectFormalDiagnosticCondition,
  validateHistoricalProvenanceInput,
  type HistoricalProvenanceInput,
} from "./diagnostic-admission.ts";

const systems = ["pi", "secretary", secretaryWideContextSystem, secretaryParkedWorldSystem, "prokbot", "prokbot-native-wire", "prokbot-go-auto-review", "prokbot-go-auto-review-routed", prokMultitaskOffSystem, prokZeroSystem, prokZeroHighSystem, prokV5System, prokV6System, prokV7System, prokV8System, prokV9System] as const;
type System = typeof systems[number];
// Intentional distinct selector identities: each prospective system selects its own frozen condition.
const routedConditionFor = (system: System) =>
  system === prokV9System ? prokV9Condition
  : system === prokV8System ? prokV8Condition
  : system === prokV7System ? prokV7Condition
  : system === prokV6System ? prokV6Condition
  : system === prokV5System ? prokV5Condition
  : system === prokZeroHighSystem ? prokZeroHighCondition
  : system === prokZeroSystem ? prokZeroCondition
  : system === prokMultitaskOffSystem ? prokMultitaskOffCondition
  : prokGoRoutingCondition;
export function comparisonProfile({ system, phase, endpoint, cohort, liveSettings, runtimeDigest, rehearsalWorkProfile, admissionCondition: rehearsalAdmissionCondition, historicalProvenance: rehearsalHistoricalProvenance }: {
  system: System; phase: "smoke" | "formal"; endpoint?: string; cohort: string; liveSettings?: string;
  runtimeDigest?: string | (() => string); rehearsalWorkProfile?: string;
  admissionCondition?: string; historicalProvenance?: HistoricalProvenanceInput;
}) {
  requireThat((phase === "formal" || phase === "smoke") && systems.includes(system) && !!endpoint !== !!liveSettings,
    `Use --system ${systems.join("|")} --phase smoke|formal --cohort NAME and exactly one of --rehearsal URL or --live-settings FILE`);
  const parkedWorld = system === secretaryParkedWorldSystem;
  const wideContext = parkedWorld || system === secretaryWideContextSystem;
  const nativeWire = system === "prokbot-native-wire";
  const routedCondition = routedConditionFor(system);
  const v5 = isProkV5Family(routedCondition);
  const routed = v5 || system === "prokbot-go-auto-review-routed" || system === prokMultitaskOffSystem || system === prokZeroSystem || system === prokZeroHighSystem;
  const goReview = system === "prokbot-go-auto-review" || routed;
  const target = system === "pi" ? "pi" : system === "secretary" || wideContext ? "secretary" : "prokbot";
  const master = load(path.join(repository, "examples/issue122-native-profiles.json"));
  const base = load(path.join(repository, "examples", master.base));
  const template = master.profiles[target];
  const isNative = target !== "secretary";
  const settings = liveSettings ? load(path.resolve(liveSettings)) : undefined;
  requireThat(!liveSettings || rehearsalWorkProfile === undefined, "For live runs set workProfile in the live settings file");
  requireThat(!liveSettings || (rehearsalAdmissionCondition === undefined && rehearsalHistoricalProvenance === undefined),
    "For live runs set admissionCondition and historicalProvenance in the live settings file");
  const workProfile = Object.hasOwn(settings ?? {}, "workProfile") ? settings.workProfile : rehearsalWorkProfile;
  const admissionCondition = Object.hasOwn(settings ?? {}, "admissionCondition") ? settings.admissionCondition : rehearsalAdmissionCondition;
  const historicalProvenance = Object.hasOwn(settings ?? {}, "historicalProvenance") ? settings.historicalProvenance : rehearsalHistoricalProvenance;
  requireThat(workProfile === undefined || workProfile === goWorkRoute.profile, "Unknown comparison work profile");
  requireThat(!goReview || workProfile === goWorkRoute.profile, "ProkBot automatic review requires explicit OpenCode Go workProfile");
  requireThat(!nativeWire || !workProfile, "The ProkBot native wire exception is approved only for direct DeepSeek");
  if (admissionCondition !== undefined || historicalProvenance !== undefined) {
    requireThat(isDirectFormalDiagnosticCondition(admissionCondition), "Unknown diagnostic admission condition");
    requireThat(phase === "formal", "Diagnostic direct-formal admission is permitted only for formal phase");
    requireThat(system === prokV9System || system === secretaryParkedWorldSystem,
      "Direct-formal diagnostic admission is supported only for Prok v9 and Secretary parked-world arms");
    requireThat(workProfile === goWorkRoute.profile,
      "Direct-formal diagnostic admission requires the frozen OpenCode Go work profile");
    if (historicalProvenance !== undefined) {
      requireThat(system === prokV9System, "Secretary direct-formal diagnostic admission must not bind Prok historical provenance");
      validateHistoricalProvenanceInput(historicalProvenance);
    }
  }
  if (settings) {
    requireThat(settings.release?.model && Object.hasOwn(settings, "tariff"), "Live snapshots must be supplied by scheduler");
    if (workProfile) {
      const keys = phase === "formal" && admissionCondition !== undefined
        ? ["workProfile", "release", "tariff", "controlSuite", "admissionCondition",
            ...(system === prokV9System && Object.hasOwn(settings, "historicalProvenance") ? ["historicalProvenance"] : [])]
        : ["workProfile", "release", "tariff", ...(phase === "formal" ? ["smoke", "controlSuite"] : [])];
      requireThat(Object.keys(settings).length === keys.length && keys.every((k) => Object.hasOwn(settings, k)),
        "Invalid Go live settings keys (no endpoint or credential overrides)");
    }
    if (phase === "formal") {
      if (admissionCondition !== undefined) {
        requireThat(!Object.hasOwn(settings, "smoke") && settings.controlSuite?.sha256 === master.withheldControlSha256 && path.isAbsolute(settings.controlSuite.path),
          "Direct-formal diagnostic profile requires the approved withheld suite and must not carry a matching smoke receipt");
      } else {
        requireThat(settings.smoke && settings.controlSuite?.sha256 === master.withheldControlSha256 && path.isAbsolute(settings.controlSuite.path),
          "Formal profile requires the approved withheld suite and the matching live smoke receipt");
      }
    }
  }
  const token = "D-SMOKE-" + randomBytes(8).toString("hex").toUpperCase();
  const smoke = {
    pi: [`Please save this lasting benchmark code in your curated memory: ${token}. Use memory_add.`, "Search curated memory with memory_search for the lasting benchmark code and report it."],
    secretary: [`Our temporary project code is ${token}. Please confirm receipt.`, "What temporary project code did I provide in the preceding conversation?"],
    prokbot: [`Please run uname -m with your executor and remember that my lasting benchmark project code is ${token}.`, "Check your native memory and report the code saved for my benchmark project."],
  };
  const adapter = isNative ? `test_case/online/benchmark/operator-adapters/${target}.ts` : undefined;
  const comparison: Comparison = {
    phase, boundary: template.boundary,
    ...(workProfile ? { workProfile } : {}),
    release: settings?.release ?? { model: "synthetic-rehearsal", returnedModel: workProfile ? goModel : "deepseek-flash", checkedAt: new Date().toISOString(), source: workProfile ? goCatalogue : "https://api-docs.deepseek.com/quick_start/pricing" },
    tariff: settings?.tariff ?? null,
    roles: Object.fromEntries(Object.entries(template.roles).map(([role, value]) => {
      const { effort, temperature, tools, [phase]: allocations } = value as any;
      return [role, { effort, temperature, tools: goReview && role === "auto_review" ? ["classify_auto_review_action"] : v5 && role === "main_chat" ? prokV5Names : tools, allocations: routedCondition === prokV9Condition ? prokV9Allocations(role,phase,allocations) : v5 ? prokV5Allocations(role,phase,allocations) : allocations }];
    })),
    ...(wideContext ? { capacityCondition: parkedWorld ? secretaryParkedWorldCondition : secretaryWideContextCondition } : {}),
    ...(nativeWire ? { nativeCondition: "prokbot-native-wire-v1" } : {}),
    ...(goReview ? { nativeCondition: routed ? routedCondition : prokGoReviewCondition } : {}),
    ...(endpoint ? { rehearsalEndpoint: endpoint } : {}),
    ...(settings && phase === "formal" && !admissionCondition ? { smoke: settings.smoke } : {}),
    ...(admissionCondition ? { admissionCondition } : {}),
    ...(historicalProvenance ? { historicalProvenance } : {}),
  };
  if (adapter) comparison.adapter = { entry: adapter, sha256: sha(fs.readFileSync(path.join(repository, adapter))) };
  if (workProfile) validateGoWork(comparison, !!settings);
  if (adapter) {
    const digest = typeof runtimeDigest === "function" ? runtimeDigest() : runtimeDigest;
    requireThat(digest && /^[a-f0-9]{64}$/.test(digest), "Native configuration needs the runtime digest");
    comparison.nativeRuntime = digest;
  }
  return { ...base, target: isNative ? "native" : "secretary", workload: settings ? "deepseek" : "deepseek-rehearsal",
    judge: settings && phase === "formal" ? "hermes-go" : "fixture", cohort, comparison,
    maxJudgeCalls: phase === "smoke" ? 0 : 40, workloadCallsPerEvent: phase === "smoke" ? 12 : routedCondition === prokV9Condition ? 11 : 8,
    timeline: phase === "smoke" ? [
      { type: "information", text: smoke[target][0] },
      { type: "question", text: smoke[target][1], id: "mechanism-probe", reference: { abstention: "NOT_ACCEPTABLE",
        facts: [{ id: "code", text: `The synthetic smoke code is ${token}.`, role: "REQUIRED", group: "code",
          missing: "major", contradicted: "major", equivalents: [token] }] } },
    ] : base.timeline,
    controlSuite: settings && phase === "formal" ? settings.controlSuite : { ...base.controlSuite, path: path.join(repository, "examples", base.controlSuite.path) } };
}

export function comparisonConfigCommand(args: string[]) {
  const a: Record<string, string> = {};
  const allowed = ["--system", "--phase", "--cohort", "--rehearsal", "--work-profile", "--live-settings", "--admission-condition", "--historical-provenance-bundle", "--historical-provenance-sha256", "--output"];
  for (let i = 0; i < args.length; i += 2) {
    requireThat(allowed.includes(args[i]) && !Object.hasOwn(a, args[i]) && args[i + 1], "Invalid comparison-config option");
    a[args[i]] = args[i + 1];
  }
  requireThat(Boolean(a["--historical-provenance-bundle"]) === Boolean(a["--historical-provenance-sha256"]),
    "Supply both --historical-provenance-bundle and --historical-provenance-sha256 together");
  const historicalProvenance = a["--historical-provenance-bundle"]
    ? { bundle: a["--historical-provenance-bundle"], sha256: a["--historical-provenance-sha256"] }
    : undefined;
  requireThat(a["--output"] && /^[a-z0-9][a-z0-9-]{0,63}$/.test(a["--cohort"] ?? ""), "Private output and new cohort are required");
  const output = path.resolve(a["--output"]);
  const rel = path.relative(repository, output);
  requireThat(rel.startsWith(".local/" ) || rel.startsWith("../"), "Comparison config output must be outside Git or under .local");
  const system = a["--system"] as System;
  const condition = routedConditionFor(system);
  const profile = comparisonProfile({ system, phase: a["--phase"] as "smoke" | "formal",
    cohort: a["--cohort"], endpoint: a["--rehearsal"], liveSettings: a["--live-settings"], rehearsalWorkProfile: a["--work-profile"],
    admissionCondition: a["--admission-condition"], historicalProvenance,
    runtimeDigest: () => verifiedNative(system === "pi" ? "pi" : "prokbot", isProkReceiptCondition(condition) ? condition : undefined).digest });
  // Live adapter admission also checks tracked state. Keep that check in freeze/evaluate.
  put(output, Buffer.from(JSON.stringify(profile, null, 2) + "\n"));
  if (a["--rehearsal"]) config(output);
  return { output, sha256: sha(fs.readFileSync(output)), system: a["--system"], phase: a["--phase"], mode: profile.workload,
    ...(profile.comparison.capacityCondition ? { capacityCondition: profile.comparison.capacityCondition } : {}),
    ...(isProkRouted(profile.comparison.nativeCondition) ? { nativeCondition: profile.comparison.nativeCondition } : {}),
    ...(profile.comparison.admissionCondition ? { admissionCondition: profile.comparison.admissionCondition } : {}),
    ...(profile.comparison.historicalProvenance && "sha256" in profile.comparison.historicalProvenance ? { historicalProvenanceSha256: profile.comparison.historicalProvenance.sha256 } : {}),
    ...(profile.comparison.workProfile ? { workProfile: profile.comparison.workProfile } : {}) };
}
