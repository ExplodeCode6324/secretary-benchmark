/** Offline H2 bytes only. No CLI, credential, lease, transport or target. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { repository, sha } from "../../online/benchmark/io.ts";
import { SandboxLedger } from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { mapRoute } from "../../online/benchmark/measurement/v3/grading/routes.ts";
import type { EvidenceRef } from "../../online/benchmark/measurement/v3/contract.ts";
import {
  freezeFormal,
  go,
} from "../../online/benchmark/measurement/formal/contract.ts";
import { verifyFormal } from "../../online/benchmark/measurement/formal/journal.ts";
import {
  windowSchedule,
  disabledJudge,
} from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import { inspectIsolation } from "../../online/benchmark/measurement/formal/host/isolation.ts";
import { stockExclusion } from "../../online/benchmark/measurement/formal/host/audit.ts";

const h = sha("fixture-only");
const endpoint = "http://127.0.0.1:1/v1/chat/completions";
const now = "2025-01-01T00:05:00.000Z";
const tools = [
  "sandbox_mail",
  "sandbox_task_registry",
  "sandbox_resource_read",
];
const common = {
  runtime: h,
  adapter: h,
  initial: h,
  prompts: h,
  tools,
  permissions: ["isolated", "resource-pages-v2"],
};
const build = {
  variant: "original" as const,
  fingerprint: h,
  manifestSha256: h,
  hostImageId: "sha256:" + h,
};
const schedule = windowSchedule({
  purpose: "window",
  batch: "offline-isolation-stock",
  seed: h,
  route: { kind: "fixture", endpoint },
  semanticTime: "2025-01-01T00:00:00.000Z",
  deadline: "2025-01-02T00:00:00.000Z",
  idleMs: 60000,
  backoffMs: 10,
  maxDurationMs: 180000,
  maxSteps: 180,
  conditions: {
    source: h,
    judge: disabledJudge,
    tooling: h,
    policy: h,
    evidence: h,
    arms: {
      secretary: { ...common, profile: pairProfile("secretary", 128000) },
      prokbot: {
        ...common,
        profile: pairProfile("prokbot", 128000),
        prokbotBuild: build,
      },
    },
  },
});
function fixture(fault = "") {
  const base = path.join(repository, ".local/benchmark");
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const root = fs.mkdtempSync(path.join(base, "test-isolation-"));
  try {
    const { spec, workload } = schedule.select(schedule.manifest.runs[1].run);
    const frozen = freezeFormal(spec);
    const { run, schema, sample, arm, repeat } = spec.plan;
    const scope = { run, schema, sample, arm, repeat, freeze: frozen.freeze };
    const absent = { reason: "UNOBSERVED" as const, detail: "offline fixture" };
    const at = fault === "expired" ? "2025-01-03T00:00:00.000Z" : now;
    function put(name: string, text: string) {
      fs.writeFileSync(path.join(root, name), text, { mode: 0o600 });
      return sha(text);
    }
    let head = {
      owner: "offline-fixture",
      count: 0,
      digest: put("frozen.json", JSON.stringify(frozen)),
    };
    function event(entry: unknown) {
      const count = head.count + 1;
      const digest = put(
        "event-" + String(count).padStart(9, "0") + ".json",
        JSON.stringify({ entry, parent: head, at }),
      );
      head = { ...head, count, digest };
    }
    const blob = (value: unknown) => {
      const data = JSON.stringify(value);
      const sha256 = put(sha(data) + ".blob", data);
      return {
        sha256,
        bytes: Buffer.byteLength(data),
        mediaType: "application/json",
      };
    };
    const refs: EvidenceRef[] = [];
    let step = spec.actions[0];
    function record(source: string, value: unknown) {
      const wire = source.startsWith("capture.");
      const ref: EvidenceRef = {
        ...scope,
        at,
        sequence: step.sequence,
        phase: step.phase,
        kind: wire ? "wire" : "host",
        sourceVersion: "formal-v1",
        source,
        session: absent,
        execution: absent,
        task: absent,
        watermark: absent,
        call: wire ? { value: "wire-1" } : absent,
        content: { value: blob(value) },
      };
      refs.push(ref);
      event({ type: "evidence", ref });
      return ref;
    }
    const save = (dispatch: string, state: unknown) =>
      event({
        type: "checkpoint",
        key: step.key,
        value: {
          ...scope,
          at,
          sequence: step.sequence,
          phase: step.phase,
          dispatch,
          state: blob(state),
          watermark: absent,
          evidence: refs.splice(0),
        },
      });
    const reserve = () =>
      save("RESERVED", { key: step.key, inputSha256: step.inputSha256 });
    const domain = spec.bindings.domain;
    const host = new SandboxLedger(
      workload.fixtures,
      () => {},
      undefined,
      domain,
      "resource-pages-v2",
    );
    const project = "fixture-project",
      hostContainer = { pid: 1234 };
    const owner = sha("test-owner");
    event({ type: "start", recovery: null });
    event({ type: "open", name: "formal-endpoint" });
    reserve();
    event({ type: "open", name: "prokbot-domain" });
    record("prokbot.start", {
      project,
      hostContainer,
      bot: { agentId: "fixture-bot" },
      runtime: { images: { hostImageId: build.hostImageId } },
      routeMetadata: { model: go.model, brokerMode: "external" },
      isolation: {
        boxInternetBlocked: true,
        boxBrokerBlocked: true,
        hostInternetBlocked: true,
        boxReadOnlyMemoryEnforced: true,
        boxNoHostSecretsOrDockerSocket: true,
      },
      operatorSettings: {
        contextWindowTokens: 128000,
        model: go.model,
        summaryThresholdTokens: spec.plan.profile.summaryThreshold,
        route: { effort: "none", fallbacks: 0, adaptiveClassifier: false },
        sandMultitask: "0",
      },
    });
    record("prokbot.binding", {
      project,
      domain,
      owner,
      host: hostContainer,
      generation: 1,
    });
    record("prokbot.state", {
      quiescent: true,
      readback: {
        tools: {
          provenance: {
            rejected_unmatched_count: 0,
            bridge_auth_rejected_count: 0,
          },
        },
      },
    });
    record("prokbot.effects", host.snapshotState());
    save("COMPLETED", {});
    step = spec.actions[1];
    reserve();
    const delivery = workload.steps[1];
    assert.equal(delivery.action, "deliver");
    const d = delivery.delivery,
      route = mapRoute("prokbot", d);
    host.onInputDelivered(d.id, d.sequence);
    record("prokbot.input", {
      id: d.id,
      channel: route.channel,
      producer: route.producer,
    });
    const raw = {
      model: go.model,
      stream: true,
      stream_options: { include_usage: true },
      thinking: { type: "disabled" },
      reasoning_effort: "none",
      tools: [{ name: "SendToUser" }],
      messages: [
        { role: "user", content: fault === "input" ? "foreign" : route.text },
      ],
      ...(fault === "cap" ? { max_tokens: 100 } : {}),
      ...(fault === "thinking" ? { reasoning_effort: "low" } : {}),
    };
    const request = record("capture.request", raw);
    const reason =
      fault === "quota" ? "FORMAL_QUOTA_BLOCKED" : "FORMAL_CAP_UNKNOWN";
    if (fault === "reservation")
      event({
        type: "wire",
        key: h,
        action: step.key,
        request: sha(JSON.stringify(raw)),
        status: "RESERVED",
        ids: [],
      });
    event({ type: "error", reason, digest: sha(reason) });
    record("capture.receipt", {
      seq: 1,
      id: "wire-1",
      startedAt: at,
      finishedAt: at,
      stream: true,
      complete: false,
      error: reason,
      request,
      http: 0,
      assistantToolCalls: [],
      jsonSha256: sha(JSON.stringify(raw)),
      channel: "target",
      announced: go.announced,
      requestedModel: go.model,
      endpoint,
    });
    save("UNKNOWN", {
      reason: "FORMAL_CAPTURE_CLOSED",
      digest: sha("FORMAL_CAPTURE_CLOSED"),
    });
    record("prokbot.export", {
      partialTranscript: [],
      observations: [
        {
          id: d.id,
          agentId: "fixture-bot",
          idle: true,
          sequence: 1,
          messages: [],
          brokerRequests: [],
        },
      ],
    });
    record("prokbot.stop", {
      domain,
      project,
      owner,
      generation: fault === "generation" ? 2 : 1,
      cleanup: {
        ownerToken: "test-owner",
        remainingContainers: [],
        remainingNetworks: [],
        remainingVolumes: [
          "fixture-project_a",
          "fixture-project_b",
          "fixture-project_c",
        ],
      },
      stopped: true,
      locked: fault === "lock",
      retained: true,
      runDirRemoved: false,
      bridgeClosed: true,
      counts: {
        containers: 0,
        networks: fault === "network" ? 1 : 0,
        volumes: 3,
      },
    });
    event({ type: "closed", name: "prokbot-domain" });
    record("prokbot.closed", { project, stopped: true });
    if (fault === "write")
      host.execute(
        "sandbox_task_registry",
        { operation: "start", task_id: "x", session_name: "extra" },
        "unknown",
      );
    if (fault !== "no-ledger") record("prokbot.final-ledger", host.archive());
    if (fault !== "no-capture")
      record("formal.endpoint-stopped", {
        domain,
        epoch: 1,
        active: 0,
        listening: false,
        tunnel: fault === "tunnel" ? "ACTIVE" : "STOPPED",
        calls: [{ id: "wire-1", complete: false, error: reason }],
      });
    event({ type: "closed", name: "formal-endpoint" });
    event({ type: "exit", state: "FAILED" });
    put("head.json", JSON.stringify(head));
    const members = fs
      .readdirSync(root)
      .sort()
      .map((name) => {
        const data = fs.readFileSync(path.join(root, name));
        return { name, sha256: sha(data), bytes: data.length };
      });
    const digest = put(
      "seal.json",
      JSON.stringify({
        schema: "formal-seal-v1",
        freeze: frozen.freeze,
        head,
        recovery: null,
        result: "INCOMPLETE",
        members,
      }),
    );
    const v = verifyFormal(root, digest);
    const report = inspectIsolation(v, schedule);
    if (!fault) assert.equal(stockExclusion(v)?.sent, 0);
    if (fault === "reservation") assert.throws(() => stockExclusion(v));
    if (fault === "pin")
      assert.throws(() => verifyFormal(root, h), /SEAL_DIGEST/);
    return report;
  } finally {
    fs.rmSync(root, { recursive: true });
  }
}
test("P7 native stock rejection remains failed, zero reservations, isolated only with the full shutdown and final ledger", () => {
  const r = fixture();
  assert.deepEqual(r.blockers, []);
  assert.equal(r.safe, true);
  assert.equal(r.meters.refused, 1);
  assert.equal(r.meters.reserved, 0);
  assert.equal(r.calls.length, 0);
  assert.equal(r.returned, null);
  assert.equal(r.effects?.writes, 0);
  assert.equal(r.meters.delivered, 1);
  fixture("pin");
});
test("P7 changing even one stock, delivery, clock, ownership or effect witness blocks continuation", () => {
  for (const fault of [
    "cap",
    "thinking",
    "reservation",
    "input",
    "quota",
    "expired",
    "lock",
    "network",
    "generation",
    "tunnel",
    "write",
    "no-ledger",
    "no-capture",
  ]) {
    const r = fixture(fault);
    assert.equal(r.safe, false, fault);
    assert.ok(r.blockers.length, fault);
    assert.equal(r.calls.length, 0);
  }
});

// Exercise independent counters on an incomplete S domain. These deliberately
// minimal in-memory records lack a shutdown, so no outcome can advance work.
import {
  encodeReply,
  inspectRequest,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import { workload as inspectBudget } from "../../online/benchmark/measurement/formal/wire.ts";

function failedSecretary(fault = "") {
  const { spec } = schedule.select(schedule.manifest.runs[0].run);
  const frozen = freezeFormal(spec);
  const refs: any[] = [],
    blobs = new Map<string, Buffer>();
  const record = (source: string, value: unknown, seq = 1, sequence = 2) => {
    const data = Buffer.from(JSON.stringify(value)),
      digest = sha(data);
    blobs.set(digest, data);
    const r = {
      source,
      kind: "wire",
      at: now,
      sequence,
      phase: spec.actions[sequence - 1].phase,
      call: { value: "wire-" + seq },
      content: {
        value: {
          sha256: digest,
          bytes: data.length,
          mediaType: "application/json",
        },
      },
    };
    refs.push(r);
    return r;
  };
  const wire = new Map<string, any>();
  const body = {
    model: go.model,
    stream: true,
    thinking: { type: "disabled" },
    stream_options: { include_usage: true },
    max_tokens: 16384,
    messages: [
      { role: "system", content: "CONSCIOUSNESS: fixture" },
      { role: "user", content: "{}" },
    ],
  };
  const req = inspectRequest("secretary", 1, body);
  const reply = encodeReply(go.served, req, { text: "invalid draft" });
  const responseValue = reply.bytes.toString();
  const capture = record("capture.request", body);
  const bytes = Buffer.from(
    fault === "response"
      ? responseValue.replaceAll(go.served, "other")
      : responseValue,
  );
  blobs.set(sha(bytes), bytes);
  const response = record("capture.response", {});
  response.content.value = {
    sha256: sha(bytes),
    bytes: bytes.length,
    mediaType: "text/event-stream",
  };
  const ids = ["chatcmpl-v3-1"];
  const key = sha("slot");
  const receipt = {
    request: capture,
    response,
    requestKey: key,
    seq: 1,
    id: "wire-1",
    startedAt: now,
    firstByteAt: now,
    finishedAt: now,
    endpoint,
    channel: "target",
    requestedModel: go.model,
    servedModel: go.served,
    announced: go.announced,
    role: "summary",
    kind: "summary",
    http: 200,
    stream: true,
    maxTokens: fault === "cap" ? 1 : 16384,
    complete: true,
    responseIDs: ids,
    tools: [],
    assistantToolCalls: [],
    usage: fault === "usage" ? null : reply.usage,
    finish: "stop",
    jsonSha256: sha(JSON.stringify(body)),
    jsonBytes: Buffer.byteLength(JSON.stringify(body)),
    liveBudget: {
      ...inspectBudget(spec, 1, body).budget,
      status: "WITHIN_FIXTURE",
    },
  };
  record("capture.receipt", receipt);
  const action = spec.actions[1].key;
  wire.set(key, {
    key,
    status: "COMPLETED",
    request: receipt.jsonSha256,
    ids,
    action,
  });
  if (fault === "unknown")
    wire.set("unknown", { key: "unknown", status: "UNKNOWN", action });
  const held = {
    id: "input",
    session_id: "session",
    state: "CLAIMED",
    producer: "MASTER",
    loop_id: "loop",
  };
  const input = {
    inputId: held.id,
    source: "entry-1",
    producer: held.producer,
  };
  const job = {
    id: "job",
    session_id: "session",
    mode: "WORKING_MEMORY",
    state: "FAILED",
    source_start_sequence: 65,
    source_end_sequence: 90,
    source_event_ids: ["cited"],
    revision: 1,
    retry_generation: 0,
    retry_round: 0,
    validation_errors: ["INVALID"],
    updated_at: new Date(0).toISOString(),
    next_attempt_at: new Date(300000).toISOString(),
  };
  const state = "CAPACITY_BLOCKED";
  const first = {
    state,
    session: "session",
    epoch: 1,
    prefix: 65,
    sequence: 103,
    digest: "before",
    active: [],
    unresolved: [],
    backlog: [held],
    jobs: [job],
    block: {
      id: "stop",
      at: new Date(120000).toISOString(),
      sequence: 99,
      payload: {
        sent: false,
        purpose: "MAIN",
        loop_id: "loop",
        request_budget: {
          role: "main",
          estimated_tokens: 124510,
          usable_input_tokens: 109312,
          effective_context_window: 128000,
        },
      },
    },
  };
  const identity = {
    session_id: "session",
    state,
    data_domain_id: "owner",
    instance_id: "instance",
  };
  const cycle = {
    id: "cycle",
    owner: { id: "job", revision: 1, state: "FAILED" },
    state: "PENDING",
    source_boundary: { start_sequence: 65, end_sequence: 90 },
  };
  const snapshot = {
    identity,
    cursor: { sequence: 103, digest: "before" },
    core: {
      overview: { session: { state } },
      maintenance: [{ cycles: [cycle] }],
    },
  };
  const nextJob = { ...job, revision: 2, retry_round: 1 };
  const after = {
    ...first,
    sequence: 115,
    digest: "after",
    jobs: [nextJob],
    unresolved: fault === "operation" ? ["external"] : [],
  };
  const deadline = Date.parse(spec.plan.opportunities[0].deadline);
  const reason = "S_NATIVE_STILL_BLOCKED";
  record(
    "secretary.boot",
    { owner: "owner", generation: 1, instance: "instance" },
    1,
    1,
  );
  record("secretary.delivery", { input });
  record("secretary.native-first", {
    first,
    input,
    generation: fault === "generation" ? 2 : 1,
    owner: "owner",
  });
  record("secretary.block", {
    state,
    delivery: input.source,
    watermark: "mark",
    evidence: [],
  });
  record("secretary.block-frame", {
    sequence: 2,
    generation: 1,
    snapshot,
    watermark: "mark",
    evidence: [],
  });
  record("secretary.snapshot", {
    identity,
    cursor: { digest: "after", sequence: 115 },
  });
  record("secretary.backoff", {
    failure: 0,
    blocked: 120000,
    due: 300000,
    cycle: "cycle",
    owner: "job",
    block: "stop",
    loop: "loop",
    prefix: 65,
    upper: 90,
    generation: 0,
    round: 0,
    start: 120001,
    end: 300000,
    elapsedMs: 179999,
    deadline,
  });
  record("secretary.native-timing", {
    commandAt: 300100,
    workerAt: 300200,
    due: 300000,
    deadline,
    starts: 1,
    reaped: 1,
    stage: null,
    nativeAt: fault === "late" ? 305001 : 303711,
    rejected: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i, 0])),
  });
  record("secretary.native-result", {
    started: 300200,
    finished: 325000,
    middle: after,
    after,
    job: nextJob,
    crops: [],
    extractions: [],
    inputs: [{ input: held, accepted: ["evt"], handled: [] }],
    cycles: [{ id: "cycle", owner_id: "job", state: "PENDING" }],
  });
  record("secretary.recovery-failure", {
    state,
    delivery: input.source,
    reason,
    digest: sha(reason),
  });
  const error = "FORMAL_SECRETARY_CAPACITY_BLOCKED";
  const v = {
    frozen,
    refs,
    wire,
    checkpoints: [],
    state: "FAILED",
    cursor: 1,
    pending: action,
    actions: new Map(),
    owners: new Set(),
    failure: { reason: error, digest: sha(error) },
    timeline: [],
    seal: { result: "INCOMPLETE" },
    load: (r: any) => blobs.get(r.sha256),
  };
  return inspectIsolation(
    v as unknown as ReturnType<typeof verifyFormal>,
    schedule,
  );
}
test("P7 failed-frame counters preserve completed usage, real launch and the withheld request without certifying an incomplete proof", () => {
  const r = failedSecretary();
  assert.equal(r.safe, false);
  assert.equal(r.meters.complete, 1);
  assert.equal(r.meters.failedFrame, 1);
  assert.equal(r.meters.completeFrame, 0);
  assert.equal(r.meters.unresolved, 0);
  assert.equal(r.retry?.launchMs, 3711);
  assert.equal(r.retry?.lastInput, "CLAIMED");
  assert.equal(r.retry?.sent, false);
  for (const f of ["operation", "generation", "late"]) {
    assert.equal(failedSecretary(f).retry, null, f);
  }
  const missing = failedSecretary("unknown");
  assert.equal(missing.meters.unresolved, 1);
  assert.equal(missing.calls.length, 1);
  for (const f of ["response", "usage", "cap"]) {
    const changed = failedSecretary(f);
    assert.equal(changed.calls.length, 0, f);
    assert.equal(changed.meters.usageUnknown, Number(f === "usage"));
    assert.ok(changed.blockers.some((x) => x.startsWith("WIRE/")));
  }
});
