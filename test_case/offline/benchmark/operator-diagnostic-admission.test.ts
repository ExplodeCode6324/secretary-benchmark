import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { repository, sha } from "../../online/benchmark/io.ts";
import { gradeJSONBytes } from "../../online/benchmark/grading-transaction.ts";
import {
  goAPI,
  goBaseRates,
  goCanonicalModel,
  goCatalogue,
  goModel,
  goModelRule,
  goVersion,
} from "../../online/benchmark/stage-c-go-provider.ts";
import { pack, verifyBundle } from "../../online/benchmark/operator/bundle.ts";
import {
  evaluateOperatorChild,
  operatorCommand,
  verifySmoke,
  writeReport,
} from "../../online/benchmark/operator/cli.ts";
import {
  goWorkRoute,
  validateComparison,
  workLimits,
} from "../../online/benchmark/operator/comparison.ts";
import {
  DIAGNOSTIC_ADMISSION_AUTHORIZATION,
  DIAGNOSTIC_ADMISSION_DIR,
  DIAGNOSTIC_ADMISSION_QUALIFICATION,
  DIAGNOSTIC_PROVENANCE_PREFIX,
  DIAGNOSTIC_RECEIPT_MEMBER,
  HISTORICAL_PROVENANCE_QUALIFICATION,
  directFormalDiagnosticCondition,
  prepareDiagnosticAdmission,
  sealDiagnosticAdmissionEvidence,
  verifyDiagnosticAdmissionEvidence,
  verifyHistoricalProvenanceBundle,
} from "../../online/benchmark/operator/diagnostic-admission.ts";
import { describeCompatibility } from "../../online/benchmark/operator/experiment-policy.ts";
import {
  bound,
  config,
  load,
  manifest,
  openSeal,
  put,
  rootFor,
  seal,
} from "../../online/benchmark/operator/files.ts";
import {
  comparisonConfigCommand,
  comparisonProfile,
} from "../../online/benchmark/operator/native-profile.ts";
import { prokGoRoutingBinding, prokGoRoutingPolicy } from "../../online/benchmark/operator/prok-go-routing.ts";
import {
  prokObserverSource,
  prokReceiptSource,
} from "../../online/benchmark/operator/native-runtime.ts";
import {
  prokV8System,
  prokV9Condition,
  prokV9System,
} from "../../online/benchmark/operator/prok-zero-reasoning.ts";
import {
  secretaryParkedWorldCondition,
  secretaryParkedWorldSystem,
  secretaryWideContextCondition,
  secretaryWideContextPolicy,
  secretaryWideContextSystem,
} from "../../online/benchmark/operator/secretary-capacity.ts";
import { gradeSeries, initialOutcomes, qualificationSummary } from "../../online/benchmark/operator/series.ts";
import prokV6MemoryPolicy from "../../online/benchmark/operator/prok-v6-memory.json" with { type: "json" };
import prokV8FeedbackPolicy from "../../online/benchmark/operator/prok-v8-feedback.json" with { type: "json" };
import prokV9ShellPolicy from "../../online/benchmark/operator/prok-v9-shell.json" with { type: "json" };
import { prokBotMemoryObserverSourceDigests } from "../../online/benchmark/prokbot/runtime.ts";
import {
  NATIVE_MEMORY_OBSERVER_CONTAINER_PATH,
  NATIVE_MEMORY_OBSERVER_SCHEMA,
  NATIVE_MEMORY_WRAPPER_CONTAINER_PATH,
} from "../../online/benchmark/prokbot/maintenance-receipt.ts";

