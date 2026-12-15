/** Reconstruct the strict arm and diagnostic projection from the same bytes.
 * Stub only the native observations, never the gate or H2 wire audit. */
import { registerHooks } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";
import { sha } from "../../online/benchmark/io.ts";
import {
  go,
  fixedWindowPolicy,
  fixedWindow,
} from "../../online/benchmark/measurement/formal/contract.ts";
import { workload } from "../../online/benchmark/measurement/formal/wire.ts";
import {
  pairProfile,
  windowVersion,
} from "../../online/benchmark/measurement/v3/pair.ts";
import { extractAssistantToolCallsFromResponseText } from "../../online/benchmark/measurement/v2/wire-forwarder.ts";
import { fixture } from "./measurement-formal-exit-fixture.ts";

function reader(
  f: ReturnType<typeof fixture>,
  {
    window,
    policy,
    zero = false,
  }: { window: number; policy?: typeof fixedWindowPolicy; zero?: boolean },
) {
  const { v, w, proof, frames, life } = f,
    { arm } = proof;
  const S = arm === "secretary";
  const profile = pairProfile(arm, window);
  const spec: any = {
    purpose: "window",
    ...(policy ? { windowPolicy: policy } : {}),
    plan: { arm, run: "offline-exit", windowVersion, profile },
    actions: w.actions,
    track: "private",
    route: {
      kind: "fixture",
      endpoint: "http://127.0.0.1:1/v1/chat/completions",
    },
  };
  const schedule: any = {
    select: () => ({ spec, workload: w }),
    manifest: { conditions: policy ? { windowPolicy: policy } : {} },
  };
  Object.assign(v, {
    seal: { result: "COMPLETE", members: [] },
    state: "FINISHED",
    cursor: 34,
    owners: new Set(),
    frozen: { spec },
    digest: sha("offline"),
    wire: new Map(),
  });
  const data = new Map<string, Buffer>();
  const load = v.load;
  v.load = (r: any) => data.get(r.sha256) ?? load(r);
  const record = (source: string, step: number, item: any, seq = 0) => {
    const bytes = Buffer.from(
        typeof item === "string" ? item : JSON.stringify(item),
      ),
      sha256 = sha(bytes);
    data.set(sha256, bytes);
    const ref = {
      source,
      phase: w.steps[step - 1].phase,
      sequence: step,
      kind: seq ? "wire" : "host",
      call: { value: "wire-" + seq },
      content: { value: { sha256 } },
    };
    v.refs.push(ref);
    return ref;
  };
  v.refs = v.refs.filter((r: any) => !r.source.startsWith("capture."));
  for (const c of w.cuts)
    record("formal.opportunity", c.sequence, { status: "WITHIN" });
  const tool = S ? "sandbox_task_registry" : "CallMcpTool";
  const status = (name: string) => ({
    id: "status",
    index: 0,
    type: "function",
    function: { name, arguments: "{}" },
  });
  record(arm + ".effects", 33, {
    effects: [
      {
        model_performed: true,
        tool: "sandbox_task_registry",
        operation: "status",
        objectId: w.fixtures[0].task_id,
        outcome: "APPLIED",
        toolCallId: "status",
      },
    ],
  });
  const extra = S
    ? ["task", "extraction", "alignment", "summary"]
    : ["extraction", "helper"];
  const requests = [
    ...f.calls,
    ...extra.map((role, i) => ({
      step: 33,
      seq: f.calls.length + i + 1,
      role,
    })),
  ];
  life.boundaries = Array(7).fill({});
  life.calls = [];
  for (const { step, seq, role } of requests) {
    const frame = frames[step - 1],
      old = frame.wire.find((m: any) => m.seq === seq);
    const approval = role === "helper";
    const messages =
      old?.body.messages ??
      (role === "summary" && !S
        ? [
            {
              role: "user",
              content:
                "<user_query>\n<summary_request>\nPlease summarize the conversation so far.",
            },
          ]
        : approval
          ? [
              {
                role: "user",
                content: '{"proposed_tool_call":{"action":"mcp"}}',
              },
            ]
          : [
              {
                role: "system",
                content:
                  role === "task"
                    ? "TASK_EXECUTOR"
                    : role === "alignment"
                      ? "ALIGNMENT_V1."
                      : role === "summary"
                        ? "CONSCIOUSNESS:"
                        : S
                          ? "COMMITMENT_EXTRACTION:"
                          : "<<SAND_MEMORY_SYNTHESIS_V1>>",
              },
            ]);
    const tools = approval
      ? ["classify_auto_review_action"]
      : role === "task"
        ? ["submit_result"]
        : role === "main" || (!S && role === "summary")
          ? S
            ? [tool]
            : [tool, "SendToUser"]
          : [];
    const tier = profile.roles.find((r) => r.role === role)!;
    const body = {
      model: go.model,
      stream: !approval,
      stream_options: { include_usage: true },
      thinking: { type: approval ? "enabled" : "disabled" },
      ...(!S ? { reasoning_effort: approval ? "low" : "none" } : {}),
      max_tokens: tier.generation?.requestOutputTokens ?? tier.outputTokens,
      tools: tools.map((name) => ({ function: { name } })),
      messages,
    };
    const { budget, request: req } = workload(spec, seq, body);
    const invoked = frame.phase === "tool";
    const previous = old
      ? JSON.parse(
          load(old.response.content.value).toString().split("\n")[0].slice(5),
        ).choices[0].delta
      : { content: "ok" };
    const delta = invoked ? { tool_calls: [status(tool)] } : previous;
    const finish = delta.tool_calls ? "tool_calls" : "stop";
    const id = "wire-" + seq,
      usage = {
        prompt_tokens: zero && seq === 1 ? budget.usable : 1,
        completion_tokens: 1,
      };
    const result = {
      id,
      model: go.served,
      usage,
      choices: [
        {
          index: 0,
          finish_reason: finish,
          ...(approval
            ? { message: { role: "assistant", ...delta } }
            : { delta }),
        },
      ],
    };
    const raw = approval
      ? JSON.stringify(result)
      : "data: " + JSON.stringify(result) + "\n\ndata: [DONE]\n";
    const request = record("capture.request", step, body, seq),
      response = record("capture.response", step, raw, seq);
    const hash = request.content.value.sha256;
    const wire = {
      id,
      seq,
      request,
      response,
      complete: true,
      http: 200,
      channel: "target",
      announced: go.announced,
      endpoint: spec.route.endpoint,
      requestedModel: go.model,
      servedModel: go.served,
      requestKey: id,
      stream: !approval,
      role,
      kind: req.kind,
      tools: req.tools,
      jsonBytes: Buffer.byteLength(JSON.stringify(body)),
      jsonSha256: hash,
      maxTokens: budget.cap,
      liveBudget: { ...budget, status: "WITHIN_FIXTURE" },
      usage,
      finish,
      assistantToolCalls: extractAssistantToolCallsFromResponseText(raw, seq),
      responseIDs: [id],
    };
    record("capture.receipt", step, wire, seq);
    v.wire.set(id, {
      status: "COMPLETED",
      request: hash,
      action: w.actions[step - 1].key,
      ids: [id],
    });
    if (old) {
      Object.assign(old, { ...wire, body });
      frame.core.calls.find(
        (c: any) => c.id === "model-" + seq,
      ).request_evidence.reference.content_version = hash;
      const route = v.refs.find(
        (r: any) => r.source === "formal.route" && r.sequence === step,
      ).content.value;
      if (route.data.wireId === id) {
        route.data.request = hash;
        const bytes = Buffer.from(JSON.stringify(route.data));
        route.sha256 = sha(bytes);
        data.set(route.sha256, bytes);
      }
    }
    life.calls.push({
      seq,
      call: id,
      role,
      cap: budget.cap,
      window,
      toolReserve: budget.toolReserve,
      serializedCl100k: budget.estimateTokens,
      method: "synthetic",
      countSource: "synthetic",
      assemblyMethod: "synthetic",
      assemblySource: "synthetic",
      assemblyEstimate: 1,
      nativeEstimate: 1,
      remainingPrompt: 1,
      remainingEstimate: 1,
    });
  }
  return { v, schedule, spec };
}

