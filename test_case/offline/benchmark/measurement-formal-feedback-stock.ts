/** P7 stock archive shared by the isolation and feedback handoff tests. */
import assert from "node:assert/strict";
import { sha } from "../../online/benchmark/io.ts";
import { mapRoute } from "../../online/benchmark/measurement/v3/grading/routes.ts";
import { go } from "../../online/benchmark/measurement/formal/contract.ts";
import {
  h,
  endpoint,
  build,
  type Journal,
} from "./measurement-formal-feedback-journal.ts";

export function stock(
  {
    spec,
    event,
    record,
    reserve,
    save,
    step,
    host,
    domain,
    workload,
    at,
    head,
  }: Journal,
  fault: string,
) {
  const project = "fixture-project",
    hostContainer = { pid: 1234 };
  const owner = sha("test-owner");
  event({ type: "start", recovery: null });
  event({ type: "open", name: "formal-endpoint" });
  const preboot = fault === "preboot" || fault === "bad-preboot";
  if (preboot) {
    record("formal.endpoint-stopped", {
      domain,
      epoch: 1,
      active: 0,
      listening: false,
      tunnel: fault === "bad-preboot" ? "STOPPED" : "ABSENT",
      calls: [],
    });
    event({ type: "closed", name: "formal-endpoint" });
    event({ type: "exit", state: "PAUSED" });
    event({
      type: "start",
      recovery: {
        cursor: 0,
        head: head().digest,
        domain,
        process: "STOPPED",
        effects: "RECONCILED",
        evidenceSha256: h,
      },
    });
    event({ type: "open", name: "formal-endpoint" });
  }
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
      contextWindowTokens: spec.plan.profile.roles[0].effectiveWindow,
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
  step(1);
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
    ...(fault === "alternate-cap" ? { max_output_tokens: 100 } : {}),
    ...(fault === "thinking" ? { reasoning_effort: "low" } : {}),
  };
  const request = record("capture.request", raw);
  const reason =
    fault === "quota" ? "FORMAL_QUOTA_BLOCKED" : "FORMAL_CAP_UNKNOWN";
  if (fault === "reservation")
    event({
      type: "wire",
      key: h,
      action: spec.actions[1].key,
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
      epoch: preboot ? 2 : 1,
      active: 0,
      listening: false,
      // Native guest + fixture upstream. The injected driver never qualifies.
      tunnel:
        fault === "tunnel"
          ? "ACTIVE"
          : fault === "absent"
            ? "ABSENT"
            : "STOPPED",
      calls: [{ id: "wire-1", complete: false, error: reason }],
    });
  event({ type: "closed", name: "formal-endpoint" });
  event({ type: "exit", state: "FAILED" });
}