const workDir = path.join(repository, ".local/qa/diagnostic-admission", "run-" + randomUUID());
fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
const checkedAt = "2026-12-04T00:00:00.000Z";
const headCommit = execFileSync("git", ["-C", repository, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const syntheticRuntimeDigest = sha("synthetic-prok-v9-runtime-digest");
const masterProfile = load(path.join(repository, "examples/issue122-native-profiles.json"));

const catalogue = {
  id: goModel,
  canonical_id: goCanonicalModel,
  name: goVersion,
  api: { "chat-completions": { base_url: goAPI } },
  limit: { context: 1_000_000, output: 384_000 },
  go: { training: false, zdr: true, monthly_usage: { go: 100, "go-plus": 200, "go-teams": 105 } },
  capabilities: { tools: { supported: true }, reasoning: { effort: ["low", "high", "max"] } },
  cost: {
    text: { input: { price: 0.15, cache: { read: 0.003 } }, output: { price: 0.6 } },
    multipliers: [
      {
        when: {
          utc_days: { in: ["mon", "tue", "wed", "thu", "fri"] },
          any: [
            { all: [{ utc_hours: { gte: "01:00" } }, { utc_hours: { lt: "04:00" } }] },
            { all: [{ utc_hours: { gte: "06:00" } }, { utc_hours: { lt: "10:00" } }] },
          ],
        },
        factor: 2,
      },
    ],
  },
};

function syntheticLiveManifest(cfg: any, native?: { pin: unknown; sources: Record<string, string> }) {
  const base = manifest({ ...cfg, workload: "deepseek-rehearsal" }, native);
  return {
    ...base,
    config: cfg,
    provider: cfg.comparison?.workProfile ? goWorkRoute.provider : cfg.workload,
  };
}

const baseGoRelease = {
  model: goVersion,
  checkedAt,
  source: goCatalogue,
  returnedModel: goModel as string,
  catalogueSha256: goModelRule(catalogue, checkedAt).provenance_sha256,
};
const baseGoTariff = { checkedAt, source: goCatalogue, ...goBaseRates };
const syntheticWithheldSuite = {
  path: "/tmp/synthetic-withheld-controls.json",
  sha256: masterProfile.withheldControlSha256,
};

function writeJson(name: string, value: unknown) {
  const file = path.join(workDir, name + ".json");
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  return file;
}

function makeProkV9RuntimePin() {
  const memoryObserver = prokBotMemoryObserverSourceDigests(true);
  const guardSourceSha256 = sha(
    fs.readFileSync(path.join(repository, "test_case/online/benchmark/prokbot/native-shell-guard.mjs")),
  );
  const attestationSourceSha256 = sha(
    fs.readFileSync(path.join(repository, "test_case/online/benchmark/prokbot/native-shell-attestation.mjs")),
  );
  const policySha256 = sha(
    fs.readFileSync(path.join(repository, "test_case/online/benchmark/operator/prok-v9-shell.json")),
  );
  const pin = {
    kind: "prokbot",
    memoryObserver,
    shellGuard: {
      schema: "prok-native-shell-guard-v1",
      guardSourceSha256,
      attestationSourceSha256,
      policySha256,
      overlaySha256: memoryObserver.overlaySha256,
    },
  };
  const sources = {
    [prokObserverSource]: memoryObserver.observerSha256,
    [prokReceiptSource]: sha(
      fs.readFileSync(path.join(repository, "test_case/online/benchmark/prokbot/maintenance-receipt.ts")),
    ),
    "prokbot/native-shell-guard.mjs": guardSourceSha256,
    "prokbot/native-shell-attestation.mjs": attestationSourceSha256,
  };
  return { pin, digest: bound(pin), sources };
}

/**
 * Create a genuine synthetic historical Prok v9 stopped smoke run and pack it
 * into a portable bundle that passes the real production verifyBundle().
 * Uses a distinct historical source commit (not current HEAD).
 */
function buildSyntheticHistoricalProkV9Smoke(opts: {
  historicalSource?: string;
  event1Text?: string;
  liveWorkload?: boolean;
} = {}) {
  const runId = randomUUID();
  const runRoot = rootFor(runId);
  const bundleDir = path.join(workDir, "hist-prok-v9-smoke-" + runId.slice(0, 8));
  const { pin, digest: runtimeDigest, sources } = makeProkV9RuntimePin();
  const historicalSource = opts.historicalSource ?? "c999987a2510b3d14a91231116e2adaa27899011";
  const cohort = "hist-prok-v9-smoke-" + runId.slice(0, 8);
  const agentId = randomUUID();
  const deviceId = randomUUID();
  const hostContainer = {
    containerId: "synthetic-host-container-a2",
    pid: 4242,
    startedAt: "2026-12-04T02:20:00.000Z",
  };
  const processId = "host-" + sha(JSON.stringify([hostContainer.containerId, hostContainer.pid, hostContainer.startedAt]));
  const project = "prokb-d-" + runId.replaceAll("-", "");
  const ownerToken = randomUUID().replaceAll("-", "");
  const bootId = "boot-" + randomUUID().slice(0, 8);
  const observerHeader = {
    schema: NATIVE_MEMORY_OBSERVER_SCHEMA,
    bootId,
    pid: 17,
    processStartedAt: "2026-12-04T02:20:01.000Z",
    readiness: {
      attached: true,
      attachedAt: "2026-12-04T02:20:02.000Z",
      currentService: "observed" as const,
      serviceGeneration: 1,
    },
    digests: {
      wrapper: { path: NATIVE_MEMORY_WRAPPER_CONTAINER_PATH, sha256: pin.memoryObserver.overlaySha256 },
      observer: { path: NATIVE_MEMORY_OBSERVER_CONTAINER_PATH, sha256: pin.memoryObserver.observerSha256 },
      library: { path: "/opt/grokbot/lib/memory.js", sha256: pin.memoryObserver.librarySha256 },
      loadedWrapperSha256: pin.memoryObserver.overlaySha256,
      loadedObserverSha256: pin.memoryObserver.observerSha256,
    },
  };
  const observerSnapshot = {
    ...observerHeader,
    pidAlive: true,
    records: [],
    writeErrors: 0,
  };

  const liveSettingsPath = writeJson("hist-smoke-settings-" + runId.slice(0, 8), {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
  });
  const smokeProfile = comparisonProfile({
    system: prokV9System,
    phase: "smoke",
    cohort,
    ...(opts.liveWorkload === false
      ? { endpoint: "http://127.0.0.1:19999/chat/completions", rehearsalWorkProfile: goWorkRoute.profile }
      : { liveSettings: liveSettingsPath }),
    runtimeDigest,
  });
  if (opts.event1Text) {
    smokeProfile.timeline[0].text = opts.event1Text;
  }
  const controlBytes = fs.readFileSync(path.join(repository, "examples/secretary-atomic-controls.json"));
  const controlSuite = {
    ...JSON.parse(controlBytes.toString("utf8")),
    sha256: sha(controlBytes),
    sourceBytes: controlBytes.toString("utf8"),
  };
  const smokeConfig = { ...smokeProfile, controlSuite, maxWorkloadCalls: 17 };
  const baseManifest = syntheticLiveManifest(smokeConfig, { pin, sources });
  const histManifest: any = {
    ...baseManifest,
    source: historicalSource,
    nativeV6MemoryPolicy: prokV6MemoryPolicy,
    nativeV8FeedbackPolicy: prokV8FeedbackPolicy,
    nativeV9ShellPolicy: prokV9ShellPolicy,
    goRoutingPolicy: prokGoRoutingPolicy,
  };

  const routing = prokGoRoutingBinding(runId, cohort, agentId, prokV9Condition);
  const start1 = {
    ready: true,
    denied: 2,
    isolation: {
      positive: true,
      denied: true,
      evidence: {
        guest: {
          ready: true,
          project,
          ownerToken,
          hostContainer,
          bot: { agentId },
          device: { deviceId, connected: true },
          memoryObserver: observerHeader,
          memoryObserverReadyLatencyMs: 25,
          operatorSettings: {
            sandMultitask: "0",
            contextWindowTokens: 65536,
            summaryThresholdTokens: 56000,
          },
        },
      },
    },
    identity: {
      process: processId,
      session: deviceId,
      store: "store-" + project,
      conversation: agentId,
      cursor: "server-id-unobserved",
    },
  };

  const v9Readiness = {
    schema: "prok-native-shell-guard-v1",
    ready: true,
    sealed: false,
    bootId,
    processStartTicks: "12345",
    guardSourceSha256: pin.shellGuard.guardSourceSha256,
    wrapperSha256: pin.shellGuard.overlaySha256,
    lifecycleBefore: [],
    lifecycleAfter: [],
    contexts: [],
    receipts: [],
  };
  const v9Closure = {
    schema: "prok-native-shell-closure-v1",
    hostStopped: true,
    stoppedAt: "2026-12-04T02:23:17.709Z",
    valid: true,
    errors: [],
    states: [v9Readiness],
    lifecycleBefore: [],
    lifecycleAfter: [],
    contexts: [],
    interruptions: [],
  };

  const ev1Text = histManifest.suite.timeline[0].text;
  const smokeToken = /D-SMOKE-[0-9A-F]{16}/.exec(ev1Text)?.[0];
  const obs1 = {
    ordinal: 1,
    run: runId,
    agent: agentId,
    device: deviceId,
    sequence: 1,
    eventText: ev1Text,
    kind: "begin",
    ...(smokeToken ? { smokeToken } : {}),
    snapshot: {
      agent: agentId,
      device: deviceId,
      at: "2026-12-04T02:22:10.548Z",
      protectedDigest: sha("synthetic-protected-scope"),
      own: {},
      host: hostContainer,
      users: [],
      api: [],
      memoryObserver: observerSnapshot,
    },
  };
  const obs2 = {
    ...obs1,
    ordinal: 2,
    kind: "drain",
    snapshot: {
      ...obs1.snapshot,
      at: "2026-12-04T02:23:14.543Z",
    },
  };

  const execution = {
    schema: 2,
    id: runId,
    manifest: histManifest,
    events: [],
    partial: true,
    durationMs: 64000,
  };

  const nativeMaintenance = [
    {
      maintenance: "UNKNOWN",
      persistence: null,
      sequence: 1,
      bot: agentId,
      effects: [],
      sourceEvidenceIds: [],
      existingFactInExtractionInput: "UNKNOWN",
      missedExtraction: false,
      receipt: "native/v5-observation-2.json",
    },
  ];
  const nativeValidationFeedback = { admitted: 0, observed: 0, unobserved: 0, calls: [] };

  seal(path.join(runRoot, "manifest.json"), histManifest);
  seal(path.join(runRoot, "execution.json"), execution);
  seal(path.join(runRoot, "series-started.json"), { id: runId, manifest: bound(histManifest), at: Date.now() - 64000 });
  seal(path.join(runRoot, "stopped.json"), { id: runId, at: "2026-12-04T02:23:43.465Z", systemID: null });
  seal(path.join(runRoot, "epochs/1.opened.json"), { sequence: 1, at: "2026-12-04T02:22:10.000Z" });
  seal(path.join(runRoot, "native/start-1.json"), start1);
  seal(path.join(runRoot, "native/go-routing.json"), routing);
  seal(path.join(runRoot, "native/guest-ownership.json"), { vm: "synthetic-lima", project, owner: ownerToken, at: "2026-12-04T02:20:00.000Z" });
  seal(path.join(runRoot, "native/guest-stop.json"), {
    stopped: true,
    evidence: {
      project,
      at: "2026-12-04T02:23:20.000Z",
      stop: {
        stopped: true,
        project,
        runDirRemoved: true,
        cleanup: { remainingContainers: [], remainingNetworks: [], remainingVolumes: [] },
      },
      inventory: {
        containers: [],
        networks: [],
        volumes: [],
        projectLocks: { [project]: false },
        retainedMarkers: {},
      },
    },
  });
  seal(path.join(runRoot, "native/v9-shell-readiness.json"), v9Readiness);
  seal(path.join(runRoot, "native/v9-shell-closure.json"), v9Closure);
  seal(path.join(runRoot, "native/v5-observation-1.json"), obs1);
  seal(path.join(runRoot, "native/v5-observation-2.json"), obs2);
  put(
    path.join(runRoot, "dispatch-closed.json"),
    gradeJSONBytes({ at: "2026-12-04T02:23:14.530Z", sequence: 1, reason: "PROKBOT_V6_MAINTENANCE_UNKNOWN" }),
  );
  put(
    path.join(runRoot, "failures/1796351023478.json"),
    gradeJSONBytes({ at: "2026-12-04T02:23:14.540Z", error: "PROKBOT_V6_MAINTENANCE_UNKNOWN" }),
  );
  seal(path.join(runRoot, "smoke.json"), {
    run: runId,
    execution: bound(execution),
    status: "INCOMPLETE",
    coverage: { planned: 2, observed: 0, graded: 0 },
    comparison: {
      mode: smokeConfig.workload === "deepseek" ? "LIVE" : "REHEARSAL",
      phase: "smoke",
      target: "native",
      workRoute: goWorkRoute,
      catalogueCheck: checkedAt,
      nativeCondition: prokV9Condition,
      nativeMaintenance,
      nativeValidationFeedback,
      goRouting: { policy: prokGoRoutingPolicy, binding: routing },
      limitation: "Synthetic historical failed smoke fixture.",
    },
    requests: [],
  });

  const packed = pack(runRoot, bundleDir);
  return {
    runId,
    runRoot,
    bundleDir,
    bundleSha256: packed.sha256,
    smokeSha256: sha(fs.readFileSync(path.join(bundleDir, "smoke.json"))),
    executionSha256: sha(fs.readFileSync(path.join(bundleDir, "execution.json"))),
    manifestSha256: sha(fs.readFileSync(path.join(bundleDir, "manifest.json"))),
    historicalSource,
    nativeRuntime: runtimeDigest,
  };
}

/**
 * Build a complete synthetic formal rehearsal run directory for either arm
 * (Secretary parked-world or Prok v9), grade it with the real fixture grader,
 * seal accounting, and optionally pack into a portable bundle.
 */
async function buildSyntheticFormalRun(opts: {
  arm: "secretary-parked-world" | "prok-v9";
  diagnostic: boolean;
  historicalProvenance?: { bundle: string; sha256: string };
  incompleteOnly?: boolean;
  liveWorkload?: boolean;
  smokeRef?: { run: string; sha256: string };
}) {
  const runId = randomUUID();
  const runRoot = rootFor(runId);
  const cohort = `diag-test-${opts.arm}-${runId.slice(0, 8)}`;
  const { pin, digest: prokRuntimeDigest, sources: prokSources } = makeProkV9RuntimePin();

  const liveSettingsPath = opts.liveWorkload
    ? writeJson(`formal-live-settings-${runId.slice(0, 8)}`, {
        workProfile: goWorkRoute.profile,
        release: baseGoRelease,
        tariff: baseGoTariff,
        controlSuite: syntheticWithheldSuite,
        ...(opts.diagnostic ? { admissionCondition: directFormalDiagnosticCondition } : {}),
        ...(opts.historicalProvenance ? { historicalProvenance: opts.historicalProvenance } : {}),
        ...(opts.smokeRef ? { smoke: opts.smokeRef } : {}),
      })
    : undefined;

  const rawProfile = comparisonProfile({
    system: opts.arm === "prok-v9" ? prokV9System : secretaryParkedWorldSystem,
    phase: "formal",
    cohort,
    ...(opts.liveWorkload
      ? { liveSettings: liveSettingsPath }
      : {
          endpoint: "http://127.0.0.1:19876/chat/completions",
          rehearsalWorkProfile: goWorkRoute.profile,
          ...(opts.diagnostic ? { admissionCondition: directFormalDiagnosticCondition } : {}),
          ...(opts.historicalProvenance ? { historicalProvenance: opts.historicalProvenance } : {}),
        }),
    ...(opts.arm === "prok-v9" ? { runtimeDigest: prokRuntimeDigest } : {}),
  });
  let loadedCfg: any;
  if (opts.liveWorkload) {
    const controlBytes = fs.readFileSync(path.join(repository, "examples/secretary-atomic-controls.json"));
    const controlSuite = {
      ...JSON.parse(controlBytes.toString("utf8")),
      sha256: sha(controlBytes),
      sourceBytes: controlBytes.toString("utf8"),
    };
    loadedCfg = {
      ...rawProfile,
      controlSuite,
      maxWorkloadCalls: opts.arm === "prok-v9" ? 65 : 48,
    };
  } else {
    const cfgPath = writeJson(`formal-cfg-${runId.slice(0, 8)}`, rawProfile);
    loadedCfg = config(cfgPath);
  }
  const prepared = prepareDiagnosticAdmission(loadedCfg, verifyBundle);
  const manifestCfg = prepared ? prepared.manifestConfig : loadedCfg;
  const baseM = opts.liveWorkload
    ? syntheticLiveManifest(
        manifestCfg,
        opts.arm === "prok-v9" ? { pin, sources: prokSources } : undefined,
      )
    : manifest(
        manifestCfg,
        opts.arm === "prok-v9" ? { pin, sources: prokSources } : undefined,
      );
  const m: any = {
    ...baseM,
    ...(opts.arm === "prok-v9"
      ? {
          nativeV6MemoryPolicy: prokV6MemoryPolicy,
          nativeV8FeedbackPolicy: prokV8FeedbackPolicy,
          nativeV9ShellPolicy: prokV9ShellPolicy,
          goRoutingPolicy: prokGoRoutingPolicy,
        }
      : {}),
    ...(prepared ? { diagnosticAdmission: prepared.diagnosticAdmission } : {}),
  };

  seal(path.join(runRoot, "manifest.json"), m);
  sealDiagnosticAdmissionEvidence(runRoot, runId, m, prepared, { put, seal });

  const timeline = m.suite.timeline as any[];
  const events: any[] = [];
  if (opts.arm === "secretary-parked-world") {
    const start1 = {
      ready: true,
      denied: 3,
      isolation: { positive: true, denied: true, evidence: { synthetic: true } },
      identity: {
        process: "sec-1:srv-1",
        session: "sess-1",
        store: "store-1",
        conversation: "conv-1",
        cursor: "cur-1",
      },
      capacity: {
        condition: secretaryParkedWorldCondition,
        roles: {
          main: { contextWindow: 65536, maxTokens: 4096 },
          task: { contextWindow: 65536, maxTokens: 4096 },
        },
      },
    };
    const start2 = {
      ...start1,
      identity: { ...start1.identity, process: "sec-2:srv-2" },
      parkedWorld: { pendingCount: 0, kinds: [], pending: [] },
    };
    seal(path.join(runRoot, "native/start-1.json"), start1);
    if (!opts.incompleteOnly) {
      seal(path.join(runRoot, "native/start-2.json"), start2);
      seal(path.join(runRoot, "native/boundary.json"), {
        kind: "secretary-reopen",
        sequence: 4,
        before: start1.identity,
        after: start2.identity,
        evidence: { stop: { ok: true }, database: "synthetic-db" },
      });
    }
    const count = opts.incompleteOnly ? 1 : timeline.length;
    for (let i = 0; i < count; i++) {
      const seq = i + 1;
      const inputId = `in-${seq}`;
      const evInput = { id: `ev-${seq}`, sequence: seq, text: timeline[i].text };
      const obs = {
        id: evInput.id,
        sequence: seq,
        inputId,
        messages: [{ text: `Synthetic formal reply for event ${seq}.` }],
        calls: [],
        effects: [],
      };
      put(path.join(runRoot, `events/${i}.input.json`), gradeJSONBytes(evInput));
      put(path.join(runRoot, `events/${i}.observation.json`), gradeJSONBytes(obs));
      seal(path.join(runRoot, `events/${i}.ack.json`), {
        sequence: seq,
        input: bound(evInput),
        observation: bound(obs),
        inputId,
      });
      const activeStart = seq <= 4 ? start1 : start2;
      seal(path.join(runRoot, `native/drain-${seq}.json`), {
        sequence: seq,
        quiescent: true,
        evidence: {
          method: "App.settle",
          inputId,
          identity: activeStart.identity,
          parkedWorld: { pendingCount: 0, kinds: [], pending: [] },
          activity: {
            server_instance_id: seq <= 4 ? "srv-1" : "srv-2",
            truncated: false,
            total: 0,
            activities: [],
            queue: { accepted: 0, claimed: 0, feedback: 0, blocked: false },
            background_counts: { waiting: 0, running: 0 },
          },
        },
      });
      events.push(obs);
    }
  } else {
    // Prok v9 synthetic formal run (partial=true is valid under real verifyProkV5Archive + verifyProkV9GuardArchive)
    const agentId = randomUUID();
    const deviceId = randomUUID();
    const hostContainer = {
      containerId: "synthetic-formal-host",
      pid: 5151,
      startedAt: "2026-12-04T03:00:00.000Z",
    };
    const processId = "host-" + sha(JSON.stringify([hostContainer.containerId, hostContainer.pid, hostContainer.startedAt]));
    const project = "prokb-d-" + runId.replaceAll("-", "");
    const bootId = "formal-boot-" + randomUUID().slice(0, 8);
    const observerHeader = {
      schema: NATIVE_MEMORY_OBSERVER_SCHEMA,
      bootId,
      pid: 19,
      processStartedAt: "2026-12-04T03:00:01.000Z",
      readiness: {
        attached: true,
        attachedAt: "2026-12-04T03:00:02.000Z",
        currentService: "observed" as const,
        serviceGeneration: 1,
      },
      digests: {
        wrapper: { path: NATIVE_MEMORY_WRAPPER_CONTAINER_PATH, sha256: pin.memoryObserver.overlaySha256 },
        observer: { path: NATIVE_MEMORY_OBSERVER_CONTAINER_PATH, sha256: pin.memoryObserver.observerSha256 },
        library: { path: "/opt/grokbot/lib/memory.js", sha256: pin.memoryObserver.librarySha256 },
        loadedWrapperSha256: pin.memoryObserver.overlaySha256,
        loadedObserverSha256: pin.memoryObserver.observerSha256,
      },
    };
    const routing = prokGoRoutingBinding(runId, cohort, agentId, prokV9Condition);
    seal(path.join(runRoot, "native/go-routing.json"), routing);
    seal(path.join(runRoot, "native/start-1.json"), {
      ready: true,
      denied: 3,
      isolation: {
        positive: true,
        denied: true,
        evidence: {
          guest: {
            ready: true,
            project,
            ownerToken: randomUUID().replaceAll("-", ""),
            hostContainer,
            bot: { agentId },
            device: { deviceId, connected: true },
            memoryObserver: observerHeader,
            memoryObserverReadyLatencyMs: 20,
            operatorSettings: {
              sandMultitask: "0",
              contextWindowTokens: 65536,
              summaryThresholdTokens: 56000,
            },
          },
        },
      },
      identity: {
        process: processId,
        session: deviceId,
        store: "store-" + project,
        conversation: agentId,
        cursor: "server-id-unobserved",
      },
    });
    const readiness = {
      schema: "prok-native-shell-guard-v1",
      ready: true,
      sealed: false,
      bootId,
      processStartTicks: "23456",
      guardSourceSha256: pin.shellGuard.guardSourceSha256,
      wrapperSha256: pin.shellGuard.overlaySha256,
      lifecycleBefore: [],
      lifecycleAfter: [],
      contexts: [],
      receipts: [],
    };
    seal(path.join(runRoot, "native/v9-shell-readiness.json"), readiness);
    seal(path.join(runRoot, "native/v9-shell-closure.json"), {
      schema: "prok-native-shell-closure-v1",
      hostStopped: true,
      stoppedAt: "2026-12-04T03:05:00.000Z",
      valid: true,
      errors: [],
      states: [readiness],
      lifecycleBefore: [],
      lifecycleAfter: [],
      contexts: [],
      interruptions: [],
    });
  }

  const execution = {
    schema: 2,
    id: runId,
    manifest: m,
    events,
    partial: opts.arm === "prok-v9" || Boolean(opts.incompleteOnly),
    durationMs: 1200,
  };
  seal(path.join(runRoot, "execution.json"), execution);
  seal(path.join(runRoot, "stopped.json"), { id: runId, at: "2026-12-04T03:05:10.000Z", systemID: null });

  const comparison = {
    mode: opts.liveWorkload ? "LIVE" : "REHEARSAL",
    phase: "formal",
    target: m.config.target,
    limits: m.workLimits,
    judgeAllowances: m.judgeAllowances,
    release: m.config.comparison.release,
    workRoute: m.workRoute,
    identityBasis: "RETURNED_ALIAS_OR_DIFFERENT_ID; RELEASE_NOT_ATTESTED_BY_RESPONSE",
    tariff: m.config.comparison.tariff,
    rolePolicy: m.config.comparison.roles,
    ...(m.config.comparison.capacityCondition
      ? {
          capacityCondition: m.config.comparison.capacityCondition,
          parkedWorldContinuation: true,
        }
      : {}),
    ...(m.config.comparison.nativeCondition
      ? {
          nativeCondition: m.config.comparison.nativeCondition,
          nativeMaintenance: [],
          nativeValidationFeedback: { admitted: 0, observed: 0, unobserved: 0, calls: [] },
        }
      : {}),
    ...(m.config.comparison.admissionCondition
      ? {
          admissionCondition: m.config.comparison.admissionCondition,
          diagnosticAdmission: m.diagnosticAdmission,
        }
      : {}),
    events: timeline.map((_, i) => ({
      sequence: i + 1,
      ...(opts.arm === "secretary-parked-world"
        ? { parkedWorld: i < events.length ? { pendingCount: 0, kinds: [] } : null }
        : {}),
    })),
    boundary: opts.arm === "secretary-parked-world" && !opts.incompleteOnly
      ? openSeal(path.join(runRoot, "native/boundary.json"))
      : null,
    roles: [],
    limitation:
      "Synthetic formal test limitation." +
      (m.diagnosticAdmission
        ? ` Direct-formal diagnostic admission (${m.diagnosticAdmission.condition}, arm ${m.diagnosticAdmission.arm}): ${m.diagnosticAdmission.qualification}.`
        : ""),
  };

  if (opts.incompleteOnly) {
    seal(path.join(runRoot, "incomplete.json"), {
      run: runId,
      case: m.config.case,
      status: "INCOMPLETE",
      claimHistory: [],
      coverage: { planned: 3, executed: 0, graded: 0 },
      recoveryFormat: 2,
      questions: initialOutcomes(execution),
      firstFailures: [{ at: checkedAt, error: "SYNTHETIC_STOP" }],
      requests: [],
      comparison,
    });
  } else {
    const gradeFolder = path.join(runRoot, "grades", "original");
    await gradeSeries(runRoot, gradeFolder, "original", execution, async () => {
      throw Error("Unexpected live reader call in fixture test");
    });
    const grade = openSeal(path.join(gradeFolder, "grade.json"));
    seal(path.join(gradeFolder, "accounting.json"), {
      grade: bound(grade),
      claimHistory: [],
      publisher: headCommit,
      publisherTrackedDirty: false,
      atomicReportVersion: 2,
      qualification: qualificationSummary(runRoot, gradeFolder),
      at: checkedAt,
      requests: [],
      failures: [],
      comparison,
    });
  }

  return { runId, runRoot, manifest: m, execution };
}

function cloneBundle(src: string, label: string) {
  const dest = path.join(workDir, "tamper-" + label + "-" + randomUUID().slice(0, 6));
  fs.cpSync(src, dest, { recursive: true });
  return dest;
}

function resealBundleIndex(bundleRoot: string) {
  const oldIndex = openSeal(path.join(bundleRoot, "bundle.json"));
  const members: Record<string, string> = {};
  function walk(rel: string) {
    const full = path.join(bundleRoot, rel);
    const st = fs.lstatSync(full);
    if (st.isDirectory()) {
      for (const entry of fs.readdirSync(full).sort()) {
        walk(rel ? path.join(rel, entry) : entry);
      }
    } else if (rel !== "bundle.json") {
      members[rel] = sha(fs.readFileSync(full));
    }
  }
  walk("");
  fs.unlinkSync(path.join(bundleRoot, "bundle.json"));
  seal(path.join(bundleRoot, "bundle.json"), { run: oldIndex.run, members });
}

test("strict schema and comparison-config accept fixed diagnostic pair without smoke and fail closed on invalid shapes", () => {
  const histSmoke = buildSyntheticHistoricalProkV9Smoke();

  const secLiveSettings = writeJson("sec-diag-live-settings", {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
    controlSuite: syntheticWithheldSuite,
    admissionCondition: directFormalDiagnosticCondition,
  });
  const secCfgOut = path.join(workDir, "sec-diag-formal.json");
  const secRes = comparisonConfigCommand([
    "--system", secretaryParkedWorldSystem,
    "--phase", "formal",
    "--cohort", "diag-sec-live",
    "--live-settings", secLiveSettings,
    "--output", secCfgOut,
  ]);
  assert.equal(secRes.admissionCondition, directFormalDiagnosticCondition);
  assert.equal(secRes.capacityCondition, secretaryParkedWorldCondition);
  const secCfg = load(secCfgOut);
  assert.equal(secCfg.comparison.admissionCondition, directFormalDiagnosticCondition);
  assert.equal(Object.hasOwn(secCfg.comparison, "smoke"), false);
  assert.equal(Object.hasOwn(secCfg.comparison, "historicalProvenance"), false);
  assert.equal(secCfg.timeline.length, 6);
  assert.equal(secCfg.timeline.filter((e: any) => e.type === "question").length, 3);
  assert.equal(secCfg.maxJudgeCalls, 40);
  assert.equal(secCfg.workloadCallsPerEvent, 8);
  assert.doesNotThrow(() => validateComparison(secCfg));

  // Prok v9 direct formal with historical provenance bundle (and without)
  const prokLiveSettings = writeJson("prok-diag-live-settings", {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
    controlSuite: syntheticWithheldSuite,
    admissionCondition: directFormalDiagnosticCondition,
    historicalProvenance: { bundle: histSmoke.bundleDir, sha256: histSmoke.bundleSha256 },
  });
  const prokProfile = comparisonProfile({
    system: prokV9System,
    phase: "formal",
    cohort: "diag-prok-live",
    liveSettings: prokLiveSettings,
    runtimeDigest: syntheticRuntimeDigest,
  });
  assert.equal(prokProfile.comparison.admissionCondition, directFormalDiagnosticCondition);
  assert.equal(Object.hasOwn(prokProfile.comparison, "smoke"), false);
  assert.deepEqual(prokProfile.comparison.historicalProvenance, {
    bundle: histSmoke.bundleDir,
    sha256: histSmoke.bundleSha256,
  });
  assert.equal(prokProfile.timeline.length, 6);
  assert.equal(prokProfile.timeline.filter((e: any) => e.type === "question").length, 3);
  assert.equal(prokProfile.workloadCallsPerEvent, 11);
  assert.equal(prokProfile.maxJudgeCalls, 40);
  assert.doesNotThrow(() => validateComparison(prokProfile));

  const prokNoProvSettings = writeJson("prok-diag-noprov-settings", {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
    controlSuite: syntheticWithheldSuite,
    admissionCondition: directFormalDiagnosticCondition,
  });
  const prokNoProv = comparisonProfile({
    system: prokV9System,
    phase: "formal",
    cohort: "diag-prok-noprov",
    liveSettings: prokNoProvSettings,
    runtimeDigest: syntheticRuntimeDigest,
  });
  assert.equal(prokNoProv.comparison.admissionCondition, directFormalDiagnosticCondition);
  assert.equal(Object.hasOwn(prokNoProv.comparison, "historicalProvenance"), false);
  assert.doesNotThrow(() => validateComparison(prokNoProv));

  // Rehearsal CLI path works for Secretary parked-world
  const secRehOut = path.join(workDir, "sec-diag-rehearsal.json");
  const secRehRes = comparisonConfigCommand([
    "--system", secretaryParkedWorldSystem,
    "--phase", "formal",
    "--cohort", "diag-sec-reh",
    "--rehearsal", "http://127.0.0.1:19876/chat/completions",
    "--work-profile", goWorkRoute.profile,
    "--admission-condition", directFormalDiagnosticCondition,
    "--output", secRehOut,
  ]);
  assert.equal(secRehRes.admissionCondition, directFormalDiagnosticCondition);

  // Reject: CLI admission flag mixed with --live-settings
  assert.throws(
    () =>
      comparisonConfigCommand([
        "--system", secretaryParkedWorldSystem,
        "--phase", "formal",
        "--cohort", "diag-mix",
        "--live-settings", secLiveSettings,
        "--admission-condition", directFormalDiagnosticCondition,
        "--output", path.join(workDir, "mix.json"),
      ]),
    /set admissionCondition and historicalProvenance in the live settings file/,
  );

  // Reject: unknown admission tag (including obsolete prok-smoke-success-waiver-v1)
  for (const badTag of ["prok-smoke-success-waiver-v1", "issue122-direct-formal-diagnostic-v2", "", null, true]) {
    const badFile = writeJson("bad-tag-" + randomUUID().slice(0, 6), {
      workProfile: goWorkRoute.profile,
      release: baseGoRelease,
      tariff: baseGoTariff,
      controlSuite: syntheticWithheldSuite,
      admissionCondition: badTag,
    });
    assert.throws(
      () =>
        comparisonProfile({
          system: secretaryParkedWorldSystem,
          phase: "formal",
          cohort: "bad-tag",
          liveSettings: badFile,
        }),
      /Unknown diagnostic admission condition/,
    );
  }

  // Reject: Secretary inheriting Prok historical provenance
  const secWithProv = writeJson("sec-with-prov", {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
    controlSuite: syntheticWithheldSuite,
    admissionCondition: directFormalDiagnosticCondition,
    historicalProvenance: { bundle: histSmoke.bundleDir, sha256: histSmoke.bundleSha256 },
  });
  assert.throws(
    () =>
      comparisonProfile({
        system: secretaryParkedWorldSystem,
        phase: "formal",
        cohort: "sec-prov-bad",
        liveSettings: secWithProv,
      }),
    /Secretary direct-formal diagnostic admission must not bind Prok historical provenance/,
  );

  // Reject: smoke + admissionCondition together
  const bothSmokeAndDiag = writeJson("both-smoke-and-diag", {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
    controlSuite: syntheticWithheldSuite,
    smoke: { run: histSmoke.runId, sha256: histSmoke.smokeSha256 },
    admissionCondition: directFormalDiagnosticCondition,
  });
  assert.throws(
    () =>
      comparisonProfile({
        system: prokV9System,
        phase: "formal",
        cohort: "both-bad",
        liveSettings: bothSmokeAndDiag,
        runtimeDigest: syntheticRuntimeDigest,
      }),
    /Invalid Go live settings keys/,
  );

  // Reject: extra unknown field in live settings or historicalProvenance
  const extraKey = writeJson("extra-key-settings", {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
    controlSuite: syntheticWithheldSuite,
    admissionCondition: directFormalDiagnosticCondition,
    allowFailedSmoke: true,
  });
  assert.throws(
    () =>
      comparisonProfile({
        system: secretaryParkedWorldSystem,
        phase: "formal",
        cohort: "extra-bad",
        liveSettings: extraKey,
      }),
    /Invalid Go live settings keys/,
  );

  // Reject: smoke phase with admissionCondition
  assert.throws(
    () =>
      comparisonProfile({
        system: prokV9System,
        phase: "smoke",
        cohort: "smoke-diag-bad",
        endpoint: "http://127.0.0.1:19876/chat/completions",
        rehearsalWorkProfile: goWorkRoute.profile,
        runtimeDigest: syntheticRuntimeDigest,
        admissionCondition: directFormalDiagnosticCondition,
      }),
    /permitted only for formal phase/,
  );

  // Reject: unsupported arms (ordinary secretary, wide-context non-parked, pi, prok v8)
  for (const sys of ["secretary", secretaryWideContextSystem, "pi", prokV8System] as const) {
    assert.throws(
      () =>
        comparisonProfile({
          system: sys,
          phase: "formal",
          cohort: "bad-arm",
          endpoint: "http://127.0.0.1:19876/chat/completions",
          rehearsalWorkProfile: goWorkRoute.profile,
          runtimeDigest: syntheticRuntimeDigest,
          admissionCondition: directFormalDiagnosticCondition,
        }),
      /supported only for Prok v9 and Secretary parked-world/,
    );
  }

  // Reject: direct validateComparison with forged extra keys, bad provenance path, or Secretary provenance
  assert.throws(
    () =>
      validateComparison({
        ...secCfg,
        comparison: {
          ...secCfg.comparison,
          historicalProvenance: { bundle: histSmoke.bundleDir, sha256: histSmoke.bundleSha256 },
        },
      }),
    /SECRETARY_DIAGNOSTIC_MUST_NOT_BIND_HISTORICAL_PROVENANCE/,
  );
  assert.throws(
    () =>
      validateComparison({
        ...prokProfile,
        comparison: {
          ...prokProfile.comparison,
          historicalProvenance: { bundle: "relative/path", sha256: histSmoke.bundleSha256 },
        },
      }),
    /INVALID_DIAGNOSTIC_PROVENANCE_INPUT/,
  );
  assert.throws(
    () =>
      validateComparison({
        ...prokProfile,
        comparison: {
          ...prokProfile.comparison,
          smoke: { run: histSmoke.runId, sha256: histSmoke.smokeSha256 },
        },
      }),
    /Invalid comparison profile or limits/,
  );
});

test("ordinary formal rejects historical INCOMPLETE Prok v9 smoke, while direct-formal diagnostic accepts both arms and validates historical provenance with differing source", () => {
  const histSmoke = buildSyntheticHistoricalProkV9Smoke({
    historicalSource: "c999987a2510b3d14a91231116e2adaa27899011",
  });
  const { pin, digest: currentRuntimeDigest, sources } = makeProkV9RuntimePin();

  // 1. Ordinary Prok v9 formal pointing at the exact stopped historical INCOMPLETE smoke MUST reject
  const ordinaryLiveSettings = writeJson("ord-prok-live-settings", {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
    controlSuite: syntheticWithheldSuite,
    smoke: { run: histSmoke.runId, sha256: histSmoke.smokeSha256 },
  });
  const ordinaryProk = comparisonProfile({
    system: prokV9System,
    phase: "formal",
    cohort: "ord-prok-reject",
    liveSettings: ordinaryLiveSettings,
    runtimeDigest: currentRuntimeDigest,
  });
  const ordinaryManifest: any = {
    ...syntheticLiveManifest(ordinaryProk, { pin, sources }),
    nativeV6MemoryPolicy: prokV6MemoryPolicy,
    nativeV8FeedbackPolicy: prokV8FeedbackPolicy,
    nativeV9ShellPolicy: prokV9ShellPolicy,
    goRoutingPolicy: prokGoRoutingPolicy,
  };
  assert.throws(
    () => verifySmoke(ordinaryManifest),
    /stopped, matching smoke/,
  );

  // 2. Direct-formal diagnostic Prok v9 with historical provenance (differing source commit!) MUST pass
  const diagProkSettings = writeJson("diag-prok-prov-settings", {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
    controlSuite: syntheticWithheldSuite,
    admissionCondition: directFormalDiagnosticCondition,
    historicalProvenance: { bundle: histSmoke.bundleDir, sha256: histSmoke.bundleSha256 },
  });
  const diagProk = comparisonProfile({
    system: prokV9System,
    phase: "formal",
    cohort: "diag-prok-ok",
    liveSettings: diagProkSettings,
    runtimeDigest: currentRuntimeDigest,
  });
  const preparedProk = prepareDiagnosticAdmission(diagProk, verifyBundle);
  assert.ok(preparedProk);
  // Local filesystem path MUST be stripped from manifestConfig
  assert.equal(Object.hasOwn(preparedProk.manifestConfig.comparison.historicalProvenance, "bundle"), false);
  assert.deepEqual(preparedProk.manifestConfig.comparison.historicalProvenance, {
    bundleSha256: histSmoke.bundleSha256,
    run: histSmoke.runId,
    smokeSha256: histSmoke.smokeSha256,
  });
  assert.equal(preparedProk.diagnosticAdmission.arm, "prok-v9");
  assert.equal(preparedProk.diagnosticAdmission.authorization, DIAGNOSTIC_ADMISSION_AUTHORIZATION);
  assert.equal(preparedProk.diagnosticAdmission.qualification, DIAGNOSTIC_ADMISSION_QUALIFICATION);
  assert.equal(preparedProk.diagnosticAdmission.historicalProvenance?.source, histSmoke.historicalSource);
  assert.equal(preparedProk.diagnosticAdmission.historicalProvenance?.status, "INCOMPLETE");
  assert.equal(
    preparedProk.diagnosticAdmission.historicalProvenance?.qualification,
    HISTORICAL_PROVENANCE_QUALIFICATION,
  );
  const diagProkManifest: any = {
    ...syntheticLiveManifest(preparedProk.manifestConfig, { pin, sources }),
    diagnosticAdmission: preparedProk.diagnosticAdmission,
  };
  assert.doesNotThrow(() => verifySmoke(diagProkManifest));

  // 3. Direct-formal diagnostic Secretary parked-world (NO smoke, NO Prok provenance) MUST pass
  const diagSecSettings = writeJson("diag-sec-ok-settings", {
    workProfile: goWorkRoute.profile,
    release: baseGoRelease,
    tariff: baseGoTariff,
    controlSuite: syntheticWithheldSuite,
    admissionCondition: directFormalDiagnosticCondition,
  });
  const diagSec = comparisonProfile({
    system: secretaryParkedWorldSystem,
    phase: "formal",
    cohort: "diag-sec-ok",
    liveSettings: diagSecSettings,
  });
  const preparedSec = prepareDiagnosticAdmission(diagSec, verifyBundle);
  assert.ok(preparedSec);
  assert.equal(preparedSec.diagnosticAdmission.arm, "secretary-parked-world");
  assert.equal(preparedSec.diagnosticAdmission.historicalProvenance, null);
  const diagSecManifest: any = {
    ...syntheticLiveManifest(preparedSec.manifestConfig),
    diagnosticAdmission: preparedSec.diagnosticAdmission,
  };
  assert.equal(diagSecManifest.workLimits.contextTokens, secretaryWideContextPolicy.contextTokens);
  assert.equal(diagSecManifest.workLimits.outputTokens, secretaryWideContextPolicy.outputTokens);
  assert.doesNotThrow(() => verifySmoke(diagSecManifest));

  // 4. Reject bad provenance hash, tampered historical archive, overlapping inputs, or unknown tag on verifySmoke
  assert.throws(
    () =>
      verifyHistoricalProvenanceBundle(
        histSmoke.bundleDir,
        "0".repeat(64),
        diagProk.timeline ? { id: diagProk.case, timeline: diagProk.timeline } : undefined,
        verifyBundle,
      ),
    /DIAGNOSTIC_PROVENANCE_BUNDLE_SHA256_MISMATCH/,
  );

  // Input separation check: historical smoke text overlapping a current formal event must reject
  const overlapSmoke = buildSyntheticHistoricalProkV9Smoke({
    event1Text: diagProk.timeline[0].text,
  });
  assert.throws(
    () =>
      verifyHistoricalProvenanceBundle(
        overlapSmoke.bundleDir,
        overlapSmoke.bundleSha256,
        { id: diagProk.case, timeline: diagProk.timeline },
        verifyBundle,
      ),
    /DIAGNOSTIC_PROVENANCE_INPUT_SEPARATION_VIOLATION/,
  );

  // Unknown tag directly on verifySmoke rejects
  assert.throws(
    () =>
      verifySmoke({
        ...diagSecManifest,
        config: {
          ...diagSecManifest.config,
          comparison: {
            ...diagSecManifest.config.comparison,
            admissionCondition: "forged-tag-v1",
          },
        },
      }),
    /UNKNOWN_DIAGNOSTIC_ADMISSION_CONDITION/,
  );
});

test("export, self-contained bundle verification, report/replay, target-disabled regrade, compare, experiment-policy, and tamper rejection", async () => {
  const histSmoke = buildSyntheticHistoricalProkV9Smoke({
    historicalSource: "c999987a2510b3d14a91231116e2adaa27899011",
  });
  const secDiagRun = await buildSyntheticFormalRun({
    arm: "secretary-parked-world",
    diagnostic: true,
  });
  const secOrdRun = await buildSyntheticFormalRun({
    arm: "secretary-parked-world",
    diagnostic: false,
  });
  const prokDiagRun = await buildSyntheticFormalRun({
    arm: "prok-v9",
    diagnostic: true,
    historicalProvenance: { bundle: histSmoke.bundleDir, sha256: histSmoke.bundleSha256 },
  });
  const prokIncompleteRun = await buildSyntheticFormalRun({
    arm: "prok-v9",
    diagnostic: true,
    historicalProvenance: { bundle: histSmoke.bundleDir, sha256: histSmoke.bundleSha256 },
    incompleteOnly: true,
  });

  const secDiagBundle = path.join(workDir, "bundle-sec-diag");
  const secOrdBundle = path.join(workDir, "bundle-sec-ord");
  const prokDiagBundle = path.join(workDir, "bundle-prok-diag");
  const prokIncompleteBundle = path.join(workDir, "bundle-prok-incomplete");

  pack(secDiagRun.runRoot, secDiagBundle);
  pack(secOrdRun.runRoot, secOrdBundle);
  pack(prokDiagRun.runRoot, prokDiagBundle);
  pack(prokIncompleteRun.runRoot, prokIncompleteBundle);

  // Prove self-contained portability: delete the original local provenance bundle on disk,
  // then verify the exported Prok formal bundle independently!
  fs.rmSync(histSmoke.bundleDir, { recursive: true, force: true });
  assert.equal(fs.existsSync(histSmoke.bundleDir), false);
  assert.doesNotThrow(() => verifyBundle(prokDiagBundle));
  assert.doesNotThrow(() => verifyBundle(prokIncompleteBundle));
  assert.doesNotThrow(() => verifyBundle(secDiagBundle));
  assert.doesNotThrow(() => verifyBundle(secOrdBundle));

  // Report + dual-disabled byte-identical replay on BOTH diagnostic arms and INCOMPLETE run
  const prevTarget = process.env.BENCHMARK_DISABLE_TARGET;
  const prevJudge = process.env.BENCHMARK_DISABLE_JUDGE;
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  process.env.BENCHMARK_DISABLE_JUDGE = "1";
  try {
    const secOut1 = path.join(workDir, "rep-sec-1");
    const secOut2 = path.join(workDir, "rep-sec-2");
    await operatorCommand("report", ["--bundle", secDiagBundle, "--output", secOut1]);
    await operatorCommand("report", ["--bundle", secDiagBundle, "--output", secOut2]);
    assert.deepEqual(
      fs.readFileSync(path.join(secOut1, "report.json")),
      fs.readFileSync(path.join(secOut2, "report.json")),
    );
    assert.deepEqual(
      fs.readFileSync(path.join(secOut1, "report.md")),
      fs.readFileSync(path.join(secOut2, "report.md")),
    );
    const secRepJson = load(path.join(secOut1, "report.json"));
    const secRepMd = fs.readFileSync(path.join(secOut1, "report.md"), "utf8");
    assert.equal(secRepJson.comparison.admissionCondition, directFormalDiagnosticCondition);
    assert.equal(secRepJson.comparison.diagnosticAdmission.arm, "secretary-parked-world");
    assert.equal(secRepJson.comparison.diagnosticAdmission.historicalProvenance, null);
    assert.match(secRepMd, /Admission condition: issue122-direct-formal-diagnostic-v1 · secretary-parked-world/);
    assert.match(secRepMd, /DIAGNOSTIC_ONLY_NOT_ORDINARY_QUALIFIED_BASELINE/);

    const prokOut = path.join(workDir, "rep-prok-1");
    await operatorCommand("report", ["--bundle", prokDiagBundle, "--output", prokOut]);
    const prokRepJson = load(path.join(prokOut, "report.json"));
    const prokRepMd = fs.readFileSync(path.join(prokOut, "report.md"), "utf8");
    assert.equal(prokRepJson.comparison.admissionCondition, directFormalDiagnosticCondition);
    assert.equal(prokRepJson.comparison.diagnosticAdmission.arm, "prok-v9");
    assert.equal(
      prokRepJson.comparison.diagnosticAdmission.historicalProvenance.bundleSha256,
      histSmoke.bundleSha256,
    );
    assert.equal(
      prokRepJson.comparison.diagnosticAdmission.historicalProvenance.smokeSha256,
      histSmoke.smokeSha256,
    );
    assert.match(prokRepMd, /Admission condition: issue122-direct-formal-diagnostic-v1 · prok-v9/);
    assert.match(prokRepMd, new RegExp(`Historical provenance \\(not qualification\\): run ${histSmoke.runId} · bundle ${histSmoke.bundleSha256}`));

    // INCOMPLETE diagnostic report preserves admission condition & historical provenance hash
    const incOut = path.join(workDir, "rep-prok-inc");
    await operatorCommand("report", ["--bundle", prokIncompleteBundle, "--output", incOut]);
    const incJson = load(path.join(incOut, "report.json"));
    const incMd = fs.readFileSync(path.join(incOut, "report.md"), "utf8");
    assert.equal(incJson.status, "INCOMPLETE");
    assert.equal(incJson.comparison.admissionCondition, directFormalDiagnosticCondition);
    assert.equal(incJson.comparison.diagnosticAdmission.historicalProvenance.bundleSha256, histSmoke.bundleSha256);
    assert.match(incMd, /Admission condition: issue122-direct-formal-diagnostic-v1 · prok-v9/);

    // Compare diagnostic pair vs diagnostic-to-ordinary
    const cmpPair: any = await operatorCommand("compare", [
      "--bundle", prokDiagBundle,
      "--reference", secDiagBundle,
    ]);
    assert.equal(cmpPair.sameAdmissionCondition, true);
    assert.equal(cmpPair.admissionConditions[0].arm, "prok-v9");
    assert.equal(cmpPair.admissionConditions[0].historicalProvenanceSha256, histSmoke.bundleSha256);
    assert.equal(cmpPair.admissionConditions[1].arm, "secretary-parked-world");
    assert.equal(cmpPair.admissionConditions[1].historicalProvenanceSha256, null);

    const cmpMixed: any = await operatorCommand("compare", [
      "--bundle", secDiagBundle,
      "--reference", secOrdBundle,
    ]);
    assert.equal(cmpMixed.sameAdmissionCondition, false);
    assert.equal(cmpMixed.admissionConditions[0].qualification, DIAGNOSTIC_ADMISSION_QUALIFICATION);
    assert.equal(cmpMixed.admissionConditions[1].qualification, "ORDINARY_CONDITION_NO_DIAGNOSTIC_ADMISSION");

    // Target-disabled regrade preserves diagnostic admission tag and provenance (run on clean clone)
    delete process.env.BENCHMARK_DISABLE_JUDGE;
    const secDiagForRegrade = path.join(workDir, "bundle-sec-diag-regrade");
    fs.cpSync(secDiagBundle, secDiagForRegrade, { recursive: true });
    const regradeRes: any = await operatorCommand("regrade", ["--bundle", secDiagForRegrade]);
    const regradedJson = load(regradeRes.json);
    assert.equal(regradedJson.comparison.admissionCondition, directFormalDiagnosticCondition);
    assert.equal(regradedJson.comparison.diagnosticAdmission.arm, "secretary-parked-world");

    // Experiment policy classifies changed admissionCondition as NEW_GROUP (never pooled)
    const secDiagRep = load(path.join(secOut1, "report.json"));
    const secOrdOut = path.join(workDir, "rep-sec-ord");
    await operatorCommand("report", ["--bundle", secOrdBundle, "--output", secOrdOut]);
    const secOrdRep = load(path.join(secOrdOut, "report.json"));
    const plannedIds = secDiagRun.manifest.suite.timeline
      .filter((e: any) => e.type === "question")
      .map((e: any) => e.id);
    const compat = describeCompatibility(
      {
        parent: "p1",
        repeat: 1,
        manifest: secDiagRun.manifest,
        report: secDiagRep,
        expectedQuestionIds: plannedIds,
        durationMs: 1200,
        canonicalIndexSha256: sha("slot-1"),
      },
      {
        parent: "p1",
        repeat: 2,
        manifest: secOrdRun.manifest,
        report: secOrdRep,
        expectedQuestionIds: plannedIds,
        durationMs: 1200,
        canonicalIndexSha256: sha("slot-2"),
      },
      "native-batch",
    );
    assert.equal(
      compat.fields.find((f) => f.field === "comparison.admissionCondition")?.action,
      "NEW_GROUP",
    );
    assert.equal(
      compat.fields.find((f) => f.field === "manifest.diagnosticAdmission")?.action,
      "NEW_GROUP",
    );
    assert.notEqual(compat.action, "COMPATIBLE");
  } finally {
    if (prevTarget === undefined) delete process.env.BENCHMARK_DISABLE_TARGET;
    else process.env.BENCHMARK_DISABLE_TARGET = prevTarget;
    if (prevJudge === undefined) delete process.env.BENCHMARK_DISABLE_JUDGE;
    else process.env.BENCHMARK_DISABLE_JUDGE = prevJudge;
  }

  // --- Tamper & reseal rejection controls ---

  // Tamper 1: Reseal accounting.json with stripped diagnosticAdmission
  {
    const t = cloneBundle(secDiagBundle, "strip-accounting");
    const accPath = path.join(t, "grades/original/accounting.json");
    const acc = openSeal(accPath);
    delete acc.comparison.diagnosticAdmission;
    delete acc.comparison.admissionCondition;
    fs.unlinkSync(accPath);
    seal(accPath, acc);
    resealBundleIndex(t);
    assert.throws(() => verifyBundle(t), /DIAGNOSTIC_REPORT_ADMISSION_MISMATCH/);
    assert.throws(() => writeReport(t, "original", path.join(t, "out")), /DIAGNOSTIC_REPORT_ADMISSION_MISMATCH/);
  }

  // Tamper 2: Reseal receipt.json with forged manifest digest / altered admission tag
  {
    const t = cloneBundle(prokDiagBundle, "forged-receipt");
    const rPath = path.join(t, DIAGNOSTIC_RECEIPT_MEMBER);
    const receipt = openSeal(rPath);
    receipt.diagnosticAdmission.qualification = "ORDINARY_QUALIFIED";
    fs.unlinkSync(rPath);
    seal(rPath, receipt);
    resealBundleIndex(t);
    assert.throws(() => verifyBundle(t), /DIAGNOSTIC_ADMISSION_RECEIPT_MISMATCH/);
  }

  // Tamper 3: Remove diagnostic-admission/receipt.json and reseal bundle.json
  {
    const t = cloneBundle(secDiagBundle, "missing-receipt");
    fs.unlinkSync(path.join(t, DIAGNOSTIC_RECEIPT_MEMBER));
    resealBundleIndex(t);
    assert.throws(() => verifyBundle(t), /MISSING_DIAGNOSTIC_ADMISSION_RECEIPT/);
  }

  // Tamper 4: Tamper embedded historical smoke.json inside Prok bundle and reseal outer bundle.json
  {
    const t = cloneBundle(prokDiagBundle, "tamper-embedded-smoke");
    const embeddedSmoke = path.join(t, DIAGNOSTIC_PROVENANCE_PREFIX, "smoke.json");
    const s = openSeal(embeddedSmoke);
    s.status = "SMOKE_ONLY";
    fs.unlinkSync(embeddedSmoke);
    seal(embeddedSmoke, s);
    resealBundleIndex(t);
    assert.throws(() => verifyBundle(t), /BUNDLE_MEMBER_CHANGED/);
  }

  // Tamper 5: Inject diagnostic-admission receipt into an ORDINARY bundle and reseal
  {
    const t = cloneBundle(secOrdBundle, "inject-ordinary");
    seal(path.join(t, DIAGNOSTIC_RECEIPT_MEMBER), { schema: 1, forged: true });
    resealBundleIndex(t);
    assert.throws(() => verifyBundle(t), /UNEXPECTED_DIAGNOSTIC_ADMISSION_ARTIFACT/);
  }

  // Tamper 6: Recursive embedding attempt (passing a diagnostic bundle as historicalProvenance)
  {
    const outerBundleSha = sha(fs.readFileSync(path.join(prokDiagBundle, "bundle.json")));
    assert.throws(
      () => verifyHistoricalProvenanceBundle(prokDiagBundle, outerBundleSha, undefined, verifyBundle),
      /UNSAFE_DIAGNOSTIC_PROVENANCE_MEMBER|DIAGNOSTIC_PROVENANCE_MUST_BE_PROK_V9_SMOKE/,
    );
  }

  // Tamper 7: Symlink inside provenance bundle rejected
  {
    const t = cloneBundle(prokDiagBundle, "symlink-provenance");
    const provDir = path.join(t, DIAGNOSTIC_PROVENANCE_PREFIX);
    const linkTarget = path.join(workDir, "outside-target.txt");
    fs.writeFileSync(linkTarget, "outside");
    const smokeFile = path.join(provDir, "smoke.json");
    fs.unlinkSync(smokeFile);
    fs.symlinkSync(linkTarget, smokeFile);
    assert.throws(() => verifyDiagnosticAdmissionEvidence(t, prokDiagRun.manifest, verifyBundle), /Symlink|symlink|link/i);
  }
});

test("evaluateOperatorChild rejects TOCTOU-mutated copied historical provenance before target start or dispatch", async () => {
  const histSmoke = buildSyntheticHistoricalProkV9Smoke({
    historicalSource: "c999987a2510b3d14a91231116e2adaa27899011",
  });
  const { pin, digest: currentRuntimeDigest, sources } = makeProkV9RuntimePin();
  const rawProfile = comparisonProfile({
    system: prokV9System,
    phase: "formal",
    cohort: "diag-toctou-" + randomUUID().slice(0, 8),
    endpoint: "http://127.0.0.1:19876/chat/completions",
    rehearsalWorkProfile: goWorkRoute.profile,
    runtimeDigest: currentRuntimeDigest,
    admissionCondition: directFormalDiagnosticCondition,
    historicalProvenance: { bundle: histSmoke.bundleDir, sha256: histSmoke.bundleSha256 },
  });
  const cfgPath = writeJson("toctou-cfg-" + randomUUID().slice(0, 8), rawProfile);
  const loadedCfg = config(cfgPath);
  const diagnostic = prepareDiagnosticAdmission(loadedCfg, verifyBundle);
  assert.ok(diagnostic);
  const m: any = {
    ...manifest(diagnostic.manifestConfig, { pin, sources }),
    nativeV6MemoryPolicy: prokV6MemoryPolicy,
    nativeV8FeedbackPolicy: prokV8FeedbackPolicy,
    nativeV9ShellPolicy: prokV9ShellPolicy,
    goRoutingPolicy: prokGoRoutingPolicy,
    diagnosticAdmission: diagnostic.diagnosticAdmission,
  };
  const prepared = { m, installed: undefined, diagnostic };

  // Case 1: Mutate member inside historical provenance AFTER prepare and BEFORE evaluate copies it
  const smokePath = path.join(histSmoke.bundleDir, "smoke.json");
  const mutatedSmoke = openSeal(smokePath);
  mutatedSmoke.status = "SMOKE_ONLY";
  fs.unlinkSync(smokePath);
  seal(smokePath, mutatedSmoke);

  const runId1 = randomUUID();
  const prevTarget = process.env.BENCHMARK_DISABLE_TARGET;
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  try {
    await assert.rejects(
      () => evaluateOperatorChild(prepared, cfgPath, undefined, runId1),
      /BUNDLE_MEMBER_CHANGED/,
    );
    const runRoot1 = rootFor(runId1);
    assert.equal(fs.existsSync(path.join(runRoot1, "target")), false);
    assert.equal(fs.existsSync(path.join(runRoot1, "transport")), false);
    assert.equal(fs.existsSync(path.join(runRoot1, "series-started.json")), false);

    // Case 2: Reseal bundle.json on mutated historical provenance -> bundleSha256 mismatch BEFORE dispatch
    const idx = openSeal(path.join(histSmoke.bundleDir, "bundle.json"));
    idx.members["smoke.json"] = sha(fs.readFileSync(smokePath));
    fs.unlinkSync(path.join(histSmoke.bundleDir, "bundle.json"));
    seal(path.join(histSmoke.bundleDir, "bundle.json"), idx);

    const runId2 = randomUUID();
    await assert.rejects(
      () => evaluateOperatorChild(prepared, cfgPath, undefined, runId2),
      /DIAGNOSTIC_PROVENANCE_BUNDLE_SHA256_MISMATCH/,
    );
    const runRoot2 = rootFor(runId2);
    assert.equal(fs.existsSync(path.join(runRoot2, "target")), false);
    assert.equal(fs.existsSync(path.join(runRoot2, "transport")), false);
    assert.equal(fs.existsSync(path.join(runRoot2, "series-started.json")), false);
  } finally {
    if (prevTarget === undefined) delete process.env.BENCHMARK_DISABLE_TARGET;
    else process.env.BENCHMARK_DISABLE_TARGET = prevTarget;
  }
});

test("live formal diagnostic downgrade by stripping metadata and resealing without smoke is rejected while ordinary live smoke-ref, rehearsal, and smoke bundles stay valid", async () => {
  const histSmoke = buildSyntheticHistoricalProkV9Smoke({
    historicalSource: "c999987a2510b3d14a91231116e2adaa27899011",
  });

  // Non-comparison historical live runs never had a comparison smoke gate.
  assert.doesNotThrow(() => verifyDiagnosticAdmissionEvidence(
    workDir, { config: { workload: "deepseek" } }, verifyBundle, {},
  ));

  const liveSecDiag = await buildSyntheticFormalRun({
    arm: "secretary-parked-world",
    diagnostic: true,
    liveWorkload: true,
    incompleteOnly: true,
  });
  const liveProkDiag = await buildSyntheticFormalRun({
    arm: "prok-v9",
    diagnostic: true,
    historicalProvenance: { bundle: histSmoke.bundleDir, sha256: histSmoke.bundleSha256 },
    liveWorkload: true,
    incompleteOnly: true,
  });
  const liveSecOrd = await buildSyntheticFormalRun({
    arm: "secretary-parked-world",
    diagnostic: false,
    liveWorkload: true,
    smokeRef: { run: histSmoke.runId, sha256: histSmoke.smokeSha256 },
    incompleteOnly: true,
  });
  const rehSecOrd = await buildSyntheticFormalRun({
    arm: "secretary-parked-world",
    diagnostic: false,
  });

  const liveSecDiagBundle = path.join(workDir, "bundle-live-sec-diag");
  const liveProkDiagBundle = path.join(workDir, "bundle-live-prok-diag");
  const liveSecOrdBundle = path.join(workDir, "bundle-live-sec-ord");
  const rehSecOrdBundle = path.join(workDir, "bundle-reh-sec-ord");

  pack(liveSecDiag.runRoot, liveSecDiagBundle);
  pack(liveProkDiag.runRoot, liveProkDiagBundle);
  pack(liveSecOrd.runRoot, liveSecOrdBundle);
  pack(rehSecOrd.runRoot, rehSecOrdBundle);

  // Positive controls: live smoke, both live diagnostic arms, ordinary live formal with valid smoke ref,
  // and ordinary rehearsal formal without smoke ref all pass independent verification.
  assert.doesNotThrow(() => verifyBundle(histSmoke.bundleDir));
  fs.rmSync(histSmoke.bundleDir, { recursive: true, force: true });
  assert.doesNotThrow(() => verifyBundle(liveSecDiagBundle));
  assert.doesNotThrow(() => verifyBundle(liveProkDiagBundle));
  assert.doesNotThrow(() => verifyBundle(liveSecOrdBundle));
  assert.doesNotThrow(() => verifyBundle(rehSecOrdBundle));

  function downgradeLiveDiagnosticBundle(srcBundle: string, label: string) {
    const t = cloneBundle(srcBundle, label);
    const mPath = path.join(t, "manifest.json");
    const ePath = path.join(t, "execution.json");
    const incPath = path.join(t, "incomplete.json");

    const m = openSeal(mPath);
    delete m.diagnosticAdmission;
    delete m.config.comparison.admissionCondition;
    delete m.config.comparison.historicalProvenance;
    assert.equal(m.config.workload, "deepseek");
    assert.equal(m.config.comparison.phase, "formal");
    assert.equal(Object.hasOwn(m.config.comparison, "smoke"), false);

    const e = openSeal(ePath);
    e.manifest = m;

    const inc = openSeal(incPath);
    delete inc.comparison.admissionCondition;
    delete inc.comparison.diagnosticAdmission;
    inc.comparison.limitation = "Synthetic formal test limitation.";

    fs.rmSync(path.join(t, DIAGNOSTIC_ADMISSION_DIR), { recursive: true, force: true });
    fs.unlinkSync(mPath);
    seal(mPath, m);
    fs.unlinkSync(ePath);
    seal(ePath, e);
    fs.unlinkSync(incPath);
    seal(incPath, inc);
    resealBundleIndex(t);
    return t;
  }

  const prevTarget = process.env.BENCHMARK_DISABLE_TARGET;
  const prevJudge = process.env.BENCHMARK_DISABLE_JUDGE;
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  process.env.BENCHMARK_DISABLE_JUDGE = "1";
  try {
    for (const [label, src] of [
      ["downgrade-live-sec", liveSecDiagBundle],
      ["downgrade-live-prok", liveProkDiagBundle],
    ] as const) {
      const downgraded = downgradeLiveDiagnosticBundle(src, label);
      assert.throws(() => verifyBundle(downgraded), /ORDINARY_LIVE_FORMAL_REQUIRES_SMOKE_REF/);
      assert.throws(
        () => writeReport(downgraded, "original", path.join(downgraded, "out")),
        /ORDINARY_LIVE_FORMAL_REQUIRES_SMOKE_REF/,
      );
      await assert.rejects(
        () => operatorCommand("report", ["--bundle", downgraded, "--output", path.join(downgraded, "cli-out")]),
        /ORDINARY_LIVE_FORMAL_REQUIRES_SMOKE_REF/,
      );
      await assert.rejects(
        () => operatorCommand("compare", ["--bundle", downgraded, "--reference", liveSecOrdBundle]),
        /ORDINARY_LIVE_FORMAL_REQUIRES_SMOKE_REF/,
      );
      await assert.rejects(
        () => operatorCommand("regrade", ["--bundle", downgraded]),
        /ORDINARY_LIVE_FORMAL_REQUIRES_SMOKE_REF/,
      );

      // Malformed or extra-key smoke reference on downgraded live formal bundle is still rejected
      for (const badSmoke of [
        { run: "not-a-uuid", sha256: "deadbeef" },
        { run: histSmoke.runId, sha256: histSmoke.smokeSha256, extra: true },
      ]) {
        const mPath = path.join(downgraded, "manifest.json");
        const ePath = path.join(downgraded, "execution.json");
        const badM = openSeal(mPath);
        badM.config.comparison.smoke = badSmoke;
        const badE = openSeal(ePath);
        badE.manifest = badM;
        fs.unlinkSync(mPath);
        seal(mPath, badM);
        fs.unlinkSync(ePath);
        seal(ePath, badE);
        resealBundleIndex(downgraded);
        assert.throws(() => verifyBundle(downgraded), /ORDINARY_LIVE_FORMAL_REQUIRES_SMOKE_REF/);
      }
    }

    // Tagged live formal bundle with stripped manifest.diagnosticAdmission or co-occurring smoke is rejected
    {
      const t = cloneBundle(liveSecDiagBundle, "tagged-missing-manifest-meta");
      const mPath = path.join(t, "manifest.json");
      const ePath = path.join(t, "execution.json");
      const m = openSeal(mPath);
      delete m.diagnosticAdmission;
      const e = openSeal(ePath);
      e.manifest = m;
      fs.unlinkSync(mPath);
      seal(mPath, m);
      fs.unlinkSync(ePath);
      seal(ePath, e);
      resealBundleIndex(t);
      assert.throws(() => verifyBundle(t), /INVALID_DIAGNOSTIC_ADMISSION_MANIFEST/);
    }
    {
      const t = cloneBundle(liveSecDiagBundle, "tagged-with-smoke");
      const mPath = path.join(t, "manifest.json");
      const ePath = path.join(t, "execution.json");
      const m = openSeal(mPath);
      m.config.comparison.smoke = { run: histSmoke.runId, sha256: histSmoke.smokeSha256 };
      const e = openSeal(ePath);
      e.manifest = m;
      fs.unlinkSync(mPath);
      seal(mPath, m);
      fs.unlinkSync(ePath);
      seal(ePath, e);
      resealBundleIndex(t);
      assert.throws(() => verifyBundle(t), /INVALID_DIAGNOSTIC_ADMISSION_SCOPE/);
    }

    // Ordinary live formal WITH valid smoke ref and rehearsal formal WITHOUT smoke ref both report cleanly
    await operatorCommand("report", ["--bundle", liveSecOrdBundle, "--output", path.join(workDir, "rep-live-sec-ord")]);
    await operatorCommand("report", ["--bundle", rehSecOrdBundle, "--output", path.join(workDir, "rep-reh-sec-ord")]);
  } finally {
    if (prevTarget === undefined) delete process.env.BENCHMARK_DISABLE_TARGET;
    else process.env.BENCHMARK_DISABLE_TARGET = prevTarget;
    if (prevJudge === undefined) delete process.env.BENCHMARK_DISABLE_JUDGE;
    else process.env.BENCHMARK_DISABLE_JUDGE = prevJudge;
  }
});
