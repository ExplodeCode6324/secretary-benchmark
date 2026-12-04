import { verifyProkV9GuardArchive } from "./prok-v9-archive.ts";
import { prokV9Condition } from "./prok-zero-reasoning.ts";
import prokV9ShellPolicy from "./prok-v9-shell.json" with { type: "json" };
import { isDeepStrictEqual } from "node:util";
import { gradeJSONBytes } from "../grading-transaction.ts";
import fs from "node:fs";
import path from "node:path";
import { noLinks, requireThat, inside, sha } from "../io.ts";
import { verifyFactGrade, verifyQualificationAccounting } from "./series.ts";
import { eventTexts, questions } from "./questions.ts";
import { providerContent } from "./grading.ts";
import { bound, dir, openSeal, put, seal, load } from "./files.ts";
import { isProkGoReview } from "./comparison.ts";
import { checkCapacityWitness, secretaryCapacityPolicy, secretaryParkedWorldCondition } from "./secretary-capacity.ts";
import { verifyParkedEvidence } from "./secretary-drain.ts";
import { bindReviewAction, prokGoReviewWire, validateReviewResult } from "./prok-go-review.ts";
import { readProkFeedbackSummary, verifyProkV5Archive } from "./prok-v5-archive.ts";
import { checkProkGroup, prokV5IncomingAddress } from "./prok-v5-policy.ts";
import { verifyProkV5Evidence, prokV5ProbeOutcomes, type ProkFeedbackSummary } from "./prok-v5-evidence.ts";
import { archivedToolTurn, ProkTurnLedger, prokZeroSettings, isProkV5Family, isProkReceiptCondition, isProkFeedbackCondition, prokV6Condition, prokV7Condition, prokV8Condition, parseProkV5Json } from "./prok-zero-reasoning.ts";
import prokV6MemoryPolicy from "./prok-v6-memory.json" with { type: "json" };
import prokV7FeedbackPolicy from "./prok-v7-feedback.json" with { type: "json" };
import prokV8FeedbackPolicy from "./prok-v8-feedback.json" with { type: "json" };
import { prokObserverSource, prokReceiptSource } from "./native-runtime.ts";
import { nativeProkWire, scopedNativeProkTool } from "./prok-native-wire.ts";
import { isProkRouted, prokGoRoutingBinding, prokMultitaskOffCondition, prokGoRoutingPolicy, prokGoInbound } from "./prok-go-routing.ts";
import {
  DIAGNOSTIC_ADMISSION_DIR,
  verifyDiagnosticAdmissionEvidence,
  verifyDiagnosticComparisonRecord,
} from "./diagnostic-admission.ts";

// The execution envelope contains every observation and the first probe wire.
// Include the source inputs and receipts so a portable copy can also be audited.
const components = [
  "manifest.json",
  "series-started.json",
  "references.json",
  "execution.json",
  "incomplete.json",
  "route.json",
  "mock-wires",
  "native",
  "epochs",
  "rejected-work",
  "dispatch-owner.json",
  "dispatch-closed.json",
  "smoke.json",
  "diagnostic.json",
  DIAGNOSTIC_ADMISSION_DIR,
  "events",
  "transport",
  "calibration.json",
  "calibrations",
  "grades",
  "failures",
];
function entries(root: string) {
  const files: string[] = [];
  function visit(relative: string) {
    const p = path.join(root, relative);
    noLinks(p);
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p).sort()) {
        if (name === "reader-home" || name === "reader.stderr") continue;
        visit(path.join(relative, name));
      }
    } else {
      requireThat(st.isFile(), "Unexpected evidence member");
      files.push(relative);
    }
  }
  for (const name of components)
    if (fs.existsSync(path.join(root, name))) visit(name);
  return files;
}

