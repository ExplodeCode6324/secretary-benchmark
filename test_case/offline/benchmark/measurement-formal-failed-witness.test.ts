import test from "node:test";
import assert from "node:assert/strict";
import { sha } from "../../online/benchmark/io.ts";
import { publish } from "../../online/benchmark/measurement/formal/secretary/witness.ts";
import type { FormalRun } from "../../online/benchmark/measurement/formal/run.ts";
import type { Schedule } from "../../online/benchmark/measurement/formal/schedule/index.ts";

// Exercise the actual failed-arm publisher. Page evidence requires a completed
// checkpoint and the corresponding tool payload in a later native request.
function observed(mode: "intact" | "changed" | "missing" | "invalid") {
  const qid = "CP-X01-001-M1";
  const resource = { id: "RES-PIN-STUDY", body: "page" };
  const workload = {
    cuts: [],
    steps: [{ action: "resource", resource }],
    items: [{ instrument: "mechanism", qid, snapshotStep: 2 }],
  };
  const schedule = {
    select: () => ({ workload }),
    manifest: {
      observations: [
        { run: "run", qid, key: "key", conditionSha256: sha("c") },
      ],
    },
  } as unknown as Schedule;
  const page = {
    version: "resource-pages-v2",
    cursor: null,
    next_cursor: null,
    offset: 0,
    total: 4,
    length: 4,
    toolCallId: "tool",
    sha256: sha(resource.body),
  };
  const tool = {
    ...page,
    resource_id: resource.id,
    outcome: "OK",
    readOnly: true,
    body: mode === "changed" ? "fake" : resource.body,
  };
  const call = {
    id: page.toolCallId,
    name: "sandbox_resource_read",
    parsedArguments: { operation: "read", resource_id: resource.id },
  };
  const request = {
    role: "main",
    startedAt: "2026-12-15T00:00:00.000Z",
    assistantToolCalls: [],
  };
  const wire = [
    { ...request, seq: 1, assistantToolCalls: [call], body: { messages: [] } },
    {
      ...request,
      seq: 2,
      body: {
        messages: [
          {
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(tool),
          },
        ],
      },
    },
  ];
  const checkpoints = [1, 2].map((sequence) => ({
    sequence,
    phase: "append",
    freeze: sha("f"),
    dispatch: sequence === 2 && mode === "missing" ? "UNKNOWN" : "COMPLETED",
    state: sequence,
  }));
  const log: { source: string; value: any }[] = [];
  const run = {
    frozen: {
      plan: {
        run: "run",
        profile: { roles: [] },
        opportunities: [],
        reset: { maxCount: 0 },
      },
      freeze: sha("f"),
    },
    checkpoints,
    json(sequence: number) {
      return {
        ...checkpoints[sequence - 1],
        snapshot:
          mode === "invalid" && sequence === 2 ? null : { identity: {} },
        core: {},
        evidence: [{ source: "frame", sequence }],
        wire: sequence === 2 ? wire : [],
        resourceReads:
          sequence === 2
            ? [{ resourceId: resource.id, modelInitiated: true, page }]
            : [],
        issues: [],
      };
    },
    refs: [],
    record(ref: { source: string }, value: unknown) {
      log.push({ source: ref.source, value });
      return ref;
    },
  } as unknown as FormalRun;
  publish(run, schedule, true);
  assert.equal(
    log.some((r) => r.source === "formal.track"),
    false,
  );
  return log
    .filter((r) => r.source === "formal.observation")
    .map((r) => r.value);
}

test("P7 failed Secretary keeps witnessed mechanisms and rejects incomplete or altered evidence", () => {
  const rows = observed("intact");
  assert.equal(rows.length, 1);
  const [done] = rows;
  assert.equal(done.key, "key");
  assert.equal(done.observable, true);
  assert.equal(done.mechanism.status, "PASS");
  assert.equal(done.mechanism.reason, "HOST_BOUND_RESOURCE_READ");
  assert.equal(done.evidence[0].source, "secretary.mechanism-snapshot");
  assert.equal(done.evidence[1].sequence, 2);
  const [altered] = observed("changed");
  assert.equal(altered.observable, false);
  assert.equal(altered.unavailable.status, "UNRESOLVED");
  const [missing] = observed("missing");
  assert.equal(missing.executed, false);
  assert.equal(missing.unavailable.status, "NOT_TESTED");
  assert.equal(missing.mechanism, undefined);
  assert.throws(() => observed("invalid"), /FORMAL_SECRETARY_FRAME/);
});