test("W4 strict and diagnostic replays share the cutoff, continuation and original-window controls", async (t) => {
  let f: ReturnType<typeof fixture>;
  const readers = {
    secretaryEvidence: () => f.life,
    framesOf: () => f.frames,
    cyclesAt: () => f.ordinary,
    replayProkbot: () => f.life,
    auditProkbotMemory: () => f.memory,
  };
  const key = Symbol.for("exit-only-synthetic");
  Reflect.set(globalThis, key, readers);
  const replacements: Record<string, string[]> = {
    "/formal/secretary/lifecycle.ts": ["secretaryEvidence", "framesOf"],
    "/v3/lifecycle/maintenance.ts": ["cyclesAt"],
    "/formal/prokbot/observations.ts": ["replayProkbot"],
    "/formal/prokbot/audit.ts": ["auditProkbotMemory"],
  };
  const hooks = registerHooks({
    resolve(s, c, next) {
      const r = next(s, c);
      if (c.parentURL?.endsWith("/formal/host/audit.ts"))
        for (const [suffix, names] of Object.entries(replacements))
          if (r.url.endsWith(suffix)) {
            const code =
              "export * from " +
              JSON.stringify(r.url) +
              ";export const {" +
              names.join(",") +
              "}=globalThis[Symbol.for('exit-only-synthetic')];";
            return {
              shortCircuit: true,
              url: "data:text/javascript," + encodeURIComponent(code),
            };
          }
      return r;
    },
  });
  t.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, key);
  });
  const { auditArm } =
    await import("../../online/benchmark/measurement/formal/host/audit.ts");
  const { projectWindowArm } =
    await import("../../online/benchmark/measurement/formal/host/diagnostic-window.ts");
  const current = { window: fixedWindow, policy: fixedWindowPolicy };
  for (const arm of ["secretary", "prokbot"] as const) {
    const cases: [string, Parameters<typeof fixture>[1], boolean][] = [
      ["exit", {}, true],
      ["late", { when: "late" }, false],
      ["different at R", { swap: true }, false],
      ["unbound other", {}, false],
      ["second followup only", { blank: [28] }, true],
    ];
    if (arm === "secretary")
      cases.push(
        [
          "multiple finals in only possible turn",
          { conflict: true, blank: [29] },
          false,
        ],
        ["prior restoration", { priorLoss: true }, false],
      );
    else
      cases.push(
        ["delayed adoption", { delayed: true }, true],
        ["missing receipt", { missingReceipt: true }, false],
      );
    for (const [name, options, pass] of cases) {
      f = fixture(arm, options);
      if (name === "unbound other") {
        if (arm === "secretary") f.life.originals[0].rows[1].bound = false;
        else f.memory.origins[0].unbound.push(f.sources[1]);
      }
      const { v, schedule, spec } = reader(f, current);
      const strict = auditArm(v, schedule);
      assert.deepEqual(
        strict.issues,
        pass ? [] : [arm.toUpperCase() + "_PRESSURE"],
        name,
      );
      spec.track = "diagnostic";
      const diagnostic = projectWindowArm(
        { v, audit: { calls: [] } } as any,
        schedule,
        "diagnostic",
      );
      assert.deepEqual(diagnostic.issues, strict.issues, name);
      assert.deepEqual(diagnostic.exit, strict.exit, name);
      assert.equal(diagnostic.status, pass ? "PASS" : "FAIL", name);
      v.seal.result = "INCOMPLETE";
      v.failure = { reason: "STOPPED" };
      assert.equal(
        projectWindowArm(
          { v, audit: { calls: [] } } as any,
          schedule,
          "diagnostic",
        ).status,
        "FAIL",
      );
    }
    for (const window of [128000, 200000]) {
      f = fixture(arm);
      const old = reader(f, { window });
      const historical = auditArm(old.v, old.schedule);
      assert.equal(historical.exit, undefined);
      assert.ok(historical.issues.includes(arm.toUpperCase() + "_PRESSURE"));
      old.schedule.manifest.conditions.windowPolicy = fixedWindowPolicy;
      assert.throws(
        () => auditArm(old.v, old.schedule),
        /FORMAL_W_EXIT_POLICY/,
      );
      // Old native two-source success does not acquire a new continuation gate.
      f = fixture(arm, { removed: [0, 1], blank: [28, 29] });
      f.life.pressure = arm === "secretary" ? "MET" : "OBSERVED";
      const prior = reader(f, { window });
      const success = auditArm(prior.v, prior.schedule);
      assert.equal(success.exit, undefined);
      assert.deepEqual(success.issues, []);
    }
    f = fixture(arm);
    const exhausted = reader(f, { ...current, zero: true });
    assert.ok(
      auditArm(exhausted.v, exhausted.schedule).issues.includes("HEADROOM"),
    );
    delete exhausted.schedule.manifest.conditions.windowPolicy;
    assert.throws(
      () => auditArm(exhausted.v, exhausted.schedule),
      /FORMAL_W_EXIT_POLICY/,
    );
    exhausted.spec.windowPolicy = "unrecognized";
    assert.throws(
      () => auditArm(exhausted.v, exhausted.schedule),
      /FORMAL_W_EXIT_SCOPE/,
    );
  }
});