// Historical v6 producer b6022a3 differed from c3a9a6a only in prok-v6-memory.json
// wording and docs (identical runtime, observer, classifier and archive semantics).
export const historicalProkV6B602 = Object.freeze({
  source: "b6022a36bbd9bfde55e7ddfb7e597fee7783eb0c",
  implementationBound: "52006e19e2739fba29105fb4a3941d47fe599f437714c90515e8db460d852ece",
  memoryPolicySha256: "49e4080221334ae06f21be29b056091d182b1db64c8dcb2a0638f0bdffb98faf",
});

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Intentional historical v6-only policy compatibility for exact b6022a3 archives. */
export function isHistoricalProkV6PolicyManifest(m: any): boolean {
  return m?.config?.comparison?.nativeCondition === prokV6Condition &&
    !Object.hasOwn(m ?? {}, "nativeV7FeedbackPolicy") &&
    !Object.hasOwn(m ?? {}, "nativeV8FeedbackPolicy") &&
    m.source === historicalProkV6B602.source &&
    isPlainObject(m.implementation) &&
    bound(m.implementation) === historicalProkV6B602.implementationBound &&
    m.implementation["prok-v6-memory.json"] === historicalProkV6B602.memoryPolicySha256 &&
    isPlainObject(m.nativeV6MemoryPolicy) &&
    bound(m.nativeV6MemoryPolicy) === historicalProkV6B602.memoryPolicySha256;
}

// Exact pre-SSE-compatibility v9 producer. Its missing decoder modes remain strict.
export const historicalProkV9_342 = Object.freeze({
  source: "342790e3568bd91d5291ecf48cdb63b521ece1e8",
  implementationBound: "640fe961f0588aa06e1a3df2584b50b457cde6951a0f1fae5369c4f31808fa17",
  shellPolicySha256: "79c0824d95f992b651f171673774263799c24750d260471fba02bd605a174268",
});
export function isHistoricalProkV9PolicyManifest(m: any): boolean {
  return m?.config?.comparison?.nativeCondition === prokV9Condition &&
    m.source === historicalProkV9_342.source && isPlainObject(m.implementation) &&
    bound(m.implementation) === historicalProkV9_342.implementationBound &&
    m.implementation["prok-v9-shell.json"] === historicalProkV9_342.shellPolicySha256 &&
    isPlainObject(m.nativeV9ShellPolicy) && bound(m.nativeV9ShellPolicy) === historicalProkV9_342.shellPolicySha256 &&
    m.nativeRuntime?.shellGuard?.policySha256 === historicalProkV9_342.shellPolicySha256;
}
export function isFrozenProkV9PolicyManifest(m: any): boolean {
  return m?.config?.comparison?.nativeCondition === prokV9Condition && isPlainObject(m.nativeV9ShellPolicy) &&
    bound(m.nativeV9ShellPolicy) === m.implementation?.["prok-v9-shell.json"] &&
    m.nativeRuntime?.shellGuard?.policySha256 === m.implementation?.["prok-v9-shell.json"] &&
    (m.source === historicalProkV9_342.source ? isHistoricalProkV9PolicyManifest(m)
      : isDeepStrictEqual(m.nativeV9ShellPolicy, prokV9ShellPolicy));
}

/** Common interpretation for report generation, bundle validation and formal admission. */
export function verifyProkMaintenanceArchive(root: string, execution: any, agent: string | undefined, members?: Record<string, string>) {
  const m = execution.manifest;
  const condition = m.config.comparison.nativeCondition;
  if (isProkReceiptCondition(condition)) {
    const pin = m.nativeRuntime?.memoryObserver;
    const digest = (v: unknown) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
    requireThat(pin && Object.keys(pin).length === 4 &&
      [pin.observerSha256, pin.overlayBaseSha256, pin.overlaySha256, pin.librarySha256, m.nativeSources?.[prokReceiptSource]].every(digest) &&
      m.nativeSources?.[prokObserverSource] === pin.observerSha256 && m.config.comparison.nativeRuntime === bound(m.nativeRuntime),
      "PROKBOT_V6_FROZEN_OBSERVER_DIFFERS");
    requireThat(
      isDeepStrictEqual(m.nativeV6MemoryPolicy, prokV6MemoryPolicy) || isHistoricalProkV6PolicyManifest(m),
      "PROKBOT_V6_FROZEN_MEMORY_POLICY_DIFFERS",
    );
  }
  if (condition === prokV7Condition) {
    requireThat(isDeepStrictEqual(m.nativeV7FeedbackPolicy, prokV7FeedbackPolicy), "PROKBOT_V7_FROZEN_FEEDBACK_POLICY_DIFFERS");
  } else {
    requireThat(!Object.hasOwn(m, "nativeV7FeedbackPolicy"), "PROKBOT_V7_FROZEN_FEEDBACK_POLICY_DIFFERS");
  }
  if (condition === prokV8Condition || condition === prokV9Condition) {
    requireThat(isDeepStrictEqual(m.nativeV8FeedbackPolicy, prokV8FeedbackPolicy), "PROKBOT_V8_FROZEN_FEEDBACK_POLICY_DIFFERS");
  } else {
    requireThat(!Object.hasOwn(m, "nativeV8FeedbackPolicy"), "PROKBOT_V8_FROZEN_FEEDBACK_POLICY_DIFFERS");
  }
  requireThat(condition === prokV9Condition ? isFrozenProkV9PolicyManifest(m)
    : !Object.hasOwn(m, "nativeV9ShellPolicy"), "PROKBOT_V9_FROZEN_SHELL_POLICY_DIFFERS");
  const index = members ?? Object.fromEntries(entries(root)
    .filter(n => /^(native|epochs|transport|failures|events)\//.test(n) || n === "dispatch-closed.json")
    .map(n => [n, sha(fs.readFileSync(path.join(root, n)))]));
  if(condition === prokV9Condition) verifyProkV9GuardArchive(root,index,execution,agent);
  return Object.values(verifyProkV5Archive(root, index, execution, agent, {
    scope: checkProkGroup, address: prokV5IncomingAddress, native: verifyProkV5Evidence, outcomes: prokV5ProbeOutcomes,
  }));
}

/** Revalidate the full native archive before deriving v7/v8 validation-feedback provenance. */
export function verifyProkFeedbackArchive(root: string, execution: any, agent: string | undefined, members?: Record<string, string>): {
  nativeMaintenance: ReturnType<typeof verifyProkMaintenanceArchive>;
  nativeValidationFeedback: ProkFeedbackSummary;
} {
  const index = members ?? Object.fromEntries(entries(root)
    .filter(n => /^(native|epochs|transport|failures|events)\//.test(n) || n === "dispatch-closed.json")
    .map(n => [n, sha(fs.readFileSync(path.join(root, n)))]));
  const nativeMaintenance = verifyProkMaintenanceArchive(root, execution, agent, index);
  const nativeValidationFeedback = readProkFeedbackSummary(root, execution, index);
  return { nativeMaintenance, nativeValidationFeedback };
}

export function pack(root: string, out: string) {
  noLinks(out);
  requireThat(
    !fs.existsSync(out) && !inside(root, out),
    "Choose a new output outside the run",
  );
  const execution = openSeal(path.join(root, "execution.json"));
  requireThat(
    JSON.stringify(execution.manifest) ===
      JSON.stringify(openSeal(path.join(root, "manifest.json"))),
    "Manifest mismatch",
  );
  dir(out);
  const members: Record<string, string> = {};
  for (const file of entries(root)) {
    const data = fs.readFileSync(path.join(root, file));
    put(path.join(out, file), data);
    members[file] = sha(data);
  }
  seal(path.join(out, "bundle.json"), { run: execution.id, members });
  verifyBundle(out);
  return {
    bundle: out,
    run: execution.id,
    files: Object.keys(members).length,
    sha256: sha(fs.readFileSync(path.join(out, "bundle.json"))),
  };
}
export function verifyBundle(root: string) {
  const index = openSeal(path.join(root, "bundle.json"));
  for (const [name, hash] of Object.entries(index.members)) {
    const p = path.resolve(root, name);
    requireThat(inside(root, p), "Invalid bundle member");
    noLinks(p);
    requireThat(
      sha(fs.readFileSync(p)) === hash,
      "BUNDLE_MEMBER_CHANGED: " + name,
    );
  }
  const streams = new Map<string, string>();
  for (const member of Object.keys(index.members).filter(
    (n) => n.startsWith("transport/") && n.endsWith(".raw.json"),
  )) {
    const raw = load(path.join(root, member));
    if (typeof raw.body === "string") streams.set(sha(raw.body), member);
  }
  for (const member of Object.keys(index.members).filter((n) =>
    n.endsWith("/provider-content.json"),
  )) {
    const record = load(path.join(root, member)),
      dir = path.dirname(member);
    const raw = streams.get(record.responseStream);
    requireThat(
      raw && Object.hasOwn(index.members, dir + "/wire.json"),
      "Missing native reader transport",
    );
    const wire = load(path.join(root, dir, "wire.json"));
    requireThat(
      record.wire === wire.sha256 &&
        sha(wire.body) === wire.sha256 &&
        providerContent(load(path.join(root, raw)).body) === record.raw,
      "Native reader transport or text mismatch",
    );
    if (Object.hasOwn(index.members, dir + "/response.json")) {
      const reply = load(path.join(root, dir, "response.json"));
      requireThat(
        reply.wire === wire.sha256 && reply.raw.trim() === record.raw.trim(),
        "Native reader receipt mismatch",
      );
    } else {
      const gradeDirectory = path.dirname(path.dirname(dir));
      const failure = Object.hasOwn(
        index.members,
        dir + "/attempt-failure.json",
      )
        ? openSeal(path.join(root, dir, "attempt-failure.json"))
        : null;

      const input = load(path.join(root, dir, "input.json"));
      requireThat(
        /^grades\/(original|[a-f0-9-]+)\/(qualification|packets)\/[1-9][0-9]*$/.test(
          dir,
        ) &&
          (failure
            ? failure.responseReceived === false &&
              failure.packet === sha(gradeJSONBytes(input.packet))
            : !Object.hasOwn(index.members, gradeDirectory + "/grade.json") &&
              Object.hasOwn(index.members, gradeDirectory + "/plan.json")) &&
          !Object.hasOwn(index.members, dir + "/results.json"),
        "Missing native reader receipt without failed attempt",
      );
    }
  }
  const original = path.join(root, "grades/original");
  for (const name of [
    "grade.json",
    "input.json",
    "response.json",
    "accounting.json",
  ]) {
    if (fs.existsSync(path.join(original, name)))
      requireThat(
        Object.hasOwn(index.members, "grades/original/" + name),
        "Unexpected canonical grade member",
      );
  }
  const e = openSeal(path.join(root, "execution.json"));
  requireThat(
    e.id === index.run &&
      JSON.stringify(e.manifest) ===
        JSON.stringify(openSeal(path.join(root, "manifest.json"))),
    "Bundle identity mismatch",
  );
  verifyDiagnosticAdmissionEvidence(root, e.manifest, verifyBundle, index.members, e.id);
  if (e.manifest.config.comparison) {
    const workRoute = e.manifest.workRoute;
    const condition = e.manifest.config.comparison.nativeCondition;
    const capacity = secretaryCapacityPolicy(e.manifest.config.comparison.capacityCondition);
    const goReview = isProkGoReview(condition);
    const routed = isProkRouted(condition);
    const zero = prokZeroSettings(condition);
    const multitaskOff = zero || condition === prokMultitaskOffCondition;
    const member = (name: string) => Object.hasOwn(index.members, name) ? openSeal(path.join(root, name)) : null;
    const routing = routed ? member("native/go-routing.json") : null;
    if (capacity) {
      requireThat(
        e.manifest.config.target === "secretary" &&
          e.manifest.config.comparison.boundary === "secretary-reopen" &&
          !e.manifest.config.comparison.nativeCondition &&
          !e.manifest.config.comparison.adapter &&
          e.manifest.workLimits?.contextTokens === capacity.contextTokens &&
          e.manifest.workLimits?.outputTokens === capacity.outputTokens,
        "Secretary wide-context manifest or workLimits differs from frozen condition",
      );
      const start1 = member("native/start-1.json");
      const start2 = member("native/start-2.json");
      const boundary = member("native/boundary.json");
      if (start1) checkCapacityWitness(start1.capacity, capacity);
      if (start2) checkCapacityWitness(start2.capacity, capacity);
      if (boundary)
        requireThat(
          Boolean(start1 && start2),
          "Secretary wide-context boundary requires both startup and reopen witnesses",
        );
      if (!e.partial)
        requireThat(
          Boolean(start1 && start2 && boundary),
          "Complete Secretary wide-context bundle requires startup, boundary, and reopen witnesses",
        );
      if (capacity.condition === secretaryParkedWorldCondition) {
        const report = member(e.manifest.config.comparison.phase === "smoke" ? "smoke.json" : "incomplete.json");
        if (report) requireThat(report.comparison?.capacityCondition === capacity.condition,
          "Parked World report condition differs from freeze");
        verifyParkedEvidence(e, (name) => name.startsWith("events/")
          ? Object.hasOwn(index.members, name) ? load(path.join(root, name)) : null
          : member(name), report?.comparison);
      }
    }
    if (routed) {
      requireThat(bound(e.manifest.goRoutingPolicy ?? null) === bound(prokGoRoutingPolicy), "ProkBot Go routing policy differs from freeze");
      const startup = member("native/start-1.json"), boundary = member("native/boundary.json");
      if (zero) {
        if (boundary) {
          const after = boundary.evidence?.restart?.operatorContext;
          requireThat(after?.sandMultitask === "0" && after.contextWindowTokens === zero.contextWindowTokens &&
            after.summaryThresholdTokens === zero.summaryThresholdTokens, "ProkBot restarted native context readback missing");
        }
        requireThat(e.manifest.workLimits?.contextTokens === zero.contextWindowTokens, "ProkBot context freeze mismatch");
        const settings = startup?.isolation?.evidence?.guest?.operatorSettings;
        if (startup) requireThat(settings?.contextWindowTokens === zero.contextWindowTokens &&
          settings?.summaryThresholdTokens === zero.summaryThresholdTokens, "ProkBot native context readback missing");
      }
      if (multitaskOff && startup) requireThat(startup.isolation?.evidence?.guest?.operatorSettings?.sandMultitask === "0",
        "ProkBot native multitask gate missing from startup receipt");
      if (routing) requireThat(bound(routing) === bound(prokGoRoutingBinding(e.id, e.manifest.config.cohort, routing.conversation, condition)),
        "ProkBot Go routing binding differs from run and cohort");
      if (startup) requireThat(routing && startup.identity?.conversation === routing.conversation,
        "ProkBot Go routing is not bound to the startup conversation");
      if (boundary) requireThat(routing && boundary.before.conversation === routing.conversation &&
        boundary.after.conversation === routing.conversation && boundary.evidence?.restart?.agentId === routing.conversation &&
        bound(boundary.evidence?.goRouting ?? null) === bound(routing), "ProkBot Go routing changed across restart");
    }
    for (const name of Object.keys(index.members).filter((n) =>
      /^transport\/[a-f0-9-]+\.request\.json$/.test(n),
    )) {
      const r = load(path.join(root, name));
      if (r.kind !== "workload") continue;
      const stem = name.replace(/\.request\.json$/, "");
      requireThat(
        index.members[stem + ".wire"] === r.digest,
        "Missing or modified exact work request",
      );
      if (workRoute) requireThat(bound(r.workRoute ?? null) === bound(workRoute) && r.body?.model === workRoute.model,
        "Work request differs from the frozen route");
      if (capacity)
        requireThat(
          r.body?.max_tokens === capacity.outputTokens &&
            bound(JSON.parse(fs.readFileSync(path.join(root, stem + ".wire"), "utf8"))) === bound(r.body),
          "Wide-context work wire differs from frozen 4096 output cap or exact request",
        );
      const json = goReview && r.role === "auto_review";
      if (goReview) requireThat(r.nativeCondition === condition && r.responseFormat === (json ? "json" : "sse") &&
        r.body?.stream === !json && bound(JSON.parse(fs.readFileSync(path.join(root, stem + ".wire"), "utf8"))) === bound(r.body),
        "Work wire differs from the frozen ProkBot Go role or exact request");
      if (multitaskOff && !json) nativeProkWire(r.role, r.body, true, true);
      if (routed) {
        requireThat(routing && Object.hasOwn(index.members, "native/start-1.json") && r.goRouting?.inbound,
          "Missing paired ProkBot Go routing witness");
        const ua = r.goRouting.inbound["user-agent"];
        const inbound = prokGoInbound(ua === null ? {} : { "user-agent": [ua] });
        requireThat(bound(r.goRouting) === bound({ bindingDigest: bound(routing), inbound, outbound: routing.headers }),
          "Work request routing differs from the sealed ProkBot Go binding");
      }
      if (json) {
        const id = r.reviewInput?.mainRequest, parent = `transport/${id}.response.json`;
        requireThat(typeof id === "string" && /^[a-f0-9-]{36}$/.test(id) && Object.hasOwn(index.members, parent),
          "Missing ProkBot Go parent response for review");
        const main = load(path.join(root, parent));
        requireThat(!main.hold && main.role === "main_chat" && main.sequence === r.sequence && main.id === id && main.reviewProposal,
          "ProkBot Go review parent differs from sealed epoch");
        prokGoReviewWire(r.body);
        requireThat(bound(bindReviewAction(r.body, { request: id, ...main.reviewProposal })) === bound(r.reviewInput),
          "Exported classification request does not match the permitted action");
      }
      if (Object.hasOwn(index.members, stem + ".response.json")) {
        const reply = load(path.join(root, stem + ".response.json"));
        requireThat(
          index.members[stem + (json ? ".json-body" : ".sse")] === reply.rawDigest &&
            reply.sequence === r.sequence &&
            reply.role === r.role,
          "Missing or modified exact work response",
        );
        if (workRoute) requireThat(bound(reply.workRoute ?? null) === bound(workRoute) && (reply.hold ||
          (reply.models?.length === 1 && reply.models[0] === e.manifest.config.comparison.release.returnedModel)),
          "Work response differs from the frozen route or returned identity");
        if (goReview) requireThat(Object.hasOwn(reply, "contentType") && typeof reply.rawComplete === "boolean" &&
          (reply.hold || (reply.rawComplete && reply.contentType?.split(";")[0].trim() === (json ? "application/json" : "text/event-stream"))),
          "Missing original ProkBot Go response metadata");
        if (json) {
          const { verdict, ...input } = reply.review;
          requireThat(bound(input) === bound(r.reviewInput) && (reply.hold ||
            verdict === validateReviewResult(JSON.parse(fs.readFileSync(path.join(root, stem + ".json-body"), "utf8")), r.body.tools[0].function.parameters)),
            "ProkBot Go classifier result does not bind to its action");
        }
      }
    }
    let nativeMaintenance;
    let nativeValidationFeedback: ProkFeedbackSummary | undefined;
    if (isProkV5Family(condition)) {
      for (const name of ["bundle.json","manifest.json","execution.json"])
        parseProkV5Json(fs.readFileSync(path.join(root,name)));
      if (isProkFeedbackCondition(condition)) {
        ({ nativeMaintenance, nativeValidationFeedback } = verifyProkFeedbackArchive(root, e, routing?.conversation, index.members));
      } else {
        nativeMaintenance = verifyProkMaintenanceArchive(root, e, routing?.conversation, index.members);
      }
    } else if (zero) {
      const turns = new ProkTurnLedger();
      const sends = Object.keys(index.members).filter(name => /^transport\/[a-f0-9-]+\.request\.json$/.test(name))
        .map(name => ({ name, request: load(path.join(root, name)) }))
        .filter(({request}) => request.kind === "workload").sort((a,b) => a.request.at.localeCompare(b.request.at));
      for (const { name, request } of sends) {
        const owner = { run: e.id, agent: routing?.conversation, role: request.role, sequence: request.sequence };
        requireThat(owner.agent && isDeepStrictEqual(turns.verify(owner, request.body.messages), request.nativeTurnReceipts),
          "ProkBot exported native replay differs from its source turn or result");
        const stem = name.slice(0, -".request.json".length);
        if (request.role !== "main_chat" || !Object.hasOwn(index.members, stem + ".response.json")) continue;
        const response = load(path.join(root, stem + ".response.json"));
        if (response.hold) continue;
        const original = archivedToolTurn(fs.readFileSync(path.join(root, stem + ".sse")), request.body.model);
        if (!original) continue;
        requireThat(response.reasoningEvidence === (original.reasoning === null ? "VERIFIED_ABSENT" : "PRESENT") &&
          isDeepStrictEqual(response.usage, original.usage), "ProkBot exported reasoning evidence mismatch");
        scopedNativeProkTool(original.tool.name, original.tool.argumentsJson, e.manifest.config.comparison.phase, request.sequence, owner.agent);
        requireThat(response.id === path.basename(stem), "ProkBot exported response/source request id mismatch");
        turns.record(owner, response.id, original.tool, original.reasoning, original.content);
      }
      for (const n of Object.keys(index.members)) {
        const closed = /^epochs\/(\d+)\.json$/.exec(n);
        if (closed) turns.verifyClosed(Number(closed[1]));
      }
    }
    if (e.manifest.config.comparison.phase === "smoke") {
      requireThat(
        Object.hasOwn(index.members, "smoke.json"),
        "Missing smoke report evidence",
      );
      const smoke = openSeal(path.join(root, "smoke.json"));
      if (workRoute) requireThat(bound(smoke.comparison?.workRoute ?? null) === bound(workRoute), "Smoke work route mismatch");
      if (capacity)
        requireThat(
          smoke.comparison?.capacityCondition === capacity.condition &&
            bound(smoke.comparison?.limits ?? null) === bound(e.manifest.workLimits),
          "Smoke capacity condition or limits mismatch",
        );
      if (routed) requireThat(bound(smoke.comparison?.goRouting ?? null) === bound({ policy: prokGoRoutingPolicy, binding: routing }),
        "Smoke routing differs from the sealed ProkBot Go binding");
      if (isProkReceiptCondition(condition)) {
        requireThat(smoke.comparison?.nativeCondition === condition &&
          isDeepStrictEqual(smoke.comparison?.nativeMaintenance, nativeMaintenance),
          "PROKBOT_V6_SMOKE_MAINTENANCE_DIFFERS");
        if (isProkFeedbackCondition(condition))
          requireThat(isDeepStrictEqual(smoke.comparison?.nativeValidationFeedback, nativeValidationFeedback),
            "PROKBOT_V7_SMOKE_FEEDBACK_DIFFERS");
        else
          requireThat(!Object.hasOwn(smoke.comparison ?? {}, "nativeValidationFeedback"),
            "PROKBOT_V7_SMOKE_FEEDBACK_DIFFERS");
      }
      requireThat(
        smoke.run === e.id &&
          smoke.execution === sha(gradeJSONBytes(e)) &&
          smoke.coverage.observed === e.events.length,
        "Smoke evidence mismatch",
      );
    }
    for (const name of Object.keys(index.members)) {
      if (name === "smoke.json" || name === "incomplete.json" || /^grades\/(?:original|[a-f0-9-]+)\/accounting\.json$/.test(name)) {
        const comparison = member(name)?.comparison;
        verifyDiagnosticComparisonRecord(e.manifest, comparison);
        if (isProkReceiptCondition(condition) && name !== "smoke.json") {
          requireThat(comparison?.nativeCondition === condition &&
            isDeepStrictEqual(comparison?.nativeMaintenance, nativeMaintenance), "PROKBOT_V6_REPORT_MAINTENANCE_DIFFERS");
          if (isProkFeedbackCondition(condition))
            requireThat(isDeepStrictEqual(comparison?.nativeValidationFeedback, nativeValidationFeedback),
              "PROKBOT_V7_REPORT_FEEDBACK_DIFFERS");
          else
            requireThat(!Object.hasOwn(comparison ?? {}, "nativeValidationFeedback"),
              "PROKBOT_V7_REPORT_FEEDBACK_DIFFERS");
        }
      }
    }
  }
  const texts = eventTexts(e.manifest.suite);
  if (
    e.manifest.suite.timeline &&
    fs.existsSync(path.join(root, "references.json"))
  ) {
    const source = openSeal(path.join(root, "references.json"));
    requireThat(
      sha(gradeJSONBytes(source.references)) ===
        sha(gradeJSONBytes(questions(e.manifest.suite, []).map((q) => q.item))),
      "Host references differ from manifest",
    );
  }
  requireThat(
    e.partial
      ? e.events.length <= texts.length
      : e.events.length === texts.length,
    "Incomplete exported timeline",
  );
  for (const [i, event] of e.events.entries()) {
    requireThat(
      JSON.stringify(
        load(path.join(root, "events", i + ".observation.json")),
      ) === JSON.stringify(event),
      "Event trace mismatch",
    );
    if (e.manifest.suite.timeline) {
      const ack = openSeal(path.join(root, "events", i + ".ack.json"));
      requireThat(
        ack.observation === sha(gradeJSONBytes(event)) &&
          ack.input ===
            sha(
              gradeJSONBytes(
                load(path.join(root, "events", i + ".input.json")),
              ),
            ) &&
          ack.sequence === i + 1 &&
          ack.inputId === event.inputId,
        "Event receipt mismatch",
      );
    }
    const input = load(path.join(root, "events", i + ".input.json"));
    requireThat(
      input.id === event.id &&
        input.sequence === i + 1 &&
        input.text === texts[i],
      "Event input mismatch",
    );
  }
  if (e.manifest.suite.timeline) {
    for (const member of Object.keys(index.members).filter((n) =>
      /^grades\/(original|[a-f0-9-]+)\/grade\.json$/.test(n),
    )) {
      const g = openSeal(path.join(root, member));
      const folder = path.join(root, path.dirname(member));
      verifyFactGrade(e, g, folder);
      const accountMember = path.join(path.dirname(member), "accounting.json");
      if (Object.hasOwn(index.members, accountMember)) {
        const accounting = openSeal(path.join(root, accountMember));
        requireThat(
          accounting.grade === sha(gradeJSONBytes(g)),
          "Accounting grade mismatch",
        );
        verifyQualificationAccounting(root, folder, accounting);
      }
    }
  }
  return e;
}
